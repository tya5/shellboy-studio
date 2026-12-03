//! Launcher-owned rescue session, never a selection of the bridge's primary owner.
use serde::Serialize;
use tokio::sync::{mpsc, watch};

pub(crate) const MAX_MESSAGE: usize = 8 * 1024;

#[derive(Debug, Clone)]
pub struct Control {
    pub(crate) requests: mpsc::Sender<Request>,
    pub(crate) state: watch::Receiver<State>,
}

#[cfg_attr(
    not(any(
        target_os = "macos",
        windows,
        all(target_os = "linux", feature = "linux-desktop")
    )),
    expect(
        dead_code,
        reason = "only the desktop launcher consumes rescue commands and publishes outcomes"
    )
)]
pub(crate) enum Request {
    Open {
        facts: String,
    },
    Send {
        generation: u64,
        text: String,
        outcome: tokio::sync::oneshot::Sender<SendOutcome>,
    },
    Close {
        generation: u64,
    },
}

#[cfg_attr(
    not(any(
        target_os = "macos",
        windows,
        all(target_os = "linux", feature = "linux-desktop")
    )),
    expect(
        dead_code,
        reason = "only the desktop launcher consumes rescue commands and publishes outcomes"
    )
)]
pub(crate) enum SendOutcome {
    Accepted,
    Refused,
    Unconfirmed,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    #[default]
    Closed,
    Starting,
    Ready,
    Stopping,
    Failed,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct State {
    pub(crate) generation: u64,
    pub(crate) phase: Phase,
    pub(crate) waiting: bool,
    pub(crate) problem: Option<Problem>,
    pub(crate) thread_id: Option<String>,
    pub(crate) profile: Option<String>,
    pub(crate) earlier_messages: bool,
    pub(crate) messages: Vec<Message>,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(
    not(any(
        target_os = "macos",
        windows,
        all(target_os = "linux", feature = "linux-desktop")
    )),
    expect(
        dead_code,
        reason = "only the desktop launcher consumes rescue commands and publishes outcomes"
    )
)]
pub(crate) enum Problem {
    OwnerUnavailable,
    ReplyUnconfirmed,
    MessageNotApplied,
    ShutdownUnconfirmed,
}

#[derive(Debug, Clone, Serialize)]
pub(crate) struct Message {
    pub(crate) sequence: u64,
    pub(crate) human: bool,
    pub(crate) text: String,
    pub(crate) truncated: bool,
}

#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
impl State {
    // Bounded view only. The rescue owner retains the complete Thread in its profile.
    pub(crate) fn append(&mut self, mut message: Message) {
        // Charge encoded rebuildable text against the existing 8 MiB frame
        // bound; reserve space for the envelope and the bounded profile path.
        const BUDGET: usize = shellboy::protocol::MAX_FRAME_BYTES - 64 * 1024;
        message.sequence = self.messages.last().map_or(1, |last| last.sequence + 1);
        self.messages.push(message);
        if let Ok(encoded) = serde_json::to_vec(&self.messages)
            && encoded.len() > BUDGET
        {
            let mut excess = encoded.len() - BUDGET;
            let first = self
                .messages
                .iter()
                .take_while(|entry| {
                    if excess == 0 {
                        return false;
                    }
                    excess = excess.saturating_sub(
                        serde_json::to_vec(entry).map_or(0, |bytes| bytes.len() + 1),
                    );
                    true
                })
                .count();
            self.messages.drain(..first);
            self.earlier_messages = true;
        }
    }
}

/// Stable, structured counterparts of the Starting plan and Copy details.
pub(crate) fn startup_context(
    lifecycle: &super::State,
    observed: Option<shellboy::shared::startup::StartupStage>,
    progress: Option<&serde_json::Value>,
    data: &std::path::Path,
    studio_log: Option<&str>,
    core_log: Option<&str>,
) -> String {
    use super::Failure;
    use serde_json::json;
    let stage = observed.or(lifecycle.startup_stage);
    let failure = lifecycle.failure.as_ref().map(|kind| match kind {
        Failure::OwnerFailure(_) => "owner_failure",
        Failure::ProtocolMismatch(_) => "protocol_mismatch",
        Failure::ExitedBeforeReady(_) => "exited_before_ready",
        Failure::Configuration(_) => "configuration",
    });
    // The bridge supplies only validated current-attempt progress. No log contents,
    // diagnostic strings, configuration values or exception prose are copied.
    json!({
        "steps": ["preparing", "opening", "before", "updating", "after", "settling", "services"],
        "progress": progress,
        "interruption": progress.and_then(|record| record.get("interruption")),
        "copy_details": { "phase": lifecycle.phase, "stage": stage, "failure": failure,
            "data_directory": data, "studio_log": studio_log, "core_log": core_log }
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::Path;

    #[test]
    fn rescue_context_includes_safe_copy_details_and_omits_diagnostic_prose() {
        let mut main = super::super::State::starting();
        main.failure = Some(super::super::Failure::Configuration("raw exception".into()));
        main.startup_diagnostic = Some("raw diagnostic".into());
        let record =
            json!({"stage":"database_quick_check", "interruption":"restart_read_only_check"});
        let projection = startup_context(
            &main,
            None,
            Some(&record),
            Path::new("data"),
            Some("studio.log"),
            Some("owner.log"),
        );
        let context: serde_json::Value = serde_json::from_str(&projection).unwrap();
        assert!(
            context["steps"]
                .as_array()
                .unwrap()
                .contains(&json!("settling"))
        );
        assert_eq!(context["progress"], record);
        assert_eq!(context["interruption"], "restart_read_only_check");
        assert_eq!(context["copy_details"]["failure"], "configuration");
        assert_eq!(context["copy_details"]["core_log"], "owner.log");
        assert!(!projection.contains("raw exception") && !projection.contains("raw diagnostic"));
    }
}
