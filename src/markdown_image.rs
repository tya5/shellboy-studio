//! Same-origin raster images: a Markdown target bound by Conversation, or the file of a saved
//! image attachment at the path in Core's exact row for it (Studio #623). One read serves both.
use crate::{
    artifact_content::{ReadFileError, local_path, open_regular},
    envelope::OwnerState,
    local_browser::{RequestKind, admit},
    owner::Owner,
    page_reads::PAGE_READ,
    server::AppState,
};
use axum::{
    Extension,
    extract::{ConnectInfo, Path as RoutePath, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use shellboy::protocol::{AttachmentListArgs, Command, ErrorCode, PROTOCOL_VERSION};
use std::{
    net::SocketAddr,
    path::{Path, PathBuf},
};
use tokio::time::{Instant, timeout_at};

struct Selection {
    instance: String,
    epoch: String,
}

fn selected<O: Owner>(state: &AppState<O>, q: &Selection) -> bool {
    matches!(state.hub.owner_state(), OwnerState::Connected { info }
        if info.instance_id.as_deref() == Some(&q.instance)
        && info.operation_epoch.as_deref() == Some(&q.epoch))
}

async fn read(
    given: &Path,
    selected: impl Fn() -> bool,
    reader: impl for<'a> AsyncFnOnce(&'a Path) -> Result<Vec<u8>, StatusCode>,
) -> Result<(&'static str, Vec<u8>), StatusCode> {
    let format = given
        .extension()
        .and_then(|extension| extension.to_str())
        .and_then(|extension| {
            RASTER_FORMATS.iter().find(|format| {
                format
                    .suffixes
                    .iter()
                    .any(|suffix| extension.eq_ignore_ascii_case(suffix))
            })
        })
        .ok_or(StatusCode::UNSUPPORTED_MEDIA_TYPE)?;
    let bytes = reader(given).await?;
    if !(format.matches)(&bytes) {
        return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }
    if !selected() {
        return Err(StatusCode::CONFLICT);
    }
    Ok((format.mime, bytes))
}

pub(crate) async fn read_local_file(path: &Path) -> Result<Vec<u8>, StatusCode> {
    let file_error = |error| match error {
        ReadFileError::Missing => StatusCode::NOT_FOUND,
        ReadFileError::Permission | ReadFileError::Refused => StatusCode::FORBIDDEN,
        ReadFileError::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
    };
    let file = open_regular(path, None).await.map_err(file_error)?;
    file.read_buffered().await.map_err(file_error)
}

struct RasterFormat {
    suffixes: &'static [&'static str],
    mime: &'static str,
    matches: fn(&[u8]) -> bool,
}

const RASTER_FORMATS: &[RasterFormat] = &[
    RasterFormat {
        suffixes: &["png"],
        mime: "image/png",
        matches: |bytes| bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
    },
    RasterFormat {
        suffixes: &["jpg", "jpeg"],
        mime: "image/jpeg",
        matches: |bytes| bytes.starts_with(b"\xff\xd8\xff"),
    },
    RasterFormat {
        suffixes: &["gif"],
        mime: "image/gif",
        matches: |bytes| bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
    },
    RasterFormat {
        suffixes: &["webp"],
        mime: "image/webp",
        matches: |bytes| bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
    },
];

/// Both routes: a local owner, the browser admission of `local_browser`, the selected owner
/// before and after the read, and one bound on time for the wait for a global permit and the read.
async fn serve<O: Owner>(
    state: &AppState<O>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: &HeaderMap,
    q: &Selection,
    valid: bool,
    target: impl AsyncFnOnce() -> Result<PathBuf, StatusCode>,
) -> Response {
    let safe_headers = [
        (header::CACHE_CONTROL, "no-store"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "no-referrer"),
        (
            header::HeaderName::from_static("cross-origin-resource-policy"),
            "same-origin",
        ),
    ];
    if !state.owner.is_local_ipc()
        || admit(
            state,
            peer.map(|Extension(ConnectInfo(peer))| peer),
            headers,
            RequestKind::Read,
        )
        .is_none()
    {
        return (StatusCode::FORBIDDEN, safe_headers).into_response();
    }
    if !valid || q.instance.is_empty() || q.epoch.is_empty() {
        return (StatusCode::BAD_REQUEST, safe_headers).into_response();
    }
    let until = Instant::now() + PAGE_READ;
    let _permit = match state.page_reads.permit(until).await {
        Ok(permit) => permit,
        Err(status) => return (status, safe_headers).into_response(),
    };
    let read = async {
        if !selected(state, q) {
            return Err(StatusCode::CONFLICT);
        }
        let path = target().await?;
        read(&path, || selected(state, q), read_local_file).await
    };
    match timeout_at(until, read).await {
        Ok(Ok((mime, bytes))) => {
            (safe_headers, [(header::CONTENT_TYPE, mime)], bytes).into_response()
        }
        Ok(Err(status)) => (status, safe_headers).into_response(),
        Err(_) => (StatusCode::GATEWAY_TIMEOUT, safe_headers).into_response(),
    }
}

pub(crate) async fn image<O: Owner>(
    State(state): State<AppState<O>>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    RoutePath((instance, epoch, path)): RoutePath<(String, String, String)>,
) -> Response {
    let valid = !path.is_empty() && path.len() <= 4096 && !path.chars().any(char::is_control);
    serve(
        &state,
        peer,
        &headers,
        &Selection { instance, epoch },
        valid,
        async || local_path(&path).ok_or(StatusCode::BAD_REQUEST),
    )
    .await
}

/// A saved image attachment, whoever attached it. The page names only the attachment ID; the
/// path is the one in Core's exact row, never one the page sends.
pub(crate) async fn attachment<O: Owner>(
    State(state): State<AppState<O>>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    RoutePath((instance, epoch, thread, attachment)): RoutePath<(String, String, String, String)>,
) -> Response {
    let valid = crate::composer_images::uuid(&attachment) && !thread.is_empty();
    let q = Selection { instance, epoch };
    let instance = q.instance.clone();
    serve(&state, peer, &headers, &q, valid, async || {
        let reply = state
            .owner
            .call_selected(
                &instance,
                Command::AttachmentList(AttachmentListArgs {
                    attachment_ids: Some(vec![attachment.clone()]),
                    thread_id: Some(thread.clone()),
                    limit: 1,
                    cursor: None,
                }),
                None,
                None,
            )
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?;
        if reply.protocol_version != PROTOCOL_VERSION {
            return Err(StatusCode::BAD_GATEWAY);
        }
        if !reply.ok {
            return Err(
                if reply
                    .error
                    .is_some_and(|error| error.code == ErrorCode::ThreadNotFound)
                {
                    StatusCode::NOT_FOUND
                } else {
                    StatusCode::BAD_GATEWAY
                },
            );
        }
        let path = attachment_path(reply.result.as_ref(), &thread, &attachment)?;
        local_path(path).ok_or(StatusCode::BAD_GATEWAY)
    })
    .await
}

// Only an exact, well-formed Core reply can establish absence or unavailability.
fn attachment_path<'a>(
    value: Option<&'a serde_json::Value>,
    thread: &str,
    attachment: &str,
) -> Result<&'a str, StatusCode> {
    let bad = StatusCode::BAD_GATEWAY;
    let items = value
        .and_then(|v| v.get("items"))
        .and_then(|v| v.as_array())
        .ok_or(bad)?;
    let row = match items.as_slice() {
        [] => return Err(StatusCode::NOT_FOUND),
        [row] => row,
        _ => return Err(bad),
    };
    if row.get("attachment_id").and_then(|id| id.as_str()) != Some(attachment)
        || row.get("thread_id").and_then(|id| id.as_str()) != Some(thread)
    {
        return Err(bad);
    }
    if row
        .get("kind")
        .and_then(|value| value.as_str())
        .ok_or(bad)?
        != "image"
    {
        return Err(StatusCode::NOT_FOUND);
    }
    if let Some(reason) = row
        .get("unavailable_reason")
        .filter(|reason| !reason.is_null())
    {
        reason.as_str().ok_or(bad)?;
        return Err(StatusCode::GONE);
    }
    row.get("path").and_then(|value| value.as_str()).ok_or(bad)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";

    /// A bridge without auth whose selected owner is `instance`/`epoch`, with its files in `root`.
    fn selected_state(root: &Path) -> AppState<crate::owner::IpcOwner> {
        use crate::{
            auth::Auth,
            envelope::OwnerEvent,
            hub::{self, Hub},
            owner::IpcOwner,
            server::{ServerConfig, Shared},
        };
        let hub = Hub::new();
        let mut selected = hub::connected(
            Some("instance".into()),
            shellboy::protocol::PROTOCOL_VERSION,
            None,
        );
        let OwnerState::Connected { info } = &mut selected else {
            unreachable!()
        };
        info.operation_epoch = Some("epoch".into());
        hub.apply_events(
            Some((selected, OwnerEvent::Connected)),
            [],
            None,
            vec![],
            Default::default(),
        );
        Shared::new(
            std::sync::Arc::new(IpcOwner::new(root.into())),
            hub,
            Auth::disabled(),
            ServerConfig {
                listen: "127.0.0.1:8751".parse().unwrap(),
                extra_hosts: vec!["tail.test".into()],
                debug: false,
                data_dir: root.into(),
                config_dir: root.into(),
            },
        )
    }

    fn image_url(file: &Path) -> String {
        let path = file
            .to_str()
            .unwrap()
            .bytes()
            .map(|byte| format!("%{byte:02X}"))
            .collect::<String>();
        format!("/markdown-image/instance/epoch/{path}")
    }

    fn page_get(url: &str) -> axum::http::Request<axum::body::Body> {
        axum::http::Request::get(url)
            .header(header::HOST, "tail.test")
            .header("sec-fetch-site", "same-origin")
            .body(axum::body::Body::empty())
            .unwrap()
    }

    #[tokio::test]
    async fn files_a_page_loads_while_every_permit_is_taken_all_arrive() {
        use futures_util::{FutureExt, future::join_all};
        use tower::ServiceExt;
        let root = crate::startup_attempt::ProgressTestDir::new();
        let state = selected_state(root.path());
        let layouts = root.path().join("studio/layouts");
        std::fs::create_dir_all(&layouts).unwrap();
        std::fs::write(layouts.join("ten.json"), "{}").unwrap();
        let mut urls = vec!["/layout-files".to_owned(), "/layout-files/ten".to_owned()];
        for i in 0..10 {
            let file = root.path().join(format!("chart-{i}.png"));
            std::fs::write(&file, PNG).unwrap();
            urls.push(image_url(&file));
        }
        let router = crate::server::router(state.clone());
        let permits = u32::try_from(crate::server::GLOBAL_CALLS).unwrap();
        let taken = state.global.try_acquire_many(permits).unwrap();
        let mut loads: Vec<_> = urls
            .iter()
            .map(|url| Box::pin(router.clone().oneshot(page_get(url))))
            .collect();
        for (load, url) in loads.iter_mut().zip(&urls) {
            assert!(
                load.as_mut().now_or_never().is_none(),
                "{url} must wait, not answer"
            );
        }
        drop(taken);
        for (response, url) in join_all(loads).await.into_iter().zip(&urls) {
            assert_eq!(response.unwrap().status(), StatusCode::OK, "{url}");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn an_image_spends_its_wait_and_its_read_from_one_time_limit() {
        use tower::ServiceExt;
        let root = crate::startup_attempt::ProgressTestDir::new();
        let state = selected_state(root.path());
        let router = crate::server::router(state.clone());
        let permits = u32::try_from(crate::server::GLOBAL_CALLS).unwrap();
        let _taken = state.global.try_acquire_many(permits).unwrap();
        let from = Instant::now();
        let response = router
            .oneshot(page_get(&image_url(&root.path().join("chart.png"))))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::GATEWAY_TIMEOUT);
        assert_eq!(from.elapsed(), PAGE_READ);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    }

    #[tokio::test]
    async fn no_auth_raster_reads_on_an_allowed_remote_host_use_the_shared_fetch_policy() {
        use tower::ServiceExt;
        let root = crate::startup_attempt::ProgressTestDir::new();
        let file = root.path().join("chart.png");
        std::fs::write(&file, PNG).unwrap();
        let router = crate::server::router(selected_state(root.path()));
        let url = image_url(&file);
        for (host, sites, origin, expected) in [
            ("tail.test", &["same-origin"][..], None, StatusCode::OK),
            ("tail.test", &["none"][..], None, StatusCode::OK),
            ("tail.test", &[][..], None, StatusCode::OK),
            (
                "tail.test",
                &["cross-site"][..],
                None,
                StatusCode::FORBIDDEN,
            ),
            (
                "tail.test",
                &["same-origin", "same-origin"][..],
                None,
                StatusCode::FORBIDDEN,
            ),
            (
                "tail.test",
                &["same-origin"][..],
                Some("https://other.test"),
                StatusCode::FORBIDDEN,
            ),
            (
                "unknown.test",
                &["same-origin"][..],
                None,
                StatusCode::FORBIDDEN,
            ),
        ] {
            let mut request = axum::http::Request::get(&url).header(header::HOST, host);
            for site in sites {
                request = request.header("sec-fetch-site", *site);
            }
            if let Some(origin) = origin {
                request = request.header(header::ORIGIN, origin);
            }
            let response = router
                .clone()
                .oneshot(request.body(axum::body::Body::empty()).unwrap())
                .await
                .unwrap();
            assert_eq!(response.status(), expected);
            if expected == StatusCode::OK {
                assert_eq!(
                    axum::body::to_bytes(response.into_body(), 1024)
                        .await
                        .unwrap()
                        .as_ref(),
                    PNG
                );
            }
        }
    }

    #[tokio::test]
    async fn replaced_owner_cannot_publish_completed_image_bytes() {
        use std::cell::Cell;
        let path = std::env::temp_dir().join("chart.png");
        let current = Cell::new("old.0");
        let result = read(
            &path,
            || current.get() == "old.0",
            async |qualified| {
                assert_eq!(qualified, path);
                current.set("replacement.0");
                Ok(b"\x89PNG\r\n\x1a\n".to_vec())
            },
        )
        .await;
        assert_eq!(result, Err(StatusCode::CONFLICT));
    }

    #[tokio::test]
    async fn admits_only_supported_suffixes_with_matching_signatures() {
        let query = |name: &str| std::env::temp_dir().join(name);
        for (name, bytes, mime) in [
            ("test.PNG", b"\x89PNG\r\n\x1a\n".as_slice(), "image/png"),
            ("test.jpg", b"\xff\xd8\xff".as_slice(), "image/jpeg"),
            ("test.jpeg", b"\xff\xd8\xff".as_slice(), "image/jpeg"),
            ("test.gif", b"GIF87a".as_slice(), "image/gif"),
            ("test.gif", b"GIF89a".as_slice(), "image/gif"),
            ("test.webp", b"RIFF....WEBP".as_slice(), "image/webp"),
        ] {
            assert_eq!(
                read(&query(name), || true, async |_| Ok(bytes.to_vec())).await,
                Ok((mime, bytes.to_vec()))
            );
        }
        assert_eq!(
            read(
                &query("test.png"),
                || true,
                async |_| Ok(b"GIF89a".to_vec())
            )
            .await,
            Err(StatusCode::UNSUPPORTED_MEDIA_TYPE),
        );
        assert_eq!(
            read(
                &query("test.svg"),
                || true,
                async |_| panic!("unsupported suffix must not read")
            )
            .await,
            Err(StatusCode::UNSUPPORTED_MEDIA_TYPE),
        );
    }

    /// Core's answer to the exact attachment lookup, as `attachment.list` gives it.
    struct AttachmentOwner(
        std::sync::Mutex<(
            Result<serde_json::Value, shellboy::protocol::ApiError>,
            usize,
        )>,
    );

    const ATTACHMENT: &str = "8dffbb55-2235-4dc5-a218-a74662208f35";

    impl Owner for AttachmentOwner {
        fn is_local_ipc(&self) -> bool {
            true
        }

        async fn call_selected(
            &self,
            instance: &str,
            command: Command,
            _: Option<String>,
            _: Option<&mut (dyn FnMut(&str) + Send)>,
        ) -> Result<shellboy::protocol::Response<serde_json::Value>, shellboy::protocol::ApiError>
        {
            assert_eq!(instance, "instance");
            let Command::AttachmentList(args) = command else {
                panic!("the image must come from an exact attachment lookup");
            };
            assert_eq!(args.thread_id.as_deref(), Some("lead"));
            assert_eq!(args.attachment_ids, Some(vec![ATTACHMENT.into()]));
            assert_eq!(args.limit, 1);
            let mut answer = self.0.lock().unwrap();
            answer.1 += 1;
            // Core refuses in its reply, not by a failed transport.
            Ok(match answer.0.clone() {
                Ok(result) => shellboy::protocol::Response::success("attachment", result),
                Err(error) => shellboy::protocol::Response::failure("attachment", error),
            })
        }

        async fn call(
            &self,
            _: Command,
            _: Option<String>,
            _: Option<shellboy::protocol::Origin>,
        ) -> Result<shellboy::protocol::Response<serde_json::Value>, shellboy::protocol::ApiError>
        {
            panic!("the image must ask the selected owner");
        }
    }

    #[tokio::test]
    async fn a_saved_image_shows_from_the_path_in_cores_row_whoever_attached_it() {
        use crate::{
            auth::Auth,
            envelope::OwnerEvent,
            hub::{self, Hub},
            server::{ServerConfig, Shared},
        };
        use serde_json::json;
        use std::sync::Arc;
        use tower::ServiceExt;
        let root = crate::startup_attempt::ProgressTestDir::new();
        // A model attaches a file where it is (`shellboy attachment add --path`): Core's row
        // is not managed and the path is any folder, here one with a space.
        let folder = root.path().join("work dir");
        std::fs::create_dir(&folder).unwrap();
        let file = folder.join("Chart.PNG");
        let bytes = b"\x89PNG\r\n\x1a\n....";
        std::fs::write(&file, bytes).unwrap();
        let row = |path: &Path| {
            json!({"items":[{"attachment_id":ATTACHMENT,"thread_id":"lead","kind":"image",
                "managed":false,"path":path,"unavailable_reason":null}]})
        };
        let owner = Arc::new(AttachmentOwner(std::sync::Mutex::new((Ok(row(&file)), 0))));
        let hub = Hub::new();
        let mut selected = hub::connected(Some("instance".into()), PROTOCOL_VERSION, None);
        let OwnerState::Connected { info } = &mut selected else {
            unreachable!()
        };
        info.operation_epoch = Some("epoch".into());
        hub.apply_events(
            Some((selected, OwnerEvent::Connected)),
            [],
            None,
            vec![],
            Default::default(),
        );
        let state = Shared::new(
            owner.clone(),
            hub,
            Auth::disabled(),
            ServerConfig {
                listen: "127.0.0.1:8751".parse().unwrap(),
                extra_hosts: Vec::new(),
                debug: false,
                data_dir: root.path().into(),
                config_dir: root.path().into(),
            },
        );
        let router = crate::server::router(state);
        let get = |attachment: &str, site: &str| {
            let request = axum::http::Request::get(format!(
                "/attachment-image/instance/epoch/lead/{attachment}"
            ))
            .header(header::HOST, "127.0.0.1:8751")
            .header("sec-fetch-site", site)
            .body(axum::body::Body::empty())
            .unwrap();
            router.clone().oneshot(request)
        };
        let answer = |value| owner.0.lock().unwrap().0 = value;
        // Core reports the path as it registered it; on Windows a canonical one is `\\?\C:\...`.
        for reported in [file.clone(), std::fs::canonicalize(&file).unwrap()] {
            answer(Ok(row(&reported)));
            let response = get(ATTACHMENT, "same-origin").await.unwrap();
            assert_eq!(response.status(), StatusCode::OK, "{reported:?}");
            assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
            assert_eq!(
                axum::body::to_bytes(response.into_body(), 1024)
                    .await
                    .unwrap()
                    .as_ref(),
                bytes
            );
        }
        // The same admission as a Markdown image.
        assert_eq!(
            get(ATTACHMENT, "cross-site").await.unwrap().status(),
            StatusCode::FORBIDDEN
        );
        // The page names only an attachment ID: a path in its place is refused before Core is asked.
        let calls = owner.0.lock().unwrap().1;
        let encoded = file
            .to_str()
            .unwrap()
            .bytes()
            .map(|byte| format!("%{byte:02X}"))
            .collect::<String>();
        assert_eq!(
            get(&encoded, "same-origin").await.unwrap().status(),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(owner.0.lock().unwrap().1, calls);
        // Everything else gives the caption: no file, a refused format, Core's reason, no row.
        let renamed = folder.join("chart.svg");
        std::fs::write(&renamed, bytes).unwrap();
        let mut kind = row(&file);
        kind["items"][0]["kind"] = json!("file");
        let mut unavailable = row(&file);
        unavailable["items"][0]["unavailable_reason"] = json!("missing");
        for (value, status) in [
            (Ok(row(&renamed)), StatusCode::UNSUPPORTED_MEDIA_TYPE),
            (Ok(kind), StatusCode::NOT_FOUND),
            (Ok(unavailable), StatusCode::GONE),
            (Ok(json!({"items":[]})), StatusCode::NOT_FOUND),
            (
                Err(shellboy::protocol::ApiError::new(
                    ErrorCode::ThreadNotFound,
                    "gone",
                )),
                StatusCode::NOT_FOUND,
            ),
            (
                Err(shellboy::protocol::ApiError::new(
                    ErrorCode::IoFailed,
                    "busy",
                )),
                StatusCode::BAD_GATEWAY,
            ),
        ] {
            answer(value);
            assert_eq!(
                get(ATTACHMENT, "same-origin").await.unwrap().status(),
                status
            );
        }
        answer(Ok(row(&file)));
        std::fs::remove_file(&file).unwrap();
        assert_eq!(
            get(ATTACHMENT, "same-origin").await.unwrap().status(),
            StatusCode::NOT_FOUND
        );
    }
}
