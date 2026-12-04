//! Desktop rescue state is separate from the main owner's lifecycle.
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Arc};
use tokio::sync::{mpsc, oneshot, watch};
use tokio_util::sync::CancellationToken;

#[derive(Clone)]
pub struct Control {
    pub requests: mpsc::Sender<Admission>,
    pub(crate) images: Arc<crate::composer_images::ImageStorage>,
    pub state: watch::Receiver<State>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Action {
    Open,
    Close { session: String },
}

pub enum Request {
    Open { startup_facts: String },
    Storage { action: StorageAction },
    Close { session: String },
}

pub struct Admission {
    pub request: Request,
    pub reply: oneshot::Sender<Outcome>,
}

pub type Outcome = Result<(), ActionFailure>;

#[derive(Debug)]
pub struct ActionFailure {
    pub kind: FailureKind,
    pub reason: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FailureKind {
    NothingRemoved,
    PartiallyRemoved,
    Unconfirmed,
}

#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
impl ActionFailure {
    pub(crate) fn nothing(reason: impl Into<String>) -> Self {
        Self {
            kind: FailureKind::NothingRemoved,
            reason: reason.into(),
        }
    }

    pub(super) fn unconfirmed(reason: impl Into<String>) -> Self {
        Self {
            kind: FailureKind::Unconfirmed,
            reason: reason.into(),
        }
    }

    pub(crate) fn removal(reason: impl Into<String>, removed: bool) -> Self {
        Self {
            kind: if removed {
                FailureKind::PartiallyRemoved
            } else {
                FailureKind::NothingRemoved
            },
            reason: reason.into(),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum StorageAction {
    List,
    Delete { group: StorageGroup },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StorageGroup {
    Reports,
    Rescue,
    Logs,
    Images,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct StorageTotals {
    pub reports: Option<Total>,
    pub rescue: Option<Total>,
    pub logs: Option<Total>,
    pub guides: Option<Total>,
    pub images: Option<Total>,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Export,
    Folder,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Total {
    pub count: u64,
    pub bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct State {
    pub starting: bool,
    pub closing: bool,
    pub session: Option<String>,
    pub thread: Option<String>,
    pub problem: Option<String>,
    pub seed_problem: Option<SeedProblem>,
    pub totals: Option<StorageTotals>,
    #[serde(skip)]
    pub scope: Option<Arc<Scope>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", content = "reason", rename_all = "snake_case")]
pub enum SeedProblem {
    Refused(String),
    Unconfirmed(String),
}

pub struct Scope {
    pub data: PathBuf,
    pub welcome: shellboy::ipc::Welcome,
    pub hub: Arc<crate::hub::Hub>,
    pub cancel: CancellationToken,
}

impl std::fmt::Debug for Scope {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RescueScope")
            .field("instance", &self.welcome.instance_id)
            .finish_non_exhaustive()
    }
}

/// Only startup facts already exposed on the desktop startup surfaces.
pub(crate) fn startup_facts(
    state: &super::State,
    stage: Option<shellboy::shared::startup::StartupStage>,
    progress: Option<&serde_json::Value>,
    data: &std::path::Path,
    studio_log: Option<&str>,
    core_log: Option<&str>,
) -> String {
    let record = progress
        .cloned()
        .unwrap_or_else(|| serde_json::json!(stage.or(state.startup_stage)));
    let failure = if progress.is_none() {
        match state.failure.as_ref() {
            Some(super::Failure::OwnerFailure(_)) => "\nLauncher failure kind: owner_failure",
            Some(super::Failure::ProtocolMismatch(_)) => {
                "\nLauncher failure kind: protocol_mismatch"
            }
            Some(super::Failure::ExitedBeforeReady(_)) => {
                "\nLauncher failure kind: exited_before_ready"
            }
            Some(super::Failure::Configuration(_)) => "\nLauncher failure kind: configuration",
            None => "",
        }
    } else {
        ""
    };
    format!(
        "Please help me understand this startup record and ask before making changes.\n\nStartup record: {record}{failure}\nCore data directory: {}\nStudio log: {}\nCore log: {}",
        data.display(),
        studio_log.unwrap_or("unknown"),
        core_log.unwrap_or("unknown")
    )
}
