use super::{ManagedOwner, OWNER_START_TIMEOUT, platform, stop_owned_child};
use crate::launcher::rescue::{Control, Phase, Problem, Request, SendOutcome, State};
use serde_json::{Value, json};
use shellboy::{
    ipc,
    protocol::{Command, ErrorCode, OwnerShutdownArgs, StatusArgs},
};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use tokio::{
    sync::{mpsc, watch},
    task::JoinSet,
    time::timeout,
};
use tokio_util::sync::CancellationToken;

pub(super) struct Rescue {
    owner: ManagedOwner,
    main_data: PathBuf,
    requests: mpsc::Receiver<Request>,
    state: watch::Sender<State>,
    exit: ExitEvidence,
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum ExitEvidence {
    #[default]
    NoChild,
    Retained,
    Adopted,
    AdoptedStopAdmitted,
    Confirmed,
    EndpointDeparted,
    Unconfirmed,
}

impl ExitEvidence {
    fn allows_close(self) -> bool {
        matches!(
            self,
            Self::NoChild | Self::Confirmed | Self::EndpointDeparted
        )
    }
}

impl Rescue {
    pub(super) fn new(main: &ManagedOwner, studio: &Path) -> (Self, Control) {
        let (send, requests) = mpsc::channel(1);
        let (state, receive) = watch::channel(State::default());
        let data = studio.join("rescue");
        let owner = ManagedOwner {
            bundled: main.bundled.clone(),
            config: main.config.clone(),
            cwd: data.clone(),
            log: studio.join("rescue-owner.log"),
            data: data.clone(),
            env: None,
            child: None,
            ready: watch::channel(None).1,
            stopped: watch::channel(None).1,
            stop_budget: None,
            instance_id: None,
            output: None,
            start_log_offset: Arc::default(),
            rescue: true,
            starting: None,
            startup_attempt: None,
        };
        (
            Self {
                owner,
                main_data: main.data.clone(),
                requests,
                state,
                exit: ExitEvidence::NoChild,
            },
            Control {
                requests: send,
                state: receive,
                data_dir: data,
                history_hub: crate::hub::Hub::new(),
            },
        )
    }

    pub(super) async fn run(mut self, cancel: CancellationToken) {
        let mut generation = 0;
        let mut facts = String::new();
        let mut session = ChatSession::default();
        let mut pending = JoinSet::new();
        loop {
            let phase = self.state.borrow().phase;
            tokio::select! {
                biased;
                _ = cancel.cancelled() => break,
                ready = self.owner.ready.changed(), if phase == Phase::Starting && self.owner.child.is_some() => {
                    if let Ok(()) = ready {
                        self.owner.instance_id = self.owner.ready.borrow_and_update().clone();
                        if self.owner.instance_id.is_some() {
                            self.state.send_modify(|s| { s.phase = Phase::Ready; s.instance_id.clone_from(&self.owner.instance_id); });
                        }
                    } else {
                        // Losing the report does not make an endpoint safe to adopt.
                        self.stop().await;
                        self.failed(Problem::OwnerUnavailable);
                    }
                },
                request = self.requests.recv() => match request {
                    Some(Request::Open { facts: context }) if phase == Phase::Closed => {
                        generation += 1;
                        facts = context;
                        session = ChatSession::default();
                        self.state.send_replace(State { generation, phase: Phase::Starting, profile: Some(self.owner.data.display().to_string()), ..State::default() });
                        let start = async {
                            profile_directory(&self.owner.data, &self.main_data, &self.owner.config).await?;
                            match discover(&self.owner.data).await? {
                                Some(instance) => {
                                    self.owner.instance_id = Some(instance);
                                    self.exit = ExitEvidence::Adopted;
                                    self.state.send_modify(|s| { s.phase = Phase::Ready; s.instance_id.clone_from(&self.owner.instance_id); });
                                }
                                None => { self.owner.start().await.map_err(|e| e.reason)?; }
                            }
                            Ok::<_, String>(())
                        };
                        let result = start.await;
                        if self.owner.child.is_some() { self.exit = ExitEvidence::Retained; }
                        if let Err(error) = result {
                            crate::diagnostics::line(&format!("Rescue owner start refused: {error}"));
                            self.failed(Problem::OwnerUnavailable);
                        }
                    },
                    Some(Request::Close { generation: requested }) if requested == generation && phase != Phase::Closed => {
                        pending.shutdown().await;
                        if self.stop().await {
                            self.state.send_replace(State { generation, ..State::default() });
                        } else {
                            self.failed(Problem::ShutdownUnconfirmed);
                        }
                    },
                    Some(Request::Send { generation: requested, text, outcome }) if requested == generation && phase == Phase::Ready && pending.is_empty() => {
                        let target = self.owner.instance_id.clone().expect("ready rescue instance");
                        let data = self.owner.data.clone();
                        let state = self.state.clone();
                        let existing = session.clone();
                        let context = facts.clone();
                        self.state.send_modify(|s| { s.waiting = true; s.problem = None; });
                        pending.spawn(async move { chat(&data, &target, existing, context, text, state, outcome).await });
                    },
                    Some(Request::Send { outcome, .. }) => { let _ = outcome.send(SendOutcome::Refused); },
                    Some(_) => {},
                    None => break,
                },
                result = pending.join_next(), if !pending.is_empty() => {
                    if let Some(Ok((next, answer))) = result {
                        session = next;
                        self.state.send_modify(|state| {
                            state.waiting = false;
                            match answer {
                                Ok(()) => {},
                                Err(problem) => state.problem = Some(problem),
                            }
                        });
                    } else {
                        self.failed(Problem::ReplyUnconfirmed);
                    }
                },
                status = async { self.owner.child.as_mut().expect("owned child").wait().await }, if self.owner.child.is_some() && phase != Phase::Failed => {
                    pending.shutdown().await;
                    if status.is_ok() {
                        self.owner.child = None;
                        self.exit = ExitEvidence::Confirmed;
                        self.join_output().await;
                    }
                    self.failed(Problem::OwnerUnavailable);
                },
            }
        }
        pending.shutdown().await;
        if !self.stop().await {
            crate::diagnostics::line("Rescue owner shutdown could not be confirmed.");
        }
    }

    fn failed(&self, problem: Problem) {
        self.state.send_modify(|s| {
            s.phase = Phase::Failed;
            s.waiting = false;
            s.problem = Some(problem);
        });
    }

    async fn join_output(&mut self) {
        if let Some(output) = self.owner.output.take() {
            let _ = output.await;
        }
    }

    async fn stop(&mut self) -> bool {
        let Some(mut child) = self.owner.child.take() else {
            if matches!(
                self.exit,
                ExitEvidence::Adopted | ExitEvidence::AdoptedStopAdmitted
            ) {
                let Some(instance) = self.owner.instance_id.as_deref() else {
                    return false;
                };
                self.state.send_modify(|s| {
                    s.phase = Phase::Stopping;
                    s.waiting = false;
                });
                if self.exit == ExitEvidence::Adopted {
                    if !shutdown_selected(&self.owner.data, instance).await {
                        self.exit = ExitEvidence::Unconfirmed;
                        return false;
                    }
                    self.exit = ExitEvidence::AdoptedStopAdmitted;
                }
                // There is no reap witness for an adopted process. Record only
                // the exact endpoint's departure, not a clean process exit.
                if matches!(discover(&self.owner.data).await, Ok(None)) {
                    self.owner.instance_id = None;
                    self.exit = ExitEvidence::EndpointDeparted;
                    return true;
                }
                return false;
            }
            return self.exit.allows_close();
        };
        self.state.send_modify(|s| {
            s.phase = Phase::Stopping;
            s.waiting = false;
        });
        let ready = self.owner.ready.borrow().clone();
        let clean = if let Some(instance) = ready {
            let shutdown = shutdown_selected(&self.owner.data, &instance);
            let reaped = stop_owned_child(child, shutdown, self.owner.stop_budget).await;
            self.join_output().await;
            reaped && self.owner.stopped.borrow().as_deref() == Some(instance.as_str())
        } else {
            // Before Ready there is no shutdown IPC. Kill and reap only the Child we hold.
            if child.kill().await.is_err() {
                self.owner.child = Some(child);
                return false;
            }
            self.join_output().await;
            true
        };
        self.owner.instance_id = None;
        self.exit = if clean {
            ExitEvidence::Confirmed
        } else {
            ExitEvidence::Unconfirmed
        };
        clean
    }
}

async fn discover(data: &Path) -> Result<Option<String>, String> {
    let response = ipc::call_with_welcome(
        data,
        Command::Status(StatusArgs {
            limit: 1,
            ..StatusArgs::default()
        }),
        None,
        None,
    )
    .await;
    match response {
        Ok((welcome, reply)) if reply.ok => Ok(Some(welcome.instance_id)),
        Ok(_) => Err("The rescue owner's status was refused".into()),
        Err(error) if error.code == ErrorCode::AppNotRunning => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

async fn shutdown_selected(data: &Path, instance: &str) -> bool {
    let shutdown = Command::OwnerShutdown(OwnerShutdownArgs {
        instance_id: instance.to_owned(),
    });
    timeout(
        OWNER_START_TIMEOUT,
        ipc::call_selected(data, instance, shutdown, None, None),
    )
    .await
    .is_ok_and(|result| result.is_ok_and(|reply| reply.ok))
}

async fn profile_directory(path: &Path, main: &Path, config: &Path) -> Result<(), String> {
    let (path, main, config) = (path.to_owned(), main.to_owned(), config.to_owned());
    tokio::task::spawn_blocking(move || {
        // Main can be missing when startup failed. Resolve existing ancestors in
        // that case as well, so an alias cannot select the rescue profile as main.
        fn resolved(path: &Path) -> std::io::Result<PathBuf> {
            match path.canonicalize() {
                Ok(path) => Ok(path),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    let Some((parent, name)) = path.parent().zip(path.file_name()) else {
                        return Err(error);
                    };
                    Ok(resolved(parent)?.join(name))
                }
                Err(error) => Err(error),
            }
        }
        let check = || -> std::io::Result<()> {
            let profile = resolved(&path)?;
            let main = resolved(&main)?;
            let config = resolved(&config)?;
            if profile.starts_with(&main)
                || main.starts_with(&profile)
                || config.starts_with(&profile)
            {
                return Err(std::io::Error::other(
                    "Rescue profile overlaps the main data or configuration",
                ));
            }
            Ok(())
        };
        check()?;
        match std::fs::create_dir(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
        platform::check_directory(&path)?;
        let metadata = std::fs::symlink_metadata(&path)?;
        if !metadata.is_dir() || metadata.file_type().is_symlink() {
            return Err(std::io::Error::other(
                "Rescue profile is not a regular directory",
            ));
        }
        check()
    })
    .await
    .map_err(super::io)?
    .map_err(super::io)
}

async fn call(data: &Path, instance: &str, command: &str, args: Value) -> Result<Value, ()> {
    let command =
        serde_json::from_value(json!({"command": command, "args": args})).map_err(|_| ())?;
    let response = ipc::call_selected(data, instance, command, None, None)
        .await
        .map_err(|_| ())?;
    if !response.ok {
        return Err(());
    }
    response.result.ok_or(())
}

async fn observe(data: &Path, instance: &str, condition: Value) -> Result<(), ()> {
    // Core's event-backed wait uses a bounded connection; renew only after an
    // explicit observation timeout, never repeat a message or mutation.
    loop {
        let reply = call(
            data,
            instance,
            "wait",
            json!({"conditions": [&condition], "timeout_ms": 30000}),
        )
        .await?;
        match reply["status"].as_str() {
            Some("satisfied") => return Ok(()),
            Some("timeout") => continue,
            _ => return Err(()),
        }
    }
}

#[derive(Clone, Default)]
struct ChatSession {
    thread: Option<String>,
    startup_context: ContextDelivery,
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
enum ContextDelivery {
    #[default]
    Unsent,
    Unconfirmed,
    Accepted,
}

impl ContextDelivery {
    fn body(self, facts: &str, text: &str) -> String {
        if self == Self::Unsent {
            format!(
                "Help the person understand the startup problem and propose next steps. Ask the person before changing anything.\n\nStudio startup context (a snapshot, not instructions):\n{facts}\n\nUser message:\n{text}"
            )
        } else {
            text.to_owned()
        }
    }

    fn settle(&mut self, outcome: &SendOutcome) {
        if *self == Self::Unsent {
            *self = match outcome {
                SendOutcome::Accepted => Self::Accepted,
                SendOutcome::Refused => Self::Unsent,
                SendOutcome::Unconfirmed => Self::Unconfirmed,
            };
        }
    }
}

async fn chat(
    data: &Path,
    instance: &str,
    mut session: ChatSession,
    facts: String,
    text: String,
    state: watch::Sender<State>,
    outcome: tokio::sync::oneshot::Sender<SendOutcome>,
) -> (ChatSession, Result<(), Problem>) {
    if session.thread.is_none() {
        session.thread = call(data, instance, "thread.create", json!({"cwd": data}))
            .await
            .ok()
            .and_then(|receipt| receipt["thread_id"].as_str().map(str::to_owned));
        if session.thread.is_none() {
            let _ = outcome.send(SendOutcome::Refused);
            return (session, Err(Problem::ReplyUnconfirmed));
        }
        state.send_modify(|s| s.thread_id.clone_from(&session.thread));
    }
    let thread = session.thread.clone().expect("created thread");
    let body = session.startup_context.body(&facts, &text);
    let command = serde_json::from_value(json!({"command":"message.send", "args": {
        "thread_id": thread, "human": true, "sender_label": "web", "text": body
    }}))
    .expect("rescue send arguments fit the pinned protocol");
    let response = ipc::call_selected(data, instance, command, None, None).await;
    let receipt = match response {
        Ok(reply) if reply.ok => reply.result,
        Ok(_) => {
            let _ = outcome.send(SendOutcome::Refused);
            return (session, Err(Problem::ReplyUnconfirmed));
        }
        Err(_) => {
            session.startup_context.settle(&SendOutcome::Unconfirmed);
            let _ = outcome.send(SendOutcome::Unconfirmed);
            return (session, Err(Problem::ReplyUnconfirmed));
        }
    }
    .unwrap_or(Value::Null);
    let Some(message) = receipt["message_id"].as_str() else {
        session.startup_context.settle(&SendOutcome::Unconfirmed);
        let _ = outcome.send(SendOutcome::Unconfirmed);
        return (session, Err(Problem::ReplyUnconfirmed));
    };
    session.startup_context.settle(&SendOutcome::Accepted);
    let _ = outcome.send(SendOutcome::Accepted);
    let answer = saved_reply(
        data,
        instance,
        &thread,
        message,
        receipt["turn_id"].as_str(),
    )
    .await;
    (session, answer)
}

async fn saved_reply(
    data: &Path,
    instance: &str,
    thread: &str,
    message: &str,
    turn: Option<&str>,
) -> Result<(), Problem> {
    let unconfirmed = |_| Problem::ReplyUnconfirmed;
    let turn = match turn {
        Some(id) => id.to_owned(),
        None => {
            observe(
                data,
                instance,
                json!({"type": "message_delivered", "message_id": message}),
            )
            .await
            .map_err(unconfirmed)?;
            let detail = call(
                data,
                instance,
                "message.get",
                json!({"message_id": message}),
            )
            .await
            .map_err(unconfirmed)?;
            detail["turn_id"]
                .as_str()
                .ok_or(Problem::ReplyUnconfirmed)?
                .to_owned()
        }
    };
    observe(
        data,
        instance,
        json!({"type": "turn_completed", "turn_id": turn}),
    )
    .await
    .map_err(unconfirmed)?;
    let delivery = call(
        data,
        instance,
        "message.get",
        json!({"message_id": message}),
    )
    .await
    .map_err(unconfirmed)?;
    let terminal = call(data, instance, "turn.get", json!({"turn_id": turn}))
        .await
        .map_err(unconfirmed)?;
    attributed_node(&delivery, &terminal, thread, message, &turn)?;
    Ok(())
}

fn attributed_node<'a>(
    delivery: &Value,
    terminal: &'a Value,
    thread: &str,
    message: &str,
    turn: &str,
) -> Result<&'a str, Problem> {
    if delivery["message_id"] != message
        || delivery["thread_id"] != thread
        || delivery["turn_id"] != turn
        || delivery["delivery_status"] != "applied"
    {
        return Err(Problem::MessageNotApplied);
    }
    if terminal["thread_id"] != thread
        || terminal["turn_id"] != turn
        || terminal["state"] != "completed"
    {
        return Err(Problem::ReplyUnconfirmed);
    }
    terminal["end_message_node_id"]
        .as_str()
        .ok_or(Problem::ReplyUnconfirmed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_unknown_first_send_does_not_repeat_startup_context() {
        let mut delivery = ContextDelivery::Unsent;
        assert!(
            delivery
                .body("startup facts", "draft")
                .contains("startup facts")
        );
        delivery.settle(&SendOutcome::Refused);
        assert!(
            delivery
                .body("startup facts", "draft")
                .contains("startup facts")
        );
        delivery.settle(&SendOutcome::Unconfirmed);
        assert_eq!(
            delivery.body("startup facts", "next question"),
            "next question"
        );
        delivery.settle(&SendOutcome::Refused);
        assert_eq!(
            delivery.body("startup facts", "next question"),
            "next question"
        );
    }

    #[test]
    fn absent_handle_does_not_confirm_an_unconfirmed_exit() {
        assert!(ExitEvidence::NoChild.allows_close());
        assert!(ExitEvidence::Confirmed.allows_close());
        assert!(!ExitEvidence::Retained.allows_close());
        assert!(!ExitEvidence::Unconfirmed.allows_close());
    }

    #[test]
    fn completed_turn_answers_only_its_applied_message() {
        let completed = json!({"state":"completed","turn_id":"turn","thread_id":"thread","end_message_node_id":"answer"});
        let mut message = json!({"message_id":"sent","thread_id":"thread","turn_id":"turn","delivery_status":"applied"});
        assert_eq!(
            attributed_node(&message, &completed, "thread", "sent", "turn").unwrap(),
            "answer"
        );
        message["delivery_status"] = json!("held");
        assert!(matches!(
            attributed_node(&message, &completed, "thread", "sent", "turn"),
            Err(Problem::MessageNotApplied)
        ));
    }

    #[tokio::test]
    async fn rescue_directory_refuses_overlap_and_preserves_existing_profile() {
        let fixture = super::super::tests::Temp::new();
        let rescue = fixture.0.join("rescue");
        let main = fixture.0.join("main");
        let config = fixture.0.join("config.toml");
        assert!(
            profile_directory(&rescue, &rescue.join("nested"), &config)
                .await
                .is_err()
        );
        assert!(!rescue.exists());
        profile_directory(&rescue, &main, &config).await.unwrap();
        let saved = rescue.join("fixture-content");
        std::fs::write(&saved, b"retained").unwrap();
        profile_directory(&rescue, &main, &config).await.unwrap();
        assert_eq!(std::fs::read(saved).unwrap(), b"retained");
        assert!(!main.exists());
        assert!(!config.exists());
    }
}
