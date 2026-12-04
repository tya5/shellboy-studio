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
    collections::BTreeSet,
    fs,
    io::{self, ErrorKind},
    path::{Path, PathBuf},
    sync::Mutex as SyncMutex,
    time::Duration,
};
use tokio::{io::AsyncWriteExt, sync::Mutex};
use uuid::Uuid;

// Publication and confirmed removal share one admission gate. The per-file
// reservation survives that gate for the bounded selected-owner Add only.
static IMAGES: ImageStorage = ImageStorage {
    files: Mutex::const_new(()),
    adding: SyncMutex::new(BTreeSet::new()),
};

struct ImageStorage {
    files: Mutex<()>,
    adding: SyncMutex<BTreeSet<PathBuf>>,
}

struct PendingAdd<'a> {
    storage: &'a ImageStorage,
    path: PathBuf,
}

impl Drop for PendingAdd<'_> {
    fn drop(&mut self) {
        self.storage.adding.lock().unwrap().remove(&self.path);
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

pub(crate) async fn upload<O: Owner>(
    State(state): State<AppState<O>>,
    RoutePath((instance, thread)): RoutePath<(String, String)>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if state.auth.is_disabled()
        || headers
            .get(header::ORIGIN)
            .and_then(|h| h.to_str().ok())
            .is_none()
        || !crate::server::authorized(&state, &headers)
    {
        return refused(
            StatusCode::FORBIDDEN,
            "An authenticated Studio origin is required",
        );
    }
    let Some(storage) = state
        .launcher
        .as_ref()
        .and_then(|control| control.rescue.as_ref())
        .filter(|_| state.owner.is_local_ipc())
    else {
        return refused(
            StatusCode::FORBIDDEN,
            "Image upload requires the desktop Studio bridge",
        );
    };
    if instance.is_empty()
        || thread.is_empty()
        || !matches!(state.hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some(instance.as_str()))
    {
        return refused(
            StatusCode::CONFLICT,
            "The selected Core is no longer connected",
        );
    }
    let config_reply = {
        let Ok(_permit) = state.global.try_acquire() else {
            return busy();
        };
        awaiting_core(
            &state.cancel,
            state
                .owner
                .call_selected(&instance, Command::ConfigGet(ConfigGetArgs {}), None),
        )
        .await
    };
    let config = match config_reply {
        Some(Ok(reply)) if reply.protocol_version == PROTOCOL_VERSION && reply.ok => reply.result,
        Some(Ok(reply)) if reply.protocol_version == PROTOCOL_VERSION => {
            return refused(
                StatusCode::CONFLICT,
                reply.error.map_or_else(
                    || "Core did not report its attachment limit".into(),
                    |error| error.message,
                ),
            );
        }
        None => {
            return refused(
                StatusCode::GATEWAY_TIMEOUT,
                "Core did not report its attachment limit before Studio stopped waiting",
            );
        }
        _ => None,
    };
    let Some(limit) = config
        .as_ref()
        .and_then(|value| value.pointer("/loaded/values/limits/attachment_file_bytes"))
        .and_then(|value| value.as_u64())
        .filter(|limit| *limit > 0)
    else {
        return refused(
            StatusCode::CONFLICT,
            "Core did not report its attachment limit",
        );
    };
    let root = root(&state.config.config_dir);
    let stored = {
        let Ok(_files) = IMAGES.files.try_lock() else {
            return busy();
        };
        tokio::select! {
            biased;
            _ = state.cancel.cancelled() => return refused(StatusCode::SERVICE_UNAVAILABLE, "Studio is closing"),
            result = tokio::time::timeout(UPLOAD_TIME, stage(&root, body, limit)) => {
                result.map(|staged| staged.map(|path| {
                    IMAGES.adding.lock().unwrap().insert(path.clone());
                    PendingAdd { storage: &IMAGES, path }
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
        Ok(Err(StageError::Io)) => {
            return refused(
                StatusCode::BAD_REQUEST,
                "Studio could not store the complete image",
            );
        }
        Err(_) => return refused(StatusCode::REQUEST_TIMEOUT, "Image upload did not complete"),
    };
    storage.images_changed.notify_one();
    let Some(path) = pending.path.to_str().filter(|_| pending.path.is_absolute()) else {
        return refused(
            StatusCode::BAD_REQUEST,
            "The Studio image path is not valid UTF-8",
        );
    };
    let command = Command::AttachmentAdd(AttachmentAddArgs {
        thread_id: Some(thread),
        paths: vec![path.to_owned()],
        kind: AttachmentKind::Image,
    });
    if !crate::allowlist::allows_studio_image_add(&command) {
        return refused(
            StatusCode::FORBIDDEN,
            "This attachment is outside the composer image scope",
        );
    }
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
    test,
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
pub(crate) fn visit(
    config: &Path,
    mut each: impl FnMut(&Path, u64) -> io::Result<()>,
) -> io::Result<()> {
    directory(config)?;
    let root = root(config);
    match directory(&root) {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        result => result?,
    }
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        if !entry
            .file_name()
            .to_str()
            .and_then(|name| name.split_once('.'))
            .is_some_and(|(id, ext)| {
                id.len() == 32
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                    && matches!(ext, "png" | "jpg" | "gif" | "webp")
            })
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
    test,
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
pub(crate) fn remove(config: &Path) -> crate::launcher::rescue::Outcome {
    use crate::launcher::rescue::ActionFailure;
    let _files = IMAGES.files.try_lock().map_err(|_| {
        ActionFailure::nothing("An image upload is in progress. Try again after it ends.")
    })?;
    let dir = root(config);
    if IMAGES
        .adding
        .lock()
        .unwrap()
        .iter()
        .any(|path| path.parent() == Some(dir.as_path()))
    {
        return Err(ActionFailure::nothing(
            "An image is still being attached. Confirm Delete again after it ends.",
        ));
    }
    let mut removed = false;
    visit(config, |path, _| {
        fs::remove_file(path)?;
        removed = true;
        Ok(())
    })
    .map_err(|error| ActionFailure::removal(error.to_string(), removed))
}

pub(crate) fn root(config: &Path) -> PathBuf {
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

async fn stage(root: &Path, body: Body, limit: u64) -> Result<PathBuf, StageError> {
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
    fs::rename(temporary, &path)?;
    staging.0 = None;
    Ok(path)
}

#[cfg(test)]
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
    use futures_util::FutureExt;
    use serde_json::{Value, json};
    use shellboy::protocol::{ApiError, ErrorCode, Origin, Response as CoreResponse};
    use std::sync::atomic::{AtomicBool, Ordering};
    use tower::ServiceExt;

    struct Temp(PathBuf);
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    #[derive(Default)]
    struct Mock(SyncMutex<Vec<Command>>, AtomicBool, tokio::sync::Notify);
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
            let reply = match &command {
                Command::ConfigGet(_) if self.1.load(Ordering::Relaxed) => {
                    self.2.notify_one();
                    std::future::pending().await
                }
                Command::ConfigGet(_) => Ok(CoreResponse::success(
                    "read",
                    json!({"loaded":{"values":{"limits":{"attachment_file_bytes":16}}}}),
                )),
                Command::AttachmentAdd(args) => {
                    let thread = args.thread_id.as_deref().unwrap();
                    let announce = announce.unwrap();
                    if thread == "before-dispatch" {
                        self.2.notify_one();
                        return std::future::pending().await;
                    }
                    announce("add");
                    if thread == "after-dispatch" {
                        self.2.notify_one();
                        return std::future::pending().await;
                    }
                    match thread {
                        "refused" => Ok(CoreResponse::failure(
                            "add",
                            ApiError::new(ErrorCode::InputLimit, "Core protected total exceeded"),
                        )),
                        "lost" => Err(ApiError::new(ErrorCode::IoFailed, "connection lost")),
                        "thread" => Ok(CoreResponse::success("add", json!([]))),
                        _ => panic!("unexpected target"),
                    }
                }
                _ => panic!("unexpected command"),
            };
            self.0.lock().unwrap().push(command);
            reply
        }
    }

    #[tokio::test]
    async fn browser_upload_authenticates_streams_original_bytes_and_reports_exact_add_outcomes() {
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
        let owner = std::sync::Arc::new(Mock::default());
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
        let notice = std::sync::Arc::new(tokio::sync::Notify::new());
        let (requests, _read) = tokio::sync::mpsc::channel(1);
        let (rescue_requests, _rescue_read) = tokio::sync::mpsc::channel(1);
        std::sync::Arc::get_mut(&mut state).unwrap().launcher = Some(launcher::Control {
            rescue: Some(launcher::rescue::Control {
                requests: rescue_requests,
                state: tokio::sync::watch::channel(launcher::rescue::State::default()).1,
                images_changed: notice.clone(),
            }),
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
        let app = server::router(state);
        let png = b"\x89PNG\r\n\x1a\noriginal";
        let send = |target: &str, origin: &str, cookie: &str, body: Body| {
            app.clone().oneshot(
                Request::post(target)
                    .header("host", "owner.example:18753")
                    .header("origin", origin)
                    .header("cookie", cookie)
                    .header("content-type", "text/plain")
                    .body(body)
                    .unwrap(),
            )
        };
        let origin = "https://owner.example:18753";
        let target = "/composer-images/selected/thread";
        for (url, from, session) in [
            (target, "https://wrong.example", cookie.as_str()),
            (target, origin, "wrong"),
        ] {
            assert_eq!(
                send(url, from, session, Body::from(png.as_slice()))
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
                Body::from(png.as_slice())
            )
            .await
            .unwrap()
            .status(),
            StatusCode::CONFLICT
        );
        assert!(!root(&temp.0).exists());
        assert!(owner.0.lock().unwrap().is_empty());
        assert_eq!(
            send(
                target,
                origin,
                &cookie,
                Body::from([png.as_slice(), b"!"].concat())
            )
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
        assert_eq!(fs::read_dir(root(&temp.0)).unwrap().count(), 0);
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
            assert!(notice.notified().now_or_never().is_some());
        }
        {
            let calls = owner.0.lock().unwrap();
            let adds: Vec<_> = calls
                .iter()
                .filter_map(|command| match command {
                    Command::AttachmentAdd(args) => Some(args),
                    _ => None,
                })
                .collect();
            assert_eq!(adds.len(), 3);
            for args in adds {
                assert_eq!(args.kind, AttachmentKind::Image);
                let path = Path::new(&args.paths[0]);
                assert_eq!(path.parent().unwrap(), root(&temp.0));
                assert_eq!(fs::read(path).unwrap(), png);
            }
            fs::write(root(&temp.0).join("foreign.png"), b"keep").unwrap();
            let mut sizes = vec![];
            visit(&temp.0, |_, bytes| {
                sizes.push(bytes);
                Ok(())
            })
            .unwrap();
            assert_eq!(sizes, vec![png.len() as u64; 3]);
        }
        for (thread, hold_preflight, expected) in [
            ("thread", true, "refused"),
            ("before-dispatch", false, "refused"),
            ("after-dispatch", false, "unconfirmed"),
        ] {
            owner.1.store(hold_preflight, Ordering::Relaxed);
            let url = format!("/composer-images/selected/{thread}");
            let request = send(&url, origin, &cookie, Body::from(png.as_slice()));
            tokio::pin!(request);
            tokio::select! {
                biased;
                result = &mut request => panic!("owner did not hold reply: {result:?}"),
                _ = owner.2.notified() => {}
            }
            assert!(
                IMAGES.files.try_lock().is_ok(),
                "IPC must not hold storage admission"
            );
            if hold_preflight {
                remove(&temp.0).unwrap();
                assert_eq!(fs::read_dir(root(&temp.0)).unwrap().count(), 1);
            } else {
                let failure = remove(&temp.0).unwrap_err();
                assert_eq!(failure.kind, launcher::rescue::FailureKind::NothingRemoved);
                let mut protected = vec![];
                visit(&temp.0, |path, _| {
                    protected.push(path.to_owned());
                    Ok(())
                })
                .unwrap();
                assert_eq!(protected.len(), 1);
                assert_eq!(fs::read(&protected[0]).unwrap(), png);
            }
            tokio::time::pause();
            tokio::time::advance(CORE_REPLY_TIME).await;
            let reply = request.await.unwrap();
            tokio::time::resume();
            let result: Value =
                serde_json::from_slice(&to_bytes(reply.into_body(), 1024).await.unwrap()).unwrap();
            assert_eq!(result["status"], expected);
            remove(&temp.0).unwrap();
            assert_eq!(fs::read_dir(root(&temp.0)).unwrap().count(), 1);
        }
        assert_eq!(
            fs::read(root(&temp.0).join("foreign.png")).unwrap(),
            b"keep"
        );
    }
}
