//! The single `events.wait` long-poll shared by every tab.
//!
//! Owner: the task that runs `run`. Concurrency: exactly one shared wait in flight to the
//! owner at a time (one ordinary owner slot, held for the poll's duration). A separate
//! bounded status read supplies owner locations after connection or resync. State: the
//! opaque cursor and the last seen instance, in memory only. Shutdown: the cancellation
//! token; dropping the in-flight call closes its connection. No queue, no buffer.
//!
//! Ordinary hints are not execution data. The selected execution is qualified by a one-shot
//! baseline and then delivered by the wait itself. There is no polling stand-in: when the
//! owner is unreachable the loop only retries `events.wait` with capped exponential backoff.
use crate::{
    envelope::OwnerEvent,
    hub::{EventUpdate, ExecutionDemand, Hub, connected},
    owner::Owner,
    seam,
};
use shellboy::protocol::{ApiError, Command, ErrorCode, EventCursor, ThreadGetArgs};
use shellboy_protocol::event_reply::{
    EventsWaitStatus, ThreadExecutionBaseline, ThreadExecutionChange,
};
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
    type BaselineRead = std::pin::Pin<
        Box<dyn std::future::Future<Output = Option<ThreadExecutionBaseline>> + Send>,
    >;
    let mut execution_demand = hub.execution_demand();
    let mut selected: Option<ExecutionDemand> = None;
    let mut execution_cut = None;
    let mut baseline_needed = false;
    let mut baseline: Option<BaselineRead> = None;
    let mut named_changed = hub.named_watch_changed();
    let mut last_named = 0;
    // A relayed call that no Core served retires the open wait (Studio #645); the loop takes its
    // failure path once per report and never re-announces that loss.
    let mut losses = hub.losses();
    let mut losses_seen = *losses.borrow_and_update();
    loop {
        let mut args =
            seam::events_args(cursor.clone(), if more { 0 } else { config.long_poll_ms });
        let demand = history_demand.borrow_and_update().clone();
        if cfg!(feature = "next-shellboy") {
            args.history_thread_ids = demand;
        }
        let next_selection = execution_demand.borrow_and_update().clone();
        if selected != next_selection {
            selected = next_selection;
            execution_cut = None;
            baseline = None;
            baseline_needed = selected.is_some();
        }
        args.execution_thread_id = selected.as_ref().map(|d| d.thread_id.clone());
        if baseline_needed
            && let (Some(demand), Some(instance)) = (&selected, &last_instance)
            && connected_now
            && cursor.is_some()
        {
            baseline_needed = false;
            let owner = owner.clone();
            let thread_id = demand.thread_id.clone();
            let instance = instance.clone();
            let epoch = last_epoch.clone();
            baseline = Some(Box::pin(async move {
                let (welcome, reply) = owner
                    .call_with_welcome(
                        Command::ThreadGet(ThreadGetArgs {
                            thread_id: Some(thread_id.clone()),
                            display: false,
                            include_execution: true,
                        }),
                        None,
                        None,
                    )
                    .await
                    .ok()?;
                if !reply.ok || welcome.instance_id != instance || welcome.operation_epoch != epoch
                {
                    return None;
                }
                let result: ThreadExecutionBaseline = serde_json::from_value(reply.result?).ok()?;
                (result.execution.thread_id == thread_id).then_some(result)
            }));
        }
        named_changed.borrow_and_update();
        // A fence joins only a wait whose cursor is of the instance the fence
        // was read from; any other gives up its fence (`lost`) and is not sent.
        let (named, selected_named) = loop {
            let (named, selected) = hub.named_watch(last_named);
            let Some(cut) = cursor.as_deref() else {
                break (named, None);
            };
            match selected {
                Some((session, fence)) if !same_instance(&fence.page_cursor, cut) => {
                    hub.lose_named_fence(session, &fence);
                }
                selected => break (named, selected),
            }
        };
        if named {
            args.named_request_recipient = Some("human".into());
            args.named_request_fence = selected_named.as_ref().map(|(_, fence)| fence.clone());
        }
        let history_keys = args.history_thread_ids.clone();
        let wait = owner.call_with_welcome(Command::EventsWait(args), None, None);
        tokio::pin!(wait);
        // A report not yet taken: this wait is never sent; the failure path runs (Studio #645).
        let retired = *losses.borrow() != losses_seen;
        let outcome = loop {
            tokio::select! {
                biased;
                _ = cancel.cancelled() => return,
                outcome = &mut wait, if !retired => break Some(outcome),
                // After the wait: a wait that settled first is still retired by `apply_events` below.
                _ = losses.wait_for(|losses| *losses != losses_seen) => break Some(Err(ApiError::new(ErrorCode::AppNotRunning, NO_CORE_REPORTED))),
                _ = execution_demand.changed() => break None,
                result = async { baseline.as_mut().expect("guarded baseline").await }, if baseline.is_some() => {
                    baseline = None;
                    if let (Some(demand), Some(result)) = (&selected, result)
                        && let Ok(cut) = EventCursor::decode(&result.change_cursor)
                        && Some(cut.instance_id.as_str()) == last_instance.as_deref()
                        && execution_cut.is_none_or(|seq| seq <= cut.seq)
                    {
                        execution_cut = Some(cut.seq);
                        hub.publish_execution(demand, Some(result.execution));
                    }
                }
                _ = history_demand.changed(), if cfg!(feature = "next-shellboy") => break None,
                _ = named_changed.changed() => break None,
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
        // A wait's failure belongs to whoever supplied its arguments (Studio #604). Core answered and
        // refused a wait that carried one tab's fence: that tab gives up the fence (`lost`, a new
        // baseline) and the wait goes again at once without it. Only a wait made of the bridge's own
        // arguments, or no answer at all, can change the owner state below. A Core that is stopping is
        // not that tab's fence (Studio #645).
        if let (Ok((_, response)), Some((session, fence))) = (&outcome, &selected_named)
            && !response.ok
            && !crate::owner::no_core_served(Ok(response))
        {
            hub.lose_named_fence(*session, fence);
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
                baseline = None;
                baseline_needed = selected.is_some();
                execution_cut = None;
                if let Some(demand) = &selected {
                    hub.publish_execution(demand, None);
                }
                connected_now = false;
                publication = LocationPublication::Unread;
                hub.live_clear(); // the owner is gone, and with it the text it held
                cursor = None;
                more = false;
                // A report already gave every tab this loss; consume it once, announce nothing more.
                let reported = *losses.borrow_and_update() != losses_seen;
                losses_seen = *losses.borrow();
                hub.owner_unreachable(stage, protocol_refusal, !announced_unreachable && !reported);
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
                    if welcome
                        .capabilities
                        .iter()
                        .any(|cap| cap == "events.thread_execution")
                    {
                        info.capabilities.push("events.thread_execution".into());
                    }
                    if welcome
                        .capabilities
                        .iter()
                        .any(|cap| cap == "events.named_request_fence")
                    {
                        info.capabilities.push("events.named_request_fence".into());
                    }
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
        let ordinary = changes.iter().filter(|change| {
            change.pending_hold.is_none()
                || change.thread_facts_seq.is_some()
                || change.history_revision.is_some()
                || change.history_coverage_lost
                || change.history.is_some()
                || change.active.is_some()
                || change.summary.is_some()
        });
        let owner_changed = owner_transition.is_some();
        if owner_changed {
            publication = LocationPublication::Unread;
        }
        let status_demand = owner_changed
            || reset
            || ordinary.clone().next().is_some()
            || result.config_changed
            || result.index_changed
            || result.retention_changed;

        if let Some((session, _)) = &selected_named {
            last_named = *session;
        }
        let named = (named || owner_changed || reset)
            .then(|| crate::hub::NamedEvent::from_reply(selected_named, &result));

        if let Some(demand) = &selected {
            if owner_changed || reset {
                baseline = None;
                baseline_needed = true;
                execution_cut = None;
                hub.publish_execution(demand, None);
            } else if let Ok(cut) = EventCursor::decode(&result.change_cursor)
                && Some(cut.instance_id.as_str()) == last_instance.as_deref()
                && execution_cut.is_none_or(|seq| seq < cut.seq)
            {
                match result.execution_change {
                    Some(ThreadExecutionChange::Current { execution })
                        if execution.thread_id == demand.thread_id =>
                    {
                        execution_cut = Some(cut.seq);
                        hub.publish_execution(demand, Some(execution));
                    }
                    Some(ThreadExecutionChange::Gap { thread_id })
                        if thread_id == demand.thread_id =>
                    {
                        baseline = None;
                        baseline_needed = true;
                        execution_cut = Some(cut.seq);
                        hub.publish_execution(demand, None);
                    }
                    _ => {}
                }
            }
        }

        let ends = result.attempt_ends.unwrap_or_default();
        let history_changes = if history_capable && !owner_changed && !reset {
            changes
        } else {
            &[]
        };
        let history_unchanged = history_unchanged(
            &history_keys,
            history_changes,
            text.as_deref().unwrap_or_default(),
        );
        let summaries = from
            .filter(|from| {
                summary_capable && !owner_changed && !reset && *from != result.change_cursor
            })
            .map(|from| crate::envelope::SummaryPage {
                from,
                to: result.change_cursor,
                coverage_lost: false,
                changes: ordinary
                    .clone()
                    .map(|change| shellboy_protocol::event_reply::EventChange {
                        thread_id: change.thread_id.clone(),
                        seq: change.seq,
                        summary: change.summary.clone(),
                        active: change.active,
                        active_unchanged: change.active_unchanged,
                        history_revision: None,
                        outputs: change.outputs.clone(),
                        history_coverage_lost: false,
                        pending_hold: None,
                        thread_facts_seq: change.thread_facts_seq,
                        history: None,
                    })
                    .collect(),
            });
        let published = hub.apply_events(
            owner_transition,
            ordinary.map(|change| change.thread_id.as_str()),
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
                history_changes,
                history_unchanged,
                named,
                open_calls: result
                    .open_calls
                    .map(|calls| (calls, result.open_calls_incomplete)),
                losses_seen: Some(losses_seen),
            },
        );
        // A report accepted while this wait was open: it is not a recovery. `losses` has moved, so
        // the next wait is never sent and the failure path runs.
        if !published {
            continue;
        }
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

/// Why the loop retired its wait: a relayed call found no Core (Studio #645).
const NO_CORE_REPORTED: &str = "a relayed call found no Core";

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

/// Requested History keys whose one page of changes needs no History read. Core omits
/// `history_revision` for a requested key whose selected path did not move (protocol.md,
/// selected History after-images), but only the reservation commit's bare change is fully
/// answered by what the page carries: the reply's declared position (#538). Any other change
/// without a revision (an accepted input, an attempt end) moves placement facts that only a
/// read delivers, so it keeps its read.
fn history_unchanged(
    keys: &[String],
    changes: &[shellboy_protocol::event_reply::EventChange],
    declarations: &[crate::live::Entry],
) -> std::collections::BTreeSet<String> {
    keys.iter()
        .filter(|id| {
            declarations
                .iter()
                .any(|entry| entry.thread_id == **id && entry.position.is_some())
        })
        .filter(|id| {
            let mut keyed = changes
                .iter()
                .filter(|change| change.thread_id == **id)
                .peekable();
            keyed.peek().is_some()
                && keyed.all(|change| {
                    change.history_revision.is_none()
                        && !change.history_coverage_lost
                        && change.history.is_none()
                })
        })
        .cloned()
        .collect()
}

fn same_instance(fence: &str, cursor: &str) -> bool {
    matches!(
        (EventCursor::decode(fence), EventCursor::decode(cursor)),
        (Ok(fence), Ok(cursor)) if fence.instance_id == cursor.instance_id
    )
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

    #[test]
    fn only_a_declared_reservation_change_that_left_the_path_needs_no_read() {
        let change = |thread: &str, fields: Value| -> shellboy_protocol::event_reply::EventChange {
            let mut value = json!({"thread_id": thread, "seq": 1});
            value
                .as_object_mut()
                .unwrap()
                .extend(fields.as_object().unwrap().clone());
            serde_json::from_value(value).unwrap()
        };
        let declaration = |thread: &str, position: bool| crate::live::Entry {
            thread_id: thread.into(),
            attempt_id: "a".into(),
            reply_id: Some("r".into()),
            input_through_node_id: None,
            input_operation_id: None,
            position: position.then_some(shellboy_protocol::history_reply::ReplyPosition {
                revision: 5,
                ordinal: 5,
            }),
            position_superseded: false,
            gap: false,
            deltas: Vec::new(),
        };
        let keys = [
            "kept", "bare", "moved", "lost", "twice", "unplaced", "absent",
        ]
        .map(String::from);
        let changes = [
            change("kept", json!({})),
            // An accepted input or an attempt end: no revision, but nothing declared a placement.
            change("bare", json!({})),
            change("moved", json!({"history_revision": 4})),
            change("lost", json!({"history_coverage_lost": true})),
            change("twice", json!({})),
            change("twice", json!({"history_revision": 5})),
            change("unplaced", json!({})),
            change("unrequested", json!({})),
        ];
        let declarations = [
            declaration("kept", true),
            declaration("moved", true),
            declaration("lost", true),
            declaration("twice", true),
            declaration("unplaced", false),
            declaration("absent", true),
            declaration("unrequested", true),
        ];
        assert_eq!(
            history_unchanged(&keys, &changes, &declarations),
            std::collections::BTreeSet::from(["kept".to_owned()])
        );
    }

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

    struct ExecutionOwner(mpsc::UnboundedSender<(Command, oneshot::Sender<Value>)>);

    impl Owner for ExecutionOwner {
        async fn call_with_welcome(
            &self,
            command: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Reply {
            if matches!(command, Command::Status(_)) {
                return Err(ApiError::new(ErrorCode::InvalidState, "no locations"));
            }
            let (send, receive) = oneshot::channel();
            self.0.send((command, send)).unwrap();
            let result = receive.await.unwrap();
            Ok((
                Welcome {
                    protocol_version: shellboy::protocol::PROTOCOL_VERSION,
                    instance_id: "execution-owner".into(),
                    operation_epoch: "execution-owner.0".into(),
                    capabilities: vec!["events.thread_execution".into()],
                    owner_version: None,
                },
                Response::success("execution-owner:1", result),
            ))
        }

        async fn call(
            &self,
            _: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Result<Response<Value>, ApiError> {
            unreachable!()
        }
    }

    #[tokio::test]
    async fn selected_execution_joins_one_wait_and_repairs_only_a_scoped_gap() {
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        let cancel = CancellationToken::new();
        let (send, mut commands) = mpsc::unbounded_channel();
        let observer = tokio::spawn(run(
            Arc::new(ExecutionOwner(send)),
            hub.clone(),
            PollConfig::default(),
            cancel.clone(),
        ));
        let cursor = |seq| {
            EventCursor {
                v: 1,
                instance_id: "execution-owner".into(),
                seq,
            }
            .encode()
        };
        let page = |seq, status, changes, execution_change| {
            json!({
                "status": status, "change_cursor": cursor(seq), "changes": changes, "more": false,
                "config_changed": false, "index_changed": false, "retention_changed": false,
                "execution_change": execution_change,
            })
        };
        let image = |run_id: Value| json!({"thread_id":"selected","run_id":run_id,"turn_id":null,"recovering":false});
        let exercise = async {
            let (Command::EventsWait(args), initial) = commands.recv().await.unwrap() else {
                panic!("initial shared wait")
            };
            assert!(args.execution_thread_id.is_none());
            initial
                .send(page(1, "baseline", json!([]), Value::Null))
                .unwrap();
            let (Command::EventsWait(_), unselected) = commands.recv().await.unwrap() else {
                panic!("ordinary wait")
            };
            assert!(hub.take(&tab).0.resync);
            hub.watch(&tab, vec!["other".into()], false, None).unwrap();
            hub.select_execution(&tab, 1, Some("selected".into()))
                .unwrap();
            let (Command::EventsWait(args), selected) = commands.recv().await.unwrap() else {
                panic!("shared wait must be armed before baseline")
            };
            assert!(unselected.is_closed());
            assert!(args.thread_ids.is_empty());
            assert_eq!(args.execution_thread_id.as_deref(), Some("selected"));
            assert_eq!(args.change_cursor, Some(cursor(1)));
            let (Command::ThreadGet(args), baseline) = commands.recv().await.unwrap() else {
                panic!("one-shot execution baseline")
            };
            assert!(args.include_execution);
            assert_eq!(args.thread_id.as_deref(), Some("selected"));
            selected
                .send(page(
                    2,
                    "changed",
                    json!([{"thread_id":"other","seq":2}]),
                    Value::Null,
                ))
                .unwrap();
            let (Command::EventsWait(args), current) = commands.recv().await.unwrap() else {
                panic!("ordinary hints must not reread")
            };
            assert_eq!(args.change_cursor, Some(cursor(2)));
            assert!(hub.take(&tab).0.threads.contains_key("other"));
            current
                .send(page(
                    3,
                    "changed",
                    json!([]),
                    json!({"status":"current","execution":image(json!("live"))}),
                ))
                .unwrap();
            let (Command::EventsWait(_), gap) = commands.recv().await.unwrap() else {
                panic!("shared continuation")
            };
            assert_eq!(
                hub.take(&tab)
                    .0
                    .execution
                    .unwrap()
                    .1
                    .unwrap()
                    .run_id
                    .as_deref(),
                Some("live")
            );
            baseline
                .send(json!({"execution":image(json!("older")),"change_cursor":cursor(2)}))
                .unwrap();
            gap.send(page(
                4,
                "changed",
                json!([]),
                json!({"status":"gap","thread_id":"selected"}),
            ))
            .unwrap();
            let (Command::EventsWait(args), next) = commands.recv().await.unwrap() else {
                panic!("repair must not replace the wait")
            };
            assert_eq!(args.change_cursor, Some(cursor(4)));
            assert_eq!(hub.take(&tab).0.execution, Some((1, None)));
            let (Command::ThreadGet(args), repair) = commands.recv().await.unwrap() else {
                panic!("one gap permits repair")
            };
            assert!(args.include_execution);
            repair
                .send(json!({"execution":image(Value::Null),"change_cursor":cursor(5)}))
                .unwrap();
            let idle = loop {
                if let Some((1, Some(fact))) = hub.take(&tab).0.execution {
                    break fact;
                }
                tab.wake.notified().await;
            };
            assert!(idle.run_id.is_none());
            next.send(page(4, "timeout", json!([]), Value::Null))
                .unwrap();
            let (Command::EventsWait(args), _later) = commands.recv().await.unwrap() else {
                panic!("no read on timeout")
            };
            assert_eq!(
                args.change_cursor,
                Some(cursor(4)),
                "the baseline cursor is not a global continuation"
            );
            cancel.cancel();
        };
        crate::test_hang::guard("the reconnect exercise", exercise).await;
        observer.await.unwrap();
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
        crate::test_hang::guard("the observer to publish both handshake outcomes", async {
            tokio::join!(observer, exercise);
        })
        .await;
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
        crate::test_hang::guard(
            "the observer to reconnect before releasing the rich read",
            async {
                tokio::join!(observer, admission.run(&hub, &cancel), exercise);
            },
        )
        .await;
    }

    struct WaitOwner(
        mpsc::UnboundedSender<(shellboy::protocol::EventsWaitArgs, oneshot::Sender<Reply>)>,
    );

    impl Owner for WaitOwner {
        async fn call_with_welcome(
            &self,
            command: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Reply {
            let Command::EventsWait(args) = command else {
                return Err(ApiError::new(ErrorCode::InvalidState, "no locations"));
            };
            let (send, receive) = oneshot::channel();
            self.0.send((args, send)).unwrap();
            receive.await.unwrap()
        }

        async fn call(
            &self,
            _: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Result<Response<Value>, ApiError> {
            unreachable!()
        }
    }

    fn cut(instance: &str, seq: u64) -> String {
        EventCursor {
            v: 1,
            instance_id: instance.into(),
            seq,
        }
        .encode()
    }

    fn welcome(instance: &str) -> Welcome {
        Welcome {
            protocol_version: shellboy::protocol::PROTOCOL_VERSION,
            instance_id: instance.into(),
            operation_epoch: format!("{instance}.0"),
            capabilities: vec!["events.named_request_fence".into()],
            owner_version: None,
        }
    }

    /// Core answers and refuses the wait, as it does for a fence outside its cut.
    fn refused(instance: &str) -> Reply {
        Ok((
            welcome(instance),
            Response::failure(
                "wait",
                ApiError::new(
                    ErrorCode::CursorExpired,
                    "Named request fence is outside this owner cut",
                ),
            ),
        ))
    }

    fn cut_page(instance: &str, status: &str, seq: u64) -> Reply {
        Ok((
            welcome(instance),
            Response::success(
                "wait",
                json!({
                    "status": status, "change_cursor": cut(instance, seq), "changes": [],
                    "more": false, "config_changed": false, "index_changed": false,
                    "retention_changed": false,
                }),
            ),
        ))
    }

    fn answer(reply: oneshot::Sender<Reply>, value: Reply) {
        assert!(reply.send(value).is_ok(), "the wait is still open");
    }

    fn inbox(page_cursor: Option<String>) -> Option<crate::envelope::NamedWatch> {
        Some(crate::envelope::NamedWatch {
            fence: page_cursor.map(|page_cursor| {
                serde_json::from_value(json!({"page_cursor": page_cursor})).unwrap()
            }),
        })
    }

    /// Two inbox tabs on one shared wait.
    struct TwoTabs {
        hub: Arc<Hub>,
        first: crate::hub::SessionGuard,
        second: crate::hub::SessionGuard,
        waits:
            mpsc::UnboundedReceiver<(shellboy::protocol::EventsWaitArgs, oneshot::Sender<Reply>)>,
        cancel: CancellationToken,
        observer: tokio::task::JoinHandle<()>,
    }

    impl TwoTabs {
        fn start() -> Self {
            let hub = Hub::new();
            let (first, _) = hub.register().unwrap();
            let (second, _) = hub.register().unwrap();
            hub.watch(&first, vec![], false, inbox(None)).unwrap();
            hub.watch(&second, vec![], false, inbox(None)).unwrap();
            let cancel = CancellationToken::new();
            let (send, waits) = mpsc::unbounded_channel();
            let observer = tokio::spawn(run(
                Arc::new(WaitOwner(send)),
                hub.clone(),
                PollConfig::default(),
                cancel.clone(),
            ));
            Self {
                hub,
                first,
                second,
                waits,
                cancel,
                observer,
            }
        }

        /// What one tab was sent since the last look, on a connection to `instance`
        /// that no tab has seen change.
        fn named_offer(
            &self,
            tab: &crate::hub::SessionGuard,
            instance: &str,
        ) -> Option<crate::envelope::NamedOffer> {
            let (pending, owner) = self.hub.take(tab);
            assert_eq!(pending.owner, None);
            assert!(
                matches!(owner, OwnerState::Connected { info } if info.instance_id.as_deref() == Some(instance))
            );
            pending.named
        }

        async fn finish(self) {
            self.cancel.cancel();
            self.observer.await.unwrap();
        }
    }

    #[tokio::test]
    async fn a_tab_fence_of_the_old_instance_never_joins_the_wait_after_a_restart() {
        let mut tabs = TwoTabs::start();
        let exercise = async {
            let (_, reply) = tabs.waits.recv().await.unwrap();
            answer(reply, cut_page("old", "baseline", 1));
            let (_, reply) = tabs.waits.recv().await.unwrap();
            for tab in [&tabs.first, &tabs.second] {
                assert!(tabs.hub.take(tab).0.named.unwrap().reset);
            }
            tabs.hub
                .watch(&tabs.first, vec![], false, inbox(Some(cut("old", 1))))
                .unwrap();
            let (args, reply_with_fence) = tabs.waits.recv().await.unwrap();
            assert!(reply.is_closed());
            assert!(args.named_request_fence.is_some());
            // Core restarts: no owner answers, then the new instance does.
            answer(
                reply_with_fence,
                Err(ApiError::new(ErrorCode::AppNotRunning, "restarting")),
            );
            let (args, reply) = tabs.waits.recv().await.unwrap();
            assert_eq!(args.change_cursor, None);
            answer(reply, cut_page("new", "baseline", 5));
            let (_, reply) = tabs.waits.recv().await.unwrap();
            for tab in [&tabs.first, &tabs.second] {
                assert!(tabs.hub.take(tab).0.named.unwrap().reset);
            }

            // The first tab offers its kept fence of the old instance again.
            tabs.hub
                .watch(&tabs.first, vec![], false, inbox(Some(cut("old", 1))))
                .unwrap();
            let (args, next) = tabs.waits.recv().await.unwrap();
            assert!(reply.is_closed());
            assert_eq!(args.change_cursor, Some(cut("new", 5)));
            assert_eq!(args.named_request_fence, None);
            assert!(tabs.named_offer(&tabs.first, "new").unwrap().reset);
            assert_eq!(tabs.named_offer(&tabs.second, "new"), None);
            answer(next, cut_page("new", "timeout", 5));
            let (args, _) = tabs.waits.recv().await.unwrap();
            assert_eq!(args.named_request_fence, None);
            assert_eq!(tabs.named_offer(&tabs.first, "new"), None, "lost once");
            assert_eq!(tabs.named_offer(&tabs.second, "new"), None);
        };
        crate::test_hang::guard("an old fence after a Core restart", exercise).await;
        tabs.finish().await;
    }

    #[tokio::test]
    async fn a_restart_between_two_waits_gives_up_the_fence_without_unreachable() {
        let mut tabs = TwoTabs::start();
        let exercise = async {
            let (_, reply) = tabs.waits.recv().await.unwrap();
            answer(reply, cut_page("old", "baseline", 1));
            let (_, reply) = tabs.waits.recv().await.unwrap();
            for tab in [&tabs.first, &tabs.second] {
                assert!(tabs.hub.take(tab).0.named.unwrap().reset);
            }
            tabs.hub
                .watch(&tabs.first, vec![], false, inbox(Some(cut("old", 1))))
                .unwrap();
            let (args, reply_with_fence) = tabs.waits.recv().await.unwrap();
            assert!(reply.is_closed());
            assert!(args.named_request_fence.is_some());
            answer(reply_with_fence, cut_page("old", "timeout", 1));
            // Core restarts before the next wait, which still carries the old cut and fence.
            let (args, reply) = tabs.waits.recv().await.unwrap();
            assert_eq!(args.change_cursor, Some(cut("old", 1)));
            assert!(args.named_request_fence.is_some());
            answer(reply, cut_page("new", "resync_required", 5));
            let (args, next) = tabs.waits.recv().await.unwrap();
            assert_eq!(args.change_cursor, Some(cut("new", 5)));
            assert_eq!(args.named_request_fence, None);
            for tab in [&tabs.first, &tabs.second] {
                let (pending, owner) = tabs.hub.take(tab);
                assert_eq!(pending.owner, Some(OwnerEvent::Restarted));
                assert!(pending.named.unwrap().reset);
                assert!(matches!(owner, OwnerState::Connected { .. }));
            }
            answer(next, cut_page("new", "timeout", 5));
            let (args, _) = tabs.waits.recv().await.unwrap();
            assert_eq!(args.named_request_fence, None);
            assert_eq!(tabs.named_offer(&tabs.first, "new"), None, "lost once");
            assert_eq!(tabs.named_offer(&tabs.second, "new"), None);
        };
        crate::test_hang::guard("a Core restart between two waits", exercise).await;
        tabs.finish().await;
    }

    /// Both tabs take their baseline on one instance; returns the open wait.
    async fn connected_tabs(tabs: &mut TwoTabs) -> oneshot::Sender<Reply> {
        let (_, reply) = tabs.waits.recv().await.unwrap();
        answer(reply, cut_page("i", "baseline", 1));
        let (_, reply) = tabs.waits.recv().await.unwrap();
        for tab in [&tabs.first, &tabs.second] {
            assert!(tabs.hub.take(tab).0.named.unwrap().reset);
        }
        reply
    }

    #[tokio::test]
    async fn a_refused_fence_of_the_same_instance_is_lost_by_its_tab_only() {
        let mut tabs = TwoTabs::start();
        let exercise = async {
            let reply = connected_tabs(&mut tabs).await;
            // A fence ahead of the clock: Core refuses the whole wait that carries it.
            let ahead = cut("i", 9);
            tabs.hub
                .watch(&tabs.first, vec![], false, inbox(Some(ahead.clone())))
                .unwrap();
            let (args, with_fence) = tabs.waits.recv().await.unwrap();
            assert!(reply.is_closed());
            assert_eq!(
                args.named_request_fence.map(|fence| fence.page_cursor),
                Some(ahead.clone())
            );
            answer(with_fence, refused("i"));
            // The wait goes on at once, from the same cut, without the fence.
            let (args, next) = tabs.waits.recv().await.unwrap();
            assert_eq!(args.change_cursor, Some(cut("i", 1)));
            assert_eq!(args.named_request_fence, None);
            assert!(tabs.named_offer(&tabs.first, "i").unwrap().reset);
            assert_eq!(tabs.named_offer(&tabs.second, "i"), None);
            // The tab offers the lost fence again: it does not join, and no wait is refused for it.
            tabs.hub
                .watch(&tabs.first, vec![], false, inbox(Some(ahead)))
                .unwrap();
            answer(next, cut_page("i", "timeout", 2));
            let (args, open) = tabs.waits.recv().await.unwrap();
            assert_eq!(args.change_cursor, Some(cut("i", 2)));
            assert_eq!(args.named_request_fence, None);
            assert_eq!(tabs.named_offer(&tabs.first, "i"), None);
            assert_eq!(tabs.named_offer(&tabs.second, "i"), None);
            // A new baseline brings a new fence, which joins as usual.
            tabs.hub
                .watch(&tabs.first, vec![], false, inbox(Some(cut("i", 2))))
                .unwrap();
            let (args, _joined) = tabs.waits.recv().await.unwrap();
            assert!(open.is_closed());
            assert_eq!(
                args.named_request_fence.map(|fence| fence.page_cursor),
                Some(cut("i", 2))
            );
        };
        crate::test_hang::guard("a refused fence of the same instance", exercise).await;
        tabs.finish().await;
    }

    #[tokio::test]
    async fn a_refused_wait_without_a_fence_still_makes_the_owner_unreachable() {
        let mut tabs = TwoTabs::start();
        let exercise = async {
            let reply = connected_tabs(&mut tabs).await;
            answer(reply, refused("i"));
            let (args, _next) = tabs.waits.recv().await.unwrap();
            assert_eq!(args.change_cursor, None);
            for tab in [&tabs.first, &tabs.second] {
                let (pending, owner) = tabs.hub.take(tab);
                assert_eq!(pending.owner, Some(OwnerEvent::Unreachable));
                assert!(matches!(owner, OwnerState::Unreachable));
            }
        };
        crate::test_hang::guard("a refused wait without a fence", exercise).await;
        tabs.finish().await;
    }

    // ---- Studio #645: a relayed call that no Core served ----

    #[tokio::test]
    async fn a_report_and_a_success_of_the_open_fenced_wait_at_once_are_one_loss_then_one_return() {
        let mut tabs = TwoTabs::start();
        let exercise = async {
            let reply = connected_tabs(&mut tabs).await;
            tabs.hub
                .watch(&tabs.first, vec![], false, inbox(Some(cut("i", 1))))
                .unwrap();
            let (args, with_fence) = tabs.waits.recv().await.unwrap();
            assert!(reply.is_closed());
            assert!(args.named_request_fence.is_some());
            // In one step: a relayed call found no Core, and the open fenced wait succeeds.
            assert!(tabs.hub.report_no_core(tabs.hub.waits(), None));
            answer(with_fence, cut_page("i", "timeout", 1));
            for tab in [&tabs.first, &tabs.second] {
                let (pending, owner) = tabs.hub.take(tab);
                assert_eq!(pending.owner, Some(OwnerEvent::Unreachable));
                assert!(matches!(owner, OwnerState::Unreachable));
            }
            // The success is retired, not taken as a return: the failure path dropped the cut.
            let (args, back) = tabs.waits.recv().await.unwrap();
            assert_eq!(args.change_cursor, None);
            assert_eq!(args.named_request_fence, None);
            for tab in [&tabs.first, &tabs.second] {
                let (pending, owner) = tabs.hub.take(tab);
                assert_eq!(pending.owner, None, "the loss is announced once");
                assert!(matches!(owner, OwnerState::Unreachable));
            }
            answer(back, cut_page("i", "baseline", 2));
            let (_, routine) = tabs.waits.recv().await.unwrap();
            for tab in [&tabs.first, &tabs.second] {
                assert_eq!(tabs.hub.take(tab).0.owner, Some(OwnerEvent::Connected));
            }
            answer(routine, cut_page("i", "timeout", 2));
            let (_, _open) = tabs.waits.recv().await.unwrap();
            for tab in [&tabs.first, &tabs.second] {
                assert_eq!(tabs.hub.take(tab).0.owner, None, "one Connected, not two");
            }
        };
        crate::test_hang::guard("a report and a success at once", exercise).await;
        tabs.finish().await;
    }

    #[tokio::test]
    async fn a_report_from_an_attempt_before_the_return_changes_nothing() {
        let mut tabs = TwoTabs::start();
        let exercise = async {
            let _open = connected_tabs(&mut tabs).await;
            // Two calls take the count; the first finds no Core and is reported.
            let before = tabs.hub.waits();
            assert!(tabs.hub.report_no_core(before, None));
            let (args, back) = tabs.waits.recv().await.unwrap();
            assert_eq!(args.change_cursor, None);
            answer(back, cut_page("new", "baseline", 1));
            let (_, _routine) = tabs.waits.recv().await.unwrap();
            for tab in [&tabs.first, &tabs.second] {
                assert_eq!(tabs.hub.take(tab).0.owner, Some(OwnerEvent::Restarted));
            }
            // The second ends after the return: a wait has succeeded since it began.
            assert!(!tabs.hub.report_no_core(before, None));
            for tab in [&tabs.first, &tabs.second] {
                let (pending, owner) = tabs.hub.take(tab);
                assert_eq!(pending.owner, None);
                assert!(
                    matches!(owner, OwnerState::Connected { info } if info.instance_id.as_deref() == Some("new"))
                );
            }
        };
        crate::test_hang::guard("a late report", exercise).await;
        tabs.finish().await;
    }

    #[tokio::test]
    async fn a_fenced_wait_refused_by_a_stopping_core_is_the_owners_loss_not_the_tabs() {
        let mut tabs = TwoTabs::start();
        let exercise = async {
            let reply = connected_tabs(&mut tabs).await;
            tabs.hub
                .watch(&tabs.first, vec![], false, inbox(Some(cut("i", 1))))
                .unwrap();
            let (args, with_fence) = tabs.waits.recv().await.unwrap();
            assert!(reply.is_closed());
            assert!(args.named_request_fence.is_some());
            answer(
                with_fence,
                Ok((
                    welcome("i"),
                    Response::failure(
                        "wait",
                        ApiError::new(ErrorCode::AppNotRunning, "Owner request queue closed"),
                    ),
                )),
            );
            let (args, _next) = tabs.waits.recv().await.unwrap();
            assert_eq!(args.change_cursor, None);
            assert_eq!(args.named_request_fence, None);
            for tab in [&tabs.first, &tabs.second] {
                let (pending, owner) = tabs.hub.take(tab);
                assert_eq!(pending.owner, Some(OwnerEvent::Unreachable));
                assert!(matches!(owner, OwnerState::Unreachable));
            }
        };
        crate::test_hang::guard("a fenced wait refused by a stopping Core", exercise).await;
        tabs.finish().await;
    }
}
