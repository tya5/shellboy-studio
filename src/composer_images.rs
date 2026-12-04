//! One streamed image per request, followed by one selected-owner Add. No client path enters IPC.
use crate::{envelope::OwnerState, owner::Owner, server::AppState};
use axum::{
    Json,
    body::Body,
    extract::{Path as RoutePath, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use futures_util::StreamExt;
use serde::Serialize;
use shellboy::protocol::{
    AttachmentAddArgs, AttachmentKind, Command, ConfigGetArgs, PROTOCOL_VERSION,
};
use std::{
    fs,
    io::{self, ErrorKind},
    path::{Path, PathBuf},
    sync::atomic::{AtomicUsize, Ordering},
    time::Duration,
};
use tokio::{io::AsyncWriteExt, sync::Mutex};
use uuid::Uuid;

/// One admission and reservation owner for the launcher's image root.
pub(crate) struct ImageStorage {
    root: PathBuf,
    files: Mutex<()>,
    adding: AtomicUsize,
    changed: tokio::sync::Notify,
}

#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
impl ImageStorage {
    pub(crate) fn new(config: &Path) -> Self {
        Self {
            root: root(config),
            files: Mutex::new(()),
            adding: AtomicUsize::new(0),
            changed: tokio::sync::Notify::new(),
        }
    }

    pub(crate) async fn changed(&self) {
        self.changed.notified().await;
    }
}

struct PendingAdd<'a> {
    storage: &'a ImageStorage,
    path: String,
}

impl Drop for PendingAdd<'_> {
    fn drop(&mut self) {
        self.storage.adding.fetch_sub(1, Ordering::AcqRel);
    }
}

const CORE_REPLY_TIME: Duration = Duration::from_secs(10);
const UPLOAD_TIME: Duration = Duration::from_secs(120);

#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum Outcome {
    Accepted,
    Refused { reason: String },
    Unconfirmed { reason: String },
}

fn unconfirmed() -> Outcome {
    Outcome::Unconfirmed {
        reason: "Core did not confirm whether it attached this image".into(),
    }
}

fn refused(status: StatusCode, reason: impl Into<String>) -> Response {
    (
        status,
        Json(Outcome::Refused {
            reason: reason.into(),
        }),
    )
        .into_response()
}

#[derive(Serialize)]
struct ImageLimits {
    file: u64,
    request: u64,
}

fn admission<'a, O: Owner>(
    state: &'a AppState<O>,
    headers: &HeaderMap,
    instance: &str,
    require_origin: bool,
) -> Result<&'a crate::launcher::rescue::Control, (StatusCode, String)> {
    if state.auth.is_disabled()
        || (require_origin
            && headers
                .get(header::ORIGIN)
                .and_then(|h| h.to_str().ok())
                .is_none())
        || !crate::server::authorized(state, headers)
    {
        return Err((
            StatusCode::FORBIDDEN,
            "An authenticated Studio origin is required".into(),
        ));
    }
    let Some(storage) = state
        .launcher
        .as_ref()
        .and_then(|control| control.rescue.as_ref())
        .filter(|_| state.owner.is_local_ipc())
    else {
        return Err((
            StatusCode::FORBIDDEN,
            "Image upload requires the desktop Studio bridge".into(),
        ));
    };
    if instance.is_empty()
        || !matches!(state.hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some(instance))
    {
        return Err((
            StatusCode::CONFLICT,
            "The selected Core is no longer connected".into(),
        ));
    }
    Ok(storage)
}

async fn core_limits<O: Owner>(
    state: &AppState<O>,
    instance: &str,
) -> Result<ImageLimits, (StatusCode, String)> {
    let config_reply = {
        let Ok(_permit) = state.global.try_acquire() else {
            return Err((
                StatusCode::SERVICE_UNAVAILABLE,
                "Studio is busy; try again".into(),
            ));
        };
        awaiting_core(
            &state.cancel,
            state
                .owner
                .call_selected(instance, Command::ConfigGet(ConfigGetArgs {}), None),
        )
        .await
    };
    let config = match config_reply {
        Some(Ok(reply)) if reply.protocol_version == PROTOCOL_VERSION && reply.ok => reply.result,
        Some(Ok(reply)) if reply.protocol_version == PROTOCOL_VERSION => {
            return Err((
                StatusCode::CONFLICT,
                reply.error.map_or_else(
                    || "Core did not report its attachment limit".into(),
                    |error| error.message,
                ),
            ));
        }
        None => {
            return Err((
                StatusCode::GATEWAY_TIMEOUT,
                "Core did not report its attachment limit before Studio stopped waiting".into(),
            ));
        }
        _ => None,
    };
    let limit = |name: &str| {
        config
            .as_ref()?
            .get("loaded")?
            .get("values")?
            .get("limits")?
            .get(name)?
            .as_u64()
            .filter(|n| *n > 0)
    };
    let (Some(file), Some(request)) = (
        limit("attachment_file_bytes"),
        limit("attachment_request_bytes"),
    ) else {
        return Err((
            StatusCode::CONFLICT,
            "Core did not report its attachment limits".into(),
        ));
    };
    Ok(ImageLimits { file, request })
}

pub(crate) async fn limits<O: Owner>(
    State(state): State<AppState<O>>,
    RoutePath(instance): RoutePath<String>,
    headers: HeaderMap,
) -> Response {
    if let Err((status, reason)) = admission(&state, &headers, &instance, true) {
        return refused(status, reason);
    }
    match core_limits(&state, &instance).await {
        Ok(limits) => Json(limits).into_response(),
        Err((status, reason)) => refused(status, reason),
    }
}

// Only generated image basenames under the launcher's ordinary directory are
// accepted; never take a filesystem path from the browser.
pub(crate) async fn preview<O: Owner>(
    State(state): State<AppState<O>>,
    RoutePath((instance, name)): RoutePath<(String, String)>,
    headers: HeaderMap,
) -> Response {
    let preview = async {
        let storage = admission(&state, &headers, &instance, false).ok()?;
        let ext = generated_extension(&name)?;
        let root = &storage.images.root;
        directory(root.parent()?).ok()?;
        directory(root).ok()?;
        let path = root.join(&name);
        let meta = tokio::fs::symlink_metadata(&path).await.ok()?;
        if !ordinary(&meta) || !meta.is_file() {
            return None;
        }
        let mut open = tokio::fs::OpenOptions::new();
        open.read(true);
        #[cfg(unix)]
        open.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        #[cfg(windows)]
        open.custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT);
        let file = open.open(&path).await.ok()?;
        let opened = file.metadata().await.ok()?;
        if !ordinary(&opened) || !opened.is_file() {
            return None;
        }
        let mime = match ext {
            "png" => "image/png",
            "jpg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            _ => return None,
        };
        use tokio::io::AsyncReadExt;
        let mut file = file.take(opened.len());
        let mut prefix = vec![0; opened.len().min(12) as usize];
        file.read_exact(&mut prefix).await.ok()?;
        if format(&prefix) != Some(ext) {
            return None;
        }
        let body = Body::from_stream(
            futures_util::stream::once(async move {
                Ok::<_, io::Error>(axum::body::Bytes::from(prefix))
            })
            .chain(futures_util::stream::try_unfold(
                file,
                |mut file| async move {
                    let mut chunk = vec![0; 16 * 1024];
                    let count = file.read(&mut chunk).await?;
                    if count == 0 {
                        return Ok::<_, io::Error>(None);
                    }
                    chunk.truncate(count);
                    Ok(Some((axum::body::Bytes::from(chunk), file)))
                },
            )),
        );
        Some(
            (
                [
                    (header::CONTENT_TYPE, mime),
                    (header::CACHE_CONTROL, "no-store"),
                    (
                        header::HeaderName::from_static("x-content-type-options"),
                        "nosniff",
                    ),
                ],
                body,
            )
                .into_response(),
        )
    };
    preview
        .await
        .unwrap_or_else(|| StatusCode::NOT_FOUND.into_response())
}

fn generated_extension(name: &str) -> Option<&str> {
    let (id, ext) = name.split_once('.')?;
    (id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        && matches!(ext, "png" | "jpg" | "gif" | "webp"))
    .then_some(ext)
}

pub(crate) async fn upload<O: Owner>(
    State(state): State<AppState<O>>,
    RoutePath((instance, thread)): RoutePath<(String, String)>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let storage = match admission(&state, &headers, &instance, true) {
        Ok(storage) if !thread.is_empty() => storage,
        Ok(_) => return refused(StatusCode::BAD_REQUEST, "An exact Thread is required"),
        Err((status, reason)) => return refused(status, reason),
    };
    let limit = match core_limits(&state, &instance).await {
        Ok(limits) => limits.file.min(limits.request),
        Err((status, reason)) => return refused(status, reason),
    };
    let images = &storage.images;
    let stored = {
        let Ok(_files) = images.files.try_lock() else {
            return busy();
        };
        tokio::select! {
            biased;
            _ = state.cancel.cancelled() => return refused(StatusCode::SERVICE_UNAVAILABLE, "Studio is closing"),
            result = tokio::time::timeout(UPLOAD_TIME, stage(&images.root, body, limit)) => {
                result.map(|staged| staged.map(|path| {
                    images.adding.fetch_add(1, Ordering::AcqRel);
                    PendingAdd { storage: images, path }
                }))
            }
        }
    };
    let pending = match stored {
        Ok(Ok(path)) => path,
        Ok(Err(StageError::Limit)) => {
            return refused(
                StatusCode::PAYLOAD_TOO_LARGE,
                format!("Attachment exceeds Core's single-file raw-byte limit ({limit} bytes)"),
            );
        }
        Ok(Err(StageError::Format)) => {
            return refused(
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "Choose a PNG, JPEG, GIF or WebP image",
            );
        }
        Ok(Err(StageError::Path)) => {
            return refused(
                StatusCode::BAD_REQUEST,
                "The Studio image path must be absolute and valid UTF-8",
            );
        }
        Ok(Err(StageError::Io)) => {
            return refused(
                StatusCode::BAD_REQUEST,
                "Studio could not store the complete image",
            );
        }
        Err(_) => return refused(StatusCode::REQUEST_TIMEOUT, "Image upload did not complete"),
    };
    images.changed.notify_one();
    let command = Command::AttachmentAdd(AttachmentAddArgs {
        thread_id: Some(thread),
        paths: vec![pending.path.clone()],
        kind: AttachmentKind::Image,
    });
    let mut admitted = false;
    let reply = {
        let Ok(_permit) = state.global.try_acquire() else {
            return busy();
        };
        awaiting_core(
            &state.cancel,
            state
                .owner
                .call_selected(&instance, command, Some(&mut |_| admitted = true)),
        )
        .await
    };
    // The reservation covers Studio's wait, not Core settlement. After an
    // unconfirmed Add, a fresh warned Delete may remove bytes even if Core
    // later records the path. Do not pin indefinitely or replay the Add.
    drop(pending);
    let outcome = match reply {
        Some(Ok(reply)) if reply.protocol_version == PROTOCOL_VERSION && reply.ok => {
            Outcome::Accepted
        }
        Some(Ok(reply)) if reply.protocol_version == PROTOCOL_VERSION && !reply.ok => {
            match reply.error {
                Some(error)
                    if error
                        .details
                        .as_ref()
                        .and_then(|details| details.get("request_may_have_been_applied"))
                        .and_then(serde_json::Value::as_bool)
                        == Some(true) =>
                {
                    Outcome::Unconfirmed {
                        reason: error.message,
                    }
                }
                Some(error) => Outcome::Refused {
                    reason: error.message,
                },
                None => unconfirmed(),
            }
        }
        Some(Err(error)) if !admitted => Outcome::Refused {
            reason: error.message,
        },
        None if !admitted => Outcome::Refused {
            reason: "Core did not admit the image before Studio stopped waiting".into(),
        },
        _ => unconfirmed(),
    };
    Json(outcome).into_response()
}

fn busy() -> Response {
    refused(
        StatusCode::SERVICE_UNAVAILABLE,
        "Studio is busy; no image was attached",
    )
}

async fn awaiting_core<T>(
    cancel: &tokio_util::sync::CancellationToken,
    call: impl std::future::Future<Output = T>,
) -> Option<T> {
    tokio::select! {
        biased;
        _ = cancel.cancelled() => None,
        result = tokio::time::timeout(CORE_REPLY_TIME, call) => result.ok(),
    }
}

#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
pub(crate) fn visit(
    config: &Path,
    each: impl FnMut(&Path, u64) -> io::Result<()>,
) -> io::Result<()> {
    visit_root(&root(config), each)
}

#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
fn visit_root(root: &Path, mut each: impl FnMut(&Path, u64) -> io::Result<()>) -> io::Result<()> {
    directory(root.parent().expect("image root has a parent"))?;
    match directory(root) {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        result => result?,
    }
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        if entry
            .file_name()
            .to_str()
            .and_then(generated_extension)
            .is_none()
        {
            continue;
        }
        let path = entry.path();
        let meta = fs::symlink_metadata(&path)?;
        if ordinary(&meta) && meta.is_file() {
            each(&path, meta.len())?;
        }
    }
    Ok(())
}

#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
pub(crate) fn remove(images: &ImageStorage) -> crate::launcher::rescue::Outcome {
    use crate::launcher::rescue::ActionFailure;
    let _files = images.files.try_lock().map_err(|_| {
        ActionFailure::nothing("An image upload is in progress. Try again after it ends.")
    })?;
    if images.adding.load(Ordering::Acquire) != 0 {
        return Err(ActionFailure::nothing(
            "An image is still being attached. Confirm Delete again after it ends.",
        ));
    }
    let mut removed = false;
    visit_root(&images.root, |path, _| {
        fs::remove_file(path)?;
        removed = true;
        Ok(())
    })
    .map_err(|error| ActionFailure::removal(error.to_string(), removed))
}

#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
fn root(config: &Path) -> PathBuf {
    config.join("composer-images")
}

fn ordinary(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    !meta.is_symlink()
}

fn directory(path: &Path) -> io::Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if !ordinary(&meta) || !meta.is_dir() {
        return Err(io::Error::other(
            "Studio image folder is not an ordinary directory",
        ));
    }
    Ok(())
}

fn ensure_root(root: &Path) -> io::Result<()> {
    directory(root.parent().expect("image root has a parent"))?;
    let builder = fs::DirBuilder::new();
    #[cfg(unix)]
    let builder = {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = builder;
        builder.mode(0o700);
        builder
    };
    match builder.create(root) {
        Ok(()) => (),
        Err(error) if error.kind() == ErrorKind::AlreadyExists => (),
        Err(error) => return Err(error),
    }
    directory(root)
}

#[derive(Debug)]
enum StageError {
    Io,
    Limit,
    Format,
    Path,
}
impl From<io::Error> for StageError {
    fn from(_: io::Error) -> Self {
        Self::Io
    }
}

fn format(prefix: &[u8]) -> Option<&'static str> {
    if prefix.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if prefix.starts_with(b"\xff\xd8\xff") {
        Some("jpg")
    } else if prefix.starts_with(b"GIF87a") || prefix.starts_with(b"GIF89a") {
        Some("gif")
    } else if prefix.starts_with(b"RIFF") && prefix.get(8..12) == Some(b"WEBP") {
        Some("webp")
    } else {
        None
    }
}

struct Staging(Option<PathBuf>);
impl Drop for Staging {
    fn drop(&mut self) {
        if let Some(path) = &self.0 {
            let _ = fs::remove_file(path);
        }
    }
}

async fn stage(root: &Path, body: Body, limit: u64) -> Result<String, StageError> {
    // Count the actual stream, not browser MIME, filename or Content-Length.
    ensure_root(root)?;
    let id = Uuid::new_v4().simple().to_string();
    let temporary = root.join(format!("{id}.part"));
    let mut staging = Staging(None);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(&temporary)?;
    staging.0 = Some(temporary.clone());
    let mut file = tokio::fs::File::from_std(file);
    let mut stream = body.into_data_stream();
    let (mut bytes, mut prefix) = (0u64, Vec::with_capacity(12));
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| StageError::Io)?;
        bytes = bytes
            .checked_add(chunk.len() as u64)
            .filter(|n| *n <= limit)
            .ok_or(StageError::Limit)?;
        prefix.extend_from_slice(&chunk[..chunk.len().min(12 - prefix.len())]);
        if prefix.len() == 12 && format(&prefix).is_none() {
            return Err(StageError::Format);
        }
        file.write_all(&chunk).await?;
    }
    let ext = format(&prefix).ok_or(StageError::Format)?;
    file.flush().await?;
    drop(file);
    let path = root.join(format!("{id}.{ext}"));
    let core_path = path
        .to_str()
        .filter(|_| path.is_absolute())
        .ok_or(StageError::Path)?
        .to_owned();
    fs::rename(temporary, &path)?;
    staging.0 = None;
    Ok(core_path)
}

#[cfg(all(
    test,
    any(
        target_os = "macos",
        windows,
        all(target_os = "linux", feature = "linux-desktop")
    )
))]
mod tests {
    use super::*;
    use crate::{
        auth::{self, Auth},
        envelope::OwnerEvent,
        hub::{self, Hub},
        launcher,
        server::{self, ServerConfig, Shared},
    };
    use axum::{body::to_bytes, http::Request};
    use launcher::rescue::{
        Admission, Control, FailureKind, Request as StorageRequest, State as StorageState,
        StorageAction, StorageGroup,
    };
    use serde_json::{Value, json};
    use shellboy::protocol::{ApiError, ErrorCode, Origin, Response as CoreResponse};
    use std::sync::atomic::AtomicBool;
    use tokio::sync::{mpsc, oneshot, watch};
    use tower::ServiceExt;

    async fn delete(storage: &Control) -> launcher::rescue::Outcome {
        let (reply, result) = oneshot::channel();
        storage
            .requests
            .send(Admission {
                request: StorageRequest::Storage {
                    action: StorageAction::Delete {
                        group: StorageGroup::Images,
                    },
                },
                reply,
            })
            .await
            .unwrap();
        result.await.unwrap()
    }

    async fn expect_total(watch: &mut watch::Receiver<StorageState>, count: u64, bytes: u64) {
        tokio::time::timeout(
            Duration::from_secs(5),
            watch.wait_for(|state| {
                state
                    .totals
                    .as_ref()
                    .and_then(|totals| totals.images.as_ref())
                    .is_some_and(|total| {
                        total.count == count && total.bytes == bytes && total.reason.is_none()
                    })
            }),
        )
        .await
        .unwrap()
        .unwrap();
    }

    struct Temp(PathBuf);
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    struct Mock {
        events: mpsc::UnboundedSender<Command>,
        hold_preflight: AtomicBool,
        release_add: tokio::sync::Semaphore,
    }
    impl Owner for Mock {
        fn is_local_ipc(&self) -> bool {
            true
        }
        async fn call(
            &self,
            _: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Result<CoreResponse<Value>, ApiError> {
            panic!("unselected owner call")
        }
        async fn call_selected(
            &self,
            instance: &str,
            command: Command,
            announce: Option<&mut (dyn FnMut(&str) + Send)>,
        ) -> Result<CoreResponse<Value>, ApiError> {
            assert_eq!(instance, "selected");
            self.events.send(command.clone()).unwrap();
            match &command {
                Command::ConfigGet(_) if self.hold_preflight.load(Ordering::Relaxed) => {
                    std::future::pending().await
                }
                Command::ConfigGet(_) => Ok(CoreResponse::success(
                    "read",
                    json!({"loaded":{"values":{"limits":{"attachment_file_bytes":16,"attachment_request_bytes":32}}}}),
                )),
                Command::AttachmentAdd(args) => {
                    let thread = args.thread_id.as_deref().unwrap();
                    let announce = announce.unwrap();
                    if thread == "before-dispatch" {
                        return std::future::pending().await;
                    }
                    announce("add");
                    if thread == "after-dispatch" {
                        return std::future::pending().await;
                    }
                    if thread == "held-then-replied" {
                        self.release_add.acquire().await.unwrap().forget();
                    }
                    match thread {
                        "refused" => Ok(CoreResponse::failure(
                            "add",
                            ApiError::new(ErrorCode::InputLimit, "Core protected total exceeded"),
                        )),
                        "lost" => Err(ApiError::new(ErrorCode::IoFailed, "connection lost")),
                        "thread" | "held-then-replied" => {
                            Ok(CoreResponse::success("add", json!([])))
                        }
                        _ => panic!("unexpected target"),
                    }
                }
                _ => panic!("unexpected command"),
            }
        }
    }

    struct Fixture {
        temp: Temp,
        owner: std::sync::Arc<Mock>,
        observed: mpsc::UnboundedReceiver<Command>,
        cancel: tokio_util::sync::CancellationToken,
        storage: Control,
        worker: tokio::task::JoinHandle<()>,
        app: axum::Router,
        cookie: String,
    }

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\noriginal";
    const ORIGIN: &str = "https://owner.example:18753";

    fn fixture() -> Fixture {
        let temp = Temp(std::env::temp_dir().join(Uuid::new_v4().to_string()));
        fs::create_dir(&temp.0).unwrap();
        let hub = Hub::new();
        hub.apply_events(
            Some((
                hub::connected(Some("selected".into())),
                OwnerEvent::Connected,
            )),
            [],
            None,
            vec![],
            hub::EventUpdate::default(),
        );
        let (events, observed) = mpsc::unbounded_channel();
        let owner = std::sync::Arc::new(Mock {
            events,
            hold_preflight: AtomicBool::new(false),
            release_add: tokio::sync::Semaphore::new(0),
        });
        let auth = Auth::new("t".repeat(64));
        let listen = "127.0.0.1:18753".parse().unwrap();
        let cookie = format!(
            "{}={}",
            auth::cookie_name(18753),
            auth.issue_session().unwrap()
        );
        let mut state = Shared::new(
            owner.clone(),
            hub,
            auth,
            ServerConfig {
                listen,
                extra_hosts: vec!["owner.example".into()],
                debug: false,
                data_dir: temp.0.join("core"),
                config_dir: temp.0.clone(),
            },
        );
        let cancel = state.cancel.clone();
        let (storage, worker) = launcher::desktop::run_storage_fixture(&temp.0, cancel.clone());
        let (requests, _read) = mpsc::channel(1);
        std::sync::Arc::get_mut(&mut state).unwrap().launcher = Some(launcher::Control {
            rescue: Some(storage.clone()),
            exit_requested: Default::default(),
            diagnostic: tokio::sync::watch::channel(None).1,
            requests,
            startup_attempt: None,
            state: tokio::sync::watch::channel(launcher::State::starting()).1,
            marker: "test".into(),
            setup_warning: tokio::sync::watch::channel(None).1,
            studio_log: None,
            core_log: None,
        });
        Fixture {
            temp,
            owner,
            observed,
            cancel,
            storage,
            worker,
            app: server::router(state),
            cookie,
        }
    }

    fn request(
        app: &axum::Router,
        target: &str,
        origin: &str,
        cookie: &str,
        body: Body,
    ) -> impl Future<Output = Result<Response, std::convert::Infallible>> + use<> {
        app.clone().oneshot(
            Request::post(target)
                .header("host", "owner.example:18753")
                .header("origin", origin)
                .header("cookie", cookie)
                .header("content-type", "text/plain")
                .body(body)
                .unwrap(),
        )
    }

    #[tokio::test]
    async fn browser_upload_authenticates_streams_original_bytes_and_reports_exact_add_outcomes() {
        let Fixture {
            temp,
            owner,
            mut observed,
            cancel,
            storage,
            worker,
            app,
            cookie,
        } = fixture();
        let mut totals = storage.state.clone();
        let send = |target: &str, origin: &str, cookie: &str, body: Body| {
            request(&app, target, origin, cookie, body)
        };
        let png = PNG;
        let origin = ORIGIN;
        let target = "/composer-images/selected/thread";
        for (url, from, session) in [
            (target, "https://wrong.example", cookie.as_str()),
            (target, origin, "wrong"),
        ] {
            assert_eq!(
                send(url, from, session, Body::from(png))
                    .await
                    .unwrap()
                    .status(),
                StatusCode::FORBIDDEN
            );
        }
        assert_eq!(
            send(
                "/composer-images/stale/thread",
                origin,
                &cookie,
                Body::from(png)
            )
            .await
            .unwrap()
            .status(),
            StatusCode::CONFLICT
        );
        assert!(!root(&temp.0).exists());
        assert!(observed.try_recv().is_err());
        assert_eq!(
            send(target, origin, &cookie, Body::from([png, b"!"].concat()))
                .await
                .unwrap()
                .status(),
            StatusCode::PAYLOAD_TOO_LARGE
        );
        assert_eq!(
            send(target, origin, &cookie, Body::from("<svg>not image"))
                .await
                .unwrap()
                .status(),
            StatusCode::UNSUPPORTED_MEDIA_TYPE
        );
        for _ in 0..2 {
            assert!(matches!(
                observed.try_recv().unwrap(),
                Command::ConfigGet(_)
            ));
        }
        assert!(observed.try_recv().is_err());
        assert!(totals.borrow().totals.is_none());
        let mut originals = Vec::new();
        for (thread, outcome) in [
            ("thread", "accepted"),
            ("refused", "refused"),
            ("lost", "unconfirmed"),
        ] {
            let stream = futures_util::stream::iter(
                png.chunks(2)
                    .map(|chunk| Ok::<_, io::Error>(axum::body::Bytes::copy_from_slice(chunk))),
            );
            let reply = send(
                &format!("/composer-images/selected/{thread}"),
                origin,
                &cookie,
                Body::from_stream(stream),
            )
            .await
            .unwrap();
            let result: Value =
                serde_json::from_slice(&to_bytes(reply.into_body(), 1024).await.unwrap()).unwrap();
            assert_eq!(result["status"], outcome);
            if thread == "refused" {
                assert_eq!(result["reason"], "Core protected total exceeded");
            }
            assert!(matches!(
                observed.try_recv().unwrap(),
                Command::ConfigGet(_)
            ));
            let Command::AttachmentAdd(args) = observed.try_recv().unwrap() else {
                panic!("expected one Add");
            };
            assert_eq!(args.kind, AttachmentKind::Image);
            assert_eq!(args.thread_id.as_deref(), Some(thread));
            let [path] = args.paths.as_slice() else {
                panic!("expected one path");
            };
            let path = PathBuf::from(path);
            assert_eq!(path.parent().unwrap(), root(&temp.0));
            assert_eq!(fs::read(&path).unwrap(), png);
            originals.push(path);
            expect_total(
                &mut totals,
                originals.len() as u64,
                originals.len() as u64 * png.len() as u64,
            )
            .await;
        }
        owner.hold_preflight.store(true, Ordering::Relaxed);
        let preflight = send(target, origin, &cookie, Body::from(png));
        tokio::pin!(preflight);
        tokio::select! {
            biased;
            result = &mut preflight => panic!("owner did not hold preflight: {result:?}"),
            command = observed.recv() => assert!(matches!(command, Some(Command::ConfigGet(_)))),
        }
        delete(&storage).await.unwrap();
        for path in originals {
            assert_eq!(
                fs::symlink_metadata(path).unwrap_err().kind(),
                ErrorKind::NotFound
            );
        }
        expect_total(&mut totals, 0, 0).await;
        assert_eq!(
            deadline(preflight).await.status(),
            StatusCode::GATEWAY_TIMEOUT
        );
        assert!(observed.try_recv().is_err());
        cancel.cancel();
        worker.await.unwrap();
    }

    #[tokio::test]
    async fn preview_is_session_scoped_and_unavailable_after_delete() {
        let Fixture {
            temp,
            cancel,
            storage,
            worker,
            app,
            cookie,
            observed: _observed,
            ..
        } = fixture();
        let root = root(&temp.0);
        fs::create_dir(&root).unwrap();
        let name = "00000000000000000000000000000001.png";
        fs::write(root.join(name), PNG).unwrap();
        let get = |instance: &str, name: &str, cookie: &str| {
            app.clone().oneshot(
                Request::get(format!("/composer-image-preview/{instance}/{name}"))
                    .header("host", "owner.example:18753")
                    .header("cookie", cookie)
                    .body(Body::empty())
                    .unwrap(),
            )
        };
        assert_eq!(
            get("selected", name, "invalid").await.unwrap().status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            get("stale", name, &cookie).await.unwrap().status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            get("selected", "foreign.png", &cookie)
                .await
                .unwrap()
                .status(),
            StatusCode::NOT_FOUND
        );
        let reply = get("selected", name, &cookie).await.unwrap();
        assert_eq!(reply.status(), StatusCode::OK);
        assert_eq!(reply.headers()[header::CONTENT_TYPE], "image/png");
        assert_eq!(&to_bytes(reply.into_body(), 1024).await.unwrap()[..], PNG);
        delete(&storage).await.unwrap();
        assert_eq!(
            get("selected", name, &cookie).await.unwrap().status(),
            StatusCode::NOT_FOUND
        );
        cancel.cancel();
        worker.await.unwrap();
    }

    async fn deadline(
        call: impl Future<Output = Result<Response, std::convert::Infallible>>,
    ) -> Response {
        tokio::time::pause();
        tokio::time::advance(CORE_REPLY_TIME).await;
        let reply = call.await.unwrap();
        tokio::time::resume();
        reply
    }

    async fn witness_held_add(thread: &str, core_replies: bool, status: &str) {
        let Fixture {
            temp,
            owner,
            mut observed,
            cancel,
            storage,
            worker,
            app,
            cookie,
        } = fixture();
        let mut totals = storage.state.clone();
        let url = format!("/composer-images/selected/{thread}");
        let upload = request(&app, &url, ORIGIN, &cookie, Body::from(PNG));
        tokio::pin!(upload);
        let path = tokio::select! {
            biased;
            result = &mut upload => panic!("owner did not hold Add: {result:?}"),
            path = async {
                assert!(matches!(observed.recv().await.unwrap(), Command::ConfigGet(_)));
                let Command::AttachmentAdd(args) = observed.recv().await.unwrap() else { panic!("expected held Add"); };
                assert_eq!(args.thread_id.as_deref(), Some(thread));
                let [path] = args.paths.as_slice() else { panic!("expected one path"); };
                PathBuf::from(path)
            } => path,
        };
        let unrelated = root(&temp.0).join("foreign.png");
        fs::write(&unrelated, b"keep").unwrap();
        expect_total(&mut totals, 1, PNG.len() as u64).await;
        assert_eq!(
            delete(&storage).await.unwrap_err().kind,
            FailureKind::NothingRemoved
        );
        assert_eq!(fs::read(&path).unwrap(), PNG);
        expect_total(&mut totals, 1, PNG.len() as u64).await;
        let reply = if core_replies {
            owner.release_add.add_permits(1);
            upload.await.unwrap()
        } else {
            deadline(upload).await
        };
        let result: Value =
            serde_json::from_slice(&to_bytes(reply.into_body(), 1024).await.unwrap()).unwrap();
        assert_eq!(result["status"], status);
        assert!(observed.try_recv().is_err());
        assert_eq!(fs::read(&path).unwrap(), PNG);
        delete(&storage).await.unwrap();
        assert_eq!(
            fs::symlink_metadata(path).unwrap_err().kind(),
            ErrorKind::NotFound
        );
        assert_eq!(fs::read(&unrelated).unwrap(), b"keep");
        expect_total(&mut totals, 0, 0).await;
        cancel.cancel();
        worker.await.unwrap();
    }

    #[tokio::test]
    async fn fresh_delete_removes_the_original_after_core_replies() {
        witness_held_add("held-then-replied", true, "accepted").await;
    }

    #[tokio::test]
    async fn fresh_delete_removes_the_original_after_studio_stops_waiting() {
        witness_held_add("after-dispatch", false, "unconfirmed").await;
    }

    #[tokio::test]
    async fn add_deadline_before_dispatch_is_a_refusal() {
        witness_held_add("before-dispatch", false, "refused").await;
    }
}
