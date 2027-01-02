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
mod viewer_file;

use crate::{
    artifact_content,
    hub::Hub,
    owner::Owner,
    page_reads::{PAGE_READ, PageReads},
};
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
use tokio::{sync::Semaphore, time::Instant};
use tokio_util::sync::CancellationToken;

pub use host::AppHost;

pub(crate) const GUIDE: &str = include_str!("README.md");
const CALLS: usize = 4;
/// Resident hosts, independent of catalogue paging (apps design: API).
pub const MAX_HOSTED_APPS: usize = 64;
/// FIFO file capabilities, not the authenticated session pool (apps design: sandbox).
const MAX_FILE_SESSIONS: usize = 256;
/// The only file of a static page, and the entry of an app.
const ENTRY: &str = "index.html";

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
    viewer: Option<viewer_file::Grant>,
    embedded: Option<Embedded>,
    /// Ends with the session: whatever removes it cancels this, and with it the reads it queued.
    retired: CancellationToken,
    /// The Core that admitted the launch. Another one ends it.
    instance: String,
    /// The page connection that asked. An embedded session ends with it; any other, until its page is first served.
    scope: ConnectionScope,
    /// The launch page was served, so an App shows it: losing the connection no longer ends the session.
    claimed: bool,
}

#[derive(Clone)]
struct Embedded {
    name: String,
    latest: Latest,
}

#[derive(Clone, Debug)]
pub(crate) struct ConnectionScope {
    id: uuid::Uuid,
    closed: CancellationToken,
}

impl ConnectionScope {
    pub(crate) fn new() -> Self {
        Self {
            id: uuid::Uuid::new_v4(),
            closed: CancellationToken::new(),
        }
    }
}

impl Opened {
    fn retire(&self) {
        self.retired.cancel();
    }
}

fn end_unless(sessions: &mut VecDeque<(String, Opened)>, stands: impl Fn(&Opened) -> bool) {
    sessions.retain(|(_, opened)| {
        let stands = stands(opened);
        if !stands {
            opened.retire();
        }
        stands
    });
}

type Fail = (&'static str, String);
type Launches = VecDeque<(String, Opened)>;
type Hosted<O> = (Arc<AppHost<O>>, Latest);

#[derive(Debug)]
pub(crate) enum OpenIntent {
    Ordinary,
    /// `folder_key`: the folder a question's link resolved to (Studio issue 743); a named layout slot has none.
    Embedded {
        instance: String,
        thread: String,
        folder_key: Option<String>,
    },
    PortableOpen {
        instance: String,
        folder_key: String,
    },
    PortableFocus {
        instance: String,
        folder_key: String,
    },
}

impl OpenIntent {
    pub(crate) fn is_portable(&self) -> bool {
        matches!(self, Self::PortableOpen { .. } | Self::PortableFocus { .. })
    }
}

pub(crate) struct LaunchFail(pub &'static str, pub String, pub Option<Value>);

impl From<Fail> for LaunchFail {
    fn from((code, message): Fail) -> Self {
        Self(code, message, None)
    }
}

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
            ReadFileError::Refused | ReadFileError::Permission => {
                Self::Status(StatusCode::NOT_FOUND)
            }
            ReadFileError::TooLarge => Self::Status(StatusCode::PAYLOAD_TOO_LARGE),
        }
    }
}

pub struct Apps<O> {
    pub(crate) owner: Arc<O>,
    pub(crate) hub: Arc<Hub>,
    pub(crate) global: Arc<Semaphore>,
    pub(crate) page_reads: PageReads,
    pub(crate) calls: Semaphore,
    hosts: tokio::sync::Mutex<HashMap<String, Arc<AppHost<O>>>>,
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
        let apps = Arc::new(Self {
            owner,
            hub,
            page_reads: PageReads::new(global.clone(), cancel.clone()),
            global,
            calls: Semaphore::new(CALLS),
            hosts: tokio::sync::Mutex::new(HashMap::new()),
            sessions: Mutex::new(VecDeque::new()),
            tasks: Mutex::new(Vec::new()),
            cancel,
        });
        let weak = Arc::downgrade(&apps);
        let _ = apps.hub.core_replaced.set(Box::new(move |old| {
            if let Some(apps) = weak.upgrade() {
                end_unless(&mut apps.sessions(), |opened| opened.instance != old);
            }
        }));
        apps
    }

    /// One owner read or call, under the bridge's shared call bound.
    pub(crate) async fn owner_value(&self, command: Command) -> Result<Value, Value> {
        self.owner_value_at(command, None).await
    }

    pub(super) async fn owner_value_at(
        &self,
        command: Command,
        instance: Option<&str>,
    ) -> Result<Value, Value> {
        let _permit = self
            .global
            .acquire()
            .await
            .map_err(|_| json!({"code":"shutting_down","message":"Studio is stopping"}))?;
        let response = match instance {
            Some(instance) => {
                self.owner
                    .call_selected(instance, command, None, None)
                    .await
            }
            None => self.owner.call(command, None, None).await,
        };
        match response {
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

    async fn latest(&self, name: &str, core: Option<&str>) -> Result<Latest, Fail> {
        catalog::latest(&|command| self.owner_value_at(command, core), name)
            .await
            .map_err(owner_fail)
    }

    async fn installed_app(
        &self,
        instance: &str,
        name: &str,
        thread: &str,
    ) -> Result<Option<Latest>, Fail> {
        if name.is_empty() || thread.is_empty() {
            return Err((
                "invalid_args",
                "An App name and owning Thread are required".into(),
            ));
        }
        match catalog::latest(
            &|command| self.owner_value_at(command, Some(instance)),
            name,
        )
        .await
        .map_err(owner_fail)
        {
            Ok(latest) => Ok((latest.thread == thread
                && matches!(latest.kind(), Some(Kind::App(_))))
            .then_some(latest)),
            Err(("app_not_found", _)) => Ok(None),
            Err(error) => Err(error),
        }
    }

    pub(crate) async fn availability(
        &self,
        instance: &str,
        name: &str,
        thread: &str,
    ) -> Result<Value, Fail> {
        let installed = self.installed_app(instance, name, thread).await?.is_some();
        Ok(json!({ "installed": installed }))
    }

    /// One owner page of apps, either Thread-scoped or across all Threads.
    pub async fn list(&self, thread: Option<&str>, cursor: Option<&str>) -> Result<Value, Fail> {
        if thread == Some("") {
            return Err((
                "invalid_args",
                "Name the Thread whose apps to list".to_owned(),
            ));
        }
        let (apps, next_cursor) = catalog::list(
            &|command| self.owner_value(command),
            thread,
            cursor.map(str::to_owned),
        )
        .await
        .map_err(owner_fail)?;
        Ok(json!({"apps": apps, "next_cursor": next_cursor}))
    }

    /// The app host for an artifact whose latest version is an app. A host is replaced when the app's
    /// folder changed, and an unused one is dropped when the table is full.
    async fn host(self: &Arc<Self>, name: &str, core: Option<&str>) -> Result<Hosted<O>, Fail> {
        let latest = self.latest(name, core).await?;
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

    /// Resolve the current declarations without opening a file session.
    pub(crate) async fn launch_spec(&self, name: &str) -> Result<Value, Fail> {
        let latest = self.latest(name, None).await?;
        let params = self.launch_declarations(&latest).await?;
        Ok(json!({ "name": name, "title": latest.title, "params": params.params }))
    }

    pub(crate) async fn resolve_link(
        &self,
        instance: &str,
        folder: &str,
    ) -> Result<Value, LaunchFail> {
        let found = catalog::resolve_folder(
            &|command| self.owner_value_at(command, Some(instance)),
            folder,
        )
        .await?;
        if found.len() != 1 {
            let candidates: Vec<_> = found
                .iter()
                .map(|app| json!({"name": app.artifact, "title": app.title, "thread": app.thread, "folder_key": app.folder_key()}))
                .collect();
            return Err(LaunchFail(
                "duplicate_app",
                "Several registered apps have that folder name".into(),
                Some(json!({"candidates": candidates})),
            ));
        }
        let latest = &found[0];
        Ok(
            json!({ "name": latest.artifact, "title": latest.title, "folder_key": latest.folder_key() }),
        )
    }

    async fn launch_declarations(&self, latest: &Latest) -> Result<launch_params::Manifest, Fail> {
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
            Some(Kind::Page) => Ok(launch_params::Manifest::default()),
            None => Err((
                "not_an_app",
                "Artifact is not an app or an HTML page".into(),
            )),
        }
    }

    /// A relative URL that serves the artifact's latest version: a fresh session in the path. An app
    /// gets a host (and the API); a `text/html` artifact of any other kind is one static page.
    pub async fn open(self: &Arc<Self>, name: &str) -> Result<Value, Fail> {
        self.open_at(name, None, &OpenIntent::Ordinary, &ConnectionScope::new())
            .await
            .map_err(|LaunchFail(code, message, _)| (code, message))
    }

    pub(crate) async fn open_at(
        self: &Arc<Self>,
        name: &str,
        values: Option<&Value>,
        intent: &OpenIntent,
        scope: &ConnectionScope,
    ) -> Result<Value, LaunchFail> {
        let core = match intent {
            OpenIntent::PortableOpen { instance, .. }
            | OpenIntent::PortableFocus { instance, .. }
            | OpenIntent::Embedded { instance, .. } => instance.clone(),
            OpenIntent::Ordinary => self.view()?.1,
        };
        let latest = match intent {
            OpenIntent::Ordinary => self.latest(name, Some(&core)).await?,
            OpenIntent::Embedded {
                instance,
                thread,
                folder_key,
            } => {
                let latest = self
                    .installed_app(instance, name, thread)
                    .await?
                    .ok_or_else(|| {
                        LaunchFail::from((
                            "app_scope",
                            "App is not installed in the selected Thread".into(),
                        ))
                    })?;
                if folder_key
                    .as_ref()
                    .is_some_and(|key| latest.folder_key().as_ref() != Some(key))
                {
                    return Err((
                        "app_link_expired",
                        "This app no longer matches the resolved folder".into(),
                    )
                        .into());
                }
                latest
            }
            OpenIntent::PortableOpen {
                instance,
                folder_key,
            }
            | OpenIntent::PortableFocus {
                instance,
                folder_key,
            } => {
                let latest = catalog::latest(
                    &|command| self.owner_value_at(command, Some(instance)),
                    name,
                )
                .await
                .map_err(|error| match owner_fail(error) {
                    ("app_not_found", _) => (
                        "app_link_expired",
                        "The resolved app is no longer registered".into(),
                    ),
                    other => other,
                })?;
                if !latest.folder_key().is_some_and(|key| key == *folder_key) {
                    return Err((
                        "app_link_expired",
                        "This app no longer matches the resolved folder".into(),
                    )
                        .into());
                }
                if matches!(intent, OpenIntent::PortableFocus { .. }) {
                    return Ok(json!({"name": name, "folder_key": folder_key}));
                }
                latest
            }
        };
        if !self.owner.is_local_ipc() {
            return Err(content_unreachable().into());
        }
        let params: launch_params::Values = values
            .map(|value| serde_json::from_value(value.clone()))
            .transpose()
            .map_err(|_| {
                (
                    "invalid_params",
                    "Launch parameters must be an object of strings".into(),
                )
            })?
            .unwrap_or_default();
        let declarations = self.launch_declarations(&latest).await?;
        if matches!(intent, OpenIntent::Embedded { .. }) && declarations.viewer_file {
            return Err(("app_scope", "File viewers must open in Apps".into()).into());
        }
        launch_params::validate(&declarations.params, &params).map_err(|(message, field)| {
            LaunchFail(
                "invalid_params",
                message.into(),
                field.map(|parameter| json!({"parameter": parameter})),
            )
        })?;
        let page = match latest.kind() {
            Some(Kind::App(_)) => {
                self.host_at(name, &latest).await?;
                false
            }
            Some(Kind::Page) if artifact_content::local_path(&latest.uri).is_some() => true,
            Some(Kind::Page) => return Err(content_unreachable().into()),
            None => {
                return Err((
                    "not_an_app",
                    format!("{name} is neither a shellboy-app: folder nor an HTML page"),
                )
                    .into());
            }
        };
        let viewer = if declarations.viewer_file {
            let path = params.get("path").expect("validated required path");
            Some(
                self.bind_viewer(&core, &latest.thread, path)
                    .await
                    .map_err(|(code, message)| (code, message.to_owned()))?,
            )
        } else {
            None
        };
        let session = uuid::Uuid::new_v4().simple().to_string();
        {
            let (mut sessions, now) = self.view()?;
            if scope.closed.is_cancelled() {
                return Err(("app_scope", "App connection retired".into()).into());
            }
            sessions.push_back((
                session.clone(),
                Opened {
                    thread: latest.thread.clone(),
                    artifact: latest.artifact.clone(),
                    version: latest.version,
                    page,
                    viewer,
                    embedded: match intent {
                        OpenIntent::Embedded { .. } => Some(Embedded {
                            name: name.to_owned(),
                            latest: latest.clone(),
                        }),
                        _ => None,
                    },
                    retired: CancellationToken::new(),
                    instance: core,
                    scope: scope.clone(),
                    claimed: false,
                },
            ));
            while sessions.len() > MAX_FILE_SESSIONS {
                let old = (sessions.iter()).position(|(_, o)| o.instance != now);
                if let Some((_, retired)) = sessions.remove(old.unwrap_or(0)) {
                    retired.retire();
                }
            }
        }
        Ok(
            json!({"name": name, "url": app_url(&session, ENTRY), "thread": latest.thread, "title": latest.title, "page": page, "params": params, "labels": launch_params::labels(&declarations.params, &params), "session": session}),
        )
    }

    fn sessions(&self) -> std::sync::MutexGuard<'_, VecDeque<(String, Opened)>> {
        self.sessions.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// The launch table and the selected Core, read while the table is locked, so no launch in it is newer than the
    /// selection. Lock order: table, then hub; the hub never takes the table while it holds its own lock.
    fn view(&self) -> Result<(std::sync::MutexGuard<'_, Launches>, String), Fail> {
        let sessions = self.sessions();
        let core =
            (self.viewer_instance()).ok_or(("app_not_running", "Core is not connected".into()));
        Ok((sessions, core?))
    }

    /// The one judge of a launch: it is valid while the connected Core is the one that admitted it. It only compares.
    fn valid(&self, session: &str, of: impl Fn(&Opened) -> bool) -> Result<Opened, Fail> {
        let (sessions, core) = self.view()?;
        (sessions.iter())
            .find(|(id, opened)| id == session && opened.instance == core && of(opened))
            .map(|(_, opened)| opened.clone())
            .ok_or(("app_ended", "This launch has ended. Reopen the App.".into()))
    }

    /// This App's launch, unless it has ended.
    fn launched(&self, name: &str, session: &str) -> Result<Opened, Fail> {
        self.valid(session, |o| o.artifact == name && o.embedded.is_none())
    }

    /// Of the sessions a returning page still shows, those whose launch stands.
    pub(crate) fn standing(&self, shown: &[Value]) -> Result<Value, Fail> {
        let (sessions, core) = self.view()?;
        let ok = |id: &&Value| (sessions.iter()).any(|(s, o)| **id == *s && o.instance == core);
        Ok(json!({"standing": shown.iter().filter(ok).collect::<Vec<_>>()}))
    }

    /// One API call from the page of one launch, for the Core that admitted it.
    pub(crate) async fn call_launched(
        self: &Arc<Self>,
        name: &str,
        session: &str,
        op: &str,
        args: Value,
    ) -> Value {
        let opened = match self.launched(name, session) {
            Ok(opened) => opened,
            Err((code, message)) => {
                return json!({"ok": false, "error": {"code": code, "message": message}});
            }
        };
        if op == "file.read" {
            return self.viewer_read(name, session, args).await;
        }
        match self.host(name, Some(&opened.instance)).await {
            Ok((host, latest)) => {
                host.call_scoped(op, args, &latest, Some(&opened.instance))
                    .await
            }
            Err((code, message)) => {
                json!({"ok": false, "error": {"code": code, "message": message}})
            }
        }
    }

    /// One API call, with the app named by the parent frame and never by the page.
    pub async fn call(self: &Arc<Self>, name: &str, op: &str, args: Value) -> Value {
        match self.host(name, None).await {
            Ok((host, latest)) => host.call(op, args, &latest).await,
            Err((code, message)) => {
                json!({"ok": false, "error": {"code": code, "message": message}})
            }
        }
    }

    pub(crate) fn retire_embedded(
        &self,
        scope: &ConnectionScope,
        name: &str,
        thread: &str,
        session: &str,
        instance: &str,
    ) {
        let mut sessions = self.sessions();
        if let Some(index) = sessions.iter().position(|(id, opened)| {
            id == session
                && opened.scope.id == scope.id
                && opened.thread == thread
                && opened.instance == instance
                && (opened.embedded.as_ref()).is_some_and(|binding| binding.name == name)
        }) && let Some((_, retired)) = sessions.remove(index)
        {
            retired.retire();
        }
    }

    /// Ends what the connection leaves without an owner: its embedded sessions, and launches whose page nobody asked for.
    pub(crate) fn close_scope(&self, scope: &ConnectionScope) {
        scope.closed.cancel();
        end_unless(&mut self.sessions(), |opened| {
            opened.scope.id != scope.id || opened.claimed && opened.embedded.is_none()
        });
    }

    pub(crate) async fn call_embedded(
        self: &Arc<Self>,
        name: &str,
        session: &str,
        instance: &str,
        op: &str,
        args: Value,
    ) -> Value {
        let refused = || json!({"ok": false, "error": {"code": "app_scope", "message": "Embedded App is no longer current"}});
        let of = |o: &Opened| {
            o.instance == instance && o.embedded.as_ref().is_some_and(|b| b.name == name)
        };
        let Some(binding) = self.valid(session, of).ok().and_then(|o| o.embedded) else {
            return refused();
        };
        let Ok(host) = self.host_at(name, &binding.latest).await else {
            return refused();
        };
        host.call_scoped(op, args, &binding.latest, Some(instance))
            .await
    }

    /// One local file of an opened artifact version.
    pub async fn file(self: &Arc<Self>, session: &str, path: &str, method: &Method) -> Response {
        let Ok(opened) = self.valid(session, |_| true) else {
            return StatusCode::NOT_FOUND.into_response();
        };
        host::serve_file(self, session, &opened, method, path).await
    }

    /// The launch page was read and is being served.
    fn claim(&self, session: &str) {
        let mut sessions = self.sessions();
        if let Some((_, opened)) = sessions.iter_mut().find(|(id, _)| id == session) {
            opened.claimed = true;
        }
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
            .page_reads
            .permit(Instant::now() + PAGE_READ)
            .await
            .map_err(ReadFail::Status)?;
        let selected = artifact_content::resolve_at(
            self.owner.as_ref(),
            &opened.thread,
            &opened.artifact,
            opened.version,
            Some(&opened.instance),
        )
        .await
        .map_err(|error| ReadFail::Status(error.status()))?;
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
    use shellboy::protocol::{ApiError, ErrorCode, Origin, Response as OwnerResponse};
    use std::sync::atomic::{AtomicBool, Ordering};
    use tokio::sync::oneshot;

    #[derive(Default)]
    struct SelectedOwner {
        replace_on_tail: bool,
        replaced: AtomicBool,
        folder_moved: AtomicBool,
        relative_registration: bool,
        folder: Option<std::path::PathBuf>,
        /// The first request to `owner-a` says it arrived, then waits until it is let go.
        gate: std::sync::Mutex<Option<(oneshot::Sender<()>, oneshot::Receiver<()>)>>,
    }

    fn board(folder: &str) -> Value {
        let path = std::env::temp_dir().join(folder);
        json!({
            "artifact_id": "board", "thread_id": "thread",
            "latest": { "title": "Board", "version": 1, "uri": format!("shellboy-app:{}", path.display()) },
        })
    }

    impl Owner for SelectedOwner {
        fn is_local_ipc(&self) -> bool {
            true
        }

        async fn call(
            &self,
            _: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Result<OwnerResponse<Value>, ApiError> {
            panic!("portable app operations must not read an unselected owner");
        }

        async fn call_selected(
            &self,
            instance: &str,
            command: Command,
            _: Option<String>,
            _: Option<&mut (dyn FnMut(&str) + Send)>,
        ) -> Result<OwnerResponse<Value>, ApiError> {
            assert!(matches!(instance, "owner-a" | "owner-b"));
            let gate = (instance == "owner-a").then(|| self.gate.lock().unwrap().take());
            if let Some((arrived, go)) = gate.flatten() {
                arrived.send(()).unwrap();
                go.await.unwrap();
            }
            let result = match command {
                Command::ArtifactList(args) if args.cursor.as_deref() == Some("a-tail") => {
                    self.replaced.store(true, Ordering::SeqCst);
                    return Err(ApiError::new(
                        ErrorCode::InvalidState,
                        "selected Core replaced",
                    ));
                }
                Command::ArtifactList(args) => {
                    assert!(args.cursor.is_none());
                    assert!(args.thread_id.is_none());
                    assert_eq!(args.scheme.as_deref(), Some("shellboy-app"));
                    json!({ "items": [board("board")], "next_cursor": self.replace_on_tail.then_some("a-tail") })
                }
                Command::ArtifactGet(args) => {
                    assert_eq!(args.artifact_id, "board");
                    assert!(args.version.is_none());
                    let folder = self
                        .folder
                        .as_deref()
                        .and_then(std::path::Path::to_str)
                        .unwrap_or("board");
                    let mut artifact = board(if self.folder_moved.load(Ordering::SeqCst) {
                        "moved"
                    } else {
                        folder
                    });
                    if self.relative_registration {
                        artifact["latest"]["uri"] = json!("shellboy-app:relative");
                    }
                    artifact
                }
                _ => panic!("unexpected selected owner request"),
            };
            Ok(OwnerResponse::success("test", result))
        }
    }

    fn apps(owner: SelectedOwner) -> Arc<Apps<SelectedOwner>> {
        let hub = Hub::new();
        hub.connect("owner-a");
        Apps::new(
            Arc::new(owner),
            hub,
            Arc::new(Semaphore::new(1)),
            CancellationToken::new(),
        )
    }

    #[tokio::test]
    async fn owner_replacement_between_pages_cannot_publish_the_first_pages_match() {
        let apps = apps(SelectedOwner {
            replace_on_tail: true,
            ..SelectedOwner::default()
        });
        let Err(LaunchFail(code, _, details)) = apps.resolve_link("owner-a", "board").await else {
            panic!("a partial catalogue walk published a match");
        };
        assert!(apps.owner.replaced.load(Ordering::SeqCst));
        assert_eq!(code, "owner_failed");
        assert!(details.is_none());
    }

    #[tokio::test]
    async fn exact_catalogue_availability_uses_host_registration_and_owning_thread() {
        let host = apps(SelectedOwner {
            folder: Some(std::env::temp_dir()),
            ..SelectedOwner::default()
        });
        assert_eq!(
            host.availability("owner-a", "board", "thread")
                .await
                .unwrap(),
            json!({ "installed": true })
        );
        assert_eq!(
            host.availability("owner-a", "board", "other")
                .await
                .unwrap(),
            json!({ "installed": false })
        );
        let relative = apps(SelectedOwner {
            relative_registration: true,
            ..SelectedOwner::default()
        });
        assert_eq!(
            relative
                .availability("owner-a", "board", "thread")
                .await
                .unwrap(),
            json!({ "installed": false })
        );
    }

    #[tokio::test]
    async fn embedded_app_refuses_a_registration_in_another_thread() {
        let apps = apps(SelectedOwner::default());
        let intent = OpenIntent::Embedded {
            instance: "owner-a".into(),
            thread: "different-thread".into(),
            folder_key: None,
        };
        let Err(LaunchFail(code, _, _)) = apps
            .open_at("board", None, &intent, &ConnectionScope::new())
            .await
        else {
            panic!("an App bound to a different Thread was admitted");
        };
        assert_eq!(code, "app_scope");
    }

    #[tokio::test]
    async fn embedded_app_retirement_removes_only_the_exact_session() {
        struct Folder(std::path::PathBuf);
        impl Drop for Folder {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let folder = Folder(std::env::temp_dir().join(uuid::Uuid::new_v4().simple().to_string()));
        std::fs::create_dir(&folder.0).unwrap();
        let apps = apps(SelectedOwner {
            folder: Some(folder.0.clone()),
            ..SelectedOwner::default()
        });
        let scope = ConnectionScope::new();
        let intent = OpenIntent::Embedded {
            instance: "owner-a".into(),
            thread: "thread".into(),
            folder_key: None,
        };
        let open = || async {
            let Ok(receipt) = apps.open_at("board", None, &intent, &scope).await else {
                panic!("App did not open")
            };
            receipt["url"]
                .as_str()
                .unwrap()
                .split('/')
                .nth(2)
                .unwrap()
                .to_owned()
        };
        let first = open().await;
        let second = open().await;
        let status = |id: &str| {
            let id = id.to_owned();
            let apps = apps.clone();
            async move { apps.file(&id, ENTRY, &Method::POST).await.status() }
        };
        apps.retire_embedded(&scope, "board", "wrong-thread", &first, "owner-a");
        assert_eq!(status(&first).await, StatusCode::METHOD_NOT_ALLOWED);
        apps.retire_embedded(&scope, "board", "thread", &first, "owner-a");
        assert_eq!(status(&first).await, StatusCode::NOT_FOUND);
        assert_eq!(status(&second).await, StatusCode::METHOD_NOT_ALLOWED);
        apps.close_scope(&scope);
        assert_eq!(status(&second).await, StatusCode::NOT_FOUND);
        let Err(LaunchFail(code, _, _)) = apps.open_at("board", None, &intent, &scope).await else {
            panic!("Retired scope opened a new session")
        };
        assert_eq!(code, "app_scope");
    }

    #[tokio::test]
    async fn a_late_launch_of_the_replaced_core_never_pushes_out_a_valid_one() {
        use futures_util::FutureExt;
        let folder = crate::startup_attempt::ProgressTestDir::new();
        let (arrived, mut arrival) = oneshot::channel();
        let (go, wait) = oneshot::channel();
        let owner = SelectedOwner {
            folder: Some(folder.path().into()),
            gate: std::sync::Mutex::new(Some((arrived, wait))),
            ..SelectedOwner::default()
        };
        let hub = Hub::new();
        hub.connect("owner-a");
        // Two owner calls at once: the late open holds one while the opens of B use the other.
        let calls = Arc::new(Semaphore::new(2));
        let apps = Apps::new(Arc::new(owner), hub, calls, CancellationToken::new());
        let scope = ConnectionScope::new();
        let open = async || {
            let Ok(receipt) = apps
                .open_at("board", None, &OpenIntent::Ordinary, &scope)
                .await
            else {
                panic!("App did not open")
            };
            receipt["session"].as_str().unwrap().to_owned()
        };
        // Core A is selected when the open starts; it waits at A while B replaces A and fills the table.
        let mut late = Box::pin(open());
        assert!(late.as_mut().now_or_never().is_none());
        arrival.try_recv().unwrap();
        apps.hub.connect("owner-b");
        let replaced = async {
            let mut valid = Vec::new();
            for _ in 0..MAX_FILE_SESSIONS {
                valid.push(open().await);
            }
            go.send(()).unwrap();
            (valid, late.await)
        };
        let wait = std::time::Duration::from_secs(30);
        let (valid, late) =
            (tokio::time::timeout(wait, replaced).await).expect("the opens finished");
        let status = async |id: &str| apps.file(id, ENTRY, &Method::POST).await.status();
        assert_eq!(status(&late).await, StatusCode::NOT_FOUND);
        let standing = apps.standing(&[json!(late)]).unwrap();
        assert_eq!(standing, json!({"standing": []}));
        for id in &valid {
            assert_eq!(status(id).await, StatusCode::METHOD_NOT_ALLOWED);
        }
    }

    #[tokio::test]
    async fn a_file_waiting_for_its_read_ends_with_its_session() {
        use futures_util::FutureExt;
        let folder = crate::startup_attempt::ProgressTestDir::new();
        let apps = apps(SelectedOwner {
            folder: Some(folder.path().into()),
            ..SelectedOwner::default()
        });
        let scope = ConnectionScope::new();
        let embedded = OpenIntent::Embedded {
            instance: "owner-a".into(),
            thread: "thread".into(),
            folder_key: None,
        };
        let open = async || {
            let Ok(receipt) = apps.open_at("board", None, &embedded, &scope).await else {
                panic!("App did not open")
            };
            let url = receipt["url"].as_str().unwrap();
            url.split('/').nth(2).unwrap().to_owned()
        };
        let (one, other) = (open().await, open().await);
        // Held to the end, so no wait below can end with a permit.
        let _taken = apps.global.try_acquire().unwrap();
        let mut one_file = Box::pin(apps.file(&one, ENTRY, &Method::GET));
        let mut other_file = Box::pin(apps.file(&other, ENTRY, &Method::GET));
        assert!(one_file.as_mut().now_or_never().is_none());
        assert!(other_file.as_mut().now_or_never().is_none());
        apps.retire_embedded(&scope, "board", "thread", &one, "owner-a");
        assert_eq!(
            one_file.now_or_never().unwrap().status(),
            StatusCode::NOT_FOUND
        );
        assert!(other_file.as_mut().now_or_never().is_none());
        apps.close_scope(&scope);
        assert_eq!(
            other_file.now_or_never().unwrap().status(),
            StatusCode::NOT_FOUND
        );
    }

    #[tokio::test]
    async fn moved_latest_folder_refuses_focus_open_and_embedded_before_admission() {
        let apps = apps(SelectedOwner::default());
        let Ok(resolved) = apps.resolve_link("owner-a", "board").await else {
            panic!("the original catalogue entry did not resolve");
        };
        let name = resolved["name"].as_str().unwrap();
        let key = resolved["folder_key"].as_str().unwrap();
        let focus = OpenIntent::PortableFocus {
            instance: "owner-a".into(),
            folder_key: key.into(),
        };
        assert!(
            apps.open_at(name, None, &focus, &ConnectionScope::new())
                .await
                .is_ok()
        );
        apps.owner.folder_moved.store(true, Ordering::SeqCst);
        let open = OpenIntent::PortableOpen {
            instance: "owner-a".into(),
            folder_key: key.into(),
        };
        // A question's App sample carries the folder its link resolved to (Studio issue 743).
        let embedded = OpenIntent::Embedded {
            instance: "owner-a".into(),
            thread: "thread".into(),
            folder_key: Some(key.into()),
        };
        for intent in [focus, open, embedded] {
            // Invalid values also witness that folder refusal precedes launch preparation.
            let Err(LaunchFail(code, _, _)) = apps
                .open_at(name, Some(&json!(false)), &intent, &ConnectionScope::new())
                .await
            else {
                panic!("a moved registration was admitted");
            };
            assert_eq!(code, "app_link_expired");
        }
        assert!(apps.hosts.lock().await.is_empty());
        assert!(apps.sessions.lock().unwrap().is_empty());
    }

    #[test]
    fn a_url_is_a_path_so_any_host_or_tunnel_carries_it() {
        assert_eq!(
            app_url("abc", "pages/index.html"),
            "/a/abc/pages/index.html"
        );
    }
}
