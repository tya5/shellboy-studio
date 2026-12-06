//! The bundled launcher's lifecycle; ordinary CLI bridges have no launcher channel.
use tokio::sync::{mpsc, watch};

pub mod maintenance;

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Restart,
    Start,
    Stop,
    Exit,
    ClearLogs,
    Vacuum,
}
impl Action {
    pub fn maintenance(self) -> Option<maintenance::MaintenanceAction> {
        match self {
            Self::ClearLogs => Some(maintenance::MaintenanceAction::ClearLogs),
            Self::Vacuum => Some(maintenance::MaintenanceAction::Vacuum),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request {
    pub action: Action,
    pub instance_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Starting,
    Running,
    Stopping,
    Stopped,
    Exited,
    Failed,
    External,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StopOutcome {
    Clean,
    Unconfirmed,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct State {
    pub phase: Phase,
    pub instance_id: Option<String>,
    pub ready_at_ms: Option<u64>,
    pub automatic_restart_available: bool,
    pub restarted_after: Option<String>,
    pub failure: Option<Failure>,
    pub stop_outcome: Option<StopOutcome>,
    pub maintenance: Option<maintenance::Maintenance>,
    pub startup_stage: Option<shellboy::shared::startup::StartupStage>,
    pub startup_diagnostic: Option<String>,
    pub studio_log: Option<String>,
    pub core_log: Option<String>,
    pub setup_warning: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "kind", content = "message", rename_all = "snake_case")]
pub enum Failure {
    OwnerFailure(String),
    ProtocolMismatch(crate::owner::ProtocolRefusal),
    ExitedBeforeReady(String),
    Configuration(String),
}

#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
impl Failure {
    fn message(&self) -> &str {
        match self {
            Self::OwnerFailure(message)
            | Self::ExitedBeforeReady(message)
            | Self::Configuration(message) => message,
            Self::ProtocolMismatch(refusal) => &refusal.message,
        }
    }
}

impl State {
    pub fn starting() -> Self {
        Self {
            phase: Phase::Starting,
            instance_id: None,
            ready_at_ms: None,
            automatic_restart_available: true,
            restarted_after: None,
            failure: None,
            stop_outcome: None,
            maintenance: None,
            startup_stage: None,
            startup_diagnostic: None,
            studio_log: None,
            core_log: None,
            setup_warning: None,
        }
    }
}

#[derive(Clone)]
pub struct Control {
    pub rescue: Option<rescue::Control>,
    pub exit_requested: tokio_util::sync::CancellationToken,
    pub diagnostic: watch::Receiver<Option<String>>,
    pub requests: mpsc::Sender<Request>,
    #[doc(hidden)]
    pub startup_attempt: Option<crate::startup_attempt::Input>,
    pub state: watch::Receiver<State>,
    pub marker: String,
    pub setup_warning: watch::Receiver<Option<String>>,
    pub studio_log: Option<String>,
    pub core_log: Option<String>,
}

#[cfg(any(
    test,
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
pub mod startup_report;

#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
pub mod desktop;
#[cfg(all(target_os = "linux", feature = "linux-desktop"))]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
pub mod rescue;
#[cfg(any(
    target_os = "macos",
    all(target_os = "linux", feature = "linux-desktop")
))]
mod unix;
#[cfg(windows)]
pub mod windows;
#[cfg(windows)]
pub mod windows_session;

#[cfg(any(
    test,
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
mod supervisor;

#[cfg(any(
    test,
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
mod startup {
    use super::Failure;
    use crate::owner::{Owner, startup_probe};
    use shellboy::protocol::{ApiError, ErrorCode};

    pub(super) const OWNER_FAILURE: &str = "The bundled Core failed. See studio.log and owner.log.";

    #[derive(Debug)]
    pub(super) struct Refusal {
        pub(super) reason: String,
        pub(super) failure: Failure,
    }

    impl From<String> for Refusal {
        fn from(reason: String) -> Self {
            Self {
                reason,
                failure: Failure::OwnerFailure(OWNER_FAILURE.into()),
            }
        }
    }

    impl From<&str> for Refusal {
        fn from(reason: &str) -> Self {
            reason.to_owned().into()
        }
    }

    impl Refusal {
        fn from_probe(error: ApiError) -> Self {
            let failure = if let Some(refusal) = crate::owner::protocol_version_refusal(&error) {
                Failure::ProtocolMismatch(refusal)
            } else {
                Failure::OwnerFailure(OWNER_FAILURE.into())
            };
            Self {
                reason: error.message,
                failure,
            }
        }
    }

    /// Returns true for an existing compatible owner, false only when none is running.
    pub(super) async fn probe(owner: &impl Owner) -> Result<bool, Refusal> {
        match startup_probe(owner).await {
            Ok(()) => Ok(true),
            Err(error) if error.code == ErrorCode::AppNotRunning => Ok(false),
            Err(error) => Err(Refusal::from_probe(error)),
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use serde_json::Value;
        use shellboy::protocol::{Command, Origin, Response};

        struct FakeOwner(ApiError);
        impl Owner for FakeOwner {
            async fn call(
                &self,
                command: Command,
                operation: Option<String>,
                origin: Option<Origin>,
            ) -> Result<Response<Value>, ApiError> {
                assert!(matches!(command, Command::ThreadList(_)));
                assert!(operation.is_none() && origin.is_none());
                Err(self.0.clone())
            }
        }

        #[tokio::test]
        async fn attach_protocol_refusal_preserves_core_text_with_version_facts() {
            let message = "fixture mismatch";
            let client = shellboy::protocol::PROTOCOL_VERSION;
            let refusal = probe(&FakeOwner(
                ApiError::new(ErrorCode::ProtocolMismatch, message).details(serde_json::json!({
                    "client_protocol_version": client,
                    "owner_protocol_version": client + 1,
                })),
            ))
            .await
            .expect_err("attach must be refused");
            let Failure::ProtocolMismatch(facts) = refusal.failure else {
                panic!("expected typed refusal");
            };
            assert_eq!(facts.message, message);
            assert_eq!(facts.client_protocol_version, client);
            assert_eq!(facts.owner_protocol_version, client + 1);
            assert_eq!(refusal.reason, message);
        }

        #[tokio::test]
        async fn non_version_refusals_keep_generic_diagnostic() {
            let refusal = probe(&FakeOwner(ApiError::new(
                ErrorCode::IoFailed,
                "fixture refusal",
            )))
            .await
            .expect_err("attach must be refused");
            assert_eq!(refusal.failure, Failure::OwnerFailure(OWNER_FAILURE.into()));
        }
    }
}

/// Only called after resolving a locally registered, regular artifact version.
#[cfg(any(target_os = "macos", windows,))]
pub(crate) async fn open_artifact_file(path: &std::path::Path) -> Result<(), String> {
    let path = path
        .to_str()
        .ok_or_else(|| "Invalid artifact path".to_owned())?;
    #[cfg(target_os = "macos")]
    return macos::open_browser(path).await;
    #[cfg(windows)]
    return windows::open_browser(path).await;
}

#[cfg(not(any(target_os = "macos", windows)))]
pub(crate) async fn open_artifact_file(_path: &std::path::Path) -> Result<(), String> {
    Err("Desktop launcher unavailable".into())
}
