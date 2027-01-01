//! One WebSocket session: decode `call`/`watch`/`cancel`, proxy owner calls under bounds,
//! and flush the session's coalesced hints.
//!
//! Bounds per session (limits, not performance claims): `SESSION_IN_FLIGHT` calls running
//! toward the owner, `SESSION_QUEUE` more waiting; beyond that `busy`. Calls are tasks in
//! a `JoinSet` owned by this loop; leaving the loop aborts them, which closes their owner
//! connections. Replies go through a channel of `RESULT_CHANNEL` slots, which can never
//! fill: at most `SESSION_IN_FLIGHT + SESSION_QUEUE` calls can be outstanding.
use crate::{
    allowlist::{Access, access},
    apps::OpenIntent,
    envelope::{BridgeError, ClientFrame, OwnerState, PathBrowse, ServerFrame},
    hub::SessionGuard,
    owner::Owner,
    server::AppState,
};
use axum::extract::ws::{Message, WebSocket};
use serde_json::{Value, json};
use shellboy::protocol::{Command, ErrorCode, Response};
use std::{
    collections::HashMap,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};
use tokio::{
    sync::{Semaphore, mpsc},
    task::{AbortHandle, JoinSet},
};

/// Up to what an app's `data.write` can carry (8 MiB of text), once escaped. Allocated only when sent.
pub const MAX_CLIENT_FRAME: usize = 24 << 20;
// Mirrors the browser receive policy (web/data/src/protocol.ts).
pub const MAX_SERVER_FRAME_BYTES: usize = 8_388_660;
pub const SESSION_IN_FLIGHT: usize = 4;
pub const SESSION_QUEUE: usize = 32;
/// Calls in flight for a tab, counting app calls, which may wait on hints and hold no owner connection.
const APP_CALLS: usize = 256;
const RESULT_CHANNEL: usize = SESSION_IN_FLIGHT + SESSION_QUEUE + APP_CALLS + 4;

/// Decode and authorize one call. Mutations from the web are recorded as human with the
/// label `web` (architecture 4.4).
pub fn build_command(command: &str, args: Option<Value>) -> Result<Command, BridgeError> {
    let args = args.unwrap_or_else(|| json!({}));
    let value = json!({"command": command, "args": args});
    let mut parsed: Command = serde_json::from_value(value)
        .map_err(|_| BridgeError::new("invalid_call", "cannot decode call (command or args)"))?;
    match access(&parsed) {
        Access::Denied => {
            return Err(BridgeError::new(
                "not_allowed",
                format!("{command} is not available through Studio"),
            ));
        }
        Access::Read | Access::Mutation => {}
    }
    if let Command::MessageSend(send) = &mut parsed {
        send.human = true;
        send.sender_label = Some("web".into());
    }
    if let Command::MessageAsk(ask) = &mut parsed {
        ask.human = true;
        ask.sender_label = Some("web".into());
    }
    Ok(parsed)
}

struct Outstanding(Arc<AtomicUsize>);
impl Drop for Outstanding {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

async fn send(socket: &mut WebSocket, frame: &ServerFrame) -> bool {
    match serde_json::to_string(frame) {
        Ok(text) => socket.send(Message::Text(text.into())).await.is_ok(),
        Err(_) => false,
    }
}

fn path_browse<O: Owner>(state: &AppState<O>) -> PathBrowse {
    if state.rescue_thread.is_some() {
        PathBrowse::RescueSession
    } else if state.owner.is_local_ipc() {
        PathBrowse::Available
    } else {
        PathBrowse::RemoteOwner
    }
}

#[derive(Default)]
pub struct HelloContext {
    pub has_origin: bool,
    pub local_reveal: bool,
    pub enrolled_owner: Option<String>,
    pub owner_mark: Option<String>,
}

pub async fn session<O: Owner>(
    mut socket: WebSocket,
    state: AppState<O>,
    guard: SessionGuard,
    owner_state: OwnerState,
    hello: HelloContext,
) {
    let HelloContext {
        has_origin,
        local_reveal,
        enrolled_owner,
        owner_mark,
    } = hello;
    let mut embedded = Embedded {
        scope: crate::apps::ConnectionScope::new(),
        instance: instance_of(&owner_state),
    };
    let hello = ServerFrame::Hello {
        bridge_version: env!("CARGO_PKG_VERSION"),
        listen: state.config.listen.to_string(),
        data_dir: state.config.data_dir.display().to_string(),
        owner: owner_state,
        desktop: state.launcher.as_ref().map(|_| true),
        bundled_services_version: state.launcher.as_ref().map(|_| env!("STUDIO_SERVICES_PIN")),
        core_management: true,
        path_browse: path_browse(&state),
        local_reveal,
        local_attachments: crate::composer_images::local_attachments(&state),
        enrolled_owner,
        owner_mark,
    };
    if !send(&mut socket, &hello).await {
        return;
    }
    let mut launcher = state
        .launcher
        .as_ref()
        .map(|control| control.diagnostic.clone());
    if let Some(rx) = &mut launcher {
        let message = rx.borrow_and_update().clone();
        if message.is_some()
            && !send(&mut socket, &ServerFrame::LauncherDiagnostic { message }).await
        {
            return;
        }
    }
    let control = state.launcher.as_ref();
    let mut rescue = control.and_then(|c| c.rescue.as_ref().map(|r| r.state.clone()));
    if let Some(rx) = &mut rescue {
        let state = rx.borrow_and_update().clone();
        if !send(&mut socket, &ServerFrame::RescueState { state }).await {
            return;
        }
    }
    let mut lifecycle = control.map(|control| control.state.clone());
    let mut setup = control.map(|control| control.setup_warning.clone());
    let snapshot = |mut state: crate::launcher::State, setup| {
        if let Some(control) = control {
            state.setup_warning = setup;
            state.studio_log.clone_from(&control.studio_log);
            state.core_log.clone_from(&control.core_log);
        }
        ServerFrame::LauncherState { state }
    };
    if let Some(rx) = &mut lifecycle {
        let state = rx.borrow_and_update().clone();
        let setup = setup.as_mut().and_then(|rx| rx.borrow_and_update().clone());
        if !send(&mut socket, &snapshot(state, setup)).await {
            return;
        }
    }
    let mut release = state.release_notice.as_ref().map(|tx| tx.subscribe());
    if let Some(rx) = &mut release {
        let state = rx.borrow_and_update().clone();
        if !send(&mut socket, &ServerFrame::ReleaseNotice { state }).await {
            return;
        }
    }
    let mut stage = state.hub.startup_stages();
    let (initial_stage, progress) = stage.borrow_and_update().clone();
    if (initial_stage.is_some() || progress.is_some())
        && !send(
            &mut socket,
            &ServerFrame::StartupStage {
                stage: initial_stage,
                progress,
            },
        )
        .await
    {
        return;
    }
    let (results_tx, mut results_rx) = mpsc::channel::<TaskFrame>(RESULT_CHANNEL);
    let in_flight = Arc::new(Semaphore::new(SESSION_IN_FLIGHT));
    let outstanding = Arc::new(AtomicUsize::new(0));
    let mut tasks: JoinSet<()> = JoinSet::new();
    let mut handles: HashMap<u64, AbortHandle> = HashMap::new();
    let mut measures = HashMap::new();
    loop {
        tokio::select! {
            _ = state.cancel.cancelled() => break,
            change = async { match &mut rescue {
                Some(rx) => { rx.changed().await.ok()?; Some(rx.borrow_and_update().clone()) },
                None => std::future::pending().await,
            } } => {
                if let Some(state) = change {
                    if !send(&mut socket, &ServerFrame::RescueState { state }).await { break; }
                } else {
                    // The rescue worker can stop before the main owner finishes draining.
                    rescue = None;
                }
            }
            status = async { match &mut launcher {
                Some(rx) => { rx.changed().await.ok()?; Some(rx.borrow_and_update().clone()) },
                None => std::future::pending().await,
            } } => {
                let Some(message) = status else { break };
                if !send(&mut socket, &ServerFrame::LauncherDiagnostic { message }).await { break; }
            }
            update = async {
                let (Some(rx), Some(setup)) = (&mut lifecycle, &mut setup) else { return std::future::pending().await };
                tokio::select! {
                    result = rx.changed() => result.ok()?,
                    result = setup.changed() => result.ok()?,
                }
                Some(snapshot(rx.borrow_and_update().clone(), setup.borrow_and_update().clone()))
            } => {
                let Some(frame) = update else { break };
                if !send(&mut socket, &frame).await { break; }
            }
            snapshot = async {
                let Some(rx) = &mut release else { return std::future::pending().await };
                rx.changed().await.ok()?;
                Some(rx.borrow_and_update().clone())
            } => {
                let Some(state) = snapshot else { break };
                if !send(&mut socket, &ServerFrame::ReleaseNotice { state }).await { break; }
            }
            changed = stage.changed() => {
                if changed.is_err() { break; }
                let (stage, progress) = stage.borrow_and_update().clone();
                if !send(&mut socket, &ServerFrame::StartupStage { stage, progress }).await { break; }
            }
            incoming = socket.recv() => {
                let Some(Ok(message)) = incoming else { break };
                let text = match message {
                    Message::Text(text) => text,
                    Message::Close(_) => break,
                    Message::Ping(_) | Message::Pong(_) => continue,
                    Message::Binary(_) => {
                        let frame = error_frame("invalid_frame", "binary frames are not used");
                        if !send(&mut socket, &frame).await { break }
                        continue;
                    }
                };
                let frame = match decode_frame(&text) {
                    Ok(frame) => frame,
                    Err(message) => {
                        // A call the client is waiting on settles under its own ID.
                        let reply = undecodable_call_id(&text).map_or_else(
                            || error_frame("invalid_frame", &message),
                            |id| result_error(id, BridgeError::new("invalid_call", "cannot decode call frame")),
                        );
                        if !publish_pending(&mut socket, &state, &guard, &mut embedded).await { break }
                        if !send(&mut socket, &reply).await { break; }
                        continue;
                    }
                };
                if let ClientFrame::Call { id, command, args, .. } = &frame
                    && command == "bridge.release_preference.set"
                {
                    let reply = if !has_origin {
                        result_error(*id, BridgeError::new("not_allowed", "release preference requires a trusted origin"))
                    } else if handles.contains_key(id) || measures.values().any(|call: &MeasurementCall| call.stop_id == Some(*id)) {
                        result_error(*id, BridgeError::new("invalid_call", "call id already in flight"))
                    } else {
                        release_preference_result(*id, args.as_ref(), &state)
                    };
                    // Publish the latest watch value before settling this socket's own write.
                    if let Some(rx) = &mut release
                        && rx.has_changed().unwrap_or(false)
                    {
                        let state = rx.borrow_and_update().clone();
                        if !send(&mut socket, &ServerFrame::ReleaseNotice { state }).await { break; }
                    }
                    if !publish_pending(&mut socket, &state, &guard, &mut embedded).await { break }
                    if !send(&mut socket, &reply).await { break; }
                    continue;
                }
                if let ClientFrame::Call { id, command, .. } = &frame
                    && matches!(command.as_str(), "bridge.studio_storage" | "bridge.managed_maintenance") && !has_origin
                {
                    if !publish_pending(&mut socket, &state, &guard, &mut embedded).await { break }
                    if !send(&mut socket, &result_error(*id, BridgeError::new("not_allowed", "This desktop command requires a trusted origin"))).await { break; }
                    continue;
                }
                let reply = handle_frame(
                    frame, &state, &guard, &embedded.scope, &in_flight, &outstanding,
                    &results_tx, &mut tasks, &mut handles, &mut measures,
                );
                if let Some(frame) = reply
                    && !(publish_pending(&mut socket, &state, &guard, &mut embedded).await
                        && send(&mut socket, &frame).await)
                {
                    break;
                }
            }
            Some(frame) = results_rx.recv() => {
                if !publish_pending(&mut socket, &state, &guard, &mut embedded).await { break }
                if !deliver(&mut socket, &mut handles, &mut measures, frame).await { break; }
            }
            _ = guard.wake.notified() => {
                if !publish_pending(&mut socket, &state, &guard, &mut embedded).await { break }
            }
            Some(joined) = tasks.join_next_with_id(), if !tasks.is_empty() => {
                let task = match &joined {
                    Ok((task, ())) => *task,
                    Err(error) => error.id(),
                };
                // A task queues its frames before it ends: publish them first, each after the pending cut.
                let mut open = true;
                while let Ok(frame) = results_rx.try_recv() {
                    open = publish_pending(&mut socket, &state, &guard, &mut embedded).await
                        && deliver(&mut socket, &mut handles, &mut measures, frame).await;
                    if !open { break }
                }
                if !open { break }
                // A call whose task ended without a result is still awaited by the client.
                let lost = handles.iter().find(|(_, handle)| handle.id() == task).map(|(call, _)| *call);
                if let Some(call) = lost {
                    handles.remove(&call);
                    let stop = measures.remove(&call).and_then(|measure| measure.stop_id);
                    let error = || BridgeError::new("call_lost", "the call ended without a result");
                    if !publish_pending(&mut socket, &state, &guard, &mut embedded).await { break }
                    if let Some(stop) = stop && !send(&mut socket, &result_error(stop, error())).await { break }
                    if !send(&mut socket, &result_error(call, error())).await { break }
                }
            }
        }
    }
    state.apps.close_scope(&embedded.scope);
    // Dropping `tasks` aborts every outstanding call and closes its owner connection.
}

/// The App scope this tab holds: its embedded sessions and unshown launches, and the owner instance it belongs to.
struct Embedded {
    scope: crate::apps::ConnectionScope,
    instance: Option<String>,
}

fn instance_of(owner: &OwnerState) -> Option<String> {
    match owner {
        OwnerState::Connected { info } => info.instance_id.clone(),
        _ => None,
    }
}

/// Send this tab's pending cut of the hub, embedded scope included. Every exit that sends a call
/// result goes through this first, so an owner event the hub holds always reaches the page before
/// a later call result (Studio #645). False when the socket failed.
async fn publish_pending<O: Owner>(
    socket: &mut WebSocket,
    state: &AppState<O>,
    guard: &SessionGuard,
    embedded: &mut Embedded,
) -> bool {
    let (pending, owner, live) = state.hub.take_delivery(guard);
    if let Some(event) = pending.owner {
        let next = instance_of(&owner);
        if embedded.instance != next {
            state.apps.close_scope(&embedded.scope);
            embedded.scope = crate::apps::ConnectionScope::new();
            embedded.instance = next;
        }
        let frame = ServerFrame::Owner { event, owner };
        if !send(socket, &frame).await {
            return false;
        }
    } else if pending.locations
        && let OwnerState::Connected { info } = owner
        && let (Some(instance_id), Some(operation_epoch), Some(locations)) =
            (info.instance_id, info.operation_epoch, info.locations)
    {
        let frame = ServerFrame::OwnerLocations {
            instance_id,
            operation_epoch,
            locations,
        };
        if !send(socket, &frame).await {
            return false;
        }
    }
    // Replay precedes any result from this tab's ensuing history read.
    if let Some((selection, owned)) = pending.execution_selection
        && !send(
            socket,
            &ServerFrame::ExecutionSelection { selection, owned },
        )
        .await
    {
        return false;
    }
    if pending.resync && !send(socket, &ServerFrame::Resync).await {
        return false;
    }
    if let Some(frame) = pending.changed()
        && !send(socket, &frame).await
    {
        return false;
    }
    if let Some((_, offer)) = pending.pending_hold
        && socket
            .send(Message::Text(offer.as_ref().into()))
            .await
            .is_err()
    {
        return false;
    }
    if !pending.pending_hold_lost.is_empty()
        && !send(
            socket,
            &ServerFrame::PendingHoldLost {
                thread_ids: pending.pending_hold_lost.into_iter().collect(),
            },
        )
        .await
    {
        return false;
    }
    if let Some(frame) = pending.open_calls
        && socket
            .send(Message::Text(frame.as_ref().into()))
            .await
            .is_err()
    {
        return false;
    }
    if let Some((selection, execution)) = pending.execution
        && !send(
            socket,
            &ServerFrame::Execution {
                selection,
                execution,
            },
        )
        .await
    {
        return false;
    }
    if let Some(offer) = pending.named
        && !send(socket, &ServerFrame::NamedRequests { offer }).await
    {
        return false;
    }
    for fact in pending.attempt_ends {
        if !send(socket, &ServerFrame::AttemptEnd { fact }).await {
            return false;
        }
    }
    for fact in pending.shell_placements.into_values() {
        if !send(socket, &ServerFrame::ShellPlacement { fact }).await {
            return false;
        }
    }
    for fact in pending.output.into_values() {
        if !send(socket, &ServerFrame::ShellOutput { fact }).await {
            return false;
        }
    }
    for out in live {
        if !send(socket, &out.into()).await {
            return false;
        }
    }
    true
}

impl From<crate::live::Out> for ServerFrame {
    fn from(out: crate::live::Out) -> Self {
        match out {
            crate::live::Out::Text {
                thread_id,
                attempt_id,
                reply_id,
                input_through_node_id,
                input_operation_id,
                position,
                position_superseded,
                gap,
                deltas,
            } => ServerFrame::Live {
                thread_id,
                attempt_id,
                reply_id,
                input_through_node_id,
                input_operation_id,
                position,
                position_superseded,
                gap,
                deltas,
            },
            crate::live::Out::End { thread_id } => ServerFrame::LiveEnd { thread_id },
        }
    }
}

fn error_frame(code: &'static str, message: &str) -> ServerFrame {
    ServerFrame::Error {
        error: BridgeError::new(code, message),
    }
}

fn result_error(id: u64, error: BridgeError) -> ServerFrame {
    ServerFrame::Result {
        id,
        response: None,
        error: Some(error),
    }
}

/// Publish one task frame if its task still owns the call ID. False when the socket failed.
async fn deliver(
    socket: &mut WebSocket,
    handles: &mut HashMap<u64, AbortHandle>,
    measures: &mut HashMap<u64, MeasurementCall>,
    TaskFrame {
        call,
        task,
        frame,
        stop,
    }: TaskFrame,
) -> bool {
    if !handles.get(&call).is_some_and(|handle| handle.id() == task) {
        return true;
    }
    if matches!(
        frame,
        ServerFrame::Result { .. } | ServerFrame::MeasurementRetired { .. }
    ) {
        handles.remove(&call);
        measures.remove(&call);
    }
    if let Some(stop) = stop
        && !send(socket, &stop).await
    {
        return false;
    }
    send(socket, &frame).await
}

/// The numeric ID of a `call` frame that does not decode, so its caller can settle.
fn undecodable_call_id(text: &str) -> Option<u64> {
    let value: Value = serde_json::from_str(text).ok()?;
    (value.get("t")? == "call").then_some(())?;
    value.get("id")?.as_u64()
}

fn decode_frame(text: &str) -> Result<ClientFrame, String> {
    serde_json::from_str(text).map_err(|error| {
        if error.line() == 0 {
            "cannot decode frame".to_owned()
        } else {
            format!(
                "cannot decode frame at line {}, column {}",
                error.line(),
                error.column()
            )
        }
    })
}

fn release_preference_result<O: Owner>(
    id: u64,
    args: Option<&Value>,
    state: &AppState<O>,
) -> ServerFrame {
    let Some(release) = state.release_notice.as_ref() else {
        return result_error(
            id,
            BridgeError::new("not_allowed", "release preference is not available"),
        );
    };
    let Some(enabled) = args
        .and_then(|args| args.get("enabled"))
        .and_then(Value::as_bool)
    else {
        return result_error(
            id,
            BridgeError::new("invalid_call", "expected enabled boolean"),
        );
    };
    match crate::release_notice::persist_preference(release, &state.config.config_dir, enabled) {
        Ok(enabled) => ServerFrame::Result {
            id,
            response: Some(
                json!({"protocol_version": 0, "operation_id": "gateway", "ok": true, "result": {"enabled": enabled}}),
            ),
            error: None,
        },
        Err(_) => result_error(
            id,
            BridgeError::new("io_failed", "cannot save the release preference"),
        ),
    }
}

// A reused frame ID must not publish a completion from its retired task.
struct TaskFrame {
    call: u64,
    task: tokio::task::Id,
    frame: ServerFrame,
    stop: Option<ServerFrame>,
}

impl TaskFrame {
    fn new(call: u64, frame: ServerFrame) -> Self {
        Self {
            call,
            task: tokio::task::id(),
            frame,
            stop: None,
        }
    }
}

struct MeasurementCall {
    instance: String,
    operation: String,
    owner_operation: String,
    control: mpsc::Sender<MeasurementIntent>,
    stop_id: Option<u64>,
    retired: bool,
}

enum MeasurementIntent {
    Stop(u64),
    Retire,
}

impl MeasurementCall {
    fn admits_cancel(&self, instance: Option<&str>, operation: &str) -> bool {
        !self.retired
            && self.stop_id.is_none()
            && instance == Some(self.instance.as_str())
            && operation == self.operation
    }
}

#[allow(clippy::too_many_arguments)]
fn handle_frame<O: Owner>(
    frame: ClientFrame,
    state: &AppState<O>,
    guard: &SessionGuard,
    scope: &crate::apps::ConnectionScope,
    in_flight: &Arc<Semaphore>,
    outstanding: &Arc<AtomicUsize>,
    results_tx: &mpsc::Sender<TaskFrame>,
    tasks: &mut JoinSet<()>,
    handles: &mut HashMap<u64, AbortHandle>,
    measures: &mut HashMap<u64, MeasurementCall>,
) -> Option<ServerFrame> {
    match frame {
        ClientFrame::Launcher {
            action,
            instance_id,
        } => {
            let Some(control) = &state.launcher else {
                return Some(error_frame(
                    "not_allowed",
                    "launcher control is not available",
                ));
            };
            use crate::launcher::{Action, Phase};
            let lifecycle = control.state.borrow();
            if lifecycle
                .maintenance
                .as_ref()
                .is_some_and(|operation| operation.active())
            {
                return Some(error_frame("busy", "managed maintenance is in progress"));
            }
            let owner = state.hub.owner_state();
            let allowed = match (&owner, action, lifecycle.phase) {
                (
                    OwnerState::Unreachable | OwnerState::ProtocolRefused { .. },
                    Action::Start | Action::Restart,
                    Phase::Stopped | Phase::Exited | Phase::Failed | Phase::External,
                ) => instance_id.is_none(),
                (
                    OwnerState::Unreachable | OwnerState::ProtocolRefused { .. },
                    Action::Stop,
                    Phase::Starting,
                ) => instance_id.is_none(),
                (
                    OwnerState::Connected { info },
                    Action::Stop | Action::Restart,
                    Phase::Running,
                ) => {
                    instance_id.is_some()
                        && instance_id == info.instance_id
                        && instance_id == lifecycle.instance_id
                }
                _ => false,
            };
            if !allowed {
                return Some(error_frame(
                    "invalid_state",
                    "Core is not down or is not the Core Studio started",
                ));
            }
            if control
                .requests
                .try_send(crate::launcher::Request::Lifecycle {
                    action,
                    instance_id,
                })
                .is_err()
            {
                return Some(error_frame("busy", "launcher action already queued"));
            }
            None
        }
        ClientFrame::Watch {
            thread_ids,
            list,
            named,
        } => state
            .hub
            .watch(guard, thread_ids, list, named)
            .err()
            .map(|m| error_frame("invalid_watch", &m)),
        ClientFrame::ExecutionSelect {
            selection,
            thread_id,
        } => state
            .hub
            .select_execution(guard, selection, thread_id)
            .err()
            .map(|message| error_frame("invalid_execution_selection", &message)),
        ClientFrame::Cancel { id } => {
            if let Some(call) = measures.get_mut(&id) {
                if !call.retired {
                    call.retired = true;
                    let _ = call.control.try_send(MeasurementIntent::Retire);
                }
            } else if let Some(handle) = handles.remove(&id) {
                handle.abort();
            }
            None
        }
        ClientFrame::Call {
            id,
            command,
            mut args,
            mut operation_id,
            selected_instance,
        } => {
            if command == "bridge.studio_exit" {
                // Quit is answered on its own call: accepted only by a desktop launcher.
                let Some(control) = &state.launcher else {
                    return Some(result_error(
                        id,
                        BridgeError::new(
                            "not_allowed",
                            "Quitting Studio requires the desktop launcher",
                        ),
                    ));
                };
                if args.as_ref().is_some_and(|args| !args.is_null())
                    || operation_id.is_some()
                    || handles.contains_key(&id)
                {
                    return Some(result_error(
                        id,
                        BridgeError::new("invalid_call", "Invalid quit call"),
                    ));
                }
                control.exit_requested.cancel();
                return Some(ServerFrame::Result {
                    id,
                    response: Some(
                        json!({"ok": true, "operation_id": "gateway", "protocol_version": 0, "result": {"accepted": true}}),
                    ),
                    error: None,
                });
            }
            if command == "bridge.managed_maintenance" {
                let error = |code, text| Some(result_error(id, BridgeError::new(code, text)));
                let Some(control) = state
                    .launcher
                    .as_ref()
                    .filter(|_| state.rescue_thread.is_none())
                else {
                    return error(
                        "not_allowed",
                        "Managed maintenance requires a desktop launcher outside rescue",
                    );
                };
                #[derive(serde::Deserialize)]
                #[serde(deny_unknown_fields)]
                struct Intent {
                    action: crate::launcher::maintenance::MaintenanceAction,
                    intent_id: uuid::Uuid,
                }
                let Ok(Intent { action, intent_id }) =
                    serde_json::from_value(args.unwrap_or_default())
                else {
                    return error("invalid_argument", "Unknown maintenance intent");
                };
                let Some(instance_id) = selected_instance.filter(|id| !id.is_empty()) else {
                    return error(
                        "invalid_state",
                        "Maintenance requires the exact selected Core",
                    );
                };
                if operation_id.is_some() || handles.contains_key(&id) {
                    return error("invalid_call", "Invalid maintenance call identity");
                }
                let lifecycle = control.state.borrow();
                if outstanding.load(Ordering::SeqCst) >= SESSION_IN_FLIGHT + SESSION_QUEUE {
                    return error("busy", "Managed maintenance is busy");
                }
                if lifecycle.phase != crate::launcher::Phase::Running
                    || lifecycle.instance_id.as_deref() != Some(instance_id.as_str())
                    || !matches!(state.hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some(instance_id.as_str()))
                {
                    return error("invalid_state", "Studio does not own the selected Core");
                }
                let (admitted, receipt) = tokio::sync::oneshot::channel();
                if control
                    .requests
                    .try_send(crate::launcher::Request::Maintenance {
                        intent_id,
                        action,
                        instance_id,
                        admitted,
                    })
                    .is_err()
                {
                    return error("busy", "Launcher action already queued");
                }
                outstanding.fetch_add(1, Ordering::SeqCst);
                let slot = Outstanding(outstanding.clone());
                let tx = results_tx.clone();
                let handle = tasks.spawn(async move {
                    let _slot = slot;
                    let frame = match receipt.await {
                        Ok(true) => ServerFrame::Result { id, response: Some(json!({"ok": true, "operation_id": "gateway", "protocol_version": 0, "result": {"accepted": true, "intent_id": intent_id}})), error: None },
                        Ok(false) => result_error(id, BridgeError::new("invalid_state", "The launcher no longer owns an eligible Core")),
                        Err(_) => result_error(id, BridgeError::new("unconfirmed", "The launcher did not confirm admission")),
                    };
                    let _ = tx.send(TaskFrame::new(id, frame)).await;
                });
                handles.insert(id, handle);
                return None;
            }
            let picker_write = command == "attachment.add";
            let docs = matches!(
                command.as_str(),
                "docs.source.list" | "docs.source.add" | "docs.source.remove"
            );
            let attachment_maintenance =
                matches!(command.as_str(), "attachment.remove" | "storage.collect");
            let index_maintenance = matches!(command.as_str(), "index.remove" | "index.shrink");
            let instruction_read = matches!(command.as_str(), "layer.list" | "layer.read");
            let instruction = instruction_read
                || matches!(
                    command.as_str(),
                    "layer.add" | "layer.update" | "layer.remove"
                );
            let open = if command == "apps.open" {
                match decode_app_open(args.take(), selected_instance.as_deref()) {
                    Ok(open) => Some(open),
                    Err(error) => return Some(result_error(id, error)),
                }
            } else {
                None
            };
            let portable_app =
                matches!(command.as_str(), "apps.link.resolve" | "apps.availability")
                    || open.as_ref().is_some_and(|open| open.intent.is_portable());
            let embedded_retire = command == "apps.embedded.retire";
            let embedded_app = embedded_retire
                || matches!(
                    open.as_ref().map(|open| &open.intent),
                    Some(crate::apps::OpenIntent::Embedded { .. })
                )
                || (command == "apps.call"
                    && args
                        .as_ref()
                        .is_some_and(|args| args.get("embedded_session").is_some()));
            let viewer_read = command == "apps.call"
                && args
                    .as_ref()
                    .and_then(|args| args.get("op"))
                    .and_then(Value::as_str)
                    .is_some_and(|op| matches!(op, "file.read" | "file.retire"));
            let thread_size = command == "thread.size";
            let cancel_size = command == "bridge.thread_size.stop";
            let mut measurement_stop = None;
            let measurement = if thread_size {
                let pair = selected_instance.as_deref().zip(operation_id.as_deref());
                let Some((instance, operation)) = pair.filter(|(instance, operation)| matches!(state.hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some(*instance) && operation.split_once(':').is_some_and(|(epoch, nonce)| info.operation_epoch.as_deref() == Some(epoch) && uuid::Uuid::parse_str(nonce).is_ok()))) else {
                    return Some(result_error(id, BridgeError::new("not_allowed", "Thread size requires a selected Core and operation ID")));
                };
                if !measures.is_empty() {
                    return Some(result_error(
                        id,
                        BridgeError::new("busy", "A Thread size request is already in flight"),
                    ));
                }
                // At most one Stop and one retirement can be sent for this call.
                let (control, stopped) = mpsc::channel(2);
                measurement_stop = Some(stopped);
                Some(MeasurementCall {
                    instance: instance.to_owned(),
                    operation: operation.to_owned(),
                    owner_operation: format!(
                        "{}:{}",
                        operation.split_once(':').unwrap().0,
                        uuid::Uuid::new_v4()
                    ),
                    control,
                    stop_id: None,
                    retired: false,
                })
            } else {
                None
            };
            // One Thread for the selected Core; its children may follow it (Studio #587, rule 3).
            let selected_single_archive = command == "thread.archive"
                && selected_instance.is_some()
                && args.as_ref().is_some_and(|args| {
                    args.get("thread_ids")
                        .and_then(Value::as_array)
                        .is_some_and(|ids| ids.len() == 1)
                        && args.get("descendants").is_none_or(Value::is_boolean)
                });
            let selected_thread_list = matches!(command.as_str(), "thread.list" | "thread.active")
                && selected_instance.is_some();
            let thread_trim = command == "thread.prune";
            let thread_ask = command == "message.ask";
            let selected_connection_action = selected_instance.is_some()
                && matches!(
                    command.as_str(),
                    "connection.test" | "config.set" | "credentials.clear"
                );
            let selected_model_list = command == "model.list"
                && selected_instance.is_some()
                && operation_id.is_none()
                && args.as_ref().is_some_and(|args| {
                    ["thread_id", "connection"].into_iter().all(|key| {
                        args.get(key)
                            .and_then(Value::as_str)
                            .is_some_and(|value| !value.is_empty())
                    })
                });
            let selected_required = embedded_app
                || viewer_read
                || portable_app
                || docs
                || picker_write
                || attachment_maintenance
                || index_maintenance
                || instruction
                || thread_size
                || cancel_size
                || thread_trim
                || thread_ask
                || command == "thread.active"
                || selected_instance.is_some();
            if selected_required
                && (selected_instance.as_deref().is_none_or(str::is_empty)
                    || !(embedded_app
                        || viewer_read
                        || portable_app
                        || docs
                        || instruction
                        || attachment_maintenance
                        || index_maintenance
                        || thread_size
                        || cancel_size
                        || thread_trim
                        || thread_ask
                        || selected_thread_list
                        || selected_single_archive
                        || selected_connection_action
                        || selected_model_list
                        || matches!(
                            command.as_str(),
                            "attachment.add"
                                | "message.send"
                                | "draft.submit"
                                | "thread.create"
                                | "message.get"
                                | "history.read"
                        ))
                    || ((attachment_maintenance
                        || instruction_read
                        || portable_app
                        || viewer_read
                        || cancel_size
                        || selected_thread_list)
                        && operation_id.is_some())
                    || state.rescue_thread.is_some()
                    || (picker_write && path_browse(state) != PathBrowse::Available))
            {
                return Some(result_error(
                    id,
                    BridgeError::new(
                        "not_allowed",
                        "This call requires an eligible command and exact selected Core instance",
                    ),
                ));
            }
            if instruction
                && !matches!(state.hub.owner_state(), OwnerState::Connected { info }
                if info.instance_id.as_deref() == selected_instance.as_deref()
                    && info.capabilities.iter().any(|cap| cap == "config.edit"))
            {
                return Some(result_error(
                    id,
                    BridgeError::new(
                        "not_allowed",
                        "Instructions require the selected Core with config.edit",
                    ),
                ));
            }
            if handles.contains_key(&id) || measures.values().any(|call| call.stop_id == Some(id)) {
                return Some(result_error(
                    id,
                    BridgeError::new("invalid_call", "call id already in flight"),
                ));
            }
            if command == "rescue.action" || command == "bridge.studio_storage" {
                let error = |code, text| Some(result_error(id, BridgeError::new(code, text)));
                let Some((control, rescue)) = state
                    .launcher
                    .as_ref()
                    .and_then(|c| c.rescue.as_ref().map(|rescue| (c, rescue)))
                else {
                    return error("not_allowed", "rescue requires a desktop rescue controller");
                };
                use crate::launcher::{
                    Phase,
                    rescue::{Action, Admission, FailureKind, Request, StorageAction},
                };
                if outstanding.load(Ordering::SeqCst) >= SESSION_IN_FLIGHT + SESSION_QUEUE {
                    return error("busy", "too many calls in flight; retry on user action");
                }
                let request = if command == "bridge.studio_storage" {
                    let Ok(action) =
                        serde_json::from_value::<StorageAction>(args.unwrap_or(Value::Null))
                    else {
                        return error("invalid_call", "invalid Studio storage action");
                    };
                    Request::Storage { action }
                } else {
                    let Ok(action) = serde_json::from_value::<Action>(args.unwrap_or(Value::Null))
                    else {
                        return error("invalid_call", "invalid rescue action");
                    };
                    if matches!(action, Action::Open)
                        && (!matches!(
                            control.state.borrow().phase,
                            Phase::Starting | Phase::Failed | Phase::Exited
                        ) || matches!(state.hub.owner_state(), OwnerState::Connected { .. })
                            || control
                                .state
                                .borrow()
                                .maintenance
                                .as_ref()
                                .is_some_and(|operation| operation.active()))
                    {
                        return error(
                            "invalid_state",
                            "Ask for help is available during startup or troubleshooting",
                        );
                    }
                    match action {
                        Action::Open => {
                            let snapshot = state.hub.startup_stages();
                            let (stage, progress) = &*snapshot.borrow();
                            Request::Open {
                                startup_facts: crate::launcher::rescue::startup_facts(
                                    &control.state.borrow(),
                                    *stage,
                                    progress.as_ref(),
                                    &state.config.data_dir,
                                    control.studio_log.as_deref(),
                                    control.core_log.as_deref(),
                                ),
                            }
                        }
                        Action::Close { session } => Request::Close { session },
                    }
                };
                let inventory = matches!(request, Request::Storage { .. });
                let (reply, receipt) = tokio::sync::oneshot::channel();
                if rescue
                    .requests
                    .try_send(Admission { request, reply })
                    .is_err()
                {
                    return error("busy", "Rescue is busy or unavailable. Try again.");
                }
                outstanding.fetch_add(1, Ordering::SeqCst);
                let slot = Outstanding(outstanding.clone());
                let tx = results_tx.clone();
                let handle = tasks.spawn(async move {
                    let _slot = slot;
                    let frame = match receipt.await {
                        Ok(Ok(())) => ServerFrame::Result { id, response: Some(json!({"ok": true, "operation_id": "gateway", "protocol_version": 0, "result": {"accepted": true, "completed": inventory}})), error: None },
                        Ok(Err(failure)) => result_error(id, BridgeError::new(match (inventory, failure.kind) {
                            (_, FailureKind::Unconfirmed) => "unconfirmed",
                            (_, FailureKind::PartiallyRemoved) => "inventory_partially_removed",
                            (true, FailureKind::NothingRemoved) => "inventory_failed",
                            (false, FailureKind::NothingRemoved) => "invalid_state",
                        }, failure.reason)),
                        Err(_) => result_error(id, BridgeError::new("unconfirmed", "The launcher did not confirm the rescue action result")),
                    };
                    let _ = tx.send(TaskFrame::new(id, frame)).await;
                });
                handles.insert(id, handle);
                return None;
            }
            // The bridge's own calls: they never reach the owner.
            if command == "bridge.path_browse" {
                if outstanding.load(Ordering::SeqCst) >= SESSION_IN_FLIGHT + SESSION_QUEUE {
                    return Some(result_error(
                        id,
                        BridgeError::new("busy", "Too many calls in flight"),
                    ));
                }
                let Ok(args) = serde_json::from_value::<crate::paired_picker::Browse>(
                    args.unwrap_or_default(),
                ) else {
                    return Some(result_error(
                        id,
                        BridgeError::new("invalid_argument", "Invalid path browse request"),
                    ));
                };
                if operation_id.is_some()
                    || path_browse(state) != PathBrowse::Available
                    || !matches!(state.hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some(&*args.instance_id))
                {
                    return Some(result_error(
                        id,
                        BridgeError::new(
                            "not_allowed",
                            "Path browsing needs the current local Core",
                        ),
                    ));
                }
                let Ok(permit) = state.global.clone().try_acquire_owned() else {
                    return Some(result_error(
                        id,
                        BridgeError::new("busy", "Too many calls in flight"),
                    ));
                };
                outstanding.fetch_add(1, Ordering::SeqCst);
                let slot = Outstanding(outstanding.clone());
                let tx = results_tx.clone();
                let handle = tasks.spawn(async move {
                    let _slot = slot;
                    let read = crate::paired_picker::browse(args, permit).await;
                    let frame = match read {
                        Ok(result) => ServerFrame::Result { id, response: Some(json!({"protocol_version": 0, "operation_id": "gateway", "ok": true, "result": result})), error: None },
                        Err(crate::paired_picker::Failure::Path(message)) => result_error(id, BridgeError::new("path_unavailable", message)),
                        Err(crate::paired_picker::Failure::Process) => result_error(id, BridgeError::new("io_failed", "Paired path picker did not complete")),
                    };
                    let _ = tx.send(TaskFrame::new(id, frame)).await;
                });
                handles.insert(id, handle);
                return None;
            }
            if command == "bridge.memory" {
                let tx = results_tx.clone();
                let handle = tasks.spawn(async move {
                    let result = crate::process::memory().await;
                    let response = json!({"protocol_version": 0, "operation_id": "gateway", "ok": true, "result": result});
                    let _ = tx.send(TaskFrame::new(id, ServerFrame::Result { id, response: Some(response), error: None })).await;
                });
                handles.insert(id, handle);
                return None;
            }
            if embedded_retire {
                let text = |key| {
                    args.as_ref()
                        .and_then(|a| a.get(key))
                        .and_then(Value::as_str)
                        .filter(|text| !text.is_empty())
                };
                let (Some(name), Some(thread), Some(session), Some(instance)) = (
                    text("name"),
                    text("thread"),
                    text("session"),
                    selected_instance.as_deref(),
                ) else {
                    return Some(result_error(
                        id,
                        BridgeError::new(
                            "invalid_args",
                            "Embedded App retirement requires an exact session",
                        ),
                    ));
                };
                state
                    .apps
                    .retire_embedded(scope, name, thread, session, instance);
                let response = json!({"protocol_version": 0, "operation_id": "gateway", "ok": true, "result": {}});
                return Some(ServerFrame::Result {
                    id,
                    response: Some(response),
                    error: None,
                });
            }
            if state.rescue_thread.is_none()
                && let Some(name) = command.strip_prefix("apps.")
            {
                return apps_call(
                    name,
                    id,
                    (args, selected_instance, open),
                    state,
                    scope,
                    results_tx,
                    tasks,
                    handles,
                );
            }
            if cancel_size {
                let target = args.and_then(|args| {
                    serde_json::from_value::<shellboy::protocol::OperationTarget>(args).ok()
                });
                if let Some(target) = target
                    && let Some(active) = measures.values_mut().find(|call| {
                        call.admits_cancel(selected_instance.as_deref(), &target.operation_id)
                    })
                    && active.control.try_send(MeasurementIntent::Stop(id)).is_ok()
                {
                    active.stop_id = Some(id);
                    return None;
                }
                return Some(result_error(
                    id,
                    BridgeError::new(
                        "not_allowed",
                        "Cancellation needs the active Thread size operation on this session",
                    ),
                ));
            }
            let command = match build_command(&command, args) {
                Ok(command) => command,
                Err(e) => return Some(result_error(id, e)),
            };
            #[cfg(feature = "next-shellboy")]
            match &command {
                Command::DraftImage(args)
                    if operation_id.is_some()
                        || !crate::composer_images::selected_owner(state, &args.instance_id) =>
                {
                    return Some(result_error(
                        id,
                        BridgeError::new(
                            "not_allowed",
                            "draft attachment transfer requires the selected local Core",
                        ),
                    ));
                }
                Command::DraftSubmit(_)
                    if !selected_instance.as_deref().is_some_and(|instance| {
                        crate::composer_images::selected_owner(state, instance)
                    }) =>
                {
                    return Some(result_error(
                        id,
                        BridgeError::new(
                            "not_allowed",
                            "draft submission requires the selected local Core",
                        ),
                    ));
                }
                _ => {}
            }
            if let Some(thread) = &state.rescue_thread
                && access(&command) == Access::Mutation
                && !matches!(&command, Command::MessageSend(args) if args.thread_id.as_ref() == Some(thread))
            {
                return Some(result_error(
                    id,
                    BridgeError::new(
                        "not_allowed",
                        "the rescue panel only sends to its rescue Thread",
                    ),
                ));
            }
            if let Command::OwnerShutdown(args) = &command {
                let owner = state.hub.owner_state();
                let matches = matches!(owner, OwnerState::Connected { info } if info.instance_id.as_deref() == Some(&*args.instance_id));
                let managed_or_starting = state.launcher.as_ref().is_some_and(|control| {
                    let lifecycle = control.state.borrow();
                    lifecycle
                        .maintenance
                        .as_ref()
                        .is_some_and(|operation| operation.active())
                        || matches!(
                            lifecycle.phase,
                            crate::launcher::Phase::Running
                                | crate::launcher::Phase::Starting
                                | crate::launcher::Phase::Stopping
                        )
                });
                if state.rescue_thread.is_some()
                    || !matches
                    || managed_or_starting
                    || operation_id.is_none()
                {
                    return Some(result_error(
                        id,
                        BridgeError::new(
                            "not_allowed",
                            "shutdown requires a request for the current external Core",
                        ),
                    ));
                }
            }
            if outstanding.load(Ordering::SeqCst) >= SESSION_IN_FLIGHT + SESSION_QUEUE {
                return Some(result_error(
                    id,
                    BridgeError::new("busy", "too many calls in flight; retry on user action"),
                ));
            }
            if let Some(measurement) = measurement {
                operation_id = Some(measurement.owner_operation.clone());
                measures.insert(id, measurement);
            }
            outstanding.fetch_add(1, Ordering::SeqCst);
            let slot = Outstanding(outstanding.clone());
            let (owner, global, in_flight, tx) = (
                state.owner.clone(),
                state.global.clone(),
                in_flight.clone(),
                results_tx.clone(),
            );
            let hub = state.hub.clone();
            // Only the relay to this bridge's own Core reports a call no Core served (Studio #645); a rescue
            // session's calls go to its own isolated profile.
            let reports = state.rescue_thread.is_none();
            let handle = tasks.spawn(async move {
                let _slot = slot;
                #[cfg(feature = "next-shellboy")]
                let transfer_instance = match &command {
                    Command::DraftImage(args) => Some(args.instance_id.clone()),
                    _ => None,
                };
                #[cfg(not(feature = "next-shellboy"))]
                let transfer_instance: Option<String> = None;
                let announce_id = transfer_instance.is_none()
                    && operation_id.is_none()
                    && access(&command) == Access::Mutation;
                let mut permit = if announce_id {
                    let Ok(permit) = tx.clone().reserve_owned().await else {
                        return;
                    };
                    Some(permit)
                } else {
                    None
                };
                let mut announce = |operation_id: &str| {
                    if let Some(permit) = permit.take() {
                        permit.send(TaskFrame::new(
                            id,
                            ServerFrame::OperationId {
                                id,
                                operation_id: operation_id.to_owned(),
                            },
                        ));
                    }
                };
                let mut selected = transfer_instance.or(selected_instance);
                let mut operation = operation_id;
                let mut control = measurement_stop;
                let mut prior_refusal = None;
                let mut stop_frame = None;
                let frame = loop {
                    let permits = async {
                        Some((
                            in_flight.acquire().await.ok()?,
                            global.acquire().await.ok()?,
                        ))
                    };
                    let permits = tokio::select! {
                        biased;
                        intent = measurement_intent(&mut control) => {
                            stop_frame = local_stop(intent);
                            break local_retirement(id);
                        }
                        permits = permits => permits,
                    };
                    let Some(permits) = permits else { return };
                    if let Some(refusal) = prior_refusal.take()
                        && retry_instance(
                            &hub.owner_state(),
                            selected.as_deref(),
                            operation.as_deref().unwrap_or_default(),
                        )
                        .is_none()
                    {
                        break owner_result(id, Ok(refusal));
                    }
                    let operation_to_send = operation.clone();
                    let attempt_instance = selected.clone();
                    // Taken right before each attempt, after its permits and its instance (Studio #645).
                    let waits = hub.waits();
                    let selected_for_attempt = attempt_instance.as_deref();
                    let announce_now = announce_id && operation_to_send.is_none();
                    let attempt = async {
                        if let Some(instance) = selected_for_attempt {
                            owner
                                .call_selected(
                                    instance,
                                    command.clone(),
                                    operation_to_send,
                                    announce_now
                                        .then_some(&mut announce as &mut (dyn FnMut(&str) + Send)),
                                )
                                .await
                        } else if announce_now {
                            owner
                                .call_announcing(command.clone(), None, &mut announce)
                                .await
                        } else {
                            owner.call(command.clone(), operation_to_send, None).await
                        }
                    };
                    let outcome = tokio::select! {
                        biased;
                        intent = measurement_intent(&mut control) => {
                            // Leaving this attempt drops its own IPC stream. Core observes EOF
                            // even if the measurement has not registered for operation.cancel.
                            stop_frame = local_stop(intent);
                            break local_retirement(id);
                        }
                        result = attempt => result,
                    };
                    drop(permits);
                    if reports && crate::owner::no_core_served(outcome.as_ref()) {
                        hub.report_no_core(waits, attempt_instance.as_deref());
                    }
                    let response = match outcome {
                        Ok(response) => response,
                        Err(error) => break owner_result(id, Err(error)),
                    };
                    if operation
                        .as_ref()
                        .is_some_and(|operation| operation != &response.operation_id)
                    {
                        break owner_result(id, Ok(response));
                    }
                    let Some(delay) = admission_retry_delay(&response) else {
                        break owner_result(id, Ok(response));
                    };
                    let Some(instance) = retry_instance(
                        &hub.owner_state(),
                        selected.as_deref(),
                        &response.operation_id,
                    ) else {
                        break owner_result(id, Ok(response));
                    };
                    selected = Some(instance);
                    operation = Some(response.operation_id.clone());
                    tokio::select! {
                        biased;
                        intent = measurement_intent(&mut control) => {
                            stop_frame = local_stop(intent);
                            break local_retirement(id);
                        }
                        () = owner.wait_admission_retry(&response.operation_id, delay) => {}
                    }
                    prior_refusal = Some(response);
                };
                // Close acceptance before publishing; a Stop already queued at settlement
                // still deserves an explicit result, not a fabricated Core receipt.
                if let Some(control) = &mut control {
                    control.close();
                    while let Ok(intent) = control.try_recv() {
                        if let MeasurementIntent::Stop(stop_id) = intent {
                            stop_frame = Some(result_error(
                                stop_id,
                                BridgeError::new("not_allowed", "Thread size is already settled"),
                            ));
                        }
                    }
                }
                let mut result = TaskFrame::new(id, frame);
                result.stop = stop_frame;
                let _ = tx.send(result).await;
            });
            handles.insert(id, handle);
            None
        }
    }
}

async fn measurement_intent(
    control: &mut Option<mpsc::Receiver<MeasurementIntent>>,
) -> MeasurementIntent {
    if let Some(control) = control
        && let Some(intent) = control.recv().await
    {
        return intent;
    }
    std::future::pending().await
}

fn local_retirement(id: u64) -> ServerFrame {
    ServerFrame::MeasurementRetired { id }
}

fn local_stop(intent: MeasurementIntent) -> Option<ServerFrame> {
    match intent {
        MeasurementIntent::Stop(id) => Some(local_retirement(id)),
        MeasurementIntent::Retire => None,
    }
}

fn owner_result(
    id: u64,
    outcome: Result<Response<Value>, shellboy::protocol::ApiError>,
) -> ServerFrame {
    match outcome {
        Ok(response) => ServerFrame::Result {
            id,
            response: serde_json::to_value(response).ok(),
            error: None,
        },
        Err(api) => result_error(
            id,
            BridgeError {
                code: "owner_call_failed",
                message: api.message.clone(),
                owner_error: Some(Box::new(api)),
            },
        ),
    }
}

fn admission_retry_delay(response: &Response<Value>) -> Option<std::time::Duration> {
    let error = response.error.as_ref()?;
    let details = error.details.as_ref()?;
    if response.ok
        || error.code != ErrorCode::InvalidState
        || details["phase"] != "admission"
        || details["request_may_have_been_applied"] != false
    {
        return None;
    }
    details["retry_after_ms"]
        .as_u64()
        .filter(|delay| *delay > 0)
        .map(std::time::Duration::from_millis)
}

fn retry_instance(owner: &OwnerState, selected: Option<&str>, operation: &str) -> Option<String> {
    let OwnerState::Connected { info } = owner else {
        return None;
    };
    let instance = info.instance_id.as_ref()?;
    let (epoch, _) = operation.split_once(':')?;
    (selected.is_none_or(|id| id == instance) && info.operation_epoch.as_deref() == Some(epoch))
        .then(|| instance.clone())
}

#[derive(Debug)]
struct AppOpen {
    name: String,
    params: Option<Value>,
    intent: OpenIntent,
}

fn decode_app_open(args: Option<Value>, selected: Option<&str>) -> Result<AppOpen, BridgeError> {
    let malformed = || BridgeError::new("invalid_args", "Invalid app open intent");
    let mut args = match args {
        Some(Value::Object(args)) => args,
        _ => return Err(malformed()),
    };
    let nonempty = |value| match value {
        Value::String(text) if !text.is_empty() => Ok(text),
        _ => Err(malformed()),
    };
    let name = nonempty(args.remove("name").ok_or_else(malformed)?)?;
    let folder_key = args.remove("folder_key");
    let focus_only = args.remove("focus_only");
    let thread = args.remove("embedded_thread");
    let intent = match (selected, folder_key, focus_only, thread) {
        (None, None, None, None) => OpenIntent::Ordinary,
        (Some(instance), key, None, Some(thread)) if !instance.is_empty() => OpenIntent::Embedded {
            instance: instance.to_owned(),
            thread: nonempty(thread)?,
            folder_key: key.map(nonempty).transpose()?,
        },
        (Some(instance), Some(key), focus, None) if !instance.is_empty() => {
            let instance = instance.to_owned();
            let folder_key = nonempty(key)?;
            match focus {
                None | Some(Value::Bool(false)) => OpenIntent::PortableOpen {
                    instance,
                    folder_key,
                },
                Some(Value::Bool(true)) => OpenIntent::PortableFocus {
                    instance,
                    folder_key,
                },
                _ => return Err(malformed()),
            }
        }
        _ => return Err(malformed()),
    };
    Ok(AppOpen {
        name,
        params: args.remove("params"),
        intent,
    })
}

#[allow(clippy::too_many_arguments)]
fn apps_call<O: Owner>(
    name: &str,
    id: u64,
    (args, selected_instance, open): (Option<Value>, Option<String>, Option<AppOpen>),
    state: &AppState<O>,
    scope: &crate::apps::ConnectionScope,
    results_tx: &mpsc::Sender<TaskFrame>,
    tasks: &mut JoinSet<()>,
    handles: &mut HashMap<u64, AbortHandle>,
) -> Option<ServerFrame> {
    let (apps, scope) = (state.apps.clone(), scope.clone());
    if handles.len() >= APP_CALLS {
        return Some(result_error(
            id,
            BridgeError::new("busy", "too many calls in flight"),
        ));
    }
    let (name, tx) = (name.to_owned(), results_tx.clone());
    let handle = tasks.spawn(async move {
        let text = |key: &str| args.as_ref().and_then(|a| a.get(key)).and_then(Value::as_str).unwrap_or_default().to_owned();
        let result = if let Some(open) = open {
            apps.open_at(&open.name, open.params.as_ref(), &open.intent, &scope).await
        } else if name == "link.resolve" {
            apps.resolve_link(selected_instance.as_deref().expect("selected app lookup"), &text("folder")).await
        } else { (match name.as_str() {
            "list" => {
                let cursor = args.as_ref().and_then(|a| a.get("cursor")).and_then(Value::as_str);
                match args.as_ref().and_then(|a| a.get("thread")) {
                    None => apps.list(None, cursor).await,
                    Some(Value::String(thread)) => apps.list(Some(thread), cursor).await,
                    Some(_) => Err(("invalid_args", "App list Thread must be a string".into())),
                }
            }
            "availability" => apps.availability(selected_instance.as_deref().expect("selected App catalogue lookup"), &text("name"), &text("thread")).await,
            "launches" => {
                let shown = args.as_ref().and_then(|a| a.get("sessions")).and_then(Value::as_array);
                apps.standing(shown.map_or(&[], Vec::as_slice))
            }
            "launch.spec" => apps.launch_spec(&text("name")).await,
            "call" => {
                let inner = args.as_ref().and_then(|a| a.get("args")).cloned().unwrap_or_else(|| json!({}));
                match text("op").as_str() {
                    "file.retire" => {
                        apps.retire(&text("name"), &text("session"));
                        Ok(json!({"ok": true}))
                    }
                    op if args.as_ref().is_some_and(|args| args.get("embedded_session").is_some()) => Ok(apps.call_embedded(&text("name"), &text("embedded_session"), selected_instance.as_deref().unwrap_or_default(), op, inner).await),
                    op => Ok(apps.call_launched(&text("name"), &text("session"), op, inner).await),
                }
            }
            _ => Err(("invalid_call", format!("no call apps.{name}"))),
        }).map_err(crate::apps::LaunchFail::from) };
        let response = match result {
            Ok(result) => json!({"protocol_version": 0, "operation_id": "gateway", "ok": true, "result": result}),
            Err(crate::apps::LaunchFail(code, message, details)) => json!({"protocol_version": 0, "operation_id": "gateway", "ok": false, "error": {"code": code, "message": message, "details": details}}),
        };
        let _ = tx.send(TaskFrame::new(id, ServerFrame::Result { id, response: Some(response), error: None })).await;
    });
    handles.insert(id, handle);
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_definite_pre_admission_refusals_supply_a_retry_delay() {
        let delay = |code, phase, ambiguous, hint| {
            admission_retry_delay(&Response::failure(
                "epoch:request",
                shellboy::protocol::ApiError::new(code, "refused").details(json!({
                    "phase": phase,
                    "request_may_have_been_applied": ambiguous,
                    "retry_after_ms": hint,
                })),
            ))
        };
        let invalid = ErrorCode::InvalidState;
        assert_eq!(
            delay(invalid, "admission", false, json!(250)),
            Some(std::time::Duration::from_millis(250)),
        );
        assert_eq!(
            delay(invalid, "admission", false, json!(1001)),
            Some(std::time::Duration::from_millis(1001))
        );
        assert_eq!(delay(invalid, "admission", true, json!(250)), None);
        assert_eq!(delay(invalid, "execution", false, json!(250)), None);
        for hint in [json!(null), json!("250"), json!(0)] {
            assert_eq!(delay(invalid, "admission", false, hint), None);
        }
    }

    #[test]
    fn app_open_ingress_cannot_turn_malformed_focus_into_open() {
        let decode = |args| decode_app_open(Some(args), Some("selected"));
        for invalid in [json!("true"), json!(null), json!(1), json!({})] {
            let error =
                decode(json!({"name":"board", "folder_key":"folder", "focus_only":invalid}))
                    .unwrap_err();
            assert_eq!(error.code, "invalid_args");
        }
        assert!(decode(json!({"name":"board", "focus_only":true})).is_err());
        assert!(decode(json!({"name":"board", "folder_key":""})).is_err());
        assert!(
            decode_app_open(Some(json!({"name":"board", "folder_key":"folder"})), None,).is_err()
        );
        assert!(matches!(
            decode(json!({"name":"board", "folder_key":"folder", "focus_only":true}))
                .unwrap()
                .intent,
            OpenIntent::PortableFocus { .. }
        ));
        assert!(matches!(
            decode(json!({"name":"board", "folder_key":"folder"}))
                .unwrap()
                .intent,
            OpenIntent::PortableOpen { .. }
        ));
        assert!(matches!(
            decode(json!({"name":"board", "embedded_thread":"t", "folder_key":"folder"}))
                .unwrap()
                .intent,
            OpenIntent::Embedded { folder_key: Some(key), .. } if key == "folder"
        ));
        assert!(decode(json!({"name":"board", "embedded_thread":"t", "folder_key":""})).is_err());
        assert!(matches!(
            decode_app_open(Some(json!({"name":"board"})), None,)
                .unwrap()
                .intent,
            OpenIntent::Ordinary
        ));
    }

    #[test]
    fn a_decode_error_never_repeats_a_credential() {
        for command in ["credentials.set", "connection.test"] {
            let error = build_command(
                command,
                Some(json!({"connection": 7, "value": "SECRET-KEY", "api_key": "SECRET-KEY"})),
            )
            .unwrap_err();
            assert_eq!(error.code, "invalid_call", "{command}");
            assert!(
                !error.message.contains("SECRET-KEY"),
                "{command}: {}",
                error.message
            );
        }
    }

    /// Every request shape the web sends (one example per command and set of true flags in
    /// `web/data/src/request-shapes.json`; the web test harness fails a test that sends a shape
    /// missing from it) decodes and is admitted here, so a flag the bridge refuses fails this
    /// test instead of a screen (#584).
    #[test]
    fn every_web_request_shape_is_admitted() {
        let shapes: Vec<Value> =
            serde_json::from_str(include_str!("../web/data/src/request-shapes.json")).unwrap();
        assert!(shapes.len() > 80, "{} shapes", shapes.len());
        let refused: Vec<String> = shapes
            .iter()
            .filter_map(|shape| {
                let command = shape["command"].as_str().unwrap();
                let args = host_paths(shape["args"].clone());
                let error = build_command(command, Some(args.clone())).err()?;
                Some(format!(
                    "{command} {args}: {} {}",
                    error.code, error.message
                ))
            })
            .collect();
        assert!(refused.is_empty(), "{refused:#?}");
    }

    /// The examples' path fields are written as POSIX fixture paths. The allowlist's absolute-path
    /// rule is a real boundary, so each one becomes a path that is absolute on this host before the
    /// check. A fixture path outside these fields names a path field missing here.
    fn host_paths(mut args: Value) -> Value {
        const PATH_FIELDS: [&str; 5] = ["paths", "path", "expected_path", "file", "cwd"];
        fn posix_paths(value: &Value, found: &mut Vec<String>) {
            match value {
                Value::String(text) if text.starts_with('/') => found.push(text.clone()),
                Value::Array(items) => items.iter().for_each(|item| posix_paths(item, found)),
                Value::Object(fields) => fields.values().for_each(|item| posix_paths(item, found)),
                _ => {}
            }
        }
        let mut others = args.clone();
        if let Some(fields) = others.as_object_mut() {
            fields.retain(|name, _| !PATH_FIELDS.contains(&name.as_str()));
        }
        let mut stray = Vec::new();
        posix_paths(&others, &mut stray);
        assert!(
            stray.is_empty(),
            "fixture paths outside the path fields: {stray:?} in {args}"
        );
        let host = |value: &mut Value| {
            if let Some(path) = value.as_str() {
                let relative = path
                    .strip_prefix('/')
                    .expect("fixture paths are absolute POSIX paths");
                *value = Value::String(std::env::temp_dir().join(relative).display().to_string());
            }
        };
        for field in PATH_FIELDS {
            match args.get_mut(field) {
                Some(Value::Array(items)) => items.iter_mut().for_each(host),
                Some(value) => host(value),
                None => {}
            }
        }
        args
    }

    #[test]
    fn calls_are_decoded_strictly_and_checked_against_the_allowlist() {
        assert!(build_command("thread.list", None).is_ok());
        assert!(build_command("thread.active", Some(json!({}))).is_ok());
        assert!(build_command("thread.active", Some(json!({"cursor": "old"}))).is_err());
        assert!(build_command("turn.interrupt", Some(json!({"turn_id":"turn"}))).is_ok());
        assert!(build_command("owner.shutdown", Some(json!({"instance_id":"x"}))).is_ok());
        assert_eq!(
            build_command("events.wait", None).unwrap_err().code,
            "not_allowed"
        );
        for (command, args) in [
            (
                "thread.get",
                json!({"thread_id":"thread","include_execution":true}),
            ),
            (
                "shell.write",
                json!({"execution_id":"shell","text":"input","encoding":"UTF-8"}),
            ),
            ("shell.eof", json!({"execution_id":"shell"})),
        ] {
            assert_eq!(
                build_command(command, Some(args)).unwrap_err().code,
                "not_allowed",
                "{command}"
            );
        }
        for deliver in ["now", "complete"] {
            assert_eq!(
                build_command(
                    "message.send",
                    Some(json!({"thread_id":"t","text":"hi","deliver":deliver}))
                )
                .unwrap_err()
                .code,
                "not_allowed",
                "delivery mode {deliver}"
            );
        }
        assert_eq!(
            build_command("no.such", None).unwrap_err().code,
            "invalid_call"
        );
        assert_eq!(
            build_command("thread.list", Some(json!({"bogus":1})))
                .unwrap_err()
                .code,
            "invalid_call"
        );
        let Command::MessageSend(send) =
            build_command("message.send", Some(json!({"text":"hi","thread_id":"t"}))).unwrap()
        else {
            panic!("message.send")
        };
        assert!(send.human);
        assert_eq!(send.sender_label.as_deref(), Some("web"));
    }

    #[test]
    fn attachment_list_requires_the_paged_pin_and_thread_scope() {
        let scoped = build_command(
            "attachment.list",
            Some(json!({"thread_id":"thread", "limit":50, "cursor":"opaque"})),
        );
        let parsed = scoped.unwrap();
        assert_eq!(access(&parsed), Access::Read);
        let Command::AttachmentList(args) = parsed else {
            panic!("expected attachment.list");
        };
        assert_eq!(args.limit, 50);
        assert_eq!(args.cursor.as_deref(), Some("opaque"));
        assert!(
            build_command(
                "attachment.list",
                Some(json!({"thread_id":"thread","limit":201}))
            )
            .is_err()
        );
        assert!(build_command("attachment.list", Some(json!({"limit":50}))).is_err());
    }

    #[test]
    fn guide_source_admission_is_limited_to_list_add_and_guarded_remove() {
        for (command, args, want) in [
            ("docs.source.list", json!({}), Access::Read),
            (
                "docs.source.add",
                json!({"name":"team","path":"/guides"}),
                Access::Mutation,
            ),
            (
                "docs.source.remove",
                json!({"name":"team","expected_path":"/guides"}),
                Access::Mutation,
            ),
        ] {
            assert_eq!(access(&build_command(command, Some(args)).unwrap()), want);
        }
        for (command, args) in [
            ("docs.source.remove", json!({"name":"team"})),
            (
                "docs.source.update",
                json!({"name":"team","path":"/guides"}),
            ),
            ("docs.source.get", json!({"name":"team"})),
        ] {
            assert_eq!(
                build_command(command, Some(args)).unwrap_err().code,
                "not_allowed"
            );
        }
    }

    #[test]
    fn instructions_only_allow_declared_reads_and_requested_mutations() {
        let path = "/workspace/AGENTS.md";
        for (name, args, expected) in [
            (
                "layer.list",
                json!({"thread_id":"t","limit":50}),
                Access::Read,
            ),
            (
                "layer.read",
                json!({"thread_id":"t","id":"agents","expected_path":path}),
                Access::Read,
            ),
            (
                "layer.read",
                json!({"owner":"user","id":"team","registration_id":"saved","expected_path":path}),
                Access::Read,
            ),
            (
                "layer.read",
                json!({"owner":"launch","id":"team","launch_provided":true,"expected_path":path}),
                Access::Read,
            ),
            (
                "layer.add",
                json!({"id":"team","file":path}),
                Access::Mutation,
            ),
            (
                "layer.update",
                json!({"id":"team","owner":"user","text":"Rules"}),
                Access::Mutation,
            ),
            (
                "layer.update",
                json!({"thread_id":"t","id":"agents","owner":"user","enabled":false}),
                Access::Mutation,
            ),
            (
                "layer.remove",
                json!({"id":"team","owner":"user","registration_id":"saved"}),
                Access::Mutation,
            ),
        ] {
            assert_eq!(access(&build_command(name, Some(args)).unwrap()), expected);
        }
        for (name, args) in [
            ("layer.read", json!({"id":"team","expected_path":path})),
            (
                "layer.read",
                json!({"thread_id":"t","id":"agents","owner":"policy","expected_path":path}),
            ),
            (
                "layer.add",
                json!({"thread_id":"t","id":"team","file":path}),
            ),
            (
                "layer.update",
                json!({"thread_id":"t","id":"team","owner":"user","text":"Rules"}),
            ),
            (
                "layer.update",
                json!({"id":"team","owner":"user","enabled":false,"order":1}),
            ),
            ("layer.remove", json!({"id":"team","owner":"user"})),
        ] {
            assert_eq!(
                build_command(name, Some(args)).unwrap_err().code,
                "not_allowed"
            );
        }
    }

    #[test]
    fn classifies_narrow_storage_cleanup_operations() {
        for category in ["raw", "managed_images"] {
            let command =
                build_command("storage.collect", Some(json!({"category": category}))).unwrap();
            assert_eq!(access(&command), Access::Mutation);
        }
        for (dry_run, expected) in [(true, Access::Read), (false, Access::Mutation)] {
            let command = build_command(
                "index.remove",
                Some(json!({"space_id":"retained", "dry_run":dry_run})),
            )
            .unwrap();
            assert_eq!(access(&command), expected);
        }
        for (args, expected) in [
            (json!({"dry_run":true}), Access::Read),
            (json!({"dry_run":true, "revert":true}), Access::Read),
            (json!({}), Access::Mutation),
            (json!({"cancel":true}), Access::Mutation),
            (json!({"revert":true}), Access::Mutation),
        ] {
            assert_eq!(
                access(&build_command("index.shrink", Some(args)).unwrap()),
                expected
            );
        }
        assert_eq!(
            build_command("index.remove", Some(json!({"space_id":" "})))
                .unwrap_err()
                .code,
            "not_allowed"
        );
    }

    #[test]
    fn analytics_and_settings_reads_are_allowed_and_their_mutations_are_not() {
        for (command, args) in [
            (
                "usage.get",
                json!({"group_by":"day","timezone":"+09:00","since":"2026-11-01T00:00:00+09:00","limit":168}),
            ),
            ("compact.list", json!({"thread_id":"t","limit":50})),
            ("storage.status", json!({})),
            ("index.status", json!({})),
            ("status", json!({"memory":true})),
            ("model.list", json!({})),
        ] {
            let parsed = build_command(command, Some(args)).unwrap();
            assert_eq!(access(&parsed), Access::Read, "{command}");
        }
        // Nothing here has a preview in the pinned owner, or it stays on its Thread.
        for (command, args) in [
            ("storage.collect", json!({"category":"all"})),
            ("index.probe", json!({})),
            ("index.rebuild", json!({})),
            ("index.backfill", json!({})),
            (
                "thread.prune",
                json!({"thread_id":"t","before_node_id":"n"}),
            ),
            (
                "thread.set",
                json!({"thread_id":"t","model":"m","title":"bad"}),
            ),
            ("compact", json!({"thread_id":"t"})),
        ] {
            assert_eq!(
                build_command(command, Some(args)).unwrap_err().code,
                "not_allowed",
                "{command}"
            );
        }
    }

    #[cfg(feature = "next-shellboy")]
    #[test]
    fn thread_model_changes_allow_only_selected_fields() {
        for args in [
            json!({"thread_id":"t","model":"m"}),
            json!({"thread_id":"t","cwd":"/tmp"}),
            json!({"thread_id":"t","max_tokens":"1000"}),
            json!({"thread_id":"t","auto_compact_target_percent":"25"}),
            json!({"thread_id":"t","summary_max_chars":"500"}),
            json!({"thread_id":"t","spill":"off"}),
            json!({"thread_id":"t","connection":"c","effort":""}),
            json!({"thread_id":"t","auto_compact_at":"0","agents":"/tmp/AGENTS.md"}),
        ] {
            assert_eq!(
                access(&build_command("thread.set", Some(args)).unwrap()),
                Access::Mutation
            );
        }
        for args in [
            json!({"model":"m"}),
            json!({"thread_id":"t","model":"m","cwd":"/tmp"}),
            json!({"thread_id":"t","cwd":"/tmp","spill":"on"}),
            json!({"thread_id":"t","cwd":"/tmp","title":"x"}),
            json!({"thread_id":"t","agents":"/tmp/AGENTS.md","title":"bad"}),
            json!({"thread_id":"t","model":"m","parent_thread_id":"p"}),
        ] {
            assert_eq!(
                build_command("thread.set", Some(args)).unwrap_err().code,
                "not_allowed"
            );
        }
        // Core v0.12.0 removed these per-Thread settings; the call is rejected, not forwarded.
        for args in [
            json!({"thread_id":"t","segment_chars":"4096"}),
            json!({"thread_id":"t","model":"m","reduce_rounds":"2"}),
        ] {
            assert_eq!(
                build_command("thread.set", Some(args)).unwrap_err().code,
                "invalid_call"
            );
        }
    }

    #[test]
    fn page_scoped_branch_mark_range_reaches_core_as_a_read() {
        let command = build_command(
            "thread.branches",
            Some(json!({"thread_id":"t","revision":7,"range":{"first_ordinal":100,"last_ordinal":17000}})),
        )
        .unwrap();
        assert_eq!(access(&command), Access::Read);
        let Command::ThreadBranches(args) = command else {
            panic!("expected thread.branches");
        };
        assert_eq!(args.thread_id.as_deref(), Some("t"));
        assert_eq!(args.revision, Some(7));
        let range = args.range.expect("viewport range");
        assert_eq!((range.first_ordinal, range.last_ordinal), (100, 17000));
        assert_eq!(args.cursor, None);
    }

    #[test]
    fn data_layer_mutations_are_allowed() {
        assert!(build_command("run.retry", Some(json!({"run_id":"r"}))).is_ok());
        assert!(
            build_command(
                "thread.archive",
                Some(json!({"thread_ids":["a"],"descendants":true}))
            )
            .is_ok()
        );
        assert!(build_command("thread.list", Some(json!({"archived":"only"}))).is_ok());
        assert!(build_command("thread.unarchive", Some(json!({"thread_ids":["a"]}))).is_ok());
        assert!(build_command("thread.fork", Some(json!({"thread_id":"t","node_id":"n"}))).is_ok());
        assert!(
            build_command(
                "thread.rewind",
                Some(json!({"thread_id":"t","node_id":"n","dry_run":true}))
            )
            .is_ok()
        );
        assert_eq!(
            access(
                &build_command(
                    "thread.branches",
                    Some(json!({"thread_id":"t","limit":200}))
                )
                .unwrap()
            ),
            Access::Read
        );
        assert_eq!(
            access(
                &build_command(
                    "thread.delete_preview",
                    Some(json!({"thread_id":"t","descendants":false}))
                )
                .unwrap()
            ),
            Access::Read
        );
        assert_eq!(access(&build_command("thread.delete", Some(json!({"thread_id":"t","descendants":false,"preview_marker":{"thread_count":1,"ids_hash":"0".repeat(64)}}))).unwrap()), Access::Mutation);
        for (command, args) in [
            (
                "thread.delete",
                json!({"thread_id":"t","descendants":true,"preview_marker":{"thread_count":1,"ids_hash":"0".repeat(64)}}),
            ),
            (
                "thread.delete",
                json!({"thread_id":"t","descendants":false}),
            ),
            (
                "thread.delete_preview",
                json!({"thread_id":"t","descendants":false,"preview_marker":{"thread_count":1,"ids_hash":"0".repeat(64)}}),
            ),
            (
                "thread.delete_preview",
                json!({"thread_id":"","descendants":false}),
            ),
        ] {
            let denied = match build_command(command, Some(args)) {
                Err(e) => e.code == "not_allowed" || e.code == "invalid_call",
                Ok(value) => access(&value) == Access::Denied,
            };
            assert!(denied, "{command}");
        }
    }

    #[test]
    fn thread_trim_admits_only_the_whole_thread_preview_and_marked_commit() {
        let marker = "a".repeat(64);
        for (args, expected) in [
            (json!({"thread_id":"thread","dry_run":true}), Access::Read),
            (
                json!({"thread_id":"thread","preview_marker":marker}),
                Access::Mutation,
            ),
            (json!({"dry_run":true}), Access::Denied),
            (
                json!({"thread_id":"thread","dry_run":true,"before_node_id":"node"}),
                Access::Denied,
            ),
            (json!({"thread_id":"thread"}), Access::Denied),
            (
                json!({"thread_id":"thread","preview_marker":"wrong"}),
                Access::Denied,
            ),
            (
                json!({"thread_id":"thread","dry_run":true,"preview_marker":marker}),
                Access::Denied,
            ),
        ] {
            let actual =
                build_command("thread.prune", Some(args)).map_or(Access::Denied, |c| access(&c));
            assert_eq!(actual, expected);
        }
    }

    #[test]
    fn exact_delete_set_authorizes_preview_and_guarded_commit_only() {
        let ids = json!(["a", "b"]);
        let preview = build_command(
            "thread.delete_set_preview",
            Some(json!({"thread_ids": ids})),
        )
        .unwrap();
        assert_eq!(access(&preview), Access::Read);
        let marker = json!({"thread_count": 2, "ids_hash": "a".repeat(64)});
        let commit = build_command(
            "thread.delete_set",
            Some(json!({"thread_ids": ids, "preview_marker": marker})),
        )
        .unwrap();
        assert_eq!(access(&commit), Access::Mutation);
        assert!(build_command("thread.delete_set", Some(json!({"thread_ids": ids}))).is_err());
        assert!(
            build_command(
                "thread.delete_set",
                Some(json!({"thread_ids": ["a"], "preview_marker": marker}))
            )
            .is_err()
        );
    }

    #[cfg(feature = "next-tags")]
    #[test]
    fn tag_calls_and_list_filters_are_allowed_with_the_feature() {
        let tag =
            build_command("thread.tag", Some(json!({"thread_ids":["a"],"add":["x"]}))).unwrap();
        assert_eq!(access(&tag), Access::Mutation);
        let tags = build_command("thread.tags", Some(json!({"limit":200}))).unwrap();
        assert_eq!(access(&tags), Access::Read);
        let list = build_command(
            "thread.list",
            Some(json!({"tags":["x"],"cwd":"/w","limit":100})),
        )
        .unwrap();
        assert_eq!(access(&list), Access::Read);
    }
}
