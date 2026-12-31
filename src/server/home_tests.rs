use super::*;
use crate::test_hang::guard;
use serde_json::{Value, json};
use shellboy::protocol::{ApiError, Command, ErrorCode, Origin, Response as OwnerReply};
use std::{
    fs,
    net::SocketAddr,
    path::{Path, PathBuf},
    process::Stdio,
};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    net::TcpListener,
    process::{Child, Command as Process},
};
use tower::ServiceExt;

const TOKEN: &str = "fixture-local-home-token";
const PHONE: &str = "phone.example.test";
const SOURCE: &str = "{\"version\":1,\"title\":\"Today\",\"sources\":[\"usage\"]}\n";

struct OwnerFixture;
impl Owner for OwnerFixture {
    async fn call(
        &self,
        command: Command,
        _: Option<String>,
        _: Option<Origin>,
    ) -> Result<OwnerReply<Value>, ApiError> {
        match command {
            Command::ThreadGet(args) if args.thread_id.as_deref() == Some("fixture-thread") => Ok(
                OwnerReply::success("fixture-op", json!({"thread_id":"fixture-thread"})),
            ),
            _ => Err(ApiError::new(
                ErrorCode::InvalidState,
                "fixture thread missing",
            )),
        }
    }
}

struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("studio-home-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("studio")).unwrap();
        Self(root)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn state(data: &Path, listen: SocketAddr) -> AppState<OwnerFixture> {
    Shared::new(
        Arc::new(OwnerFixture),
        Hub::new(),
        Auth::new(TOKEN.into()),
        ServerConfig {
            listen,
            extra_hosts: vec![PHONE.into()],
            debug: false,
            data_dir: data.into(),
            config_dir: data.into(),
        },
    )
}

#[tokio::test]
async fn home_http_child() {
    let Some(data) = std::env::var_os("STUDIO_HOME_TEST_CHILD") else {
        return;
    };
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    println!("HOME_HTTP_READY {addr}");
    axum::serve(listener, router(state(Path::new(&data), addr)))
        .await
        .unwrap();
}

struct Server {
    child: Child,
    addr: SocketAddr,
}
impl Server {
    async fn start(data: &Path) -> Self {
        let mut child = Process::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "server::home_tests::home_http_child",
                "--nocapture",
            ])
            .env("STUDIO_HOME_TEST_CHILD", data)
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        let addr = guard("Home bridge child binds its listener", async {
            loop {
                let line = lines
                    .next_line()
                    .await
                    .unwrap()
                    .expect("child announces listener");
                if let Some((_, addr)) = line.split_once("HOME_HTTP_READY ") {
                    break addr.parse().unwrap();
                }
            }
        })
        .await;
        Self { child, addr }
    }

    async fn stop(mut self) {
        self.child.kill().await.unwrap();
    }
}

async fn http(
    addr: SocketAddr,
    method: reqwest::Method,
    path: impl AsRef<str>,
    host: &str,
    cookie: Option<&str>,
    body: Value,
) -> reqwest::Response {
    let request = reqwest::Client::builder()
        .no_proxy()
        .build()
        .unwrap()
        .request(method, format!("http://{addr}{}", path.as_ref()))
        .header(header::HOST, host)
        .header(header::ORIGIN, format!("https://{host}"));
    let request = match cookie {
        Some(cookie) => request.header(header::COOKIE, cookie),
        None => request,
    };
    guard(
        path.as_ref(),
        request
            .header(header::CONTENT_TYPE, "application/json")
            .body(body.to_string())
            .send(),
    )
    .await
    .unwrap()
}

fn cookie(reply: &reqwest::Response) -> String {
    reply.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_owned()
}

async fn login(addr: SocketAddr) -> String {
    let reply = http(
        addr,
        reqwest::Method::POST,
        "/auth",
        &addr.to_string(),
        None,
        json!({"token":TOKEN}),
    )
    .await;
    assert_eq!(reply.status(), StatusCode::NO_CONTENT);
    cookie(&reply)
}

async fn result(response: reqwest::Response) -> (StatusCode, Value) {
    let status = response.status();
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let bytes = guard("Home HTTP response", response.bytes()).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

/// The Home choice as asked by a page admitted to `data`.
fn selection(data: &Path) -> String {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("directory", &data.display().to_string())
        .finish();
    format!("/home-selection?{query}")
}

fn keep(slug: &str, revision: &str, source: &str) -> Value {
    json!({"kind":"keep", "revision":revision,
        "record":{"version":1,"slug":slug,"digest":crate::studio_files::revision(source.as_bytes()),"source":source}})
}

#[tokio::test]
async fn home_http_cross_process_compare_and_swap_and_paired_phone() {
    let root = Temp::new();
    let a = Server::start(&root.0).await;
    let b = Server::start(&root.0).await;
    let a_cookie = login(a.addr).await;
    let a_host = a.addr.to_string();
    let b_cookie = login(b.addr).await;
    let b_host = b.addr.to_string();
    let post_a = |body| {
        http(
            a.addr,
            reqwest::Method::POST,
            selection(&root.0),
            &a_host,
            Some(&a_cookie),
            body,
        )
    };
    let post_b = |body| {
        http(
            b.addr,
            reqwest::Method::POST,
            selection(&root.0),
            &b_host,
            Some(&b_cookie),
            body,
        )
    };
    let (one, two) = tokio::join!(
        post_a(keep("a", "standard", SOURCE)),
        post_b(keep("b", "standard", SOURCE))
    );
    let (one_status, one) = result(one).await;
    let (two_status, two) = result(two).await;
    assert_ne!(one_status == StatusCode::OK, two_status == StatusCode::OK);
    let (winner, loser) = if one_status == StatusCode::OK {
        (one, two)
    } else {
        (two, one)
    };
    assert!(matches!(loser["reason"].as_str(), Some("busy" | "stale")));
    assert_eq!(winner["record"]["source"], SOURCE);
    let stale = result(post_b(json!({"kind":"reset", "revision":"standard"})).await).await;
    assert_eq!(
        stale,
        (
            StatusCode::CONFLICT,
            json!({"kind":"refused","reason":"stale","current":winner})
        )
    );

    let pair = http(
        b.addr,
        reqwest::Method::POST,
        "/pairing",
        &b_host,
        Some(&b_cookie),
        json!({"host":PHONE}),
    )
    .await;
    assert_eq!(pair.status(), StatusCode::OK);
    let pair: Value = serde_json::from_slice(&pair.bytes().await.unwrap()).unwrap();
    let code = pair["url"]
        .as_str()
        .unwrap()
        .split_once("#pair=")
        .unwrap()
        .1;
    let phone = http(
        b.addr,
        reqwest::Method::POST,
        "/pairing/exchange",
        PHONE,
        None,
        json!({"code":code}),
    )
    .await;
    assert_eq!(phone.status(), StatusCode::NO_CONTENT);
    let phone_cookie = cookie(&phone);
    let revision = winner["revision"].as_str().unwrap();
    let mut scheduled = keep("phone", revision, &SOURCE.replace("usage", "schedule"));
    scheduled["record"]["schedule_thread_id"] = json!("fixture-thread");
    let phone = http(
        b.addr,
        reqwest::Method::POST,
        selection(&root.0),
        PHONE,
        Some(&phone_cookie),
        scheduled,
    )
    .await;
    let (status, current) = result(phone).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(current["record"]["slug"], "phone");
    let desktop = http(
        a.addr,
        reqwest::Method::GET,
        selection(&root.0),
        &a_host,
        Some(&a_cookie),
        Value::Null,
    )
    .await;
    assert_eq!(result(desktop).await, (StatusCode::OK, current.clone()));
    let mut unavailable = keep(
        "stale-phone",
        revision,
        &SOURCE.replace("usage", "schedule"),
    );
    unavailable["record"]["schedule_thread_id"] = json!("missing-thread");
    assert_eq!(
        result(post_a(unavailable.clone()).await).await,
        (
            StatusCode::CONFLICT,
            json!({"kind":"refused","reason":"stale","current":current})
        )
    );
    unavailable["revision"] = current["revision"].clone();
    assert_eq!(
        result(post_a(unavailable).await).await,
        (
            StatusCode::SERVICE_UNAVAILABLE,
            json!({"kind":"refused","reason":"unavailable"})
        )
    );
    a.stop().await;
    b.stop().await;
}

async fn local_request(
    app: Router,
    method: axum::http::Method,
    path: impl AsRef<str>,
    origin: &str,
    body: Value,
) -> (StatusCode, Value) {
    let reply = app
        .oneshot(
            Request::builder()
                .method(method)
                .uri(path.as_ref())
                .header(header::HOST, "127.0.0.1:8751")
                .header(header::ORIGIN, origin)
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = reply.status();
    let bytes = axum::body::to_bytes(reply.into_body(), 32 * 1024)
        .await
        .unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

fn local(root: &Temp, team: bool) -> Router {
    local_with(OwnerFixture, root, team)
}

fn local_with<O: Owner>(owner: O, root: &Temp, team: bool) -> Router {
    bridge_router(local_state(owner, root), team)
}

fn local_state<O: Owner>(owner: O, root: &Temp) -> AppState<O> {
    Shared::new(
        Arc::new(owner),
        Hub::new(),
        Auth::disabled(),
        ServerConfig {
            listen: "127.0.0.1:8751".parse().unwrap(),
            extra_hosts: Vec::new(),
            debug: false,
            data_dir: root.0.clone(),
            config_dir: root.0.clone(),
        },
    )
}

#[tokio::test]
async fn home_http_broken_reset_and_server_refusals() {
    use axum::http::Method;
    let root = Temp::new();
    let file = root.0.join("studio/home.json");
    let app = local(&root, false);
    let local = |method, body| {
        local_request(
            app.clone(),
            method,
            selection(&root.0),
            "http://127.0.0.1:8751",
            body,
        )
    };
    let original = b"broken JSON\n";
    fs::write(&file, original).unwrap();
    let (status, broken) = local(Method::GET, Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(broken["kind"], "broken");
    let reset = json!({"kind":"reset", "revision":broken["revision"]});
    fs::write(&file, b"changed broken JSON\n").unwrap();
    let (status, changed) = local(Method::GET, Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(changed["kind"], "broken");
    assert_ne!(changed["revision"], broken["revision"]);
    assert_eq!(
        local(Method::POST, reset.clone()).await,
        (
            StatusCode::CONFLICT,
            json!({"kind":"refused","reason":"stale","current":changed})
        )
    );
    assert_eq!(
        local(
            Method::POST,
            json!({"kind":"reset", "revision":changed["revision"]})
        )
        .await,
        (
            StatusCode::OK,
            json!({"kind":"standard","revision":"standard"})
        )
    );
    assert!(!file.exists());
    let mut record = keep("old", "standard", &SOURCE.replace("usage", "schedule"))["record"].take();
    record["schedule_thread_id"] = json!("");
    fs::write(&file, record.to_string()).unwrap();
    let (_, no_thread) = local(Method::GET, Value::Null).await;
    assert_eq!(no_thread["kind"], "broken");
    let recover = json!({"kind":"reset", "revision":no_thread["revision"]});
    assert_eq!(local(Method::POST, recover).await.0, StatusCode::OK);
    assert!(!file.exists());
    fs::write(&file, original).unwrap();
    let too_new = local(
        Method::POST,
        keep("kept", broken["revision"].as_str().unwrap(), SOURCE),
    )
    .await;
    assert_eq!(too_new.0, StatusCode::OK);
    assert_eq!(local(Method::POST, reset).await.0, StatusCode::CONFLICT);
    fs::write(
        &file,
        vec![b'x'; crate::home_contract::MAX_SELECTION_BYTES + 1],
    )
    .unwrap();
    assert_eq!(
        local(Method::GET, Value::Null).await.1,
        json!({"kind":"broken","revision":"unreadable"})
    );
    let reset = json!({"kind":"reset", "revision":"unreadable"});
    assert_eq!(
        local(Method::POST, reset.clone()).await.1,
        json!({"kind":"standard","revision":"standard"})
    );
    assert!(!file.exists());
    fs::create_dir(&file).unwrap();
    assert_eq!(
        local(Method::POST, reset.clone()).await.0,
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert!(file.is_dir());
    fs::remove_dir(&file).unwrap();
    #[cfg(unix)]
    {
        let target = root.0.join("target.json");
        fs::write(&target, b"not a selection").unwrap();
        std::os::unix::fs::symlink(&target, &file).unwrap();
        assert_eq!(local(Method::POST, reset).await.0, StatusCode::OK);
        assert!(fs::symlink_metadata(&file).is_err());
        assert_eq!(fs::read(target).unwrap(), b"not a selection");
    }
    let blocked = keep("blocked", "standard", SOURCE);
    assert_eq!(
        local_request(
            app,
            Method::POST,
            selection(&root.0),
            "null",
            blocked.clone()
        )
        .await
        .0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        local_request(
            self::local(&root, true),
            Method::POST,
            selection(&root.0),
            "http://127.0.0.1:8751",
            blocked
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert!(!file.exists());
}

struct UnaskedOwner;
impl Owner for UnaskedOwner {
    async fn call(
        &self,
        command: Command,
        _: Option<String>,
        _: Option<Origin>,
    ) -> Result<OwnerReply<Value>, ApiError> {
        panic!("another directory's request reached the Core: {command:?}")
    }
}

#[tokio::test]
async fn home_http_refuses_another_directory_before_core_or_file_work() {
    use axum::http::Method;
    let (first, root) = (Temp::new(), Temp::new());
    let studio = root.0.join("studio");
    fs::remove_dir(&studio).unwrap();
    let ask = |method, path: String, body| {
        let app = local_with(UnaskedOwner, &root, false);
        async move { local_request(app, method, path, "http://127.0.0.1:8751", body).await }
    };
    let mut scheduled = keep("first", "standard", &SOURCE.replace("usage", "schedule"));
    scheduled["record"]["schedule_thread_id"] = json!("fixture-thread");
    let reset = json!({"kind":"reset", "revision":"standard"});
    let other = (
        StatusCode::CONFLICT,
        json!({"kind":"refused","reason":"other_directory"}),
    );
    for path in [selection(&first.0), "/home-selection".into()] {
        assert_eq!(ask(Method::GET, path.clone(), Value::Null).await, other);
        assert_eq!(
            ask(Method::POST, path.clone(), scheduled.clone()).await,
            other
        );
        assert_eq!(ask(Method::POST, path, reset.clone()).await, other);
    }
    assert!(!studio.exists());
    // A saturated bridge still names the directory first, at once.
    let state = local_state(UnaskedOwner, &root);
    let _held = state
        .global
        .clone()
        .try_acquire_many_owned(state.global.available_permits() as u32)
        .unwrap();
    let (_, answer) = local_request(
        bridge_router(state, false),
        Method::GET,
        selection(&first.0),
        "http://127.0.0.1:8751",
        Value::Null,
    )
    .await;
    assert_eq!(answer, json!({"kind":"refused","reason":"other_directory"}));
}

/// Layout and Home files are loads a page makes by itself: with every shared permit taken they wait
/// for one, and answer once it is free (Studio issue 728).
#[tokio::test]
async fn studio_files_a_page_loads_wait_for_a_permit() {
    use futures_util::{FutureExt, future::join_all};
    let root = Temp::new();
    for (dir, name, body) in [
        ("layouts", "ten.json", "{}"),
        ("homes", "today.json", SOURCE),
    ] {
        fs::create_dir(root.0.join("studio").join(dir)).unwrap();
        fs::write(root.0.join("studio").join(dir).join(name), body).unwrap();
    }
    let state = local_state(OwnerFixture, &root);
    let held = state
        .global
        .clone()
        .try_acquire_many_owned(state.global.available_permits() as u32)
        .unwrap();
    let app = bridge_router(state, false);
    let urls = [
        "/layout-files".to_owned(),
        "/layout-files/ten".to_owned(),
        "/home-files/today".to_owned(),
        selection(&root.0),
    ];
    let mut loads: Vec<_> = urls
        .iter()
        .map(|url| {
            Box::pin(
                app.clone().oneshot(
                    Request::get(url)
                        .header(header::HOST, "127.0.0.1:8751")
                        .body(Body::empty())
                        .unwrap(),
                ),
            )
        })
        .collect();
    for (load, url) in loads.iter_mut().zip(&urls) {
        assert!(
            load.as_mut().now_or_never().is_none(),
            "{url} must wait, not answer"
        );
    }
    drop(held);
    for (response, url) in join_all(loads).await.into_iter().zip(&urls) {
        assert_eq!(response.unwrap().status(), StatusCode::OK, "{url}");
    }
}

#[cfg(unix)]
#[tokio::test]
async fn home_http_failure_before_rename_leaves_the_old_choice() {
    use axum::http::Method;
    use std::os::unix::fs::PermissionsExt;
    let root = Temp::new();
    let studio = root.0.join("studio");
    let app = local(&root, false);
    let request = |method, body| {
        local_request(
            app.clone(),
            method,
            selection(&root.0),
            "http://127.0.0.1:8751",
            body,
        )
    };
    let (status, saved) = request(Method::POST, keep("first", "standard", SOURCE)).await;
    assert_eq!(status, StatusCode::OK);
    let writable = fs::metadata(&studio).unwrap().permissions();
    fs::set_permissions(&studio, fs::Permissions::from_mode(0o500)).unwrap();
    let (failed, reason) = request(
        Method::POST,
        keep("second", saved["revision"].as_str().unwrap(), SOURCE),
    )
    .await;
    fs::set_permissions(&studio, writable).unwrap();
    assert_eq!(
        (failed, reason),
        (
            StatusCode::SERVICE_UNAVAILABLE,
            json!({"kind":"refused","reason":"unavailable"})
        )
    );
    assert_eq!(
        request(Method::GET, Value::Null).await,
        (StatusCode::OK, saved)
    );
}

#[tokio::test]
async fn home_http_proposal_is_an_exact_bounded_regular_file() {
    let root = Temp::new();
    let homes = root.0.join("studio/homes");
    fs::create_dir(&homes).unwrap();
    fs::write(homes.join("today.json"), SOURCE).unwrap();
    fs::write(
        homes.join("large.json"),
        vec![b' '; crate::home_contract::MAX_PROFILE_BYTES + 1],
    )
    .unwrap();
    fs::create_dir(homes.join("folder.json")).unwrap();
    let app = local(&root, false);
    let read = |path: &str| {
        app.clone().oneshot(
            Request::get(path)
                .header(header::HOST, "127.0.0.1:8751")
                .body(Body::empty())
                .unwrap(),
        )
    };
    let success = read("/home-files/today").await.unwrap();
    assert_eq!(success.status(), StatusCode::OK);
    assert_eq!(
        success.headers()[header::ETAG],
        format!("\"{}\"", crate::studio_files::revision(SOURCE.as_bytes()))
    );
    assert_eq!(success.headers()[header::CACHE_CONTROL], "no-store");
    assert_eq!(
        axum::body::to_bytes(success.into_body(), crate::home_contract::MAX_PROFILE_BYTES)
            .await
            .unwrap(),
        SOURCE
    );
    for (path, expected) in [
        ("Bad", StatusCode::BAD_REQUEST),
        ("missing", StatusCode::NOT_FOUND),
        ("large", StatusCode::PAYLOAD_TOO_LARGE),
        ("folder", StatusCode::UNPROCESSABLE_ENTITY),
    ] {
        assert_eq!(
            read(&format!("/home-files/{path}")).await.unwrap().status(),
            expected
        );
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink("today.json", homes.join("alias.json")).unwrap();
        assert_eq!(
            read("/home-files/alias").await.unwrap().status(),
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
}

#[tokio::test]
async fn keys_http_round_trip_preserves_snapshot_and_broken_reason() {
    use axum::http::Method;
    let root = Temp::new();
    let studio = root.0.join("studio");
    fs::create_dir(studio.join("keys")).unwrap();
    let proposal = studio.join("keys/work.json");
    fs::write(&proposal, r#"{"version":1.0,"bindings":[{"command":"view.apps","scope":"everywhere","keys":["a"]}],"without":[]}"#).unwrap();
    let home = studio.join("home.json");
    fs::write(&home, b"unchanged Home").unwrap();
    let app = local(&root, false);
    let response = app
        .clone()
        .oneshot(
            Request::get("/keys-files/work")
                .header(header::HOST, "127.0.0.1:8751")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let digest = response.headers()[header::ETAG]
        .to_str()
        .unwrap()
        .trim_matches('"')
        .to_owned();
    let source = String::from_utf8(
        axum::body::to_bytes(response.into_body(), 4096)
            .await
            .unwrap()
            .to_vec(),
    )
    .unwrap();
    let path = selection(&root.0).replacen("/home-selection", "/keys-selection", 1);
    let request =
        |method, body| local_request(app.clone(), method, &path, "http://127.0.0.1:8751", body);
    let (status, initial) = request(Method::GET, Value::Null).await;
    assert_eq!(status, StatusCode::OK);
    let keep = json!({"kind":"keep","revision":initial["revision"],"record":{"version":1,"slug":"work","digest":digest,"source":source}});
    let (status, saved) = request(Method::POST, keep.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["record"]["source"], source);
    assert!(saved["record"].get("label").is_none());
    assert!(saved["record"].get("thread_id").is_none());
    let mut labeled = keep.clone();
    labeled["revision"] = saved["revision"].clone();
    labeled["record"]["label"] = json!("Work keys");
    labeled["record"]["thread_id"] = json!("original-thread");
    let (status, saved) = request(Method::POST, labeled).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["record"]["label"], "Work keys");
    assert_eq!(saved["record"]["thread_id"], "original-thread");
    fs::write(&proposal, b"changed proposal").unwrap();
    assert_eq!(
        request(Method::POST, keep).await,
        (
            StatusCode::CONFLICT,
            json!({"kind":"refused","reason":"stale","current":saved})
        )
    );
    assert_eq!(
        request(Method::GET, Value::Null).await,
        (StatusCode::OK, saved.clone())
    );
    let (status, standard) = request(
        Method::POST,
        json!({"kind":"reset","revision":saved["revision"]}),
    )
    .await;
    assert_eq!(
        (status, standard["kind"].as_str()),
        (StatusCode::OK, Some("standard"))
    );

    let file = studio.join("keys.json");
    for (bytes, reason) in [
        (b"broken JSON".to_vec(), "malformed"),
        (vec![b' '; 32769], "too_large"),
        (br#"{"version":2,"future":true}"#.to_vec(), "version"),
    ] {
        fs::write(&file, &bytes).unwrap();
        let (status, broken) = request(Method::GET, Value::Null).await;
        assert_eq!(
            (status, broken["reason"].as_str()),
            (StatusCode::OK, Some(reason))
        );
        assert_eq!(
            request(Method::POST, json!({"kind":"reset","revision":"standard"})).await,
            (
                StatusCode::CONFLICT,
                json!({"kind":"refused","reason":"stale","current":broken})
            )
        );
        assert_eq!(fs::read(&file).unwrap(), bytes);
        let (status, reset) = request(
            Method::POST,
            json!({"kind":"reset","revision":broken["revision"]}),
        )
        .await;
        assert_eq!(
            (status, reset["kind"].as_str()),
            (StatusCode::OK, Some("standard"))
        );
        assert!(!file.exists());
    }
    assert_eq!(fs::read(proposal).unwrap(), b"changed proposal");
    assert_eq!(fs::read(home).unwrap(), b"unchanged Home");
}

#[tokio::test]
async fn shortcuts_guide_example_is_found_at_the_documented_owner_path() {
    let root = Temp::new();
    let guide = include_str!("../../docs/guides/agent-guide.md");
    let (_, section) = guide.split_once("## Propose keyboard shortcuts").unwrap();
    let path = section
        .split('`')
        .find_map(|word| word.strip_prefix("$SHELLBOY_DATA_DIR/"))
        .unwrap()
        .replace("<slug>", "guide-example");
    let (_, example) = section.split_once("```json\n").unwrap();
    let (source, _) = example.split_once("\n```").unwrap();
    let path = root.0.join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, source).unwrap();
    let proposal = local(&root, false)
        .oneshot(
            Request::get("/keys-files/guide-example")
                .header(header::HOST, "127.0.0.1:8751")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(proposal.status(), StatusCode::OK);
    assert_eq!(
        axum::body::to_bytes(proposal.into_body(), 4096)
            .await
            .unwrap(),
        source
    );
}
