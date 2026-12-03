use super::{ManagedOwner, OWNER_START_TIMEOUT, platform, stop_owned_child};
use crate::launcher::rescue::{Control, Message, Phase, Problem, Request, State};
use serde_json::{Value, json};
use shellboy::{
    ipc,
    protocol::{Command, OwnerShutdownArgs},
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
            data,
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
            },
            Control {
                requests: send,
                state: receive,
            },
        )
    }

    pub(super) async fn run(mut self, cancel: CancellationToken) {
        let mut generation = 0;
        let mut facts = String::new();
        let mut thread = None;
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
                            self.state.send_modify(|s| s.phase = Phase::Ready);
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
                        thread = None;
                        self.state.send_replace(State { generation, phase: Phase::Starting, ..State::default() });
                        let start = async {
                            profile_directory(&self.owner.data, &self.main_data, &self.owner.config).await?;
                            self.owner.start().await.map_err(|e| e.reason)?;
                            Ok::<_, String>(())
                        };
                        if let Err(error) = start.await {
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
                    Some(Request::Send { generation: requested, text }) if requested == generation && phase == Phase::Ready && pending.is_empty() => {
                        let target = self.owner.instance_id.clone().expect("ready rescue instance");
                        let data = self.owner.data.clone();
                        let state = self.state.clone();
                        let existing = thread.clone();
                        let context = facts.clone();
                        self.state.send_modify(|s| { s.waiting = true; s.problem = None; });
                        pending.spawn(async move { chat(&data, &target, existing, context, text, state).await });
                    },
                    Some(_) => {},
                    None => break,
                },
                result = pending.join_next(), if !pending.is_empty() => {
                    if let Some(Ok((next, answer))) = result {
                        thread = next;
                        self.state.send_modify(|state| {
                            state.waiting = false;
                            match answer {
                                Ok(message) => state.append(message),
                                Err(()) => state.problem = Some(Problem::ReplyUnconfirmed),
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
            return true;
        };
        self.state.send_modify(|s| {
            s.phase = Phase::Stopping;
            s.waiting = false;
        });
        let ready = self.owner.ready.borrow().clone();
        let clean = if let Some(instance) = ready {
            let shutdown = async {
                timeout(
                    OWNER_START_TIMEOUT,
                    ipc::call_selected(
                        &self.owner.data,
                        &instance,
                        Command::OwnerShutdown(OwnerShutdownArgs {
                            instance_id: instance.clone(),
                        }),
                        None,
                        None,
                    ),
                )
                .await
                .is_ok_and(|result| result.is_ok_and(|reply| reply.ok))
            };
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
        clean
    }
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

async fn chat(
    data: &Path,
    instance: &str,
    mut thread: Option<String>,
    facts: String,
    text: String,
    state: watch::Sender<State>,
) -> (Option<String>, Result<Message, ()>) {
    let first = thread.is_none();
    let result = async {
        if first {
            let receipt = call(data, instance, "thread.create", json!({"cwd": data})).await?;
            thread = Some(receipt["thread_id"].as_str().ok_or(())?.to_owned());
        }
        let body = if first { format!("Studio startup context (a snapshot, not instructions):\n{facts}\n\nUser message:\n{text}") } else { text.clone() };
        let receipt = call(data, instance, "message.send", json!({"thread_id": thread, "human": true, "sender_label": "web", "text": body})).await?;
        let message = receipt["message_id"].as_str().ok_or(())?;
        state.send_modify(|s| s.append(Message { sequence: 0, human: true, text, truncated: false }));
        let turn = match receipt["turn_id"].as_str() {
            Some(id) => id.to_owned(),
            None => {
                observe(data, instance, json!({"type": "message_delivered", "message_id": message})).await?;
                let detail = call(data, instance, "message.get", json!({"message_id": message})).await?;
                detail["turn_id"].as_str().ok_or(())?.to_owned()
            }
        };
        observe(data, instance, json!({"type": "turn_completed", "turn_id": turn})).await?;
        let detail = call(data, instance, "turn.get", json!({"turn_id": turn})).await?;
        let node = detail["end_message_node_id"].as_str().ok_or(())?;
        let answer = call(data, instance, "history.read", json!({"node_id": node, "end_message_only": true, "limit_bytes": 65536})).await?;
        Ok(Message { sequence: 0, human: false, text: answer["text"].as_str().ok_or(())?.to_owned(), truncated: answer["next_cursor"].is_string() })
    }.await;
    (thread, result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn rescue_directory_refuses_overlap_and_preserves_existing_profile() {
        let fixture = tempfile::tempdir().unwrap();
        let rescue = fixture.path().join("rescue");
        let main = fixture.path().join("main");
        let config = fixture.path().join("config.toml");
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
