mod common;

use axum::{
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use serde_json::{Value, json};
use shellboy::protocol::Command;
use shellboy_studio::server::router;
use tower::ServiceExt;

struct FixtureDir(std::path::PathBuf);

impl Drop for FixtureDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[tokio::test]
async fn preview_requires_cookie_and_exact_owner_version_within_loaded_limit() {
    let dir = std::env::temp_dir().join(format!("studio-artifact-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    let dir = FixtureDir(dir);
    let report = dir.0.join("report.md");
    std::fs::write(&report, b"# fixture").unwrap();
    let oversized = dir.0.join("oversized.md");
    std::fs::write(&oversized, b"# too large").unwrap();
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
        Command::ConfigGet(_) => common::ok_reply(json!({
            "loaded":{"values":{"limits":{"attachment_file_bytes":9}}},
            "file":{"values":{"limits":{"attachment_file_bytes":100}}}
        })),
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
    for (version, reason) in [(4, "over the loaded limit"), (5, "refused URI")] {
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
