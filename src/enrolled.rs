//! One opt-in Studio-to-Studio session. Neither bridge persists remote facts.
mod answer;
mod changes;
mod grant;
mod tree;
use crate::{
    auth,
    owner::Owner,
    server::{AppState, origin_ok},
};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use grant::{Grant, Slot};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use shellboy::protocol::{Command, ThreadListArgs};
use shellboy_protocol::{
    command_args::{ArchivedFilter, HistoryWindowArgs},
    history_reply::HistoryWindow,
    thread_reply::ThreadListPage,
};
use std::time::{Duration, Instant};
use tokio::sync::Mutex;
use url::{Host, Url};

const PREFIX: &str = "sb423_v1_";
const LIMIT: u32 = 50;
const BODY_LIMIT: usize = 8 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(10);
const REDEEM: &str = "/enrolled-read/redeem";
const READ: &str = "/enrolled-read/page";
const HISTORY: &str = "/enrolled-read/window";

#[derive(Default)]
pub(crate) struct Enrolled {
    issuer: Option<Mutex<Slot>>,
    revoked: tokio::sync::watch::Sender<()>,
    upstream: Option<Upstream>,
}

struct Upstream {
    origin: Url,
    client: reqwest::Client,
    // One A session and one in-flight operation. The bridge call bound limits waiters.
    session: Mutex<Option<Session>>,
}
struct Session {
    browser: String,
    bearer: String,
    answer: Option<String>,
}

impl Enrolled {
    pub(crate) fn new(issuer: bool, upstream: Option<&str>) -> Result<Self, String> {
        Ok(Self {
            issuer: issuer.then(Mutex::default),
            revoked: tokio::sync::watch::channel(()).0,
            upstream: upstream.map(Upstream::new).transpose()?,
        })
    }
}

impl Upstream {
    fn new(address: &str) -> Result<Self, String> {
        let invalid = || {
            "enrolled upstream must be an HTTPS origin or literal loopback HTTP origin".to_owned()
        };
        let origin = Url::parse(address).map_err(|_| invalid())?;
        let loopback = match origin.host() {
            Some(Host::Ipv4(ip)) => ip.is_loopback(),
            Some(Host::Ipv6(ip)) => ip.is_loopback(),
            _ => false,
        };
        if origin.host().is_none()
            || !(origin.scheme() == "https" || (origin.scheme() == "http" && loopback))
            || origin.path() != "/"
            || origin.query().is_some()
            || origin.fragment().is_some()
            || !origin.username().is_empty()
            || origin.password().is_some()
        {
            return Err(invalid());
        }
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(TIMEOUT)
            .build()
            .map_err(|_| "cannot initialize enrolled read transport".to_owned())?;
        Ok(Self {
            origin,
            client,
            session: Mutex::default(),
        })
    }

    fn request(&self, route: &str) -> reqwest::RequestBuilder {
        self.client
            .post(self.origin.join(route).expect("fixed route"))
    }
}

pub(crate) fn routes<O: Owner>(
    mut router: Router<AppState<O>>,
    enrolled: &Enrolled,
) -> Router<AppState<O>> {
    if enrolled.issuer.is_some() {
        router = router
            .route("/enrolled-read/issue", post(issue::<O>))
            .route("/enrolled-read/issue-answer", post(issue_answer::<O>))
            .route("/enrolled-read/revoke", post(revoke::<O>))
            .route(REDEEM, post(redeem::<O>).layer(DefaultBodyLimit::max(256)))
            .route(READ, post(page::<O>).layer(DefaultBodyLimit::max(4096)))
            .route(
                HISTORY,
                post(window::<O>).layer(DefaultBodyLimit::max(4096)),
            );
    }
    if enrolled.upstream.is_some() {
        router = router
            .route(
                "/enrolled-read/history",
                post(history::<O>).layer(DefaultBodyLimit::max(4096)),
            )
            .route(
                "/enrolled-read/connect",
                post(connect::<O>).layer(DefaultBodyLimit::max(256)),
            )
            .route(
                "/enrolled-read/thread-list",
                post(thread_list::<O>).layer(DefaultBodyLimit::max(4096)),
            );
    }
    if enrolled.issuer.is_some() || enrolled.upstream.is_some() {
        router = router.route(
            changes::PATH,
            post(changes::handle::<O>).layer(DefaultBodyLimit::max(4096)),
        );
    }
    if enrolled.upstream.is_some() {
        router = router.route(
            changes::NAMED_RELAY_PATH,
            post(changes::handle_named_relay::<O>).layer(DefaultBodyLimit::max(16 * 1024)),
        );
    }
    if enrolled.issuer.is_some() {
        router = router.route(
            changes::NAMED_PATH,
            post(changes::handle_named::<O>).layer(DefaultBodyLimit::max(16 * 1024)),
        );
    }
    if enrolled.issuer.is_some() || enrolled.upstream.is_some() {
        router = router.route(
            tree::PATH,
            post(tree::handle::<O>).layer(DefaultBodyLimit::max(4096)),
        );
    }
    answer::routes(router, enrolled)
}

fn person<O>(state: &AppState<O>, headers: &HeaderMap) -> Result<String, StatusCode> {
    if !origin_ok(headers) || state.auth.is_disabled() {
        return Err(StatusCode::FORBIDDEN);
    }
    state
        .auth
        .live_session(
            &auth::cookie_name(state.config.listen.port()),
            text(headers, header::COOKIE),
        )
        .ok_or(StatusCode::UNAUTHORIZED)
}

fn text(headers: &HeaderMap, name: header::HeaderName) -> Option<&str> {
    headers.get(name)?.to_str().ok()
}

fn machine(headers: &HeaderMap) -> Result<(), StatusCode> {
    if headers.contains_key(header::ORIGIN) || headers.contains_key(header::COOKIE) {
        return Err(StatusCode::FORBIDDEN);
    }
    Ok(())
}

fn json_response(value: impl Serialize) -> Response {
    ([(header::CACHE_CONTROL, "no-store")], Json(value)).into_response()
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Code {
    code: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PageRequest {
    cursor: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    awaiting_human: bool,
}

fn digest(secret: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(secret.as_bytes()))
}

fn valid_hex(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

async fn issue<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
) -> Result<Response, StatusCode> {
    issue_scope(&state, &headers, false).await
}

async fn issue_answer<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
) -> Result<Response, StatusCode> {
    issue_scope(&state, &headers, true).await
}

async fn issue_scope<O: Owner>(
    state: &AppState<O>,
    headers: &HeaderMap,
    answer: bool,
) -> Result<Response, StatusCode> {
    person(state, headers)?;
    let mut slot = state
        .enrolled
        .issuer
        .as_ref()
        .expect("issuer route")
        .lock()
        .await;
    match &*slot {
        Slot::Empty => {}
        Slot::Pending { expires, .. } if *expires <= Instant::now() => {}
        _ => return Err(StatusCode::CONFLICT),
    }
    let code = auth::random_hex().map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    *slot = Slot::Pending {
        code: digest(&code),
        expires: Instant::now() + auth::PAIRING_TTL,
        answer,
    };
    Ok(json_response(Code { code }))
}

async fn revoke<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
) -> Result<StatusCode, StatusCode> {
    person(&state, &headers)?;
    let mut slot = state
        .enrolled
        .issuer
        .as_ref()
        .expect("issuer route")
        .lock()
        .await;
    revoke_slot(&state.enrolled, &mut slot);
    Ok(StatusCode::NO_CONTENT)
}

fn revoke_slot(enrolled: &Enrolled, slot: &mut Slot) {
    *slot = Slot::Empty;
    enrolled.revoked.send_replace(());
}

async fn redeem<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(code): Json<Code>,
) -> Result<Response, StatusCode> {
    machine(&headers)?;
    let mut slot = state
        .enrolled
        .issuer
        .as_ref()
        .expect("issuer route")
        .lock()
        .await;
    Ok(json_response(slot.redeem(&code.code, Instant::now())?))
}

async fn page<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(request): Json<PageRequest>,
) -> Result<Response, StatusCode> {
    let page: ThreadListPage =
        granted_read(&state, &headers, Command::ThreadList(page_args(request))).await?;
    Ok(json_response(page))
}

fn page_args(request: PageRequest) -> ThreadListArgs {
    ThreadListArgs {
        limit: Some(LIMIT),
        cursor: request.cursor,
        awaiting: request.awaiting_human.then(|| "human".to_owned()),
        // The awaiting page is the Inbox rule: archived Threads' questions count (Studio issue 587).
        archived: if request.awaiting_human {
            ArchivedFilter::Include
        } else {
            ArchivedFilter::Exclude
        },
        ..Default::default()
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct HistoryRequest {
    thread_id: String,
}

async fn window<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(request): Json<HistoryRequest>,
) -> Result<Response, StatusCode> {
    let id = request.thread_id;
    let window: HistoryWindow = granted_read(
        &state,
        &headers,
        Command::HistoryWindow(HistoryWindowArgs {
            thread_id: id.clone(),
            before: 49,
            after: 0,
            excerpt_chars: 4000,
            include_placement: false,
            outstanding_operation_ids: Vec::new(),
            terminal_reply_id: None,
            include_observation: false,
            observe_node_ids: Vec::new(),
            items: false,
            ordinal: None,
            node_id: None,
            expect_node_id: None,
        }),
    )
    .await?;
    if window.thread_id != id {
        return Err(StatusCode::BAD_GATEWAY);
    }
    Ok(json_response(window))
}

fn bearer(headers: &HeaderMap) -> Result<&str, StatusCode> {
    machine(headers)?;
    text(headers, header::AUTHORIZATION)
        .and_then(|value| value.strip_prefix("Bearer "))
        .filter(|value| value.strip_prefix(PREFIX).is_some_and(valid_hex))
        .ok_or(StatusCode::UNAUTHORIZED)
}

async fn granted_read<O: Owner, T: DeserializeOwned>(
    state: &AppState<O>,
    headers: &HeaderMap,
    command: Command,
) -> Result<T, StatusCode> {
    let bearer = bearer(headers)?;
    let permit = state
        .global
        .try_acquire()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let slot = state
        .enrolled
        .issuer
        .as_ref()
        .expect("issuer route")
        .lock()
        .await;
    if !slot.permits(bearer) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    drop(slot);
    let read = state.owner.call(command, None, None);
    let response = tokio::select! {
        _ = state.cancel.cancelled() => return Err(StatusCode::SERVICE_UNAVAILABLE),
        result = tokio::time::timeout(TIMEOUT, read) => result.map_err(|_| StatusCode::GATEWAY_TIMEOUT)?.map_err(|_| StatusCode::BAD_GATEWAY)?,
    };
    drop(permit);
    serde_json::from_value(response.result.ok_or(StatusCode::BAD_GATEWAY)?)
        .map_err(|_| StatusCode::BAD_GATEWAY)
}

async fn receive<T: DeserializeOwned>(
    mut response: reqwest::Response,
    bound: usize,
) -> Result<T, StatusCode> {
    if matches!(
        response.status(),
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN | StatusCode::CONFLICT
    ) {
        return Err(response.status());
    }
    if response.status() != StatusCode::OK
        || response.content_length().is_some_and(|n| n > bound as u64)
    {
        return Err(StatusCode::BAD_GATEWAY);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| StatusCode::BAD_GATEWAY)?
    {
        if chunk.len() > bound - body.len() {
            return Err(StatusCode::BAD_GATEWAY);
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|_| StatusCode::BAD_GATEWAY)
}

async fn upstream_request<T: DeserializeOwned>(
    request: reqwest::RequestBuilder,
    cancel: &tokio_util::sync::CancellationToken,
    bound: usize,
) -> Result<T, StatusCode> {
    upstream_reply(request, cancel, bound, |_| ())
        .await
        .map(|(value, ())| value)
}

async fn upstream_reply<T: DeserializeOwned, M>(
    request: reqwest::RequestBuilder,
    cancel: &tokio_util::sync::CancellationToken,
    bound: usize,
    metadata: impl FnOnce(&HeaderMap) -> M,
) -> Result<(T, M), StatusCode> {
    tokio::select! {
        _ = cancel.cancelled() => Err(StatusCode::SERVICE_UNAVAILABLE),
        result = async {
            let response = request.send().await.map_err(|_| StatusCode::BAD_GATEWAY)?;
            let metadata = metadata(response.headers());
            Ok((receive(response, bound).await?, metadata))
        } => result,
    }
}

fn request_body(
    request: reqwest::RequestBuilder,
    value: &impl Serialize,
) -> Result<reqwest::RequestBuilder, StatusCode> {
    Ok(request
        .header(header::CONTENT_TYPE, "application/json")
        .body(serde_json::to_vec(value).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?))
}

async fn connect<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(code): Json<Code>,
) -> Result<StatusCode, StatusCode> {
    let browser = person(&state, &headers)?;
    if !valid_hex(&code.code) {
        return Err(StatusCode::BAD_REQUEST);
    }
    let upstream = state.enrolled.upstream.as_ref().expect("upstream route");
    let mut slot = upstream
        .session
        .try_lock()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let grant: Grant = upstream_request(
        request_body(upstream.request(REDEEM), &code)?,
        &state.cancel,
        256,
    )
    .await?;
    if !grant.bearer.strip_prefix(PREFIX).is_some_and(valid_hex) {
        return Err(StatusCode::BAD_GATEWAY);
    }
    *slot = Some(Session {
        browser,
        bearer: grant.bearer,
        answer: grant.answer.filter(|tag| valid_hex(tag)),
    });
    Ok(StatusCode::NO_CONTENT)
}

async fn thread_list<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(request): Json<PageRequest>,
) -> Result<Response, StatusCode> {
    relay_read::<O, ThreadListPage>(&state, &headers, READ, &request, |_| true).await
}

/// The enrolled Studio named in this browser session's `hello` (Studio #600): only where the enrolled reads
/// admit the person (authentication on, live session), so the page never shows an owner it cannot read.
pub(crate) fn hello_owner<O>(state: &AppState<O>, headers: &HeaderMap) -> Option<String> {
    let upstream = state.enrolled.upstream.as_ref()?;
    person(state, headers).ok()?;
    Some(upstream.origin.origin().ascii_serialization())
}

async fn history<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(request): Json<HistoryRequest>,
) -> Result<Response, StatusCode> {
    relay_read::<O, HistoryWindow>(&state, &headers, HISTORY, &request, |page| {
        page.thread_id == request.thread_id
    })
    .await
}

async fn relay_read<O: Owner, T: DeserializeOwned + Serialize>(
    state: &AppState<O>,
    headers: &HeaderMap,
    path: &str,
    request: &impl Serialize,
    admitted: impl FnOnce(&T) -> bool,
) -> Result<Response, StatusCode> {
    let browser = person(state, headers)?;
    let upstream = state.enrolled.upstream.as_ref().expect("upstream route");
    // The relay owns admission across tabs. Waiting readers count against the existing
    // bridge call bound and re-check the exact browser grant after admission.
    let _permit = state
        .global
        .try_acquire()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    tokio::time::timeout(TIMEOUT, async {
        let mut slot = tokio::select! {
            _ = state.cancel.cancelled() => return Err(StatusCode::SERVICE_UNAVAILABLE),
            slot = upstream.session.lock() => slot,
        };
        let origin = upstream.origin.origin().ascii_serialization();
        // Do not disclose another browser session's enrollment or its upstream status.
        let Some(session) = slot.as_ref().filter(|s| auth::same(&s.browser, &browser)) else {
            return Ok(json_response(
                serde_json::json!({"state": "sign_in_needed", "owner": origin}),
            ));
        };
        let read = request_body(upstream.request(path).bearer_auth(&session.bearer), request)?;
        match upstream_request::<T>(read, &state.cancel, BODY_LIMIT).await {
            Ok(page) if admitted(&page) => Ok(json_response(
                serde_json::json!({"state": "ready", "owner": origin, "page": page}),
            )),
            Err(StatusCode::UNAUTHORIZED) => {
                *slot = None;
                Ok(json_response(
                    serde_json::json!({"state": "sign_in_needed", "owner": origin}),
                ))
            }
            Ok(_) => Err(StatusCode::BAD_GATEWAY),
            Err(error) => Err(error),
        }
    })
    .await
    .map_err(|_| StatusCode::GATEWAY_TIMEOUT)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_awaiting_page_includes_archived_threads_and_the_list_page_does_not() {
        let awaiting = page_args(PageRequest {
            cursor: Some("next".to_owned()),
            awaiting_human: true,
        });
        assert_eq!(awaiting.awaiting.as_deref(), Some("human"));
        assert!(matches!(awaiting.archived, ArchivedFilter::Include));
        assert_eq!(awaiting.cursor.as_deref(), Some("next"));
        let list = page_args(PageRequest {
            cursor: None,
            awaiting_human: false,
        });
        assert_eq!(list.awaiting, None);
        assert!(matches!(list.archived, ArchivedFilter::Exclude));
    }
}
