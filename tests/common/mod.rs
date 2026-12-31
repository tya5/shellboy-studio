//! Test helpers: a scripted mock owner (events.wait replies come from a channel the test
//! controls) and a bridge bound to an ephemeral loopback port.
#![allow(dead_code)]
pub mod hang;
use serde::Serialize;
use serde_json::{Value, json};
use shellboy::protocol::Validate;
use shellboy::protocol::{
    ApiError, Command, ErrorCode, EventCursor, EventsWaitArgs, Origin, Request, Response,
    write_frame,
};
use shellboy_studio::{
    auth::Auth,
    events::PollConfig,
    hub::Hub,
    owner::Owner,
    server::{AppState, ServerConfig, Shared, router, serve},
};
use std::{
    future::pending,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;

pub type Reply = Result<Response<Value>, ApiError>;
pub type EventReply = Result<(shellboy::ipc::Welcome, Response<Value>), ApiError>;

pub fn ok(instance: &str, result: Value) -> Reply {
    Ok(Response::success(
        format!("{instance}:{}", uuid::Uuid::new_v4()),
        result,
    ))
}

/// A successful owner reply for a `mock_replies` handler.
pub fn ok_reply(result: Value) -> Option<Reply> {
    Some(ok("inst1", result))
}

pub fn events(instance: &str, status: &str, seq: u64, changes: &[&str], more: bool) -> EventReply {
    events_with_config(instance, status, seq, changes, more, false)
}

pub fn events_with_config(
    instance: &str,
    status: &str,
    seq: u64,
    changes: &[&str],
    more: bool,
    config_changed: bool,
) -> EventReply {
    let changes: Vec<Value> = changes
        .iter()
        .enumerate()
        .map(|(i, t)| json!({"thread_id": t, "seq": i + 1}))
        .collect();
    event_reply(
        instance,
        json!({"status": status, "change_cursor": event_cursor(instance, seq), "changes": changes, "more": more, "config_changed": config_changed, "index_changed": false, "retention_changed": false}),
    )
}

pub fn event_cursor(instance: &str, seq: u64) -> String {
    EventCursor {
        v: 1,
        instance_id: instance.into(),
        seq,
    }
    .encode()
}

pub fn event_reply(instance: &str, result: Value) -> EventReply {
    Ok((
        shellboy::ipc::Welcome {
            protocol_version: shellboy::protocol::PROTOCOL_VERSION,
            instance_id: instance.into(),
            operation_epoch: format!("{instance}.0"),
            capabilities: Vec::new(),
            owner_version: None,
        },
        ok("response-is-not-owner-identity", result)?,
    ))
}

pub fn unreachable_owner() -> EventReply {
    Err(ApiError::new(
        shellboy::protocol::ErrorCode::AppNotRunning,
        "no owner",
    ))
}

type Handler = dyn Fn(&Request) -> Option<Reply> + Send + Sync;

type RetryWait = (String, Duration, tokio::sync::oneshot::Sender<()>);
type HeldCall = (Request, tokio::sync::oneshot::Sender<Reply>);

pub struct MockOwner {
    local_ipc: bool,
    events_rx: tokio::sync::Mutex<mpsc::UnboundedReceiver<EventReply>>,
    pub event_args: Mutex<Vec<EventsWaitArgs>>,
    pub other_calls: Mutex<Vec<Command>>,
    handler: Box<Handler>,
    pub operation_epoch: AtomicUsize,
    pub retry_wait: Mutex<Option<mpsc::UnboundedSender<RetryWait>>>,
    pub held_measurement: Mutex<Option<mpsc::UnboundedSender<HeldCall>>>,
}

pub fn mock(
    handler: impl Fn(&Command) -> Option<Value> + Send + Sync + 'static,
) -> (Arc<MockOwner>, mpsc::UnboundedSender<EventReply>) {
    mock_replies(move |command| handler(command).map(|result| ok("inst1", result)))
}

/// Like `mock`, but the handler may answer with an owner error as well as a result.
pub fn mock_replies(
    handler: impl Fn(&Command) -> Option<Reply> + Send + Sync + 'static,
) -> (Arc<MockOwner>, mpsc::UnboundedSender<EventReply>) {
    mock_transport(false, handler)
}

pub fn mock_transport(
    local_ipc: bool,
    handler: impl Fn(&Command) -> Option<Reply> + Send + Sync + 'static,
) -> (Arc<MockOwner>, mpsc::UnboundedSender<EventReply>) {
    mock_requests(local_ipc, move |request| handler(&request.command))
}

pub fn mock_requests(
    local_ipc: bool,
    handler: impl Fn(&Request) -> Option<Reply> + Send + Sync + 'static,
) -> (Arc<MockOwner>, mpsc::UnboundedSender<EventReply>) {
    let (tx, rx) = mpsc::unbounded_channel();
    (
        Arc::new(MockOwner {
            local_ipc,
            events_rx: tokio::sync::Mutex::new(rx),
            event_args: Mutex::new(Vec::new()),
            other_calls: Mutex::new(Vec::new()),
            handler: Box::new(handler),
            operation_epoch: AtomicUsize::new(0),
            retry_wait: Mutex::new(None),
            held_measurement: Mutex::new(None),
        }),
        tx,
    )
}

async fn native_frame(value: &impl Serialize) -> Result<(), ApiError> {
    write_frame(&mut tokio::io::sink(), value).await
}

async fn native_request(
    command: Command,
    operation_id: Option<String>,
    origin: Option<Origin>,
    epoch: usize,
) -> Result<Request, ApiError> {
    let mut request = Request::new(
        operation_id.unwrap_or_else(|| format!("mock-instance.{epoch}:{}", uuid::Uuid::new_v4())),
        command,
    );
    request.origin = origin;
    request.validate()?;
    native_frame(&request).await?;
    Ok(request)
}

impl Owner for MockOwner {
    fn is_local_ipc(&self) -> bool {
        self.local_ipc
    }

    async fn call_with_welcome(
        &self,
        command: Command,
        operation_id: Option<String>,
        origin: Option<Origin>,
    ) -> Result<(shellboy::ipc::Welcome, Response<Value>), ApiError> {
        if matches!(command, Command::Status(_)) {
            return Err(ApiError::new(
                shellboy::protocol::ErrorCode::InvalidState,
                "fixture has no profile paths",
            ));
        }
        let request = native_request(
            command,
            operation_id,
            origin,
            self.operation_epoch.load(Ordering::SeqCst),
        )
        .await?;
        let Command::EventsWait(args) = request.command else {
            panic!("fixture Welcome requested outside events.wait");
        };
        self.event_args.lock().unwrap().push(args);
        let (welcome, response) = match self.events_rx.lock().await.recv().await {
            Some(reply) => reply?,
            None => return pending().await,
        };
        native_frame(&welcome).await?;
        native_frame(&response).await?;
        Ok((welcome, response))
    }

    async fn call_announcing(
        &self,
        command: Command,
        origin: Option<Origin>,
        announce: &mut (dyn FnMut(&str) + Send),
    ) -> Reply {
        let operation_id = format!(
            "mock-instance.{}:{}",
            self.operation_epoch.load(Ordering::SeqCst),
            uuid::Uuid::new_v4()
        );
        announce(&operation_id);
        self.call(command, Some(operation_id), origin).await
    }

    async fn wait_admission_retry(&self, operation: &str, delay: Duration) {
        let witness = self.retry_wait.lock().unwrap().clone();
        if let Some(witness) = witness {
            let (release, wait) = tokio::sync::oneshot::channel();
            witness
                .send((operation.to_owned(), delay, release))
                .unwrap();
            let _ = wait.await;
        } else {
            tokio::time::sleep(delay).await;
        }
    }

    async fn call_selected(
        &self,
        instance: &str,
        command: Command,
        operation_id: Option<String>,
        announce: Option<&mut (dyn FnMut(&str) + Send)>,
    ) -> Reply {
        let selected = instance == "inst1"
            && matches!(
                command,
                Command::ThreadList(_)
                    | Command::ThreadArchive(_)
                    | Command::ThreadSize(_)
                    | Command::ArtifactGet(_)
                    | Command::ServiceEndpoint(_)
                    | Command::MessageSend(_)
                    | Command::HistoryList(_)
                    | Command::ThreadGet(_)
            );
        #[cfg(feature = "next-shellboy")]
        let selected = selected
            || (matches!(instance, "inst1" | "inst2")
                && matches!(&command, Command::DraftImage(args) if args.instance_id == instance));
        if !selected {
            return Err(ApiError::new(
                shellboy::protocol::ErrorCode::InvalidState,
                "fixture selected call refused",
            ));
        }
        if let Some(announce) = announce {
            if let Some(operation_id) = operation_id {
                announce(&operation_id);
                self.call(command, Some(operation_id), None).await
            } else {
                self.call_announcing(command, None, announce).await
            }
        } else {
            self.call(command, operation_id, None).await
        }
    }

    async fn call(&self, command: Command, op: Option<String>, origin: Option<Origin>) -> Reply {
        assert!(
            !matches!(command, Command::EventsWait(_)),
            "events.wait must use its Welcome"
        );
        let request = native_request(
            command,
            op,
            origin,
            self.operation_epoch.load(Ordering::SeqCst),
        )
        .await?;
        let command = &request.command;
        if let Command::HistoryWindow(args) = command
            && args.include_observation
            && u64::from(args.before) + u64::from(args.after) + 1 > 128
        {
            let response = Response::failure(
                request.operation_id,
                ApiError::new(
                    ErrorCode::InputLimit,
                    "Selected observation exceeds its 128-node window bound",
                ),
            );
            native_frame(&response).await?;
            return Ok(response);
        }
        self.other_calls.lock().unwrap().push(command.clone());
        if matches!(command, Command::ThreadSize(_)) {
            let witness = self.held_measurement.lock().unwrap().clone();
            if let Some(witness) = witness {
                let (release, reply) = tokio::sync::oneshot::channel();
                witness.send((request, release)).unwrap();
                return reply
                    .await
                    .expect("fixture must settle its held measurement request");
            }
        }
        let response = match (self.handler)(&request) {
            Some(reply) => reply?,
            None => return pending().await,
        };
        native_frame(&response).await?;
        Ok(response)
    }
}

pub fn fast_poll() -> PollConfig {
    PollConfig {
        long_poll_ms: 30_000,
        backoff_min: Duration::from_millis(5),
        backoff_max: Duration::from_millis(20),
    }
}

pub struct Bridge {
    pub addr: std::net::SocketAddr,
    pub state: AppState<MockOwner>,
    pub cancel: CancellationToken,
    pub token: String,
}

pub fn app_state<O: Owner>(
    owner: Arc<O>,
    debug: bool,
    listen: std::net::SocketAddr,
) -> AppState<O> {
    let fixture = std::env::temp_dir().join(format!("studio-mock-{}", uuid::Uuid::new_v4()));
    Shared::new(
        owner,
        Hub::new(),
        Auth::new("ab".repeat(32)),
        ServerConfig {
            listen,
            extra_hosts: vec![],
            data_dir: fixture.join("data"),
            config_dir: fixture.join("config"),
            debug,
        },
    )
}

/// Start the full bridge (HTTP + events loop) on an ephemeral port.
pub async fn start<O: Owner>(
    owner: Arc<O>,
    debug: bool,
) -> (std::net::SocketAddr, AppState<O>, CancellationToken) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let state = app_state(owner, debug, addr);
    let cancel = CancellationToken::new();
    let serving = serve(listener, state.clone(), fast_poll(), cancel.clone());
    tokio::spawn(serving);
    (addr, state, cancel)
}

pub fn router_only<O: Owner>(owner: Arc<O>, debug: bool) -> axum::Router {
    router(app_state(owner, debug, "127.0.0.1:8751".parse().unwrap()))
}

/// Session cookie value for a state, obtained the way a browser would (POST /auth).
pub async fn login<O: Owner>(addr: std::net::SocketAddr, state: &AppState<O>) -> String {
    login_with_token(addr, state.auth.token()).await
}

pub async fn login_with_token(addr: std::net::SocketAddr, token: &str) -> String {
    // Raw HTTP/1.1 keeps the test free of an HTTP client dependency.
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let body = json!({"token": token}).to_string();
    let request = format!(
        "POST /auth HTTP/1.1\r\nHost: {addr}\r\nOrigin: http://{addr}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).await.unwrap();
    assert!(response.starts_with("HTTP/1.1 204"), "{response}");
    let line = response
        .lines()
        .find(|l| l.to_ascii_lowercase().starts_with("set-cookie:"))
        .expect("set-cookie");
    line.split_once(':')
        .unwrap()
        .1
        .trim()
        .split(';')
        .next()
        .unwrap()
        .to_owned()
}

/// The body of a plain GET with no credentials, as a sandboxed page would send it.
pub async fn http_get(addr: std::net::SocketAddr, path: &str) -> String {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let request = format!("GET {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n");
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).await.unwrap();
    response
}
