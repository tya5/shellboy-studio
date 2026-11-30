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
use std::{sync::Arc, time::Duration};
use tokio_util::sync::CancellationToken;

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
    run_with_guide(owner, hub, config, cancel, None, None).await;
}

pub async fn run_with_guide<O: Owner>(
    owner: Arc<O>,
    hub: Arc<Hub>,
    config: PollConfig,
    cancel: CancellationToken,
    guide: Option<(std::path::PathBuf, std::path::PathBuf)>,
    mut setup_done: Option<tokio::sync::oneshot::Receiver<()>>,
) {
    let mut cursor: Option<String> = None;
    let mut more = false;
    let mut connected_now = false;
    let mut announced_unreachable = false;
    let mut last_instance: Option<String> = None;
    let mut backoff = config.backoff_min;
    loop {
        let args = seam::events_args(cursor.clone(), if more { 0 } else { config.long_poll_ms });
        let observation = owner.call_with_welcome(Command::EventsWait(args), None, None);
        tokio::pin!(observation);
        let outcome = loop {
            tokio::select! {
                biased;
                _ = cancel.cancelled() => return,
                _ = async { setup_done.as_mut().unwrap().await }, if setup_done.is_some() => {
                    setup_done = None;
                    // An owner observed during desktop setup still needs its pointer reconciled.
                    if connected_now {
                        register_guide(owner.as_ref(), guide.as_ref(), &cancel).await;
                    }
                }
                outcome = &mut observation => break outcome,
            }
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
                if !announced_unreachable {
                    crate::diagnostics::line(&format!(
                        "shellboy-studio: owner unreachable: {reason}"
                    ));
                }
                let stage = if let Some((_, data_dir)) = &guide {
                    shellboy::app::startup_stage::read(data_dir).await
                } else {
                    None
                };
                hub.owner_unreachable(stage, !announced_unreachable);
                announced_unreachable = true;
                connected_now = false;
                hub.live_clear(); // the owner is gone, and with it the text it held
                cursor = None;
                more = false;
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
            if setup_done.is_none() {
                register_guide(owner.as_ref(), guide.as_ref(), &cancel).await;
                if cancel.is_cancelled() {
                    return;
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
            },
        );
    }
}

async fn register_guide<O: Owner>(
    owner: &O,
    guide: Option<&(std::path::PathBuf, std::path::PathBuf)>,
    cancel: &CancellationToken,
) {
    #[cfg(feature = "next-shellboy")]
    if let Some((config_dir, data_dir)) = guide {
        let registration = crate::guide_preference::register(owner, config_dir, data_dir);
        tokio::select! {
            biased;
            _ = cancel.cancelled() => {},
            result = tokio::time::timeout(Duration::from_secs(10), registration) => {
                match result {
                    Ok(Ok(())) => {},
                    Ok(Err(error)) => crate::diagnostics::line(&format!("shellboy-studio: guide registration: {error}")),
                    Err(_) => crate::diagnostics::line("shellboy-studio: guide registration timed out"),
                }
            }
        }
    }
    #[cfg(not(feature = "next-shellboy"))]
    let _ = (owner, guide, cancel);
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
