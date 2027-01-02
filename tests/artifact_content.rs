mod common;

use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use serde_json::{Value, json};
use shellboy::protocol::{ApiError, Command, ErrorCode, Response};
use shellboy_protocol::wire_defaults::MAX_FRAME_BYTES;
use shellboy_studio::server::router;
use tower::ServiceExt;

struct FixtureDir(std::path::PathBuf);

impl Drop for FixtureDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[tokio::test]
async fn preview_requires_cookie_and_exact_owner_version_within_frame_limit() {
    let dir = std::env::temp_dir().join(format!("studio-artifact-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    let dir = FixtureDir(dir);
    let report = dir.0.join("report.md");
    std::fs::write(&report, b"# fixture").unwrap();
    let oversized = dir.0.join("oversized.md");
    std::fs::File::create(&oversized)
        .unwrap()
        .set_len(MAX_FRAME_BYTES as u64 + 1)
        .unwrap();
    let report = url::Url::from_file_path(report).unwrap().to_string();
    let handler = move |cmd: &Command| match cmd {
        Command::ArtifactGet(args) => {
            let uri = match args.version {
                Some(4) => oversized.to_str().unwrap(),
                Some(5) => "https://example.invalid/file.txt",
                _ => &report,
            };
            common::ok_reply(json!({
                "thread_id":"thread", "artifact_id":"artifact", "created_at":"now", "updated_at":"now",
                "version":{"version":args.version, "uri":uri, "title":"Report", "mime":if args.version == Some(3) { "text/html" } else { "text/markdown" }, "created_at":"now"}
            }))
        }
        _ => panic!("unexpected owner call: {cmd:?}"),
    };
    let (owner, _unused) = common::mock_transport(true, handler.clone());
    let app = router(common::app_state(
        owner.clone(),
        false,
        "127.0.0.1:8751".parse().unwrap(),
    ));
    let post = |route: &str, origin: &str, body: Value, cookie: Option<&str>| {
        let mut req = Request::post(route)
            .header(header::HOST, "127.0.0.1:8751")
            .header(header::ORIGIN, origin)
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(cookie) = cookie {
            req = req.header(header::COOKIE, cookie);
        }
        req.body(Body::from(body.to_string())).unwrap()
    };
    let origin = "http://127.0.0.1:8751";
    let target =
        json!({"artifact_id":"artifact","thread_id":"thread","version":2,"action":"preview"});
    let response = app
        .clone()
        .oneshot(post("/artifact-content", origin, target.clone(), None))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    assert!(owner.other_calls.lock().unwrap().is_empty());
    let response = app
        .clone()
        .oneshot(post(
            "/auth",
            origin,
            json!({"token":"ab".repeat(32)}),
            None,
        ))
        .await
        .unwrap();
    let cookie = response.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_owned();
    for (body, source, status) in [
        (
            target.clone(),
            "https://other.invalid",
            StatusCode::UNAUTHORIZED,
        ),
        (
            json!({"artifact_id":"artifact","thread_id":"other","version":2,"action":"preview"}),
            origin,
            StatusCode::NOT_FOUND,
        ),
        (
            json!({"artifact_id":"artifact","thread_id":"thread","version":3,"action":"preview"}),
            origin,
            StatusCode::NO_CONTENT,
        ),
        (
            json!({"artifact_id":"artifact","thread_id":"thread","version":2,"action":"open"}),
            origin,
            StatusCode::NOT_FOUND,
        ),
        (
            json!({"artifact_id":"artifact","thread_id":"thread","version":2,"action":"preview","uri":"ignored"}),
            origin,
            StatusCode::UNPROCESSABLE_ENTITY,
        ),
    ] {
        assert_eq!(
            app.clone()
                .oneshot(post("/artifact-content", source, body, Some(&cookie)))
                .await
                .unwrap()
                .status(),
            status
        );
    }
    for (version, reason) in [(4, "over the frame limit"), (5, "refused URI")] {
        let mut body = target.clone();
        body["version"] = json!(version);
        let response = app
            .clone()
            .oneshot(post("/artifact-content", origin, body, Some(&cookie)))
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::NO_CONTENT, "{reason}");
    }
    let response = app
        .oneshot(post(
            "/artifact-content",
            origin,
            target.clone(),
            Some(&cookie),
        ))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    assert_eq!(
        response.headers()[header::CONTENT_TYPE],
        "application/octet-stream"
    );
    assert_eq!(
        to_bytes(response.into_body(), 9).await.unwrap(),
        "# fixture"
    );
    let (remote, _unused) = common::mock_transport(false, handler);
    let remote_app = router(common::app_state(
        remote.clone(),
        false,
        "127.0.0.1:8751".parse().unwrap(),
    ));
    let response = remote_app
        .clone()
        .oneshot(post(
            "/auth",
            origin,
            json!({"token":"ab".repeat(32)}),
            None,
        ))
        .await
        .unwrap();
    let cookie = response.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap();
    let response = remote_app
        .oneshot(post("/artifact-content", origin, target, Some(cookie)))
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    assert!(matches!(
        remote.other_calls.lock().unwrap().as_slice(),
        [Command::ArtifactGet(_)]
    ));
}

/// The page names only the version: path, name and image type are the ones in Core's row (#769).
#[tokio::test]
async fn an_artifact_version_is_drawn_when_it_is_an_image_and_saved_whatever_it_is() {
    use shellboy_studio::{
        envelope::{OwnerEvent, OwnerState},
        hub::{EventUpdate, connected},
    };
    let dir = std::env::temp_dir().join(format!("studio-artifact-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    let dir = FixtureDir(dir);
    let (plan, chart) = (dir.0.join("計画.pdf"), dir.0.join("chart"));
    let drawing = dir.0.join("drawing.svg");
    std::fs::write(&plan, b"%PDF").unwrap();
    std::fs::write(&chart, b"GIF89a").unwrap();
    std::fs::write(&drawing, b"<svg/>").unwrap();
    let refused = |code| {
        let error = ApiError::new(code, "fixture");
        Some(Ok(Response::failure("fixture", error)))
    };
    let (owner, _unused) = common::mock_transport(true, move |cmd: &Command| match cmd {
        Command::ArtifactGet(args) if matches!(args.version, Some(6..=8)) => match args.version {
            Some(6) => refused(ErrorCode::TargetUnavailable),
            Some(7) => refused(ErrorCode::InvalidState),
            _ => common::ok_reply(json!({"artifact_id":"artifact"})),
        },
        Command::ArtifactGet(args) => {
            let (uri, mime) = match args.version {
                Some(1) => (chart.to_str().unwrap(), "Image/GIF; x=1"),
                Some(2) => (plan.to_str().unwrap(), "application/pdf"),
                Some(3) => (drawing.to_str().unwrap(), "image/svg+xml"),
                // The row may claim an image; the bytes decide.
                Some(4) => (drawing.to_str().unwrap(), "image/png"),
                _ => ("https://example.invalid/film.mp4", "video/mp4"),
            };
            common::ok_reply(json!({
                "thread_id":"thread", "artifact_id":"artifact", "created_at":"now", "updated_at":"now",
                "version":{"version":args.version, "uri":uri, "title":"File", "mime":mime, "created_at":"now"}
            }))
        }
        _ => panic!("unexpected owner call: {cmd:?}"),
    });
    let state = common::app_state(owner, false, "127.0.0.1:8751".parse().unwrap());
    let mut selected = connected(
        Some("inst1".into()),
        shellboy::protocol::PROTOCOL_VERSION,
        None,
    );
    let OwnerState::Connected { info } = &mut selected else {
        unreachable!()
    };
    info.operation_epoch = Some("1".into());
    state.hub.apply_events(
        Some((selected, OwnerEvent::Connected)),
        std::iter::empty::<&str>(),
        None,
        vec![],
        EventUpdate::default(),
    );
    let cookie = format!(
        "{}={}",
        shellboy_studio::auth::cookie_name(8751),
        state.auth.issue_session().unwrap()
    );
    let app = router(state);
    let get = |target: &str| {
        app.clone().oneshot(
            Request::get(format!("/artifact-file/inst1/1/{target}"))
                .header(header::HOST, "127.0.0.1:8751")
                .header(header::COOKIE, &cookie)
                .header("sec-fetch-site", "same-origin")
                .header("sec-fetch-mode", "navigate")
                .body(Body::empty())
                .unwrap(),
        )
    };
    let image = get("thread/artifact/1").await.unwrap();
    assert_eq!(image.status(), StatusCode::OK);
    assert_eq!(image.headers()[header::CONTENT_TYPE], "image/gif");
    let saved = get("thread/artifact/2?save").await.unwrap();
    assert_eq!(saved.status(), StatusCode::OK);
    let name = saved.headers()[header::CONTENT_DISPOSITION].to_str();
    assert!(name.unwrap().ends_with("%E8%A8%88%E7%94%BB.pdf"));
    assert_eq!(
        saved.headers()[header::CONTENT_TYPE],
        "application/octet-stream"
    );
    assert_eq!(saved.headers()[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(to_bytes(saved.into_body(), 8).await.unwrap(), "%PDF");
    for (target, status) in [
        ("thread/artifact/2", StatusCode::UNSUPPORTED_MEDIA_TYPE),
        ("thread/artifact/3", StatusCode::UNSUPPORTED_MEDIA_TYPE),
        ("thread/artifact/4", StatusCode::UNSUPPORTED_MEDIA_TYPE),
        ("thread/artifact/3?save", StatusCode::OK),
        ("thread/artifact/5?save", StatusCode::UNPROCESSABLE_ENTITY),
        ("other/artifact/2?save", StatusCode::NOT_FOUND),
        ("thread/artifact/0?save", StatusCode::BAD_REQUEST),
        // Only Core's own answer says that there is none.
        ("thread/artifact/6?save", StatusCode::NOT_FOUND),
        ("thread/artifact/7?save", StatusCode::BAD_GATEWAY),
        ("thread/artifact/8?save", StatusCode::BAD_GATEWAY),
    ] {
        assert_eq!(get(target).await.unwrap().status(), status, "{target}");
    }
}

#[tokio::test]
async fn with_every_permit_taken_a_preview_waits_and_a_press_is_refused_at_once() {
    use futures_util::FutureExt;
    use shellboy_studio::launcher::{Control, State};
    use tokio::sync::{mpsc, watch};
    let dir = std::env::temp_dir().join(format!("studio-artifact-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    let dir = FixtureDir(dir);
    let report = dir.0.join("report.md");
    std::fs::write(&report, b"# fixture").unwrap();
    let uri = report.to_str().unwrap().to_owned();
    let (owner, _unused) = common::mock_transport(true, move |cmd: &Command| match cmd {
        Command::ArtifactGet(args) => common::ok_reply(json!({
            "thread_id":"thread", "artifact_id":"artifact", "created_at":"now", "updated_at":"now",
            "version":{"version":args.version, "uri":uri, "title":"Report", "mime":"text/markdown", "created_at":"now"}
        })),
        _ => panic!("unexpected owner call: {cmd:?}"),
    });
    let addr = "127.0.0.1:8751".parse().unwrap();
    let mut state = common::app_state(owner.clone(), false, addr);
    std::sync::Arc::get_mut(&mut state).unwrap().launcher = Some(Control {
        rescue: None,
        exit_requested: Default::default(),
        setup_warning: watch::channel(None).1,
        studio_log: None,
        core_log: None,
        diagnostic: watch::channel(None).1,
        requests: mpsc::channel(1).0,
        state: watch::channel(State::starting()).1,
        marker: "test-marker".into(),
        startup_attempt: None,
    });
    let app = router(state.clone());
    let post = |route: &str, body: Value, cookie: &str| {
        Request::post(route)
            .header(header::HOST, "127.0.0.1:8751")
            .header(header::ORIGIN, "http://127.0.0.1:8751")
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::COOKIE, cookie)
            .body(Body::from(body.to_string()))
            .unwrap()
    };
    let login = post("/auth", json!({"token":"ab".repeat(32)}), "");
    let response = app.clone().oneshot(login).await.unwrap();
    let cookie = response.headers()[header::SET_COOKIE].to_str().unwrap();
    let cookie = cookie.split(';').next().unwrap().to_owned();
    let read = |action: &str| {
        let body =
            json!({"artifact_id":"artifact","thread_id":"thread","version":1,"action":action});
        Box::pin(
            app.clone()
                .oneshot(post("/artifact-content", body, &cookie)),
        )
    };
    let permits = shellboy_studio::server::GLOBAL_CALLS as u32;
    let taken = state.global.acquire_many(permits).await.unwrap();
    let mut preview = read("preview");
    assert!(preview.as_mut().now_or_never().is_none());
    let refused = read("open").now_or_never().expect("a press is not kept");
    assert_eq!(refused.unwrap().status(), StatusCode::SERVICE_UNAVAILABLE);
    drop(taken);
    let response = preview.await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = to_bytes(response.into_body(), MAX_FRAME_BYTES)
        .await
        .unwrap();
    assert_eq!(body.as_ref(), b"# fixture");
}
