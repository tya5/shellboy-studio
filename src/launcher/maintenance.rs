//! The only standalone operations the desktop supervisor may dispatch.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MaintenanceAction {
    ClearLogs,
    Vacuum,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MaintenancePhase {
    Stopping,
    Running,
    Starting,
    Ready,
    Attached,
    StartFailed,
    NotRestarted,
    ExitUnconfirmed,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Maintenance {
    pub attempt_id: uuid::Uuid,
    pub action: MaintenanceAction,
    pub phase: MaintenancePhase,
    pub outcome: Option<MaintenanceOutcome>,
}

impl Maintenance {
    pub fn active(&self) -> bool {
        matches!(
            self.phase,
            MaintenancePhase::Stopping
                | MaintenancePhase::Running
                | MaintenancePhase::Starting
                | MaintenancePhase::ExitUnconfirmed
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MaintenanceOutcome {
    NotRun,
    StopUnconfirmed,
    SpawnFailed,
    Exited {
        success: bool,
        status: String,
        report: Option<MaintenanceReport>,
        error: Option<String>,
        stderr: String,
        truncated: bool,
    },
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MaintenanceReport {
    Logs {
        removed: Vec<String>,
        failures: Vec<LogRemovalFailure>,
    },
    Vacuum {
        bytes_freed: u64,
        db_file_bytes_before: u64,
        db_file_bytes_after: u64,
        quick_check: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct LogRemovalFailure {
    pub path: String,
    pub reason: String,
}
