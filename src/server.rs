//! HTTP routes. `/debug` is registered only when the debug option is on.
use crate::{
    apps::Apps,
    assets,
    auth::{self, Auth},
    hub::Hub,
    owner::Owner,
    ws,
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
    pub auth: Auth,
    pub config: ServerConfig,
    pub global: Arc<Semaphore>,
    pub apps: Arc<Apps<O>>,
    pub cancel: CancellationToken,
    pub launcher: Option<crate::launcher::Control>,
    login_startup_requests: Arc<Mutex<()>>,
    pub(crate) rescue_history: Option<tokio::sync::watch::Receiver<crate::launcher::rescue::State>>,
}

pub type AppState<O> = Arc<Shared<O>>;

impl<O: Owner> Shared<O> {
    pub fn new(owner: Arc<O>, hub: Arc<Hub>, auth: Auth, config: ServerConfig) -> Arc<Self> {
        Self::with_cancel(owner, hub, auth, config, CancellationToken::new())
    }

    /// `cancel` also ends the app watchers.
    pub fn with_cancel(
        owner: Arc<O>,
        hub: Arc<Hub>,
        auth: Auth,
        config: ServerConfig,
        cancel: CancellationToken,
    ) -> Arc<Self> {
        let global = Arc::new(Semaphore::new(GLOBAL_CALLS));
        let apps = Apps::new(owner.clone(), hub.clone(), global.clone(), cancel.clone());
        Arc::new(Self {
            owner,
            hub,
            auth,
            config,
            global,
            apps,
            cancel,
            launcher: None,
            login_startup_requests: Arc::new(Mutex::new(())),
            rescue_history: None,
        })
    }
}

pub fn router<O: Owner>(state: AppState<O>) -> Router {
    let mut router = Router::new()
        .route("/", get(assets::index))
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
        .route(
            "/guide-preference",
            get(guide_preference_get::<O>).post(guide_preference_set::<O>),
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
        .route(
            "/login-startup",
            get(login_startup_get::<O>).post(login_startup_set::<O>),
        )
        .route("/ws", get(ws_upgrade::<O>))
        .route("/rescue-history", get(rescue_history_upgrade::<O>));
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
        "/auth" | "/auth-mode" | "/guide-preference" | "/pairing" | "/pairing/exchange" | "/ws"
    ) && !origin_ok(request.headers())
    {
        return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
    }
    next.run(request).await
}

fn origin_ok(headers: &HeaderMap) -> bool {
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
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let hosts: Vec<_> = state
        .config
        .extra_hosts
        .iter()
        .filter(|h| !state.auth.is_disabled() && auth::pairing_host(h))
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
    if state.auth.is_disabled() {
        return (StatusCode::CONFLICT, "pairing is disabled in no-auth mode").into_response();
    }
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
    if state.auth.is_disabled() {
        return (StatusCode::CONFLICT, "pairing is disabled in no-auth mode").into_response();
    }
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
async fn app_file<O: Owner>(
    State(state): State<AppState<O>>,
    Path((session, path)): Path<(String, String)>,
    method: Method,
) -> Response {
    state.apps.file(&session, &path, &method).await
}

#[derive(Deserialize)]
struct GuidePreferenceBody {
    enabled: bool,
}

fn guide_authorized<O: Owner>(state: &AppState<O>, headers: &HeaderMap) -> bool {
    authorized(state, headers)
}

async fn guide_preference_get<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
) -> Response {
    if !authorized(&state, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    match crate::guide_preference::enabled(&state.config.config_dir) {
        Ok(enabled) => axum::Json(serde_json::json!({ "enabled": enabled })).into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

async fn guide_preference_set<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    axum::Json(body): axum::Json<GuidePreferenceBody>,
) -> Response {
    if !guide_authorized(&state, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    match crate::guide_preference::set_enabled(&state.config.config_dir, body.enabled) {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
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
    let authority = state.config.listen.to_string();
    if !authorized(state, headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let local = !state.auth.is_disabled()
        && state.config.listen.ip().is_loopback()
        && state.config.extra_hosts.is_empty()
        && state.launcher.is_some()
        && header_str(headers, header::HOST) == Some(authority.as_str());
    if enabled.is_some()
        && (!local
            || header_str(headers, header::ORIGIN) != Some(format!("http://{authority}").as_str()))
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let result = if local {
        let Ok(guard) = state.login_startup_requests.clone().try_lock_owned() else {
            return StatusCode::SERVICE_UNAVAILABLE.into_response();
        };
        tokio::task::spawn_blocking(move || {
            let _guard = guard;
            crate::login_startup::desktop(enabled)
        })
        .await
        .unwrap_or(Readback {
            state: StartupState::Unknown,
            refused: enabled.is_some(),
        })
    } else {
        let status = if cfg!(target_os = "linux")
            && state.config.listen.ip().is_loopback()
            && header_str(headers, header::HOST) == Some(authority.as_str())
        {
            StartupState::NoDesktopLauncher
        } else {
            StartupState::Unavailable
        };
        Readback {
            state: status,
            refused: false,
        }
    };
    ([(header::CACHE_CONTROL, "no-store")], axum::Json(result)).into_response()
}

async fn ws_upgrade<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    if !origin_ok(&headers) {
        return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
    }
    if !authorized(&state, &headers) {
        return (StatusCode::UNAUTHORIZED, "no session").into_response();
    }
    let Some((guard, owner_state)) = state.hub.register() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "too many sessions").into_response();
    };
    upgrade
        .max_message_size(ws::MAX_CLIENT_FRAME)
        .max_frame_size(ws::MAX_CLIENT_FRAME)
        .on_upgrade(move |socket: WebSocket| ws::session(socket, state, guard, owner_state))
}

async fn rescue_history_upgrade<O: Owner>(
    State(main): State<AppState<O>>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    if main.auth.is_disabled() || !origin_ok(&headers) || !authorized(&main, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(rescue) = main
        .launcher
        .as_ref()
        .and_then(|launcher| launcher.rescue.as_ref())
    else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Some((guard, owner_state)) = rescue.history_hub.register() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let mut state = Shared::with_cancel(
        Arc::new(crate::owner::IpcOwner::new(rescue.data_dir.clone())),
        rescue.history_hub.clone(),
        Auth::disabled(),
        ServerConfig {
            listen: main.config.listen,
            extra_hosts: Vec::new(),
            debug: false,
            data_dir: rescue.data_dir.clone(),
            config_dir: main.config.config_dir.clone(),
        },
        main.cancel.child_token(),
    );
    let shared = Arc::get_mut(&mut state).expect("new rescue history state");
    shared.global.clone_from(&main.global);
    shared.rescue_history = Some(rescue.state.clone());
    upgrade
        .max_message_size(ws::MAX_CLIENT_FRAME)
        .max_frame_size(ws::MAX_CLIENT_FRAME)
        .on_upgrade(move |socket| ws::session(socket, state, guard, owner_state))
}

/// Run the bridge until `cancel` fires: the HTTP server and the one `events.wait` loop.
/// Both end on cancellation; open WebSockets are dropped with the server.
pub async fn serve<O: Owner>(
    listener: tokio::net::TcpListener,
    state: AppState<O>,
    poll: crate::events::PollConfig,
    cancel: tokio_util::sync::CancellationToken,
) -> std::io::Result<()> {
    serve_with_desktop_owner(listener, state, poll, cancel, None).await
}

#[doc(hidden)]
pub async fn serve_with_desktop_owner<O: Owner>(
    listener: tokio::net::TcpListener,
    state: AppState<O>,
    poll: crate::events::PollConfig,
    cancel: tokio_util::sync::CancellationToken,
    desktop: Option<tokio::sync::watch::Sender<Option<crate::desktop_guides::OwnerIdentity>>>,
) -> std::io::Result<()> {
    let app = router(state.clone()).into_make_service_with_connect_info::<SocketAddr>();
    run_bridge(state, poll, cancel.clone(), desktop, async move {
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
    let app = router(state.clone()).route(
        crate::team::STATUS_PATH,
        get(move || async move { crate::team::backend_status(hub.team_readiness()) }),
    );
    run_bridge(state, poll, cancel.clone(), None, async move {
        axum::serve(listener, app)
            .with_graceful_shutdown(cancel.cancelled_owned())
            .await
    })
    .await
}

async fn run_bridge<O: Owner>(
    state: AppState<O>,
    poll: crate::events::PollConfig,
    cancel: CancellationToken,
    desktop: Option<tokio::sync::watch::Sender<Option<crate::desktop_guides::OwnerIdentity>>>,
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
    let poller = tokio::spawn(crate::events::run_with_guide(
        state.owner.clone(),
        state.hub.clone(),
        poll,
        cancel.clone(),
        match desktop {
            Some(publish) => crate::events::ObserverMode::Desktop {
                data_dir: state.config.data_dir.clone(),
                publish,
                startup_attempt: state
                    .launcher
                    .as_ref()
                    .and_then(|control| control.startup_attempt.clone()),
            },
            None => crate::events::ObserverMode::Personal {
                config_dir: state.config.config_dir.clone(),
                data_dir: state.config.data_dir.clone(),
            },
        },
    ));
    let rescue_poller = state
        .launcher
        .as_ref()
        .and_then(|launcher| launcher.rescue.clone())
        .map(|rescue| {
            let cancel = cancel.clone();
            tokio::spawn(run_rescue_history(rescue, poll, cancel))
        });
    let result = server.await;
    cancel.cancel();
    let _ = poller.await;
    if let Some(rescue_poller) = rescue_poller {
        let _ = rescue_poller.await;
    }
    apps.stopped().await;
    result
}

async fn run_rescue_history(
    mut rescue: crate::launcher::rescue::Control,
    poll: crate::events::PollConfig,
    cancel: CancellationToken,
) {
    use crate::launcher::rescue::Phase;
    let owner = Arc::new(crate::owner::IpcOwner::new(rescue.data_dir));
    loop {
        let ready = rescue.state.borrow_and_update().phase == Phase::Ready;
        if !ready {
            tokio::select! {
                _ = cancel.cancelled() => return,
                result = rescue.state.changed() => if result.is_err() { return },
            }
            continue;
        }
        let scoped = cancel.child_token();
        let observer = crate::events::run(
            owner.clone(),
            rescue.history_hub.clone(),
            poll,
            scoped.clone(),
        );
        tokio::pin!(observer);
        loop {
            tokio::select! {
                _ = &mut observer => return,
                result = rescue.state.changed() => {
                    if result.is_err() || rescue.state.borrow_and_update().phase != Phase::Ready {
                        scoped.cancel();
                        observer.await;
                        break;
                    }
                }
            }
        }
    }
}
