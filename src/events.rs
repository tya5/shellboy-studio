//! The single `events.wait` long-poll shared by every tab.
//!
//! Owner: the task that runs `run`. Concurrency: exactly one request in flight to the
//! owner at a time (one ordinary owner slot, held for the poll's duration). State: the
//! opaque cursor and the last seen instance, in memory only. Shutdown: the cancellation
//! token; dropping the in-flight call closes its connection. No queue, no buffer.
//!
//! Hints are not data. The loop never reads Thread facts; it tells the hub which Threads
//! changed and lets tabs re-read through the proxy. There is no polling stand-in: when the
//! owner is unreachable the loop only retries `events.wait` with capped exponential backoff.
use crate::{
    envelope::OwnerEvent,
    hub::{EventUpdate, Hub, connected},
    owner::Owner,
    seam,
};
use shellboy::protocol::{ApiError, Command, ErrorCode, EventsWaitStatus};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio_util::sync::CancellationToken;

#[cfg(unix)]
pub(crate) const LOCAL_SERVICE_DEADLINE: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy)]
pub struct PollConfig {
    /// Server-side wait per call (the design's 30 s; the owner returns `timeout` after it).
    pub long_poll_ms: u64,
    pub backoff_min: Duration,
    pub backoff_max: Duration,
}

impl Default for PollConfig {
    fn default() -> Self {
        Self {
            long_poll_ms: 30_000,
            backoff_min: Duration::from_millis(250),
            backoff_max: Duration::from_secs(10),
        }
    }
}

pub enum ObserverMode {
    NoGuide,
    Rescue(Arc<crate::launcher::rescue::Scope>),
    Personal {
        config_dir: PathBuf,
        data_dir: PathBuf,
    },
    Desktop {
        data_dir: PathBuf,
        publish: tokio::sync::watch::Sender<Option<crate::desktop_guides::OwnerIdentity>>,
        startup_attempt: Option<crate::startup_attempt::Input>,
    },
}

impl ObserverMode {
    fn data_dir(&self) -> Option<&Path> {
        match self {
            Self::NoGuide | Self::Rescue(_) => None,
            Self::Personal { data_dir, .. } | Self::Desktop { data_dir, .. } => Some(data_dir),
        }
    }
}

pub async fn run<O: Owner>(
    owner: Arc<O>,
    hub: Arc<Hub>,
    config: PollConfig,
    cancel: CancellationToken,
) {
    run_with_guide(owner, hub, config, cancel, ObserverMode::NoGuide).await;
}

pub(crate) async fn run_rescue<O: Owner>(
    owner: Arc<O>,
    scope: Arc<crate::launcher::rescue::Scope>,
    config: PollConfig,
) {
    run_with_guide(
        owner,
        scope.hub.clone(),
        config,
        scope.cancel.clone(),
        ObserverMode::Rescue(scope),
    )
    .await;
}

pub async fn run_with_guide<O: Owner>(
    owner: Arc<O>,
    hub: Arc<Hub>,
    config: PollConfig,
    cancel: CancellationToken,
    mode: ObserverMode,
) {
    observe(owner, hub, config, cancel, mode, |data_dir| async move {
        shellboy::app::startup_stage::read_progress(&data_dir).await
    })
    .await;
}

async fn observe<O, F, Read>(
    owner: Arc<O>,
    hub: Arc<Hub>,
    config: PollConfig,
    cancel: CancellationToken,
    mode: ObserverMode,
    read_progress: F,
) where
    O: Owner,
    F: Fn(PathBuf) -> Read,
    Read:
        std::future::Future<Output = Option<shellboy::app::startup_stage::Record>> + Send + 'static,
{
    // Dropping the observer also cancels the outstanding sample, if any.
    let mut sample = tokio::task::JoinSet::new();
    let mut cursor: Option<String> = None;
    let mut more = false;
    let mut connected_now = false;
    let mut announced_unreachable = false;
    let mut last_instance: Option<String> = None;
    let mut backoff = config.backoff_min;
    loop {
        let mut args =
            seam::events_args(cursor.clone(), if more { 0 } else { config.long_poll_ms });
        if let ObserverMode::Rescue(scope) = &mode {
            args.thread_ids.push(scope.thread.clone());
        }
        let request = async {
            if let ObserverMode::Rescue(scope) = &mode {
                owner
                    .call_selected(&scope.welcome.instance_id, Command::EventsWait(args), None)
                    .await
                    .map(|response| (scope.welcome.clone(), response))
            } else {
                owner
                    .call_with_welcome(Command::EventsWait(args), None, None)
                    .await
                    .map(|(welcome, reply)| (Arc::new(welcome), reply))
            }
        };
        let outcome = tokio::select! {
            biased;
            _ = cancel.cancelled() => return,
            outcome = request => outcome,
        };
        // "Local IPC work capacity is busy": nothing was applied. Routine for a looping client:
        // keep the cursor and the connection state, wait, and poll again (events-and-external-protocol 2.5).
        let refusal = match &outcome {
            Err(error) => Some(error),
            Ok((_, response)) if !response.ok => response.error.as_ref(),
            Ok(_) => None,
        };
        if refusal.is_some_and(is_capacity_busy) {
            tokio::select! {
                _ = cancel.cancelled() => return,
                _ = tokio::time::sleep(backoff) => {}
            }
            backoff = (backoff * 2).min(config.backoff_max);
            continue;
        }
        let decoded = match outcome {
            Ok((welcome, response)) if response.ok => response
                .result
                .clone()
                .ok_or_else(|| "events.wait reply has no result".to_owned())
                .and_then(seam::decode_events_result)
                .map(|(result, text)| (welcome, result, text)),
            Ok((_, response)) => Err(response
                .error
                .map(|e| format!("{:?}: {}", e.code, e.message))
                .unwrap_or_else(|| "owner refused events.wait".into())),
            Err(error) => Err(format!("{:?}: {}", error.code, error.message)),
        };
        let (welcome, result, text) = match decoded {
            Ok(ok) => ok,
            Err(reason) => {
                if let ObserverMode::Rescue(scope) = &mode {
                    scope.cancel.cancel();
                    return;
                }
                if !announced_unreachable {
                    crate::diagnostics::line(&format!(
                        "shellboy-studio: owner unreachable: {reason}"
                    ));
                }
                let stage = if let Some(data_dir) = mode.data_dir() {
                    shellboy::app::startup_stage::read(data_dir).await
                } else {
                    None
                };
                if connected_now && let ObserverMode::Desktop { publish, .. } = &mode {
                    publish.send_replace(None);
                }
                connected_now = false;
                hub.live_clear(); // the owner is gone, and with it the text it held
                cursor = None;
                more = false;
                hub.owner_unreachable(stage, !announced_unreachable);
                announced_unreachable = true;
                let _ = sample.try_join_next();
                if sample.is_empty()
                    && let ObserverMode::Desktop {
                        data_dir,
                        startup_attempt: Some(attempt),
                        ..
                    } = &mode
                {
                    let attempt = attempt.clone();
                    let read = read_progress(data_dir.clone());
                    sample.spawn(async move { attempt.sample(read).await });
                }
                tokio::select! {
                    _ = cancel.cancelled() => return,
                    _ = tokio::time::sleep(backoff) => {}
                }
                backoff = (backoff * 2).min(config.backoff_max);
                continue;
            }
        };
        backoff = config.backoff_min;
        announced_unreachable = false;
        let instance = Some(welcome.instance_id.clone());
        let restarted = last_instance
            .as_deref()
            .is_some_and(|last| last != welcome.instance_id);
        let owner_transition = if !connected_now || restarted {
            #[cfg(feature = "next-shellboy")]
            if let ObserverMode::Personal {
                config_dir,
                data_dir,
            } = &mode
            {
                tokio::select! {
                    _ = cancel.cancelled() => return,
                    () = crate::guide_preference::register_with_diagnostics(owner.as_ref(), config_dir, data_dir) => {},
                }
            }
            let event = if restarted {
                OwnerEvent::Restarted
            } else {
                OwnerEvent::Connected
            };
            Some((connected(instance.clone()), event))
        } else {
            None
        };
        connected_now = true;
        last_instance = instance;
        cursor = Some(result.change_cursor);
        more = result.more;
        let reset = matches!(
            result.status,
            EventsWaitStatus::Baseline | EventsWaitStatus::ResyncRequired
        );
        let changes = matches!(result.status, EventsWaitStatus::Changed)
            .then_some(result.changes.as_slice())
            .unwrap_or_default();
        let owner_changed = owner_transition.is_some();
        hub.apply_events(
            owner_transition,
            changes.iter().map(|change| change.thread_id.as_str()),
            text,
            result.attempt_ends.unwrap_or_default(),
            EventUpdate {
                reset,
                resync: owner_changed || matches!(result.status, EventsWaitStatus::ResyncRequired),
                config_changed: result.config_changed,
                shell_placements: result.shell_placement_changes,
            },
        );
        if let ObserverMode::Desktop { publish, .. } = &mode {
            let identity = crate::desktop_guides::OwnerIdentity {
                instance_id: welcome.instance_id.clone(),
            };
            publish.send_if_modified(|current| {
                if current.as_ref() == Some(&identity) {
                    return false;
                }
                *current = Some(identity);
                true
            });
        }
    }
}

/// The owner's refusal when its ordinary slots are full: `invalid_state`, phase `admission`,
/// `request_may_have_been_applied: false` (Shellboy `src/ipc/server.rs`).
fn is_capacity_busy(error: &ApiError) -> bool {
    error.code == ErrorCode::InvalidState
        && error.details.as_ref().is_some_and(|d| {
            d.get("phase").and_then(|v| v.as_str()) == Some("admission")
                && d.get("request_may_have_been_applied")
                    .and_then(|v| v.as_bool())
                    == Some(false)
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        envelope::OwnerState,
        startup_attempt::{Admission, Event},
    };
    use serde_json::{Value, json};
    use shellboy::{
        ipc::Welcome,
        protocol::{Origin, Response},
    };
    use tokio::sync::{Mutex, mpsc, oneshot};

    type Reply = Result<(Welcome, Response<Value>), ApiError>;
    struct ScriptedOwner(Mutex<mpsc::UnboundedReceiver<Reply>>);

    impl Owner for ScriptedOwner {
        async fn call_with_welcome(
            &self,
            command: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Reply {
            assert!(matches!(command, Command::EventsWait(_)));
            self.0.lock().await.recv().await.unwrap()
        }

        async fn call(
            &self,
            _: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Result<Response<Value>, ApiError> {
            panic!("observer must use events.wait with Welcome")
        }
    }

    #[tokio::test]
    async fn observer_reconnects_while_the_rich_sample_is_held() {
        let data = crate::startup_attempt::ProgressTestDir::new();
        std::fs::write(data.path().join("startup-stage.json"), "\"database\"").unwrap();
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        let cancel = CancellationToken::new();
        let (input, admission) = Admission::channel();
        let (replies, script) = mpsc::unbounded_channel();
        let (publish, mut identity) = tokio::sync::watch::channel(None);
        let (entered, started) = oneshot::channel();
        let (release, held) = oneshot::channel::<()>();
        let channels = std::sync::Mutex::new(Some((entered, held)));
        let ready = || {
            Ok((
                Welcome {
                    protocol_version: shellboy::protocol::PROTOCOL_VERSION,
                    instance_id: "ready".into(),
                    operation_epoch: "ready.0".into(),
                    capabilities: vec![],
                    owner_version: None,
                },
                Response::success(
                    "ready:1",
                    json!({
                        "status": "baseline", "change_cursor": "cursor", "changes": [], "more": false,
                        "config_changed": false, "index_changed": false, "retention_changed": false
                    }),
                ),
            ))
        };
        let exercise = async {
            input.send(Event::Starting(uuid::Uuid::nil())).await;
            replies.send(ready()).unwrap();
            identity.wait_for(Option::is_some).await.unwrap();
            assert_eq!(hub.take(&tab).0.owner, Some(OwnerEvent::Connected));
            replies
                .send(Err(ApiError::new(ErrorCode::AppNotRunning, "starting")))
                .unwrap();
            started.await.unwrap();
            assert!(identity.borrow().is_none());
            assert_eq!(hub.take(&tab).0.owner, Some(OwnerEvent::Unreachable));
            assert_eq!(
                hub.startup_stages().borrow().0,
                Some(shellboy::shared::startup::StartupStage::Database)
            );
            // One more unreachable retry while the first read is held, then a ready owner.
            replies
                .send(Err(ApiError::new(ErrorCode::AppNotRunning, "starting")))
                .unwrap();
            replies.send(ready()).unwrap();
            identity.wait_for(|value| value.is_some()).await.unwrap();
            assert!(
                matches!(hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some("ready"))
            );
            assert_eq!(hub.take(&tab).0.owner, Some(OwnerEvent::Connected));
            input.send(Event::Ready).await;
            cancel.cancel();
            drop(release);
        };
        let observer = observe(
            Arc::new(ScriptedOwner(Mutex::new(script))),
            hub.clone(),
            PollConfig::default(),
            cancel.clone(),
            ObserverMode::Desktop {
                data_dir: data.path().to_owned(),
                publish,
                startup_attempt: Some(input.clone()),
            },
            |_| {
                let (entered, held) = channels
                    .lock()
                    .unwrap()
                    .take()
                    .expect("only one sample may be dispatched while held");
                async {
                    entered.send(()).unwrap();
                    let _ = held.await;
                    None
                }
            },
        );
        tokio::time::timeout(Duration::from_secs(5), async {
            tokio::join!(observer, admission.run(&hub, &cancel), exercise);
        })
        .await
        .expect("observer must reconnect before releasing the rich read");
    }
}
