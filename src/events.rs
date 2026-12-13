//! The single `events.wait` long-poll shared by every tab.
//!
//! Owner: the task that runs `run`. Concurrency: exactly one request in flight to the
//! owner at a time (one ordinary owner slot, held for the poll's duration). A separate
//! bounded status read supplies owner locations after connection or resync. State: the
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
use shellboy::protocol::{ApiError, Command, ErrorCode};
use shellboy_protocol::event_reply::EventsWaitStatus;
use std::{path::PathBuf, sync::Arc, time::Duration};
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

pub async fn run<O: Owner>(
    owner: Arc<O>,
    hub: Arc<Hub>,
    config: PollConfig,
    cancel: CancellationToken,
) {
    run_with_data_dir(owner, hub, config, cancel, None, None).await;
}

pub(crate) async fn run_with_data_dir<O: Owner>(
    owner: Arc<O>,
    hub: Arc<Hub>,
    config: PollConfig,
    cancel: CancellationToken,
    data_dir: Option<PathBuf>,
    startup_attempt: Option<crate::startup_attempt::Input>,
) {
    observe(
        owner,
        hub,
        config,
        cancel,
        data_dir,
        startup_attempt,
        |data_dir| async move { shellboy::app::startup_stage::read_progress(&data_dir).await },
    )
    .await;
}

async fn observe<O, F, Read>(
    owner: Arc<O>,
    hub: Arc<Hub>,
    config: PollConfig,
    cancel: CancellationToken,
    data_dir: Option<PathBuf>,
    startup_attempt: Option<crate::startup_attempt::Input>,
    read_progress: F,
) where
    O: Owner,
    F: Fn(PathBuf) -> Read,
    Read:
        std::future::Future<Output = Option<shellboy::app::startup_stage::Record>> + Send + 'static,
{
    // Dropping the observer also cancels the outstanding sample, if any.
    let mut sample = tokio::task::JoinSet::new();
    type LocationRead = std::pin::Pin<
        Box<
            dyn std::future::Future<Output = (String, String, Option<crate::locations::Locations>)>
                + Send,
        >,
    >;
    enum LocationPublication {
        Unread,
        Reading {
            read: LocationRead,
            newer_demand: bool,
        },
        Published,
    }
    let start_locations = |instance: String, epoch: String| {
        let owner = owner.clone();
        LocationPublication::Reading {
            newer_demand: false,
            read: Box::pin(async move {
                let paths = crate::locations::observe(owner.as_ref(), &instance, &epoch).await;
                (instance, epoch, paths)
            }),
        }
    };
    let mut publication = LocationPublication::Unread;
    let mut cursor: Option<String> = None;
    let mut more = false;
    let mut connected_now = false;
    let mut announced_unreachable = false;
    let mut last_instance: Option<String> = None;
    let mut last_epoch = String::new();
    let mut backoff = config.backoff_min;
    let mut history_demand = hub.history_demand();
    loop {
        let mut args =
            seam::events_args(cursor.clone(), if more { 0 } else { config.long_poll_ms });
        let demand = history_demand.borrow_and_update().clone();
        if cfg!(feature = "next-shellboy") {
            args.history_thread_ids = demand;
        }
        let wait = owner.call_with_welcome(Command::EventsWait(args), None, None);
        tokio::pin!(wait);
        let outcome = loop {
            tokio::select! {
                biased;
                _ = cancel.cancelled() => return,
                outcome = &mut wait => break Some(outcome),
                _ = history_demand.changed(), if cfg!(feature = "next-shellboy") => break None,
                (instance, epoch, locations, newer) = async {
                    let LocationPublication::Reading { read, newer_demand } = &mut publication else { unreachable!() };
                    let (instance, epoch, locations) = read.await;
                    (instance, epoch, locations, *newer_demand)
                }, if matches!(publication, LocationPublication::Reading { .. }) => {
                    publication = match locations {
                        Some(locations) if hub.publish_locations(&instance, &epoch, locations.clone()) => LocationPublication::Published,
                        None if newer => start_locations(instance, epoch),
                        _ => LocationPublication::Unread,
                    };
                }

            }
        };
        let Some(outcome) = outcome else { continue };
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
        let protocol_refusal = refusal.and_then(crate::owner::protocol_version_refusal);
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
                if !announced_unreachable {
                    crate::diagnostics::line(&format!(
                        "shellboy-studio: owner unreachable: {reason}"
                    ));
                }
                let stage = if let Some(data_dir) = data_dir.as_deref() {
                    shellboy::app::startup_stage::read(data_dir).await
                } else {
                    None
                };
                connected_now = false;
                publication = LocationPublication::Unread;
                hub.live_clear(); // the owner is gone, and with it the text it held
                cursor = None;
                more = false;
                hub.owner_unreachable(stage, protocol_refusal, !announced_unreachable);
                announced_unreachable = true;
                let _ = sample.try_join_next();
                if sample.is_empty()
                    && let (Some(data_dir), Some(attempt)) = (&data_dir, &startup_attempt)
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
        let summary_capable = welcome
            .capabilities
            .iter()
            .any(|cap| cap == "events.thread_summary");
        let history_capable = welcome
            .capabilities
            .iter()
            .any(|cap| cap == "events.history_image");
        let instance = Some(welcome.instance_id.clone());
        let restarted = last_instance
            .as_deref()
            .is_some_and(|last| last != welcome.instance_id);
        let owner_transition =
            if !connected_now || restarted || last_epoch != welcome.operation_epoch {
                let event = if restarted {
                    OwnerEvent::Restarted
                } else {
                    OwnerEvent::Connected
                };
                let mut next = connected(
                    instance.clone(),
                    welcome.protocol_version,
                    welcome.owner_version,
                );
                if let crate::envelope::OwnerState::Connected { info } = &mut next {
                    info.operation_epoch = Some(welcome.operation_epoch.clone());
                    if cfg!(feature = "next-shellboy") {
                        info.capabilities
                            .extend(welcome.capabilities.into_iter().filter(|capability| {
                                matches!(
                                    capability.as_str(),
                                    "history.window.placement"
                                        | "events.thread_summary"
                                        | "events.history_image"
                                )
                            }));
                    }
                }
                Some((next, event))
            } else {
                None
            };
        connected_now = true;
        last_instance = instance;
        last_epoch = welcome.operation_epoch;
        let from = cursor.replace(result.change_cursor.clone());
        more = result.more;
        let reset = matches!(
            result.status,
            EventsWaitStatus::Baseline | EventsWaitStatus::ResyncRequired
        );
        let changes = matches!(result.status, EventsWaitStatus::Changed)
            .then_some(result.changes.as_slice())
            .unwrap_or_default();
        let owner_changed = owner_transition.is_some();
        if owner_changed {
            publication = LocationPublication::Unread;
        }
        let status_demand = owner_changed || reset || result.status == EventsWaitStatus::Changed;

        let ends = result.attempt_ends.unwrap_or_default();
        let history = if history_capable && !owner_changed && !reset {
            changes.iter().find_map(|change| {
                let image = change.history.as_ref()?;
                let end = ends.iter().find(|end| {
                    end.thread_id == change.thread_id
                        && end.seq <= change.seq
                        && end.reply_id.as_deref() == Some(image.row.node_id.as_str())
                        && end.outcome
                            == shellboy_protocol::event_reply::EventAttemptOutcome::Adopted
                });
                let mut change = change.clone();
                change.summary = None;
                Some(crate::envelope::HistoryOffer {
                    change,
                    end: end.cloned(),
                })
            })
        } else {
            None
        };
        let summaries = from
            .filter(|_| summary_capable && !owner_changed && !reset && !changes.is_empty())
            .map(|from| crate::envelope::SummaryPage {
                from,
                to: result.change_cursor,
                changes: changes
                    .iter()
                    .map(|change| shellboy_protocol::event_reply::EventChange {
                        thread_id: change.thread_id.clone(),
                        seq: change.seq,
                        summary: change.summary.clone(),
                        history: None,
                    })
                    .collect(),
            });
        hub.apply_events(
            owner_transition,
            changes.iter().map(|change| change.thread_id.as_str()),
            text,
            ends,
            EventUpdate {
                reset,
                resync: owner_changed || matches!(result.status, EventsWaitStatus::ResyncRequired),
                config_changed: result.config_changed,
                index_changed: result.index_changed,
                retention_changed: result.retention_changed,
                shell_placements: result.shell_placement_changes,
                output: result.output.unwrap_or_default(),
                summaries,
                history,
            },
        );
        if status_demand {
            match &mut publication {
                LocationPublication::Unread => {
                    publication = start_locations(welcome.instance_id, last_epoch.clone())
                }
                LocationPublication::Reading { newer_demand, .. } => *newer_demand = true,
                LocationPublication::Published => {}
            }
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
    type StatusReply = (Reply, oneshot::Sender<()>);
    type StatusScript = (
        mpsc::UnboundedSender<()>,
        Mutex<mpsc::UnboundedReceiver<StatusReply>>,
    );
    struct ScriptedOwner(Mutex<mpsc::UnboundedReceiver<Reply>>, Option<StatusScript>);

    impl Owner for ScriptedOwner {
        async fn call_with_welcome(
            &self,
            command: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Reply {
            if matches!(command, Command::Status(_)) {
                return match &self.1 {
                    Some((entered, status)) => {
                        entered.send(()).unwrap();
                        let (reply, received) = status.lock().await.recv().await.unwrap();
                        let _ = received.send(());
                        reply
                    }
                    None => Err(ApiError::new(ErrorCode::InvalidState, "status unavailable")),
                };
            }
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
    async fn observer_publishes_handshake_refusal_and_replaces_it_with_welcome_facts() {
        let data = crate::startup_attempt::ProgressTestDir::new();
        let stage_path = data.path().join("startup-stage.json");
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        let cancel = CancellationToken::new();
        let (replies, script) = mpsc::unbounded_channel();
        let (status_replies, status_script) = mpsc::unbounded_channel();
        let (entered, mut reads) = mpsc::unbounded_channel();
        let welcome = || Welcome {
            protocol_version: shellboy::protocol::PROTOCOL_VERSION,
            instance_id: "replacement".into(),
            operation_epoch: "replacement.0".into(),
            capabilities: vec![],
            owner_version: Some("fixture owner build".into()),
        };
        let cut = |status: &str| {
            Ok((
                welcome(),
                Response::success(
                    "replacement:1",
                    json!({
                        "status": status, "change_cursor": "cursor", "changes": [], "more": false,
                        "config_changed": false, "index_changed": false, "retention_changed": false
                    }),
                ),
            ))
        };
        let exercise = async {
            std::fs::write(&stage_path, "\"database\"").unwrap();
            replies
                .send(Err(ApiError::new(
                    ErrorCode::ProtocolMismatch,
                    "endpoint metadata changed",
                )))
                .unwrap();
            tab.wake.notified().await;
            assert_eq!(hub.take(&tab).1, OwnerState::Unreachable);
            assert_eq!(
                hub.startup_stages().borrow().0,
                Some(shellboy::shared::startup::StartupStage::Database)
            );
            std::fs::remove_file(&stage_path).unwrap();
            let client = shellboy::protocol::PROTOCOL_VERSION;
            let error = ApiError::new(ErrorCode::ProtocolMismatch, "Core says update the client")
                .details(json!({
                    "client_protocol_version": client, "owner_protocol_version": client + 1,
                }));
            replies.send(Err(error.clone())).unwrap();
            tab.wake.notified().await;
            let (pending, owner) = hub.take(&tab);
            assert_eq!(pending.owner, Some(OwnerEvent::Unreachable));
            assert_eq!(
                owner,
                OwnerState::ProtocolRefused {
                    refusal: crate::owner::protocol_version_refusal(&error).unwrap()
                }
            );
            assert_eq!(hub.startup_stages().borrow().0, None);
            replies.send(cut("baseline")).unwrap();
            tab.wake.notified().await;
            let (pending, owner) = hub.take(&tab);
            assert_eq!(pending.owner, Some(OwnerEvent::Connected));
            assert!(matches!(owner, OwnerState::Connected { info }
                if info.owner_version.as_deref() == Some("fixture owner build")
                    && info.protocol_version == shellboy::protocol::PROTOCOL_VERSION
                    && info.locations.is_none()));
            reads.recv().await.unwrap(); // Hold the first read across a same-epoch resync.
            replies.send(cut("resync_required")).unwrap();
            tab.wake.notified().await;
            let (pending, owner) = hub.take(&tab);
            assert!(pending.resync);
            assert!(matches!(owner, OwnerState::Connected { info } if info.locations.is_none()));
            let (received, refused) = oneshot::channel();
            status_replies
                .send((
                    Err(ApiError::new(ErrorCode::InvalidState, "status unavailable")),
                    received,
                ))
                .unwrap();
            refused.await.unwrap();
            reads.recv().await.unwrap(); // No additional Events cut has been supplied.
            let (received, _) = oneshot::channel();
            status_replies
                .send((
                    Ok((
                        welcome(),
                        Response::success("replacement:status", json!({"data_dir":"/owner/data"})),
                    )),
                    received,
                ))
                .unwrap();
            tab.wake.notified().await;
            let (pending, owner) = hub.take(&tab);
            assert!(pending.locations);
            assert_eq!(pending.owner, None);
            assert!(matches!(owner, OwnerState::Connected { info }
                if info.locations.as_ref().is_some_and(|paths| paths.data_dir.as_deref() == Some("/owner/data") && paths.config_path.is_none())));
            cancel.cancel();
        };
        let observer = run_with_data_dir(
            Arc::new(ScriptedOwner(
                Mutex::new(script),
                Some((entered, Mutex::new(status_script))),
            )),
            hub.clone(),
            PollConfig::default(),
            cancel.clone(),
            Some(data.path().to_owned()),
            None,
        );
        tokio::time::timeout(Duration::from_secs(5), async {
            tokio::join!(observer, exercise);
        })
        .await
        .expect("observer must publish both handshake outcomes");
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
            tab.wake.notified().await;
            assert_eq!(hub.take(&tab).0.owner, Some(OwnerEvent::Connected));
            replies
                .send(Err(ApiError::new(ErrorCode::AppNotRunning, "starting")))
                .unwrap();
            started.await.unwrap();
            tab.wake.notified().await;
            assert!(matches!(hub.owner_state(), OwnerState::Unreachable));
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
            tab.wake.notified().await;
            assert!(
                matches!(hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some("ready"))
            );
            assert_eq!(hub.take(&tab).0.owner, Some(OwnerEvent::Connected));
            input.send(Event::Ready).await;
            cancel.cancel();
            drop(release);
        };
        let observer = observe(
            Arc::new(ScriptedOwner(Mutex::new(script), None)),
            hub.clone(),
            PollConfig::default(),
            cancel.clone(),
            Some(data.path().to_owned()),
            Some(input.clone()),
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
