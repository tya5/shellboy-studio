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
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::SystemTime,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::UnixStream,
    sync::{Notify, OwnedSemaphorePermit, Semaphore},
    time::{Instant, sleep_until},
};
use tokio_util::sync::CancellationToken;

use crate::team_oidc::{LOGIN_TTL, Oidc, Principal, VerifiedSession, random_id};

const CONFIG_BYTES: u64 = 256 * 1024;
use crate::{
    events::LOCAL_SERVICE_DEADLINE,
    hub::{MAX_SESSIONS, TeamReadiness},
};

pub(crate) const OWNER_MARK_HEADER: &str = "x-studio-team-owner-mark";

pub(crate) const STATUS_PATH: &str = "/_team/backend-status";

type Routes = BTreeMap<RouteIdentity, Backend>;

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
    gateway_url: Option<String>,
    trusted_proxy: Option<TrustedProxy>,
    oidc: Option<OidcConfig>,
    owner_routes: Option<PathBuf>,
    owner_resolver: Option<Resolver>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TrustedProxy {
    uid: u32,
    identity_header: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OidcConfig {
    peer_uid: u32,
    issuer: String,
    client_id: String,
    client_secret_env: Option<String>,
    callback: String,
}

#[derive(Clone, Deserialize, Eq, Ord, PartialEq, PartialOrd)]
#[serde(untagged)]
enum RouteIdentity {
    Gateway(String),
    Oidc { issuer: String, subject: String },
}

const RESOLVER_BYTES: u64 = 4096;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Resolver {
    socket: PathBuf,
    uid: u32,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
enum Resolution {
    #[serde(rename = "backend")]
    Backend(Backend),
    #[serde(rename = "denied")]
    Denied(bool),
}

impl Resolver {
    async fn resolve(&self, identity: &str) -> Result<Backend, Entry> {
        let unavailable = |_| Entry::ResolverUnavailable;
        let request = serde_json::to_vec(&serde_json::json!({ "identity": identity }))
            .expect("a principal serializes as JSON");
        if request.len() as u64 > RESOLVER_BYTES {
            return Err(Entry::ResolverUnavailable);
        }
        let mut stream = UnixStream::connect(&self.socket)
            .await
            .map_err(unavailable)?;
        if !stream.peer_cred().is_ok_and(|peer| peer.uid() == self.uid) {
            return Err(Entry::ResolverUnavailable);
        }
        stream.write_all(&request).await.map_err(unavailable)?;
        stream.shutdown().await.map_err(unavailable)?;
        let mut reply = Vec::new();
        stream
            .take(RESOLVER_BYTES + 1)
            .read_to_end(&mut reply)
            .await
            .map_err(unavailable)?;
        if reply.len() as u64 > RESOLVER_BYTES {
            return Err(Entry::ResolverUnavailable);
        }
        match serde_json::from_slice::<Resolution>(&reply) {
            Ok(Resolution::Backend(backend)) if absolute_socket(&backend.socket) => Ok(backend),
            Ok(Resolution::Denied(true)) => Err(Entry::Denied),
            _ => Err(Entry::ResolverUnavailable),
        }
    }
}

fn absolute_socket(path: &Path) -> bool {
    path.is_absolute()
        && !path
            .components()
            .any(|p| matches!(p, std::path::Component::ParentDir))
}

fn forward_permit(forwards: &Arc<Semaphore>) -> Result<OwnedSemaphorePermit, Entry> {
    forwards
        .clone()
        .try_acquire_owned()
        .map_err(|_| Entry::Busy)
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
            forwards: Arc::new(Semaphore::new(MAX_SESSIONS)),
        }
    }

    async fn drain(forwards: Arc<Semaphore>) {
        let _closed = forwards
            .acquire_many(MAX_SESSIONS as u32)
            .await
            .expect("generation semaphore remains open");
    }
}

#[derive(Default)]
struct Admission {
    revision: u64,
    watcher_failed: bool,
    current: Option<Generation>,
    #[cfg(test)]
    publication: Option<tokio::sync::watch::Sender<()>>,
}

struct SetupLease {
    backend: Backend,
    retired: CancellationToken,
    permit: OwnedSemaphorePermit,
    deadline: Option<Instant>,
    session: Option<SessionLease>,
}

impl Admission {
    fn invalidate(&mut self, failed: bool) {
        self.watcher_failed |= failed;
        self.revision += 1;
    }

    fn publish(
        &mut self,
        routes: Option<Routes>,
        revision: u64,
        cancel: &CancellationToken,
    ) -> bool {
        if revision != self.revision {
            return false;
        }
        let routes = if self.watcher_failed { None } else { routes };
        self.current = Some(Generation::new(routes, revision, cancel));
        #[cfg(test)]
        if let Some(publication) = &self.publication {
            publication.send_replace(());
        }
        true
    }

    fn admit(&self, identity: &RouteIdentity) -> Result<SetupLease, Entry> {
        let current = self
            .current
            .as_ref()
            .filter(|g| g.revision == self.revision && !g.retired.is_cancelled())
            .ok_or(Entry::NotReady)?;
        let routes = current.routes.as_ref().ok_or(Entry::Unreachable)?;
        let backend = routes.get(identity).ok_or(Entry::NotReady)?;
        let permit = forward_permit(&current.forwards)?;
        Ok(SetupLease {
            backend: backend.clone(),
            retired: current.retired.clone(),
            permit,
            deadline: None,
            session: None,
        })
    }
}

enum Routing {
    File(Arc<Mutex<Admission>>),
    Resolver {
        resolver: Resolver,
        shutdown: CancellationToken,
        forwards: Arc<Semaphore>,
    },
}

impl Routing {
    async fn admit(&self, identity: &RouteIdentity) -> Result<SetupLease, Entry> {
        match self {
            Self::File(admission) => admission.lock().unwrap().admit(identity),
            Self::Resolver {
                resolver,
                shutdown,
                forwards,
            } => {
                let deadline = Instant::now() + LOCAL_SERVICE_DEADLINE;
                let permit = forward_permit(forwards)?;
                let resolved = tokio::select! {
                    biased;
                    _ = shutdown.cancelled() => Err(Entry::ResolverUnavailable),
                    _ = sleep_until(deadline) => Err(Entry::ResolverUnavailable),
                    result = resolver.resolve(match identity { RouteIdentity::Gateway(principal) => principal, RouteIdentity::Oidc { subject, .. } => subject }) => result,
                };
                let backend = match resolved {
                    Ok(backend) => backend,
                    Err(error) => {
                        drop(permit);
                        return Err(error);
                    }
                };
                Ok(SetupLease {
                    backend,
                    retired: shutdown.clone(),
                    permit,
                    deadline: Some(deadline),
                    session: None,
                })
            }
        }
    }
}

struct Front {
    config: Config,
    auth: Auth,
    routing: Routing,
    cancel: CancellationToken,
}

enum Auth {
    Gateway { identity: HeaderName, url: String },
    Oidc(Box<OidcFront>),
}

const SESSION_LIMIT: usize = 1024;

struct OidcFront {
    client: Oidc,
    sessions: Mutex<BTreeMap<String, FrontSession>>,
}

struct FrontSession {
    verified: VerifiedSession,
    forwards: Arc<SessionForwards>,
}

impl OidcFront {
    fn publish(&self, front: &Arc<Front>, verified: VerifiedSession) -> Option<String> {
        let mut sessions = self.sessions.lock().unwrap();
        if sessions.len() >= SESSION_LIMIT
            || verified.expires_at <= Instant::now()
            || front.cancel.is_cancelled()
        {
            return None;
        }
        let id = random_id().ok()?;
        let std::collections::btree_map::Entry::Vacant(slot) = sessions.entry(id.clone()) else {
            return None;
        };
        let forwards = Arc::new(SessionForwards {
            retired: front.cancel.child_token(),
            in_flight: AtomicUsize::new(0),
            drained: Notify::new(),
        });
        let cancelled = forwards.retired.clone();
        let expires_at = verified.expires_at;
        let expiring = id.clone();
        let front = Arc::downgrade(front);
        slot.insert(FrontSession { verified, forwards });
        tokio::spawn(async move {
            tokio::select! {
                _ = cancelled.cancelled() => (),
                _ = sleep_until(expires_at) => {
                    if let Some(front) = front.upgrade() && let Auth::Oidc(oidc) = &front.auth {
                        oidc.revoke(&expiring).await;
                    }
                }
            }
        });
        Some(id)
    }

    async fn revoke(&self, id: &str) {
        let session = {
            let mut sessions = self.sessions.lock().unwrap();
            let session = sessions.remove(id);
            if let Some(session) = &session {
                session.forwards.retired.cancel();
            }
            session
        };
        if let Some(session) = session {
            session.forwards.drain().await;
        }
    }
}

struct SessionForwards {
    retired: CancellationToken,
    in_flight: AtomicUsize,
    drained: Notify,
}

impl SessionForwards {
    async fn drain(&self) {
        // Removal from the registry prevents new registrations. Only this
        // retirement waits for the final registered forward to drop.
        while self.in_flight.load(Ordering::Acquire) != 0 {
            self.drained.notified().await;
        }
    }
}

struct SessionLease(Arc<SessionForwards>);

impl Drop for SessionLease {
    fn drop(&mut self) {
        if self.0.in_flight.fetch_sub(1, Ordering::AcqRel) == 1 {
            self.0.drained.notify_one();
        }
    }
}

async fn session_retired(session: Option<&SessionLease>) {
    match session {
        Some(session) => session.0.retired.cancelled().await,
        None => std::future::pending().await,
    }
}

async fn reload<Fut: Future<Output = Option<Routes>> + Send>(
    admission: &Mutex<Admission>,
    cancel: &CancellationToken,
    mut read: impl FnMut() -> Fut + Send,
) {
    while !cancel.is_cancelled() {
        let (revision, failed) = {
            let gate = admission.lock().unwrap();
            if gate
                .current
                .as_ref()
                .is_some_and(|g| g.revision == gate.revision)
            {
                return;
            }
            (gate.revision, gate.watcher_failed)
        };
        let routes = if failed { None } else { read().await };
        let draining = {
            let mut gate = admission.lock().unwrap();
            if gate.current.is_none() {
                if gate.publish(routes, revision, cancel) {
                    return;
                }
                continue;
            }
            if gate.revision != revision {
                continue;
            }
            let current = gate.current.as_mut().unwrap();
            if current.routes == routes {
                current.revision = revision;
                return;
            }
            current.retired.cancel();
            let forwards = current.forwards.clone();
            gate.current = None;
            forwards
        };
        // Keep admission closed until the old drivers have dropped their transports.
        Generation::drain(draining).await;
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
    identity: RouteIdentity,
    backend: Backend,
}

async fn load_routes(path: &Path, issuer: Option<&str>) -> Result<Routes, String> {
    let assignments: Vec<Assignment> = read(path).await?;
    let mut routes = BTreeMap::new();
    let mut sockets = BTreeSet::new();
    for Assignment { identity, backend } in assignments {
        let socket = &backend.socket;
        let valid_identity = match (&identity, issuer) {
            (RouteIdentity::Gateway(value), None) => principal(value),
            (RouteIdentity::Oidc { issuer, subject }, Some(expected)) => {
                issuer == expected && crate::team_oidc::valid_subject(subject)
            }
            _ => false,
        };
        if !valid_identity
            || !absolute_socket(socket)
            || !sockets.insert(socket.clone())
            || routes.insert(identity, backend).is_some()
        {
            return Err("invalid or duplicate Core route".into());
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

async fn file_routes(
    path: PathBuf,
    issuer: Option<String>,
    cancel: CancellationToken,
    #[cfg(test)] publication: Option<tokio::sync::watch::Sender<()>>,
) -> Result<
    (
        Routing,
        notify::RecommendedWatcher,
        tokio::task::JoinHandle<()>,
    ),
    String,
> {
    let parent = path
        .parent()
        .ok_or("owner_routes requires a parent directory")?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let changed = Arc::new(Notify::new());
    let admission = Arc::new(Mutex::new(Admission {
        #[cfg(test)]
        publication,
        ..Admission::default()
    }));
    let mut watcher = notify::recommended_watcher({
        let changed = changed.clone();
        let admission = admission.clone();
        let route_file = parent.join(path.file_name().ok_or("expected a route file")?);
        let mut stamp = route_file_stamp(&route_file);
        move |event: notify::Result<Event>| {
            if event
                .as_ref()
                .is_ok_and(|event| !routes_invalidated(event, &route_file, &mut stamp))
            {
                return;
            }
            admission.lock().unwrap().invalidate(event.is_err());
            changed.notify_one();
        }
    })
    .map_err(|e| e.to_string())?;
    watcher
        .watch(&parent, RecursiveMode::NonRecursive)
        .map_err(|e| e.to_string())?;
    let initial_revision = admission.lock().unwrap().revision;
    let routes = load_routes(&path, issuer.as_deref()).await?;
    admission
        .lock()
        .unwrap()
        .publish(Some(routes), initial_revision, &cancel);
    let refresh = admission.clone();
    let task = tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = cancel.cancelled() => break,
                _ = changed.notified() => {
                    reload(&refresh, &cancel, || async { load_routes(&path, issuer.as_deref()).await.ok() }).await;
                }
            }
        }
        let current = refresh.lock().unwrap().current.take();
        if let Some(current) = current {
            Generation::drain(current.forwards).await;
        }
    });
    Ok((Routing::File(admission), watcher, task))
}

pub async fn serve(path: &Path, cancel: CancellationToken) -> Result<(), String> {
    serve_inner(
        path,
        cancel,
        #[cfg(test)]
        None,
    )
    .await
}

async fn serve_inner(
    path: &Path,
    cancel: CancellationToken,
    #[cfg(test)] publication: Option<tokio::sync::watch::Sender<()>>,
) -> Result<(), String> {
    let mut config: Config = read(path).await?;
    if config
        .public_host
        .parse::<axum::http::uri::Authority>()
        .is_err()
    {
        return Err("team config requires a public host".into());
    }
    let (auth, uid) = match (&config.trusted_proxy, &config.gateway_url, &config.oidc) {
        (Some(proxy), Some(gateway), None) => {
            let url =
                url::Url::parse(gateway).map_err(|_| "invalid team identity-aware proxy URL")?;
            if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
                return Err(
                    "expected an HTTPS identity-aware proxy URL without credentials".into(),
                );
            }
            let identity = HeaderName::from_bytes(proxy.identity_header.as_bytes())
                .map_err(|_| "invalid identity header")?;
            if !identity.as_str().starts_with("x-") || identity.as_str().starts_with("x-forwarded-")
            {
                return Err(
                    "identity header must be a dedicated x- header, not x-forwarded-*".into(),
                );
            }
            (
                Auth::Gateway {
                    identity,
                    url: gateway.clone(),
                },
                proxy.uid,
            )
        }
        (None, None, Some(oidc)) => {
            if oidc.callback != format!("https://{}{}", config.public_host, CALLBACK_PATH) {
                return Err(
                    "OIDC callback must be the canonical HTTPS callback for public_host".into(),
                );
            }
            let secret = oidc
                .client_secret_env
                .as_ref()
                .map(|name| {
                    if name.is_empty()
                        || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                    {
                        return Err("invalid OIDC client secret environment reference");
                    }
                    std::env::var(name).map_err(|_| "OIDC client secret is unavailable")
                })
                .transpose()?;
            let client = Oidc::discover(
                oidc.issuer.clone(),
                oidc.client_id.clone(),
                secret,
                oidc.callback.clone(),
            )
            .await
            .map_err(|error| format!("OIDC setup failed: {error:?}"))?;
            (
                Auth::Oidc(Box::new(OidcFront {
                    client,
                    sessions: Mutex::new(BTreeMap::new()),
                })),
                oidc.peer_uid,
            )
        }
        _ => return Err("select exactly one team identity source".into()),
    };
    let (routing, file) = match (config.owner_routes.take(), config.owner_resolver.take()) {
        (Some(path), None) if path.is_absolute() => {
            let (routing, watcher, task) = file_routes(
                path,
                config.oidc.as_ref().map(|oidc| oidc.issuer.clone()),
                cancel.clone(),
                #[cfg(test)]
                publication,
            )
            .await?;
            (routing, Some((watcher, task)))
        }
        (None, Some(resolver)) if absolute_socket(&resolver.socket) => (
            Routing::Resolver {
                resolver,
                shutdown: cancel.clone(),
                forwards: Arc::new(Semaphore::new(MAX_SESSIONS)),
            },
            None,
        ),
        _ => return Err(
            "team config requires exactly one absolute owner_routes file or owner_resolver socket"
                .into(),
        ),
    };
    let bind = crate::team_socket::bind(&config.listen_socket, 0o660);
    let result = match bind {
        Ok((listener, _socket)) => {
            let front = Arc::new(Front {
                config,
                auth,
                routing,
                cancel: cancel.clone(),
            });
            let app = Router::new().fallback(handle).with_state(front);
            let server = axum::serve(Gateway { listener, uid }, app)
                .with_graceful_shutdown(cancel.clone().cancelled_owned());
            crate::server::until_stopped(async { server.await }, &cancel).await
        }
        Err(error) => Err(error),
    };
    cancel.cancel();
    if let Some((_watcher, task)) = file {
        let _ = task.await;
    }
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
    let standalone_entry = path
        .strip_prefix("/standalone/")
        .and_then(|name| name.strip_suffix('/'))
        .is_some_and(|name| !name.is_empty() && !name.contains('/'));
    let entry = (path == "/" || standalone_entry) && request.method() == Method::GET;
    if path.starts_with("/assets/") {
        // The assets are identical for every account and contain no owner data.
        let asset = path.trim_start_matches("/assets/");
        return crate::assets::asset(axum::extract::Path(asset.to_owned())).await;
    }
    let mode_read = path == "/auth-mode" && request.method() == Method::GET;
    let (identity, display, identity_header, session_lease) = match &front.auth {
        Auth::Gateway { identity, .. } => {
            let mut values = headers.get_all(identity).iter();
            let Some(value) = values
                .next()
                .and_then(|v| v.to_str().ok())
                .filter(|v| principal(v) && values.next().is_none())
            else {
                return entry_state(&front.auth, entry, Entry::SignedOut, "");
            };
            if mode_read {
                return auth_mode(false);
            }
            (
                RouteIdentity::Gateway(value.to_owned()),
                value.to_owned(),
                Some(identity),
                None,
            )
        }
        Auth::Oidc(oidc) => {
            if path.starts_with("/_team/") {
                return oidc_endpoint(&front, oidc, request).await;
            }
            let Some(id) = cookie(headers, SESSION_COOKIE) else {
                return entry_state(&front.auth, entry, Entry::SignedOut, "");
            };
            let sessions = oidc.sessions.lock().unwrap();
            let Some(session) = sessions
                .get(id)
                .filter(|session| session.verified.expires_at > Instant::now())
            else {
                return entry_state(&front.auth, entry, Entry::SignedOut, "");
            };
            if mode_read {
                return auth_mode(true);
            }
            session.forwards.in_flight.fetch_add(1, Ordering::Relaxed);
            let Principal { issuer, subject } = session.verified.principal.clone();
            (
                RouteIdentity::Oidc {
                    issuer,
                    subject: subject.clone(),
                },
                subject,
                None,
                Some(SessionLease(session.forwards.clone())),
            )
        }
    };
    let mut lease = tokio::select! {
        biased;
        _ = session_retired(session_lease.as_ref()) => return entry_state(&front.auth, entry, Entry::SignedOut, ""),
        admitted = front.routing.admit(&identity) => match admitted {
            Ok(lease) => lease,
            Err(state) => return entry_state(&front.auth, entry, state, &display),
        },
    };
    lease.session = session_lease;
    if entry {
        let status = Request::builder()
            .uri(STATUS_PATH)
            .header(header::HOST, &front.config.public_host)
            .body(Body::empty())
            .expect("valid status request");
        let status = prepare_forward(status, identity_header, &lease, &front.config.public_host)
            .await
            .ok()
            .map(|prepared| prepared.response.status());
        if status != Some(backend_status(TeamReadiness::Connected)) {
            let state = if status == Some(backend_status(TeamReadiness::NotReady)) {
                Entry::NotReady
            } else {
                Entry::Unreachable
            };
            drop(lease);
            return entry_state(&front.auth, true, state, &display);
        }
    }
    match prepare_forward(request, identity_header, &lease, &front.config.public_host).await {
        Ok(prepared) => {
            let mut response = prepared.start_streaming(lease);
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
            response
        }
        Err(()) => {
            drop(lease);
            entry_state(&front.auth, entry, Entry::Unreachable, &display)
        }
    }
}

fn auth_mode(team_oidc: bool) -> Response {
    (
        [(header::CACHE_CONTROL, "no-store")],
        axum::Json(serde_json::json!({"authentication_required": true, "team": true, "team_oidc": team_oidc})),
    )
        .into_response()
}

const LOGIN_PATH: &str = "/_team/sign-in";
const CALLBACK_PATH: &str = "/_team/callback";
const LOGOUT_PATH: &str = "/_team/sign-out";
const LOGIN_COOKIE: &str = "__Host-studio-login";
const SESSION_COOKIE: &str = "__Host-studio-session";

fn cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    let mut selected = None;
    for header in headers.get_all(header::COOKIE) {
        for pair in header.to_str().ok()?.split(';') {
            if let Some((key, value)) = pair.trim().split_once('=')
                && key == name
            {
                if selected.is_some()
                    || value.len() != 43
                    || !value
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
                {
                    return None;
                }
                selected = Some(value);
            }
        }
    }
    selected
}

fn set_cookie(response: &mut Response, name: &str, value: &str, age: Option<u64>) {
    let mut header = format!("{name}={value}; Path=/; Secure; HttpOnly; SameSite=Lax");
    if let Some(age) = age {
        use std::fmt::Write;
        write!(header, "; Max-Age={age}").expect("writes to String");
    }
    response.headers_mut().append(
        header::SET_COOKIE,
        header
            .parse()
            .expect("fixed cookie attributes and URL-safe value"),
    );
}

fn redirect(target: &str) -> Response {
    (
        StatusCode::SEE_OTHER,
        [
            (header::LOCATION, target),
            (header::CACHE_CONTROL, "no-store"),
            (header::REFERRER_POLICY, "no-referrer"),
        ],
        "",
    )
        .into_response()
}

// Budget raw query bytes before percent-decoding; decoded fields have separate bounds.
const CALLBACK_QUERY_BYTES: usize = 8192;

struct Callback {
    state: String,
    code: String,
}

async fn oidc_endpoint(front: &Arc<Front>, oidc: &OidcFront, request: Request<Body>) -> Response {
    match (request.uri().path(), request.method()) {
        (LOGIN_PATH, &Method::GET) => match oidc.client.begin().await {
            Ok(login) => {
                let mut response = redirect(login.authorization_url.as_str());
                set_cookie(
                    &mut response,
                    LOGIN_COOKIE,
                    &login.browser_binding,
                    Some(LOGIN_TTL.as_secs()),
                );
                response
            }
            Err(_) => rejection(StatusCode::SERVICE_UNAVAILABLE, "sign-in unavailable"),
        },
        (CALLBACK_PATH, &Method::GET) => {
            let parsed = request
                .uri()
                .query()
                .filter(|s| s.len() <= CALLBACK_QUERY_BYTES)
                .and_then(|query| {
                    let pairs = url::form_urlencoded::parse(query.as_bytes());
                    let mut issuer_seen = false;
                    let mut state = None;
                    let mut code = None;
                    for (key, value) in pairs {
                        match key.as_ref() {
                            "state" if state.is_none() => state = Some(value.into_owned()),
                            "code" if code.is_none() => code = Some(value.into_owned()),
                            // An issuer parameter, when supplied, must be the configured issuer.
                            "iss"
                                if !issuer_seen
                                    && front
                                        .config
                                        .oidc
                                        .as_ref()
                                        .is_some_and(|c| c.issuer == value) =>
                            {
                                issuer_seen = true;
                            }
                            "session_state" => (),
                            _ => return None,
                        }
                    }
                    Some(Callback {
                        state: state?,
                        code: code?,
                    })
                });
            let result = match (parsed, cookie(request.headers(), LOGIN_COOKIE)) {
                (Some(Callback { state, code }), Some(binding)) => {
                    oidc.client.complete(binding, &state, code).await.ok()
                }
                _ => None,
            };
            let mut response = rejection(StatusCode::UNAUTHORIZED, "sign-in failed");
            if let Some(verified) = result {
                if let Some(old) = cookie(request.headers(), SESSION_COOKIE) {
                    oidc.revoke(old).await;
                }
                if let Some(id) = oidc.publish(front, verified) {
                    response = redirect("/");
                    set_cookie(&mut response, SESSION_COOKIE, &id, None);
                }
            }
            set_cookie(&mut response, LOGIN_COOKIE, "", Some(0));
            response
        }
        (LOGOUT_PATH, &Method::POST) => {
            if let Some(id) = cookie(request.headers(), SESSION_COOKIE) {
                oidc.revoke(id).await;
            }
            let mut response = (
                StatusCode::NO_CONTENT,
                [(header::CACHE_CONTROL, "no-store")],
            )
                .into_response();
            set_cookie(&mut response, SESSION_COOKIE, "", Some(0));
            set_cookie(&mut response, LOGIN_COOKIE, "", Some(0));
            response
        }
        _ => rejection(StatusCode::NOT_FOUND, "not found"),
    }
}

pub(crate) fn backend_status(readiness: TeamReadiness) -> StatusCode {
    match readiness {
        TeamReadiness::Connected => StatusCode::NO_CONTENT,
        TeamReadiness::NotReady => StatusCode::SERVICE_UNAVAILABLE,
        TeamReadiness::Unreachable => StatusCode::BAD_GATEWAY,
    }
}

#[derive(Clone, Copy)]
enum Entry {
    SignedOut,
    NotReady,
    Unreachable,
    Busy,
    Denied,
    ResolverUnavailable,
}
fn entry_state(auth: &Auth, entry: bool, state: Entry, identity: &str) -> Response {
    let (status, key) = match state {
        Entry::SignedOut => (StatusCode::UNAUTHORIZED, "signed_out"),
        Entry::NotReady => (StatusCode::SERVICE_UNAVAILABLE, "not_ready"),
        Entry::Unreachable => (StatusCode::BAD_GATEWAY, "unreachable"),
        Entry::Denied => return rejection(StatusCode::FORBIDDEN, "team access denied"),
        Entry::ResolverUnavailable => {
            return rejection(
                StatusCode::SERVICE_UNAVAILABLE,
                "team Core resolver unavailable",
            );
        }
        Entry::Busy => return rejection(StatusCode::SERVICE_UNAVAILABLE, "team front is busy"),
    };
    if entry {
        let (mode, destination) = match auth {
            Auth::Gateway { url, .. } => ("gateway", url.as_str()),
            Auth::Oidc(_) => ("oidc", LOGIN_PATH),
        };
        crate::assets::team_entry(status, key, identity, destination, mode)
    } else {
        rejection(status, key)
    }
}

fn rejection(code: StatusCode, state: &'static str) -> Response {
    (code, [(header::CACHE_CONTROL, "no-store")], state).into_response()
}

struct PreparedForward<D> {
    response: Response<hyper::body::Incoming>,
    driver: Option<D>,
    upgrade: Option<(upgrade::OnUpgrade, upgrade::OnUpgrade)>,
}

impl<D: Future<Output = Result<(), hyper::Error>> + Send + 'static> PreparedForward<D> {
    fn start_streaming(self, lease: SetupLease) -> Response {
        let SetupLease {
            retired,
            permit,
            session,
            ..
        } = lease;
        let Self {
            mut response,
            driver,
            upgrade,
        } = self;
        let upgraded = upgrade.is_some();
        tokio::spawn(async move {
            let _permit = permit;
            let drive = async {
                if let Some(driver) = driver {
                    let _ = driver.await;
                }
            };
            let tunnel = async {
                if let Some((incoming, outgoing)) = upgrade
                    && let (Ok(client), Ok(upstream)) = tokio::join!(incoming, outgoing)
                {
                    let _ = tokio::io::copy_bidirectional(
                        &mut TokioIo::new(client),
                        &mut TokioIo::new(upstream),
                    )
                    .await;
                }
            };
            tokio::select! {
                biased;
                _ = retired.cancelled() => (),
                _ = session_retired(session.as_ref()) => (),
                _ = async { tokio::join!(drive, tunnel); } => (),
            }
        });
        strip(response.headers_mut(), upgraded);
        response.headers_mut().remove(header::SET_COOKIE);
        response.map(Body::new)
    }
}

fn owner_mark(host: &str, backend: &Backend) -> String {
    use sha2::{Digest, Sha256};
    let mut digest = Sha256::new();
    for field in [
        host.as_bytes(),
        backend.socket.as_os_str().as_encoded_bytes(),
        &backend.uid.to_be_bytes(),
    ] {
        digest.update((field.len() as u64).to_be_bytes());
        digest.update(field);
    }
    const HEX: &[u8; 16] = b"0123456789abcdef";
    digest
        .finalize()
        .iter()
        .flat_map(|byte| {
            [
                HEX[(byte >> 4) as usize] as char,
                HEX[(byte & 15) as usize] as char,
            ]
        })
        .collect()
}

async fn prepare_forward(
    mut request: Request<Body>,
    identity: Option<&HeaderName>,
    lease: &SetupLease,
    public_host: &str,
) -> Result<
    PreparedForward<impl Future<Output = Result<(), hyper::Error>> + Send + 'static + use<>>,
    (),
> {
    let ws = request.uri().path() == "/ws"
        && request
            .headers()
            .get(header::UPGRADE)
            .is_some_and(|h| h.as_bytes().eq_ignore_ascii_case(b"websocket"));
    let incoming = ws.then(|| upgrade::on(&mut request));
    strip(request.headers_mut(), ws);
    let headers = request.headers_mut();
    if let Some(identity) = identity {
        headers.remove(identity);
    }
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
    headers.remove(OWNER_MARK_HEADER);
    if ws {
        headers.insert(
            OWNER_MARK_HEADER,
            owner_mark(public_host, &lease.backend)
                .parse()
                .expect("hex owner mark"),
        );
    }
    let connection = async {
        let stream = UnixStream::connect(&lease.backend.socket)
            .await
            .map_err(|_| ())?;
        if !stream
            .peer_cred()
            .is_ok_and(|peer| peer.uid() == lease.backend.uid)
        {
            return Err(());
        }
        let (mut send, conn) = http1::handshake(TokioIo::new(stream))
            .await
            .map_err(|_| ())?;
        let mut driver = Box::pin(conn.with_upgrades());
        let headers = send.send_request(request);
        tokio::pin!(headers);
        // Drive the connection here until headers arrive. Cancelling setup
        // drops the socket directly; there is no detached driver to reap.
        let (headers, driver) = tokio::select! {
            biased;
            headers = &mut headers => (headers, Some(driver)),
            _ = &mut driver => (headers.await, None),
        };
        let mut response = headers.map_err(|_| ())?;
        let upgrade = if response.status() == StatusCode::SWITCHING_PROTOCOLS {
            Some((incoming.ok_or(())?, upgrade::on(&mut response)))
        } else {
            None
        };
        Ok(PreparedForward {
            response,
            driver,
            upgrade,
        })
    };
    let until = lease
        .deadline
        .unwrap_or_else(|| Instant::now() + LOCAL_SERVICE_DEADLINE);
    tokio::select! {
        biased;
        _ = lease.retired.cancelled() => Err(()),
        _ = session_retired(lease.session.as_ref()) => Err(()),
        _ = sleep_until(until) => Err(()),
        response = connection => response,
    }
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
#[path = "../tests/common/team_front.rs"]
mod team_fixture;

#[cfg(test)]
mod tests {
    use super::*;

    use futures_util::FutureExt;
    use tokio::{
        io::{AsyncBufReadExt, BufReader},
        net::UnixListener,
        time::advance,
    };

    #[test]
    fn owner_mark_names_the_backend_place() {
        let first = Backend {
            socket: "/tmp/a.sock".into(),
            uid: 501,
        };
        let second = Backend {
            socket: "/tmp/b.sock".into(),
            uid: first.uid,
        };
        let third = Backend {
            socket: first.socket.clone(),
            uid: 502,
        };
        let mark = owner_mark("studio.example.test", &first);
        assert_ne!(mark, owner_mark("studio.example.test", &second));
        assert_ne!(mark, owner_mark("studio.example.test", &third));
        assert_ne!(mark, owner_mark("other.example.test", &first));
    }

    struct SocketDir(PathBuf);
    impl Drop for SocketDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[tokio::test]
    async fn proxy_routes_http_and_streams_and_retires_old_assignments() {
        use super::team_fixture::{Fixture, backend, request, socket_ready};
        use futures_util::StreamExt;
        use serde_json::json;
        use tokio_tungstenite::{
            client_async,
            tungstenite::{Error, client::IntoClientRequest, error::ProtocolError},
        };

        crate::test_hang::guard("the routed requests and retired assignments", async {
            let f = Fixture::new();
            let uid = unsafe { libc::geteuid() };
            let (front_path, a, b, routes) = (f.path("front"), f.path("a"), f.path("b"), f.path("routes"));
            let cancel = CancellationToken::new();
            let a_cancel = cancel.child_token();
            let b_cancel = cancel.child_token();
            let a_task = backend(&a, "Alice Thread", a_cancel);
            let b_task = backend(&b, "Bob Thread", b_cancel);
            let assignment = |identity, socket| json!({"identity": identity, "backend": {"socket": socket, "uid": uid}});
            fs::write(&routes, json!([assignment("alice", &a), assignment("bob", &b)]).to_string()).unwrap();
            let replacement = f.path("replacement");
            fs::write(&replacement, json!([assignment("alice", &b)]).to_string()).unwrap();
            let config = f.path("config");
            fs::write(&config, json!({
                "listen_socket": front_path,
                "public_host": "studio.example.test",
                "gateway_url": "https://gateway.example.test/",
                "trusted_proxy": {"uid": uid, "identity_header": "x-team-identity"},
                "owner_routes": routes,
            }).to_string()).unwrap();
            let (published, mut publication) = tokio::sync::watch::channel(());
            let stop = cancel.clone();
            let front_task = tokio::spawn(async move {
                serve_inner(&config, stop, Some(published)).await.unwrap();
            });
            socket_ready(&front_path).await;
            let alice = request(&front_path, Some("alice")).await;
            assert!(alice.contains("Alice Thread") && !alice.contains("Bob Thread"), "{alice}");
            let bob = request(&front_path, Some("bob")).await;
            assert!(bob.contains("Bob Thread") && !bob.contains("Alice Thread"), "{bob}");
            assert!(request(&front_path, None).await.starts_with("HTTP/1.1 401"));
            assert!(request(&front_path, Some("unknown")).await.starts_with("HTTP/1.1 503"));

            let mut upgrade = "ws://studio.example.test/ws".into_client_request().unwrap();
            upgrade.headers_mut().insert("origin", "https://studio.example.test".parse().unwrap());
            upgrade.headers_mut().insert("x-team-identity", "alice".parse().unwrap());
            let (mut ws, _) = client_async(upgrade, UnixStream::connect(&front_path).await.unwrap()).await.unwrap();
            assert_eq!(ws.next().await.unwrap().unwrap().into_text().unwrap(), "Alice Thread");
            // Discard the startup publication before the replacement can run.
            publication.borrow_and_update();
            fs::rename(&replacement, &routes).unwrap();
            // No request triggers the reload. EOF and publication prove different facts.
            let end = ws.next().await;
            assert!(matches!(end, None | Some(Err(Error::Protocol(ProtocolError::ResetWithoutClosingHandshake)))), "expected EOF from the retired tunnel, got {end:?}");
            publication.changed().await.unwrap();
            let routed = request(&front_path, Some("alice")).await;
            assert!(routed.contains("Bob Thread") && !routed.contains("Alice Thread"), "{routed}");
            assert!(request(&front_path, Some("bob")).await.starts_with("HTTP/1.1 503"));
            cancel.cancel();
            front_task.await.unwrap();
            a_task.await.unwrap();
            b_task.await.unwrap();
        }).await;
    }

    fn resolver_fixture() -> (SocketDir, Arc<Front>, UnixListener, UnixListener) {
        let path = std::env::temp_dir().canonicalize().unwrap().join(format!(
            "s232-{}",
            &uuid::Uuid::new_v4().simple().to_string()[..10]
        ));
        fs::create_dir(&path).unwrap();
        let dir = SocketDir(path);
        let resolver = dir.0.join("resolver");
        let lookup = UnixListener::bind(&resolver).unwrap();
        let owner = UnixListener::bind(dir.0.join("owner")).unwrap();
        let uid = unsafe { libc::geteuid() };
        let front = Arc::new(Front {
            config: serde_json::from_value(serde_json::json!({
                "listen_socket": dir.0.join("front"),
                "public_host": "studio.example.test",
                "gateway_url": "https://gateway.example.test/",
                "trusted_proxy": { "uid": uid, "identity_header": "x-team-identity" }
            }))
            .unwrap(),
            auth: Auth::Gateway {
                identity: HeaderName::from_static("x-team-identity"),
                url: "https://gateway.example.test/".into(),
            },
            cancel: CancellationToken::new(),
            routing: Routing::Resolver {
                resolver: Resolver {
                    socket: resolver,
                    uid,
                },
                shutdown: CancellationToken::new(),
                forwards: Arc::new(Semaphore::new(1)),
            },
        });
        (dir, front, lookup, owner)
    }

    fn owner_request(identity: &str, path: &str) -> Request<Body> {
        Request::builder()
            .uri(path)
            .header(header::HOST, "studio.example.test")
            .header("x-team-identity", identity)
            .body(Body::empty())
            .unwrap()
    }

    async fn receive_lookup(lookup: &UnixListener, identity: &str) -> UnixStream {
        let (mut peer, _) = lookup.accept().await.unwrap();
        let mut input = Vec::new();
        peer.read_to_end(&mut input).await.unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&input).unwrap(),
            serde_json::json!({ "identity": identity })
        );
        peer
    }

    async fn write_allow(peer: &mut UnixStream, owner: &UnixListener) {
        let address = owner.local_addr().unwrap();
        let reply = serde_json::json!({"backend": {"socket": address.as_pathname().unwrap(), "uid": unsafe { libc::geteuid() }}});
        peer.write_all(reply.to_string().as_bytes()).await.unwrap();
    }

    async fn receive_forward(owner: &UnixListener) -> (axum::http::Uri, UnixStream) {
        let (peer, _) = owner.accept().await.unwrap();
        let mut peer = BufReader::new(peer);
        let mut line = String::new();
        peer.read_line(&mut line).await.unwrap();
        let uri = line
            .split_ascii_whitespace()
            .nth(1)
            .unwrap()
            .parse()
            .unwrap();
        loop {
            line.clear();
            assert_ne!(peer.read_line(&mut line).await.unwrap(), 0);
            if line == "\r\n" {
                break;
            }
        }
        (uri, peer.into_inner())
    }

    async fn next_owner_request(front: Arc<Front>, lookup: &UnixListener, owner: &UnixListener) {
        let mut caller =
            std::pin::pin!(handle(State(front), owner_request("bob", "/owner-content")));
        tokio::select! {
            () = async {
                let mut peer = receive_lookup(lookup, "bob").await;
                write_allow(&mut peer, owner).await;
                drop(peer);
                let (_, mut peer) = receive_forward(owner).await;
                peer.write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n").await.unwrap();
            } => (),
            response = &mut caller => panic!("next request failed before forwarding: {}", response.status()),
        }
        let response = caller.await;
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
    }

    #[tokio::test(start_paused = true)]
    async fn incomplete_resolver_reply_expires_without_forwarding() {
        let (_dir, front, lookup, owner) = resolver_fixture();
        let (response, peer) = tokio::join!(
            handle(
                State(front.clone()),
                owner_request("alice", "/owner-content")
            ),
            async {
                let mut peer = receive_lookup(&lookup, "alice").await;
                // A valid object isn't a complete authorization until EOF.
                write_allow(&mut peer, &owner).await;
                advance(LOCAL_SERVICE_DEADLINE).await;
                peer
            }
        );
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert!(owner.accept().now_or_never().is_none());
        drop(peer);
        // The deadline was advanced explicitly above. Do not let the paused
        // runtime jump to the next request's deadline while its Unix I/O is pending.
        tokio::time::resume();
        next_owner_request(front, &lookup, &owner).await;
    }

    #[tokio::test]
    async fn forward_setup_spends_the_remaining_resolver_budget() {
        for path in ["/owner-content", "/"] {
            let (_dir, front, lookup, owner) = resolver_fixture();
            tokio::time::pause();
            // Keep virtual time stationary while waiting for the real Unix socket.
            // Dropping the sender also releases the blocking task on assertion failure.
            let (release_clock, hold_clock) = std::sync::mpsc::channel::<()>();
            let clock = tokio::task::spawn_blocking(move || hold_clock.recv());
            let observation_at = Instant::now() + LOCAL_SERVICE_DEADLINE * 9 / 8;
            let mut caller =
                std::pin::pin!(handle(State(front.clone()), owner_request("alice", path)));
            let mut lookup_peer = tokio::select! {
                peer = receive_lookup(&lookup, "alice") => peer,
                response = &mut caller => panic!("response before lookup completed: {}", response.status()),
            };
            advance(LOCAL_SERVICE_DEADLINE / 2).await;
            write_allow(&mut lookup_peer, &owner).await;
            drop(lookup_peer);
            let mut peer = tokio::select! {
                peer = async {
                    if path == "/" {
                        let (uri, mut readiness) = receive_forward(&owner).await;
                        assert_eq!(uri.path(), STATUS_PATH);
                        readiness.write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n").await.unwrap();
                    }
                    let (uri, peer) = receive_forward(&owner).await;
                    assert_eq!(uri.path(), path);
                    peer
                } => peer,
                response = &mut caller => panic!("response before forwarding: {}", response.status()),
            };
            assert!(lookup.accept().now_or_never().is_none());
            assert!(caller.as_mut().now_or_never().is_none());
            // Cross the original deadline, but not a fresh budget measured
            // from the successful lookup. Register the observation timer first.
            let mut observation = std::pin::pin!(sleep_until(observation_at));
            assert!(observation.as_mut().now_or_never().is_none());
            advance(LOCAL_SERVICE_DEADLINE * 3 / 4).await;
            observation.await;
            let response = caller
                .now_or_never()
                .expect("setup must expire before a fresh budget would");
            assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
            assert_eq!(peer.read(&mut [0]).await.unwrap(), 0, "upstream closed");
            drop(release_clock);
            let _ = clock.await.unwrap();
            tokio::time::resume();
            next_owner_request(front, &lookup, &owner).await;
        }
    }

    #[test]
    fn failed_watcher_cannot_admit_startup_routes() {
        let cancel = CancellationToken::new();
        let routes = Some(BTreeMap::from([(
            RouteIdentity::Gateway("alice".into()),
            Backend {
                socket: "/owner".into(),
                uid: 0,
            },
        )]));
        for failed_before_read in [true, false] {
            let mut admission = Admission::default();
            if failed_before_read {
                admission.invalidate(true);
            }
            let revision = admission.revision;
            if !failed_before_read {
                admission.invalidate(true);
            }
            admission.publish(routes.clone(), revision, &cancel);
            assert!(
                admission
                    .admit(&RouteIdentity::Gateway("alice".into()))
                    .is_err()
            );
        }
    }

    #[tokio::test]
    async fn replacement_superseded_during_retirement_cannot_admit() {
        let routes = |socket: &str| {
            Some(BTreeMap::from([(
                RouteIdentity::Gateway("alice".into()),
                Backend {
                    socket: socket.into(),
                    uid: 0,
                },
            )]))
        };
        let cancel = CancellationToken::new();
        let admission = Mutex::new(Admission {
            current: Some(Generation::new(routes("/old"), 0, &cancel)),
            ..Admission::default()
        });
        let SetupLease {
            retired, permit, ..
        } = admission
            .lock()
            .unwrap()
            .admit(&RouteIdentity::Gateway("alice".into()))
            .unwrap_or_else(|_| panic!("old route should admit"));
        admission.lock().unwrap().invalidate(false);
        assert!(
            admission
                .lock()
                .unwrap()
                .admit(&RouteIdentity::Gateway("alice".into()))
                .is_err()
        );
        tokio::join!(
            reload(&admission, &cancel, || async {
                if admission.lock().unwrap().revision == 1 {
                    routes("/superseded")
                } else {
                    assert!(
                        admission
                            .lock()
                            .unwrap()
                            .admit(&RouteIdentity::Gateway("alice".into()))
                            .is_err()
                    );
                    routes("/current")
                }
            }),
            async {
                retired.cancelled().await;
                admission.lock().unwrap().invalidate(false);
                assert!(
                    admission
                        .lock()
                        .unwrap()
                        .admit(&RouteIdentity::Gateway("alice".into()))
                        .is_err()
                );
                drop(permit);
            }
        );
        assert!(
            matches!(admission.lock().unwrap().admit(&RouteIdentity::Gateway("alice".into())), Ok(SetupLease { backend, .. }) if backend.socket == Path::new("/current"))
        );
    }
}

#[cfg(test)]
mod oidc_tests;
