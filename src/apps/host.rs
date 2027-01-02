//! One app's API and files. The page runs in a sandboxed iframe with an opaque origin, so it can't see
//! the Web UI's cookie or storage. It reaches this API only through the parent frame, which forwards
//! over the authenticated `/ws` and alone decides which app a call is for. Its files come from a path
//! holding an unguessable session (`Apps::file`), because an opaque origin sends no cookies.
use super::{
    Apps, ENTRY, Opened, ReadFail,
    catalog::{self, Latest},
};
use crate::{
    hub::{MAX_WATCH, SessionGuard},
    owner::Owner,
};
use axum::{
    body::Body,
    http::{Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use shellboy::protocol::{Command, ServiceEndpointArgs};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, SystemTime},
};

pub(super) const MAX_DATA: usize = 8 * 1024 * 1024;
/// Per-pass entry work for app filesystem reads; see docs/design/apps.md.
const DATA_SCAN_ENTRIES: usize = 4096;
pub(super) const WAIT: Duration = Duration::from_secs(25);
/// How often the one watcher of an app looks at `data/`, while a page is waiting. Fixed: a page open
/// for weeks, hidden or not, costs one bounded walk a second.
const WATCH_INTERVAL: Duration = Duration::from_secs(1);
/// It keeps looking this long after the last wait ends, so a change between two waits isn't missed
/// by a late first look, and then stops.
const WATCH_LINGER: Duration = Duration::from_secs(30);

pub(super) const API_JS: &str = include_str!("api.js");
pub(super) const UI_CSS: &str = concat!(
    include_str!("../../web/designs/console/system/tokens/console.css"),
    include_str!("../../web/designs/console/system/tokens/light.css"),
    include_str!("../../web/designs/console/system/tokens/terminal.css"),
    include_str!("ui.css"),
);

pub(super) type ApiFail = (&'static str, String);

pub struct AppHost<O> {
    pub name: String,
    pub(super) dir: PathBuf,
    apps: Arc<Apps<O>>,
    writes: tokio::sync::Mutex<()>,
    watch: tokio::sync::watch::Sender<DataSnapshot>,
    hint_version: tokio::sync::watch::Sender<u64>,
    /// What the app's one lifecycle task owns: both interests and whether it runs.
    lifecycle: Mutex<Lifecycle>,
}

// Versions from a retired host cannot alias the new host's first version in this bridge.
fn publication() -> u64 {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

/// One retained hub subscription per host, with positions for current and lingering demand.
struct Hints {
    session: Option<SessionGuard>,
    threads: BTreeMap<String, Demand>,
    list: Option<Demand>,
    floor: u64,
}

struct Demand {
    since: u64,
    changed: u64,
    interest: Interest,
}

impl Demand {
    fn new(since: u64) -> Self {
        Self {
            since,
            changed: since,
            interest: Interest::default(),
        }
    }
}

impl Hints {
    fn retire_idle(&mut self, hub: &crate::hub::Hub) {
        let before = (self.threads.len(), self.list.is_some());
        self.threads.retain(|_, demand| demand.interest.live());
        if self
            .list
            .as_ref()
            .is_some_and(|demand| !demand.interest.live())
        {
            self.list = None;
        }
        if self.threads.is_empty() {
            self.session = None;
        } else if before != (self.threads.len(), self.list.is_some()) {
            // A subset of the already admitted subscription is always valid.
            hub.watch(
                self.session.as_ref().unwrap(),
                self.threads.keys().cloned().collect(),
                self.list.is_some(),
                None,
            )
            .expect("retained App hint demand was already validated");
        }
    }
}

/// Each wait lives until it returns or is cancelled, then lingers to cover the gap between calls.
#[derive(Default)]
struct Interest {
    active: usize,
    last: Option<tokio::time::Instant>,
}

impl Interest {
    fn live(&self) -> bool {
        self.active > 0 || self.last.is_some_and(|at| at.elapsed() < WATCH_LINGER)
    }

    fn release(&mut self) {
        self.active -= 1;
        self.last = Some(tokio::time::Instant::now());
    }
}

struct Lifecycle {
    hints: Hints,
    data: Interest,
    /// Set and cleared under the same lock as the interests.
    running: bool,
}

enum Lease<'a, O: Owner> {
    Hint(&'a AppHost<O>, &'a str, bool),
    Data(&'a AppHost<O>),
}

impl<O: Owner> Drop for Lease<'_, O> {
    fn drop(&mut self) {
        match *self {
            Self::Hint(host, thread, list) => {
                let mut lifecycle = host.lifecycle.lock().unwrap_or_else(|p| p.into_inner());
                lifecycle
                    .hints
                    .threads
                    .get_mut(thread)
                    .unwrap()
                    .interest
                    .release();
                if list {
                    lifecycle.hints.list.as_mut().unwrap().interest.release();
                }
            }
            Self::Data(host) => host
                .lifecycle
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .data
                .release(),
        }
    }
}

/// What `data/` held at the last look. `version` moves only when something changed.
pub struct DataSnapshot {
    version: u64,
    files: BTreeMap<String, FileStamp>,
    floor: u64,
    truncated: bool,
}

struct FileStamp {
    metadata: (u64, Option<SystemTime>),
    version: u64,
}

/// Sizes and times of `data/`. Bounded by entry work; doesn't follow links; skips the temp
/// files of a write in progress. A blocking walk, so it runs on the blocking pool.
fn scan_data(root: &Path) -> (BTreeMap<String, (u64, Option<SystemTime>)>, bool) {
    let mut files = BTreeMap::new();
    let mut stack = vec![root.to_path_buf()];
    let mut seen = 0usize;
    while let Some(dir) = stack.pop() {
        let Ok(items) = std::fs::read_dir(&dir) else {
            continue;
        };
        for item in items {
            seen += 1;
            if seen > DATA_SCAN_ENTRIES {
                return (files, true);
            }
            let Ok(item) = item else { continue };
            let name = item.file_name();
            if name.to_string_lossy().ends_with(".tmp") && name.to_string_lossy().starts_with('.') {
                continue;
            }
            let Ok(meta) = std::fs::symlink_metadata(item.path()) else {
                continue;
            };
            if meta.is_dir() {
                stack.push(item.path());
            } else if let Ok(rel) = item.path().strip_prefix(root) {
                files.insert(
                    rel.to_string_lossy().replace('\\', "/"),
                    (meta.len(), meta.modified().ok()),
                );
            }
        }
    }
    (files, false)
}

fn random() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

fn hash_of(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn content_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "wasm" => "application/wasm",
        "pdf" => "application/pdf",
        "txt" | "md" | "csv" | "log" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Scripts from the app's own folder get `crossorigin`, so an opaque page sees their real errors instead
/// of "Script error.". A script from another host is left alone: it may not allow CORS.
fn add_crossorigin(page: &str) -> String {
    let lower = page.to_ascii_lowercase();
    let mut out = String::with_capacity(page.len() + 64);
    let mut at = 0;
    while let Some(found) = lower[at..].find("<script") {
        let start = at + found;
        let Some(end) = lower[start..].find('>').map(|e| start + e) else {
            break;
        };
        let tag = &lower[start..end];
        let src = tag
            .find("src=")
            .map(|i| tag[i + 4..].trim_start_matches(['"', '\'']));
        let local = src.is_some_and(|v| {
            !v.starts_with("http:") && !v.starts_with("https:") && !v.starts_with("//")
        });
        out.push_str(&page[at..start + "<script".len()]);
        if local && !tag.contains("crossorigin") {
            out.push_str(" crossorigin=\"anonymous\"");
        }
        at = start + "<script".len();
    }
    out.push_str(&page[at..]);
    out
}

/// The API goes in first, so an error in any later script is caught.
fn inject_api(page: &str) -> String {
    const TAG: &str = "<script src=\"/_shellboy/api.js\"></script>";
    let page = add_crossorigin(page);
    let lower = page.to_ascii_lowercase();
    let after_open = |tag: &str| {
        lower
            .find(tag)
            .and_then(|at| lower[at..].find('>').map(|end| at + end + 1))
    };
    let at = after_open("<head")
        .or_else(|| after_open("<html"))
        .or_else(|| after_open("<!doctype"))
        .unwrap_or(0);
    format!("{}{TAG}{}", &page[..at], &page[at..])
}

/// On everything under an app's path. `sandbox` also holds when a page is opened in its own tab, where the
/// iframe's attribute can't help; without it the page would be same-origin with the Web UI.
const APP_CSP: &str = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads; frame-ancestors 'self'";

fn app_headers(kind: &str, body: Body, status: StatusCode) -> Response {
    (
        status,
        [
            (header::CONTENT_TYPE, kind.to_owned()),
            (header::CACHE_CONTROL, "no-cache".to_owned()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
            (header::CONTENT_SECURITY_POLICY, APP_CSP.to_owned()),
            (header::REFERRER_POLICY, "no-referrer".to_owned()),
            // The page's origin is opaque, so its own module scripts and fetches are cross-origin. The path
            // is the capability, and no cookie is involved.
            (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*".to_owned()),
        ],
        body,
    )
        .into_response()
}

impl<O: Owner> AppHost<O> {
    pub(super) fn new(name: String, dir: PathBuf, apps: Arc<Apps<O>>) -> Arc<Self> {
        let floor = publication();
        Arc::new(Self {
            name,
            dir,
            apps,
            writes: tokio::sync::Mutex::new(()),
            hint_version: tokio::sync::watch::channel(floor).0,
            watch: tokio::sync::watch::channel(DataSnapshot {
                version: 0,
                floor,
                files: BTreeMap::new(),
                truncated: false,
            })
            .0,
            lifecycle: Mutex::new(Lifecycle {
                hints: Hints {
                    session: None,
                    threads: BTreeMap::new(),
                    list: None,
                    floor,
                },
                data: Interest::default(),
                running: false,
            }),
        })
    }

    /// Follows no symlink out of the app.
    async fn inside(&self, relative: &Path) -> Option<PathBuf> {
        let root = tokio::fs::canonicalize(&self.dir).await.ok()?;
        let full = tokio::fs::canonicalize(self.dir.join(relative))
            .await
            .ok()?;
        full.starts_with(&root).then_some(full)
    }

    fn data_path(&self, args: &Value) -> Result<PathBuf, ApiFail> {
        let path = args.get("path").and_then(Value::as_str).unwrap_or_default();
        catalog::safe_relative(path)
            .map(|rel| Path::new("data").join(rel))
            .ok_or(("invalid_path", format!("{path} isn't a path inside data/")))
    }

    fn bound(&self, args: &Value, latest: &Latest) -> String {
        args.get("thread")
            .and_then(Value::as_str)
            .filter(|t| !t.is_empty())
            .unwrap_or(&latest.thread)
            .to_owned()
    }

    async fn owner_call(&self, command: Value, instance: Option<&str>) -> Result<Value, Value> {
        let parsed: Command = serde_json::from_value(command)
            .map_err(|e| json!({"code":"invalid_args","message":e.to_string()}))?;
        self.apps.owner_value_at(parsed, instance).await
    }

    async fn data_read(&self, args: &Value) -> Result<Value, ApiFail> {
        let rel = self.data_path(args)?;
        let Some(full) = self.inside(&rel).await else {
            return Ok(json!({"exists": false, "text": null, "hash": null}));
        };
        let meta = tokio::fs::metadata(&full)
            .await
            .map_err(|e| ("io_failed", e.to_string()))?;
        if !meta.is_file() {
            return Err(("invalid_path", "That is a folder".to_owned()));
        }
        if meta.len() > MAX_DATA as u64 {
            return Err(("too_large", "The file is over 8 MiB".to_owned()));
        }
        let bytes = tokio::fs::read(&full)
            .await
            .map_err(|e| ("io_failed", e.to_string()))?;
        let hash = hash_of(&bytes);
        let text = String::from_utf8(bytes).map_err(|_| {
            (
                "not_text",
                "The file isn't UTF-8 text; fetch it by its relative URL".to_owned(),
            )
        })?;
        Ok(json!({"exists": true, "text": text, "hash": hash}))
    }

    /// Same-app writes are serialized here. The hash also catches a write from the Thread between
    /// the page's read and this write; temp-and-rename means a reader never sees half a file.
    async fn data_write(&self, args: &Value) -> Result<Value, ApiFail> {
        let rel = self.data_path(args)?;
        let text = args
            .get("text")
            .and_then(Value::as_str)
            .ok_or(("invalid_args", "text is required".to_owned()))?;
        if text.len() > MAX_DATA {
            return Err(("too_large", "The text is over 8 MiB".to_owned()));
        }
        let _one = self.writes.lock().await;
        let full = self.dir.join(&rel);
        let parent = full
            .parent()
            .ok_or(("invalid_path", "No parent folder".to_owned()))?
            .to_owned();
        tokio::fs::create_dir_all(&parent)
            .await
            .map_err(|e| ("io_failed", e.to_string()))?;
        let root = tokio::fs::canonicalize(&self.dir)
            .await
            .map_err(|e| ("io_failed", e.to_string()))?;
        if !tokio::fs::canonicalize(&parent)
            .await
            .map_err(|e| ("io_failed", e.to_string()))?
            .starts_with(&root)
        {
            return Err(("invalid_path", "That path leaves the app".to_owned()));
        }
        if args.get("check") == Some(&Value::Bool(true)) {
            let current = match tokio::fs::read(&full).await {
                Ok(bytes) => Some(hash_of(&bytes)),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
                Err(e) => return Err(("io_failed", e.to_string())),
            };
            if current.as_deref() != args.get("hash").and_then(Value::as_str) {
                return Err(("conflict", "The file changed since it was read".to_owned()));
            }
        }
        let temp = parent.join(format!(".{}.tmp", random()));
        tokio::fs::write(&temp, text)
            .await
            .map_err(|e| ("io_failed", e.to_string()))?;
        if let Err(e) = tokio::fs::rename(&temp, &full).await {
            let _ = tokio::fs::remove_file(&temp).await;
            return Err(("io_failed", e.to_string()));
        }
        Ok(json!({"hash": hash_of(text.as_bytes())}))
    }

    async fn data_list(&self, args: &Value) -> Result<Value, ApiFail> {
        let rel = if args.get("path").is_some() {
            self.data_path(args)?
        } else {
            PathBuf::from("data")
        };
        let Some(full) = self.inside(&rel).await else {
            return Ok(json!({"entries": []}));
        };
        let mut dir = tokio::fs::read_dir(&full)
            .await
            .map_err(|e| ("io_failed", e.to_string()))?;
        let mut entries = Vec::new();
        for _ in 0..DATA_SCAN_ENTRIES {
            let Ok(Some(item)) = dir.next_entry().await else {
                break;
            };
            let Ok(meta) = item.metadata().await else {
                continue;
            };
            entries.push(json!({"name": item.file_name().to_string_lossy(), "dir": meta.is_dir(), "size": meta.len()}));
        }
        Ok(json!({"entries": entries}))
    }

    /// Change hints from the one shared `events.wait`, held at the hub. No owner connection is used.
    async fn events_wait(
        self: &Arc<Self>,
        args: &Value,
        latest: &Latest,
    ) -> Result<Value, ApiFail> {
        let thread = self.bound(args, latest);
        let list = args.get("list").and_then(Value::as_bool).unwrap_or(false);
        let mut rx = self.hint_version.subscribe();
        let wake = {
            let mut lifecycle = self.lifecycle.lock().unwrap_or_else(|p| p.into_inner());
            let hints = &mut lifecycle.hints;
            hints.retire_idle(&self.apps.hub);
            let new_session = if hints.session.is_none() {
                self.apps.hub.register().map(|(guard, _)| guard)
            } else {
                None
            };
            let guard = hints
                .session
                .as_ref()
                .or(new_session.as_ref())
                .ok_or(("busy", "Too many sessions".to_owned()))?;
            let new_thread = !hints.threads.contains_key(&thread);
            if new_thread && hints.threads.len() >= MAX_WATCH {
                return Err(("busy", "Too many Threads are being watched".to_owned()));
            }
            let new_list = list && hints.list.is_none();
            if new_thread || new_list {
                let mut threads: Vec<_> = hints.threads.keys().cloned().collect();
                if new_thread {
                    threads.push(thread.clone());
                }
                self.apps
                    .hub
                    .watch(guard, threads, list || hints.list.is_some(), None)
                    .map_err(|e| ("invalid_args", e))?;
                let since = publication();
                if new_thread {
                    hints.threads.insert(thread.clone(), Demand::new(since));
                }
                if new_list {
                    hints.list = Some(Demand::new(since));
                }
                self.hint_version.send_replace(since);
            }
            let wake = guard.wake.clone();
            if new_session.is_some() {
                hints.session = new_session;
            }
            hints.threads.get_mut(&thread).unwrap().interest.active += 1;
            if list {
                hints.list.as_mut().unwrap().interest.active += 1;
            }
            if !std::mem::replace(&mut lifecycle.running, true) {
                self.spawn_lifecycle();
            }
            wake
        };
        let _lease = Lease::Hint(self, &thread, list);
        let known = args.get("version").and_then(Value::as_u64);
        let deadline = tokio::time::sleep(WAIT);
        tokio::pin!(deadline);
        let mut expired = false;
        loop {
            {
                let mut lifecycle = self.lifecycle.lock().unwrap_or_else(|p| p.into_inner());
                let hints = &mut lifecycle.hints;
                let (pending, _) = self.apps.hub.take(hints.session.as_ref().unwrap());
                let list_changed =
                    hints.list.is_some() && (pending.index_changed || pending.retention_changed);
                if pending.resync
                    || list_changed
                    || pending
                        .threads
                        .keys()
                        .any(|id| hints.threads.contains_key(id))
                {
                    let version = publication();
                    if pending.resync {
                        hints.floor = version;
                    }
                    if list_changed {
                        hints.list.as_mut().unwrap().changed = version;
                    }
                    for id in pending.threads.keys() {
                        if let Some(at) = hints.threads.get_mut(id) {
                            at.changed = version;
                        }
                    }
                    self.hint_version.send_replace(version);
                }
                let version = *rx.borrow_and_update();
                let demand = &hints.threads[&thread];
                let list_demand = hints.list.as_ref().filter(|_| list);
                let gap = known.is_some_and(|at| {
                    at < hints.floor
                        || at > version
                        || at < demand.since
                        || list_demand.is_some_and(|demand| at < demand.since)
                });
                let thread_changed = known.is_some_and(|at| demand.changed > at);
                let list_changed =
                    known.is_some_and(|at| list_demand.is_some_and(|demand| demand.changed > at));
                if known.is_none() || gap || thread_changed || list_changed || expired {
                    let threads = if !gap && thread_changed {
                        vec![&thread]
                    } else {
                        Vec::new()
                    };
                    return Ok(
                        json!({"version": version, "changed": gap || thread_changed || list_changed, "gap": gap, "threads": threads, "list": list && (gap || list_changed)}),
                    );
                }
            }
            tokio::select! {
                _ = &mut deadline => expired = true,
                _ = wake.notified() => {},
                _ = rx.changed() => {},
            }
        }
    }

    /// One look at `data/`. Moves the version only if something changed.
    async fn look(self: &Arc<Self>) {
        let root = self.dir.join("data");
        let Ok((files, truncated)) = tokio::task::spawn_blocking(move || scan_data(&root)).await
        else {
            return;
        };
        self.watch.send_if_modified(|snapshot| {
            let removed = snapshot.files.keys().any(|key| !files.contains_key(key));
            let metadata_changed = |key, value| {
                snapshot
                    .files
                    .get(key)
                    .is_none_or(|old| &old.metadata != value)
            };
            if snapshot.version != 0
                && !removed
                && snapshot.truncated == truncated
                && !files
                    .iter()
                    .any(|(key, value)| metadata_changed(key, value))
            {
                return false;
            }
            let version = publication();
            if removed || snapshot.truncated != truncated {
                snapshot.floor = version;
            }
            snapshot.files = files
                .into_iter()
                .map(|(key, metadata)| {
                    let version = snapshot
                        .files
                        .get(&key)
                        .filter(|old| old.metadata == metadata)
                        .map_or(version, |old| old.version);
                    (key, FileStamp { metadata, version })
                })
                .collect();
            snapshot.version = version;
            snapshot.truncated = truncated;
            true
        });
    }

    /// One task per app, whatever the number of pages, started by the first `Lease` while none runs.
    /// Each tick it judges the two interests on their own: it releases the hint session once the hint
    /// interest has expired, even while pages still wait on data, and looks at `data/` while the data
    /// interest is live, so an app that only waits on hints gets no data walks. When neither is live it
    /// clears `running` under the same lock a new lease takes, so a lease either sees it running or
    /// starts the next one.
    fn spawn_lifecycle(self: &Arc<Self>) {
        let host = self.clone();
        let cancel = self.apps.cancel_token();
        let task = tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    _ = tokio::time::sleep(WATCH_INTERVAL) => {}
                }
                let data_live = {
                    let mut lifecycle = host.lifecycle.lock().unwrap_or_else(|p| p.into_inner());
                    lifecycle.hints.retire_idle(&host.apps.hub);
                    let data_live = lifecycle.data.live();
                    if lifecycle.hints.session.is_none() && !data_live {
                        lifecycle.running = false;
                        return;
                    }
                    data_live
                };
                if data_live {
                    host.look().await;
                }
            }
            host.lifecycle
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .running = false;
        });
        self.apps.keep_task(task);
    }

    /// `version` from the last reply; without one, this only says where things stand.
    async fn data_wait(self: &Arc<Self>, args: &Value) -> Result<Value, ApiFail> {
        let mut rx = self.watch.subscribe();
        {
            let mut lifecycle = self.lifecycle.lock().unwrap_or_else(|p| p.into_inner());
            lifecycle.data.active += 1;
            if !std::mem::replace(&mut lifecycle.running, true) {
                self.spawn_lifecycle();
            }
        }
        let _lease = Lease::Data(self);
        let cancel = self.apps.cancel_token();
        tokio::select! {
            _ = cancel.cancelled() => return Err(("shutting_down", "Studio is stopping".to_owned())),
            _ = rx.wait_for(|snapshot| snapshot.version != 0) => {},
        }
        let known = args.get("version").and_then(Value::as_u64);
        if Some(rx.borrow_and_update().version) == known {
            let _ = tokio::time::timeout(WAIT, rx.changed()).await;
        }
        let now = rx.borrow_and_update();
        let changed = known.is_some_and(|at| now.version != at);
        let gap = known.is_some_and(|at| at < now.floor || at > now.version);
        let paths: Vec<_> = match known {
            Some(at) if !gap => now
                .files
                .iter()
                .filter(|(_, file)| file.version > at)
                .map(|(path, _)| path)
                .collect(),
            _ => Vec::new(),
        };
        Ok(
            json!({"version": now.version, "changed": changed, "paths": paths, "gap": gap, "truncated": now.truncated}),
        )
    }

    /// Resolve the requested Core service within the app's owning Thread, then forward the request.
    async fn backend_call(
        &self,
        args: &Value,
        latest: &Latest,
        instance: Option<&str>,
    ) -> Result<Value, ApiFail> {
        let service_name = args
            .get("service_name")
            .and_then(Value::as_str)
            .filter(|name| !name.is_empty())
            .ok_or(("invalid_args", "serviceName is required".to_owned()))?;
        let _permit = self
            .apps
            .calls
            .acquire()
            .await
            .map_err(|_| ("shutting_down", "Studio is stopping".to_owned()))?;
        let prepared = super::backend::prepare(args)?;

        // Core accepts any Thread for this endpoint read; AppHost supplies only the artifact owner.
        let endpoint = self
            .apps
            .owner_value_at(
                Command::ServiceEndpoint(ServiceEndpointArgs {
                    service_id: None,
                    thread_id: Some(latest.thread.clone()),
                    name: Some(service_name.to_owned()),
                }),
                instance,
            )
            .await
            .map_err(super::backend::endpoint_error)?;
        let endpoint = serde_json::from_value(endpoint).map_err(|_| {
            (
                "backend_failed",
                "Core returned an invalid service endpoint".to_owned(),
            )
        })?;
        super::backend::call(endpoint, prepared).await
    }

    async fn dispatch(
        self: &Arc<Self>,
        op: &str,
        args: Value,
        latest: &Latest,
        instance: Option<&str>,
    ) -> Result<Value, Value> {
        let fail = |(code, message): ApiFail| json!({"code": code, "message": message});
        match op {
            "app.info" => {
                Ok(json!({"name": self.name, "title": latest.title, "thread": latest.thread}))
            }
            "data.read" => self.data_read(&args).await.map_err(fail),
            "data.write" => self.data_write(&args).await.map_err(fail),
            "data.list" => self.data_list(&args).await.map_err(fail),
            "events.wait" => self.events_wait(&args, latest).await.map_err(fail),
            "data.wait" => self.data_wait(&args).await.map_err(fail),
            "call" => self
                .backend_call(&args, latest, instance)
                .await
                .map_err(fail),
            "thread.send" => {
                let thread = self.bound(&args, latest);
                let text = args.get("text").and_then(Value::as_str).unwrap_or_default();
                let mut send = json!({"thread_id": thread, "text": text, "sender_label": sender_label(&latest.title)});
                if let Some(deliver) = args.get("deliver") {
                    send["deliver"] = deliver.clone();
                }
                self.owner_call(json!({"command": "message.send", "args": send}), instance)
                    .await
            }
            "thread.get" => {
                let thread = self.bound(&args, latest);
                self.owner_call(
                    json!({"command": "thread.get", "args": {"thread_id": thread}}),
                    instance,
                )
                .await
            }
            "thread.messages" => {
                let thread = self.bound(&args, latest);
                let mut read = json!({"thread_id": thread, "limit": args.get("limit").and_then(Value::as_u64).unwrap_or(50).min(200)});
                for key in ["cursor", "since"] {
                    if let Some(v) = args.get(key) {
                        read[key] = v.clone();
                    }
                }
                self.owner_call(json!({"command": "history.list", "args": read}), instance)
                    .await
            }
            "threads.list" => {
                let mut read = json!({"limit": args.get("limit").and_then(Value::as_u64).unwrap_or(50).min(200)});
                for key in ["query", "cursor", "archived"] {
                    if let Some(v) = args.get(key) {
                        read[key] = v.clone();
                    }
                }
                self.owner_call(json!({"command": "thread.list", "args": read}), instance)
                    .await
            }
            _ => Err(json!({"code": "unknown_call", "message": format!("No call named {op}")})),
        }
    }
}

/// Core's bound on a sender label, in Unicode characters.
const SENDER_LABEL_CHARS: usize = 64;

/// `app:<title>` of the served version, on one line and within Core's bound.
/// The page cannot choose it; a blank title gives `app` (#731).
fn sender_label(title: &str) -> String {
    let line: String = title
        .chars()
        .map(|ch| {
            if ch.is_control() || matches!(ch, '\u{2028}' | '\u{2029}') {
                ' '
            } else {
                ch
            }
        })
        .collect();
    let label = match line.trim() {
        "" => "app".to_owned(),
        line => format!("app:{line}"),
    };
    if label.chars().count() <= SENDER_LABEL_CHARS {
        return label;
    }
    label
        .chars()
        .take(SENDER_LABEL_CHARS - 1)
        .chain(['…'])
        .collect()
}

impl<O: Owner> AppHost<O> {
    /// One API call from the app's page, already forwarded by the parent frame.
    pub async fn call(self: &Arc<Self>, op: &str, args: Value, latest: &Latest) -> Value {
        self.call_scoped(op, args, latest, None).await
    }

    pub(super) async fn call_scoped(
        self: &Arc<Self>,
        op: &str,
        args: Value,
        latest: &Latest,
        instance: Option<&str>,
    ) -> Value {
        match self.dispatch(op, args, latest, instance).await {
            Ok(result) => json!({"ok": true, "result": result}),
            Err(error) => json!({"ok": false, "error": error}),
        }
    }
}

/// A file under a session's path, read by Studio. Hidden files are never served. A static page serves only its one file, without the API.
pub(super) async fn serve_file<O: Owner>(
    apps: &Apps<O>,
    session: &str,
    opened: &Opened,
    method: &Method,
    raw: &str,
) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let relative = percent_decode(raw);
    let Some(rel) = catalog::safe_relative(&relative) else {
        return app_headers(
            "text/plain; charset=utf-8",
            Body::empty(),
            StatusCode::NOT_FOUND,
        );
    };
    // One normalised path decides and is the one read: no '.' components, no '..', and no hidden
    // component (`.instances.json`, `.git`, `.env`). Windows ignores
    // trailing dots and spaces in a name, so those are trimmed before the test.
    let names: Vec<String> = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    let hidden = names.iter().any(|n| {
        let n = n.trim_end_matches(['.', ' ']);
        n.is_empty() || n.starts_with('.')
    });
    let normal = names.join("/");
    if opened.page && normal != ENTRY || hidden {
        return app_headers(
            "text/plain; charset=utf-8",
            Body::from("Not found"),
            StatusCode::NOT_FOUND,
        );
    }
    let kind = content_type(&rel);
    let file_response = async {
        let (file, permit) = apps
            .open_file(opened, (!opened.page).then_some(rel.as_path()))
            .await?;
        if kind.starts_with("text/html") && !opened.page {
            let bytes = file.read_buffered().await?;
            Ok(Body::from(inject_api(&String::from_utf8_lossy(&bytes))))
        } else {
            use futures_util::StreamExt;
            let stream = file.stream().map(move |chunk| {
                let _permit = &permit;
                chunk
            });
            Ok(Body::from_stream(stream))
        }
    };
    let file_response = async {
        tokio::select! {
            biased;
            _ = opened.retired.cancelled() => Err(ReadFail::Status(StatusCode::NOT_FOUND)),
            body = file_response => body,
        }
    };
    let body = match file_response.await {
        Ok(body) if *method != Method::HEAD => {
            if normal == ENTRY {
                apps.claim(session);
            }
            body
        }
        Ok(_) => Body::empty(),
        Err(error) => {
            let status = match error {
                ReadFail::Missing => StatusCode::NOT_FOUND,
                ReadFail::Status(status) => status,
            };
            if normal == ENTRY {
                let body = if *method == Method::HEAD {
                    Body::empty()
                } else {
                    Body::from(super::CONTENT_UNREACHABLE)
                };
                return app_headers("text/plain; charset=utf-8", body, status);
            }
            return app_headers("text/plain; charset=utf-8", Body::empty(), status);
        }
    };
    app_headers(kind, body, StatusCode::OK)
}

fn percent_decode(path: &str) -> String {
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..=i + 2]).ok();
            if let Some(b) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::Semaphore;
    use tokio_util::sync::CancellationToken;

    /// Knows one artifact, `one`, an app in `dir`; every other call is refused.
    struct OneApp(PathBuf);
    impl Owner for OneApp {
        fn is_local_ipc(&self) -> bool {
            true
        }
        async fn call(
            &self,
            command: Command,
            _: Option<String>,
            _: Option<shellboy::protocol::Origin>,
        ) -> Result<shellboy::protocol::Response<Value>, shellboy::protocol::ApiError> {
            match command {
                Command::ArtifactGet(_) => Ok(shellboy::protocol::Response::success(
                    "test".to_owned(),
                    json!({"artifact_id":"one","thread_id":"t","created_at":"now","updated_at":"now",
                        "latest":{"version":1,"uri":format!("shellboy-app:{}", self.0.join("one").display()),"title":"One","created_at":"now"}}),
                )),
                _ => Err(shellboy::protocol::ApiError::new(
                    shellboy::protocol::ErrorCode::AppNotRunning,
                    "no owner in this test",
                )),
            }
        }
    }

    #[tokio::test(start_paused = true)]
    async fn the_hint_session_is_released_once_pages_stop_waiting() {
        let dir = std::env::temp_dir().join(format!("studio-hints-{}", random()));
        std::fs::create_dir_all(dir.join("one")).unwrap();
        std::fs::write(dir.join("one/index.html"), "x").unwrap();
        let hub = crate::hub::Hub::new();
        let cancel = CancellationToken::new();
        let apps = Apps::new(
            Arc::new(OneApp(dir.clone())),
            hub.clone(),
            Arc::new(Semaphore::new(4)),
            cancel.clone(),
        );
        let wait = || apps.call("one", "events.wait", json!({}));
        let first = wait().await;
        assert_eq!(first["result"]["changed"], false);
        let version = first["result"]["version"].clone();
        assert_eq!(hub.session_count(), 1, "held between waits");
        tokio::time::sleep(WATCH_LINGER - Duration::from_secs(2)).await;
        assert_eq!(hub.session_count(), 1, "a recent wait keeps it");
        tokio::time::advance(Duration::from_secs(4)).await;
        let resumed = apps
            .call("one", "events.wait", json!({"version": version}))
            .await;
        assert_eq!(
            resumed["result"]["gap"], true,
            "hints were missed: {resumed}"
        );
        assert_eq!(hub.session_count(), 1);
        cancel.cancel();
        apps.stopped().await;
        let _ = std::fs::remove_dir_all(dir);
    }

    fn one_app() -> (
        PathBuf,
        Arc<crate::hub::Hub>,
        CancellationToken,
        Arc<Apps<OneApp>>,
    ) {
        let dir = std::env::temp_dir().join(format!("studio-lifecycle-{}", random()));
        std::fs::create_dir_all(dir.join("one/data")).unwrap();
        std::fs::write(dir.join("one/index.html"), "x").unwrap();
        let hub = crate::hub::Hub::new();
        let cancel = CancellationToken::new();
        let apps = Apps::new(
            Arc::new(OneApp(dir.clone())),
            hub.clone(),
            Arc::new(Semaphore::new(4)),
            cancel.clone(),
        );
        (dir, hub, cancel, apps)
    }

    #[tokio::test(start_paused = true)]
    async fn both_app_pages_get_the_same_thread_hint() {
        let (dir, hub, cancel, apps) = one_app();
        let wait = |args| apps.call("one", "events.wait", args);
        let (left, right) = tokio::join!(wait(json!({})), wait(json!({})));
        let next = |reply: Value| json!({"version": reply["result"]["version"].as_u64().unwrap_or_default()});
        hub.hint(["t"]);
        let (left, right) =
            crate::test_hang::guard("both App pages receive the Thread hint", async {
                tokio::join!(wait(next(left)), wait(next(right)))
            })
            .await;
        cancel.cancel();
        apps.stopped().await;
        assert_eq!(left["result"]["threads"], json!(["t"]), "{left}");
        assert_eq!(right["result"]["threads"], json!(["t"]), "{right}");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test(start_paused = true)]
    async fn an_idle_thread_leaves_room_for_another_and_returns_with_a_gap() {
        let (dir, hub, cancel, apps) = one_app();
        let watch = |args| apps.call("one", "events.wait", args);
        let quiet = watch(json!({"thread": "quiet"})).await;
        let mut departed = Value::Null;
        for number in 1..MAX_WATCH {
            let baseline = watch(json!({"thread": format!("old-{number}")})).await;
            assert_eq!(baseline["ok"], true, "{baseline}");
            if number == 1 {
                departed = baseline["result"]["version"].clone();
            }
        }
        let full = watch(json!({"thread":"new"})).await;
        assert_eq!(full["error"]["code"], "busy", "{full}");
        // Renew the quiet Thread only, at the end of the old readers' virtual linger.
        tokio::time::advance(WATCH_LINGER - WATCH_INTERVAL).await;
        hub.hint(["quiet"]);
        let kept = watch(json!({"thread":"quiet", "version": quiet["result"]["version"]})).await;
        assert_eq!(kept["result"]["threads"], json!(["quiet"]), "{kept}");
        tokio::time::advance(WATCH_INTERVAL).await;
        let newcomer = watch(json!({"thread":"new"})).await;
        assert_eq!(newcomer["ok"], true, "{newcomer}");
        hub.hint(["new"]);
        let changed =
            watch(json!({"thread":"new", "version": newcomer["result"]["version"]})).await;
        assert_eq!(changed["result"]["threads"], json!(["new"]), "{changed}");
        let returning = watch(json!({"thread":"old-1", "version": departed})).await;
        assert_eq!(returning["result"]["gap"], true, "{returning}");
        cancel.cancel();
        apps.stopped().await;
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test(start_paused = true)]
    async fn a_returning_app_receives_paths_from_both_published_file_changes() {
        let (dir, _, cancel, apps) = one_app();
        let first = apps.call("one", "data.wait", json!({})).await;
        let version = first["result"]["version"].as_u64().unwrap();
        let mut watching = version;
        for file in ["a", "b"] {
            std::fs::write(dir.join("one/data").join(file), file).unwrap();
            let seen = crate::test_hang::guard(
                format!("the live page to see {file}"),
                apps.call("one", "data.wait", json!({"version": watching})),
            )
            .await;
            assert_eq!(seen["result"]["paths"], json!([file]), "{seen}");
            watching = seen["result"]["version"].as_u64().unwrap();
        }
        let reply = apps
            .call("one", "data.wait", json!({"version": version}))
            .await;
        cancel.cancel();
        apps.stopped().await;
        assert_eq!(reply["result"]["paths"], json!(["a", "b"]), "{reply}");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test(start_paused = true)]
    async fn the_hint_session_is_released_while_a_page_still_waits_on_data() {
        let (dir, hub, cancel, apps) = one_app();
        let first = apps.call("one", "data.wait", json!({})).await;
        let mut version = first["result"]["version"].as_u64().unwrap();
        // A page that keeps one data wait open, as a real page does.
        let (tx, mut replies) = tokio::sync::mpsc::unbounded_channel();
        let page = tokio::spawn({
            let apps = apps.clone();
            async move {
                loop {
                    let reply = apps
                        .call("one", "data.wait", json!({"version": version}))
                        .await;
                    version = reply["result"]["version"].as_u64().unwrap();
                    if tx.send(reply).is_err() {
                        return;
                    }
                }
            }
        });
        assert_eq!(
            apps.call("one", "events.wait", json!({})).await["result"]["changed"],
            false
        );
        assert_eq!(hub.session_count(), 1);
        tokio::time::sleep(WATCH_LINGER + Duration::from_secs(2)).await;
        assert_eq!(
            hub.session_count(),
            0,
            "the hint lease expired although a data wait is open"
        );
        assert!(!page.is_finished());
        std::fs::write(dir.join("one/data/x"), "1").unwrap();
        let seen = crate::test_hang::guard("the file change to reach the waiting page", async {
            loop {
                let reply = replies.recv().await.unwrap();
                if reply["result"]["changed"] == true {
                    break reply;
                }
            }
        })
        .await;
        assert_eq!(seen["result"]["paths"], json!(["x"]), "{seen}");
        page.abort();
        cancel.cancel();
        apps.stopped().await;
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn api_goes_first_in_the_page() {
        let tag = "<script src=\"/_shellboy/api.js\"></script>";
        assert_eq!(
            inject_api("<!doctype html><html><head><title>x</title></head></html>"),
            format!("<!doctype html><html><head>{tag}<title>x</title></head></html>")
        );
        assert_eq!(inject_api("<HTML><body>x"), format!("<HTML>{tag}<body>x"));
        assert_eq!(
            inject_api("<!doctype html><p>x"),
            format!("<!doctype html>{tag}<p>x")
        );
        assert_eq!(inject_api("<p>x"), format!("{tag}<p>x"));
    }
    #[test]
    fn local_scripts_report_real_errors_and_others_stay_as_written() {
        assert_eq!(
            add_crossorigin("<script src=\"a.js\"></script>"),
            "<script crossorigin=\"anonymous\" src=\"a.js\"></script>"
        );
        assert_eq!(
            add_crossorigin("<SCRIPT type=module src='sub/a.js'></SCRIPT>"),
            "<SCRIPT crossorigin=\"anonymous\" type=module src='sub/a.js'></SCRIPT>"
        );
        for same in [
            "<script>1<2</script>",
            "<script src=\"https://x.example/a.js\"></script>",
            "<script src=\"//x.example/a.js\"></script>",
            "<script crossorigin src=\"a.js\"></script>",
            "<p>no script",
        ] {
            assert_eq!(add_crossorigin(same), same);
        }
    }
    #[test]
    fn decodes_paths_and_leaves_bad_escapes() {
        assert_eq!(percent_decode("a%20b.txt"), "a b.txt");
        assert_eq!(percent_decode("a%2"), "a%2");
        assert_eq!(percent_decode("100%"), "100%");
    }
}
