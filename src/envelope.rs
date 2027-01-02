//! Browser frames (`/ws`, JSON text). Owner payloads pass through unchanged.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use shellboy::protocol::ApiError;

/// Frames a tab may send. Unknown `t` or fields are rejected.
#[derive(Debug, Deserialize)]
#[serde(tag = "t", rename_all = "snake_case", deny_unknown_fields)]
pub enum ClientFrame {
    /// Proxy one owner RPC.
    Call {
        id: u64,
        command: String,
        #[serde(default)]
        args: Option<Value>,
        #[serde(default)]
        operation_id: Option<String>,
        #[serde(default)]
        selected_instance: Option<String>,
    },
    /// Replace this tab's subscription.
    Watch {
        #[serde(default)]
        thread_ids: Vec<String>,
        #[serde(default)]
        list: bool,
        #[serde(default)]
        named: Option<NamedWatch>,
    },
    /// Select the exact execution demand independently of ordinary watches.
    ExecutionSelect {
        selection: u64,
        thread_id: Option<String>,
    },
    /// Drop a pending call.
    Cancel { id: u64 },
    Launcher {
        action: crate::launcher::Action,
        instance_id: Option<String>,
    },
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NamedWatch {
    pub fence: Option<shellboy_protocol::command_args::NamedRequestFence>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NamedOffer {
    pub request: Option<shellboy_protocol::command_args::NamedRequestFence>,
    pub fence: Option<shellboy_protocol::event_reply::NamedRequestFenceResult>,
    pub unit_cursor: Option<String>,
    pub changes: Option<shellboy_protocol::event_reply::NamedRequestChanges>,
    pub reset: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct OwnerInfo {
    pub protocol_version: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner_version: Option<String>,
    pub instance_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub operation_epoch: Option<String>,
    pub capabilities: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locations: Option<crate::locations::Locations>,
}

/// `unreachable` is the absence of info.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum OwnerState {
    Connected {
        info: OwnerInfo,
    },
    Unreachable,
    ProtocolRefused {
        refusal: crate::owner::ProtocolRefusal,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum OwnerEvent {
    Connected,
    Unreachable,
    Restarted,
}

/// A contiguous, bounded in-flight offer. A newer hint supersedes an older image.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SummaryPage {
    pub from: String,
    pub to: String,
    pub changes: Vec<shellboy_protocol::event_reply::EventChange>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub coverage_lost: bool,
}

/// A failure of the bridge itself (not an owner reply).
#[derive(Debug, Serialize)]
pub struct BridgeError {
    pub code: &'static str,
    pub message: String,
    /// The owner's own error when the failure came from the owner call.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner_error: Option<Box<ApiError>>,
}

impl BridgeError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            owner_error: None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PathBrowse {
    Available,
    RemoteOwner,
    RescueSession,
}

#[derive(Debug, Serialize)]
#[serde(tag = "t", rename_all = "snake_case")]
pub enum ServerFrame {
    NamedRequests {
        offer: NamedOffer,
    },
    RescueState {
        state: crate::launcher::rescue::State,
    },
    Hello {
        bridge_version: &'static str,
        listen: String,
        data_dir: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        owner_mark: Option<String>,
        owner: OwnerState,
        #[serde(skip_serializing_if = "Option::is_none")]
        desktop: Option<bool>,
        /// This browser can change the OS login registration of this Studio (Studio #761).
        login_startup: bool,
        /// The desktop app's update check as it is now; later changes come as `release_notice`.
        #[serde(skip_serializing_if = "Option::is_none")]
        release_notice: Option<crate::release_notice::State>,
        #[serde(skip_serializing_if = "Option::is_none")]
        bundled_services_version: Option<&'static str>,
        core_management: bool,
        path_browse: PathBrowse,
        /// The file manager this browser may open on this computer, or null (Studio issue 769).
        reveal_platform: Option<&'static str>,
        local_attachments: bool,
        /// The enrolled Studio's origin for this browser session, or null (Studio #600). A launch fact: it changes
        /// only when the bridge restarts, and every Thread read waits for this frame.
        enrolled_owner: Option<String>,
    },
    LauncherState {
        state: crate::launcher::State,
    },
    ReleaseNotice {
        state: crate::release_notice::State,
    },
    StartupStage {
        stage: Option<shellboy::shared::startup::StartupStage>,
        #[serde(skip_serializing_if = "Option::is_none")]
        progress: Option<serde_json::Value>,
    },
    LauncherDiagnostic {
        message: Option<String>,
    },
    OperationId {
        id: u64,
        operation_id: String,
    },
    Result {
        id: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        response: Option<Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<BridgeError>,
    },
    /// Studio retired the call; this does not claim a Core cancellation receipt.
    MeasurementRetired {
        id: u64,
    },
    Changed {
        thread_ids: Vec<String>,
        list: bool,
        config_changed: bool,
        index_changed: bool,
        retention_changed: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        summaries: Option<SummaryPage>,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        history: Vec<std::sync::Arc<serde_json::value::RawValue>>,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        history_ends: Vec<shellboy_protocol::event_reply::EventAttemptEnd>,
        /// Keyed Threads whose selected-path revision did not move: no saved node changed (#538).
        #[serde(skip_serializing_if = "Vec::is_empty")]
        history_unchanged: Vec<String>,
    },
    PendingHold {
        thread_id: String,
        update: shellboy_protocol::event_reply::PendingHoldUpdate,
    },
    PendingHoldLost {
        thread_ids: Vec<String>,
    },
    /// The calls external agents run now (#765), replaced as a whole by the next frame.
    OpenCalls {
        threads: Vec<shellboy_protocol::event_reply::EventOpenCalls>,
        /// The owner left a Thread out: one that is not in `threads` may have calls.
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        incomplete: bool,
    },
    /// The demand belongs to this selection until it is replaced or released.
    ExecutionSelection {
        selection: u64,
        owned: bool,
    },
    Execution {
        selection: u64,
        execution: Option<shellboy_protocol::event_reply::ThreadExecution>,
    },
    /// Unsaved model text since the tab was last told (events-and-external-protocol 2.5, rule 3):
    /// a gap qualifies the held text, not whether the attempt was adopted.
    Live {
        thread_id: String,
        attempt_id: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        reply_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        input_through_node_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        input_operation_id: Option<String>,
        /// Core's reply placement from the reservation commit (#538); valid only at its revision.
        #[serde(skip_serializing_if = "Option::is_none")]
        position: Option<shellboy_protocol::history_reply::ReplyPosition>,
        #[serde(skip_serializing_if = "std::ops::Not::not")]
        position_superseded: bool,
        gap: bool,
        deltas: Vec<crate::live::Delta>,
    },
    /// No text is held in the Thread slot; this does not establish an attempt outcome.
    LiveEnd {
        thread_id: String,
    },
    AttemptEnd {
        #[serde(flatten)]
        fact: shellboy_protocol::event_reply::EventAttemptEnd,
    },
    ShellPlacement {
        #[serde(flatten)]
        fact: shellboy_protocol::event_reply::EventShellPlacementChange,
    },
    ShellOutput {
        #[serde(flatten)]
        fact: shellboy_protocol::event_reply::EventOutput,
    },
    Resync,
    Owner {
        event: OwnerEvent,
        owner: OwnerState,
    },
    OwnerLocations {
        instance_id: String,
        operation_epoch: String,
        locations: crate::locations::Locations,
    },
    /// A frame the tab sent could not be used (not tied to a call id).
    Error {
        error: BridgeError,
    },
}
