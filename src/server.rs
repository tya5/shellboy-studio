//! HTTP routes. `/debug` is registered only when the debug option is on.
use crate::{
    apps::Apps,
    assets,
    auth::{self, Auth},
    hub::Hub,
    owner::Owner,
    studio_choice as choice, ws,
};
use axum::{
    Router,
    body::Body,
    extract::{Path, State, WebSocketUpgrade, ws::WebSocket},
    http::{HeaderMap, Method, Request, StatusCode, header},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use std::{net::SocketAddr, path::PathBuf, sync::Arc};
use tokio::sync::{Mutex, Semaphore};
use tokio_util::sync::CancellationToken;

/// Global bound on proxied owner calls (the long-poll is separate). A limit, not a
/// performance claim.
pub const GLOBAL_CALLS: usize = 8;

pub struct ServerConfig {
    pub listen: SocketAddr,
    pub extra_hosts: Vec<String>,
    pub debug: bool,
    /// Which owner this bridge talks to. Shown so two tabs on two bridges can be told apart.
    pub data_dir: PathBuf,
    pub config_dir: PathBuf,
}

pub struct Shared<O> {
    pub owner: Arc<O>,
    pub hub: Arc<Hub>,
    pub auth: Arc<Auth>,
    pub config: ServerConfig,
    pub global: Arc<Semaphore>,
    pub(crate) page_reads: crate::page_reads::PageReads,
    /// The files this bridge streams to downloads (`shown_file::MAX_DOWNLOADS`).
    pub(crate) downloads: Arc<Semaphore>,
    pub apps: Arc<Apps<O>>,
    pub cancel: CancellationToken,
    pub launcher: Option<crate::launcher::Control>,
    pub(crate) rescue_thread: Option<String>,
    pub release_notice: Option<tokio::sync::watch::Sender<crate::release_notice::State>>,
    login_startup_requests: Arc<Mutex<()>>,
    pub(crate) enrolled: crate::enrolled::Enrolled,
}

pub type AppState<O> = Arc<Shared<O>>;

impl<O: Owner> Shared<O> {
    pub fn new(owner: Arc<O>, hub: Arc<Hub>, auth: Auth, config: ServerConfig) -> Arc<Self> {
        Self::with_cancel(owner, hub, auth, config, CancellationToken::new())
    }

    /// Configure the opt-in enrolled read before starting the standalone server.
    pub fn configure_enrolled_read(
        &mut self,
        issuer: bool,
        upstream: Option<&str>,
    ) -> Result<(), String> {
        if (issuer || upstream.is_some()) && self.auth.is_disabled() {
            return Err("enrolled reads require authentication".into());
        }
        self.enrolled = crate::enrolled::Enrolled::new(issuer, upstream)?;
        Ok(())
    }

    /// `cancel` also ends the app watchers.
    pub fn with_cancel(
        owner: Arc<O>,
        hub: Arc<Hub>,
        auth: impl Into<Arc<Auth>>,
        config: ServerConfig,
        cancel: CancellationToken,
    ) -> Arc<Self> {
        let global = Arc::new(Semaphore::new(GLOBAL_CALLS));
        let apps = Apps::new(owner.clone(), hub.clone(), global.clone(), cancel.clone());
        Arc::new(Self {
            owner,
            hub,
            auth: auth.into(),
            config,
            global,
            page_reads: apps.page_reads.clone(),
            downloads: Arc::new(Semaphore::new(crate::shown_file::MAX_DOWNLOADS)),
            apps,
            cancel,
            launcher: None,
            rescue_thread: None,
            release_notice: None,
            login_startup_requests: Arc::new(Mutex::new(())),
            enrolled: Default::default(),
        })
    }
}

pub fn router<O: Owner>(state: AppState<O>) -> Router {
    bridge_router(state, false)
}

fn bridge_router<O: Owner>(state: AppState<O>, team: bool) -> Router {
    let mut router = Router::new()
        .route("/", get(assets::index))
        .route("/standalone/{name}/", get(assets::index))
        .route(
            "/standalone/{name}/manifest.webmanifest",
            get(standalone_manifest::<O>),
        )
        .route("/assets/{*path}", get(assets::asset))
        .route(
            "/healthz",
            get(|State(state): State<AppState<O>>| async move {
                state
                    .launcher
                    .as_ref()
                    .map_or_else(|| "ok".into(), |control| control.marker.clone())
            }),
        )
        .route("/auth", post(auth_exchange::<O>))
        .route("/auth-mode", get(auth_mode::<O>))
        .route("/themes/verify", post(crate::themes::verify::<O>))
        .route("/themes", get(crate::themes::catalog::<O>))
        .route("/layout-files", get(crate::layout_files::list::<O>))
        .route("/layout-files/{id}", get(crate::layout_files::file::<O>))
        .route(
            "/start-selection",
            get(move |State(state): State<AppState<O>>, headers, uri| {
                choice::get::<O, choice::StartRecord>(state, team, headers, uri)
            })
            .post(move |State(state): State<AppState<O>>, request| {
                choice::post::<O, choice::StartRecord>(state, team, request)
            }),
        )
        .route("/keys-files/{id}", get(choice::keys_file::<O>))
        .route(
            "/keys-selection",
            get(move |State(state): State<AppState<O>>, headers, uri| {
                choice::get::<O, choice::KeysRecord>(state, team, headers, uri)
            })
            .post(move |State(state): State<AppState<O>>, request| {
                choice::post::<O, choice::KeysRecord>(state, team, request)
            }),
        )
        .route("/pairing", get(pairing_hosts::<O>).post(pairing_issue::<O>))
        .route("/pairing/exchange", post(pairing_exchange::<O>))
        .route(
            "/artifact-content",
            post(crate::artifact_content::content::<O>),
        )
        .route(
            "/artifact-reveal",
            crate::artifact_content::reveal_route::<O>(),
        )
        .route("/thread-export", crate::thread_export::route::<O>())
        .route("/file-link", crate::file_links::route::<O>(team))
        .route(
            "/login-startup",
            get(login_startup_get::<O>).post(login_startup_set::<O>),
        )
        .route("/location-reveal", post(crate::locations::reveal::<O>))
        .route(
            "/message-file/{instance}/{epoch}/{path}",
            get(crate::shown_file::message::<O>),
        )
        .route(
            "/artifact-file/{instance}/{epoch}/{thread}/{artifact}/{version}",
            get(crate::shown_file::artifact::<O>),
        )
        .route(
            "/attachment-image/{instance}/{epoch}/{thread}/{attachment}",
            get(crate::shown_file::saved_image::<O>),
        )
        .route(
            "/ws",
            get(move |state, peer, headers, upgrade| {
                ws_upgrade::<O>(state, peer, headers, upgrade, team)
            }),
        )
        .route("/rescue-ws/{session}", get(rescue_ws::<O>));
    if !team {
        router = crate::enrolled::routes(router, &state.enrolled);
    }
    if state.config.debug {
        router = router.route("/debug", get(debug_page));
    }
    router = router
        .route("/a/{session}/{*path}", get(app_file::<O>))
        .route("/_shellboy/api.js", get(|| async { Apps::<O>::api_js() }))
        .route("/_shellboy/ui.css", get(|| async { Apps::<O>::ui_css() }))
        .route("/_shellboy/guide.md", get(|| async { Apps::<O>::guide() }));
    router
        .layer(middleware::from_fn_with_state(
            state.clone(),
            host_guard::<O>,
        ))
        .with_state(state)
}

fn header_str(headers: &HeaderMap, name: header::HeaderName) -> Option<&str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

async fn host_guard<O: Owner>(
    State(state): State<AppState<O>>,
    request: Request<Body>,
    next: Next,
) -> Response {
    let ok = header_str(request.headers(), header::HOST)
        .is_some_and(|h| auth::host_allowed(h, &state.config.listen, &state.config.extra_hosts));
    if !ok {
        return (StatusCode::FORBIDDEN, "host not allowed").into_response();
    }
    if matches!(
        request.uri().path(),
        "/auth" | "/auth-mode" | "/pairing" | "/pairing/exchange" | "/release-notice" | "/ws"
    ) && !origin_ok(request.headers())
    {
        return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
    }
    next.run(request).await
}

pub(crate) fn origin_ok(headers: &HeaderMap) -> bool {
    let host = header_str(headers, header::HOST).unwrap_or_default();
    auth::origin_matches(header_str(headers, header::ORIGIN), host)
}

const DEBUG_HTML: &str = include_str!("../web/debug/index.html");

/// The page holds no data and no secret; everything it shows arrives over the
/// authenticated `/ws`. Without a session cookie it only offers the token form.
async fn debug_page() -> impl IntoResponse {
    (
        [
            (header::CACHE_CONTROL, "no-store"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'self' 'unsafe-inline'; connect-src 'self'",
            ),
        ],
        Html(DEBUG_HTML),
    )
}

/// Public configuration bit only: no token, owner status or data is exposed here.
async fn auth_mode<O: Owner>(State(state): State<AppState<O>>) -> Response {
    (
        [(header::CACHE_CONTROL, "no-store")],
        axum::Json(serde_json::json!({"authentication_required": !state.auth.is_disabled()})),
    )
        .into_response()
}

#[derive(Deserialize)]
struct AuthBody {
    token: String,
}

async fn auth_exchange<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    axum::Json(body): axum::Json<AuthBody>,
) -> Response {
    if !origin_ok(&headers) {
        return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
    }
    if state.auth.is_disabled() {
        return StatusCode::NO_CONTENT.into_response();
    }
    if !state.auth.token_matches(&body.token) {
        return (StatusCode::UNAUTHORIZED, "bad token").into_response();
    }
    match state.auth.issue_session() {
        Ok(id) => (
            StatusCode::NO_CONTENT,
            [(
                header::SET_COOKIE,
                session_cookie(state.config.listen.port(), &id, &headers),
            )],
        )
            .into_response(),
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, "no random source").into_response(),
    }
}

fn session_cookie(port: u16, id: &str, headers: &HeaderMap) -> String {
    // The exchange has already passed the Origin/Host check. The browser's Origin
    // reports the public scheme even when HTTPS terminates before this HTTP listener.
    let secure = if header_str(headers, header::ORIGIN)
        .is_some_and(|origin| origin.starts_with("https://"))
    {
        "; Secure"
    } else {
        ""
    };
    format!(
        "{}={id}; HttpOnly; SameSite=Strict; Path=/{secure}",
        auth::cookie_name(port)
    )
}

pub(crate) fn authorized<O: Owner>(state: &AppState<O>, headers: &HeaderMap) -> bool {
    origin_ok(headers)
        && (state.auth.is_disabled()
            || state.auth.cookie_valid(
                &auth::cookie_name(state.config.listen.port()),
                header_str(headers, header::COOKIE),
            ))
}

async fn pairing_hosts<O: Owner>(State(state): State<AppState<O>>, headers: HeaderMap) -> Response {
    if !authorized(&state, &headers) {
        // The page reads these words when its WebSocket does not open: the browser hides that answer.
        return (StatusCode::UNAUTHORIZED, "no session").into_response();
    }
    let hosts: Vec<_> = state
        .config
        .extra_hosts
        .iter()
        .filter(|h| auth::pairing_host(h))
        .collect();
    (
        [(header::CACHE_CONTROL, "no-store")],
        axum::Json(serde_json::json!({"hosts": hosts})),
    )
        .into_response()
}

#[derive(Deserialize)]
struct PairingHost {
    host: String,
}
async fn pairing_issue<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    axum::Json(body): axum::Json<PairingHost>,
) -> Response {
    if !authorized(&state, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if !auth::pairing_host(&body.host)
        || !state
            .config
            .extra_hosts
            .iter()
            .any(|h| h.eq_ignore_ascii_case(&body.host))
    {
        return StatusCode::BAD_REQUEST.into_response();
    }
    match state.auth.issue_pairing() {
        Ok(code) => ([(header::CACHE_CONTROL, "no-store")], axum::Json(serde_json::json!({"url": format!("https://{}/#pair={code}", body.host), "expires_in_seconds": auth::PAIRING_TTL.as_secs()}))).into_response(),
        Err(_) => StatusCode::TOO_MANY_REQUESTS.into_response(),
    }
}

#[derive(Deserialize)]
struct PairingCode {
    code: String,
}
async fn pairing_exchange<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    axum::Json(body): axum::Json<PairingCode>,
) -> Response {
    if !origin_ok(&headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    if !state.auth.consume_pairing(&body.code) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    match state.auth.issue_session() {
        Ok(id) => (
            StatusCode::NO_CONTENT,
            [
                (
                    header::SET_COOKIE,
                    session_cookie(state.config.listen.port(), &id, &headers),
                ),
                (header::CACHE_CONTROL, "no-store".to_owned()),
            ],
        )
            .into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// The path's session is the capability: a sandboxed page sends no cookies.
async fn standalone_manifest<O: Owner>(
    State(state): State<AppState<O>>,
    Path(name): Path<String>,
    headers: HeaderMap,
) -> Response {
    if !authorized(&state, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let Some(path) = standalone_manifest_path(&name) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(spec) = state.apps.launch_spec(&name).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Some(title) = spec["title"].as_str() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let manifest = standalone_manifest_document(&path, title);
    (
        [
            (header::CONTENT_TYPE, "application/manifest+json"),
            (header::CACHE_CONTROL, "private, no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        manifest.to_string(),
    )
        .into_response()
}

fn standalone_manifest_document(path: &str, title: &str) -> serde_json::Value {
    serde_json::json!({
        "id": path, "start_url": path, "scope": path, "display": "standalone", "name": title, "short_name": title,
        "icons": [
            { "src": "/assets/brand/studio-teal-192.png", "sizes": "192x192", "type": "image/png" },
            { "src": "/assets/brand/studio-teal-512.png", "sizes": "512x512", "type": "image/png" }
        ]
    })
}

fn standalone_manifest_path(name: &str) -> Option<String> {
    if name.is_empty()
        || matches!(name, "." | "..")
        || name
            .chars()
            .any(|c| c.is_control() || matches!(c, '/' | '\\'))
    {
        return None;
    }
    let mut path = String::from("/standalone/");
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            path.push(char::from(byte));
        } else {
            use std::fmt::Write as _;
            write!(&mut path, "%{byte:02X}").expect("writing into String cannot fail");
        }
    }
    // Manifest scope uses path prefixes, so end the app ID segment before setting it.
    path.push('/');
    Some(path)
}

async fn app_file<O: Owner>(
    State(state): State<AppState<O>>,
    Path((session, path)): Path<(String, String)>,
    method: Method,
) -> Response {
    state.apps.file(&session, &path, &method).await
}

async fn login_startup_get<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
) -> Response {
    login_startup_request(&state, &headers, None).await
}

async fn login_startup_set<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    axum::Json(body): axum::Json<LoginStartupChange>,
) -> Response {
    login_startup_request(&state, &headers, Some(body.enabled)).await
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LoginStartupChange {
    enabled: bool,
}

async fn login_startup_request<O: Owner>(
    state: &AppState<O>,
    headers: &HeaderMap,
    enabled: Option<bool>,
) -> Response {
    use crate::login_startup::{Readback, State as StartupState};
    if !authorized(state, headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if !login_startup_here(state, headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let origin = format!("http://{}", state.config.listen);
    if enabled.is_some() && header_str(headers, header::ORIGIN) != Some(origin.as_str()) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Ok(guard) = state.login_startup_requests.clone().try_lock_owned() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let result = tokio::task::spawn_blocking(move || {
        let _guard = guard;
        crate::login_startup::desktop(enabled)
    })
    .await
    .unwrap_or(Readback {
        state: StartupState::Unknown,
        refused: enabled.is_some(),
    });
    ([(header::CACHE_CONTROL, "no-store")], axum::Json(result)).into_response()
}

/// Login registration belongs to the desktop app on this computer, on a system that has one. The page learns it
/// from the first message and shows the row only then (Studio #761).
fn login_startup_here<O: Owner>(state: &AppState<O>, headers: &HeaderMap) -> bool {
    crate::login_startup::SUPPORTED
        && state.launcher.is_some()
        && state.config.listen.ip().is_loopback()
        && state.config.extra_hosts.is_empty()
        && header_str(headers, header::HOST) == Some(state.config.listen.to_string().as_str())
}

async fn ws_upgrade<O: Owner>(
    State(state): State<AppState<O>>,
    peer: Option<axum::Extension<axum::extract::ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
    team: bool,
) -> Response {
    if !origin_ok(&headers) {
        return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
    }
    if !authorized(&state, &headers) {
        return (StatusCode::UNAUTHORIZED, "no session").into_response();
    }
    #[cfg(unix)]
    let owner_mark = if team {
        let mut values = headers.get_all(crate::team::OWNER_MARK_HEADER).iter();
        let Some(mark) = values
            .next()
            .and_then(|value| value.to_str().ok())
            .filter(|mark| {
                values.next().is_none()
                    && mark.len() == 64
                    && mark
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
            })
        else {
            return (StatusCode::FORBIDDEN, "missing or invalid team owner mark").into_response();
        };
        Some(mark.to_owned())
    } else {
        None
    };
    #[cfg(not(unix))]
    let owner_mark = {
        let _ = team;
        None
    };
    let Some((guard, owner_state)) = state.hub.register() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "too many sessions").into_response();
    };
    let has_origin = header_str(&headers, header::ORIGIN).is_some();
    let reveal_platform = crate::locations::reveal_platform(
        &state,
        peer.map(|axum::Extension(axum::extract::ConnectInfo(addr))| addr),
        &headers,
    )
    .map(crate::artifact_content::Platform::label);
    let login_startup = login_startup_here(&state, &headers);
    let enrolled_owner = crate::enrolled::hello_owner(&state, &headers);
    upgrade
        .max_message_size(ws::MAX_CLIENT_FRAME)
        .max_frame_size(ws::MAX_CLIENT_FRAME)
        .on_upgrade(move |socket: WebSocket| {
            ws::session(
                socket,
                state,
                guard,
                owner_state,
                ws::HelloContext {
                    has_origin,
                    reveal_platform,
                    login_startup,
                    enrolled_owner,
                    owner_mark,
                },
            )
        })
}

/// Reuse the normal bridge for the isolated profile. The URL selects only the
/// current launcher session, never an arbitrary path or the main owner.
async fn rescue_ws<O: Owner>(
    State(main): State<AppState<O>>,
    Path(session): Path<String>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    if !authorized(&main, &headers) {
        return (StatusCode::UNAUTHORIZED, "no desktop session").into_response();
    }
    let scope = main
        .launcher
        .as_ref()
        .and_then(|c| c.rescue.as_ref())
        .and_then(|rescue| {
            let state = rescue.state.borrow();
            (state.session.as_ref() == Some(&session))
                .then(|| state.scope.clone().zip(state.thread.clone()))
                .flatten()
        });
    let Some((scope, thread)) = scope else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut state = Shared::with_cancel(
        Arc::new(crate::owner::RescueOwner(scope.clone())),
        scope.hub.clone(),
        main.auth.clone(),
        ServerConfig {
            listen: main.config.listen,
            debug: false,
            extra_hosts: Vec::new(),
            data_dir: scope.data.clone(),
            config_dir: main.config.config_dir.clone(),
        },
        scope.cancel.clone(),
    );
    let bridge = Arc::get_mut(&mut state).expect("new rescue bridge");
    bridge.rescue_thread = Some(thread);
    bridge.global = main.global.clone();
    let Some((guard, owner_state)) = state.hub.register() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    upgrade
        .max_message_size(ws::MAX_CLIENT_FRAME)
        .max_frame_size(ws::MAX_CLIENT_FRAME)
        .on_upgrade(move |socket| {
            ws::session(
                socket,
                state,
                guard,
                owner_state,
                ws::HelloContext::default(),
            )
        })
}

/// Run the bridge until `cancel` fires: the HTTP server and the one `events.wait` loop.
/// Both end on cancellation; open WebSockets are dropped with the server. Replies that outlast
/// [`STOP_GRACE`] are only waited for no longer: they end with the process.
pub async fn serve<O: Owner>(
    listener: tokio::net::TcpListener,
    state: AppState<O>,
    poll: crate::events::PollConfig,
    cancel: tokio_util::sync::CancellationToken,
) -> std::io::Result<()> {
    let app = router(state.clone()).into_make_service_with_connect_info::<SocketAddr>();
    run_bridge(state, poll, cancel.clone(), async move {
        axum::serve(listener, app)
            .with_graceful_shutdown(cancel.cancelled_owned())
            .await
    })
    .await
}

#[cfg(unix)]
pub async fn serve_team_backend<O: Owner>(
    path: &std::path::Path,
    state: AppState<O>,
    poll: crate::events::PollConfig,
    cancel: CancellationToken,
) -> std::io::Result<()> {
    let (listener, _socket) = crate::team_socket::bind(path, 0o660)?;
    let hub = state.hub.clone();
    let app = bridge_router(state.clone(), true).route(
        crate::team::STATUS_PATH,
        get(move || async move { crate::team::backend_status(hub.team_readiness()) }),
    );
    run_bridge(state, poll, cancel.clone(), async move {
        axum::serve(listener, app)
            .with_graceful_shutdown(cancel.cancelled_owned())
            .await
    })
    .await
}

/// How long a stopping listener waits for the replies it has begun. A browser can hold one unread
/// for hours (a paused download), so the listener never waits for all of them.
const STOP_GRACE: std::time::Duration = std::time::Duration::from_secs(2);

/// A listener with graceful shutdown on `cancel`, to its end or to the end of the grace.
pub(crate) async fn until_stopped(
    server: impl std::future::Future<Output = std::io::Result<()>>,
    cancel: &CancellationToken,
) -> std::io::Result<()> {
    let grace_over = async {
        cancel.cancelled().await;
        tokio::time::sleep(STOP_GRACE).await;
    };
    tokio::select! { result = server => result, () = grace_over => Ok(()) }
}

async fn run_bridge<O: Owner>(
    state: AppState<O>,
    poll: crate::events::PollConfig,
    cancel: CancellationToken,
    server: impl std::future::Future<Output = std::io::Result<()>>,
) -> std::io::Result<()> {
    // `serve` owns stopping: the same token ends the app listeners.
    let inner = state.cancel.clone();
    let linked = cancel.clone();
    tokio::spawn(async move {
        linked.cancelled().await;
        inner.cancel();
    });
    let apps = state.apps.clone();
    let poller = tokio::spawn(crate::events::run_with_data_dir(
        state.owner.clone(),
        state.hub.clone(),
        poll,
        cancel.clone(),
        Some(state.config.data_dir.clone()),
        state
            .launcher
            .as_ref()
            .and_then(|control| control.startup_attempt.clone()),
    ));
    let result = until_stopped(server, &cancel).await;
    cancel.cancel();
    let _ = poller.await;
    apps.stopped().await;
    result
}

#[cfg(test)]
mod stop_tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[tokio::test(start_paused = true)]
    async fn a_reply_nobody_reads_does_not_keep_the_listener() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut browser = tokio::net::TcpStream::connect(listener.local_addr().unwrap())
            .await
            .unwrap();
        let endless = || async {
            let chunk = || Ok::<_, std::io::Error>(vec![0_u8; 64 * 1024]);
            axum::body::Body::from_stream(futures_util::stream::repeat_with(chunk))
        };
        let cancel = CancellationToken::new();
        let server = axum::serve(listener, Router::new().route("/", get(endless)))
            .with_graceful_shutdown(cancel.clone().cancelled_owned());
        let stopping = async {
            let ask = b"GET / HTTP/1.1\r\nHost: studio\r\n\r\n";
            browser.write_all(ask).await.unwrap();
            browser.read_exact(&mut [0; 8]).await.unwrap();
            cancel.cancel();
        };
        let (result, ()) = tokio::join!(until_stopped(async { server.await }, &cancel), stopping);
        result.unwrap();
        drop(browser);
    }
}

#[cfg(test)]
mod standalone_tests {
    use super::{standalone_manifest_document, standalone_manifest_path};

    #[test]
    fn manifest_start_path_has_only_one_encoded_app_segment() {
        assert_eq!(
            standalone_manifest_path("Field notes #1").as_deref(),
            Some("/standalone/Field%20notes%20%231/")
        );
        for invalid in ["", ".", "..", "../other", "a\\b", "line\nbreak"] {
            assert!(standalone_manifest_path(invalid).is_none());
        }
    }

    #[test]
    fn manifest_scope_admits_its_app_but_not_a_prefix_sibling() {
        let board = standalone_manifest_path("board").unwrap();
        let sibling = standalone_manifest_path("board-next").unwrap();
        for (path, other) in [(&board, &sibling), (&sibling, &board)] {
            let manifest = standalone_manifest_document(path, "Board");
            let scope = manifest["scope"].as_str().unwrap();
            assert_eq!(manifest["id"], path.as_str());
            assert_eq!(manifest["start_url"], path.as_str());
            assert!(path.starts_with(scope));
            assert!(!other.starts_with(scope));
            assert!(!"/".starts_with(scope));
        }
    }
}

#[cfg(test)]
mod studio_choice_tests;
