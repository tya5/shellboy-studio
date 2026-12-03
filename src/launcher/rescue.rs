//! Launcher-owned rescue session, never a selection of the bridge's primary owner.
use serde::Serialize;
use tokio::sync::{mpsc, watch};

pub(crate) const MAX_MESSAGE: usize = 8 * 1024;

#[derive(Clone)]
pub struct Control {
    pub(crate) requests: mpsc::Sender<Request>,
    pub(crate) state: watch::Receiver<State>,
    pub(crate) data_dir: std::path::PathBuf,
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
    OpenSurvivor {
        instance: String,
        facts: String,
    },
    StopSurvivor {
        instance: String,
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
    Failed,
}

pub struct Scope {
    pub(crate) instance: String,
    pub(crate) thread: String,
    pub(crate) hub: std::sync::Arc<crate::hub::Hub>,
    pub(crate) cancel: tokio_util::sync::CancellationToken,
}

impl std::fmt::Debug for Scope {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("RescueScope")
            .field(&self.instance)
            .field(&self.thread)
            .finish()
    }
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct State {
    pub(crate) generation: u64,
    pub(crate) phase: Phase,
    pub(crate) waiting: bool,
    pub(crate) problem: Option<Problem>,
    pub(crate) thread_id: Option<String>,
    #[serde(skip)]
    pub(crate) scope: Option<std::sync::Arc<Scope>>,
    pub(crate) survivor: Option<String>,
    pub(crate) action: SurvivorAction,
    pub(crate) profile: Option<String>,
}

/// Launcher action progress and admission, not process exit.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(tag = "state", content = "kind", rename_all = "snake_case")]
#[cfg_attr(
    not(any(
        target_os = "macos",
        windows,
        all(target_os = "linux", feature = "linux-desktop")
    )),
    expect(dead_code, reason = "desktop-only action transitions")
)]
pub(crate) enum SurvivorAction {
    #[default]
    Idle,
    Pending(ActionKind),
    Admitted(ActionKind),
    Refused(ActionKind),
    Unknown(ActionKind),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(
    not(any(
        target_os = "macos",
        windows,
        all(target_os = "linux", feature = "linux-desktop")
    )),
    expect(dead_code, reason = "desktop-only action kinds")
)]
pub(crate) enum ActionKind {
    Open,
    Stop,
    Return,
}

impl State {
    #[cfg(any(
        test,
        target_os = "macos",
        windows,
        all(target_os = "linux", feature = "linux-desktop")
    ))]
    pub(crate) fn set_scope(&mut self, next: Option<std::sync::Arc<Scope>>) {
        if let Some(previous) = std::mem::replace(&mut self.scope, next) {
            previous.cancel.cancel();
        }
        self.thread_id = self.scope.as_ref().map(|scope| scope.thread.clone());
    }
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
        "steps": serde_json::from_str::<serde_json::Value>(include_str!("../../web/data/src/startup-steps.json")).expect("valid Studio startup step inventory"),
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
