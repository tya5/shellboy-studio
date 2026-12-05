//! Apps: small web apps in folders, hosted by the bridge on the Web UI's own port. Each page runs in a
//! sandboxed iframe with an opaque origin, reaches Shellboy only through the API forwarded by its parent
//! frame, and never sees the Web UI's token or cookie. See `docs/design/apps.md`.
//!
//! Bounds (limits, not performance claims): `MAX_HOSTED_APPS` hosted (a listing is one Core page of 32 per request); `MAX_FILE_SESSIONS` file
//! sessions, oldest dropped; `CALLS` backend calls at once; owner calls share the bridge's
//! global semaphore; one hub session per app while `thread.onChange` waits and 30 s after; one lifecycle
//! task per app while a page waits (data walks only for `data.onChange`). An unused host gives up its slot when a new app needs one.
mod backend;
pub mod catalog;
mod host;
mod launch_params;

use crate::{artifact_content, hub::Hub, owner::Owner};
use axum::{
    http::{Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use catalog::{Kind, Latest};
use serde_json::{Value, json};
use shellboy::protocol::Command;
use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex},
};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

pub use host::AppHost;

pub(crate) const GUIDE: &str = include_str!("README.md");
const CALLS: usize = 4;
/// Resident hosts, independent of catalogue paging (apps design: API).
pub const MAX_HOSTED_APPS: usize = 64;
/// FIFO file capabilities, not the authenticated session pool (apps design: sandbox).
const MAX_FILE_SESSIONS: usize = 256;
const INSTANCE_REGISTRY_BYTES: usize = 8192;
/// The only file of a static page, and the entry of an app.
const ENTRY: &str = "index.html";

/// A portable data directory component. Keep aligned with the Web route parser.
pub fn valid_instance_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 40
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// The one place that decides where an app's files are. A path on whatever host the Web UI was reached
/// by, so a tunnel that forwards one port carries apps too. Apps use relative URLs, so changing this
/// touches no app.
pub fn app_url(session: &str, entry: &str) -> String {
    format!("/a/{session}/{entry}")
}

/// What a file session serves: one exact saved version of one artifact, fixed when the session was
/// minted. Reopening or reloading reads the latest version again.
#[derive(Clone)]
struct Opened {
    thread: String,
    artifact: String,
    version: i64,
    /// A static page: only `ENTRY`, with no app API and no neighbouring files.
    page: bool,
}

type Fail = (&'static str, String);

/// An owner error as an app failure. An artifact the owner does not know is an app that is not there.
fn owner_fail(error: Value) -> Fail {
    let message = error["message"]
        .as_str()
        .unwrap_or("Core refused the request")
        .to_owned();
    match error["code"].as_str() {
        Some("target_unavailable") => ("app_not_found", message),
        _ => ("owner_failed", message),
    }
}

const CONTENT_UNREACHABLE: &str = "Content not reachable from here";

fn content_unreachable() -> Fail {
    ("content_unreachable", CONTENT_UNREACHABLE.to_owned())
}

/// Why an opened artifact file could not be read.
pub(crate) enum ReadFail {
    /// The registered file does not exist.
    Missing,
    Status(StatusCode),
}

impl From<artifact_content::ReadFileError> for ReadFail {
    fn from(error: artifact_content::ReadFileError) -> Self {
        use artifact_content::ReadFileError;
        match error {
            ReadFileError::Missing => Self::Missing,
            ReadFileError::Refused => Self::Status(StatusCode::NOT_FOUND),
            ReadFileError::TooLarge => Self::Status(StatusCode::PAYLOAD_TOO_LARGE),
        }
    }
}

pub struct Apps<O> {
    pub(crate) owner: Arc<O>,
    pub(crate) hub: Arc<Hub>,
    pub(crate) global: Arc<Semaphore>,
    pub(crate) calls: Semaphore,
    hosts: tokio::sync::Mutex<HashMap<String, Arc<AppHost<O>>>>,
    instance_writes: tokio::sync::Mutex<()>,
    /// Which version a file session serves. In memory: a restart ends them, and the Web UI opens again.
    sessions: Mutex<VecDeque<(String, Opened)>>,
    tasks: Mutex<Vec<tokio::task::JoinHandle<()>>>,
    cancel: CancellationToken,
}

impl<O: Owner> Apps<O> {
    pub fn new(
        owner: Arc<O>,
        hub: Arc<Hub>,
        global: Arc<Semaphore>,
        cancel: CancellationToken,
    ) -> Arc<Self> {
        Arc::new(Self {
            owner,
            hub,
            global,
            calls: Semaphore::new(CALLS),
            hosts: tokio::sync::Mutex::new(HashMap::new()),
            instance_writes: tokio::sync::Mutex::new(()),
            sessions: Mutex::new(VecDeque::new()),
            tasks: Mutex::new(Vec::new()),
            cancel,
        })
    }

    /// One owner read or call, under the bridge's shared call bound.
    pub(crate) async fn owner_value(&self, command: Command) -> Result<Value, Value> {
        let _permit = self
            .global
            .acquire()
            .await
            .map_err(|_| json!({"code":"shutting_down","message":"Studio is stopping"}))?;
        match self.owner.call(command, None, None).await {
            Ok(response) => {
                let value = serde_json::to_value(&response).unwrap_or(Value::Null);
                if value["ok"] == true {
                    Ok(value["result"].clone())
                } else {
                    Err(value["error"].clone())
                }
            }
            Err(api) => Err(serde_json::to_value(&api)
                .unwrap_or(json!({"code":"owner_call_failed","message":api.message}))),
        }
    }

    async fn latest(&self, name: &str) -> Result<Latest, Fail> {
        catalog::latest(&|command| self.owner_value(command), name)
            .await
            .map_err(owner_fail)
    }

    /// One owner page of apps, either Thread-scoped or across all Threads.
    pub async fn list(&self, thread: Option<&str>, cursor: Option<&str>) -> Result<Value, Fail> {
        if thread == Some("") {
            return Err((
                "invalid_args",
                "Name the Thread whose apps to list".to_owned(),
            ));
        }
        let (mut apps, next_cursor) = catalog::list(
            &|command| self.owner_value(command),
            thread,
            cursor.map(str::to_owned),
        )
        .await
        .map_err(owner_fail)?;
        if self.owner.is_local_ipc() {
            for app in &mut apps {
                if let Some(folder) = artifact_content::local_path(&app.folder.to_string_lossy()) {
                    app.instances = Self::read_instances(&folder).await?;
                }
            }
        }
        Ok(json!({"apps": apps, "next_cursor": next_cursor}))
    }

    /// The app host for an artifact whose latest version is an app. A host is replaced when the app's
    /// folder changed, and an unused one is dropped when the table is full.
    async fn host(self: &Arc<Self>, name: &str) -> Result<(Arc<AppHost<O>>, Latest), Fail> {
        let latest = self.latest(name).await?;
        let host = self.host_at(name, &latest).await?;
        Ok((host, latest))
    }

    async fn host_at(
        self: &Arc<Self>,
        name: &str,
        latest: &Latest,
    ) -> Result<Arc<AppHost<O>>, Fail> {
        let Some(Kind::App(folder)) = latest.kind() else {
            return Err((
                "not_an_app",
                format!("{name} is not a shellboy-app: artifact"),
            ));
        };
        let folder = artifact_content::local_path(&folder.to_string_lossy())
            .filter(|_| self.owner.is_local_ipc())
            .ok_or_else(content_unreachable)?;
        let mut hosts = self.hosts.lock().await;
        if let Some(h) = hosts.get(name)
            && h.dir == folder
        {
            return Ok(h.clone());
        }
        if !hosts.contains_key(name) && hosts.len() >= MAX_HOSTED_APPS {
            hosts.retain(|_, host| Arc::strong_count(host) > 1);
            if hosts.len() >= MAX_HOSTED_APPS {
                return Err(("too_many_apps", "Too many apps are open".to_owned()));
            }
        }
        let host = AppHost::new(name.to_owned(), folder, self.clone());
        hosts.insert(name.to_owned(), host.clone());
        Ok(host)
    }

    async fn read_instances(folder: &std::path::Path) -> Result<Vec<String>, Fail> {
        let path = folder.join(".instances.json");
        use tokio::io::AsyncReadExt;
        let file = match tokio::fs::File::open(path).await {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(("io_failed", e.to_string())),
        };
        let mut bytes = Vec::new();
        file.take((INSTANCE_REGISTRY_BYTES + 1) as u64)
            .read_to_end(&mut bytes)
            .await
            .map_err(|e| ("io_failed", e.to_string()))?;
        if bytes.len() > INSTANCE_REGISTRY_BYTES {
            return Err(("invalid_instances", "Instance registry is too large".into()));
        }
        let names: Vec<String> =
            serde_json::from_slice(&bytes).map_err(|e| ("invalid_instances", e.to_string()))?;
        if names.iter().any(|n| !valid_instance_name(n)) {
            return Err(("invalid_instances", "Invalid instance registry".into()));
        }
        Ok(names)
    }

    pub async fn add_instance(self: &Arc<Self>, name: &str, instance: &str) -> Result<Value, Fail> {
        if !valid_instance_name(instance) {
            return Err(("invalid_instance", "Invalid instance name".into()));
        }
        let _guard = self.instance_writes.lock().await;
        let (host, latest) = self.host(name).await?;
        let mut names = Self::read_instances(&host.dir).await?;
        if names.iter().any(|n| n == instance) {
            return Ok(json!({"changed": false}));
        }
        names.push(instance.to_owned());
        names.sort();
        let path = host.dir.join(".instances.json");
        let tmp = host.dir.join(format!(".{}.tmp", uuid::Uuid::new_v4()));
        let bytes = serde_json::to_vec(&names).map_err(|e| ("io_failed", e.to_string()))?;
        if bytes.len() > INSTANCE_REGISTRY_BYTES {
            return Err((
                "too_many_instances",
                "Instance registry is too large".into(),
            ));
        }
        tokio::fs::write(&tmp, bytes)
            .await
            .map_err(|e| ("io_failed", e.to_string()))?;
        if let Err(e) = tokio::fs::rename(&tmp, &path).await {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(("io_failed", e.to_string()));
        }
        Ok(json!({"changed": true, "thread": latest.thread}))
    }

    /// Resolve the current declarations without opening a file session.
    pub(crate) async fn launch_spec(&self, name: &str) -> Result<Value, Fail> {
        let latest = self.latest(name).await?;
        let params = self.launch_declarations(&latest).await?;
        Ok(json!({ "name": name, "title": latest.title, "params": params }))
    }

    pub(crate) async fn resolve_link(&self, folder: &str) -> Result<Value, Fail> {
        let latest = catalog::resolve_folder(&|command| self.owner_value(command), folder).await?;
        let params = self.launch_declarations(&latest).await?;
        Ok(json!({ "name": latest.artifact, "title": latest.title, "params": params }))
    }

    async fn launch_declarations(
        &self,
        latest: &Latest,
    ) -> Result<Vec<launch_params::Param>, Fail> {
        if !self.owner.is_local_ipc() {
            return Err(content_unreachable());
        }
        match latest.kind() {
            Some(Kind::App(folder)) => {
                let folder = artifact_content::local_path(folder.to_str().unwrap_or_default())
                    .ok_or_else(content_unreachable)?;
                let _permit = self
                    .global
                    .acquire()
                    .await
                    .map_err(|_| content_unreachable())?;
                launch_params::read(&folder).await
            }
            Some(Kind::Page) => Ok(Vec::new()),
            None => Err((
                "not_an_app",
                "Artifact is not an app or an HTML page".into(),
            )),
        }
    }

    /// A relative URL that serves the artifact's latest version: a fresh session in the path. An app
    /// gets a host (and the API); a `text/html` artifact of any other kind is one static page.
    pub async fn open(self: &Arc<Self>, name: &str) -> Result<Value, Fail> {
        self.open_with_params(name, None).await
    }

    pub(crate) async fn open_with_params(
        self: &Arc<Self>,
        name: &str,
        values: Option<&Value>,
    ) -> Result<Value, Fail> {
        let latest = self.latest(name).await?;
        if !self.owner.is_local_ipc() {
            return Err(content_unreachable());
        }
        // Legacy opens keep their behavior until the form and routes are switched over.
        let params = if let Some(values) = values {
            let values: launch_params::Values =
                serde_json::from_value(values.clone()).map_err(|_| {
                    (
                        "invalid_params",
                        "Launch parameters must be an object of strings".into(),
                    )
                })?;
            let params = self.launch_declarations(&latest).await?;
            launch_params::validate(&params, &values)
                .map_err(|message| ("invalid_params", message.into()))?;
            Some(values)
        } else {
            None
        };
        let page = match latest.kind() {
            Some(Kind::App(_)) => {
                self.host_at(name, &latest).await?;
                false
            }
            Some(Kind::Page) if artifact_content::local_path(&latest.uri).is_some() => true,
            Some(Kind::Page) => return Err(content_unreachable()),
            None => {
                return Err((
                    "not_an_app",
                    format!("{name} is neither a shellboy-app: folder nor an HTML page"),
                ));
            }
        };
        let session = uuid::Uuid::new_v4().simple().to_string();
        {
            let mut sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
            while sessions.len() >= MAX_FILE_SESSIONS {
                sessions.pop_front();
            }
            sessions.push_back((
                session.clone(),
                Opened {
                    thread: latest.thread.clone(),
                    artifact: latest.artifact.clone(),
                    version: latest.version,
                    page,
                },
            ));
        }
        let mut result = json!({"name": name, "url": app_url(&session, ENTRY), "thread": latest.thread, "title": latest.title, "page": page});
        if let Some(params) = params {
            result["params"] = json!(params);
        }
        Ok(result)
    }

    /// One API call, with the app named by the parent frame and never by the page.
    pub async fn call(self: &Arc<Self>, name: &str, op: &str, args: Value) -> Value {
        self.call_instance(name, op, args, None).await
    }

    pub async fn call_instance(
        self: &Arc<Self>,
        name: &str,
        op: &str,
        args: Value,
        instance: Option<&str>,
    ) -> Value {
        match self.host(name).await {
            Ok((host, latest)) => host.call(op, args, instance, &latest).await,
            Err((code, message)) => {
                json!({"ok": false, "error": {"code": code, "message": message}})
            }
        }
    }

    /// One local file of an opened artifact version.
    pub async fn file(self: &Arc<Self>, session: &str, path: &str, method: &Method) -> Response {
        let opened = {
            let sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
            sessions
                .iter()
                .find(|(s, _)| s == session)
                .map(|(_, opened)| opened.clone())
        };
        let Some(opened) = opened else {
            return StatusCode::NOT_FOUND.into_response();
        };
        host::serve_file(self, &opened, method, path).await
    }

    async fn open_file(
        &self,
        opened: &Opened,
        relative: Option<&std::path::Path>,
    ) -> Result<
        (
            artifact_content::OpenFile,
            tokio::sync::OwnedSemaphorePermit,
        ),
        ReadFail,
    > {
        let refused = ReadFail::Status(StatusCode::NOT_FOUND);
        if !self.owner.is_local_ipc() {
            return Err(refused);
        }
        let permit = self
            .global
            .clone()
            .try_acquire_owned()
            .map_err(|_| ReadFail::Status(StatusCode::SERVICE_UNAVAILABLE))?;
        let selected = artifact_content::resolve(
            self.owner.as_ref(),
            &opened.thread,
            &opened.artifact,
            opened.version,
        )
        .await
        .ok_or(ReadFail::Status(StatusCode::NOT_FOUND))?;
        let uri = selected.version.uri;
        let (path, root) = if let Some(relative) = relative {
            let folder =
                catalog::app_folder(&uri).ok_or(ReadFail::Status(StatusCode::NOT_FOUND))?;
            let folder = artifact_content::local_path(folder.to_str().unwrap_or_default())
                .ok_or(ReadFail::Status(StatusCode::NOT_FOUND))?;
            let root =
                tokio::fs::canonicalize(folder)
                    .await
                    .map_err(|error| match error.kind() {
                        std::io::ErrorKind::NotFound => ReadFail::Missing,
                        _ => ReadFail::Status(StatusCode::NOT_FOUND),
                    })?;
            (root.join(relative), Some(root))
        } else {
            (
                artifact_content::local_path(&uri)
                    .ok_or(ReadFail::Status(StatusCode::NOT_FOUND))?,
                None,
            )
        };
        let file = artifact_content::open_regular(&path, root.as_deref()).await?;
        Ok((file, permit))
    }

    /// The guide a model reads, served beside `api.js`, so it always matches the bridge's app API.
    pub fn guide() -> Response {
        (
            [
                (header::CONTENT_TYPE, "text/markdown; charset=utf-8"),
                (header::CACHE_CONTROL, "no-cache"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            GUIDE,
        )
            .into_response()
    }

    pub fn api_js() -> Response {
        (
            [
                (header::CONTENT_TYPE, "text/javascript; charset=utf-8"),
                (header::CACHE_CONTROL, "no-cache"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            host::API_JS,
        )
            .into_response()
    }

    pub fn ui_css() -> Response {
        (
            [
                (header::CONTENT_TYPE, "text/css; charset=utf-8"),
                (header::CACHE_CONTROL, "no-cache"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            host::UI_CSS,
        )
            .into_response()
    }

    pub(crate) fn cancel_token(&self) -> CancellationToken {
        self.cancel.clone()
    }

    /// A task that ends on `cancel`. Finished ones are dropped here, so the list stays short.
    pub(crate) fn keep_task(&self, task: tokio::task::JoinHandle<()>) {
        let mut tasks = self.tasks.lock().unwrap_or_else(|p| p.into_inner());
        tasks.retain(|t| !t.is_finished());
        tasks.push(task);
    }

    /// After `cancel`: wait for the watcher tasks.
    pub async fn stopped(&self) {
        let tasks = std::mem::take(&mut *self.tasks.lock().unwrap_or_else(|p| p.into_inner()));
        for task in tasks {
            let _ = task.await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn instance_names_are_safe_path_components() {
        for name in ["a", "A_2", "x-y"] {
            assert!(valid_instance_name(name));
        }
        for name in ["", ".", "..", "a/b", "a\\b", "%2f", "a.b", "日本"] {
            assert!(!valid_instance_name(name), "{name}");
        }
        assert!(!valid_instance_name(&"a".repeat(41)));
    }

    #[test]
    fn a_url_is_a_path_so_any_host_or_tunnel_carries_it() {
        assert_eq!(
            app_url("abc", "pages/index.html"),
            "/a/abc/pages/index.html"
        );
    }
}
