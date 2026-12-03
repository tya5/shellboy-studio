use super::{ManagedOwner, OWNER_START_TIMEOUT, platform};
use crate::launcher::rescue::{
    ActionKind, Control, Phase, Problem, Request, Scope, SendOutcome, State, SurvivorAction,
};
use crate::owner::{IpcOwner, Owner};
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
    instance: Option<String>,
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
                instance: None,
            },
            Control {
                requests: send,
                state: receive,
                data_dir: data,
            },
        )
    }

    pub(super) async fn run(
        self,
        cancel: CancellationToken,
        main: watch::Receiver<super::super::State>,
    ) {
        let ipc = Arc::new(IpcOwner::new(self.owner.data.clone()));
        self.run_with(cancel, main, ipc).await;
    }

    async fn run_with<O: Owner>(
        mut self,
        cancel: CancellationToken,
        mut main: watch::Receiver<super::super::State>,
        ipc: Arc<O>,
    ) {
        let mut generation = 0;
        let mut facts = String::new();
        let mut session = ChatSession::default();
        let mut pending = JoinSet::new();
        let mut action = JoinSet::new();
        let ready_main = |phase| {
            matches!(
                phase,
                super::super::Phase::Running | super::super::Phase::External
            )
        };
        let mut main_ready = ready_main(main.borrow_and_update().phase);
        let status = self.profile_status(ipc.as_ref()).await;
        self.publish_survivor(status);
        loop {
            let phase = self.state.borrow().phase;
            let scope = self.state.borrow().scope.clone();
            tokio::select! {
                biased;
                _ = cancel.cancelled() => break,
                Ok(()) = main.changed() => {
                    let ready = ready_main(main.borrow_and_update().phase);
                    if ready && !main_ready {
                        let status = self.profile_status(ipc.as_ref()).await;
                        if phase == Phase::Closed && action.is_empty() {
                            self.publish_survivor(status);
                        } else if phase == Phase::Ready && let Ok(Some(instance)) = status
                            && Some(&instance) != self.instance.as_ref() {
                            pending.shutdown().await;
                            self.failed(Problem::OwnerUnavailable);
                        }
                    }
                    main_ready = ready;
                },
                _ = async { scope.as_ref().unwrap().cancel.cancelled().await }, if scope.is_some() => {
                    pending.shutdown().await;
                    self.failed(Problem::OwnerUnavailable);
                },
                ready = self.owner.ready.changed(), if phase == Phase::Starting => {
                    let expected = ready.ok().and_then(|()| self.owner.ready.borrow_and_update().clone());
                    if let Some(instance) = expected {
                        if selected_status(ipc.as_ref(), &instance).await.is_ok_and(|reply| reply.ok) {
                            self.ready(instance);
                        } else {
                            self.return_to_core(&mut action, ipc.clone(), generation, instance);
                        }
                    } else {
                        self.end_pre_ready_child().await;
                        self.failed(Problem::OwnerUnavailable);
                    }
                },
                request = self.requests.recv() => match request {
                    Some(Request::Open { facts: context }) if phase == Phase::Closed && action.is_empty() => {
                        generation += 1;
                        facts = context;
                        session = ChatSession::default();
                        self.instance = None;
                        self.state.send_replace(State { generation, phase: Phase::Starting, profile: Some(self.owner.data.display().to_string()), ..State::default() });
                        let start = async {
                            check_profile(&self.owner.data, &self.main_data, &self.owner.config, true).await?;
                            match discover(ipc.as_ref()).await? {
                                Some(instance) => self.ready(instance),
                                None => { self.owner.start().await.map_err(|e| e.reason)?; }
                            }
                            Ok::<_, String>(())
                        };
                        let result = start.await;
                        if let Err(error) = result {
                            crate::diagnostics::line(&format!("Rescue owner start refused: {error}"));
                            self.failed(Problem::OwnerUnavailable);
                        }
                    },
                    Some(Request::OpenSurvivor { instance, facts: context }) if self.admits_action(&instance) => {
                        self.state.send_modify(|s| s.action = SurvivorAction::Pending(ActionKind::Open));
                        let ipc = ipc.clone();
                        action.spawn(async move {
                            let result = match selected_status(ipc.as_ref(), &instance).await {
                                Ok(reply) if reply.ok => Completion::Opened(context),
                                Ok(_) => Completion::Settled(SurvivorAction::Refused(ActionKind::Open)),
                                Err(_) => Completion::Settled(SurvivorAction::Unknown(ActionKind::Open)),
                            };
                            (instance, result)
                        });
                    },
                    Some(Request::Close { generation: requested }) if requested == generation && phase != Phase::Closed => {
                        pending.shutdown().await;
                        self.retire_scope();
                        if let Some(instance) = self.instance.clone().or_else(|| self.owner.ready.borrow().clone()) {
                            self.return_to_core(&mut action, ipc.clone(), generation, instance);
                        } else {
                            self.end_pre_ready_child().await;
                            if self.owner.child.is_none() { self.state.send_replace(State { generation, ..State::default() }); }
                            else { self.failed(Problem::OwnerUnavailable); }
                        }
                    },
                    Some(Request::StopSurvivor { instance }) if self.admits_action(&instance) => {
                        self.state.send_modify(|s| s.action = SurvivorAction::Pending(ActionKind::Stop));
                        post_shutdown(&mut action, ipc.clone(), instance, ActionKind::Stop);
                    },
                    Some(Request::Send { generation: requested, text, outcome }) if requested == generation && phase == Phase::Ready && pending.is_empty() => {
                        let target = self.instance.clone().expect("ready rescue instance");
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
                result = action.join_next(), if !action.is_empty() => {
                    match result {
                        Some(Ok((instance, completion)))
                            if self.state.borrow().survivor.as_deref() == Some(instance.as_str()) => match completion {
                            Completion::Opened(context) => {
                                generation += 1;
                                facts = context;
                                session = ChatSession::default();
                                self.state.send_modify(|s| {
                                    s.generation = generation;
                                    s.phase = Phase::Ready;
                                    s.profile = Some(self.owner.data.display().to_string());
                                    s.action = SurvivorAction::Admitted(ActionKind::Open);
                                });
                            }
                            Completion::Settled(outcome) => self.state.send_modify(|s| {
                                s.action = outcome;
                                if matches!(outcome, SurvivorAction::Admitted(ActionKind::Stop | ActionKind::Return)) { s.survivor = None; }
                            }),
                        },
                        Some(Err(_)) => self.state.send_modify(|s| { if let SurvivorAction::Pending(kind) = s.action { s.action = SurvivorAction::Unknown(kind); } }),
                        _ => {},
                    }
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
                        self.instance = None;
                        self.owner.ready = watch::channel(None).1;
                        self.join_output().await;
                    }
                    self.failed(Problem::OwnerUnavailable);
                },
            }
        }
        pending.shutdown().await;
        self.retire_scope();
        if self.instance.is_none() && self.owner.ready.borrow().is_none() {
            self.end_pre_ready_child().await;
        }
    }

    fn admits_action(&self, instance: &str) -> bool {
        let state = self.state.borrow();
        state.phase == Phase::Closed
            && !matches!(state.action, SurvivorAction::Pending(_))
            && state.survivor.as_deref() == Some(instance)
    }

    async fn profile_status(&self, ipc: &impl Owner) -> Result<Option<String>, String> {
        check_profile(&self.owner.data, &self.main_data, &self.owner.config, false).await?;
        discover(ipc).await
    }

    fn publish_survivor(&mut self, status: Result<Option<String>, String>) {
        let Ok(Some(instance)) = status else {
            return;
        };
        if self.instance.as_ref() == Some(&instance) {
            return;
        }
        self.instance = Some(instance.clone());
        self.state.send_modify(|s| {
            s.survivor = Some(instance);
            s.action = SurvivorAction::Idle;
        });
    }

    fn ready(&mut self, instance: String) {
        self.instance = Some(instance);
        self.state.send_modify(|s| s.phase = Phase::Ready);
    }

    fn return_to_core<O: Owner>(
        &mut self,
        jobs: &mut ActionJobs,
        ipc: Arc<O>,
        generation: u64,
        instance: String,
    ) {
        self.detach_child();
        self.instance = Some(instance.clone());
        self.state.send_replace(State {
            generation,
            survivor: Some(instance.clone()),
            action: SurvivorAction::Pending(ActionKind::Return),
            ..State::default()
        });
        post_shutdown(jobs, ipc, instance, ActionKind::Return);
    }

    fn retire_scope(&self) {
        self.state.send_modify(|s| s.set_scope(None));
    }

    fn failed(&self, problem: Problem) {
        self.retire_scope();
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

    fn detach_child(&mut self) {
        self.owner.child.take();
        self.owner.output.take();
        self.owner.ready = watch::channel(None).1;
    }

    async fn end_pre_ready_child(&mut self) {
        if let Some(mut child) = self.owner.child.take() {
            if child.kill().await.is_ok() {
                self.join_output().await;
            } else {
                self.owner.child = Some(child);
            }
        }
    }
}

type ActionJobs = JoinSet<(String, Completion)>;

enum Completion {
    Opened(String),
    Settled(SurvivorAction),
}

fn post_shutdown<O: Owner>(jobs: &mut ActionJobs, ipc: Arc<O>, instance: String, kind: ActionKind) {
    jobs.spawn(async move {
        let outcome = shutdown_selected(ipc.as_ref(), &instance, kind).await;
        (instance, Completion::Settled(outcome))
    });
}

fn status_command() -> Command {
    Command::Status(StatusArgs {
        limit: 1,
        ..StatusArgs::default()
    })
}

async fn selected_status(ipc: &impl Owner, instance: &str) -> OwnerReply {
    timeout(
        OWNER_START_TIMEOUT,
        ipc.call_selected(instance, status_command(), None),
    )
    .await
    .unwrap_or_else(|e| {
        Err(shellboy::protocol::ApiError::new(
            ErrorCode::IoFailed,
            e.to_string(),
        ))
    })
}

type OwnerReply = Result<shellboy::protocol::Response<Value>, shellboy::protocol::ApiError>;

async fn discover(ipc: &impl Owner) -> Result<Option<String>, String> {
    let response = timeout(
        OWNER_START_TIMEOUT,
        ipc.call_with_welcome(status_command(), None, None),
    )
    .await
    .map_err(|e| e.to_string())?;
    match response {
        Ok((welcome, reply)) if reply.ok => Ok(Some(welcome.instance_id)),
        Ok(_) => Err("The rescue owner's status was refused".into()),
        Err(error) if error.code == ErrorCode::AppNotRunning => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

async fn shutdown_selected(ipc: &impl Owner, instance: &str, kind: ActionKind) -> SurvivorAction {
    let command = Command::OwnerShutdown(OwnerShutdownArgs {
        instance_id: instance.to_owned(),
    });
    match timeout(
        OWNER_START_TIMEOUT,
        ipc.call_selected(instance, command, None),
    )
    .await
    {
        Ok(Ok(reply)) if !reply.ok => SurvivorAction::Refused(kind),
        Ok(Ok(reply))
            if reply
                .result
                .as_ref()
                .is_some_and(|r| r["state"] == "accepted" && r["instance_id"] == instance) =>
        {
            SurvivorAction::Admitted(kind)
        }
        _ => SurvivorAction::Unknown(kind),
    }
}

async fn check_profile(
    path: &Path,
    main: &Path,
    config: &Path,
    create: bool,
) -> Result<(), String> {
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
        if create {
            match std::fs::create_dir(&path) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error),
            }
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
        let thread = session.thread.clone().expect("created rescue Thread");
        state.send_modify(|s| {
            s.set_scope(Some(Arc::new(Scope {
                instance: instance.to_owned(),
                thread,
                hub: crate::hub::Hub::new(),
                cancel: CancellationToken::new(),
            })));
        });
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

    struct HeldOwner {
        requests: mpsc::Sender<tokio::sync::oneshot::Sender<OwnerReply>>,
        refuse_status: std::sync::atomic::AtomicBool,
    }

    impl Owner for HeldOwner {
        async fn call(
            &self,
            _: Command,
            _: Option<String>,
            _: Option<shellboy::protocol::Origin>,
        ) -> OwnerReply {
            panic!("Rescue actions must target the selected instance")
        }

        async fn call_with_welcome(
            &self,
            command: Command,
            _: Option<String>,
            _: Option<shellboy::protocol::Origin>,
        ) -> Result<(ipc::Welcome, shellboy::protocol::Response<Value>), shellboy::protocol::ApiError>
        {
            assert!(matches!(command, Command::Status(_)));
            if self.refuse_status.load(std::sync::atomic::Ordering::SeqCst) {
                return Err(shellboy::protocol::ApiError::new(
                    ErrorCode::AppNotRunning,
                    "not yet Ready",
                ));
            }
            let welcome = serde_json::from_value(json!({"instance_id":"rescue", "operation_epoch":"fixture", "protocol_version":shellboy::protocol::PROTOCOL_VERSION})).unwrap();
            Ok((welcome, fixture_reply(json!({}))))
        }

        async fn call_selected(
            &self,
            instance: &str,
            command: Command,
            _: Option<&mut (dyn FnMut(&str) + Send)>,
        ) -> OwnerReply {
            assert_eq!(instance, "rescue");
            match command {
                Command::Status(_)
                    if self.refuse_status.load(std::sync::atomic::Ordering::SeqCst) =>
                {
                    let (reply, held) = tokio::sync::oneshot::channel();
                    self.requests.send(reply).await.unwrap();
                    held.await.unwrap()
                }
                Command::Status(_) => Ok(fixture_reply(json!({}))),
                Command::OwnerShutdown(args) => {
                    assert_eq!(args.instance_id, instance);
                    let (reply, held) = tokio::sync::oneshot::channel();
                    self.requests.send(reply).await.unwrap();
                    held.await.unwrap()
                }
                _ => panic!("Unexpected rescue lifecycle request"),
            }
        }
    }

    fn fixture_reply(result: Value) -> shellboy::protocol::Response<Value> {
        serde_json::from_value(json!({"ok":true,"protocol_version":shellboy::protocol::PROTOCOL_VERSION,"operation_id":"fixture","result":result})).unwrap()
    }

    #[tokio::test]
    async fn rescue_return_publishes_console_before_shutdown_and_only_admission_clears_selection() {
        for failed_handoff in [false, true] {
            timeout(std::time::Duration::from_secs(5), async {
            let fixture = super::super::tests::Temp::new();
            let main_owner = ManagedOwner {
                bundled: fixture.0.join("unused-core"), config: fixture.0.join("config.toml"),
                cwd: fixture.0.clone(), log: fixture.0.join("main.log"), data: fixture.0.join("main"),
                env: None, child: None, ready: watch::channel(None).1, stopped: watch::channel(None).1,
                stop_budget: None, instance_id: None, output: None, start_log_offset: Arc::default(),
                rescue: false, starting: None, startup_attempt: None,
            };
            let (mut launcher, mut control) = Rescue::new(&main_owner, &fixture.0);
            std::fs::create_dir(&control.data_dir).unwrap();
            let (report_ready, ready_rx) = watch::channel(None);
            if failed_handoff {
                launcher.owner.ready = ready_rx;
                launcher.state.send_modify(|s| s.phase = Phase::Starting);
            }
            let (requests, mut replies) = mpsc::channel(1);
            let ipc = Arc::new(HeldOwner { requests, refuse_status: failed_handoff.into() });
            let main = super::super::super::State { phase: super::super::super::Phase::Running,
                ..super::super::super::State::starting() };
            let (_main, main) = watch::channel(main);
            let cancel = CancellationToken::new();
            let run = tokio::spawn(launcher.run_with(cancel.clone(), main, ipc.clone()));
            let instance = if failed_handoff { "rescue".to_owned() } else {
                control.state.wait_for(|s| s.survivor.is_some()).await.unwrap().survivor.clone().unwrap()
            };
            let open = || Request::OpenSurvivor { instance: instance.clone(), facts: String::new() };
            let stop = || Request::StopSurvivor { instance: instance.clone() };
            if failed_handoff {
                report_ready.send_replace(Some(instance.clone()));
                replies.recv().await.unwrap().send(Err(shellboy::protocol::ApiError::new(ErrorCode::AppNotRunning, "Ready status failed"))).unwrap();
            } else {
                control.requests.send(open()).await.unwrap();
                let generation = control.state.wait_for(|s| s.phase == Phase::Ready).await.unwrap().generation;
                control.requests.send(Request::Close { generation }).await.unwrap();
            }
            let held = replies.recv().await.unwrap();
            {
                let console = control.state.wait_for(|s| s.phase == Phase::Closed).await.unwrap();
                assert_eq!(console.action, SurvivorAction::Pending(ActionKind::Return));
                assert_eq!(console.survivor.as_deref(), Some(instance.as_str()));
            }
            let refusal = serde_json::from_value(json!({"ok":false,"protocol_version":shellboy::protocol::PROTOCOL_VERSION,
                "operation_id":"fixture","error":{"code":"invalid_state","message":"fixture refusal"}})).unwrap();
            held.send(Ok(refusal)).unwrap();
            assert_eq!(control.state.wait_for(|s| s.action == SurvivorAction::Refused(ActionKind::Return)).await.unwrap().survivor.as_deref(), Some(instance.as_str()));
            control.requests.send(stop()).await.unwrap();
            let held = replies.recv().await.unwrap();
            held.send(Err(shellboy::protocol::ApiError::new(ErrorCode::AppNotRunning, "fixture transport failure"))).unwrap();
            assert_eq!(control.state.wait_for(|s| s.action == SurvivorAction::Unknown(ActionKind::Stop)).await.unwrap().survivor.as_deref(), Some(instance.as_str()));
            ipc.refuse_status.store(true, std::sync::atomic::Ordering::SeqCst);
            control.requests.send(open()).await.unwrap();
            let held = replies.recv().await.unwrap();
            control.state.wait_for(|s| s.action == SurvivorAction::Pending(ActionKind::Open)).await.unwrap();
            held.send(Err(shellboy::protocol::ApiError::new(ErrorCode::AppNotRunning, "fixture status failure"))).unwrap();
            assert_eq!(control.state.wait_for(|s| s.action == SurvivorAction::Unknown(ActionKind::Open)).await.unwrap().survivor.as_deref(), Some(instance.as_str()));
            control.requests.send(stop()).await.unwrap();
            let held = replies.recv().await.unwrap();
            held.send(Ok(fixture_reply(json!({"state":"accepted","instance_id":instance})))).unwrap();
            assert!(control.state.wait_for(|s| s.action == SurvivorAction::Admitted(ActionKind::Stop)).await.unwrap().survivor.is_none());
            cancel.cancel();
            run.await.unwrap();
        }).await.expect("launcher transition did not settle");
        }
    }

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
            check_profile(&rescue, &rescue.join("nested"), &config, true)
                .await
                .is_err()
        );
        assert!(!rescue.exists());
        check_profile(&rescue, &main, &config, true).await.unwrap();
        let saved = rescue.join("fixture-content");
        std::fs::write(&saved, b"retained").unwrap();
        check_profile(&rescue, &main, &config, true).await.unwrap();
        assert_eq!(std::fs::read(saved).unwrap(), b"retained");
        assert!(!main.exists());
        assert!(!config.exists());
    }
}
