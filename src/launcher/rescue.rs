//! Desktop rescue state is separate from the main owner's lifecycle.
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Arc};
use tokio::sync::{mpsc, oneshot, watch};
use tokio_util::sync::CancellationToken;

#[derive(Clone)]
pub struct Control {
    pub requests: mpsc::Sender<Admission>,
    pub state: watch::Receiver<State>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Request {
    Open,
    Close { session: String },
    List,
    Delete { kind: Kind },
}

pub struct Admission {
    pub request: Request,
    pub startup_facts: Option<String>,
    pub reply: oneshot::Sender<Result<(), String>>,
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
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Totals {
    pub exports: Total,
    pub folders: Total,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct State {
    pub starting: bool,
    pub closing: bool,
    pub session: Option<String>,
    pub thread: Option<String>,
    pub problem: Option<String>,
    pub seed_problem: Option<String>,
    pub totals: Option<Totals>,
    #[serde(skip)]
    pub scope: Option<Arc<Scope>>,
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
    use std::fmt::Write;
    let mut text = String::from(
        "Help the person understand the startup problem and propose next steps. Ask before changing anything.\n\nStudio startup facts (a snapshot):\n",
    );
    let status = match state.failure.as_ref() {
        Some(super::Failure::OwnerFailure(_)) => "Core startup failed",
        Some(super::Failure::ProtocolMismatch(_)) => "Protocol mismatch",
        Some(super::Failure::ExitedBeforeReady(_)) => "Core exited before Ready",
        Some(super::Failure::Configuration(_)) => "Configuration problem",
        None => "Starting Core",
    };
    let _ = writeln!(text, "{status}\nCore data directory: {}", data.display());
    for (label, path) in [("Studio log", studio_log), ("Core log", core_log)] {
        if let Some(path) = path {
            let _ = writeln!(text, "{label}: {path}");
        }
    }
    if let Some(stage) = stage.or(state.startup_stage)
        && let Ok(value) = serde_json::to_value(stage)
        && let Some(stage) = value.as_str()
    {
        let _ = writeln!(text, "Startup stage: {stage}");
    }
    if let Some(progress) = progress {
        let _ = writeln!(
            text,
            "Startup steps: Prepare, Open database, Check before update, Update database, Check after update, Settle interrupted work, Start services"
        );
        if let Some(class) = progress["interruption"].as_str() {
            let _ = writeln!(text, "Interruption class: {class}");
        }
        for group in ["migration", "work", "settlement"] {
            let row = &progress[group];
            if let Some(unit) = row["unit"].as_str() {
                let _ = writeln!(text, "{group} unit: {unit}");
            }
            for field in ["version", "current", "done", "total"] {
                if let Some(value) = row[field].as_u64() {
                    let _ = writeln!(text, "{group} {field}: {value}");
                }
            }
        }
        if let Some(fraction) = progress["estimated_fraction_done"].as_f64() {
            let _ = writeln!(
                text,
                "Estimated progress: {:.0}%",
                (fraction * 100.0).floor()
            );
        }
        if let Some(ms) = progress["estimated_remaining_ms"].as_u64() {
            let _ = writeln!(
                text,
                "Estimated time remaining: {} seconds",
                ms.div_ceil(1000)
            );
        }
    }
    text
}
