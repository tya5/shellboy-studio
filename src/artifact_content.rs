//! Authenticated content for the exact owner-selected artifact version.
use crate::{owner::Owner, page_reads::PAGE_READ, server::AppState};
use axum::{
    Extension, Json,
    body::Body,
    extract::{ConnectInfo, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use shellboy::protocol::{ArtifactGetArgs, ArtifactSelected, Command, ErrorCode, PROTOCOL_VERSION};
use shellboy_protocol::wire_defaults::MAX_FRAME_BYTES;
use std::{
    net::SocketAddr,
    path::{Path, PathBuf},
};
use tokio::{
    io::{AsyncReadExt, AsyncSeekExt},
    time::Instant,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Target {
    thread_id: String,
    artifact_id: String,
    version: i64,
    action: Action,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Action {
    Preview,
    Open,
}

pub(crate) fn mime_type(mime: &str) -> &str {
    mime.split(';').next().unwrap_or_default().trim()
}

/// Text the artifact page shows itself. HTML is shown as a page in the Apps frame.
fn text_type(mime: &str) -> bool {
    let mime = mime_type(mime);
    mime.len() > 5
        && mime
            .get(..5)
            .is_some_and(|p| p.eq_ignore_ascii_case("text/"))
        && !mime.eq_ignore_ascii_case("text/html")
}

/// What the desktop hands to the system's own application: the page offers it for a PDF.
fn open_type(mime: &str) -> bool {
    mime_type(mime).eq_ignore_ascii_case("application/pdf")
}

pub(crate) fn local_path(uri: &str) -> Option<PathBuf> {
    if uri.chars().any(char::is_control) {
        return None;
    }
    let path = if Path::new(uri).is_absolute() {
        PathBuf::from(uri)
    } else {
        let parsed = url::Url::parse(uri).ok()?;
        if parsed.scheme() != "file"
            || parsed.host_str().is_some()
            || parsed.query().is_some()
            || parsed.fragment().is_some()
        {
            return None;
        }
        parsed.to_file_path().ok()?
    };
    let text = path.to_str()?;
    let shared = text.chars().take(2).all(|c| matches!(c, '/' | '\\'));
    if !path.is_absolute() || text.chars().any(char::is_control) || shared && !cfg!(windows) {
        return None;
    }
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        let mut components = path.components();
        if !matches!(components.next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
        {
            return None;
        }
        if components.any(|part| {
            let Component::Normal(name) = part else {
                return false;
            };
            let name = name.to_string_lossy();
            let stem = name
                .split('.')
                .next()
                .unwrap_or_default()
                .trim_end_matches(' ')
                .to_ascii_uppercase();
            name.contains(':')
                || matches!(
                    stem.as_str(),
                    "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
                )
                || ["COM", "LPT"].iter().any(|port| {
                    stem.strip_prefix(port).is_some_and(|n| {
                        matches!(
                            n,
                            "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                        )
                    })
                })
        }) {
            return None;
        }
    }
    Some(path)
}

/// Why a version could not be looked up. Only Core's own answer proves that there is none; a call
/// that failed, another error or a reply that does not read says nothing about the artifact.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LookupError {
    Missing,
    Unavailable,
}

impl LookupError {
    pub(crate) fn status(self) -> StatusCode {
        match self {
            Self::Missing => StatusCode::NOT_FOUND,
            Self::Unavailable => StatusCode::BAD_GATEWAY,
        }
    }
}

pub(crate) async fn content<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(target): Json<Target>,
) -> Response {
    if !crate::server::authorized(&state, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if target.version < 1
        || target.thread_id.is_empty()
        || target.artifact_id.is_empty()
        || matches!(target.action, Action::Open) && state.launcher.is_none()
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let permit = match target.action {
        Action::Preview => state.page_reads.permit(Instant::now() + PAGE_READ).await,
        // A press: the person sees the refusal at once and can press again.
        Action::Open => state
            .global
            .clone()
            .try_acquire_owned()
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE),
    };
    let _permit = match permit {
        Ok(permit) => permit,
        Err(status) => return status.into_response(),
    };
    let version = match resolve(
        state.owner.as_ref(),
        &target.thread_id,
        &target.artifact_id,
        target.version,
    )
    .await
    {
        Ok(version) => version,
        Err(error) => return error.status().into_response(),
    };
    let Some(mime) = version.version.mime else {
        return StatusCode::NO_CONTENT.into_response();
    };
    if !state.owner.is_local_ipc() {
        return StatusCode::NO_CONTENT.into_response();
    }
    match target.action {
        Action::Preview if text_type(&mime) => preview(&version.version.uri).await,
        Action::Open if open_type(&mime) => match local_path(&version.version.uri) {
            Some(path) => open_file(&path).await,
            None => StatusCode::NO_CONTENT.into_response(),
        },
        _ => StatusCode::NO_CONTENT.into_response(),
    }
}

pub(crate) async fn resolve<O: Owner>(
    owner: &O,
    thread: &str,
    artifact: &str,
    version: i64,
) -> Result<ArtifactSelected, LookupError> {
    resolve_at(owner, thread, artifact, version, None).await
}

pub(crate) async fn resolve_at<O: Owner>(
    owner: &O,
    thread: &str,
    artifact: &str,
    version: i64,
    instance: Option<&str>,
) -> Result<ArtifactSelected, LookupError> {
    let command = Command::ArtifactGet(ArtifactGetArgs {
        artifact_id: artifact.into(),
        version: Some(version),
        cursor: None,
        limit: None,
    });
    let reply = match instance {
        Some(instance) => owner.call_selected(instance, command, None, None).await,
        None => owner.call(command, None, None).await,
    }
    .map_err(|_| LookupError::Unavailable)?;
    if reply.protocol_version != PROTOCOL_VERSION {
        return Err(LookupError::Unavailable);
    }
    if !reply.ok {
        let code = reply.error.map(|error| error.code);
        return Err(match code {
            Some(ErrorCode::TargetUnavailable) => LookupError::Missing,
            _ => LookupError::Unavailable,
        });
    }
    let selected = reply
        .result
        .and_then(|value| serde_json::from_value::<ArtifactSelected>(value).ok())
        .filter(|row| row.artifact_id == artifact && row.version.version == version)
        .ok_or(LookupError::Unavailable)?;
    // Core's row is the evidence: this artifact belongs to another Thread.
    if selected.thread_id != thread {
        return Err(LookupError::Missing);
    }
    Ok(selected)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RevealTarget {
    thread_id: String,
    artifact_id: String,
    version: i64,
}

#[derive(Clone, Copy)]
pub(crate) enum Platform {
    Mac,
    Windows,
    Linux,
}

impl Platform {
    pub(crate) fn current() -> Option<Self> {
        match std::env::consts::OS {
            "macos" => Some(Self::Mac),
            "windows" => Some(Self::Windows),
            "linux" => Some(Self::Linux),
            _ => None,
        }
    }
    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::Mac => "finder",
            Self::Windows => "explorer",
            Self::Linux => "folder",
        }
    }
}

fn reveal_error(status: StatusCode, code: &str) -> Response {
    (status, Json(serde_json::json!({ "code": code }))).into_response()
}

pub(crate) fn reveal_route<O: Owner>() -> axum::routing::MethodRouter<AppState<O>> {
    reveal_route_with::<O, _>(SystemRunner)
}

fn reveal_route_with<O: Owner, R: RevealRunner>(
    runner: R,
) -> axum::routing::MethodRouter<AppState<O>> {
    axum::routing::post(reveal::<O, R>).layer(Extension(runner))
}

async fn reveal<O: Owner, R: RevealRunner>(
    State(state): State<AppState<O>>,
    // A Team front reaches the bridge without a browser's address: never this computer.
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    Extension(runner): Extension<R>,
    Json(target): Json<RevealTarget>,
) -> Response {
    let Some(platform) = crate::locations::reveal_platform(
        &state,
        peer.map(|Extension(ConnectInfo(peer))| peer),
        &headers,
    ) else {
        return reveal_error(StatusCode::FORBIDDEN, "not_local");
    };
    if target.version < 1 || target.thread_id.is_empty() || target.artifact_id.is_empty() {
        return reveal_error(StatusCode::NOT_FOUND, "unknown_artifact");
    }
    let Ok(_permit) = state.global.clone().try_acquire_owned() else {
        return reveal_error(StatusCode::SERVICE_UNAVAILABLE, "busy");
    };
    let selected = match resolve(
        state.owner.as_ref(),
        &target.thread_id,
        &target.artifact_id,
        target.version,
    )
    .await
    {
        Ok(selected) => selected,
        Err(error) => {
            let code = match error {
                LookupError::Missing => "unknown_artifact",
                LookupError::Unavailable => "reveal_failed",
            };
            return reveal_error(error.status(), code);
        }
    };
    let Some(path) = reveal_path(&selected.version.uri).await else {
        return reveal_error(StatusCode::NOT_FOUND, "file_unavailable");
    };
    reveal_response(&runner, platform, &path).await
}

async fn reveal_response(runner: &impl RevealRunner, platform: Platform, path: &Path) -> Response {
    match run_reveal(runner, platform, path).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(RevealError::Busy) => reveal_error(StatusCode::SERVICE_UNAVAILABLE, "busy"),
        Err(RevealError::Failed) => reveal_error(StatusCode::BAD_GATEWAY, "reveal_failed"),
    }
}

async fn reveal_path(uri: &str) -> Option<PathBuf> {
    let path = local_path(uri)?;
    let canonical = tokio::fs::canonicalize(&path).await.ok()?;
    // Do not redirect a registered path through a symlink or traversal into another location.
    #[cfg(windows)]
    let canonical = PathBuf::from(canonical.to_str()?.strip_prefix(r"\\?\")?);
    if path != canonical || !tokio::fs::metadata(&canonical).await.ok()?.is_file() {
        return None;
    }
    Some(canonical)
}

pub(crate) trait RevealRunner: Clone + Send + Sync + 'static {
    fn explorer_path(&self) -> Option<PathBuf> {
        None
    }
    fn run(
        &self,
        program: &Path,
        args: &[std::ffi::OsString],
    ) -> impl std::future::Future<Output = std::io::Result<std::process::ExitStatus>> + Send;
}

#[derive(Clone, Copy)]
pub(crate) struct SystemRunner;
impl RevealRunner for SystemRunner {
    #[cfg(windows)]
    fn explorer_path(&self) -> Option<PathBuf> {
        use std::{ffi::OsString, os::windows::ffi::OsStringExt};
        use windows_sys::Win32::System::SystemInformation::GetSystemWindowsDirectoryW;
        let mut buffer = [0u16; 260];
        // Query the OS, not the inherited environment or executable search path.
        let len = unsafe { GetSystemWindowsDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) }
            as usize;
        if len == 0 || len >= buffer.len() {
            return None;
        }
        let dir = PathBuf::from(OsString::from_wide(&buffer[..len]));
        dir.is_absolute().then(|| dir.join("explorer.exe"))
    }

    async fn run(
        &self,
        program: &Path,
        args: &[std::ffi::OsString],
    ) -> std::io::Result<std::process::ExitStatus> {
        use std::process::Stdio;
        tokio::process::Command::new(program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .status()
            .await
    }
}

// Bound concurrent file-manager launches across all reveal callers.
static REVEAL_SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);

#[derive(Debug)]
pub(crate) enum RevealError {
    Busy,
    Failed,
}

pub(crate) async fn run_reveal(
    runner: &impl RevealRunner,
    platform: Platform,
    path: &Path,
) -> Result<(), RevealError> {
    let _permit = REVEAL_SLOTS.try_acquire().map_err(|_| RevealError::Busy)?;
    let (program, args) = match platform {
        Platform::Mac => (
            PathBuf::from("/usr/bin/open"),
            vec!["-R".into(), path.into()],
        ),
        Platform::Windows => {
            let mut selection = std::ffi::OsString::from("/select,");
            selection.push(path);
            (
                runner
                    .explorer_path()
                    .filter(|path| path.is_absolute())
                    .ok_or(RevealError::Failed)?,
                vec![selection],
            )
        }
        Platform::Linux => (
            PathBuf::from("/usr/bin/xdg-open"),
            vec![path.parent().ok_or(RevealError::Failed)?.into()],
        ),
    };
    let status = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        runner.run(&program, &args),
    )
    .await
    .map_err(|_| RevealError::Failed)?
    .map_err(|_| RevealError::Failed)?;
    // Explorer can return 1 after successfully opening the requested location.
    (status.success() || (matches!(platform, Platform::Windows) && status.code() == Some(1)))
        .then_some(())
        .ok_or(RevealError::Failed)
}

pub(crate) struct OpenFile {
    file: tokio::fs::File,
    len: u64,
}

/// The metadata identity compared across viewer pages and around each read.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct ReadStamp {
    pub(crate) len: u64,
    modified: std::time::SystemTime,
    #[cfg(unix)]
    file_id: (u64, u64),
}

impl std::fmt::Display for ReadStamp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}

impl OpenFile {
    pub(crate) async fn read_stamp(&self) -> Result<ReadStamp, ReadFileError> {
        let meta = self.file.metadata().await?;
        #[cfg(unix)]
        use std::os::unix::fs::MetadataExt;
        Ok(ReadStamp {
            len: meta.len(),
            modified: meta.modified()?,
            #[cfg(unix)]
            file_id: (meta.dev(), meta.ino()),
        })
    }

    pub(crate) async fn read_page(
        mut self,
        offset: u64,
        size: u64,
        stamp: &ReadStamp,
    ) -> Result<Vec<u8>, ReadFileError> {
        if stamp.len != self.len || size > self.len.saturating_sub(offset) {
            return Err(ReadFileError::Refused);
        }
        let bytes = self.read_at(offset, size).await?;
        if self.read_stamp().await? != *stamp {
            return Err(ReadFileError::Refused);
        }
        Ok(bytes)
    }

    /// Exactly `size` bytes from `offset`, or a refusal when the file has become shorter.
    pub(crate) async fn read_at(
        &mut self,
        offset: u64,
        size: u64,
    ) -> Result<Vec<u8>, ReadFileError> {
        self.file.seek(std::io::SeekFrom::Start(offset)).await?;
        let mut bytes = Vec::new();
        (&mut self.file).take(size).read_to_end(&mut bytes).await?;
        if bytes.len() as u64 != size {
            return Err(ReadFileError::Refused);
        }
        Ok(bytes)
    }

    pub(crate) fn len(&self) -> u64 {
        self.len
    }

    pub(crate) fn stream(self) -> tokio_util::io::ReaderStream<tokio::io::Take<tokio::fs::File>> {
        // Appends after open cannot extend an in-flight response.
        tokio_util::io::ReaderStream::with_capacity(self.file.take(self.len), 64 * 1024)
    }

    pub(crate) async fn read_buffered(self) -> Result<Vec<u8>, ReadFileError> {
        self.read_bounded(MAX_FRAME_BYTES as u64).await
    }

    pub(crate) async fn read_bounded(self, limit: u64) -> Result<Vec<u8>, ReadFileError> {
        if self.len > limit {
            return Err(ReadFileError::TooLarge);
        }
        let mut bytes = Vec::new();
        self.file.take(self.len).read_to_end(&mut bytes).await?;
        Ok(bytes)
    }
}

#[derive(Debug)]
pub(crate) enum ReadFileError {
    Missing,
    Permission,
    Refused,
    TooLarge,
}

impl From<std::io::Error> for ReadFileError {
    fn from(error: std::io::Error) -> Self {
        match error.kind() {
            std::io::ErrorKind::NotFound => Self::Missing,
            std::io::ErrorKind::PermissionDenied => Self::Permission,
            _ => Self::Refused,
        }
    }
}

pub(crate) async fn open_regular(
    path: &Path,
    folder: Option<&Path>,
) -> Result<OpenFile, ReadFileError> {
    if local_path(path.to_str().ok_or(ReadFileError::Refused)?).is_none() {
        return Err(ReadFileError::Refused);
    }
    let canonical = tokio::fs::canonicalize(path).await?;
    let canonical = local_path(canonical.to_str().ok_or(ReadFileError::Refused)?)
        .ok_or(ReadFileError::Refused)?;
    if folder.is_some_and(|root| !canonical.starts_with(root)) {
        return Err(ReadFileError::Refused);
    }
    // Check before opening (notably on Windows); then verify the handle itself.
    if !tokio::fs::metadata(&canonical).await?.is_file() {
        return Err(ReadFileError::Refused);
    }
    let mut open = tokio::fs::OpenOptions::new();
    open.read(true);
    #[cfg(unix)]
    open.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    #[cfg(windows)]
    open.custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT);
    let file = open.open(canonical).await?;
    let metadata = file.metadata().await?;
    if !metadata.is_file() {
        return Err(ReadFileError::Refused);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err(ReadFileError::Refused);
        }
    }
    Ok(OpenFile {
        file,
        len: metadata.len(),
    })
}

async fn preview(uri: &str) -> Response {
    let unavailable = StatusCode::NO_CONTENT;
    let Some(path) = local_path(uri) else {
        return unavailable.into_response();
    };
    let Ok(file) = open_regular(&path, None).await else {
        return unavailable.into_response();
    };
    let Ok(bytes) = file.read_buffered().await else {
        return unavailable.into_response();
    };
    (
        [
            (header::CONTENT_TYPE, "application/octet-stream"),
            (header::CACHE_CONTROL, "no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (
                header::CONTENT_SECURITY_POLICY,
                "sandbox; default-src 'none'",
            ),
        ],
        Body::from(bytes),
    )
        .into_response()
}

async fn open_file(path: &Path) -> Response {
    if !tokio::fs::metadata(path).await.is_ok_and(|m| m.is_file()) {
        return StatusCode::NOT_FOUND.into_response();
    }
    if crate::launcher::open_artifact_file(path).await.is_ok() {
        StatusCode::OK.into_response()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}

#[cfg(test)]
mod reveal_tests {
    use super::*;
    use std::ffi::OsString;

    use crate::{
        auth::Auth,
        hub::Hub,
        server::{ServerConfig, Shared},
    };
    use axum::{Router, body::to_bytes, http::Request};
    use serde_json::{Value, json};
    use shellboy::protocol::{ApiError, Origin, Response as OwnerResponse};
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };
    use tower::ServiceExt;

    struct FakeOwner {
        local: bool,
        result: Value,
        reads: AtomicUsize,
    }
    impl Owner for FakeOwner {
        fn is_local_ipc(&self) -> bool {
            self.local
        }
        async fn call(
            &self,
            cmd: Command,
            operation: Option<String>,
            origin: Option<Origin>,
        ) -> Result<OwnerResponse<Value>, ApiError> {
            let Command::ArtifactGet(args) = cmd else {
                panic!("expected artifact.get")
            };
            assert_eq!(args.artifact_id, "report");
            assert_eq!(args.version, Some(2));
            assert!(operation.is_none() && origin.is_none());
            self.reads.fetch_add(1, Ordering::Relaxed);
            Ok(OwnerResponse::success("fixture", self.result.clone()))
        }
    }
    #[tokio::test]
    async fn no_auth_artifact_reveal_routes_require_a_direct_same_origin_browser() {
        if Platform::current().is_none() {
            return;
        }
        let root = crate::startup_attempt::ProgressTestDir::new();
        let path = root.path().join("report.txt");
        std::fs::write(&path, "fixture").unwrap();
        let canonical = std::fs::canonicalize(&path).unwrap();
        #[cfg(windows)]
        let canonical = PathBuf::from(canonical.to_str().unwrap().strip_prefix(r"\\?\").unwrap());
        let uri = canonical.to_str().unwrap();
        let owner = Arc::new(FakeOwner {
            local: true,
            reads: AtomicUsize::new(0),
            result: json!({"thread_id":"lead", "artifact_id":"report", "created_at":"fixture", "updated_at":"fixture",
                "version":{"version":2, "uri":uri, "title":"Report", "mime":null, "created_at":"fixture"}}),
        });
        #[derive(Clone, Default)]
        struct Runner(Arc<AtomicUsize>);
        impl RevealRunner for Runner {
            fn explorer_path(&self) -> Option<PathBuf> {
                Some(std::env::temp_dir().join("explorer.exe"))
            }
            async fn run(
                &self,
                _: &Path,
                _: &[OsString],
            ) -> std::io::Result<std::process::ExitStatus> {
                self.0.fetch_add(1, Ordering::Relaxed);
                Ok(exit_status(0))
            }
        }
        let runner = Runner::default();
        let app = Router::new()
            .route("/artifact-reveal", reveal_route_with(runner.clone()))
            .with_state(Shared::new(
                owner.clone(),
                Hub::new(),
                Auth::disabled(),
                ServerConfig {
                    listen: "127.0.0.1:8751".parse().unwrap(),
                    extra_hosts: vec!["tail.test".into()],
                    debug: false,
                    data_dir: root.path().into(),
                    config_dir: root.path().into(),
                },
            ));
        const HERE: &str = "127.0.0.1:50000";
        const OWN: (&str, &str) = ("127.0.0.1:8751", "http://127.0.0.1:8751");
        // Another name of the bridge is allowed, and still only the browser at this computer is served.
        for (case, peer, (host, origin), proxy, allowed) in [
            (
                "foreign origin",
                Some(HERE),
                (OWN.0, "https://cross.test"),
                false,
                false,
            ),
            (
                "foreign host",
                Some(HERE),
                ("cross.test", "https://cross.test"),
                false,
                false,
            ),
            (
                "another device by the allowed name",
                Some(HERE),
                ("tail.test", "https://tail.test"),
                false,
                false,
            ),
            ("a proxy", Some(HERE), OWN, true, false),
            ("another device", Some("192.0.2.7:50000"), OWN, false, false),
            ("a Team front", None, OWN, false, false),
            ("this computer", Some(HERE), OWN, false, true),
        ] {
            let mut req = Request::post("/artifact-reveal")
                .header(header::HOST, host)
                .header(header::ORIGIN, origin)
                .header(header::CONTENT_TYPE, "application/json");
            if proxy {
                req = req.header("x-forwarded-for", "192.0.2.7");
            }
            let mut req = req
                .body(Body::from(
                    r#"{"thread_id":"lead","artifact_id":"report","version":2}"#,
                ))
                .unwrap();
            if let Some(peer) = peer {
                req.extensions_mut()
                    .insert(ConnectInfo(peer.parse::<SocketAddr>().unwrap()));
            }
            let reveal = app.clone().oneshot(req).await.unwrap();
            assert_eq!(
                reveal.status(),
                if allowed {
                    StatusCode::NO_CONTENT
                } else {
                    StatusCode::FORBIDDEN
                },
                "{case}"
            );
            assert_eq!(runner.0.load(Ordering::Relaxed), usize::from(allowed));
            assert_eq!(owner.reads.load(Ordering::Relaxed), usize::from(allowed));
        }
    }

    #[test]
    fn reveal_rejects_client_paths() {
        let json = serde_json::json!({"thread_id":"lead","artifact_id":"report","version":1,"path":"/not/the/artifact"});
        assert!(serde_json::from_value::<RevealTarget>(json).is_err());
    }

    #[tokio::test]
    async fn reveal_post_refuses_nonlocal_owner_and_mismatched_results() {
        #[derive(Clone)]
        struct NeverRunner;
        impl RevealRunner for NeverRunner {
            fn explorer_path(&self) -> Option<PathBuf> {
                panic!("refusal reached runner")
            }
            async fn run(
                &self,
                _: &Path,
                _: &[OsString],
            ) -> std::io::Result<std::process::ExitStatus> {
                panic!("refusal reached runner")
            }
        }
        for (local, thread, artifact, version, status, code) in [
            (
                false,
                "lead",
                "report",
                2,
                StatusCode::FORBIDDEN,
                "not_local",
            ),
            (
                true,
                "other",
                "report",
                2,
                StatusCode::NOT_FOUND,
                "unknown_artifact",
            ),
            (
                true,
                "lead",
                "other",
                2,
                StatusCode::BAD_GATEWAY,
                "reveal_failed",
            ),
            (
                true,
                "lead",
                "report",
                3,
                StatusCode::BAD_GATEWAY,
                "reveal_failed",
            ),
            (
                true,
                "lead",
                "report",
                2,
                StatusCode::NOT_FOUND,
                "file_unavailable",
            ),
        ] {
            let owner = Arc::new(FakeOwner {
                local,
                reads: AtomicUsize::new(0),
                result: json!({
                    "thread_id": thread, "artifact_id": artifact, "created_at": "fixture", "updated_at": "fixture",
                    "version": {"version": version, "uri": "https://example.invalid/report", "title": "Report", "mime": null, "created_at": "fixture"},
                }),
            });
            let auth = Auth::new("fixture".into());
            let cookie = format!(
                "{}={}",
                crate::auth::cookie_name(8751),
                auth.issue_session().unwrap()
            );
            let state = Shared::new(
                owner.clone(),
                Hub::new(),
                auth,
                ServerConfig {
                    listen: "127.0.0.1:8751".parse().unwrap(),
                    extra_hosts: vec![],
                    debug: false,
                    data_dir: PathBuf::new(),
                    config_dir: PathBuf::new(),
                },
            );
            let mut req = Request::post("/artifact-reveal")
                .header(header::HOST, "127.0.0.1:8751")
                .header(header::ORIGIN, "http://127.0.0.1:8751")
                .header(header::COOKIE, cookie)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    r#"{"thread_id":"lead","artifact_id":"report","version":2}"#,
                ))
                .unwrap();
            req.extensions_mut().insert(ConnectInfo(
                "127.0.0.1:50000".parse::<SocketAddr>().unwrap(),
            ));
            let response = Router::new()
                .route("/artifact-reveal", reveal_route_with(NeverRunner))
                .with_state(state)
                .oneshot(req)
                .await
                .unwrap();
            assert_eq!(response.status(), status);
            let body = to_bytes(response.into_body(), 512).await.unwrap();
            assert_eq!(
                serde_json::from_slice::<Value>(&body).unwrap(),
                json!({"code":code})
            );
            assert_eq!(owner.reads.load(Ordering::Relaxed), usize::from(local));
        }
    }

    #[derive(Clone)]
    struct RecordingRunner(&'static str, Vec<OsString>);
    impl RevealRunner for RecordingRunner {
        fn explorer_path(&self) -> Option<PathBuf> {
            Some(std::env::temp_dir().join("Windows").join("explorer.exe"))
        }

        async fn run(
            &self,
            program: &Path,
            args: &[OsString],
        ) -> std::io::Result<std::process::ExitStatus> {
            let expected = if self.0 == "explorer" {
                self.explorer_path().unwrap()
            } else {
                PathBuf::from(self.0)
            };
            assert_eq!(program, expected);
            assert_eq!(args, self.1);
            Ok(exit_status(0))
        }
    }

    fn exit_status(code: u8) -> std::process::ExitStatus {
        #[cfg(unix)]
        use std::os::unix::process::ExitStatusExt;
        #[cfg(windows)]
        use std::os::windows::process::ExitStatusExt;
        #[cfg(unix)]
        let raw = i32::from(code) << 8;
        #[cfg(windows)]
        let raw = u32::from(code);
        std::process::ExitStatus::from_raw(raw)
    }

    #[tokio::test]
    async fn reveal_windows_accepts_only_success_and_explorer_handoff() {
        use axum::body::to_bytes;

        #[derive(Clone)]
        struct Runner(Option<u8>);
        impl RevealRunner for Runner {
            fn explorer_path(&self) -> Option<PathBuf> {
                Some(std::env::temp_dir().join("explorer.exe"))
            }

            async fn run(
                &self,
                _: &Path,
                _: &[OsString],
            ) -> std::io::Result<std::process::ExitStatus> {
                if let Some(code) = self.0 {
                    Ok(exit_status(code))
                } else {
                    Err(std::io::ErrorKind::NotFound.into())
                }
            }
        }
        let path = Path::new("/fixture/report.txt");
        assert_eq!(
            reveal_response(&Runner(Some(1)), Platform::Windows, path)
                .await
                .status(),
            StatusCode::NO_CONTENT
        );
        for (runner, platform) in [
            (Runner(None), Platform::Windows),
            (Runner(Some(2)), Platform::Windows),
            (Runner(Some(1)), Platform::Mac),
            (Runner(Some(1)), Platform::Linux),
        ] {
            let response = reveal_response(&runner, platform, path).await;
            assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
            let body = to_bytes(response.into_body(), 512).await.unwrap();
            assert_eq!(body.as_ref(), br#"{"code":"reveal_failed"}"#);
        }
    }

    #[tokio::test]
    async fn reveal_builds_file_manager_arguments_without_a_shell() {
        let file = Path::new("/fixture/my reports/example;notes.txt");
        for (platform, program, args) in [
            (
                Platform::Mac,
                "/usr/bin/open",
                vec!["-R".into(), file.into()],
            ),
            (
                Platform::Linux,
                "/usr/bin/xdg-open",
                vec![file.parent().unwrap().into()],
            ),
        ] {
            run_reveal(&RecordingRunner(program, args), platform, file)
                .await
                .unwrap();
        }
        run_reveal(
            &RecordingRunner(
                "explorer",
                vec![r"/select,C:\my reports\example.txt".into()],
            ),
            Platform::Windows,
            Path::new(r"C:\my reports\example.txt"),
        )
        .await
        .unwrap();
    }

    struct Cleanup(PathBuf);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[tokio::test]
    async fn unchanged_asset_stream_excludes_bytes_appended_after_open() {
        use futures_util::TryStreamExt;
        use std::io::Write;

        let dir =
            Cleanup(std::env::temp_dir().join(format!("studio-stream-{}", uuid::Uuid::new_v4())));
        std::fs::create_dir(&dir.0).unwrap();
        let asset = dir.0.join("asset.txt");
        std::fs::write(&asset, b"original").unwrap();
        let open = open_regular(&asset, None).await.unwrap();
        std::fs::OpenOptions::new()
            .append(true)
            .open(asset)
            .unwrap()
            .write_all(b"append")
            .unwrap();
        let content: Vec<_> = open.stream().try_collect().await.unwrap();
        assert_eq!(content.concat(), b"original");
    }

    #[tokio::test]
    async fn reveal_requires_a_canonical_regular_file_and_refuses_redirects() {
        let temp = std::env::temp_dir().join(format!(
            "studio-reveal-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir(&temp).unwrap();
        let _cleanup = Cleanup(temp.clone());
        let root = std::fs::canonicalize(temp).unwrap();
        #[cfg(windows)]
        let root = PathBuf::from(root.to_str().unwrap().strip_prefix(r"\\?\").unwrap());
        let inside = root.join("registered");
        std::fs::create_dir(&inside).unwrap();
        let file = inside.join("report.txt");
        let outside = root.join("outside.txt");
        std::fs::write(&file, "synthetic").unwrap();
        std::fs::write(&outside, "synthetic").unwrap();
        assert_eq!(reveal_path(file.to_str().unwrap()).await, Some(file));
        assert!(reveal_path(inside.to_str().unwrap()).await.is_none());
        assert!(
            reveal_path(inside.join("missing.txt").to_str().unwrap())
                .await
                .is_none()
        );
        assert!(
            reveal_path(inside.join("../outside.txt").to_str().unwrap())
                .await
                .is_none()
        );
        #[cfg(unix)]
        {
            let redirect = inside.join("link.txt");
            std::os::unix::fs::symlink(outside, &redirect).unwrap();
            assert!(reveal_path(redirect.to_str().unwrap()).await.is_none());
        }
    }
}
