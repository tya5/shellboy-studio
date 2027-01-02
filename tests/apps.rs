//! The gateway's app hosting over real listeners, with a scripted owner. Every app here is a throwaway
//! written into a temp folder by the test; the product ships none.
mod common;
use common::*;
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use shellboy::protocol::{ApiError, Command, ErrorCode, Response};
use shellboy_protocol::wire_defaults::MAX_FRAME_BYTES;
use shellboy_studio::{
    auth::Auth,
    hub::Hub,
    server::{AppState, ServerConfig, Shared, serve},
};
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest};
use tokio_util::sync::CancellationToken;

struct Reply {
    status: u16,
    headers: String,
    body: String,
}

async fn http(addr: &str, method: &str, path: &str, extra: &[(&str, &str)], body: &str) -> Reply {
    let stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    let (mut sender, connection) =
        hyper::client::conn::http1::handshake(hyper_util::rt::TokioIo::new(stream))
            .await
            .unwrap();
    let connection = tokio::spawn(connection);
    let mut request = hyper::Request::builder()
        .method(method)
        .uri(path)
        .header("host", addr)
        .header("connection", "close")
        .header("content-length", body.len());
    for (name, value) in extra {
        request = request.header(*name, *value);
    }
    let response = sender
        .send_request(
            request
                .body(axum::body::Body::from(body.to_owned()))
                .unwrap(),
        )
        .await
        .unwrap();
    let (parts, body) = response.into_parts();
    let body = axum::body::to_bytes(axum::body::Body::new(body), MAX_FRAME_BYTES + 1)
        .await
        .unwrap();
    connection.await.unwrap().unwrap();
    let headers = parts
        .headers
        .iter()
        .map(|(name, value)| format!("{name}: {}\r\n", value.to_str().unwrap()))
        .collect();
    Reply {
        status: parts.status.as_u16(),
        headers,
        body: String::from_utf8_lossy(&body).into_owned(),
    }
}

async fn raw(addr: &str, request: String) -> u16 {
    let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut seen = [0u8; 64];
    let n = stream.read(&mut seen).await.unwrap();
    String::from_utf8_lossy(&seen[..n])
        .split_whitespace()
        .nth(1)
        .unwrap_or("0")
        .parse()
        .unwrap()
}

/// What the fake owner knows of an artifact: its Thread and its latest version.
#[derive(Clone)]
struct Registered {
    thread: String,
    title: String,
    uri: String,
    mime: Option<String>,
    version: i64,
    created: u64,
    updated: u64,
    archived: bool,
    history: BTreeMap<i64, Value>,
}

#[derive(Clone)]
struct TestService {
    thread: String,
    name: String,
    endpoint: Option<(u16, String)>,
}

type Registry = Arc<Mutex<BTreeMap<String, Registered>>>;

struct Fixture {
    root: PathBuf,
    /// Where the apps' folders are: anywhere the Thread put them.
    apps: PathBuf,
    registry: Registry,
    title_fault: Arc<Mutex<bool>>,
    services: Arc<Mutex<BTreeMap<String, TestService>>>,
    addr: std::net::SocketAddr,
    state: AppState<MockOwner>,
    owner: Arc<MockOwner>,
    cancel: CancellationToken,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.cancel.cancel();
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

impl Fixture {
    fn register(&self, id: &str, thread: &str, title: &str, uri: String, mime: Option<&str>) {
        let mut registry = self.registry.lock().unwrap();
        let version = registry.get(id).map_or(1, |known| known.version + 1);
        let updated = APP_UPDATED.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let created = registry.get(id).map_or(updated, |known| known.created);
        let mut history = BTreeMap::new();
        if let Some(previous) = registry.get_mut(id) {
            history = std::mem::take(&mut previous.history);
            history.insert(previous.version, summary(id, previous)["latest"].clone());
        }
        registry.insert(
            id.to_owned(),
            Registered {
                thread: thread.to_owned(),
                title: title.to_owned(),
                uri,
                mime: mime.map(str::to_owned),
                version,
                created,
                updated,
                archived: thread == "archived-owner",
                history,
            },
        );
    }
}

impl Fixture {
    fn service(&self, id: &str, thread: &str, name: &str, endpoint: Option<(u16, &str)>) {
        self.services.lock().unwrap().insert(
            id.to_owned(),
            TestService {
                thread: thread.to_owned(),
                name: name.to_owned(),
                endpoint: endpoint.map(|(port, token)| (port, token.to_owned())),
            },
        );
    }
}

/// An app: a folder with files, registered as a `shellboy-app:` artifact of `thread` whose ID is `name`.
fn write_app(f: &Fixture, name: &str, thread: &str, files: &[(&str, &str)]) {
    let dir = f.apps.join(name);
    std::fs::create_dir_all(&dir).unwrap();
    for (file, text) in files {
        let path = dir.join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    f.register(
        name,
        thread,
        name,
        format!("shellboy-app:{}", dir.display()),
        None,
    );
}

static APP_UPDATED: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

const PAGE: (&str, &str) = (
    "index.html",
    "<!doctype html><html><head><title>t</title></head><body>hello</body></html>",
);

fn summary(id: &str, known: &Registered) -> Value {
    json!({"artifact_id": id, "thread_id": known.thread, "created_at": "now", "updated_at": known.updated,
        "owner_title": "stale artifact owner title", "latest": {"version": known.version, "uri": known.uri, "title": known.title, "mime": known.mime, "created_at": "now"}})
}

/// Core's own refusal is a reply; only a call that never reached it is an error of the transport.
fn refused(code: ErrorCode, message: &str) -> Option<common::Reply> {
    Some(Ok(Response::failure(
        "fixture",
        ApiError::new(code, message),
    )))
}

async fn fixture() -> Fixture {
    fixture_with_transport(true).await
}

async fn fixture_with_transport(local_ipc: bool) -> Fixture {
    let root = std::env::temp_dir().join(format!("shellboy-studio-apps-{}", uuid::Uuid::new_v4()));
    let apps = root.join("anywhere");
    let registry: Registry = Arc::new(Mutex::new(BTreeMap::new()));
    let known = registry.clone();
    let title_fault = Arc::new(Mutex::new(false));
    let title_unavailable = title_fault.clone();
    let services: Arc<Mutex<BTreeMap<String, TestService>>> = Arc::new(Mutex::new(BTreeMap::new()));
    let known_services = services.clone();
    let (owner, _events) = common::mock_transport(local_ipc, move |command| match command {
        Command::MessageSend(_) => common::ok_reply(json!({"message_id": "m1"})),
        Command::ThreadGet(args) => common::ok_reply(
            json!({"thread_id": args.thread_id, "title": format!("Thread {}", args.thread_id.as_deref().unwrap_or_default())}),
        ),
        Command::HistoryList(_) => common::ok_reply(json!({"items": []})),
        Command::ThreadList(args)
            if args.thread_ids.is_some() && *title_unavailable.lock().unwrap() =>
        {
            refused(ErrorCode::IoFailed, "Thread titles unavailable")
        }
        Command::ThreadList(args) => match &args.thread_ids {
            Some(ids) => common::ok_reply(json!({"items": ids.iter()
                .filter(|id| id.as_str() != "deleted-owner")
                .map(|id| json!({"thread_id": id, "title": format!("Thread {id}")}))
                .collect::<Vec<_>>()})),
            None => common::ok_reply(json!({"items": [{"thread_id": "t1"}]})),
        },
        Command::ServiceEndpoint(args) => {
            let services = known_services.lock().unwrap();
            let service = match (
                args.service_id.as_deref(),
                args.thread_id.as_deref(),
                args.name.as_deref(),
            ) {
                (Some(id), None, None) => services.get(id).cloned(),
                (None, Some(thread), Some(name)) => services
                    .values()
                    .find(|service| service.thread == thread && service.name == name)
                    .cloned(),
                _ => None,
            };
            match service {
                Some(service) => match service.endpoint {
                    Some((port, token)) => common::ok_reply(json!({"port":port,"token":token})),
                    None => Some(Err(ApiError::new(
                        ErrorCode::InvalidState,
                        "Service endpoint is unavailable",
                    )
                    .details(json!({"reason":"service_not_running"})))),
                },
                None => Some(Err(ApiError::new(
                    ErrorCode::TargetUnavailable,
                    "Service not found",
                )
                .details(json!({"reason":"service_not_found"})))),
            }
        }
        Command::ArtifactGet(args) => match known.lock().unwrap().get(&args.artifact_id) {
            Some(found) => {
                let Some(version) = args.version else {
                    return common::ok_reply(summary(&args.artifact_id, found));
                };
                let selected = if version == found.version {
                    summary(&args.artifact_id, found)["latest"].clone()
                } else if let Some(saved) = found.history.get(&version) {
                    saved.clone()
                } else {
                    return refused(ErrorCode::TargetUnavailable, "no such version");
                };
                common::ok_reply(json!({
                    "artifact_id": args.artifact_id, "thread_id": found.thread,
                    "created_at": "now", "updated_at": "now", "version": selected,
                }))
            }
            None => refused(ErrorCode::TargetUnavailable, "no such artifact"),
        },
        Command::ArtifactList(args) => {
            if args.thread_id.is_none() {
                assert_eq!(args.scheme.as_deref(), Some("shellboy-app"));
            } else {
                assert!(
                    args.scheme
                        .as_deref()
                        .is_none_or(|scheme| scheme == "shellboy-app")
                );
            }
            let registry = known.lock().unwrap();
            let mut ordered: Vec<_> = registry
                .iter()
                .filter(|(_, found)| {
                    !found.archived
                        && args
                            .thread_id
                            .as_ref()
                            .is_none_or(|thread| found.thread == *thread)
                        && args
                            .scheme
                            .as_ref()
                            .is_none_or(|scheme| found.uri.starts_with(&format!("{scheme}:")))
                })
                .collect();
            ordered.sort_by_key(|(id, found)| {
                let order = if args.thread_id.is_none() {
                    found.created
                } else {
                    found.updated
                };
                (std::cmp::Reverse(order), *id)
            });
            let all: Vec<Value> = ordered
                .iter()
                .map(|(id, found)| summary(id, found))
                .collect();
            let from: usize = args.cursor.as_deref().map_or(0, |c| {
                c.strip_prefix("owner-page-").unwrap().parse().unwrap()
            });
            let page: Vec<Value> = all
                .iter()
                .skip(from)
                .take(args.limit as usize)
                .cloned()
                .collect();
            let end = from + page.len();
            let mut reply = json!({"items": page, "limit": args.limit});
            if end < all.len() {
                reply["next_cursor"] = json!(format!("owner-page-{end}"));
            }
            common::ok_reply(reply)
        }
        _ => common::ok_reply(json!({})),
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let cancel = CancellationToken::new();
    let state = Shared::with_cancel(
        owner.clone(),
        Hub::new(),
        Auth::new("ab".repeat(32)),
        ServerConfig {
            listen: addr,
            extra_hosts: vec![],
            data_dir: "/temp/data".into(),
            config_dir: "/temp/config".into(),
            debug: false,
        },
        cancel.clone(),
    );
    std::mem::forget(_events);
    connect_core(&state.hub, "inst1");
    tokio::spawn(serve(listener, state.clone(), fast_poll(), cancel.clone()));
    Fixture {
        root,
        apps,
        registry,
        title_fault,
        services,
        addr,
        state,
        owner,
        cancel,
    }
}

fn connect_core(hub: &Hub, core: &str) {
    use shellboy_studio::{envelope::OwnerEvent, hub};
    let owner = (
        hub::connected(Some(core.into()), 5, None),
        OwnerEvent::Connected,
    );
    hub.apply_events(Some(owner), [], None, vec![], hub::EventUpdate::default());
}

/// An opened app's file URL, as a path.
async fn open(f: &Fixture, name: &str) -> String {
    let out = f.state.apps.open(name).await.unwrap();
    let url = out["url"].as_str().unwrap().to_owned();
    assert!(
        url.starts_with("/a/"),
        "a path, so any host or tunnel carries it: {url}"
    );
    url
}

/// What the parent frame does for a page: names the app and forwards the call.
async fn call(f: &Fixture, name: &str, op: &str, args: Value) -> Value {
    f.state.apps.call(name, op, args).await
}

#[tokio::test]
async fn app_frames_opened_while_every_permit_is_taken_all_show_their_page() {
    use futures_util::{FutureExt, future::join_all};
    use tower::ServiceExt;
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    let mut frames = Vec::new();
    for _ in 0..12 {
        frames.push(open(&f, "one").await);
    }
    let app = shellboy_studio::server::router(f.state.clone());
    let permits = shellboy_studio::server::GLOBAL_CALLS as u32;
    let taken = f.state.global.acquire_many(permits).await.unwrap();
    let mut loads: Vec<_> = frames
        .iter()
        .map(|url| {
            let request = hyper::Request::get(url)
                .header("host", f.addr.to_string())
                .body(axum::body::Body::empty())
                .unwrap();
            Box::pin(app.clone().oneshot(request))
        })
        .collect();
    for load in &mut loads {
        assert!(load.as_mut().now_or_never().is_none(), "a frame must wait");
    }
    drop(taken);
    for response in join_all(loads).await {
        let response = response.unwrap();
        assert_eq!(response.status(), 200);
        let body = axum::body::to_bytes(response.into_body(), MAX_FRAME_BYTES)
            .await
            .unwrap();
        assert!(String::from_utf8_lossy(&body).contains("hello"));
    }
}

#[tokio::test]
async fn count_bounds_list_uses_app_filesystem_work_limit() {
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    let data = f.apps.join("one/data");
    std::fs::create_dir(&data).unwrap();
    let limit = 4096; // The documented data.list entry-work limit.
    let fixture: std::collections::BTreeSet<_> = (0..=limit).map(|i| format!("row{i}")).collect();
    for name in &fixture {
        std::fs::write(data.join(name), "").unwrap();
    }
    let listed = call(&f, "one", "data.list", json!({})).await;
    let entries = listed["result"]["entries"].as_array().unwrap();
    let names: std::collections::BTreeSet<_> = entries
        .iter()
        .map(|entry| entry["name"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(entries.len(), limit);
    assert_eq!(names.len(), limit);
    assert!(names.is_subset(&fixture));
}

#[tokio::test]
async fn count_bounds_watcher_reports_the_bounded_snapshot_difference() {
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    let first = call(&f, "one", "data.wait", json!({})).await;
    let staged = f.apps.join("one/staged");
    let deep = "a/b/c/d/e/f/g/h/i";
    std::fs::create_dir_all(staged.join(deep)).unwrap();
    let mut expected = std::collections::BTreeSet::new();
    for i in 0..65 {
        let name = format!("row{i}");
        std::fs::write(staged.join(&name), "").unwrap();
        expected.insert(name);
    }
    let nested = format!("{deep}/nested");
    std::fs::write(staged.join(&nested), "").unwrap();
    expected.insert(nested);
    std::fs::rename(staged, f.apps.join("one/data")).unwrap();
    // A versionless read refreshes the app-wide snapshot without waiting for a tick.
    let _ = call(&f, "one", "data.wait", json!({})).await;
    let changed = call(
        &f,
        "one",
        "data.wait",
        json!({"version": first["result"]["version"]}),
    )
    .await;
    assert_eq!(changed["result"]["truncated"], false);
    let actual: std::collections::BTreeSet<String> =
        serde_json::from_value(changed["result"]["paths"].clone()).unwrap();
    assert_eq!(actual, expected);
}

#[tokio::test]
async fn apps_come_from_the_threads_artifacts_and_nothing_else() {
    let f = fixture().await;
    let apps = &f.state.apps;
    assert_eq!(
        apps.list(Some("t1"), None).await.unwrap()["apps"],
        json!([]),
        "nothing is bundled"
    );
    assert_eq!(
        apps.list(Some(""), None).await.unwrap_err().0,
        "invalid_args"
    );
    write_app(&f, "one", "t1", &[PAGE]);
    write_app(&f, "other-thread", "t2", &[PAGE]);
    // Plain artifacts are not apps, whatever their MIME.
    f.register(
        "report",
        "t1",
        "Report",
        "/tmp/report.md".into(),
        Some("text/markdown"),
    );
    f.register(
        "site",
        "t1",
        "Site",
        "https://example.invalid/".into(),
        Some("text/html"),
    );
    f.register(
        "relative",
        "t1",
        "Relative",
        "shellboy-app:not/absolute".into(),
        None,
    );
    let list = apps.list(Some("t1"), None).await.unwrap();
    let names: Vec<&str> = list["apps"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["one"], "only this Thread's shellboy-app: artifacts");
    assert_eq!(list["apps"][0]["thread"], "t1");
    // A new one shows at once, with no restart and no folder scan.
    write_app(&f, "later", "t1", &[PAGE]);
    assert_eq!(
        apps.list(Some("t1"), None).await.unwrap()["apps"]
            .as_array()
            .unwrap()
            .len(),
        2
    );
    assert_eq!(apps.open("nothing").await.unwrap_err().0, "app_not_found");
    assert_eq!(apps.open("report").await.unwrap_err().0, "not_an_app");
    assert_eq!(apps.open("site").await.unwrap_err().0, "not_an_app");
}

#[tokio::test]
async fn apps_beyond_the_first_owner_page_are_reached_by_its_cursor() {
    let f = fixture().await;
    for n in 0..40 {
        write_app(&f, &format!("app{n:02}"), "t1", &[PAGE]);
    }
    for n in 0..300 {
        f.register(
            &format!("note{n:03}"),
            "t1",
            "Note",
            "/tmp/n.txt".into(),
            None,
        );
    }
    let mut names = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let page = f
            .state
            .apps
            .list(Some("t1"), cursor.as_deref())
            .await
            .unwrap();
        names.extend(
            page["apps"]
                .as_array()
                .unwrap()
                .iter()
                .map(|a| a["name"].as_str().unwrap().to_owned()),
        );
        cursor = page["next_cursor"].as_str().map(str::to_owned);
        if cursor.is_none() {
            break;
        }
    }
    names.sort();
    names.dedup();
    assert_eq!(
        names.len(),
        40,
        "every app is reachable, however many artifacts come first"
    );
}

#[tokio::test]
async fn a_new_version_is_shown_by_reopening_and_a_removed_artifact_is_gone() {
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    let before = open(&f, "one").await;
    // The Thread publishes the same app from another folder: a new version of the artifact.
    let moved = f.apps.join("moved");
    std::fs::create_dir_all(moved.join("data")).unwrap();
    std::fs::write(
        moved.join("index.html"),
        "<html><head></head><body>new folder</body></html>",
    )
    .unwrap();
    f.register(
        "one",
        "t1",
        "One",
        format!("shellboy-app:{}", moved.display()),
        None,
    );
    let web = f.addr.to_string();
    let after = open(&f, "one").await;
    let previous = http(&web, "GET", &before, &[], "").await;
    assert_eq!(previous.status, 200);
    assert!(!previous.body.contains("new folder"));
    assert!(
        http(&web, "GET", &after, &[], "")
            .await
            .body
            .contains("new folder")
    );
    assert_eq!(
        call(&f, "one", "data.write", json!({"path":"k","text":"v"})).await["ok"],
        true
    );
    assert!(
        moved.join("data/k").exists(),
        "data/ follows the app's current folder"
    );
    f.registry.lock().unwrap().remove("one");
    assert_eq!(
        call(&f, "one", "data.read", json!({"path":"k"})).await["error"]["code"],
        "app_not_found"
    );
    assert_eq!(http(&web, "GET", &after, &[], "").await.status, 404);
}

#[tokio::test]
async fn app_entry_distinguishes_oversized_and_missing_files() {
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    let entry = open(&f, "one").await;
    let web = f.addr.to_string();
    let file = f.apps.join("one/index.html");
    let size = MAX_FRAME_BYTES + 1;
    std::fs::File::create(&file)
        .unwrap()
        .set_len(size as u64)
        .unwrap();
    let oversized = http(&web, "GET", &entry, &[], "").await;
    assert_eq!(oversized.status, 413);
    assert_eq!(oversized.body, "Content not reachable from here");
    std::fs::rename(&file, f.apps.join("one/large.txt")).unwrap();
    let (session, _) = entry.rsplit_once('/').unwrap();
    let streamed = http(&web, "GET", &format!("{session}/large.txt"), &[], "").await;
    assert_eq!(streamed.status, 200);
    assert_eq!(streamed.body.len(), size);
    assert!(streamed.body.bytes().all(|byte| byte == 0));
    let missing = http(&web, "GET", &entry, &[], "").await;
    assert_eq!(missing.status, 404);
    assert_eq!(missing.body, "Content not reachable from here");
}

#[cfg(unix)]
#[tokio::test]
async fn an_app_file_symlink_cannot_escape_the_registered_folder() {
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    let folder = f.apps.join("one");
    let outside = f.root.join("outside.txt");
    std::fs::write(&outside, "outside").unwrap();
    std::os::unix::fs::symlink(outside, folder.join("outside.txt")).unwrap();
    std::os::unix::fs::symlink("index.html", folder.join("inside.html")).unwrap();
    let entry = open(&f, "one").await;
    let web = f.addr.to_string();
    let (session, _) = entry.rsplit_once('/').unwrap();
    assert_eq!(
        http(&web, "GET", &format!("{session}/outside.txt"), &[], "")
            .await
            .status,
        404
    );
    assert_eq!(
        http(&web, "GET", &format!("{session}/inside.html"), &[], "")
            .await
            .status,
        200
    );
}

#[tokio::test]
async fn remote_app_keeps_metadata_but_cannot_open_local_content() {
    let f = fixture_with_transport(false).await;
    write_app(&f, "one", "t1", &[PAGE]);
    let page = f.state.apps.list(Some("t1"), None).await.unwrap();
    assert_eq!(page["apps"][0]["name"], "one");
    assert_eq!(
        f.state.apps.open("one").await.unwrap_err().0,
        "content_unreachable"
    );
}

#[tokio::test]
async fn a_file_html_artifact_is_one_static_page_without_the_api() {
    let f = fixture().await;
    std::fs::create_dir_all(&f.apps).unwrap();
    let page = f.apps.join("report.html");
    std::fs::write(
        &page,
        "<html><head></head><body>static report</body></html>",
    )
    .unwrap();
    std::fs::write(f.apps.join("secret.txt"), "neighbour").unwrap();
    f.register(
        "report",
        "t1",
        "Report",
        page.display().to_string(),
        Some("text/html; charset=utf-8"),
    );
    let apps = &f.state.apps;
    assert_eq!(
        apps.list(Some("t1"), None).await.unwrap()["apps"],
        json!([]),
        "Apps lists app folders, not pages"
    );
    let opened = apps.open("report").await.unwrap();
    let url = opened["url"].as_str().unwrap().to_owned();
    let web = f.addr.to_string();
    let reply = http(&web, "GET", &url, &[], "").await;
    assert_eq!(reply.status, 200, "{}", reply.headers);
    assert!(reply.body.contains("static report"));
    assert!(
        !reply.body.contains("api.js"),
        "no app API in a static page"
    );
    let headers = reply.headers.to_ascii_lowercase();
    assert!(
        headers.contains("content-security-policy: sandbox "),
        "{headers}"
    );
    assert!(!headers.contains("allow-same-origin"));
    std::fs::remove_file(page).unwrap();
    let missing = http(&web, "GET", &url, &[], "").await;
    assert_eq!(missing.status, 404);
    assert_eq!(missing.body, "Content not reachable from here");
    let base = url.trim_end_matches("index.html");
    for neighbour in ["secret.txt", "../secret.txt", "report.html"] {
        assert_eq!(
            http(&web, "GET", &format!("{base}{neighbour}"), &[], "")
                .await
                .status,
            404,
            "{neighbour}"
        );
    }
    assert_eq!(
        call(&f, "report", "data.read", json!({"path":"k"})).await["error"]["code"],
        "not_an_app",
        "a page has no app API"
    );
}

#[tokio::test]
async fn files_need_the_session_in_their_path_and_are_always_sandboxed() {
    let f = fixture().await;
    write_app(
        &f,
        "one",
        "t1",
        &[
            PAGE,
            ("data/a.txt", "x"),
            ("sub/app.js", "1"),
            ("evil.svg", "<svg onload='alert(1)'/>"),
        ],
    );
    let web = f.addr.to_string();
    let url = open(&f, "one").await;
    let base = url.trim_end_matches("index.html").to_owned();
    assert_eq!(
        http(&web, "GET", "/a/not-a-session/index.html", &[], "")
            .await
            .status,
        404
    );
    // No cookie: an opaque page can't send one.
    let page = http(&web, "GET", &url, &[], "").await;
    assert_eq!(page.status, 200, "{}", page.headers);
    assert!(
        page.headers
            .to_ascii_lowercase()
            .contains("cache-control: no-cache")
    );
    assert!(page.body.contains("hello"));
    std::fs::write(
        f.apps.join("one/index.html"),
        "<html><head></head><body>updated</body></html>",
    )
    .unwrap();
    let refreshed = http(&web, "GET", &url, &[], "").await;
    assert!(refreshed.body.contains("updated"));
    let reopened = open(&f, "one").await;
    let reopened_base = reopened.trim_end_matches("index.html");
    assert_eq!(
        http(&web, "GET", &format!("{reopened_base}data/a.txt"), &[], "")
            .await
            .body,
        "x"
    );
    assert!(
        refreshed
            .headers
            .to_ascii_lowercase()
            .contains("cache-control: no-cache")
    );
    assert!(
        page.body
            .contains("<head><script src=\"/_shellboy/api.js\"></script><title>"),
        "{}",
        page.body
    );
    for (path, status) in [
        ("sub/app.js", 200),
        ("data/a.txt", 200),
        ("evil.svg", 200),
        ("gone.js", 404),
    ] {
        let reply = http(&web, "GET", &format!("{base}{path}"), &[], "").await;
        assert_eq!(reply.status, status, "{path}");
        // Opened on its own at the Web UI's origin, a file must not be same-origin with it.
        let headers = reply.headers.to_ascii_lowercase();
        assert!(
            headers.contains("cache-control: no-cache"),
            "{path}: {headers}"
        );
        assert!(
            headers.contains("content-security-policy: sandbox "),
            "{path}: {headers}"
        );
        assert!(!headers.contains("allow-same-origin"), "{path}");
        assert!(
            headers.contains("x-content-type-options: nosniff"),
            "{path}"
        );
        assert!(headers.contains("access-control-allow-origin: *"), "{path}");
        assert!(headers.contains("referrer-policy: no-referrer"), "{path}");
    }
    assert_eq!(
        http(&web, "GET", &format!("{base}sub/app.js"), &[], "")
            .await
            .body,
        "1"
    );
    for sneaky in [
        "../one/index.html",
        "%2e%2e/one/index.html",
        "..%2fone%2findex.html",
        "sub/../../x",
    ] {
        assert_ne!(
            http(&web, "GET", &format!("{base}{sneaky}"), &[], "")
                .await
                .status,
            200,
            "{sneaky}"
        );
    }
    assert_eq!(http(&web, "POST", &url, &[], "").await.status, 405);
    assert!(
        http(&web, "GET", "/_shellboy/api.js", &[], "")
            .await
            .body
            .contains("shellboy")
    );
    assert!(
        http(&web, "GET", "/_shellboy/ui.css", &[], "")
            .await
            .body
            .contains("--bg")
    );
    assert_eq!(
        raw(
            &web,
            format!("GET {url} HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n")
        )
        .await,
        403,
        "DNS rebinding"
    );
}

#[tokio::test]
async fn an_app_page_cant_reach_the_web_ui() {
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    write_app(&f, "two", "t1", &[PAGE]);
    let web = f.addr.to_string();
    // A sandboxed page's requests carry `Origin: null`.
    let session = login(f.addr, &f.state).await;
    let upgrade = |origin: &str, cookie: &str| {
        format!(
            "GET /ws HTTP/1.1\r\nHost: {web}\r\nOrigin: {origin}\r\nCookie: {cookie}\r\nUpgrade: websocket\r\nConnection: upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n"
        )
    };
    assert_eq!(
        raw(&web, upgrade(&format!("http://{web}"), &session)).await,
        101,
        "the Web UI itself"
    );
    assert_eq!(raw(&web, upgrade("null", &session)).await, 403);
    assert_eq!(raw(&web, upgrade("null", "")).await, 403);
    let auth = json!({"token": f.state.auth.token()}).to_string();
    assert_eq!(
        http(
            &web,
            "POST",
            "/auth",
            &[("Origin", "null"), ("Content-Type", "application/json")],
            &auth
        )
        .await
        .status,
        403
    );
    // The token is on no route a page can read, and the app API exists only over `/ws`.
    let token = "ab".repeat(32);
    for path in [
        "/_shellboy/api.js",
        "/_shellboy/ui.css",
        &open(&f, "one").await,
    ] {
        assert!(
            !http(&web, "GET", path, &[], "").await.body.contains(&token),
            "{path}"
        );
    }
    assert_eq!(
        http(&web, "POST", "/_shellboy/call", &[("Origin", "null")], "{}")
            .await
            .status,
        404,
        "no such route for a page to call"
    );
    // Each page's data is its own: the app comes from who forwarded it, and a path can't leave.
    assert_eq!(
        call(&f, "one", "data.write", json!({"path":"k","text":"one"})).await["ok"],
        true
    );
    assert_eq!(
        call(&f, "two", "data.read", json!({"path":"k"})).await["result"]["exists"],
        false
    );
    assert_eq!(
        call(&f, "two", "data.read", json!({"path":"../../one/data/k"})).await["error"]["code"],
        "invalid_path"
    );
    assert_eq!(
        call(&f, "nothing", "data.read", json!({"path":"k"})).await["error"]["code"],
        "app_not_found"
    );
}

#[tokio::test]
async fn the_api_runs_over_the_web_uis_socket() {
    let f = fixture().await;
    write_app(&f, "one", "bound", &[PAGE]);
    let cookie = login(f.addr, &f.state).await;
    let mut request = format!("ws://{}/ws", f.addr).into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{}", f.addr).parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (mut ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    async fn response(
        ws: &mut (
                 impl futures_util::Stream<Item = Result<Message, tokio_tungstenite::tungstenite::Error>>
                 + Unpin
             ),
        id: u64,
    ) -> Value {
        loop {
            let message = crate::common::hang::guard("the app call result frame", ws.next())
                .await
                .unwrap()
                .unwrap();
            if let Message::Text(text) = message {
                let v: Value = serde_json::from_str(text.as_str()).unwrap();
                if v["t"] == "result" && v["id"] == id {
                    return v["response"].clone();
                }
            }
        }
    }
    let send = |id: u64, command: &str, args: Value| {
        Message::Text(
            json!({"t":"call","id":id,"command":command,"args":args})
                .to_string()
                .into(),
        )
    };
    ws.send(send(1, "apps.list", json!({"thread":"bound"})))
        .await
        .unwrap();
    let page = response(&mut ws, 1).await["result"].clone();
    assert_eq!(page["apps"][0]["title"], "one");
    let app_dir = f.apps.join("one");
    std::fs::write(
        app_dir.join("app.json"),
        r#"{"params":[{"name":"note","label":"Note","kind":"text","required":true},{"name":"mode","label":"Mode","kind":"choice","choices":[{"value":"all","label":"Whole board"}]}]}"#,
    )
    .unwrap();
    let legacy = app_dir.join(".instances.json");
    std::fs::write(&legacy, "legacy metadata").unwrap();
    ws.send(send(8, "apps.launch.spec", json!({"name":"one"})))
        .await
        .unwrap();
    let spec = response(&mut ws, 8).await;
    assert_eq!(
        spec["result"]["params"][0],
        json!({"name":"note","label":"Note","kind":"text","required":true})
    );
    ws.send(send(
        7,
        "apps.open",
        json!({"name":"one","params":{"note":"a".repeat(1025)}}),
    ))
    .await
    .unwrap();
    let refused = response(&mut ws, 7).await;
    assert_eq!(refused["error"]["code"], "invalid_params");
    assert_eq!(refused["error"]["details"]["parameter"], "note");
    ws.send(send(
        9,
        "apps.open",
        json!({"name":"one","params":{"mode":"all","note":"Exact note"}}),
    ))
    .await
    .unwrap();
    let opened = response(&mut ws, 9).await;
    assert_eq!(
        opened["result"]["params"],
        json!({"mode":"all","note":"Exact note"})
    );
    // The words of the form, in its order.
    assert_eq!(
        opened["result"]["labels"],
        json!(["Exact note", "Whole board"])
    );
    assert_eq!(std::fs::read_to_string(&legacy).unwrap(), "legacy metadata");
    // The rest of this relay test uses the manifest-free app.
    std::fs::remove_file(app_dir.join("app.json")).unwrap();
    write_app(&f, "two", "other", &[PAGE]);
    write_app(&f, "three", "other", &[PAGE]);
    ws.send(send(20, "apps.list", json!({}))).await.unwrap();
    let page = response(&mut ws, 20).await["result"].clone();
    assert!(
        !f.owner
            .other_calls
            .lock()
            .unwrap()
            .iter()
            .any(|command| matches!(command, Command::ThreadGet(_))),
        "scheme page titles must not trigger one Thread read per app"
    );
    let batches: Vec<_> = f
        .owner
        .other_calls
        .lock()
        .unwrap()
        .iter()
        .filter_map(|command| match command {
            Command::ThreadList(args) => args.thread_ids.clone(),
            _ => None,
        })
        .collect();
    assert_eq!(batches.len(), 1);
    assert_eq!(batches[0].len(), 2);
    assert!(batches[0].iter().any(|id| id == "bound"));
    assert!(batches[0].iter().any(|id| id == "other"));
    let apps = page["apps"].as_array().unwrap();
    for (app, title) in [
        ("one", "Thread bound"),
        ("two", "Thread other"),
        ("three", "Thread other"),
    ] {
        assert_eq!(
            apps.iter().find(|row| row["name"] == app).unwrap()["thread_title"],
            title
        );
    }

    for i in 0..34 {
        write_app(
            &f,
            &format!("page-{i:02}"),
            &format!("owner-{i:02}"),
            &[PAGE],
        );
    }
    write_app(&f, "archived-app", "archived-owner", &[PAGE]);
    write_app(&f, "orphan", "deleted-owner", &[PAGE]);
    ws.send(send(21, "apps.list", json!({}))).await.unwrap();
    let first_page = response(&mut ws, 21).await["result"].clone();
    assert_eq!(first_page["apps"][0]["name"], "orphan");
    assert!(first_page["apps"][0].get("thread_title").is_none());
    assert_eq!(first_page["apps"][1]["name"], "page-33");
    assert!(
        !first_page["apps"]
            .as_array()
            .unwrap()
            .iter()
            .any(|app| app["name"] == "archived-app")
    );
    *f.title_fault.lock().unwrap() = true;
    ws.send(send(23, "apps.list", json!({}))).await.unwrap();
    let failed_titles = response(&mut ws, 23).await["result"].clone();
    let failed_apps = failed_titles["apps"].as_array().unwrap();
    let original_apps = first_page["apps"].as_array().unwrap();
    assert_eq!(failed_apps.len(), original_apps.len());
    for (actual, original) in failed_apps.iter().zip(original_apps) {
        assert_eq!(actual["name"], original["name"]);
        assert!(actual.get("thread_title").is_none());
    }
    // Updating an older artifact must not move it across the owner-wide cursor.
    write_app(&f, "one", "bound", &[PAGE]);
    let opaque = failed_titles["next_cursor"].as_str().unwrap();
    ws.send(send(22, "apps.list", json!({"cursor":opaque})))
        .await
        .unwrap();
    let second_page = response(&mut ws, 22).await["result"].clone();
    let later: Vec<_> = second_page["apps"]
        .as_array()
        .unwrap()
        .iter()
        .map(|app| app["name"].as_str().unwrap())
        .collect();
    assert!(later.contains(&"one"));
    assert!(later.contains(&"two"));
    assert!(!later.contains(&"archived-app"));
    assert!(
        second_page["apps"]
            .as_array()
            .unwrap()
            .iter()
            .all(|app| app.get("thread_title").is_none())
    );
    {
        let calls = f.owner.other_calls.lock().unwrap();
        assert!(
            !calls
                .iter()
                .any(|call| matches!(call, Command::ThreadList(args) if args.thread_ids.is_none()))
        );
        assert!(calls.iter().any(|call| matches!(call, Command::ArtifactList(args)
            if args.thread_id.is_none() && args.scheme.as_deref() == Some("shellboy-app") && args.cursor.as_deref() == Some(opaque))));
    }
    *f.title_fault.lock().unwrap() = false;

    ws.send(send(2, "apps.open", json!({"name":"one"})))
        .await
        .unwrap();
    let opened = response(&mut ws, 2).await;
    let session = opened["result"]["session"].as_str().unwrap();
    assert_eq!(opened["result"]["url"], format!("/a/{session}/index.html"));
    ws.send(send(
        3,
        "apps.call",
        json!({"name":"one","session":session,"op":"app.info","args":{}}),
    ))
    .await
    .unwrap();
    assert_eq!(
        response(&mut ws, 3).await["result"]["result"]["thread"],
        "bound"
    );
    // A write past the old 1 MiB frame, as an app's data.write can be.
    let large = "x".repeat(4 * 1024 * 1024);
    ws.send(send(
        4,
        "apps.call",
        json!({"name":"one","session":session,"op":"data.write","args":{"path":"big.txt","text":large}}),
    ))
    .await
    .unwrap();
    assert_eq!(response(&mut ws, 4).await["result"]["ok"], true);
    assert_eq!(
        std::fs::metadata(f.apps.join("one/data/big.txt"))
            .unwrap()
            .len(),
        4 * 1024 * 1024
    );
    // A wait holds no ordinary slot, and cancelling it ends it.
    ws.send(send(
        9,
        "apps.call",
        json!({"name":"one","session":session,"op":"data.wait","args":{}}),
    ))
    .await
    .unwrap();
    let version = response(&mut ws, 9).await["result"]["result"]["version"].clone();
    assert!(version.is_u64());
    for id in 10..16u64 {
        ws.send(send(
            id,
            "apps.call",
            json!({"name":"one","session":session,"op":"data.wait","args":{"version":version}}),
        ))
        .await
        .unwrap();
    }
    ws.send(send(5, "apps.list", json!({"thread":"bound"})))
        .await
        .unwrap();
    assert_eq!(
        response(&mut ws, 5).await["result"]["apps"][0]["name"],
        "one"
    );
    for id in 10..16u64 {
        ws.send(Message::Text(
            json!({"t":"cancel","id":id}).to_string().into(),
        ))
        .await
        .unwrap();
    }
    ws.send(send(8, "apps.list", json!({"thread":"bound"})))
        .await
        .unwrap();
    let listed = response(&mut ws, 8).await;
    assert_eq!(listed["result"]["apps"][0]["name"], "one");
    assert!(listed["result"]["apps"][0].get("instances").is_none());
}

#[tokio::test]
async fn data_detects_concurrent_writes_and_stays_inside() {
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    assert_eq!(
        call(&f, "one", "data.read", json!({"path":"a/b.json"})).await["result"],
        json!({"exists":false,"text":null,"hash":null})
    );
    let first = call(
        &f,
        "one",
        "data.write",
        json!({"path":"a/b.json","text":"[1]","hash":null,"check":true}),
    )
    .await;
    let hash = first["result"]["hash"].as_str().unwrap().to_owned();
    assert_eq!(
        std::fs::read_to_string(f.apps.join("one/data/a/b.json")).unwrap(),
        "[1]",
        "shared with the Thread"
    );
    let read = call(&f, "one", "data.read", json!({"path":"a/b.json"})).await;
    assert_eq!(read["result"]["text"], "[1]");
    assert_eq!(read["result"]["hash"], hash.as_str());
    // A write from the Thread, between the page's read and its write.
    std::fs::write(f.apps.join("one/data/a/b.json"), "[2]").unwrap();
    let stale = call(
        &f,
        "one",
        "data.write",
        json!({"path":"a/b.json","text":"[3]","hash":hash,"check":true}),
    )
    .await;
    assert_eq!(stale["error"]["code"], "conflict");
    assert_eq!(
        std::fs::read_to_string(f.apps.join("one/data/a/b.json")).unwrap(),
        "[2]"
    );
    assert_eq!(
        call(
            &f,
            "one",
            "data.write",
            json!({"path":"a/b.json","text":"[1]","hash":null,"check":true})
        )
        .await["error"]["code"],
        "conflict"
    );
    assert_eq!(
        call(
            &f,
            "one",
            "data.write",
            json!({"path":"a/b.json","text":"[4]"})
        )
        .await["ok"],
        true,
        "without a hash it overwrites"
    );
    for bad in ["../app.json", "/etc/passwd", "a/../../x", "..\\x", ""] {
        assert_eq!(
            call(&f, "one", "data.write", json!({"path":bad,"text":"x"})).await["error"]["code"],
            "invalid_path",
            "{bad}"
        );
        assert_eq!(
            call(&f, "one", "data.read", json!({"path":bad})).await["error"]["code"],
            "invalid_path",
            "{bad}"
        );
    }
    let listed = call(&f, "one", "data.list", json!({})).await;
    assert_eq!(listed["result"]["entries"][0]["name"], "a");
    assert_eq!(listed["result"]["entries"][0]["dir"], true);
    assert_eq!(
        std::fs::read_dir(f.apps.join("one/data/a"))
            .unwrap()
            .count(),
        1,
        "no temp file left"
    );
    #[cfg(unix)]
    {
        std::fs::write(f.root.join("outside.txt"), "secret").unwrap();
        std::os::unix::fs::symlink(f.root.join("outside.txt"), f.apps.join("one/data/link"))
            .unwrap();
        std::os::unix::fs::symlink(&f.root, f.apps.join("one/data/out")).unwrap();
        assert_eq!(
            call(&f, "one", "data.read", json!({"path":"link"})).await["result"]["exists"],
            false
        );
        assert_eq!(
            call(&f, "one", "data.write", json!({"path":"out/x","text":"x"})).await["error"]["code"],
            "invalid_path"
        );
        assert!(!f.root.join("x").exists());
        assert_eq!(
            http(
                &f.addr.to_string(),
                "GET",
                &open(&f, "one").await.replace("index.html", "data/link"),
                &[],
                ""
            )
            .await
            .status,
            404
        );
    }
}

/// The label is the served title on one line, cut to Core's 64 characters (#731).
#[tokio::test]
async fn an_app_message_is_signed_with_its_title() {
    let f = fixture().await;
    for (name, title) in [
        (
            "long",
            format!("  Release\nboard\u{2028}{}\t", "界".repeat(80)),
        ),
        ("blank", " \n ".to_owned()),
    ] {
        write_app(&f, name, "bound", &[PAGE]);
        f.register(
            name,
            "bound",
            &title,
            format!("shellboy-app:{}", f.apps.join(name).display()),
            None,
        );
        assert_eq!(
            call(&f, name, "thread.send", json!({"text":"hi"})).await["ok"],
            true
        );
    }
    let labels: Vec<_> = f
        .owner
        .other_calls
        .lock()
        .unwrap()
        .iter()
        .filter_map(|c| match c {
            Command::MessageSend(s) => s.sender_label.clone(),
            _ => None,
        })
        .collect();
    let long = format!("app:Release board {}…", "界".repeat(45));
    assert_eq!(long.chars().count(), 64);
    assert_eq!(labels, [long, "app".to_owned()]);
}

#[tokio::test]
async fn messages_are_recorded_as_from_the_app_not_a_person() {
    let f = fixture().await;
    write_app(&f, "one", "bound", &[PAGE]);
    assert_eq!(
        call(&f, "one", "app.info", json!({})).await["result"]["thread"],
        "bound"
    );
    assert_eq!(
        call(&f, "one", "thread.send", json!({"text":"hi"})).await["ok"],
        true
    );
    call(
        &f,
        "one",
        "thread.send",
        json!({"text":"there","thread":"other"}),
    )
    .await;
    let sends: Vec<_> = f
        .owner
        .other_calls
        .lock()
        .unwrap()
        .iter()
        .filter_map(|c| {
            if let Command::MessageSend(s) = c {
                Some(s.clone())
            } else {
                None
            }
        })
        .collect();
    assert_eq!(sends.len(), 2);
    assert!(!sends[0].human);
    assert_eq!(sends[0].sender_label.as_deref(), Some("app:one"));
    assert_eq!(sends[0].thread_id.as_deref(), Some("bound"));
    assert_eq!(sends[1].thread_id.as_deref(), Some("other"));
    assert_eq!(
        call(&f, "one", "thread.messages", json!({"limit":5000})).await["ok"],
        true
    );
    assert!(
        f.owner
            .other_calls
            .lock()
            .unwrap()
            .iter()
            .any(|c| matches!(c, Command::HistoryList(a) if a.limit == 200)),
        "limit is capped"
    );
    assert_eq!(
        call(&f, "one", "threads.list", json!({})).await["result"]["items"][0]["thread_id"],
        "t1"
    );
    assert_eq!(
        call(&f, "one", "nope", json!({})).await["error"]["code"],
        "unknown_call"
    );
    assert_eq!(
        call(
            &f,
            "one",
            "data.write",
            json!({"path":"k","text":"still works"})
        )
        .await["ok"],
        true
    );
}

#[tokio::test(start_paused = true)]
async fn on_change_uses_the_shared_hints() {
    let f = fixture().await;
    write_app(&f, "one", "bound", &[PAGE]);
    let wait = |args| f.state.apps.call("one", "events.wait", args);
    let initial = wait(json!({})).await;
    assert_eq!(initial["result"]["changed"], false, "{initial}");
    f.state.hub.hint(["elsewhere"]);
    f.state.hub.hint(["bound"]);
    let out = wait(json!({"version": initial["result"]["version"]})).await;
    assert_eq!(out["result"]["changed"], true);
    assert_eq!(out["result"]["threads"], json!(["bound"]));
}

#[tokio::test(start_paused = true)]
async fn app_list_watch_translates_only_global_membership_facts() {
    use shellboy_studio::hub::EventUpdate;

    let f = fixture().await;
    write_app(&f, "list", "bound", &[PAGE]);
    write_app(&f, "exact", "bound", &[PAGE]);
    let list = |version| {
        f.state.apps.call(
            "list",
            "events.wait",
            json!({"list": true, "version":version}),
        )
    };
    let exact = |version| {
        f.state
            .apps
            .call("exact", "events.wait", json!({"version":version}))
    };
    let mut list_at = list(Value::Null).await["result"]["version"].clone();
    let mut exact_at = exact(Value::Null).await["result"]["version"].clone();

    for update in [
        EventUpdate {
            index_changed: true,
            ..EventUpdate::default()
        },
        EventUpdate {
            retention_changed: true,
            ..EventUpdate::default()
        },
    ] {
        f.state.hub.apply_events(None, [], None, vec![], update);
        let seen = list(list_at).await;
        list_at = seen["result"]["version"].clone();
        assert_eq!(seen["result"]["list"], true, "{seen}");
        assert_eq!(seen["result"]["threads"], json!([]));
        let quiet = exact(exact_at).await;
        exact_at = quiet["result"]["version"].clone();
        assert_eq!(quiet["result"]["changed"], false, "{quiet}");
    }
    f.state.hub.hint(["bound"]);
    let seen = list(list_at).await;
    assert_eq!(seen["result"]["threads"], json!(["bound"]));
    assert_eq!(seen["result"]["list"], false);
}

#[tokio::test]
async fn hosts_are_bounded_and_unused_ones_make_room() {
    let f = fixture().await;
    let max = shellboy_studio::apps::MAX_HOSTED_APPS;
    for n in 0..max {
        write_app(&f, &format!("app{n}"), "t1", &[PAGE]);
        assert_eq!(
            call(&f, &format!("app{n}"), "app.info", json!({})).await["ok"],
            true
        );
    }
    // None of them is in use, so a new one takes a slot instead of being refused.
    write_app(&f, "late", "t1", &[PAGE]);
    assert_eq!(call(&f, "late", "app.info", json!({})).await["ok"], true);
}

#[tokio::test]
async fn watchers_stop_with_the_bridge() {
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    assert_eq!(call(&f, "one", "data.wait", json!({})).await["ok"], true);
    f.cancel.cancel();
    crate::common::hang::guard(
        "the app watcher to stop with the bridge",
        f.state.apps.stopped(),
    )
    .await;
}

#[tokio::test]
async fn data_changes_from_outside_reach_the_page_through_one_watcher() {
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE, ("data/start.txt", "x")]);
    let first = call(&f, "one", "data.wait", json!({})).await;
    let mut version = first["result"]["version"].clone();
    assert_eq!(
        first["result"]["changed"], false,
        "the first call only learns where things stand"
    );
    // Write outside the API and wait for the public version change.
    let path = f.apps.join("one/data/a.json");
    std::fs::write(&path, "new").unwrap();
    let out = call(&f, "one", "data.wait", json!({"version": version})).await;
    assert_eq!(out["result"]["changed"], true, "{out}");
    assert!(
        out["result"]["paths"]
            .as_array()
            .unwrap()
            .iter()
            .any(|path| path == "a.json"),
        "{out}"
    );
    version = out["result"]["version"].clone();
    std::fs::remove_file(path).unwrap();
    let out = call(&f, "one", "data.wait", json!({"version": version})).await;
    assert_eq!(out["result"]["changed"], true, "{out}");
    assert_eq!(
        out["result"]["gap"], true,
        "a removal requires a full re-read: {out}"
    );
}

/// A stand-in for an app's backend service: listens on 127.0.0.1, answers JSON when the request carries
/// `token` and 401 otherwise, and records every request it saw.
async fn fake_backend(token: &str) -> (u16, Arc<Mutex<Vec<String>>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    let want = format!("Bearer {token}");
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else {
                return;
            };
            let mut raw = Vec::new();
            let mut chunk = [0u8; 4096];
            let (head, body) = loop {
                let n = stream.read(&mut chunk).await.unwrap_or(0);
                raw.extend_from_slice(&chunk[..n]);
                let text = String::from_utf8_lossy(&raw).into_owned();
                if let Some((head, body)) = text.split_once("\r\n\r\n") {
                    let length = head
                        .lines()
                        .find_map(|l| {
                            l.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .map(|v| v.trim().parse::<usize>().unwrap_or(0))
                        })
                        .unwrap_or(0);
                    if body.len() >= length || n == 0 {
                        break (head.to_owned(), body.to_owned());
                    }
                } else if n == 0 {
                    break (text, String::new());
                }
            };
            log.lock().unwrap().push(format!("{head}\r\n\r\n{body}"));
            let allowed = head
                .lines()
                .any(|l| l.eq_ignore_ascii_case(&format!("authorization: {want}")));
            let reply = if allowed {
                let out = json!({"got": body}).to_string();
                format!(
                    "HTTP/1.0 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{out}",
                    out.len()
                )
            } else {
                "HTTP/1.0 401 Unauthorized\r\nContent-Length: 0\r\n\r\n".to_owned()
            };
            let _ = stream.write_all(reply.as_bytes()).await;
        }
    });
    (port, seen)
}

/// A signed-in page's socket.
async fn app_socket(
    f: &Fixture,
) -> tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>> {
    let cookie = login(f.addr, &f.state).await;
    let mut request = format!("ws://{}/ws", f.addr).into_client_request().unwrap();
    let headers = request.headers_mut();
    headers.insert("origin", format!("http://{}", f.addr).parse().unwrap());
    headers.insert("cookie", cookie.parse().unwrap());
    tokio_tungstenite::connect_async(request).await.unwrap().0
}

/// One call as the Web UI's socket carries it: `apps.call` over `/ws`, for the launch it opened.
async fn ws_app_call(f: &Fixture, name: &str, op: &str, args: Value) -> Value {
    let mut ws = app_socket(f).await;
    let open = json!({"t": "call", "id": 1, "command": "apps.open", "args": {"name": name}});
    let session = socket_call(&mut ws, open).await["session"].take();
    let args = json!({"name": name, "session": session, "op": op, "args": args});
    socket_call(
        &mut ws,
        json!({"t": "call", "id": 2, "command": "apps.call", "args": args}),
    )
    .await
}

async fn socket_call(
    ws: &mut tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >,
    call: Value,
) -> Value {
    ws.send(Message::Text(call.to_string().into()))
        .await
        .unwrap();
    loop {
        let message = crate::common::hang::guard("the next app frame", ws.next())
            .await
            .unwrap()
            .unwrap();
        if let Message::Text(text) = message {
            let v: Value = serde_json::from_str(text.as_str()).unwrap();
            if v["t"] == "result" && v["id"] == call["id"] {
                return v["response"]["result"].clone();
            }
        }
    }
}

#[tokio::test]
async fn a_launch_no_page_asked_for_ends_with_its_connection_and_a_shown_one_stays() {
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    let mut ws = app_socket(&f).await;
    let mut opened = Vec::new();
    for id in 1..=3 {
        let call = json!({"t": "call", "id": id, "command": "apps.open", "args": {"name": "one"}});
        let launch = socket_call(&mut ws, call).await;
        let text = |key: &str| launch[key].as_str().unwrap().to_owned();
        opened.push((text("url"), text("session")));
    }
    let [shown, late, lost] = opened.try_into().unwrap();
    let web = f.addr.to_string();
    let status = async |url: &str| http(&web, "GET", url, &[], "").await.status;
    assert_eq!(status(&shown.0).await, 200);

    // The page answers a launch it no longer wants; the bridge ends the one the page never heard of.
    let args = json!({"name": "one", "op": "file.retire", "args": {}, "session": late.1});
    let retired = json!({"t": "call", "id": 4, "command": "apps.call", "args": args, "selected_instance": "core-a"});
    assert_eq!(socket_call(&mut ws, retired).await["ok"], true);
    assert_eq!(status(&late.0).await, 404);
    // Studio alone knows which launches stand: it tells a page that asks, and refuses a call from an ended one.
    let shown_by_page = json!({"sessions": [shown.1, late.1]});
    let ask = json!({"t": "call", "id": 5, "command": "apps.launches", "args": shown_by_page});
    assert_eq!(
        socket_call(&mut ws, ask).await,
        json!({"standing": [shown.1]})
    );
    for (id, session, code) in [(6, &shown.1, Value::Null), (7, &late.1, json!("app_ended"))] {
        let args = json!({"name": "one", "op": "app.info", "args": {}, "session": session});
        let call = json!({"t": "call", "id": id, "command": "apps.call", "args": args});
        assert_eq!(socket_call(&mut ws, call).await["error"]["code"], code);
    }
    // Requests that do not serve the launch page show nothing, so they keep nothing.
    let missing = lost.0.replace("index.html", "missing.js");
    assert_eq!(status(&missing).await, 404);
    assert_eq!(http(&web, "POST", &lost.0, &[], "").await.status, 405);
    assert_eq!(http(&web, "HEAD", &lost.0, &[], "").await.status, 200);
    ws.close(None).await.unwrap();
    // The bridge drops the stream last, after it has ended the connection's launches.
    let ended = async { while let Some(Ok(_)) = ws.next().await {} };
    crate::common::hang::guard("the end of the page's connection", ended).await;
    assert_eq!(status(&lost.0).await, 404);
    assert_eq!(status(&shown.0).await, 200);
}

#[tokio::test]
async fn another_core_ends_a_shown_launch_and_the_same_core_out_of_reach_does_not() {
    use shellboy_studio::{envelope::OwnerEvent, envelope::OwnerState, hub};

    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    let mut ws = app_socket(&f).await;
    let open = json!({"t": "call", "id": 1, "command": "apps.open", "args": {"name": "one"}});
    let launch = socket_call(&mut ws, open).await;
    let web = f.addr.to_string();
    let mut answers = async |id: u64| {
        let url = launch["url"].as_str().unwrap();
        let args =
            json!({"name": "one", "op": "app.info", "args": {}, "session": launch["session"]});
        let call = json!({"t": "call", "id": id, "command": "apps.call", "args": args});
        let args = json!({"sessions": [launch["session"]]});
        let ask = json!({"t": "call", "id": id + 1, "command": "apps.launches", "args": args});
        (
            http(&web, "GET", url, &[], "").await.status,
            socket_call(&mut ws, call).await["error"]["code"].take(),
            socket_call(&mut ws, ask).await["standing"].take(),
        )
    };
    let stands = (200, Value::Null, json!([launch["session"]]));
    assert_eq!(answers(2).await, stands);
    // Without a Core nothing starts and nothing is answered, and no launch is said to have ended.
    let lost = Some((OwnerState::Unreachable, OwnerEvent::Unreachable));
    (f.state.hub).apply_events(lost, [], None, vec![], hub::EventUpdate::default());
    let not_running = (404, json!("app_not_running"), Value::Null);
    assert_eq!(answers(4).await, not_running);
    assert_eq!(
        f.state.apps.open("one").await.unwrap_err().0,
        "app_not_running"
    );
    connect_core(&f.state.hub, "inst1");
    assert_eq!(answers(6).await, stands);
    connect_core(&f.state.hub, "inst2");
    assert_eq!(answers(8).await, (404, json!("app_ended"), json!([])));
}

#[tokio::test]
async fn named_services_are_shared_by_pages_and_composed_by_one_page() {
    let f = fixture().await;
    write_app(&f, "board", "t1", &[PAGE]);
    write_app(&f, "report", "t1", &[PAGE]);
    write_app(&f, "dashboard", "t1", &[PAGE]);
    let (tracker_port, tracker_seen) = fake_backend("tracker-token").await;
    let (calendar_port, calendar_seen) = fake_backend("calendar-token").await;
    let (other_port, other_seen) = fake_backend("other-thread-token").await;
    f.service(
        "tracker-a",
        "t1",
        "tracker",
        Some((tracker_port, "tracker-token")),
    );
    f.service(
        "calendar-a",
        "t1",
        "calendar",
        Some((calendar_port, "calendar-token")),
    );
    f.service(
        "tracker-b",
        "t2",
        "tracker",
        Some((other_port, "other-thread-token")),
    );

    for page in ["board", "report"] {
        let out = ws_app_call(
            &f,
            page,
            "call",
            json!({"service_name":"tracker","path":"/issues","body":{"page":page}}),
        )
        .await;
        assert_eq!(out["ok"], true, "{page}: {out}");
        assert_eq!(out["result"]["status"], 200);
        let echoed: Value =
            serde_json::from_str(out["result"]["body"]["got"].as_str().unwrap()).unwrap();
        assert_eq!(echoed, json!({"page":page}));
    }
    let combined = ws_app_call(
        &f,
        "dashboard",
        "call",
        json!({"service_name":"tracker","path":"/issues"}),
    )
    .await;
    assert_eq!(combined["ok"], true, "{combined}");
    let combined = ws_app_call(
        &f,
        "dashboard",
        "call",
        json!({"service_name":"calendar","path":"/events"}),
    )
    .await;
    assert_eq!(combined["ok"], true, "{combined}");
    {
        let requests = tracker_seen.lock().unwrap();
        assert_eq!(requests.len(), 3);
        assert!(
            requests
                .iter()
                .all(|request| request.starts_with("POST /issues "))
        );
    }
    assert_eq!(calendar_seen.lock().unwrap().len(), 1);
    assert!(
        other_seen.lock().unwrap().is_empty(),
        "same-name service in another Thread is not selected"
    );

    // The caller cannot redirect resolution to Thread t2 by adding a Thread field.
    let redirected = ws_app_call(
        &f,
        "board",
        "call",
        json!({"service_name":"tracker","thread_id":"t2","path":"/issues"}),
    )
    .await;
    assert_eq!(redirected["ok"], true, "{redirected}");
    assert_eq!(tracker_seen.lock().unwrap().len(), 4);
    assert!(other_seen.lock().unwrap().is_empty());

    // A stale endpoint token remains a typed backend_refused error.
    f.service(
        "tracker-a",
        "t1",
        "tracker",
        Some((tracker_port, "stale-token")),
    );
    let refused = ws_app_call(
        &f,
        "board",
        "call",
        json!({"service_name":"tracker","path":"/issues"}),
    )
    .await;
    assert_eq!(refused["error"]["code"], "backend_refused", "{refused}");
    f.service(
        "tracker-a",
        "t1",
        "tracker",
        Some((tracker_port, "tracker-token")),
    );

    for bad in ["//elsewhere/x", "api", "/a b", "/x#y"] {
        let out = ws_app_call(
            &f,
            "board",
            "call",
            json!({"service_name":"tracker","path":bad}),
        )
        .await;
        assert_eq!(out["error"]["code"], "invalid_path", "{bad}: {out}");
    }

    assert_eq!(
        tracker_seen.lock().unwrap().len(),
        5,
        "malformed paths never reach the tracker"
    );

    // Validation takes precedence over endpoint lookup, even when the service is stopped.
    f.service("tracker-a", "t1", "tracker", None);
    let invalid_while_stopped = ws_app_call(
        &f,
        "board",
        "call",
        json!({"service_name":"tracker","path":"//invalid"}),
    )
    .await;
    assert_eq!(invalid_while_stopped["error"]["code"], "invalid_path");

    // Stopping one shared service makes both pages observe backend_down.
    for page in ["board", "report"] {
        let out = ws_app_call(
            &f,
            page,
            "call",
            json!({"service_name":"tracker","path":"/issues"}),
        )
        .await;
        assert_eq!(out["error"]["code"], "backend_down", "{page}: {out}");
    }
}

#[tokio::test]
async fn a_named_service_reports_a_dead_socket_and_uses_the_next_published_endpoint() {
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    // Darwin can leave a connect pending to a bound-but-not-listening socket.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    f.service("tracker", "t1", "tracker", Some((port, "old")));
    let call = || {
        ws_app_call(
            &f,
            "one",
            "call",
            json!({"service_name":"tracker","path":"/issues"}),
        )
    };
    let down = call().await;
    assert_eq!(down["error"]["code"], "backend_down", "{down}");
    let (port, _) = fake_backend("fresh").await;
    f.service("tracker", "t1", "tracker", Some((port, "fresh")));
    let recovered = call().await;
    assert_eq!(recovered["ok"], true, "{recovered}");
}

#[tokio::test]
async fn a_page_cannot_reach_another_threads_service_with_the_same_name() {
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    let (other_port, other_seen) = fake_backend("thread-two-token").await;
    // A pre-1.0 endpoint file is not a fallback even when its backend is live.
    std::fs::write(
        f.apps.join("one/.app.endpoint"),
        json!({"port":other_port,"token":"thread-two-token"}).to_string(),
    )
    .unwrap();
    f.service(
        "tracker-t2",
        "t2",
        "tracker",
        Some((other_port, "thread-two-token")),
    );

    let out = ws_app_call(
        &f,
        "one",
        "call",
        json!({"service_name":"tracker","thread_id":"t2","path":"/secret"}),
    )
    .await;
    assert_eq!(out["error"]["code"], "no_backend", "{out}");
    assert!(
        other_seen.lock().unwrap().is_empty(),
        "the other Thread's service is never contacted"
    );
}

#[tokio::test]
async fn the_page_is_never_served_a_hidden_file() {
    let f = fixture().await;
    write_app(
        &f,
        "one",
        "t1",
        &[
            PAGE,
            (".env", "hidden-secret"),
            (".app.endpoint", "hidden-secret"),
            (".app.endpoint.tmp", "hidden-secret"),
            (".git/config", "hidden-secret"),
            (".hidden/inner.txt", "hidden-secret"),
            ("sub/ok.txt", "plain"),
        ],
    );
    let base = open(&f, "one")
        .await
        .trim_end_matches("index.html")
        .to_owned();
    let web = f.addr.to_string();
    for path in [
        ".app.endpoint",
        "./.app.endpoint",
        "%2E/.app.endpoint",
        "sub/../.app.endpoint",
        ".APP.ENDPOINT",
        ".app.endpoint.",
        ".app.endpoint.tmp",
        ".env",
        "./.env",
        "%2E/.env",
        "sub/../.env",
        ".GIT/config",
        ".git/config",
        ".hidden/inner.txt",
    ] {
        let reply = http(&web, "GET", &format!("{base}{path}"), &[], "").await;
        assert_eq!(reply.status, 404, "{path}");
        assert!(!reply.body.contains("hidden-secret"), "{path}");
    }
    let ok = http(&web, "GET", &format!("{base}./sub/ok.txt"), &[], "").await;
    assert_eq!((ok.status, ok.body.as_str()), (200, "plain"));
}

async fn app_response_framing(
    framing: &'static str,
    reset: bool,
    hold_open_for_answer: bool,
) -> Value {
    let f = fixture().await;
    write_app(&f, "one", "t1", &[PAGE]);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .unwrap();
    f.service(
        "state-t1",
        "t1",
        "state",
        Some((listener.local_addr().unwrap().port(), "fixture")),
    );
    let (answered, close) = tokio::sync::oneshot::channel();
    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut head = Vec::new();
        while !head.ends_with(b"\r\n\r\n") {
            head.push(stream.read_u8().await.unwrap());
        }
        let head = std::str::from_utf8(&head).unwrap();
        let size = head
            .lines()
            .find_map(|line| line.strip_prefix("Content-Length: "))
            .unwrap()
            .parse::<usize>()
            .unwrap();
        stream.read_exact(&mut vec![0; size]).await.unwrap();
        let response = format!(
            "HTTP/1.0 200 OK\r\nContent-Type: application/json\r\n{framing}\r\n{{\"ok\":true}}"
        );
        stream.write_all(response.as_bytes()).await.unwrap();
        if hold_open_for_answer {
            // A full framed answer must be returned before the peer closes (here with a reset).
            close.await.unwrap();
        }
        if reset {
            stream.set_zero_linger().unwrap();
        } else {
            stream.shutdown().await.unwrap();
        }
    });
    let out = ws_app_call(
        &f,
        "one",
        "call",
        json!({"service_name":"state","path":"/state","body":{"page":true}}),
    )
    .await;
    if hold_open_for_answer {
        answered.send(()).unwrap();
    }
    server.await.unwrap();
    out
}

#[tokio::test]
async fn app_proxy_uses_a_complete_framed_answer_without_waiting_for_peer_close() {
    let out = app_response_framing("Content-Length: 11\r\n", true, true).await;
    assert_eq!(
        out,
        json!({"ok":true,"result":{"status":200,"body":{"ok":true}}})
    );
}

#[tokio::test]
async fn app_proxy_rejects_a_short_framed_answer_at_end_or_reset() {
    for reset in [false, true] {
        let out = app_response_framing("Content-Length: 12\r\n", reset, false).await;
        assert_eq!(out["error"]["code"], "backend_failed", "{out}");
    }
}

#[tokio::test]
async fn app_proxy_uses_an_unframed_answer_at_normal_end() {
    let out = app_response_framing("", false, false).await;
    assert_eq!(
        out,
        json!({"ok":true,"result":{"status":200,"body":{"ok":true}}})
    );
}

#[tokio::test]
async fn app_proxy_rejects_an_unframed_answer_at_reset() {
    let out = app_response_framing("", true, false).await;
    assert_eq!(out["error"]["code"], "backend_failed", "{out}");
}

#[tokio::test]
async fn app_proxy_rejects_unsupported_transfer_encoding() {
    for framing in [
        "Transfer-Encoding: chunked\r\n",
        "Content-Length: 11\r\ntransfer-encoding: chunked\r\n",
    ] {
        let out = app_response_framing(framing, false, false).await;
        assert_eq!(out["error"]["code"], "backend_failed", "{out}");
    }
}
