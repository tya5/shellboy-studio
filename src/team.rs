//! Team front: authorize on the gateway socket, then forward only to the assigned backend.
use axum::{
    Router,
    body::Body,
    extract::State,
    http::{HeaderMap, HeaderName, Method, Request, StatusCode, header},
    response::{IntoResponse, Response},
};
use hyper::{client::conn::http1, upgrade};
use hyper_util::rt::TokioIo;
use notify::{Event, RecursiveMode, Watcher};
use serde::Deserialize;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs, io,
    os::unix::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, SystemTime},
};
use tokio::{
    io::AsyncReadExt,
    net::UnixStream,
    sync::{Mutex, Notify, Semaphore},
};
use tokio_util::sync::CancellationToken;

const CONFIG_BYTES: u64 = 256 * 1024;
const MAX_ROUTES: usize = 1024;
const MAX_FORWARDS: u32 = 128;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const STATUS_PATH: &str = "/_team/backend-status";

type Routes = BTreeMap<String, Backend>;

#[derive(Deserialize, PartialEq, Eq, Clone)]
#[serde(deny_unknown_fields)]
struct Backend {
    socket: PathBuf,
    uid: u32,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    listen_socket: PathBuf,
    public_host: String,
    gateway_url: String,
    trusted_proxy: TrustedProxy,
    owner_routes: PathBuf,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TrustedProxy {
    uid: u32,
    identity_header: String,
}

struct Generation {
    revision: u64,
    routes: Option<Routes>,
    retired: CancellationToken,
    forwards: Arc<Semaphore>,
}

impl Generation {
    fn new(routes: Option<Routes>, revision: u64, cancel: &CancellationToken) -> Self {
        Self {
            routes,
            revision,
            retired: cancel.child_token(),
            forwards: Arc::new(Semaphore::new(MAX_FORWARDS as usize)),
        }
    }

    // Admission holds the generation lock. Once cancelled, wait until each HTTP driver and
    // upgraded tunnel has dropped its transports, not just received the retirement signal.
    async fn retire(&self) {
        self.retired.cancel();
        let _closed = self
            .forwards
            .acquire_many(MAX_FORWARDS)
            .await
            .expect("generation semaphore remains open");
    }
}

struct Front {
    config: Config,
    identity: HeaderName,
    generation: Mutex<Generation>,
    revision: Arc<AtomicU64>,
}

impl Front {
    async fn reload<Fut: Future<Output = Option<Routes>> + Send>(
        &self,
        cancel: &CancellationToken,
        mut read: impl FnMut() -> Fut + Send,
    ) {
        let mut current = self.generation.lock().await;
        while !cancel.is_cancelled() {
            let revision = self.revision.load(Ordering::Acquire);
            if current.revision == revision && !current.retired.is_cancelled() {
                return;
            }
            let routes = read().await;
            if !current.retired.is_cancelled() && current.routes != routes {
                current.retire().await;
                // The file may have changed again while transports were closing.
                continue;
            }
            if revision != self.revision.load(Ordering::Acquire) {
                continue;
            }
            if current.retired.is_cancelled() {
                *current = Generation::new(routes, revision, cancel);
            } else {
                current.revision = revision;
            }
            return;
        }
    }
}

fn principal(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 256
        && value == value.trim()
        && value.bytes().all(|b| b.is_ascii_graphic() || b == b' ')
}

async fn read<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    use std::os::unix::fs::OpenOptionsExt;
    let mut options = std::fs::OpenOptions::new();
    options
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    let file = options.open(path).map_err(|e| e.to_string())?;
    if !file.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("expected a regular config file".into());
    }
    let mut bytes = Vec::new();
    tokio::fs::File::from_std(file)
        .take(CONFIG_BYTES + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > CONFIG_BYTES {
        return Err("team config file is too large".into());
    }
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Assignment {
    identity: String,
    backend: Backend,
}

async fn load_routes(path: &Path) -> Result<Routes, String> {
    let assignments: Vec<Assignment> = read(path).await?;
    if assignments.len() > MAX_ROUTES {
        return Err("too many owner routes".into());
    }
    let mut routes = BTreeMap::new();
    let mut sockets = BTreeSet::new();
    for Assignment { identity, backend } in assignments {
        let socket = &backend.socket;
        if !principal(&identity)
            || !socket.is_absolute()
            || socket
                .components()
                .any(|p| matches!(p, std::path::Component::ParentDir))
            || !sockets.insert(socket.clone())
            || routes.insert(identity, backend).is_some()
        {
            return Err("invalid or duplicate owner route".into());
        }
    }
    Ok(routes)
}

#[derive(PartialEq, Eq)]
struct RouteFileStamp {
    device: u64,
    inode: u64,
    len: u64,
    mode: u32,
    modified: Option<SystemTime>,
    changed: (i64, i64),
}

fn route_file_stamp(path: &Path) -> Result<RouteFileStamp, io::ErrorKind> {
    let metadata = fs::symlink_metadata(path).map_err(|err| err.kind())?;
    Ok(RouteFileStamp {
        device: metadata.dev(),
        inode: metadata.ino(),
        len: metadata.len(),
        mode: metadata.mode(),
        modified: metadata.modified().ok(),
        changed: (metadata.ctime(), metadata.ctime_nsec()),
    })
}

fn routes_invalidated(
    event: &Event,
    route_file: &Path,
    previous: &mut Result<RouteFileStamp, io::ErrorKind>,
) -> bool {
    if !(event.need_rescan()
        || event.kind.is_create()
        || event.kind.is_modify()
        || event.kind.is_remove())
    {
        return false;
    }
    // kqueue may attribute a directory write to an unrelated sibling. Compare
    // the route file itself so binding the gateway socket cannot fence healthy routes.
    let current = route_file_stamp(route_file);
    let changed = *previous != current;
    *previous = current;
    changed || event.need_rescan() || event.paths.iter().any(|path| path == route_file)
}

pub async fn serve(path: &Path, cancel: CancellationToken) -> Result<(), String> {
    let config: Config = read(path).await?;
    if !config.owner_routes.is_absolute()
        || config
            .public_host
            .parse::<axum::http::uri::Authority>()
            .is_err()
    {
        return Err("team config requires an absolute route file and a public host".into());
    }
    let gateway = url::Url::parse(&config.gateway_url).map_err(|_| "invalid team gateway URL")?;
    if gateway.scheme() != "https" || !gateway.username().is_empty() || gateway.password().is_some()
    {
        return Err("expected an HTTPS gateway URL without credentials".into());
    }
    let identity = HeaderName::from_bytes(config.trusted_proxy.identity_header.as_bytes())
        .map_err(|_| "invalid identity header")?;
    if !identity.as_str().starts_with("x-") || identity.as_str().starts_with("x-forwarded-") {
        return Err("identity header must be a dedicated x- header, not x-forwarded-*".into());
    }
    let parent = config
        .owner_routes
        .parent()
        .ok_or("owner_routes requires a parent directory")?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let changed = Arc::new(Notify::new());
    let revision = Arc::new(AtomicU64::new(0));
    let watcher_failed = Arc::new(AtomicBool::new(false));
    let mut watcher = notify::recommended_watcher({
        let changed = changed.clone();
        let revision = revision.clone();
        let watcher_failed = watcher_failed.clone();
        let route_file = parent.join(
            config
                .owner_routes
                .file_name()
                .ok_or("expected a route file")?,
        );
        let mut stamp = route_file_stamp(&route_file);
        move |event: notify::Result<Event>| match event {
            Ok(event) if routes_invalidated(&event, &route_file, &mut stamp) => {
                revision.fetch_add(1, Ordering::AcqRel);
                changed.notify_one()
            }
            Ok(_) => (),
            Err(_) => {
                watcher_failed.store(true, Ordering::Release);
                revision.fetch_add(1, Ordering::AcqRel);
                changed.notify_one();
            }
        }
    })
    .map_err(|e| e.to_string())?;
    watcher
        .watch(&parent, RecursiveMode::NonRecursive)
        .map_err(|e| e.to_string())?;
    let initial_revision = revision.load(Ordering::Acquire);
    let routes = load_routes(&config.owner_routes).await?;
    let (listener, _socket) =
        crate::team_socket::bind(&config.listen_socket, 0o660).map_err(|e| e.to_string())?;
    let uid = config.trusted_proxy.uid;
    let front = Arc::new(Front {
        config,
        identity,
        generation: Mutex::new(Generation::new(Some(routes), initial_revision, &cancel)),
        revision,
    });
    let refresh = front.clone();
    let shutdown = cancel.clone();
    let refresh_task = tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = shutdown.cancelled() => break,
                _ = changed.notified() => {
                    refresh.reload(&shutdown, || async {
                        if watcher_failed.load(Ordering::Acquire) { None } else { load_routes(&refresh.config.owner_routes).await.ok() }
                    }).await;
                }
            }
        }
        refresh.generation.lock().await.retire().await;
    });
    let app = Router::new().fallback(handle).with_state(front);
    let result = axum::serve(Gateway { listener, uid }, app)
        .with_graceful_shutdown(cancel.clone().cancelled_owned())
        .await;
    cancel.cancel();
    let _ = refresh_task.await;
    drop(watcher);
    result.map_err(|e| e.to_string())
}

struct Gateway {
    listener: tokio::net::UnixListener,
    uid: u32,
}
impl axum::serve::Listener for Gateway {
    type Io = UnixStream;
    type Addr = tokio::net::unix::SocketAddr;
    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        loop {
            let (stream, addr) = axum::serve::Listener::accept(&mut self.listener).await;
            if stream.peer_cred().is_ok_and(|peer| peer.uid() == self.uid) {
                return (stream, addr);
            }
        }
    }
    fn local_addr(&self) -> std::io::Result<Self::Addr> {
        self.listener.local_addr()
    }
}

async fn handle(State(front): State<Arc<Front>>, request: Request<Body>) -> Response {
    let headers = request.headers();
    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok());
    let origin = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok());
    let needs_origin =
        request.uri().path() == "/ws" || !matches!(*request.method(), Method::GET | Method::HEAD);
    if host != Some(front.config.public_host.as_str())
        || needs_origin && origin.is_none()
        || origin.is_some_and(|value| !value.starts_with("https://"))
        || !crate::auth::origin_matches(origin, &front.config.public_host)
    {
        return rejection(StatusCode::FORBIDDEN, "host or origin not allowed");
    }
    let path = request.uri().path();
    if path == STATUS_PATH {
        return StatusCode::NOT_FOUND.into_response();
    }
    let entry = path == "/" && request.method() == Method::GET;
    if path.starts_with("/assets/") {
        // The assets are identical for every account and contain no owner data.
        let asset = path.trim_start_matches("/assets/");
        return crate::assets::asset(axum::extract::Path(asset.to_owned())).await;
    }
    let mut identities = headers.get_all(&front.identity).iter();
    let identity = identities
        .next()
        .and_then(|v| v.to_str().ok())
        .filter(|v| principal(v) && identities.next().is_none())
        .map(str::to_owned);
    let Some(identity) = identity else {
        return entry_state(entry, Entry::SignedOut, "", &front.config.gateway_url);
    };
    if path == "/auth-mode" && request.method() == Method::GET {
        return (
            [(header::CACHE_CONTROL, "no-store")],
            axum::Json(serde_json::json!({"authentication_required": true})),
        )
            .into_response();
    }
    let current = front.generation.lock().await;
    if current.revision != front.revision.load(Ordering::Acquire) || current.retired.is_cancelled()
    {
        return entry_state(entry, Entry::NotReady, &identity, &front.config.gateway_url);
    }
    let Some(routes) = current.routes.as_ref() else {
        return entry_state(
            entry,
            Entry::Unreachable,
            &identity,
            &front.config.gateway_url,
        );
    };
    let Some(socket) = routes.get(&identity).cloned() else {
        return entry_state(entry, Entry::NotReady, &identity, &front.config.gateway_url);
    };
    let Ok(permit) = current.forwards.clone().try_acquire_owned() else {
        return rejection(StatusCode::SERVICE_UNAVAILABLE, "team front is busy");
    };
    let permit = Arc::new(permit);
    let retired = current.retired.clone();
    drop(current);
    if entry {
        let status = Request::builder()
            .uri(STATUS_PATH)
            .header(header::HOST, &front.config.public_host)
            .body(Body::empty())
            .expect("valid status request");
        match forward(
            status,
            &socket,
            &front.identity,
            retired.clone(),
            permit.clone(),
        )
        .await
        {
            Ok(response) if response.status() == StatusCode::NO_CONTENT => (),
            Ok(response) if response.status() == StatusCode::SERVICE_UNAVAILABLE => {
                return entry_state(true, Entry::NotReady, &identity, &front.config.gateway_url);
            }
            _ => {
                return entry_state(
                    true,
                    Entry::Unreachable,
                    &identity,
                    &front.config.gateway_url,
                );
            }
        }
    }
    match forward(request, &socket, &front.identity, retired, permit).await {
        Ok(mut response) => {
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
            response
        }
        Err(()) => entry_state(
            entry,
            Entry::Unreachable,
            &identity,
            &front.config.gateway_url,
        ),
    }
}

#[derive(Clone, Copy)]
enum Entry {
    SignedOut,
    NotReady,
    Unreachable,
}
fn entry_state(entry: bool, state: Entry, identity: &str, gateway: &str) -> Response {
    let (status, key) = match state {
        Entry::SignedOut => (StatusCode::UNAUTHORIZED, "signed_out"),
        Entry::NotReady => (StatusCode::SERVICE_UNAVAILABLE, "not_ready"),
        Entry::Unreachable => (StatusCode::BAD_GATEWAY, "unreachable"),
    };
    if entry {
        crate::assets::team_entry(status, key, identity, gateway)
    } else {
        rejection(status, key)
    }
}

fn rejection(code: StatusCode, state: &'static str) -> Response {
    (code, [(header::CACHE_CONTROL, "no-store")], state).into_response()
}

async fn forward(
    mut request: Request<Body>,
    backend: &Backend,
    identity: &HeaderName,
    retired: CancellationToken,
    permit: Arc<tokio::sync::OwnedSemaphorePermit>,
) -> Result<Response, ()> {
    let ws = request.uri().path() == "/ws"
        && request
            .headers()
            .get(header::UPGRADE)
            .is_some_and(|h| h.as_bytes().eq_ignore_ascii_case(b"websocket"));
    let incoming = ws.then(|| upgrade::on(&mut request));
    strip(request.headers_mut(), ws);
    let headers = request.headers_mut();
    headers.remove(identity);
    for name in [header::AUTHORIZATION, header::COOKIE, header::FORWARDED] {
        headers.remove(name);
    }
    let names: Vec<_> = headers
        .keys()
        .filter(|name| name.as_str().starts_with("x-forwarded-"))
        .cloned()
        .collect();
    for name in names {
        headers.remove(name);
    }
    let connection = async {
        let stream = UnixStream::connect(&backend.socket).await.map_err(|_| ())?;
        if !stream
            .peer_cred()
            .is_ok_and(|peer| peer.uid() == backend.uid)
        {
            return Err(());
        }
        let (mut send, conn) = http1::handshake(TokioIo::new(stream))
            .await
            .map_err(|_| ())?;
        let driver_cancel = retired.clone();
        let driver_permit = permit.clone();
        tokio::spawn(async move {
            let _permit = driver_permit;
            tokio::select! { _ = driver_cancel.cancelled() => (), _ = conn.with_upgrades() => () }
        });
        send.send_request(request).await.map_err(|_| ())
    };
    let mut response = tokio::select! {
        biased;
        _ = retired.cancelled() => return Err(()),
        response = tokio::time::timeout(CONNECT_TIMEOUT, connection) => response.map_err(|_| ())??,
    };
    let upgraded = response.status() == StatusCode::SWITCHING_PROTOCOLS;
    if upgraded {
        let incoming = incoming.ok_or(())?;
        let outgoing = upgrade::on(&mut response);
        tokio::spawn(async move {
            let _permit = permit;
            let tunnel = async {
                if let (Ok(client), Ok(upstream)) = tokio::join!(incoming, outgoing) {
                    let _ = tokio::io::copy_bidirectional(
                        &mut TokioIo::new(client),
                        &mut TokioIo::new(upstream),
                    )
                    .await;
                }
            };
            tokio::select! { biased; _ = retired.cancelled() => (), _ = tunnel => () }
        });
    }
    strip(response.headers_mut(), upgraded);
    response.headers_mut().remove(header::SET_COOKIE);
    Ok(response.map(Body::new))
}

fn strip(headers: &mut HeaderMap, websocket: bool) {
    let mut named: Vec<HeaderName> = Vec::new();
    for value in headers.get_all(header::CONNECTION) {
        if let Ok(value) = value.to_str() {
            named.extend(
                value
                    .split(',')
                    .filter_map(|s| HeaderName::from_bytes(s.trim().as_bytes()).ok()),
            );
        }
    }
    for name in named {
        headers.remove(name);
    }
    for name in [
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "proxy-connection",
        "te",
        "trailer",
        "transfer-encoding",
        "upgrade",
    ] {
        headers.remove(name);
    }
    if websocket {
        headers.insert(header::CONNECTION, "upgrade".parse().unwrap());
        headers.insert(header::UPGRADE, "websocket".parse().unwrap());
    } else {
        headers.insert(header::CONNECTION, "close".parse().unwrap());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn replacement_superseded_during_retirement_is_never_published() {
        let cancel = CancellationToken::new();
        let old = Generation::new(Some(Routes::new()), 0, &cancel);
        let permit = old.forwards.clone().try_acquire_owned().unwrap();
        let retired = old.retired.clone();
        let front = Front {
            config: Config {
                listen_socket: PathBuf::new(),
                public_host: "studio.example.test".into(),
                gateway_url: "https://gateway.example.test/".into(),
                trusted_proxy: TrustedProxy {
                    uid: 0,
                    identity_header: "x-principal".into(),
                },
                owner_routes: PathBuf::new(),
            },
            identity: HeaderName::from_static("x-principal"),
            generation: Mutex::new(old),
            revision: Arc::new(AtomicU64::new(1)),
        };
        let assignment = || {
            let socket = if front.revision.load(Ordering::Acquire) == 1 {
                "/superseded"
            } else {
                "/current"
            };
            Some(BTreeMap::from([(
                "alice".into(),
                Backend {
                    socket: socket.into(),
                    uid: 0,
                },
            )]))
        };
        tokio::join!(
            front.reload(&cancel, || std::future::ready(assignment())),
            async {
                retired.cancelled().await;
                front.revision.store(2, Ordering::Release);
                drop(permit);
            }
        );
        let generation = front.generation.lock().await;
        assert_eq!(generation.revision, 2);
        assert_eq!(
            generation.routes.as_ref().unwrap()["alice"].socket,
            Path::new("/current")
        );
    }
}
