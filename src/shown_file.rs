//! The files a Thread shows, for the page to draw or to save (Studio #769). A file is found three
//! ways: a Markdown target bound by Conversation, a saved image attachment and an artifact version,
//! the last two at the path in Core's exact row (Studio #623). One read serves all of them.
use crate::{
    artifact_content::{OpenFile, ReadFileError, local_path, mime_type, open_regular, resolve_at},
    envelope::OwnerState,
    local_browser::{RequestKind, admit},
    owner::Owner,
    page_reads::PAGE_READ,
    server::AppState,
};
use axum::{
    Extension,
    body::Body,
    extract::{ConnectInfo, Path as RoutePath, RawQuery, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use futures_util::StreamExt;
use shellboy::protocol::{AttachmentListArgs, Command, ErrorCode, PROTOCOL_VERSION};
use std::{
    net::SocketAddr,
    path::{Path, PathBuf},
};
use tokio::time::{Instant, timeout_at};
use tokio_util::sync::CancellationToken;

/// Files one bridge streams to browsers' downloads at once. A person can pause one for hours, so the
/// stream holds a place of its own and none of the page's shared permits. The place is free again at
/// the last byte, when the browser cancels, or with the bridge; a Core restart does not cut a file
/// that was admitted and is open.
pub(crate) const MAX_DOWNLOADS: usize = 16;

struct Selection {
    instance: String,
    epoch: String,
}

fn selected<O: Owner>(state: &AppState<O>, q: &Selection) -> bool {
    matches!(state.hub.owner_state(), OwnerState::Connected { info }
        if info.instance_id.as_deref() == Some(&q.instance)
        && info.operation_epoch.as_deref() == Some(&q.epoch))
}

/// The most one answer gives of a film or a sound. The browser asks again from where it stands, so a
/// paused player holds no permit and no open file, at most one such answer it has not read.
const PIECE: u64 = 2 * 1024 * 1024;

/// The first bytes that tell a film's or a sound's type.
const SIGNATURE: u64 = 64;

/// What a request names, and the one type its name or Core's row gives it. Nothing else is ever shown
/// inline, and a type only when the bytes are that type (Studio #769).
struct Found {
    path: PathBuf,
    format: Option<&'static Format>,
}

impl From<PathBuf> for Found {
    fn from(path: PathBuf) -> Self {
        let format = suffix_format(&path);
        Self { path, format }
    }
}

async fn read(
    found: &Found,
    selected: impl Fn() -> bool,
    reader: impl for<'a> AsyncFnOnce(&'a Path) -> Result<Vec<u8>, StatusCode>,
) -> Result<(&'static str, Vec<u8>), StatusCode> {
    let format = found.format.ok_or(StatusCode::UNSUPPORTED_MEDIA_TYPE)?;
    let bytes = reader(&found.path).await?;
    if !(format.matches)(&bytes) {
        return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }
    if !selected() {
        return Err(StatusCode::CONFLICT);
    }
    Ok((format.mimes[0], bytes))
}

/// The piece of a film or a sound a `Range` names, or why there is none: a player always names one.
fn piece(range: Option<&HeaderValue>, len: u64) -> Option<(u64, u64)> {
    let (first, last) = range?
        .to_str()
        .ok()?
        .strip_prefix("bytes=")?
        .split_once('-')?;
    let (start, end) = match (first, last) {
        ("", last) => (len.saturating_sub(last.parse().ok()?), len),
        (first, "") => (first.parse().ok()?, len),
        (first, last) => (
            first.parse().ok()?,
            last.parse::<u64>().ok()?.checked_add(1)?,
        ),
    };
    let size = end.min(len).checked_sub(start)?.min(PIECE);
    (size > 0).then_some((start, size))
}

/// One piece of a film or a sound, read whole before the answer starts.
async fn read_piece(
    found: &Found,
    format: &Format,
    range: Option<&HeaderValue>,
    selected: impl Fn() -> bool,
) -> Result<Response, StatusCode> {
    let mut file = open_regular(&found.path, None).await.map_err(file_error)?;
    let len = file.len();
    let head = file.read_at(0, len.min(SIGNATURE)).await;
    if !(format.matches)(&head.map_err(file_error)?) {
        return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }
    let Some((start, size)) = piece(range, len) else {
        let whole = [(header::CONTENT_RANGE, format!("bytes */{len}"))];
        return Ok((StatusCode::RANGE_NOT_SATISFIABLE, whole).into_response());
    };
    let bytes = file.read_at(start, size).await.map_err(file_error)?;
    if !selected() {
        return Err(StatusCode::CONFLICT);
    }
    let given = format!("bytes {start}-{}/{len}", start + size - 1);
    let headers = [
        (header::CONTENT_TYPE, format.mimes[0].to_owned()),
        (header::CONTENT_RANGE, given),
    ];
    Ok((StatusCode::PARTIAL_CONTENT, headers, bytes).into_response())
}

fn file_error(error: ReadFileError) -> StatusCode {
    match error {
        ReadFileError::Missing => StatusCode::NOT_FOUND,
        ReadFileError::Permission => StatusCode::FORBIDDEN,
        // A folder, a device or a link out of the local disks: there is no file to give.
        ReadFileError::Refused => StatusCode::UNPROCESSABLE_ENTITY,
        ReadFileError::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
    }
}

async fn read_image(path: &Path) -> Result<Vec<u8>, StatusCode> {
    let file = open_regular(path, None).await.map_err(file_error)?;
    file.read_buffered().await.map_err(file_error)
}

/// A file as the browser's own download: streamed from the disk under its name, so its size is no
/// matter. `hold` is charged until the last byte; the bridge's end cuts the stream.
pub(crate) fn attachment(
    file: OpenFile,
    name: &str,
    hold: impl Send + 'static,
    cancel: CancellationToken,
) -> Response {
    let len = file.len();
    let body = Body::from_stream(
        file.stream()
            .map(move |chunk| {
                let _hold = &hold;
                chunk
            })
            .take_until(cancel.cancelled_owned()),
    );
    attach(
        (
            [
                (
                    header::CONTENT_TYPE,
                    HeaderValue::from_static("application/octet-stream"),
                ),
                (header::CONTENT_LENGTH, HeaderValue::from(len)),
                (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
                (
                    header::X_CONTENT_TYPE_OPTIONS,
                    HeaderValue::from_static("nosniff"),
                ),
            ],
            body,
        )
            .into_response(),
        name,
    )
}

pub(crate) fn attach(mut response: Response, name: &str) -> Response {
    let encoded: String = url::form_urlencoded::byte_serialize(name.as_bytes())
        .collect::<String>()
        .replace('+', "%20");
    let value = format!("attachment; filename=\"download\"; filename*=UTF-8''{encoded}");
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        value.parse().expect("encoded attachment name"),
    );
    response
}

struct Format {
    suffixes: &'static [&'static str],
    /// The names an artifact may carry for it. The first one is the answer's own type.
    mimes: &'static [&'static str],
    /// A film or a sound: the browser's player reads it in pieces.
    player: bool,
    matches: fn(&[u8]) -> bool,
}

/// The one list of what the page shows; `MediaFrame/kind.ts` draws a frame for each of them.
const FORMATS: &[Format] = &[
    Format {
        suffixes: &["png"],
        mimes: &["image/png"],
        player: false,
        matches: |bytes| bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
    },
    Format {
        suffixes: &["jpg", "jpeg"],
        mimes: &["image/jpeg"],
        player: false,
        matches: |bytes| bytes.starts_with(b"\xff\xd8\xff"),
    },
    Format {
        suffixes: &["gif"],
        mimes: &["image/gif"],
        player: false,
        matches: |bytes| bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
    },
    Format {
        suffixes: &["webp"],
        mimes: &["image/webp"],
        player: false,
        matches: |bytes| bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
    },
    Format {
        suffixes: &["mp4", "m4v"],
        mimes: &["video/mp4", "video/x-m4v"],
        player: true,
        matches: |bytes| bytes.get(4..8) == Some(b"ftyp"),
    },
    Format {
        suffixes: &["mov"],
        mimes: &["video/quicktime"],
        player: true,
        matches: |bytes| {
            [b"ftyp", b"moov", b"mdat", b"wide", b"free"]
                .iter()
                .any(|atom| bytes.get(4..8) == Some(atom.as_slice()))
        },
    },
    Format {
        suffixes: &["webm"],
        mimes: &["video/webm"],
        player: true,
        matches: |bytes| {
            bytes.starts_with(b"\x1a\x45\xdf\xa3") && bytes.windows(4).any(|part| part == b"webm")
        },
    },
    Format {
        suffixes: &["mp3"],
        mimes: &["audio/mpeg", "audio/mp3"],
        player: true,
        matches: |bytes| {
            bytes.starts_with(b"ID3")
                || matches!(bytes, [0xff, second, ..] if second & 0xe0 == 0xe0 && second & 0x06 != 0)
        },
    },
    Format {
        suffixes: &["m4a"],
        mimes: &["audio/mp4", "audio/x-m4a", "audio/m4a"],
        player: true,
        matches: |bytes| bytes.get(4..8) == Some(b"ftyp"),
    },
    Format {
        suffixes: &["wav"],
        mimes: &["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"],
        player: true,
        matches: |bytes| bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WAVE"),
    },
    Format {
        suffixes: &["ogg", "oga", "opus"],
        mimes: &["audio/ogg", "audio/opus"],
        player: true,
        matches: |bytes| bytes.starts_with(b"OggS"),
    },
    Format {
        suffixes: &["flac"],
        mimes: &["audio/flac", "audio/x-flac"],
        player: true,
        matches: |bytes| bytes.starts_with(b"fLaC"),
    },
    Format {
        suffixes: &["aac"],
        mimes: &["audio/aac", "audio/x-aac"],
        player: true,
        matches: |bytes| matches!(bytes, [0xff, second, ..] if second & 0xf6 == 0xf0),
    },
];

fn suffix_format(path: &Path) -> Option<&'static Format> {
    let extension = path.extension()?.to_str()?;
    FORMATS.iter().find(|format| {
        format
            .suffixes
            .iter()
            .any(|suffix| extension.eq_ignore_ascii_case(suffix))
    })
}

/// What the browser asked for.
enum Want {
    /// The image to draw, or the piece of a film or a sound that its `Range` names.
    Show,
    /// `?save`: the file as a download.
    Save,
    /// A `HEAD` of `?save`: whether the file can be taken now. It takes no download's place.
    Check,
}

struct Ask {
    headers: HeaderMap,
    peer: Option<SocketAddr>,
    want: Want,
    admission: RequestKind,
}

impl Ask {
    fn new(
        peer: Option<Extension<ConnectInfo<SocketAddr>>>,
        method: &Method,
        headers: HeaderMap,
        query: Option<&str>,
    ) -> Self {
        let want = match (query, method) {
            (Some("save"), &Method::HEAD) => Want::Check,
            (Some("save"), _) => Want::Save,
            _ => Want::Show,
        };
        Self {
            headers,
            peer: peer.map(|Extension(ConnectInfo(peer))| peer),
            // The browser navigates to a download, as it does to a Thread export.
            admission: match want {
                Want::Save => RequestKind::Navigation,
                Want::Show | Want::Check => RequestKind::Read,
            },
            want,
        }
    }
}

/// Every route: a local owner, the browser admission of `local_browser`, the selected owner
/// before and after the read, and one bound on time for the wait for a global permit and the read.
async fn serve<O: Owner>(
    state: &AppState<O>,
    ask: Ask,
    q: &Selection,
    valid: bool,
    target: impl AsyncFnOnce() -> Result<Found, StatusCode>,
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
    if !state.owner.is_local_ipc() || admit(state, ask.peer, &ask.headers, ask.admission).is_none()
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
        // A lookup that failed while the owner changed says nothing about the file.
        let found = target().await.map_err(|status| {
            if selected(state, q) {
                status
            } else {
                StatusCode::CONFLICT
            }
        })?;
        match ask.want {
            Want::Check if state.downloads.available_permits() == 0 => {
                Err(StatusCode::SERVICE_UNAVAILABLE)
            }
            Want::Check => take(state, q, &found.path)
                .await
                .map(|_| StatusCode::OK.into_response()),
            Want::Save => save(state, q, &found.path).await,
            Want::Show => match found.format.filter(|format| format.player) {
                Some(format) => {
                    let range = ask.headers.get(header::RANGE);
                    read_piece(&found, format, range, || selected(state, q)).await
                }
                None => read(&found, || selected(state, q), read_image)
                    .await
                    .map(|(mime, bytes)| ([(header::CONTENT_TYPE, mime)], bytes).into_response()),
            },
        }
    };
    match timeout_at(until, read).await {
        Ok(Ok(response)) => (safe_headers, response).into_response(),
        Ok(Err(status)) => (status, safe_headers).into_response(),
        Err(_) => (StatusCode::GATEWAY_TIMEOUT, safe_headers).into_response(),
    }
}

/// The file a download gives, and its name.
async fn take<'a, O: Owner>(
    state: &AppState<O>,
    q: &Selection,
    path: &'a Path,
) -> Result<(OpenFile, &'a str), StatusCode> {
    let file = open_regular(path, None).await.map_err(file_error)?;
    if !selected(state, q) {
        return Err(StatusCode::CONFLICT);
    }
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(StatusCode::UNPROCESSABLE_ENTITY)?;
    Ok((file, name))
}

async fn save<O: Owner>(
    state: &AppState<O>,
    q: &Selection,
    path: &Path,
) -> Result<Response, StatusCode> {
    let place = state
        .downloads
        .clone()
        .try_acquire_owned()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let (file, name) = take(state, q, path).await?;
    Ok(attachment(file, name, place, state.cancel.clone()))
}

/// A file a message names, at the path Conversation bound.
pub(crate) async fn message<O: Owner>(
    State(state): State<AppState<O>>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    method: Method,
    headers: HeaderMap,
    RawQuery(query): RawQuery,
    RoutePath((instance, epoch, path)): RoutePath<(String, String, String)>,
) -> Response {
    let valid = !path.is_empty() && path.len() <= 4096 && !path.chars().any(char::is_control);
    serve(
        &state,
        Ask::new(peer, &method, headers, query.as_deref()),
        &Selection { instance, epoch },
        valid,
        async || {
            local_path(&path)
                .map(Found::from)
                .ok_or(StatusCode::BAD_REQUEST)
        },
    )
    .await
}

/// The file of one artifact version. The page names only the version; the path and the type are the
/// ones in Core's row.
pub(crate) async fn artifact<O: Owner>(
    State(state): State<AppState<O>>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    method: Method,
    headers: HeaderMap,
    RawQuery(query): RawQuery,
    RoutePath((instance, epoch, thread, artifact, version)): RoutePath<(
        String,
        String,
        String,
        String,
        i64,
    )>,
) -> Response {
    let valid = version >= 1 && !thread.is_empty() && !artifact.is_empty();
    let q = Selection { instance, epoch };
    let instance = q.instance.clone();
    let ask = Ask::new(peer, &method, headers, query.as_deref());
    serve(&state, ask, &q, valid, async || {
        let row = resolve_at(
            state.owner.as_ref(),
            &thread,
            &artifact,
            version,
            Some(&instance),
        )
        .await
        .map_err(|error| error.status())?
        .version;
        let mime = mime_type(row.mime.as_deref().unwrap_or_default());
        let format = FORMATS.iter().find(|format| {
            let mut mimes = format.mimes.iter();
            mimes.any(|name| name.eq_ignore_ascii_case(mime))
        });
        let path = local_path(&row.uri).ok_or(StatusCode::UNPROCESSABLE_ENTITY)?;
        Ok(Found { path, format })
    })
    .await
}

/// A saved image attachment, whoever attached it. The page names only the attachment ID; the
/// path is the one in Core's exact row, never one the page sends.
pub(crate) async fn saved_image<O: Owner>(
    State(state): State<AppState<O>>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    method: Method,
    headers: HeaderMap,
    RawQuery(query): RawQuery,
    RoutePath((instance, epoch, thread, attachment)): RoutePath<(String, String, String, String)>,
) -> Response {
    let valid = crate::composer_images::uuid(&attachment) && !thread.is_empty();
    let q = Selection { instance, epoch };
    let instance = q.instance.clone();
    let ask = Ask::new(peer, &method, headers, query.as_deref());
    serve(&state, ask, &q, valid, async || {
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
        local_path(path)
            .map(Found::from)
            .ok_or(StatusCode::BAD_GATEWAY)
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
        format!("/message-file/instance/epoch/{path}")
    }

    fn page_get(url: &str) -> axum::http::Request<axum::body::Body> {
        axum::http::Request::get(url)
            .header(header::HOST, "tail.test")
            .header("sec-fetch-site", "same-origin")
            .body(axum::body::Body::empty())
            .unwrap()
    }

    #[tokio::test]
    async fn images_a_page_loads_while_every_permit_is_taken_all_arrive() {
        use futures_util::{FutureExt, future::join_all};
        use tower::ServiceExt;
        let root = crate::startup_attempt::ProgressTestDir::new();
        let state = selected_state(root.path());
        let mut urls = Vec::new();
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
    async fn an_image_whose_wait_runs_out_answers_as_its_read_does() {
        use tower::ServiceExt;
        let root = crate::startup_attempt::ProgressTestDir::new();
        let state = selected_state(root.path());
        let router = crate::server::router(state.clone());
        let permits = u32::try_from(crate::server::GLOBAL_CALLS).unwrap();
        let _taken = state.global.try_acquire_many(permits).unwrap();
        let response = router
            .oneshot(page_get(&image_url(&root.path().join("chart.png"))))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::GATEWAY_TIMEOUT);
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

    fn ask(method: &str, url: &str, mode: Option<&str>) -> axum::http::Request<axum::body::Body> {
        let mut request = axum::http::Request::builder()
            .method(method)
            .uri(format!("{url}?save"))
            .header(header::HOST, "tail.test")
            .header("sec-fetch-site", "same-origin");
        if let Some(mode) = mode {
            request = request.header("sec-fetch-mode", mode);
        }
        request.body(axum::body::Body::empty()).unwrap()
    }

    #[tokio::test]
    async fn a_file_of_any_kind_and_size_is_saved_from_the_disk_under_its_name() {
        use tower::ServiceExt;
        const LARGE: u64 = 40 * 1024 * 1024;
        let root = crate::startup_attempt::ProgressTestDir::new();
        let file = root.path().join("操作 紹介.zip");
        std::fs::File::create(&file)
            .unwrap()
            .set_len(LARGE)
            .unwrap();
        let router = crate::server::router(selected_state(root.path()));
        let send = |request| router.clone().oneshot(request);
        let url = image_url(&file);

        let asked = send(ask("HEAD", &url, Some("cors"))).await.unwrap();
        assert_eq!(asked.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(asked.into_body(), 1).await.unwrap();
        assert!(bytes.is_empty(), "the question does not carry the file");

        let saved = send(ask("GET", &url, Some("navigate"))).await.unwrap();
        assert_eq!(saved.status(), StatusCode::OK);
        assert_eq!(saved.headers()[header::CONTENT_LENGTH], LARGE.to_string());
        assert_eq!(
            saved.headers()[header::CONTENT_DISPOSITION],
            "attachment; filename=\"download\"; \
             filename*=UTF-8''%E6%93%8D%E4%BD%9C%20%E7%B4%B9%E4%BB%8B.zip"
        );
        let bytes = axum::body::to_bytes(saved.into_body(), usize::MAX).await;
        assert_eq!(bytes.unwrap().len() as u64, LARGE);

        for (request, expected) in [
            (ask("GET", &url, None), StatusCode::FORBIDDEN),
            (ask("GET", &url, Some("cors")), StatusCode::FORBIDDEN),
            (
                ask("HEAD", &image_url(&root.path().join("gone.zip")), None),
                StatusCode::NOT_FOUND,
            ),
            (
                ask("HEAD", &image_url(root.path()), None),
                StatusCode::UNPROCESSABLE_ENTITY,
            ),
        ] {
            let uri = request.uri().clone();
            assert_eq!(send(request).await.unwrap().status(), expected, "{uri}");
        }
    }

    #[tokio::test]
    async fn a_cancelled_download_frees_its_place() {
        use tower::ServiceExt;
        let root = crate::startup_attempt::ProgressTestDir::new();
        let file = root.path().join("film.mp4");
        std::fs::File::create(&file)
            .unwrap()
            .set_len(1024 * 1024 * 1024)
            .unwrap();
        let state = selected_state(root.path());
        let router = crate::server::router(state.clone());
        let save = || {
            let request = ask("GET", &image_url(&file), Some("navigate"));
            async { router.clone().oneshot(request).await.unwrap() }
        };
        let mut open = Vec::new();
        for _ in 0..MAX_DOWNLOADS {
            let mut body = save().await.into_body().into_data_stream();
            assert!(body.next().await.unwrap().is_ok());
            open.push(body);
        }
        assert_eq!(save().await.status(), StatusCode::SERVICE_UNAVAILABLE);
        let check = ask("HEAD", &image_url(&file), None);
        let checked = router.clone().oneshot(check).await.unwrap();
        assert_eq!(checked.status(), StatusCode::SERVICE_UNAVAILABLE);
        open.pop();
        assert_eq!(save().await.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn the_end_of_the_bridge_ends_a_download() {
        use tower::ServiceExt;
        let root = crate::startup_attempt::ProgressTestDir::new();
        let file = root.path().join("film.mp4");
        std::fs::File::create(&file)
            .unwrap()
            .set_len(1024 * 1024 * 1024)
            .unwrap();
        let state = selected_state(root.path());
        let saved = crate::server::router(state.clone())
            .oneshot(ask("GET", &image_url(&file), Some("navigate")))
            .await
            .unwrap();
        let mut body = saved.into_body().into_data_stream();
        assert!(body.next().await.unwrap().is_ok());
        state.cancel.cancel();
        assert!(body.next().await.is_none());
    }

    #[tokio::test]
    async fn replaced_owner_cannot_publish_completed_image_bytes() {
        use std::cell::Cell;
        let path = std::env::temp_dir().join("chart.png");
        let current = Cell::new("old.0");
        let result = read(
            &path.clone().into(),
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
        let query = |name: &str| Found::from(std::env::temp_dir().join(name));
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

    fn part_get(url: &str, range: Option<&str>) -> axum::http::Request<axum::body::Body> {
        let mut request = page_get(url);
        if let Some(range) = range {
            let range = range.parse().unwrap();
            request.headers_mut().insert(header::RANGE, range);
        }
        request
    }

    #[tokio::test]
    async fn a_film_is_given_in_bounded_pieces_that_hold_no_permit() {
        use tower::ServiceExt;
        const LEN: u64 = 2 * PIECE + 100;
        let root = crate::startup_attempt::ProgressTestDir::new();
        let file = root.path().join("操作の紹介.mp4");
        let mut bytes = b"\0\0\0\x18ftypmp42".to_vec();
        bytes.resize(LEN as usize, 7);
        std::fs::write(&file, &bytes).unwrap();
        let state = selected_state(root.path());
        let router = crate::server::router(state.clone());
        let url = image_url(&file);
        let mut held = Vec::new();
        for (range, start, end) in [
            ("bytes=0-", 0, PIECE),
            ("bytes=0-1", 0, 2),
            ("bytes=100-", 100, 100 + PIECE),
            ("bytes=-50", LEN - 50, LEN),
            (&format!("bytes={}-{LEN}", LEN - 7), LEN - 7, LEN),
        ] {
            let request = part_get(&url, Some(range));
            let answer = router.clone().oneshot(request).await.unwrap();
            assert_eq!(answer.status(), StatusCode::PARTIAL_CONTENT, "{range}");
            assert_eq!(answer.headers()[header::CONTENT_TYPE], "video/mp4");
            assert_eq!(answer.headers()[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
            assert_eq!(
                answer.headers()[header::CONTENT_RANGE],
                format!("bytes {start}-{}/{LEN}", end - 1)
            );
            if range == "bytes=100-" {
                held.push(answer);
                continue;
            }
            let given = axum::body::to_bytes(answer.into_body(), usize::MAX).await;
            assert!(
                given.unwrap() == bytes[start as usize..end as usize],
                "{range}"
            );
        }
        assert_eq!(
            state.global.available_permits(),
            crate::server::GLOBAL_CALLS,
            "an answer the browser has not taken holds nothing"
        );
        for range in [
            None,
            Some(&*format!("bytes={LEN}-")),
            Some("bytes=5-2"),
            Some("bytes=0-1,5-6"),
            Some("bytes=-"),
            Some("rows=0-1"),
        ] {
            let request = part_get(&url, range);
            let answer = router.clone().oneshot(request).await.unwrap();
            assert_eq!(
                answer.status(),
                StatusCode::RANGE_NOT_SATISFIABLE,
                "{range:?}"
            );
            assert_eq!(
                answer.headers()[header::CONTENT_RANGE],
                format!("bytes */{LEN}")
            );
        }
    }

    #[tokio::test]
    async fn a_film_or_a_sound_plays_only_when_its_bytes_are_its_type() {
        use tower::ServiceExt;
        let root = crate::startup_attempt::ProgressTestDir::new();
        let router = crate::server::router(selected_state(root.path()));
        let ftyp = b"\0\0\0\x18ftypqt  ".as_slice();
        for (name, bytes, mime) in [
            ("a.mp4", ftyp, Some("video/mp4")),
            ("a.M4V", ftyp, Some("video/mp4")),
            ("a.mov", ftyp, Some("video/quicktime")),
            ("a.mov", b"\0\0\0\x08wide", Some("video/quicktime")),
            (
                "a.webm",
                b"\x1a\x45\xdf\xa3\x42\x82\x84webm",
                Some("video/webm"),
            ),
            ("a.webm", b"\x1a\x45\xdf\xa3\x42\x82\x88matroska", None),
            ("a.mp3", b"ID3\x04", Some("audio/mpeg")),
            ("a.mp3", b"\xff\xfb\x90\x00", Some("audio/mpeg")),
            ("a.mp3", b"\xff\xf1\x50\x80", None),
            ("a.m4a", ftyp, Some("audio/mp4")),
            ("a.wav", b"RIFF....WAVE", Some("audio/wav")),
            ("a.opus", b"OggS", Some("audio/ogg")),
            ("a.flac", b"fLaC", Some("audio/flac")),
            ("a.aac", b"\xff\xf1\x50\x80", Some("audio/aac")),
            ("a.mp4", b"<html><script>", None),
            ("a.mp4", b"", None),
            ("a.mkv", b"\x1a\x45\xdf\xa3", None),
            ("a.pdf", b"%PDF-1.4", None),
        ] {
            let file = root.path().join(name);
            std::fs::write(&file, bytes).unwrap();
            let request = part_get(&image_url(&file), Some("bytes=0-"));
            let answer = router.clone().oneshot(request).await.unwrap();
            let given = answer.headers().get(header::CONTENT_TYPE);
            assert_eq!(given.map(|mime| mime.to_str().unwrap()), mime, "{name}");
            let expected = if mime.is_some() {
                StatusCode::PARTIAL_CONTENT
            } else {
                StatusCode::UNSUPPORTED_MEDIA_TYPE
            };
            assert_eq!(answer.status(), expected, "{name}");
        }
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
