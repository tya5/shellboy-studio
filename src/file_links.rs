//! Admission for user-activated file links. No message parsing or path resolution happens here.
use crate::{
    artifact_content::{self, Platform, ReadFileError, RevealError, RevealRunner, SystemRunner},
    envelope::OwnerState,
    local_browser::{BrowserAccess, RequestKind, admit},
    owner::Owner,
    server::AppState,
};
use axum::{
    Extension, Json,
    body::Body,
    extract::{ConnectInfo, DefaultBodyLimit, RawQuery, State},
    http::{HeaderMap, Method, StatusCode, header},
    response::{IntoResponse, Response},
    routing::MethodRouter,
};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::{
    fs::Metadata,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

const MAX_DOWNLOAD: u64 = 32 * 1024 * 1024;
const NATIVE_TIMEOUT: Duration = Duration::from_secs(5);
static FILE_SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);
type FileSlot = Arc<tokio::sync::SemaphorePermit<'static>>;
const OUTCOME: &str = "x-studio-file-outcome";

#[derive(Clone, Copy, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Intent {
    Open,
    Reveal,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileLink {
    instance: String,
    path: String,
    intent: Intent,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Native {
    OpenDocument,
    Reveal,
    OpenFolder,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum NativeCompletion {
    Accepted,
    Refused,
    Unconfirmed,
    Busy,
}

trait NativeRunner {
    fn perform(
        &self,
        platform: Platform,
        action: Native,
        path: &Path,
        slot: &FileSlot,
    ) -> impl Future<Output = NativeCompletion> + Send;
}

impl NativeRunner for SystemRunner {
    async fn perform(
        &self,
        platform: Platform,
        action: Native,
        path: &Path,
        slot: &FileSlot,
    ) -> NativeCompletion {
        native_run(self, platform, action, path, slot).await
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Reason {
    InvalidPath,
    MissingFile,
    PermissionDenied,
    Unavailable,
    DownloadTooLarge,
    FolderNotDownloadable,
    RemoteCore,
    RevealFailed,
    NativeCompletionUnconfirmed,
    OwnerChanged,
    Busy,
    Forbidden,
}

impl Reason {
    fn response(self) -> Response {
        let status = match self {
            Self::InvalidPath => StatusCode::BAD_REQUEST,
            Self::MissingFile => StatusCode::NOT_FOUND,
            Self::PermissionDenied | Self::Forbidden => StatusCode::FORBIDDEN,
            Self::Unavailable | Self::FolderNotDownloadable | Self::RemoteCore => {
                StatusCode::UNPROCESSABLE_ENTITY
            }
            Self::DownloadTooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::Busy => StatusCode::SERVICE_UNAVAILABLE,
            Self::OwnerChanged => StatusCode::CONFLICT,
            Self::RevealFailed => StatusCode::BAD_GATEWAY,
            Self::NativeCompletionUnconfirmed => StatusCode::GATEWAY_TIMEOUT,
        };
        (
            status,
            [(header::CACHE_CONTROL, "no-store")],
            Json(serde_json::json!({"kind":"refused", "reason":self})),
        )
            .into_response()
    }
}

impl From<ReadFileError> for Reason {
    fn from(error: ReadFileError) -> Self {
        match error {
            ReadFileError::Missing => Self::MissingFile,
            ReadFileError::Permission => Self::PermissionDenied,
            ReadFileError::TooLarge => Self::DownloadTooLarge,
            ReadFileError::Refused => Self::Unavailable,
        }
    }
}

fn owner_matches<O: Owner>(state: &AppState<O>, instance: &str) -> bool {
    !instance.is_empty()
        && matches!(state.hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some(instance))
}

async fn export_download<O: Owner>(
    State(state): State<AppState<O>>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    method: Method,
    headers: HeaderMap,
    RawQuery(query): RawQuery,
) -> Response {
    if method != Method::GET {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    if admit(
        &state,
        peer.map(|Extension(ConnectInfo(peer))| peer),
        &headers,
        RequestKind::Navigation,
    )
    .is_none()
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(request) = query
        .as_deref()
        .and_then(crate::thread_export::Request::from_query)
    else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let response = crate::thread_export::stream(state, request).await;
    if response.status().is_success() {
        attach(response, "shellboy-thread.jsonl")
    } else if response.status() == StatusCode::NOT_FOUND {
        StatusCode::NOT_FOUND.into_response()
    } else {
        response
    }
}

fn attach(mut response: Response, name: &str) -> Response {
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

pub(crate) fn route<O: Owner>(team: bool) -> MethodRouter<AppState<O>> {
    axum::routing::post(
        move |State(state),
              peer: Option<Extension<ConnectInfo<SocketAddr>>>,
              headers,
              Json(link)| async move {
            match act(
                &state,
                team,
                peer.map(|Extension(ConnectInfo(peer))| peer),
                &headers,
                link,
                &SystemRunner,
            )
            .await
            {
                Ok(response) => response,
                Err(reason) => reason.response(),
            }
        },
    )
    .get(export_download::<O>)
    .layer(DefaultBodyLimit::max(24 * 1024))
}

async fn act<O: Owner>(
    state: &AppState<O>,
    team: bool,
    peer: Option<SocketAddr>,
    headers: &HeaderMap,
    link: FileLink,
    runner: &impl NativeRunner,
) -> Result<Response, Reason> {
    let request = if team {
        RequestKind::TeamPost
    } else {
        RequestKind::Post
    };
    let access = admit(state, peer, headers, request).ok_or(Reason::Forbidden)?;
    if !owner_matches(state, &link.instance) {
        return Err(Reason::OwnerChanged);
    }
    if !state.owner.is_local_ipc() {
        return Err(Reason::RemoteCore);
    }
    if !Path::new(&link.path).is_absolute() {
        return Err(Reason::InvalidPath);
    }
    let path = artifact_content::local_path(&link.path).ok_or(Reason::InvalidPath)?;
    let permit = Arc::new(FILE_SLOTS.try_acquire().map_err(|_| Reason::Busy)?);
    let path = canonical(&path).await?;
    let meta = tokio::fs::symlink_metadata(&path)
        .await
        .map_err(ReadFileError::from)?;
    if !meta.is_dir() && !meta.is_file() {
        return Err(Reason::Unavailable);
    }
    let native = (access == BrowserAccess::Local)
        .then(Platform::current)
        .flatten();
    if !owner_matches(state, &link.instance) {
        return Err(Reason::OwnerChanged);
    }
    let mut fallback_file = None;
    if let Some(platform) = native {
        let action = native_action(&path, &meta, link.intent);
        let verified = if action == Native::OpenDocument {
            Some(artifact_content::open_regular(&path, None).await?)
        } else {
            None
        };
        if !owner_matches(state, &link.instance) {
            return Err(Reason::OwnerChanged);
        }
        let result = runner.perform(platform, action, &path, &permit).await;
        if !owner_matches(state, &link.instance) {
            return Err(Reason::OwnerChanged);
        }
        match (action, result) {
            (action, NativeCompletion::Accepted) => {
                let kind = match action {
                    Native::OpenDocument => "opened",
                    Native::Reveal | Native::OpenFolder => "revealed",
                };
                return Ok((
                    [(header::CACHE_CONTROL, "no-store")],
                    Json(serde_json::json!({"kind":kind, "platform":platform.label()})),
                )
                    .into_response());
            }
            (Native::OpenDocument, NativeCompletion::Refused) => fallback_file = verified,
            (_, NativeCompletion::Refused) => return Err(Reason::RevealFailed),
            (_, NativeCompletion::Unconfirmed) => return Err(Reason::NativeCompletionUnconfirmed),
            (_, NativeCompletion::Busy) => return Err(Reason::Busy),
        }
    } else if link.intent == Intent::Reveal {
        return Err(Reason::Forbidden);
    }
    if meta.is_dir() {
        return Err(Reason::FolderNotDownloadable);
    }
    let fallback = fallback_file.is_some();
    let file = match fallback_file {
        Some(file) => file,
        None => artifact_content::open_regular(&path, None).await?,
    };
    if !owner_matches(state, &link.instance) {
        return Err(Reason::OwnerChanged);
    }
    if file.len() > MAX_DOWNLOAD {
        return Err(Reason::DownloadTooLarge);
    }
    let original_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(Reason::InvalidPath)?;
    let body = Body::from_stream(file.stream().map(move |chunk| {
        let _hold = &permit;
        chunk
    }));
    Ok(attach(
        (
            [
                (header::CONTENT_TYPE, "application/octet-stream"),
                (header::CACHE_CONTROL, "no-store"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            [(
                OUTCOME,
                if fallback {
                    "open_failed_download"
                } else {
                    "download"
                },
            )],
            body,
        )
            .into_response(),
        original_name,
    ))
}

async fn canonical(path: &Path) -> Result<PathBuf, Reason> {
    let resolved = tokio::fs::canonicalize(path)
        .await
        .map_err(ReadFileError::from)?;
    artifact_content::local_path(resolved.to_str().ok_or(Reason::InvalidPath)?)
        .ok_or(Reason::InvalidPath)
}

fn native_action(path: &Path, meta: &Metadata, intent: Intent) -> Native {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if meta.is_dir() {
        return if intent == Intent::Open
            && !matches!(
                ext.as_str(),
                "app"
                    | "bundle"
                    | "framework"
                    | "plugin"
                    | "pkg"
                    | "xpc"
                    | "appex"
                    | "kext"
                    | "workflow"
            ) {
            Native::OpenFolder
        } else {
            Native::Reveal
        };
    }
    #[cfg(unix)]
    let executable = {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    };
    #[cfg(not(unix))]
    let executable = false;
    if intent == Intent::Open
        && !executable
        && matches!(
            ext.as_str(),
            "md" | "txt"
                | "pdf"
                | "csv"
                | "json"
                | "log"
                | "png"
                | "jpg"
                | "jpeg"
                | "gif"
                | "webp"
                | "docx"
                | "xlsx"
                | "pptx"
        )
    {
        Native::OpenDocument
    } else {
        Native::Reveal
    }
}

async fn native_run(
    runner: &impl RevealRunner,
    platform: Platform,
    action: Native,
    path: &Path,
    _slot: &FileSlot,
) -> NativeCompletion {
    if action == Native::Reveal {
        #[cfg(windows)]
        let Ok(path) = ordinary_windows_path(path) else {
            return NativeCompletion::Refused;
        };
        #[cfg(windows)]
        let path = path.as_path();
        return match artifact_content::run_reveal(runner, platform, path).await {
            Ok(()) => NativeCompletion::Accepted,
            Err(RevealError::Busy) => NativeCompletion::Busy,
            Err(RevealError::Failed) => NativeCompletion::Refused,
        };
    }
    let args = [path.as_os_str().to_os_string()];
    let (program, args) = match platform {
        Platform::Mac if action == Native::OpenFolder => (
            Path::new("/usr/bin/open"),
            vec!["-a".into(), "Finder".into(), path.into()],
        ),
        Platform::Mac => (Path::new("/usr/bin/open"), args.to_vec()),
        Platform::Linux => (Path::new("/usr/bin/xdg-open"), args.to_vec()),
        Platform::Windows => {
            #[cfg(windows)]
            return windows_open(path, _slot.clone()).await;
            #[cfg(not(windows))]
            return NativeCompletion::Refused;
        }
    };
    match tokio::time::timeout(NATIVE_TIMEOUT, runner.run(program, &args)).await {
        Ok(Ok(status)) if status.success() => NativeCompletion::Accepted,
        Ok(_) => NativeCompletion::Refused,
        Err(_) => NativeCompletion::Unconfirmed,
    }
}

#[cfg(windows)]
fn ordinary_windows_path(path: &Path) -> Result<PathBuf, ()> {
    let text = path.to_str().ok_or(())?;
    Ok(PathBuf::from(text.strip_prefix(r"\\?\").unwrap_or(text)))
}

// The blocking call can outlive its observer. Moving the slot into the
// worker keeps the same admission charged until native work actually ends.
#[cfg(any(windows, test))]
fn start_blocking_open(
    slot: FileSlot,
    work: impl FnOnce() -> bool + Send + 'static,
) -> tokio::task::JoinHandle<bool> {
    tokio::task::spawn_blocking(move || {
        let _slot = slot;
        work()
    })
}

#[cfg(windows)]
async fn windows_open(path: &Path, slot: FileSlot) -> NativeCompletion {
    use std::{
        iter::once,
        os::windows::ffi::OsStrExt,
        ptr::{null, null_mut},
    };
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let Ok(path) = ordinary_windows_path(path) else {
        return NativeCompletion::Refused;
    };
    let file: Vec<u16> = path.as_os_str().encode_wide().chain(once(0)).collect();
    let result = tokio::time::timeout(
        NATIVE_TIMEOUT,
        start_blocking_open(slot, move || {
            let verb: Vec<u16> = "open".encode_utf16().chain(once(0)).collect();
            // Both strings live through the call and are terminated above.
            unsafe {
                ShellExecuteW(
                    null_mut(),
                    verb.as_ptr(),
                    file.as_ptr(),
                    null(),
                    null(),
                    SW_SHOWNORMAL,
                ) as isize
                    > 32
            }
        }),
    )
    .await;
    match result {
        Ok(Ok(true)) => NativeCompletion::Accepted,
        Ok(Ok(false)) => NativeCompletion::Refused,
        // The blocking OS call can outlive our wait; it may still open the file.
        Ok(Err(_)) | Err(_) => NativeCompletion::Unconfirmed,
    }
}

#[cfg(test)]
#[tokio::test]
async fn blocking_native_open_holds_slot_after_observer_retires() {
    static SLOT: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let slot = Arc::new(SLOT.try_acquire().unwrap());
    let (started, entered) = tokio::sync::oneshot::channel();
    let (release, leave) = tokio::sync::oneshot::channel();
    let worker = start_blocking_open(slot.clone(), move || {
        started.send(()).unwrap();
        leave.blocking_recv().is_ok()
    });
    entered.await.unwrap();
    drop(worker);
    drop(slot);
    let still_charged = SLOT.try_acquire().is_err();
    release.send(()).unwrap();
    let _released = SLOT.acquire().await.unwrap();
    assert!(still_charged);
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::{
        auth::{self, Auth},
        envelope::OwnerEvent,
        hub::{self, EventUpdate, Hub},
        server::{ServerConfig, Shared},
    };
    use axum::body::to_bytes;
    use shellboy::protocol::{ApiError, Command, Origin, Response as OwnerReply};
    use std::{
        ffi::OsString,
        os::unix::{fs::PermissionsExt, process::ExitStatusExt},
        process::ExitStatus,
        sync::{Arc, Mutex},
    };

    struct Scratch(PathBuf);

    impl Scratch {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("studio-file-link-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    struct TestOwner(bool);
    impl Owner for TestOwner {
        fn is_local_ipc(&self) -> bool {
            self.0
        }
        async fn call(
            &self,
            _: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Result<OwnerReply<serde_json::Value>, ApiError> {
            panic!("file action must not issue Core calls")
        }
    }

    type Calls = Arc<Mutex<Vec<(PathBuf, Vec<OsString>)>>>;
    #[derive(Clone, Default)]
    struct Runner {
        fail: bool,
        calls: Calls,
    }
    impl RevealRunner for Runner {
        async fn run(&self, program: &Path, args: &[OsString]) -> std::io::Result<ExitStatus> {
            self.calls
                .lock()
                .unwrap()
                .push((program.to_owned(), args.to_vec()));
            Ok(ExitStatus::from_raw(if self.fail { 1 << 8 } else { 0 }))
        }
    }

    impl NativeRunner for Runner {
        async fn perform(
            &self,
            platform: Platform,
            action: Native,
            path: &Path,
            slot: &FileSlot,
        ) -> NativeCompletion {
            native_run(self, platform, action, path, slot).await
        }
    }

    struct UnconfirmedOpen;
    impl NativeRunner for UnconfirmedOpen {
        async fn perform(
            &self,
            _: Platform,
            action: Native,
            path: &Path,
            _: &FileSlot,
        ) -> NativeCompletion {
            assert_eq!(action, Native::OpenDocument);
            assert_eq!(path.file_name().unwrap(), "field notes.txt");
            NativeCompletion::Unconfirmed
        }
    }

    fn setup(local: bool, host: &str) -> (AppState<TestOwner>, HeaderMap) {
        let hub = Hub::new();
        hub.apply_events(
            Some((
                hub::connected(Some("fixture".into()), 95, None),
                OwnerEvent::Connected,
            )),
            [],
            None,
            vec![],
            EventUpdate::default(),
        );
        let auth = Auth::new("fixture".into());
        let cookie = format!(
            "{}={}",
            auth::cookie_name(8751),
            auth.issue_session().unwrap()
        );
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, host.parse().unwrap());
        headers.insert(header::ORIGIN, format!("http://{host}").parse().unwrap());
        headers.insert(header::COOKIE, cookie.parse().unwrap());
        let state = Shared::new(
            Arc::new(TestOwner(local)),
            hub,
            auth,
            ServerConfig {
                listen: "127.0.0.1:8751".parse().unwrap(),
                extra_hosts: vec!["example.test".into()],
                debug: false,
                data_dir: PathBuf::new(),
                config_dir: PathBuf::new(),
            },
        );
        (state, headers)
    }

    #[tokio::test]
    async fn no_auth_loopback_opens_and_extra_host_only_downloads() {
        let (mut state, mut headers) = setup(true, "localhost:8751");
        Arc::get_mut(&mut state).unwrap().auth = Arc::new(Auth::disabled());
        headers.remove(header::COOKIE);
        let peer = Some("127.0.0.1:50000".parse().unwrap());
        let dir = Scratch::new();
        let path = dir.path().join("field notes.txt");
        tokio::fs::write(&path, b"Atlas").await.unwrap();
        headers.insert(
            header::ORIGIN,
            "https://unrelated.test:8751".parse().unwrap(),
        );
        let runner = Runner::default();
        assert_eq!(
            act(&state, false, peer, &headers, link(&path), &runner)
                .await
                .unwrap_err(),
            Reason::Forbidden
        );
        assert!(runner.calls.lock().unwrap().is_empty());
        headers.insert(header::ORIGIN, "http://localhost:8751".parse().unwrap());
        let opened = act(&state, false, peer, &headers, link(&path), &runner)
            .await
            .unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(
                &to_bytes(opened.into_body(), 1024).await.unwrap()
            )
            .unwrap()["kind"],
            "opened"
        );
        headers.insert(header::HOST, "example.test:8751".parse().unwrap());
        headers.insert("sec-fetch-site", "same-site".parse().unwrap());
        let remote = Runner::default();
        for origin in [None, Some("https://unrelated.test:8751")] {
            headers.remove(header::ORIGIN);
            if let Some(origin) = origin {
                headers.insert(header::ORIGIN, origin.parse().unwrap());
            }
            assert_eq!(
                act(&state, false, peer, &headers, link(&path), &remote)
                    .await
                    .unwrap_err(),
                Reason::Forbidden
            );
        }
        headers.insert(header::ORIGIN, "https://example.test:8751".parse().unwrap());
        let response = act(&state, false, peer, &headers, link(&path), &remote)
            .await
            .unwrap();
        assert_eq!(response.headers()[OUTCOME], "download");
        assert_eq!(
            to_bytes(response.into_body(), 1024).await.unwrap().as_ref(),
            b"Atlas"
        );
        assert!(remote.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn authenticated_file_links_and_team_keep_their_post_admission() {
        let (mut state, mut headers) = setup(true, "example.test:8751");
        let peer = Some("127.0.0.1:50000".parse().unwrap());
        let dir = Scratch::new();
        let path = dir.path().join("notes.txt");
        tokio::fs::write(&path, b"notes").await.unwrap();
        // Fetch Metadata was not an admission requirement for either caller.
        headers.insert("sec-fetch-site", "cross-site".parse().unwrap());
        headers.append("sec-fetch-site", "same-site".parse().unwrap());
        let runner = Runner::default();
        let response = act(&state, false, peer, &headers, link(&path), &runner)
            .await
            .unwrap();
        assert_eq!(response.headers()[OUTCOME], "download");
        assert_eq!(
            to_bytes(response.into_body(), 1024).await.unwrap().as_ref(),
            b"notes"
        );

        // The Team front authenticates independently; its backend has no Studio cookie.
        Arc::get_mut(&mut state).unwrap().auth = Arc::new(Auth::disabled());
        headers.remove(header::COOKIE);
        let response = act(&state, true, peer, &headers, link(&path), &runner)
            .await
            .unwrap();
        assert_eq!(response.headers()[OUTCOME], "download");
        assert_eq!(
            to_bytes(response.into_body(), 1024).await.unwrap().as_ref(),
            b"notes"
        );
        assert!(runner.calls.lock().unwrap().is_empty());
    }

    fn link(path: &Path) -> FileLink {
        FileLink {
            instance: "fixture".into(),
            path: path.to_str().unwrap().into(),
            intent: Intent::Open,
        }
    }

    #[tokio::test]
    async fn document_opens_but_open_failure_downloads_the_same_bytes() {
        let (state, headers) = setup(true, "localhost:8751");
        let peer = Some("127.0.0.1:50000".parse().unwrap());
        let dir = Scratch::new();
        let path = dir.path().join("field notes.txt");
        tokio::fs::write(&path, b"Atlas").await.unwrap();
        let runner = Runner::default();
        let opened = act(&state, false, peer, &headers, link(&path), &runner)
            .await
            .unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(
                &to_bytes(opened.into_body(), 1024).await.unwrap()
            )
            .unwrap()["kind"],
            "opened"
        );
        let expected = [canonical(&path).await.unwrap().into_os_string()];
        assert_eq!(runner.calls.lock().unwrap().as_slice()[0].1, expected);
        let runner = Runner {
            fail: true,
            ..Runner::default()
        };
        let downloaded = act(&state, false, peer, &headers, link(&path), &runner)
            .await
            .unwrap();
        assert_eq!(downloaded.headers()[OUTCOME], "open_failed_download");
        assert_eq!(
            downloaded.headers()[header::CONTENT_DISPOSITION],
            "attachment; filename=\"download\"; filename*=UTF-8''field%20notes.txt"
        );
        assert_eq!(
            to_bytes(downloaded.into_body(), 1024)
                .await
                .unwrap()
                .as_ref(),
            b"Atlas"
        );
    }

    #[tokio::test]
    async fn unconfirmed_open_does_not_download() {
        let (state, headers) = setup(true, "localhost:8751");
        let peer = Some("127.0.0.1:50000".parse().unwrap());
        let dir = Scratch::new();
        let path = dir.path().join("field notes.txt");
        tokio::fs::write(&path, b"Atlas").await.unwrap();
        let reason = act(&state, false, peer, &headers, link(&path), &UnconfirmedOpen)
            .await
            .unwrap_err();
        assert_eq!(reason, Reason::NativeCompletionUnconfirmed);
        let response = reason.response();
        assert!(!response.headers().contains_key(OUTCOME));
        assert!(!response.headers().contains_key(header::CONTENT_DISPOSITION));
    }

    #[tokio::test]
    async fn executable_documents_and_sources_only_reveal_but_plain_folders_open() {
        let dir = Scratch::new();
        for (name, mode, expected) in [
            ("file.txt", 0o755, Native::Reveal),
            ("file.ts", 0o644, Native::Reveal),
            ("notes.MD", 0o644, Native::OpenDocument),
        ] {
            let path = dir.path().join(name);
            tokio::fs::write(&path, b"test").await.unwrap();
            tokio::fs::set_permissions(&path, std::fs::Permissions::from_mode(mode))
                .await
                .unwrap();
            assert_eq!(
                native_action(
                    &path,
                    &tokio::fs::metadata(&path).await.unwrap(),
                    Intent::Open
                ),
                expected
            );
        }
        for (name, expected) in [
            ("photos", Native::OpenFolder),
            ("bundle.app", Native::Reveal),
        ] {
            let path = dir.path().join(name);
            tokio::fs::create_dir(&path).await.unwrap();
            assert_eq!(
                native_action(
                    &path,
                    &tokio::fs::metadata(&path).await.unwrap(),
                    Intent::Open
                ),
                expected
            );
        }
    }

    #[tokio::test]
    async fn download_only_admission_cannot_launch_and_missing_is_typed() {
        let (state, headers) = setup(true, "example.test:8751");
        let runner = Runner::default();
        let dir = Scratch::new();
        let file = dir.path().join("field.txt");
        let mut no_origin = headers.clone();
        no_origin.remove(header::ORIGIN);
        assert_eq!(
            act(&state, false, None, &no_origin, link(&file), &runner)
                .await
                .unwrap_err(),
            Reason::Forbidden
        );
        let peer = Some("127.0.0.1:50000".parse().unwrap());
        assert_eq!(
            act(&state, false, peer, &headers, link(&file), &runner)
                .await
                .unwrap_err(),
            Reason::MissingFile
        );
        assert_eq!(
            Reason::from(ReadFileError::from(std::io::Error::from(
                std::io::ErrorKind::PermissionDenied
            ))),
            Reason::PermissionDenied
        );
        assert_eq!(
            act(&state, false, peer, &headers, link(dir.path()), &runner)
                .await
                .unwrap_err(),
            Reason::FolderNotDownloadable
        );
        tokio::fs::write(&file, b"Atlas").await.unwrap();
        let response = act(&state, false, peer, &headers, link(&file), &runner)
            .await
            .unwrap();
        assert_eq!(response.headers()[OUTCOME], "download");
        assert_eq!(
            to_bytes(response.into_body(), 1024).await.unwrap().as_ref(),
            b"Atlas"
        );
        let (state, headers) = setup(false, "localhost:8751");
        assert_eq!(
            act(&state, false, peer, &headers, link(&file), &runner)
                .await
                .unwrap_err(),
            Reason::RemoteCore
        );
        let mut stale = link(&file);
        stale.instance = "old".into();
        assert_eq!(
            act(&state, false, peer, &headers, stale, &runner)
                .await
                .unwrap_err(),
            Reason::OwnerChanged
        );
        assert!(runner.calls.lock().unwrap().is_empty());
    }
}
