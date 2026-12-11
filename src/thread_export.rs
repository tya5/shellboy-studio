//! Explicit, owner-bound export. Studio never opens a destination file.
use crate::{
    envelope::OwnerState,
    local_browser::{RequestKind, admit},
    owner::Owner,
    server::AppState,
};
use axum::{
    Extension, Json,
    body::{Body, Bytes},
    extract::{ConnectInfo, DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::MethodRouter,
};
use serde::Deserialize;
use shellboy::protocol::{ErrorCode, PROTOCOL_VERSION};
use shellboy_protocol::thread_export;
use std::{io, net::SocketAddr};
use tokio::sync::{Semaphore, mpsc};

static EXPORT_SLOT: Semaphore = Semaphore::const_new(1);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Request {
    instance: String,
    epoch: String,
    thread_id: String,
}

impl Request {
    pub(crate) fn from_query(query: &str) -> Option<Self> {
        if query.len() > 4096 {
            return None;
        }
        let (mut instance, mut epoch, mut thread_id) = (None, None, None);
        for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
            let field = match key.as_ref() {
                "instance" => &mut instance,
                "epoch" => &mut epoch,
                "thread_id" => &mut thread_id,
                _ => return None,
            };
            if field.replace(value.into_owned()).is_some() {
                return None;
            }
        }
        Some(Self {
            instance: instance?,
            epoch: epoch?,
            thread_id: thread_id?,
        })
    }
}

fn bounded_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 256 && !id.chars().any(char::is_control)
}

fn matches_owner<O: Owner>(state: &AppState<O>, request: &Request) -> bool {
    matches!(state.hub.owner_state(), OwnerState::Connected { info }
        if info.instance_id.as_deref() == Some(request.instance.as_str())
            && info.operation_epoch.as_deref() == Some(request.epoch.as_str()))
}

pub(crate) fn route<O: Owner>() -> MethodRouter<AppState<O>> {
    axum::routing::post(export::<O>).layer(DefaultBodyLimit::max(4096))
}

async fn export<O: Owner>(
    State(state): State<AppState<O>>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    Json(request): Json<Request>,
) -> Response {
    if admit(
        &state,
        peer.map(|Extension(ConnectInfo(peer))| peer),
        &headers,
        RequestKind::ExportPost,
    )
    .is_none()
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    stream(state, request).await
}

pub(crate) async fn stream<O: Owner>(state: AppState<O>, request: Request) -> Response {
    if !bounded_id(&request.thread_id)
        || !bounded_id(&request.instance)
        || !bounded_id(&request.epoch)
    {
        return StatusCode::BAD_REQUEST.into_response();
    }
    if !matches_owner(&state, &request) {
        return StatusCode::CONFLICT.into_response();
    }
    let Ok(slot) = EXPORT_SLOT.try_acquire() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    #[derive(PartialEq)]
    enum ReadError {
        Missing,
        Other,
    }
    let (status_tx, status_rx) = tokio::sync::oneshot::channel();
    let (tx, rx) = mpsc::channel::<Option<Bytes>>(1);
    tokio::spawn(async move {
        let _slot = slot;
        let status = std::sync::Mutex::new(Some(status_tx));
        let encode = thread_export::stream(
            request.thread_id.clone(),
            || chrono::Utc::now().to_rfc3339(),
            PROTOCOL_VERSION,
            |command| async {
                if !matches_owner(&state, &request) {
                    return Err(ReadError::Other);
                }
                let _call = state.global.acquire().await.map_err(|_| ReadError::Other)?;
                if !matches_owner(&state, &request) {
                    return Err(ReadError::Other);
                }
                let response = state
                    .owner
                    .call_selected(&request.instance, command, None, None)
                    .await;
                if !matches_owner(&state, &request) {
                    return Err(ReadError::Other);
                }
                let classify = |code| {
                    if code == ErrorCode::ThreadNotFound {
                        ReadError::Missing
                    } else {
                        ReadError::Other
                    }
                };
                let response = response.map_err(|err| classify(err.code))?;
                if !response.ok {
                    return Err(response
                        .error
                        .map_or(ReadError::Other, |err| classify(err.code)));
                }
                response.result.ok_or(ReadError::Other)
            },
            |line| async {
                let next = tx.reserve().await.map_err(|_| ())?;
                if !matches_owner(&state, &request) {
                    return Err(());
                }
                if let Some(ready) = status.lock().unwrap().take() {
                    let _ = ready.send(false);
                }
                next.send(Some(Bytes::from(line)));
                Ok(())
            },
        );
        let result = tokio::select! {
            biased;
            () = tx.closed() => return,
            () = state.cancel.cancelled() => None,
            result = encode => Some(result),
        };
        if let Some(ready) = status.lock().unwrap().take() {
            let _ = ready.send(
                matches!(
                    result,
                    Some(Err(thread_export::ExportError::Owner(ReadError::Missing)))
                ) && matches_owner(&state, &request),
            );
        }
        if result.is_some_and(|out| out.is_ok())
            && let Ok(end) = tx.reserve().await
            && matches_owner(&state, &request)
        {
            end.send(None);
        }
    });
    if status_rx.await == Ok(true) {
        return (
            StatusCode::NOT_FOUND,
            [(header::CACHE_CONTROL, "no-store")],
            Json(serde_json::json!({"code":"thread_not_found"})),
        )
            .into_response();
    }
    (
        [
            (header::CONTENT_TYPE, "application/x-ndjson"),
            (header::CACHE_CONTROL, "no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        Body::from_stream(futures_util::stream::unfold(Some(rx), |rx| async move {
            let mut rx = rx?;
            match rx.recv().await {
                Some(Some(bytes)) => Some((Ok(bytes), Some(rx))),
                Some(None) => None,
                // Only the explicit encoder completion may produce a clean EOF.
                None => Some((
                    Err(io::Error::other("Thread export did not complete")),
                    None,
                )),
            }
        })),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        auth::{self, Auth},
        envelope::OwnerEvent,
        hub::{self, EventUpdate, Hub},
        server::{ServerConfig, Shared},
    };
    use serde_json::{Value, json};
    use shellboy::protocol::{ApiError, Command, ErrorCode, Origin, Response as OwnerReply};
    use std::sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    };

    #[derive(Default)]
    struct FixtureOwner {
        refuse_next: AtomicBool,
        missing: AtomicBool,
    }

    impl Owner for FixtureOwner {
        async fn call(
            &self,
            _: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Result<OwnerReply<Value>, ApiError> {
            panic!("export must use exact selected owner admission")
        }

        async fn call_selected(
            &self,
            instance: &str,
            command: Command,
            operation: Option<String>,
            _: Option<&mut (dyn FnMut(&str) + Send)>,
        ) -> Result<OwnerReply<Value>, ApiError> {
            assert_eq!(instance, "instance");
            assert!(operation.is_none());
            let value = match command {
                Command::ThreadGet(args) => {
                    assert_eq!(args.thread_id.as_deref(), Some("thread"));
                    if self.missing.load(Ordering::Relaxed) {
                        return Err(ApiError::new(
                            ErrorCode::ThreadNotFound,
                            "missing fixture thread",
                        ));
                    }
                    json!({"thread_id": "thread"})
                }
                Command::HistoryExport(args) => {
                    assert_eq!(args.thread_id, "thread");
                    if args.cursor.is_some() {
                        return Err(ApiError::new(
                            ErrorCode::InvalidState,
                            "fixture refused second page",
                        ));
                    }
                    let next = self.refuse_next.load(Ordering::Relaxed).then_some("next");
                    json!({"items":[], "next_cursor":next, "change_position": 42})
                }
                _ => panic!("unexpected Core command"),
            };
            Ok(OwnerReply::success("export-fixture", value))
        }
    }

    #[tokio::test]
    async fn clean_body_end_requires_the_shared_encoder_to_finish() {
        let hub = Hub::new();
        let mut owner_state = hub::connected(Some("instance".into()), PROTOCOL_VERSION, None);
        if let OwnerState::Connected { info } = &mut owner_state {
            info.operation_epoch = Some("epoch".into());
        }
        hub.apply_events(
            Some((owner_state, OwnerEvent::Connected)),
            [],
            None,
            vec![],
            EventUpdate::default(),
        );
        let owner = Arc::new(FixtureOwner::default());
        let auth = Auth::new("fixture".into());
        let cookie = format!(
            "{}={}",
            auth::cookie_name(8751),
            auth.issue_session().unwrap()
        );
        let state = Shared::new(
            owner.clone(),
            hub,
            auth,
            ServerConfig {
                listen: "127.0.0.1:8751".parse().unwrap(),
                extra_hosts: vec![],
                debug: false,
                data_dir: Default::default(),
                config_dir: Default::default(),
            },
        );
        let headers = HeaderMap::from_iter([
            (header::HOST, "127.0.0.1:8751".parse().unwrap()),
            (header::ORIGIN, "http://127.0.0.1:8751".parse().unwrap()),
            (header::COOKIE, cookie.parse().unwrap()),
        ]);
        let request = |epoch: &str| {
            Json(Request {
                instance: "instance".into(),
                epoch: epoch.into(),
                thread_id: "thread".into(),
            })
        };
        assert_eq!(
            export(
                State(state.clone()),
                None,
                headers.clone(),
                request("retired")
            )
            .await
            .status(),
            StatusCode::CONFLICT
        );
        let response = export(
            State(state.clone()),
            None,
            headers.clone(),
            request("epoch"),
        )
        .await;
        assert_eq!(response.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap();
        let records = std::str::from_utf8(&bytes)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str::<Value>(line).unwrap())
            .collect::<Vec<_>>();
        assert_eq!(records.first().unwrap()["thread"]["thread_id"], "thread");
        assert_eq!(records.last().unwrap()["type"], "trailer");
        assert_eq!(records.last().unwrap()["change_position"], 42);
        owner.missing.store(true, Ordering::Relaxed);
        let missing = export(
            State(state.clone()),
            None,
            headers.clone(),
            request("epoch"),
        )
        .await;
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);
        let body = axum::body::to_bytes(missing.into_body(), 4096)
            .await
            .unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&body).unwrap(),
            json!({"code":"thread_not_found"})
        );
        owner.missing.store(false, Ordering::Relaxed);
        use tower::ServiceExt;
        let authenticated_router = crate::server::router(state.clone());
        for (site, expected) in [
            ("same-origin", StatusCode::OK),
            ("none", StatusCode::FORBIDDEN),
        ] {
            let response = authenticated_router
                .clone()
                .oneshot(
                    axum::http::Request::get(
                        "/file-link?instance=instance&epoch=epoch&thread_id=thread",
                    )
                    .header(header::HOST, "127.0.0.1:8751")
                    .header(header::COOKIE, &cookie)
                    .header("sec-fetch-mode", "navigate")
                    .header("sec-fetch-site", site)
                    .body(Body::empty())
                    .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(response.status(), expected);
            assert_eq!(
                response.headers().contains_key(header::CONTENT_DISPOSITION),
                expected == StatusCode::OK
            );
            if expected == StatusCode::OK {
                let bytes = axum::body::to_bytes(response.into_body(), 4096)
                    .await
                    .unwrap();
                let trailer = std::str::from_utf8(&bytes).unwrap().lines().last().unwrap();
                assert_eq!(
                    serde_json::from_str::<Value>(trailer).unwrap()["type"],
                    "trailer"
                );
            }
        }
        let no_auth = Shared::new(
            owner.clone(),
            state.hub.clone(),
            Auth::disabled(),
            ServerConfig {
                listen: state.config.listen,
                extra_hosts: vec!["tail.test".into()],
                debug: false,
                data_dir: Default::default(),
                config_dir: Default::default(),
            },
        );
        let no_auth_router = crate::server::router(no_auth);
        for (router, cookie) in [
            (&authenticated_router, Some(cookie.as_str())),
            (&no_auth_router, None),
        ] {
            for (host, peer, mode, expected) in [
                (
                    "127.0.0.1:8751",
                    "127.0.0.1:50000",
                    "navigate",
                    StatusCode::OK,
                ),
                (
                    "127.0.0.1:8751",
                    "192.0.2.1:50000",
                    "navigate",
                    StatusCode::FORBIDDEN,
                ),
                (
                    "127.0.0.1:8751",
                    "127.0.0.1:50000",
                    "cors",
                    StatusCode::FORBIDDEN,
                ),
            ] {
                let mut request = axum::http::Request::get(
                    "/file-link?instance=instance&epoch=epoch&thread_id=thread",
                )
                .header(header::HOST, host)
                .header("sec-fetch-site", "none")
                .header("sec-fetch-mode", mode)
                .extension(ConnectInfo(peer.parse::<SocketAddr>().unwrap()));
                if let Some(cookie) = cookie {
                    request = request.header(header::COOKIE, cookie);
                }
                let response = router
                    .clone()
                    .oneshot(request.body(Body::empty()).unwrap())
                    .await
                    .unwrap();
                assert_eq!(response.status(), expected);
                assert_eq!(
                    response.headers().contains_key(header::CONTENT_DISPOSITION),
                    expected == StatusCode::OK
                );
                if expected == StatusCode::OK {
                    let bytes = axum::body::to_bytes(response.into_body(), 4096)
                        .await
                        .unwrap();
                    let trailer = std::str::from_utf8(&bytes).unwrap().lines().last().unwrap();
                    assert_eq!(
                        serde_json::from_str::<Value>(trailer).unwrap()["type"],
                        "trailer"
                    );
                }
            }
        }
        for (host, origin, site, expected) in [
            (
                "127.0.0.1:8751",
                "http://127.0.0.1:8751",
                "same-origin",
                StatusCode::OK,
            ),
            (
                "127.0.0.1:8751",
                "https://other.test",
                "cross-site",
                StatusCode::FORBIDDEN,
            ),
            (
                "tail.test",
                "https://tail.test",
                "same-origin",
                StatusCode::OK,
            ),
            (
                "tail.test",
                "https://other.test",
                "cross-site",
                StatusCode::FORBIDDEN,
            ),
            (
                "unknown.test",
                "https://unknown.test",
                "same-origin",
                StatusCode::FORBIDDEN,
            ),
        ] {
            for picker in [false, true] {
                let req = if picker {
                    axum::http::Request::post("/thread-export")
                        .header(header::ORIGIN, origin)
                        .header(header::CONTENT_TYPE, "application/json")
                } else {
                    axum::http::Request::get(
                        "/file-link?instance=instance&epoch=epoch&thread_id=thread",
                    )
                    .header("sec-fetch-mode", "navigate")
                };
                let mut req = req
                    .header(header::HOST, host)
                    .header("sec-fetch-site", site)
                    .body(if picker {
                        Body::from(
                            r#"{"instance":"instance","epoch":"epoch","thread_id":"thread"}"#,
                        )
                    } else {
                        Body::empty()
                    })
                    .unwrap();
                req.extensions_mut().insert(ConnectInfo(
                    "127.0.0.1:50000".parse::<SocketAddr>().unwrap(),
                ));
                let response = no_auth_router.clone().oneshot(req).await.unwrap();
                assert_eq!(
                    response.status(),
                    expected,
                    "host={host}, site={site}, picker={picker}"
                );
                assert_eq!(
                    response.headers().contains_key(header::CONTENT_DISPOSITION),
                    !picker && expected == StatusCode::OK
                );
                if expected == StatusCode::OK {
                    let bytes = axum::body::to_bytes(response.into_body(), 4096)
                        .await
                        .unwrap();
                    let trailer = std::str::from_utf8(&bytes).unwrap().lines().last().unwrap();
                    assert_eq!(
                        serde_json::from_str::<Value>(trailer).unwrap()["type"],
                        "trailer"
                    );
                }
            }
        }
        let router = crate::server::router(state);
        let wrong_origin = axum::http::Request::builder()
            .method("POST")
            .uri("/thread-export")
            .header(header::HOST, &headers[header::HOST])
            .header(header::COOKIE, &headers[header::COOKIE])
            .header(header::ORIGIN, "https://other.test")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                r#"{"instance":"instance","epoch":"epoch","thread_id":"thread"}"#,
            ))
            .unwrap();
        assert_eq!(
            router.clone().oneshot(wrong_origin).await.unwrap().status(),
            StatusCode::FORBIDDEN
        );
        let download = |method, site: &str, mode: &str, epoch: &str| {
            axum::http::Request::builder()
                .method(method)
                .uri(format!(
                    "/file-link?instance=instance&epoch={epoch}&thread_id=thread"
                ))
                .header(header::HOST, &headers[header::HOST])
                .header(header::COOKIE, &headers[header::COOKIE])
                .header("sec-fetch-site", site)
                .header("sec-fetch-mode", mode)
                .body(Body::empty())
                .unwrap()
        };
        use axum::http::Method;
        for (method, site, mode, epoch, expected) in [
            (
                Method::GET,
                "cross-site",
                "navigate",
                "epoch",
                StatusCode::FORBIDDEN,
            ),
            (
                Method::GET,
                "same-origin",
                "cors",
                "epoch",
                StatusCode::FORBIDDEN,
            ),
            (
                Method::HEAD,
                "same-origin",
                "navigate",
                "epoch",
                StatusCode::METHOD_NOT_ALLOWED,
            ),
            (
                Method::GET,
                "same-origin",
                "navigate",
                "retired",
                StatusCode::CONFLICT,
            ),
        ] {
            let response = router
                .clone()
                .oneshot(download(method, site, mode, epoch))
                .await
                .unwrap();
            assert_eq!(response.status(), expected);
            assert!(!response.headers().contains_key(header::CONTENT_DISPOSITION));
        }
        let get = || download(Method::GET, "same-origin", "navigate", "epoch");
        let response = router.clone().oneshot(get()).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert!(
            response.headers()[header::CONTENT_DISPOSITION]
                .to_str()
                .unwrap()
                .starts_with("attachment;")
        );
        assert!(
            axum::body::to_bytes(response.into_body(), 4096)
                .await
                .is_ok()
        );
        owner.refuse_next.store(true, Ordering::Relaxed);
        let refused = router.oneshot(get()).await.unwrap();
        assert!(
            axum::body::to_bytes(refused.into_body(), 4096)
                .await
                .is_err()
        );
    }
}
