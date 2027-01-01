//! HTTP, auth and WebSocket behaviour against a mock owner.
mod common;
use axum::{
    body::Body,
    http::{Request, StatusCode, header},
};
use common::*;
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::time::Duration;
use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest};
use tower::ServiceExt;

type Ws =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn connect(
    addr: std::net::SocketAddr,
    cookie: Option<&str>,
    origin: Option<&str>,
) -> Result<Ws, tokio_tungstenite::tungstenite::Error> {
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    if let Some(origin) = origin {
        request
            .headers_mut()
            .insert("origin", origin.parse().unwrap());
    }
    if let Some(cookie) = cookie {
        request
            .headers_mut()
            .insert("cookie", cookie.parse().unwrap());
    }
    tokio_tungstenite::connect_async(request)
        .await
        .map(|(ws, _)| ws)
}

async fn next(ws: &mut Ws) -> Value {
    loop {
        let message = crate::common::hang::guard("the next frame", ws.next())
            .await
            .expect("socket open")
            .expect("ws ok");
        if let Message::Text(text) = message {
            return serde_json::from_str(text.as_str()).unwrap();
        }
    }
}

/// Next frame whose `t` matches; other frames are skipped.
async fn next_t(ws: &mut Ws, t: &str) -> Value {
    loop {
        let frame = next(ws).await;
        if frame["t"] == t {
            return frame;
        }
    }
}

async fn put(ws: &mut Ws, value: Value) {
    ws.send(Message::Text(value.to_string().into()))
        .await
        .unwrap();
}

fn status_of(error: tokio_tungstenite::tungstenite::Error) -> u16 {
    match error {
        tokio_tungstenite::tungstenite::Error::Http(response) => response.status().as_u16(),
        other => panic!("expected an HTTP refusal, got {other:?}"),
    }
}

fn list_handler(command: &shellboy::protocol::Command) -> Option<Value> {
    use shellboy::protocol::Command;
    match command {
        // Guide reconciliation precedes Connected; this hint fixture has no guide file.
        #[cfg(feature = "next-shellboy")]
        Command::ConfigGet(_) => Some(json!({})),
        Command::ThreadList(_) => Some(json!({"items": []})),
        Command::ThreadCreate(_) => Some(json!({"thread_id": "t-new"})),
        Command::MessageSend(_) => Some(json!({"accepted": true})),
        _ => None, // hangs: used to hold calls open
    }
}

#[tokio::test]
async fn http_guards_host_origin_token_and_debug_route() {
    let (owner, _tx) = mock(list_handler);
    let get = |app: axum::Router, uri: &str, host: &str| {
        let request = Request::get(uri)
            .header(header::HOST, host)
            .body(Body::empty())
            .unwrap();
        async move { app.oneshot(request).await.unwrap().status() }
    };
    let off = router_only(owner.clone(), false);
    assert_eq!(
        get(off.clone(), "/healthz", "127.0.0.1:8751").await,
        StatusCode::OK
    );
    assert_eq!(
        get(off.clone(), "/healthz", "evil.example").await,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        get(off.clone(), "/debug", "127.0.0.1:8751").await,
        StatusCode::NOT_FOUND,
        "off by default"
    );
    let on = router_only(owner.clone(), true);
    assert_eq!(
        get(on.clone(), "/debug", "localhost:8751").await,
        StatusCode::OK
    );

    let post = |app: axum::Router, token: &str, origin: Option<&str>| {
        let mut request = Request::post("/auth")
            .header(header::HOST, "127.0.0.1:8751")
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(origin) = origin {
            request = request.header(header::ORIGIN, origin);
        }
        let request = request
            .body(Body::from(json!({"token": token}).to_string()))
            .unwrap();
        async move { app.oneshot(request).await.unwrap() }
    };
    assert_eq!(
        post(off.clone(), "wrong", None).await.status(),
        StatusCode::UNAUTHORIZED
    );
    let good = "ab".repeat(32);
    assert_eq!(
        post(off.clone(), &good, Some("http://evil.example"))
            .await
            .status(),
        StatusCode::FORBIDDEN,
        "cross-origin exchange is refused even with the right token"
    );
    let ok = post(off.clone(), &good, Some("http://127.0.0.1:8751")).await;
    assert_eq!(ok.status(), StatusCode::NO_CONTENT);
    let cookie = ok.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .to_owned();
    assert!(
        cookie.contains("HttpOnly") && cookie.contains("SameSite=Strict"),
        "{cookie}"
    );
    assert!(!cookie.split("; ").any(|part| part == "Secure"));
    let https = post(off, &good, Some("https://127.0.0.1:8751")).await;
    assert_eq!(https.status(), StatusCode::NO_CONTENT);
    let cookie = https.headers()[header::SET_COOKIE].to_str().unwrap();
    assert!(cookie.split("; ").any(|part| part == "Secure"));
}

#[tokio::test]
async fn serves_the_frontend_with_a_strict_policy_or_says_how_to_build_it() {
    let (owner, _tx) = mock(list_handler);
    let app = router_only(owner, false);
    let request = |uri: &str| {
        Request::get(uri)
            .header(header::HOST, "127.0.0.1:8751")
            .body(Body::empty())
            .unwrap()
    };
    let index = app.clone().oneshot(request("/")).await.unwrap();
    if shellboy_studio::assets::EMBEDDED.is_empty() {
        assert_eq!(index.status(), StatusCode::SERVICE_UNAVAILABLE);
    } else {
        assert_eq!(index.status(), StatusCode::OK);
        assert_eq!(index.headers()[header::CACHE_CONTROL], "no-cache");
        let policy = index.headers()[header::CONTENT_SECURITY_POLICY]
            .to_str()
            .unwrap();
        assert!(policy.contains("default-src 'none'"));
        let (path, _) = shellboy_studio::assets::EMBEDDED
            .iter()
            .find(|(p, _)| p.starts_with("assets/"))
            .expect("a hashed asset");
        let asset = app
            .clone()
            .oneshot(request(&format!("/{path}")))
            .await
            .unwrap();
        assert_eq!(asset.status(), StatusCode::OK);
        assert!(
            asset.headers()[header::CACHE_CONTROL]
                .to_str()
                .unwrap()
                .contains("immutable")
        );
    }
    let missing = app.oneshot(request("/assets/none.js")).await.unwrap();
    assert_eq!(missing.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn two_bridges_on_one_host_keep_their_own_sessions() {
    let (a_owner, _a) = mock(list_handler);
    let (b_owner, _b) = mock(list_handler);
    let (a, a_state, a_cancel) = start(a_owner, false).await;
    let (b, b_state, b_cancel) = start(b_owner, false).await;
    let a_cookie = login(a, &a_state).await;
    let b_cookie = login(b, &b_state).await;
    assert_ne!(
        a_cookie.split_once('=').unwrap().0,
        b_cookie.split_once('=').unwrap().0
    );
    // A browser holds both, since cookies ignore ports, and sends both to each.
    let both = format!("{a_cookie}; {b_cookie}");
    for addr in [a, b] {
        let origin = format!("http://{addr}");
        assert!(
            connect(addr, Some(&both), Some(&origin)).await.is_ok(),
            "{addr}"
        );
    }
    // Each session belongs to the bridge that issued it, even under the other's name.
    let a_value = a_cookie.split_once('=').unwrap().1;
    let wrong = format!("{}={a_value}", b_cookie.split_once('=').unwrap().0);
    let origin = format!("http://{b}");
    assert_eq!(
        status_of(connect(b, Some(&wrong), Some(&origin)).await.err().unwrap()),
        401
    );
    a_cancel.cancel();
    b_cancel.cancel();
}

#[tokio::test]
async fn websocket_requires_a_session_and_a_matching_origin() {
    let (owner, _tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner, false).await;
    let origin = format!("http://{addr}");
    assert_eq!(
        status_of(connect(addr, None, Some(&origin)).await.err().unwrap()),
        401
    );
    assert_eq!(
        status_of(
            connect(addr, Some("sbw_session=nope"), Some(&origin))
                .await
                .err()
                .unwrap()
        ),
        401
    );
    let cookie = login(addr, &state).await;
    assert_eq!(
        status_of(
            connect(addr, Some(&cookie), Some("http://evil.example"))
                .await
                .err()
                .unwrap()
        ),
        403,
        "cross-site WebSocket hijacking is refused"
    );
    let mut upgrade = format!("ws://{addr}/ws").into_client_request().unwrap();
    upgrade
        .headers_mut()
        .insert("origin", origin.parse().unwrap());
    upgrade
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    upgrade
        .headers_mut()
        .insert("x-studio-team-owner-mark", "a".repeat(64).parse().unwrap());
    let (mut ws, _) = tokio_tungstenite::connect_async(upgrade).await.unwrap();
    let hello = next(&mut ws).await;
    assert!(hello.get("owner_mark").is_none());
    assert_eq!(hello["t"], "hello");
    assert_eq!(
        hello["data_dir"],
        state.config.data_dir.to_string_lossy().as_ref()
    );
    assert_eq!(hello["bridge_version"], env!("CARGO_PKG_VERSION"));
    cancel.cancel();
}

#[tokio::test]
async fn context_commands_are_read_only_and_scoped_to_a_thread() {
    let (owner, _events) = mock(|command| match command {
        shellboy::protocol::Command::ContextList(args) => Some(json!({
            "thread_id": args.thread_id,
            "items": [{"name":"Notes", "command":"echo notes", "timeout_ms":250}],
            "next_cursor": null
        })),
        _ => list_handler(command),
    });
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    next_t(&mut ws, "hello").await;
    put(
        &mut ws,
        json!({"t":"call","id":1,"command":"context.list","args":{"thread_id":"thread-a"}}),
    )
    .await;
    let result = next_t(&mut ws, "result").await;
    assert_eq!(result["response"]["result"]["thread_id"], "thread-a");
    assert_eq!(
        result["response"]["result"]["items"][0]["command"],
        "echo notes"
    );
    for (id, command, args) in [
        (2, "context.list", json!({})),
        (
            3,
            "context.remove",
            json!({"thread_id":"thread-a","name":"Notes"}),
        ),
    ] {
        put(
            &mut ws,
            json!({"t":"call","id":id,"command":command,"args":args}),
        )
        .await;
        assert_eq!(
            next_t(&mut ws, "result").await["error"]["code"],
            "not_allowed"
        );
    }
    cancel.cancel();
}

#[tokio::test]
async fn proxies_calls_enforces_the_allowlist_and_marks_web_sends() {
    let (owner, _tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner.clone(), false).await;
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    next_t(&mut ws, "hello").await;

    put(
        &mut ws,
        json!({"t":"call","id":1,"command":"thread.list","args":{}}),
    )
    .await;
    let result = next_t(&mut ws, "result").await;
    assert_eq!(result["id"], 1);
    assert_eq!(
        result["response"]["ok"], true,
        "owner Response passes through verbatim: {result}"
    );
    assert_eq!(result["response"]["result"], json!({"items": []}));

    put(
        &mut ws,
        json!({"t":"call","id":2,"command":"owner.shutdown","args":{"instance_id":"x"}}),
    )
    .await;
    assert_eq!(
        next_t(&mut ws, "result").await["error"]["code"],
        "not_allowed"
    );
    put(
        &mut ws,
        json!({"t":"call","id":3,"command":"events.wait","args":{}}),
    )
    .await;
    assert_eq!(
        next_t(&mut ws, "result").await["error"]["code"],
        "not_allowed"
    );
    put(
        &mut ws,
        json!({"t":"call","id":4,"command":"thread.list","args":{"bogus":1}}),
    )
    .await;
    assert_eq!(
        next_t(&mut ws, "result").await["error"]["code"],
        "invalid_call"
    );
    put(&mut ws, json!({"t":"nonsense"})).await;
    assert_eq!(
        next_t(&mut ws, "error").await["error"]["code"],
        "invalid_frame"
    );

    put(&mut ws, json!({"t":"call","id":5,"command":"message.send","args":{"thread_id":"t1","text":"hi"},"operation_id":"op-1"})).await;
    next_t(&mut ws, "result").await;
    let calls = owner.other_calls.lock().unwrap().clone();
    let send = calls
        .iter()
        .find_map(|c| match c {
            shellboy::protocol::Command::MessageSend(s) => Some(s.clone()),
            _ => None,
        })
        .expect("message.send reached the owner");
    assert!(send.human);
    assert_eq!(send.sender_label.as_deref(), Some("web"));
    assert!(
        !calls
            .iter()
            .any(|c| matches!(c, shellboy::protocol::Command::OwnerShutdown(_)))
    );
    cancel.cancel();
}

#[cfg(feature = "next-shellboy")]
#[tokio::test]
async fn bridge_forwards_parent_only_change_and_refuses_mixed_title_and_cwd() {
    use shellboy::protocol::Command;
    use std::sync::Mutex;

    let thread = Mutex::new(
        json!({"thread_id":"child","title":"Before","cwd":"/before","parent_thread_id":null}),
    );
    let (owner, _events) = mock(move |command| match command {
        Command::ThreadSet(args) => {
            let mut thread = thread.lock().unwrap();
            assert_eq!(args.thread_id.as_deref(), Some("child"));
            if let Some(parent) = &args.parent_thread_id {
                thread["parent_thread_id"] = json!(parent);
            }
            if let Some(title) = &args.title {
                thread["title"] = json!(title);
            }
            if let Some(cwd) = &args.cwd {
                thread["cwd"] = json!(cwd);
            }
            Some(thread.clone())
        }
        Command::ThreadGet(_) => Some(thread.lock().unwrap().clone()),
        _ => list_handler(command),
    });
    let (addr, state, cancel) = start(owner.clone(), false).await;
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    next_t(&mut ws, "hello").await;

    put(&mut ws, json!({"t":"call","id":1,"command":"thread.set","args":{"thread_id":"child","parent_thread_id":"parent"}})).await;
    let moved = next_t(&mut ws, "result").await;
    assert_eq!(moved["response"]["ok"], true, "{moved}");
    assert_eq!(moved["response"]["result"]["parent_thread_id"], "parent");

    put(&mut ws, json!({"t":"call","id":2,"command":"thread.set","args":{"thread_id":"child","title":"After","cwd":"/after"}})).await;
    let refused = next_t(&mut ws, "result").await;
    assert_eq!(refused["error"]["code"], "not_allowed", "{refused}");

    put(
        &mut ws,
        json!({"t":"call","id":3,"command":"thread.get","args":{"thread_id":"child"}}),
    )
    .await;
    let saved = next_t(&mut ws, "result").await;
    assert_eq!(saved["response"]["ok"], true, "{saved}");
    let thread = &saved["response"]["result"];
    assert_eq!(thread["parent_thread_id"], "parent");
    assert_eq!(thread["title"], "Before");
    assert_eq!(thread["cwd"], "/before");
    cancel.cancel();
}

#[tokio::test]
async fn fresh_writes_follow_the_current_owner_epoch_on_the_same_websocket() {
    use std::sync::atomic::Ordering;
    let (owner, _events) = mock(list_handler);
    let (addr, state, cancel) = start(owner.clone(), false).await;
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    next_t(&mut ws, "hello").await;
    for epoch in [0, 1] {
        owner.operation_epoch.store(epoch, Ordering::SeqCst);
        let id = epoch + 1;
        put(
            &mut ws,
            json!({"t":"call","id":id,"command":"thread.create","args":{}}),
        )
        .await;
        let announcement = next(&mut ws).await;
        assert_eq!(announcement["t"], "operation_id");
        assert_eq!(announcement["id"], id);
        assert!(
            announcement["operation_id"]
                .as_str()
                .unwrap()
                .starts_with(&format!("mock-instance.{epoch}:"))
        );
        assert_eq!(
            next_t(&mut ws, "result").await["response"]["result"]["thread_id"],
            "t-new"
        );
    }
    cancel.cancel();
}

#[tokio::test]
async fn a_lost_websocket_announcement_does_not_undo_or_repeat_the_owner_write() {
    use shellboy::protocol::Command;
    let saved = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let applied = std::sync::Arc::new(tokio::sync::Notify::new());
    let (owner, _events) = mock({
        let saved = saved.clone();
        let applied = applied.clone();
        move |command| match command {
            Command::ThreadCreate(_) => {
                saved
                    .lock()
                    .unwrap()
                    .push(json!({"thread_id":"created-once"}));
                applied.notify_one();
                Some(json!({"thread_id":"created-once"}))
            }
            Command::ThreadList(_) => Some(json!({"items": *saved.lock().unwrap()})),
            _ => None,
        }
    });
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let origin = format!("http://{addr}");
    let mut failed_delivery = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    next_t(&mut failed_delivery, "hello").await;
    put(
        &mut failed_delivery,
        json!({"t":"call","id":1,"command":"thread.create","args":{}}),
    )
    .await;
    // The recipient loses the transport without consuming the queued announcement or result.
    crate::common::hang::guard("the owner to apply thread.create", applied.notified()).await;
    drop(failed_delivery);
    let mut reconnected = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    next_t(&mut reconnected, "hello").await;
    put(
        &mut reconnected,
        json!({"t":"call","id":2,"command":"thread.list","args":{}}),
    )
    .await;
    let listed = next_t(&mut reconnected, "result").await;
    assert_eq!(
        listed["response"]["result"]["items"],
        json!([{"thread_id":"created-once"}])
    );
    cancel.cancel();
}

#[tokio::test]
#[ignore = "requires Node and npm ci in web; runs the production Link and escrow against this gateway"]
async fn lost_gateway_announcement_reaches_client_escrow() {
    use shellboy::protocol::Command;
    let applied = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let (owner, events_tx) = mock({
        let applied = applied.clone();
        move |command| match command {
            Command::ThreadGet(_) => Some(json!({"thread_id":"t","title":"Test Thread","cwd":"/"})),
            Command::MessageSend(args) => {
                applied.lock().unwrap().push(args.text.clone());
                Some(json!({"thread_id":"t","message_id":"written-once","delivery_status":"held"}))
            }
            Command::HistoryWindow(_) => {
                Some(json!({"thread_id":"t", "revision":1, "items":[], "total":0}))
            }
            _ => list_handler(command),
        }
    });
    events_tx
        .send(events("inst1", "baseline", 1, &[], false))
        .unwrap();
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let mut command = tokio::process::Command::new("node");
    let output = crate::common::hang::guard(
        "the gateway escrow client witness",
        command
            .kill_on_drop(true)
            .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/web"))
            .args([
                "node_modules/vitest/vitest.mjs",
                "run",
                "ui-core/test/gateway-escrow.test.mjs",
            ])
            .env("STUDIO_ESCROW_ORIGIN", format!("http://{addr}"))
            .env("STUDIO_ESCROW_COOKIE", cookie)
            .output(),
    )
    .await;
    cancel.cancel();
    let output = output.expect("start Node");
    assert!(
        output.status.success(),
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(*applied.lock().unwrap(), ["This was applied once"]);
}

#[tokio::test]
async fn rejected_requests_do_not_echo_input_in_decode_errors() {
    let (owner, _tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner.clone(), false).await;
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    next_t(&mut ws, "hello").await;

    let secret = "synthetic-bridge-secret";
    put(&mut ws, json!({"t":secret,"command":"config.set"})).await;
    let frame_error = next_t(&mut ws, "error").await;
    assert_eq!(frame_error["error"]["code"], "invalid_frame");
    assert!(!frame_error.to_string().contains(secret));

    for command in ["config.set", "credentials.set", "connection.test"] {
        put(
            &mut ws,
            json!({"t":"call","id":1,"command":command,"args":secret}),
        )
        .await;
        let reply = next_t(&mut ws, "result").await;
        assert_eq!(
            reply["error"],
            json!({
                "code":"invalid_call", "message":"cannot decode call (command or args)"
            })
        );
    }
    assert!(owner.other_calls.lock().unwrap().is_empty());
    cancel.cancel();
}

#[tokio::test]
async fn admission_refusal_retries_the_identical_host_request() {
    use shellboy::protocol::{ApiError, Command, ErrorCode, Response};
    use std::sync::{Arc, Mutex};

    let requests = Arc::new(Mutex::new(Vec::new()));
    let observed = requests.clone();
    let (owner, events_tx) = mock_requests(false, move |request| {
        let Command::ThreadList(args) = &request.command else {
            return None;
        };
        if args.limit != Some(3) {
            return None;
        }
        let mut seen = observed.lock().unwrap();
        seen.push((request.operation_id.clone(), args.limit));
        let id = request.operation_id.clone();
        if seen.len() == 1 {
            Some(Ok(Response::failure(id, ApiError::new(ErrorCode::InvalidState, "busy").details(json!({
                "phase": "admission", "request_may_have_been_applied": false, "retry_after_ms": 1250,
            })))))
        } else {
            Some(Ok(Response::success(id, json!({"items":[]}))))
        }
    });
    let (armed, mut wait) = tokio::sync::mpsc::unbounded_channel();
    *owner.retry_wait.lock().unwrap() = Some(armed);
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    next_t(&mut ws, "hello").await;
    events_tx
        .send(events("inst1", "baseline", 1, &[], false))
        .unwrap();
    next_t(&mut ws, "owner").await;
    put(&mut ws, json!({"t":"call","id":1,"command":"thread.list","args":{"limit":3},"operation_id":"inst1.0:retry-fixture"})).await;
    let (operation, delay, release) = wait.recv().await.unwrap();
    assert_eq!(operation, "inst1.0:retry-fixture");
    assert_eq!(delay, Duration::from_millis(1250));
    release.send(()).unwrap();
    let result = next_t(&mut ws, "result").await;
    assert_eq!(result["id"], 1);
    assert_eq!(result["response"]["result"]["items"], json!([]));
    let seen = requests.lock().unwrap();
    let expected = ("inst1.0:retry-fixture".to_owned(), Some(3));
    assert_eq!(seen.as_slice(), &[expected.clone(), expected]);
    cancel.cancel();
}

#[tokio::test]
async fn admission_refusal_is_retired_by_websocket_cancel() {
    use shellboy::protocol::{ApiError, Command, ErrorCode, Response};
    let (owner, events_tx) = mock_requests(false, move |request| {
        let Command::ThreadList(args) = &request.command else {
            return None;
        };
        let operation = request.operation_id.clone();
        if args.query.as_deref() == Some("superseded") {
            assert_eq!(operation, "inst1.0:superseded");
            Some(Ok(Response::failure(operation, ApiError::new(ErrorCode::InvalidState, "busy").details(json!({
                "phase": "admission", "request_may_have_been_applied": false, "retry_after_ms": 1000,
            })))))
        } else {
            Some(Ok(Response::success(operation, json!({"items":[]}))))
        }
    });
    let (armed, mut wait) = tokio::sync::mpsc::unbounded_channel();
    *owner.retry_wait.lock().unwrap() = Some(armed);
    let (addr, state, cancel) = start(owner.clone(), false).await;
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    next_t(&mut ws, "hello").await;
    events_tx
        .send(events("inst1", "baseline", 1, &[], false))
        .unwrap();
    next_t(&mut ws, "owner").await;
    put(&mut ws, json!({"t":"call","id":1,"command":"thread.list","args":{"query":"superseded"},"operation_id":"inst1.0:superseded"})).await;
    let (operation, delay, release) = wait.recv().await.unwrap();
    assert_eq!(operation, "inst1.0:superseded");
    assert_eq!(delay, std::time::Duration::from_millis(1000));
    put(&mut ws, json!({"t":"cancel","id":1})).await;
    // The replacement uses the same frame ID: success proves Cancel retired the
    // superseded call at the WebSocket boundary, rather than leaving it pending.
    put(&mut ws, json!({"t":"call","id":1,"command":"thread.list","args":{"query":"replacement"},"operation_id":"inst1.0:replacement"})).await;
    let replacement = next_t(&mut ws, "result").await;
    assert_eq!(
        replacement["response"]["operation_id"],
        "inst1.0:replacement"
    );
    assert_eq!(replacement["response"]["ok"], true);
    let mut release = release;
    release.closed().await; // The retired call no longer owns the armed wait.
    assert!(release.send(()).is_err());
    let calls = owner.other_calls.lock().unwrap();
    assert_eq!(calls.iter().filter(|call| matches!(call, Command::ThreadList(args) if args.query.as_deref() == Some("superseded"))).count(), 1);
    cancel.cancel();
}

const MEASUREMENT_OPERATION: &str = "inst1.0:691dcda4-9322-45bc-a26d-c268a5e09180";

async fn measurement_socket(
    owner: std::sync::Arc<MockOwner>,
    events_tx: tokio::sync::mpsc::UnboundedSender<EventReply>,
) -> (Ws, tokio_util::sync::CancellationToken) {
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    next_t(&mut ws, "hello").await;
    events_tx
        .send(events("inst1", "baseline", 1, &[], false))
        .unwrap();
    next_t(&mut ws, "owner").await;
    put(&mut ws, json!({"t":"call","id":1,"command":"thread.size","selected_instance":"inst1","operation_id":MEASUREMENT_OPERATION,"args":{"thread_id":"measure"}})).await;
    (ws, cancel)
}

async fn stop_measurement(ws: &mut Ws) {
    put(ws, json!({"t":"call","id":2,"command":"bridge.thread_size.stop","selected_instance":"inst1","args":{"operation_id":MEASUREMENT_OPERATION}})).await;
}

#[tokio::test]
async fn stop_in_hint_wait_retires_size_without_a_core_receipt() {
    use shellboy::protocol::{ApiError, Command, ErrorCode, Response};
    let (owner, events_tx) = mock_requests(false, |request| {
        assert!(
            matches!(&request.command, Command::ThreadSize(args) if args.thread_id == "measure")
        );
        Some(Ok(Response::failure(
            request.operation_id.clone(),
            ApiError::new(ErrorCode::InvalidState, "busy").details(json!({
                "phase":"admission","request_may_have_been_applied":false,"retry_after_ms":250,
            })),
        )))
    });
    let (armed, mut waits) = tokio::sync::mpsc::unbounded_channel();
    *owner.retry_wait.lock().unwrap() = Some(armed);
    let (mut ws, cancel) = measurement_socket(owner.clone(), events_tx).await;
    let (operation, delay, release) = waits.recv().await.unwrap();
    assert!(operation.starts_with("inst1.0:") && operation != MEASUREMENT_OPERATION);
    assert_eq!(delay, Duration::from_millis(250));
    stop_measurement(&mut ws).await;
    for id in [2, 1] {
        let result = next_t(&mut ws, "measurement_retired").await;
        assert_eq!(result["id"], id);
        assert!(result.get("response").is_none());
    }
    assert!(release.send(()).is_err());
    assert_eq!(
        owner
            .other_calls
            .lock()
            .unwrap()
            .iter()
            .filter(|call| matches!(call, Command::ThreadSize(_) | Command::OperationCancel(_)))
            .count(),
        1
    );
    cancel.cancel();
}

#[tokio::test]
async fn stop_drops_the_exact_pending_measurement_without_an_owner_cancel_call() {
    use shellboy::protocol::Command;
    let (owner, events_tx) = mock_requests(false, |_| None);
    let (hold, mut held) = tokio::sync::mpsc::unbounded_channel();
    *owner.held_measurement.lock().unwrap() = Some(hold);
    let (mut ws, cancel) = measurement_socket(owner.clone(), events_tx).await;
    let (size, size_reply) = held.recv().await.unwrap();
    assert!(matches!(&size.command, Command::ThreadSize(args) if args.thread_id == "measure"));
    stop_measurement(&mut ws).await;
    for id in [2, 1] {
        let result = next_t(&mut ws, "measurement_retired").await;
        assert_eq!(result["id"], id);
        assert!(result.get("response").is_none());
    }
    let late_size = shellboy::protocol::Response::success(
        size.operation_id,
        json!({"status":"measured","thread_id":"measure"}),
    );
    assert!(size_reply.send(Ok(late_size)).is_err());
    let replacement = "inst1.0:691dcda4-9322-45bc-a26d-c268a5e09181";
    put(&mut ws, json!({"t":"call","id":1,"command":"thread.size","selected_instance":"inst1","operation_id":replacement,"args":{"thread_id":"successor"}})).await;
    let (next, next_reply) = held.recv().await.unwrap();
    assert!(matches!(&next.command, Command::ThreadSize(args) if args.thread_id == "successor"));
    let bytes = || shellboy::protocol::ThreadSizeBytes {
        own_bytes: 42,
        shared_bytes: 7,
    };
    let measured = json!(shellboy::protocol::ThreadSizeResult::Measured {
        thread_id: "successor".into(),
        measured_at: "2026-12-15T00:00:00Z".into(),
        history: bytes(),
        raw: bytes(),
        managed: bytes(),
    });
    next_reply
        .send(Ok(shellboy::protocol::Response::success(
            next.operation_id,
            measured.clone(),
        )))
        .unwrap();
    let next_result = next_t(&mut ws, "result").await;
    assert_eq!(next_result["id"], 1);
    assert_eq!(next_result["response"]["result"], measured);
    assert!(
        !owner
            .other_calls
            .lock()
            .unwrap()
            .iter()
            .any(|call| matches!(call, Command::OperationCancel(_)))
    );
    cancel.cancel();
}

#[tokio::test]
async fn per_session_bound_replies_busy_and_cancel_frees_a_call() {
    use shellboy_studio::ws_limits::{SESSION_IN_FLIGHT, SESSION_QUEUE};
    let (owner, _tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    next_t(&mut ws, "hello").await;
    let limit = (SESSION_IN_FLIGHT + SESSION_QUEUE) as u64;
    let queued = SESSION_IN_FLIGHT as u64 + 1;
    // Put the successful read at the head of the queue behind the held calls.
    for id in 1..=limit {
        let command = if id == queued {
            "thread.list"
        } else {
            "status"
        };
        put(
            &mut ws,
            json!({"t":"call","id":id,"command":command,"args":{}}),
        )
        .await;
    }
    put(
        &mut ws,
        json!({"t":"call","id":limit + 1,"command":"status","args":{}}),
    )
    .await;
    let busy = next_t(&mut ws, "result").await;
    assert_eq!(busy["id"], limit + 1);
    assert_eq!(busy["error"]["code"], "busy");
    // The successful queued read is the public result of freeing a slot.
    put(&mut ws, json!({"t":"cancel","id":1})).await;
    loop {
        let result = next_t(&mut ws, "result").await;
        if result["id"] == queued {
            assert_eq!(result["response"]["result"]["items"], json!([]));
            break;
        }
        assert_eq!(result["id"], 1, "unexpected reply: {result}");
    }
    // Closing the tab aborts everything outstanding.
    drop(ws);
    cancel.cancel();
}

#[tokio::test]
async fn hints_reach_only_the_tabs_that_watch_and_resync_reaches_all() {
    let (owner, tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner.clone(), false).await;
    let cookie = login(addr, &state).await;
    let origin = format!("http://{addr}");
    let mut list_tab = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    let mut thread_tab = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    let mut idle_tab = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    for ws in [&mut list_tab, &mut thread_tab, &mut idle_tab] {
        next_t(ws, "hello").await;
    }
    put(
        &mut list_tab,
        json!({"t":"watch","thread_ids":[],"list":true}),
    )
    .await;
    put(
        &mut thread_tab,
        json!({"t":"watch","thread_ids":["t1"],"list":false}),
    )
    .await;
    // Watches are processed in order with the next call's result, so make sure they landed.
    for ws in [&mut list_tab, &mut thread_tab] {
        put(
            ws,
            json!({"t":"call","id":1,"command":"thread.list","args":{}}),
        )
        .await;
        next_t(ws, "result").await;
    }

    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    for ws in [&mut list_tab, &mut thread_tab, &mut idle_tab] {
        next_t(ws, "resync").await;
    }
    tx.send(events("inst1", "changed", 2, &["t1", "t2"], false))
        .unwrap();
    let on_list = next_t(&mut list_tab, "changed").await;
    assert_eq!(on_list["list"], false);
    assert_eq!(
        on_list["thread_ids"],
        json!(["t1", "t2"]),
        "a list tab gets exact changed IDs even when it watches no Thread"
    );
    let on_thread = next_t(&mut thread_tab, "changed").await;
    assert_eq!(on_thread["thread_ids"], json!(["t1"]));
    assert_eq!(on_thread["list"], false);

    tx.send(events("inst1", "resync_required", 3, &[], false))
        .unwrap();
    for ws in [&mut list_tab, &mut thread_tab, &mut idle_tab] {
        next_t(ws, "resync").await;
    }
    cancel.cancel();
}

#[tokio::test]
async fn live_text_frames_reach_only_the_tab_that_watches_and_are_one_frame_per_burst() {
    use shellboy_studio::live::{Delta, Entry};
    let (owner, _tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner.clone(), false).await;
    let cookie = login(addr, &state).await;
    let origin = format!("http://{addr}");
    let mut watching = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    let mut other = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    for ws in [&mut watching, &mut other] {
        next_t(ws, "hello").await;
    }
    put(
        &mut watching,
        json!({"t":"watch","thread_ids":["t1"],"list":false}),
    )
    .await;
    put(
        &mut watching,
        json!({"t":"call","id":1,"command":"thread.list","args":{}}),
    )
    .await;
    next_t(&mut watching, "result").await;
    let entry = |offset: u64, text: &str| Entry {
        thread_id: "t1".into(),
        attempt_id: "a1".into(),
        reply_id: None,
        input_through_node_id: None,
        input_operation_id: None,
        position: None,
        position_superseded: false,
        gap: false,
        deltas: vec![Delta {
            offset,
            reasoning: false,
            text: text.into(),
        }],
    };
    state.hub.live_apply(vec![entry(0, "Hel")], true);
    let first = next_t(&mut watching, "live").await;
    assert_eq!(first["thread_id"], "t1");
    assert_eq!(first["attempt_id"], "a1");
    assert_eq!(first["gap"], false);
    assert_eq!(
        first["deltas"],
        json!([{"offset":0,"reasoning":false,"text":"Hel"}])
    );
    state.hub.live_apply(vec![entry(0, "Hel")], false);
    state.hub.live_apply(
        vec![Entry {
            deltas: vec![Delta {
                offset: 3,
                reasoning: false,
                text: "lo".into(),
            }],
            ..entry(0, "")
        }],
        false,
    );
    let second = next_t(&mut watching, "live").await;
    assert_eq!(
        second["deltas"],
        json!([{"offset":3,"reasoning":false,"text":"lo"}]),
        "only what the tab has not seen"
    );
    state.hub.live_apply(vec![], false);
    let end = next_t(&mut watching, "live_end").await;
    assert_eq!(end["thread_id"], "t1");
    // The other tab never watched t1, so it heard nothing and the next frame it gets is its own.
    put(
        &mut other,
        json!({"t":"call","id":2,"command":"thread.list","args":{}}),
    )
    .await;
    assert_eq!(next(&mut other).await["t"], "result");
    cancel.cancel();
}

#[tokio::test]
async fn a_declared_position_and_a_superseded_placement_reach_the_tab_frame() {
    use shellboy_protocol::history_reply::ReplyPosition;
    use shellboy_studio::live::Entry;
    let (owner, _tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let origin = format!("http://{addr}");
    let mut tab = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    next_t(&mut tab, "hello").await;
    put(
        &mut tab,
        json!({"t":"watch","thread_ids":["t1"],"list":false}),
    )
    .await;
    put(
        &mut tab,
        json!({"t":"call","id":1,"command":"thread.list","args":{}}),
    )
    .await;
    next_t(&mut tab, "result").await;
    let declaration = |position: Option<ReplyPosition>, superseded: bool| Entry {
        thread_id: "t1".into(),
        attempt_id: "a1".into(),
        reply_id: Some("r1".into()),
        input_through_node_id: None,
        input_operation_id: None,
        position,
        position_superseded: superseded,
        gap: false,
        deltas: Vec::new(),
    };
    // The reservation commit: the declaration carries the placement, with no text.
    state.hub.live_apply(
        vec![declaration(
            Some(ReplyPosition {
                revision: 5,
                ordinal: 7,
            }),
            false,
        )],
        true,
    );
    let declared = next_t(&mut tab, "live").await;
    assert_eq!(declared["reply_id"], "r1");
    assert_eq!(declared["position"], json!({"revision":5,"ordinal":7}));
    assert!(declared.get("position_superseded").is_none(), "{declared}");
    assert_eq!(declared["deltas"], json!([]));
    // The placement moved past the page's cut: the tab is told so, with no position.
    state.hub.live_apply(vec![declaration(None, true)], false);
    let superseded = next_t(&mut tab, "live").await;
    assert_eq!(superseded["position_superseded"], true);
    assert!(superseded.get("position").is_none(), "{superseded}");
    cancel.cancel();
}

#[tokio::test]
async fn watched_tab_receives_scoped_pending_hold_and_keyed_loss() {
    use shellboy_studio::hub::EventUpdate;
    let (owner, _tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let origin = format!("http://{addr}");
    let mut watching = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    let mut other = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    for (ws, ids) in [
        (&mut watching, json!(["a", "b"])),
        (&mut other, json!(["c"])),
    ] {
        next_t(ws, "hello").await;
        put(ws, json!({"t":"watch","thread_ids":ids,"list":false})).await;
        put(
            ws,
            json!({"t":"call","id":1,"command":"thread.list","args":{}}),
        )
        .await;
        next_t(ws, "result").await;
    }
    let marker = |seq: u64| {
        serde_json::from_value(
            json!({"thread_id":"c","attempt_id":format!("isolation-{seq}"),
            "seq":seq,"outcome":"adopted"}),
        )
        .unwrap()
    };
    async fn through_marker(other: &mut Ws, seq: u64) {
        let attempt_id = format!("isolation-{seq}");
        loop {
            let frame = next(other).await;
            match frame["t"].as_str() {
                Some("pending_hold" | "pending_hold_lost") => panic!("foreign hold frame: {frame}"),
                Some("attempt_end") if frame["attempt_id"] == attempt_id => break,
                _ => {}
            }
        }
    }
    let offer = |thread_id: &str, seq: u64| {
        serde_json::from_value(json!({"thread_id":thread_id,"seq":seq,
            "pending_hold":{"coverage":"complete","read_sequence":seq,
                "items":[{"message_id":"pending","held_by":{"kind":"foreground_shell","execution_id":"shell"}}]}
        })).unwrap()
    };
    state.hub.apply_events(
        None,
        [],
        None,
        vec![marker(2)],
        EventUpdate {
            history_changes: &[offer("a", 1), offer("b", 2)],
            ..EventUpdate::default()
        },
    );
    let surviving = next(&mut watching).await;
    assert_eq!(surviving["t"], "pending_hold");
    assert_eq!(surviving["thread_id"], "b");
    let item = &surviving["update"]["items"][0];
    assert_eq!(item["message_id"], "pending");
    assert_eq!(item["held_by"]["execution_id"], "shell");
    assert_eq!(
        next(&mut watching).await,
        json!({"t":"pending_hold_lost","thread_ids":["a"]})
    );

    through_marker(&mut other, 2).await;

    let history = || {
        let large = "saved";
        json!({"base_revision":4,"revision":5,"total":2,"predecessor_node_id":"input",
        "row":{"node_id":"saved-a","kind":"assistant_response","excerpt":"saved","payload_chars":large.len(),
            "items":[{"kind":"text","item_identity":"answer","text":large,"text_complete":true}],
            "provenance":{"kind":"assistant_response","created_at":"2026-12-12T21:00:00Z","source_revision":5},
            "context":{"state":"completed"},"selection":{"thread_id":"a","ordinal":1,"current_cwd":"/"},
            "execution_count":0,"executions_truncated":false}})
    };
    for (seq, oversize) in [(3, false), (4, true)] {
        use shellboy_studio::ws_limits::MAX_SERVER_FRAME_BYTES;
        let message = if oversize {
            "x".repeat(MAX_SERVER_FRAME_BYTES)
        } else {
            "pending".into()
        };
        let change = serde_json::from_value(json!({"thread_id":"a","seq":seq,"history":history(),
            "pending_hold":{"coverage":"complete","read_sequence":seq,"items":[{"message_id":message}]}
        })).unwrap();
        state.hub.apply_events(
            None,
            ["a"],
            None,
            vec![marker(seq)],
            EventUpdate {
                history_changes: &[change],
                ..EventUpdate::default()
            },
        );
        let changed = next(&mut watching).await;
        assert_eq!(changed["t"], "changed");
        assert_eq!(changed["history"][0]["seq"], seq);
        assert_eq!(
            changed["history"][0]["history"]["row"]["node_id"],
            "saved-a"
        );
        let hold = next(&mut watching).await;
        if oversize {
            assert_eq!(hold, json!({"t":"pending_hold_lost","thread_ids":["a"]}));
        } else {
            assert_eq!(hold["t"], "pending_hold");
            assert_eq!(hold["thread_id"], "a");
            assert_eq!(hold["update"]["read_sequence"], seq);
        }
        through_marker(&mut other, seq).await;
    }

    cancel.cancel();
}

#[tokio::test]
async fn watched_tab_receives_each_append_or_its_exact_adoption_without_the_body() {
    use shellboy_studio::hub::EventUpdate;
    let (owner, _tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let origin = format!("http://{addr}");
    let mut ws = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    next_t(&mut ws, "hello").await;
    // Reverse key order so the frame budget must follow Core sequence, not key order.
    let ids: Vec<_> = (0..10).rev().map(|i| format!("thread-{i}")).collect();
    put(&mut ws, json!({"t":"watch","thread_ids":ids,"list":false})).await;
    put(
        &mut ws,
        json!({"t":"call","id":1,"command":"thread.list","args":{}}),
    )
    .await;
    next_t(&mut ws, "result").await;
    let large = "x".repeat(1_000_000);
    let mut expected = Vec::new();
    // Inject owner facts synchronously on this single-threaded runtime so the
    // socket sees one drain. Only the tab's received frames are asserted.
    for (index, id) in ids.iter().enumerate() {
        let seq = 2 * index + 2;
        let node = format!("saved-{id}");
        let image = json!({"base_revision":4,"revision":5,"total":2,"predecessor_node_id":"input",
            "row":{"node_id":node,"kind":"assistant_response","excerpt":"saved","payload_chars":1000000,
                "items":[{"kind":"text","item_identity":"answer","text":large,"text_complete":true}],
                "provenance":{"kind":"assistant_response","created_at":"2026-12-12T21:00:00Z","source_revision":5},
                "context":{"state":"completed"},"selection":{"thread_id":id,"ordinal":1,"current_cwd":"/"},
                "execution_count":0,"executions_truncated":false}});
        let end = json!({"thread_id":id,"attempt_id":format!("attempt-{id}"),"reply_id":node,"seq":seq-1,"outcome":"adopted"});
        let changes =
            [serde_json::from_value(json!({"thread_id":id,"seq":seq,"history":image})).unwrap()];
        state.hub.apply_events(
            None,
            [id.as_str()],
            None,
            vec![serde_json::from_value(end.clone()).unwrap()],
            EventUpdate {
                history_changes: &changes,
                ..EventUpdate::default()
            },
        );
        expected.push(end);
        if index == 0 {
            // Retire the first row without losing its adoption before other
            // Threads fill the frame budget.
            state.hub.hint([id.as_str()]);
        }
    }
    let changed = next_t(&mut ws, "changed").await;
    let mut keys = ids.clone();
    keys.sort_unstable();
    assert_eq!(changed["thread_ids"], json!(keys));
    assert_eq!(changed["history_ends"], json!(expected));
    let changes = changed["history"].as_array().unwrap();
    assert_eq!(changes.len(), 8);
    for (change, id) in changes.iter().zip(&ids[1..9]) {
        assert_eq!(change["thread_id"], *id);
        assert_eq!(change["history"]["row"]["node_id"], format!("saved-{id}"));
    }
    assert!(serde_json::to_vec(&changed).unwrap().len() <= 8_388_660);
    put(
        &mut ws,
        json!({"t":"call","id":2,"command":"thread.list","args":{}}),
    )
    .await;
    let after = next(&mut ws).await;
    assert_eq!(
        (after["t"].as_str(), after["id"].as_u64()),
        (Some("result"), Some(2))
    );
    cancel.cancel();
}

#[tokio::test]
async fn browser_change_frame_carries_owner_summary_and_opaque_cursor_edges() {
    let (owner, tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let origin = format!("http://{addr}");
    let mut ws = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    next_t(&mut ws, "hello").await;
    put(
        &mut ws,
        json!({"t":"watch","thread_ids":["t1"],"list":true}),
    )
    .await;
    // The following call is handled after the watch on the same connection.
    put(
        &mut ws,
        json!({"t":"call","id":1,"command":"thread.list","args":{}}),
    )
    .await;
    next_t(&mut ws, "result").await;
    let mut baseline = events("inst1", "baseline", 5, &[], false);
    baseline
        .as_mut()
        .unwrap()
        .0
        .capabilities
        .push("events.thread_summary".into());
    baseline
        .as_mut()
        .unwrap()
        .0
        .capabilities
        .push("events.history_image".into());
    tx.send(baseline).unwrap();
    let owner = next_t(&mut ws, "owner").await;
    assert!(
        owner["owner"]["info"]["capabilities"]
            .as_array()
            .unwrap()
            .contains(&json!("events.history_image"))
    );
    next_t(&mut ws, "resync").await;
    let row = json!({
        "thread_id":"t1", "detail_revision":1, "title":"Example", "state":"running",
        "activity":"running", "active":true,
        "cwd":"/", "excerpt":"", "updated_at":"now", "has_children":false,
        "awaiting_replies":0, "awaiting_named_count":0, "awaiting_thread_count":0,
        "awaiting_replies_count_exact":true, "awaiting_named_count_exact":true,
        "awaiting_thread_count_exact":true,
    });
    let mut reply = events("inst1", "changed", 9, &["t1"], false);
    let (welcome, response) = reply.as_mut().unwrap();
    welcome.capabilities.push("events.thread_summary".into());
    welcome.capabilities.push("events.history_image".into());
    let image = json!({
        "base_revision": 4, "revision": 5, "total": 2, "predecessor_node_id": "input",
        "row": { "node_id":"answer", "kind":"assistant_response", "excerpt":"saved", "payload_chars":null,
            "provenance":{"kind":"assistant_response","created_at":"2026-12-12T21:00:00Z","source_revision":5},
            "context":{"state":"completed"}, "selection":{"thread_id":"t1","ordinal":1,"current_cwd":"/"},
            "execution_count":0,"executions_truncated":false }
    });
    let end = json!({"thread_id":"t1","attempt_id":"attempt","outcome":"adopted","reply_id":"answer","seq":8});
    let result = response.result.as_mut().unwrap();
    result["changes"][0]["seq"] = json!(9);
    result["changes"][0]["summary"] = row;
    result["changes"][0]["history"] = image.clone();
    result["attempt_ends"] = json!([end]);
    tx.send(reply).unwrap();
    let changed = next_t(&mut ws, "changed").await;
    assert_eq!(changed["thread_ids"], json!(["t1"]));
    assert_eq!(changed["summaries"]["from"], event_cursor("inst1", 5));
    assert_eq!(changed["summaries"]["to"], event_cursor("inst1", 9));
    let forwarded = &changed["summaries"]["changes"][0]["summary"];
    assert_eq!(forwarded["thread_id"], "t1");
    assert_eq!(forwarded["state"], "running");
    assert_eq!(forwarded["detail_revision"], 1);
    assert_eq!(forwarded["active"], true);
    assert_eq!(changed["list"], false);
    assert_eq!(
        changed["history"],
        json!([{"thread_id":"t1","seq":9,"history":image}])
    );
    assert_eq!(changed["history_ends"], json!([end]));
    assert!(changed["summaries"]["changes"][0].get("history").is_none());
    let mut output = events("inst1", "changed", 10, &[], false);
    let (welcome, response) = output.as_mut().unwrap();
    welcome.capabilities.push("events.thread_summary".into());
    response.result.as_mut().unwrap()["output"] = json!([
        {"thread_id":"other", "execution_id":"hidden", "output_at":"2026-12-12T21:00:00Z", "seq":9},
        {"thread_id":"t1", "execution_id":"visible", "output_at":"2026-12-12T21:00:01Z", "seq":10}
    ]);
    tx.send(output).unwrap();
    assert_eq!(
        next_t(&mut ws, "shell_output").await,
        json!({
            "t":"shell_output", "thread_id":"t1", "execution_id":"visible",
            "output_at":"2026-12-12T21:00:01Z", "seq":10
        })
    );
    cancel.cancel();
}

#[tokio::test]
async fn core_page_without_image_pairs_only_adoptions_covered_by_its_keyed_marks() {
    let (owner, tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let origin = format!("http://{addr}");
    let mut ws = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    next_t(&mut ws, "hello").await;
    put(
        &mut ws,
        json!({"t":"watch","thread_ids":["t1","t2"],"list":false}),
    )
    .await;
    put(
        &mut ws,
        json!({"t":"call","id":1,"command":"thread.list","args":{}}),
    )
    .await;
    next_t(&mut ws, "result").await;
    let mut baseline = events("inst1", "baseline", 5, &[], false);
    baseline
        .as_mut()
        .unwrap()
        .0
        .capabilities
        .push("events.history_image".into());
    tx.send(baseline).unwrap();
    next_t(&mut ws, "owner").await;
    next_t(&mut ws, "resync").await;

    let adoption = |thread: &str, id: &str, seq| {
        json!({
            "thread_id":thread,"attempt_id":format!("attempt-{id}"),"reply_id":id,"seq":seq,"outcome":"adopted"
        })
    };
    let covered = [
        adoption("t1", "saved-first", 6),
        adoption("t1", "saved-second", 8),
    ];
    let independent = [
        adoption("t2", "no-mark", 10),
        adoption("t1", "after-mark", 11),
    ];
    let mut page = events("inst1", "changed", 11, &["t1"], false);
    let (welcome, response) = page.as_mut().unwrap();
    welcome.capabilities.push("events.history_image".into());
    let result = response.result.as_mut().unwrap();
    result["changes"][0]["seq"] = json!(9);
    result["attempt_ends"] = json!(covered.iter().chain(&independent).collect::<Vec<_>>());
    tx.send(page).unwrap();

    let changed = next(&mut ws).await;
    assert_eq!(changed["t"], "changed");
    assert_eq!(changed["thread_ids"], json!(["t1"]));
    assert!(changed.get("history").is_none());
    assert_eq!(changed["history_ends"], json!(covered));
    for end in independent {
        let mut want = end;
        want["t"] = json!("attempt_end");
        assert_eq!(next(&mut ws).await, want);
    }
    put(
        &mut ws,
        json!({"t":"call","id":2,"command":"thread.list","args":{}}),
    )
    .await;
    let after = next(&mut ws).await;
    assert_eq!(
        (after["t"].as_str(), after["id"].as_u64()),
        (Some("result"), Some(2))
    );
    cancel.cancel();
}

#[tokio::test]
async fn owner_replacement_is_delivered_before_its_named_reset() {
    let (owner, tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let origin = format!("http://{addr}");
    let mut ws = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    next_t(&mut ws, "hello").await;
    tx.send(events("retiring", "baseline", 1, &[], false))
        .unwrap();
    next_t(&mut ws, "resync").await;
    put(
        &mut ws,
        json!({"t":"watch","thread_ids":[],"list":false,"named":{}}),
    )
    .await;
    put(
        &mut ws,
        json!({"t":"call","id":1,"command":"thread.list","args":{}}),
    )
    .await;
    next_t(&mut ws, "result").await;
    tx.send(events("replacement", "resync_required", 2, &[], false))
        .unwrap();
    let first = next(&mut ws).await;
    assert_eq!(first["t"], "owner");
    assert_eq!(first["owner"]["info"]["instance_id"], "replacement");
    assert_eq!(next(&mut ws).await["t"], "resync");
    let named = next(&mut ws).await;
    assert_eq!(named["t"], "named_requests");
    assert_eq!(named["offer"]["reset"], true);
    cancel.cancel();
}

#[tokio::test]
async fn new_tabs_start_from_the_current_owner_state_and_hear_about_changes() {
    let (owner, tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner.clone(), false).await;
    let cookie = login(addr, &state).await;
    let origin = format!("http://{addr}");
    let mut early = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    let hello = next_t(&mut early, "hello").await;
    assert_eq!(
        hello["owner"]["state"], "unreachable",
        "nothing answered yet"
    );
    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    let event = next_t(&mut early, "owner").await;
    assert_eq!(event["event"], "connected");
    assert_eq!(event["owner"]["info"]["instance_id"], "inst1");
    // Assert the pinned bridge capability list on both connection paths.
    let mut expected = Vec::new();
    if cfg!(feature = "next-shellboy") {
        expected.extend([
            "thread.reparent",
            "thread.settings",
            "config.edit",
            "live.text",
            "history.window",
        ]);
    }
    if cfg!(feature = "next-tags") {
        expected.push("thread.tags");
    }
    if cfg!(feature = "next-cwds") {
        expected.push("thread.cwds");
    }
    if cfg!(feature = "next-connection-setup") {
        expected.push("connection.setup");
    }
    expected.push("attachment.list.page");
    expected.push("artifact.list.page");
    let expected = json!(expected);
    assert_eq!(event["owner"]["info"]["capabilities"], expected);
    assert_eq!(next_t(&mut early, "resync").await["t"], "resync");
    let mut late = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    let late_hello = next_t(&mut late, "hello").await;
    assert_eq!(late_hello["owner"]["state"], "connected");
    assert_eq!(late_hello["owner"]["info"]["capabilities"], expected);
    tx.send(unreachable_owner()).unwrap();
    assert_eq!(next_t(&mut early, "owner").await["event"], "unreachable");
    cancel.cancel();
}

#[tokio::test]
async fn pairing_issue_requires_an_authenticated_session_and_allowed_host() {
    let (owner, _tx) = mock(list_handler);
    let app = router_only(owner, false);
    let post = |cookie: Option<String>, host: &str| {
        let mut req = Request::post("/pairing")
            .header(header::HOST, "127.0.0.1:8751")
            .header(header::CONTENT_TYPE, "application/json");
        if let Some(cookie) = cookie {
            req = req.header(header::COOKIE, cookie);
        }
        req.body(Body::from(json!({"host":host}).to_string()))
            .unwrap()
    };
    assert_eq!(
        app.clone()
            .oneshot(post(None, "example.ts.net"))
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let auth = Request::post("/auth")
        .header(header::HOST, "127.0.0.1:8751")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(json!({"token":"ab".repeat(32)}).to_string()))
        .unwrap();
    let response = app.clone().oneshot(auth).await.unwrap();
    let cookie = response.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .to_owned();
    assert_eq!(
        app.oneshot(post(Some(cookie), "example.ts.net"))
            .await
            .unwrap()
            .status(),
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn pairing_link_exchanges_once_for_session_cookie() {
    use shellboy_studio::{
        auth::Auth,
        hub::Hub,
        server::{ServerConfig, Shared, router},
    };
    for no_auth in [false, true] {
        let (owner, _tx) = mock(list_handler);
        let state = Shared::new(
            owner,
            Hub::new(),
            if no_auth {
                Auth::disabled()
            } else {
                Auth::new("ab".repeat(32))
            },
            ServerConfig {
                listen: "127.0.0.1:8751".parse().unwrap(),
                extra_hosts: vec!["mac.tail123.ts.net".into()],
                debug: false,
                data_dir: "/tmp/test".into(),
                config_dir: "/tmp/test-config".into(),
            },
        );
        let app = router(state);
        let send = |uri: &str, body: Value, cookie: Option<&str>| {
            let mut req = Request::post(uri)
                .header(header::HOST, "127.0.0.1:8751")
                .header(header::CONTENT_TYPE, "application/json");
            if let Some(cookie) = cookie {
                req = req.header(header::COOKIE, cookie);
            }
            req.body(Body::from(body.to_string())).unwrap()
        };
        let cookie = if no_auth {
            None
        } else {
            let login = app
                .clone()
                .oneshot(send("/auth", json!({"token":"ab".repeat(32)}), None))
                .await
                .unwrap();
            assert_eq!(login.status(), StatusCode::NO_CONTENT);
            Some(
                login.headers()[header::SET_COOKIE]
                    .to_str()
                    .unwrap()
                    .to_owned(),
            )
        };
        let issued = app
            .clone()
            .oneshot(send(
                "/pairing",
                json!({"host":"mac.tail123.ts.net"}),
                cookie.as_deref(),
            ))
            .await
            .unwrap();
        assert_eq!(issued.status(), StatusCode::OK);
        let bytes = axum::body::to_bytes(issued.into_body(), 8192)
            .await
            .unwrap();
        let value: Value = serde_json::from_slice(&bytes).unwrap();
        let url = value["url"].as_str().unwrap();
        assert!(url.starts_with("https://mac.tail123.ts.net/#pair="));
        assert!(!url.contains(&"ab".repeat(32)));
        let code = url.split_once("#pair=").unwrap().1;
        let exchange = || {
            let mut req = send("/pairing/exchange", json!({"code":code}), None);
            req.headers_mut()
                .insert(header::HOST, "mac.tail123.ts.net".parse().unwrap());
            req.headers_mut().insert(
                header::ORIGIN,
                "https://mac.tail123.ts.net".parse().unwrap(),
            );
            req
        };
        let exchanged = app.clone().oneshot(exchange()).await.unwrap();
        assert_eq!(exchanged.status(), StatusCode::NO_CONTENT);
        let cookie = exchanged.headers()[header::SET_COOKIE].to_str().unwrap();
        assert!(cookie.split("; ").any(|part| part == "Secure"));
        let again = app.oneshot(exchange()).await.unwrap();
        assert_eq!(again.status(), StatusCode::UNAUTHORIZED);
    }
}

#[tokio::test]
async fn no_auth_http_keeps_host_origin_and_authorizes_pairing() {
    use shellboy_studio::{
        auth::Auth,
        hub::Hub,
        server::{ServerConfig, Shared, router},
    };
    for disabled in [false, true] {
        let (owner, _tx) = mock(list_handler);
        let dir = SyntheticDir::new();
        let app = router(Shared::new(
            owner,
            Hub::new(),
            if disabled {
                Auth::disabled()
            } else {
                Auth::new("ab".repeat(32))
            },
            ServerConfig {
                listen: "127.0.0.1:8751".parse().unwrap(),
                extra_hosts: vec!["studio.example.ts.net".into()],
                debug: true,
                data_dir: dir.path().into(),
                config_dir: dir.path().into(),
            },
        ));
        for host in ["127.0.0.1:8751", "studio.example.ts.net"] {
            for (path, method, body) in [
                ("/auth-mode", "GET", ""),
                ("/auth", "POST", "{\"token\":\"wrong\"}"),
                ("/pairing", "GET", ""),
                ("/pairing", "POST", "{\"host\":\"studio.example.ts.net\"}"),
                ("/pairing/exchange", "POST", "{\"code\":\"wrong\"}"),
            ] {
                let request = |host: &str, origin: &str| {
                    Request::builder()
                        .method(method)
                        .uri(path)
                        .header(header::HOST, host)
                        .header(header::ORIGIN, origin)
                        .header(header::CONTENT_TYPE, "application/json")
                        .body(Body::from(body))
                        .unwrap()
                };
                let response = app
                    .clone()
                    .oneshot(request(host, &format!("https://{host}")))
                    .await
                    .unwrap();
                let expected = if path == "/auth-mode" || (disabled && path == "/pairing") {
                    StatusCode::OK
                } else if disabled && path == "/auth" {
                    StatusCode::NO_CONTENT
                } else {
                    StatusCode::UNAUTHORIZED
                };
                assert_eq!(
                    response.status(),
                    expected,
                    "{disabled} {host} {method} {path}"
                );
                assert!(!response.headers().contains_key(header::SET_COOKIE));
                if path == "/auth-mode" || (disabled && path == "/pairing" && method == "GET") {
                    assert_eq!(
                        response.headers().get(header::CACHE_CONTROL).unwrap(),
                        "no-store"
                    );
                    let bytes = axum::body::to_bytes(response.into_body(), 1024)
                        .await
                        .unwrap();
                    assert_eq!(
                        serde_json::from_slice::<Value>(&bytes).unwrap(),
                        if path == "/auth-mode" {
                            json!({"authentication_required": !disabled})
                        } else {
                            json!({"hosts": ["studio.example.ts.net"]})
                        }
                    );
                } else if path == "/pairing" && method == "GET" {
                    // The page tells a missing session from any other 401 by these words.
                    let bytes = axum::body::to_bytes(response.into_body(), 1024)
                        .await
                        .unwrap();
                    assert_eq!(&bytes[..], b"no session");
                }

                assert_eq!(
                    app.clone()
                        .oneshot(request(host, "https://evil.example"))
                        .await
                        .unwrap()
                        .status(),
                    StatusCode::FORBIDDEN
                );
                assert_eq!(
                    app.clone()
                        .oneshot(request("evil.example", "https://evil.example"))
                        .await
                        .unwrap()
                        .status(),
                    StatusCode::FORBIDDEN
                );
            }
        }
    }
}

#[tokio::test]
async fn no_auth_ws_accepts_loopback_and_proxy_but_never_bad_host_or_origin() {
    use shellboy_studio::{
        auth::Auth,
        hub::Hub,
        server::{ServerConfig, Shared, serve},
    };
    for disabled in [false, true] {
        let (owner, _tx) = mock(list_handler);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let dir = SyntheticDir::new();
        let state = Shared::new(
            owner,
            Hub::new(),
            if disabled {
                Auth::disabled()
            } else {
                Auth::new("ab".repeat(32))
            },
            ServerConfig {
                listen: addr,
                extra_hosts: vec!["studio.example.ts.net".into()],
                debug: false,
                data_dir: dir.path().into(),
                config_dir: dir.path().into(),
            },
        );
        let cancel = tokio_util::sync::CancellationToken::new();
        let task = tokio::spawn(serve(listener, state.clone(), fast_poll(), cancel.clone()));
        for (host, origin, expected) in [
            (
                addr.to_string(),
                format!("http://{addr}"),
                if disabled { 101 } else { 401 },
            ),
            (
                "studio.example.ts.net".into(),
                "https://studio.example.ts.net".into(),
                if disabled { 101 } else { 401 },
            ),
            ("evil.example".into(), "https://evil.example".into(), 403),
            (
                "studio.example.ts.net".into(),
                "https://evil.example".into(),
                403,
            ),
        ] {
            let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
            request.headers_mut().insert("host", host.parse().unwrap());
            request
                .headers_mut()
                .insert("origin", origin.parse().unwrap());
            match tokio_tungstenite::connect_async(request).await {
                Ok((mut socket, response)) => {
                    assert_eq!(response.status().as_u16(), expected);
                    socket.close(None).await.unwrap();
                }
                Err(e) => assert_eq!(status_of(e), expected),
            }
        }
        if !disabled {
            let cookie = login(addr, &state).await;
            let mut socket = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
                .await
                .unwrap();
            socket.close(None).await.unwrap();
        }
        cancel.cancel();
        task.await.unwrap().unwrap();
    }
}

// Studio #600: the enrolled Studio is a launch fact in `hello`, given only to a live session, so no Thread
// row waits for a separate request.
#[tokio::test]
async fn hello_names_the_enrolled_studio_to_a_live_session() {
    use shellboy_studio::server::serve;
    let (owner, _tx) = mock(list_handler);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let mut state = app_state(owner, false, addr);
    std::sync::Arc::get_mut(&mut state)
        .unwrap()
        .configure_enrolled_read(false, Some("https://studio-b.example:8443"))
        .unwrap();
    let cancel = tokio_util::sync::CancellationToken::new();
    let task = tokio::spawn(serve(listener, state.clone(), fast_poll(), cancel.clone()));
    let cookie = login(addr, &state).await;
    let mut socket = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    let hello = next_t(&mut socket, "hello").await;
    assert_eq!(hello["enrolled_owner"], "https://studio-b.example:8443");
    socket.close(None).await.unwrap();
    cancel.cancel();
    task.await.unwrap().unwrap();
}

#[tokio::test]
async fn no_auth_hello_advertises_browsing_with_local_ipc() {
    use shellboy_studio::{
        auth::Auth,
        hub::Hub,
        owner::IpcOwner,
        server::{ServerConfig, Shared, serve},
    };
    let dir = SyntheticDir::new();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let state = Shared::new(
        std::sync::Arc::new(IpcOwner::new(dir.path().into())),
        Hub::new(),
        Auth::disabled(),
        ServerConfig {
            listen: addr,
            extra_hosts: vec![],
            debug: false,
            data_dir: dir.path().into(),
            config_dir: dir.path().into(),
        },
    );
    let cancel = tokio_util::sync::CancellationToken::new();
    let task = tokio::spawn(serve(listener, state, fast_poll(), cancel.clone()));
    let mut socket = connect(addr, None, Some(&format!("http://{addr}")))
        .await
        .unwrap();
    let message = socket.next().await.unwrap().unwrap();
    let hello: Value = serde_json::from_str(message.to_text().unwrap()).unwrap();
    assert_eq!(hello["t"], "hello");
    assert_eq!(hello["path_browse"], "available");
    assert_eq!(hello["core_management"], true);
    // Studio #600: no enrolled Studio is a fact of the frame, never an absent field.
    assert_eq!(hello.get("enrolled_owner"), Some(&Value::Null));
    socket.close(None).await.unwrap();
    cancel.cancel();
    task.await.unwrap().unwrap();
}

#[cfg(feature = "next-shellboy")]
#[tokio::test]
async fn attachment_transfer_requires_local_ipc_and_the_current_instance_not_a_launcher() {
    use shellboy::protocol::Command;
    for local in [true, false] {
        let (owner, events_tx) = mock_transport(local, |command| match command {
            Command::DraftImage(args) => Some(ok(
                &args.instance_id,
                json!({"type":"begun","upload_id":args.instance_id}),
            )),
            _ => list_handler(command).map(|value| ok("inst1", value)),
        });
        let (addr, state, cancel) = start(owner, false).await;
        let cookie = login(addr, &state).await;
        let mut socket = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
            .await
            .unwrap();
        let hello = next_t(&mut socket, "hello").await;
        assert_eq!(hello["local_attachments"], local);
        assert!(hello.get("desktop").is_none());
        assert_eq!(hello["owner"]["state"], "unreachable");
        events_tx
            .send(events("inst1", "baseline", 1, &[], false))
            .unwrap();
        assert_eq!(
            next_t(&mut socket, "owner").await["owner"]["info"]["instance_id"],
            "inst1"
        );
        for (id, instance) in [(1, "other"), (2, "inst1")] {
            put(&mut socket, json!({"t":"call","id":id,"command":"draft.image","args":{
                "instance_id":instance,"draft_id":uuid::Uuid::new_v4().to_string(),"action":{"type":"begin","encoded_bytes":70}
            }})).await;
            let result = next_t(&mut socket, "result").await;
            assert_eq!(result["id"], id);
            if local && instance == "inst1" {
                assert_eq!(
                    result["response"]["result"]["upload_id"], "inst1",
                    "{result}"
                );
            } else {
                assert_eq!(result["error"]["code"], "not_allowed", "{result}");
            }
        }
        if local {
            events_tx
                .send(events("inst2", "baseline", 1, &[], false))
                .unwrap();
            let replacement = next_t(&mut socket, "owner").await;
            assert_eq!(replacement["event"], "restarted");
            assert_eq!(replacement["owner"]["info"]["instance_id"], "inst2");
            put(&mut socket, json!({"t":"call","id":3,"command":"draft.image","args":{
                "instance_id":"inst1","draft_id":uuid::Uuid::new_v4().to_string(),"action":{"type":"begin","encoded_bytes":70}
            }})).await;
            let result = next_t(&mut socket, "result").await;
            assert_eq!(result["id"], 3);
            assert_eq!(result["error"]["code"], "not_allowed", "{result}");
            put(&mut socket, json!({"t":"call","id":4,"command":"draft.image","args":{
                "instance_id":"inst2","draft_id":uuid::Uuid::new_v4().to_string(),"action":{"type":"begin","encoded_bytes":70}
            }})).await;
            let result = next_t(&mut socket, "result").await;
            assert_eq!(result["id"], 4);
            assert_eq!(
                result["response"]["result"]["upload_id"], "inst2",
                "{result}"
            );
        }
        socket.close(None).await.unwrap();
        cancel.cancel();
    }
}

struct SyntheticDir(std::path::PathBuf);
impl SyntheticDir {
    fn new() -> Self {
        Self(std::env::temp_dir().join(format!("studio-no-auth-{}", uuid::Uuid::new_v4())))
    }
    fn path(&self) -> &std::path::Path {
        &self.0
    }
}
impl Drop for SyntheticDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[cfg(target_os = "macos")]
#[test]
fn bundled_desktop_prints_cli_information() {
    let root = SyntheticDir::new();
    let desktop = root
        .path()
        .join("Studio.app/Contents/MacOS/shellboy-studio");
    std::fs::create_dir_all(desktop.parent().unwrap()).unwrap();
    let cli = env!("CARGO_BIN_EXE_shellboy-studio");
    std::fs::copy(cli, &desktop).unwrap();
    for flag in ["--version", "--help"] {
        let expected = std::process::Command::new(cli).arg(flag).output().unwrap();
        let actual = std::process::Command::new(&desktop)
            .arg(flag)
            .output()
            .unwrap();
        assert!(expected.status.success());
        assert!(actual.status.success(), "{flag}: {:?}", actual);
        assert!(!actual.stdout.is_empty(), "{flag}");
        assert_eq!(actual.stdout, expected.stdout, "{flag}");
        assert!(actual.stderr.is_empty(), "{flag}: {:?}", actual.stderr);
    }
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn bundled_server_creates_empty_config_at_the_selected_path_before_serve() {
    bundled_startup_fixture(None, false).await;
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn bundled_server_defers_exit_until_the_same_core_is_ready() {
    bundled_startup_fixture(
        Some(b"# existing user config\r\n[ui]\r\nlanguage = \"ja\"\r\n"),
        false,
    )
    .await;
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn bundled_server_admits_only_current_attempt_progress() {
    bundled_startup_fixture(Some(b""), true).await;
}

#[cfg(target_os = "macos")]
async fn bundled_startup_fixture(existing: Option<&[u8]>, progress: bool) {
    use std::{fs, io::Write, os::unix::fs::PermissionsExt, process::Stdio};
    let root = SyntheticDir::new();
    let app = root.path().join("Studio.app/Contents");
    let desktop = app.join("MacOS/shellboy-studio");
    let core = app.join("Resources/bin/shellboy");
    for executable in [&desktop, &core] {
        fs::create_dir_all(executable.parent().unwrap()).unwrap();
    }
    fs::copy(env!("CARGO_BIN_EXE_shellboy-studio"), &desktop).unwrap();
    let fifo = core.with_file_name("release");
    let entered = core.with_file_name("entered-signal");
    assert!(
        std::process::Command::new("/usr/bin/mkfifo")
            .args([&fifo, &entered])
            .status()
            .unwrap()
            .success()
    );
    let mut entered = tokio::net::unix::pipe::OpenOptions::new()
        .open_receiver(&entered)
        .unwrap();
    // Hold a writer until the fixture signals, so no premature EOF is observable.
    let _entered_writer = tokio::net::unix::pipe::OpenOptions::new()
        .open_sender(core.with_file_name("entered-signal"))
        .unwrap();
    // Keep the FIFO open so cleanup can release the owned fixture even on assertion failure.
    struct Gate(fs::File);
    impl Drop for Gate {
        fn drop(&mut self) {
            let _ = self.0.write_all(b"release\nabort\n");
        }
    }
    let mut gate = Gate(
        fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(fifo)
            .unwrap(),
    );
    let held_core = r#"#!/bin/sh
[ "$1" = '--config' ] && [ "$3" = 'serve' ] && [ -f "$2" ] || exit 91
dir=${0%/*}
instance=fixture-owner
if [ -f "$dir/announce-starting" ]; then
    if [ -f "$dir/initial-progress" ]; then
        instance=496caedd-7126-4ed9-b5e7-75d20a9ecd76
    else
        instance=ca0a36ba-3673-4ee2-8e18-2f5234e82e76
    fi
    printf '{"protocol_version":__PROTOCOL__,"event":"starting","instance_id":"%s","data_dir":"%s"}\n' "$instance" "$5"
fi
if [ -f "$dir/initial-progress" ]; then
    printf '%s' '"owner_lock"' > "$5/startup-stage.json"
    mv "$dir/initial-progress" "$5/startup-progress.json" || exit 95
fi
exec 3< "$dir/release"
stop() {
    printf '%s\n' "$$" >> "$dir/drained"
    [ -f "$dir/ready" ] || exit 94
    printf '%s\n' '{"protocol_version":__PROTOCOL__,"event":"stopped","state":"stopped","ok":true,"instance_id":"fixture-owner"}'
    exit 0
}
trap stop TERM
printf '%s' "$2" > "$dir/config-path"
printf '%s\n' "$$" > "$dir/entered"
printf x > "$dir/entered-signal"
read -r release <&3 || exit 92
[ "$release" != exit ] || exit 0
printf '%s\n' "$$" > "$dir/ready"
printf '{"event":"ready","state":"ready","instance_id":"%s"}\n' "$instance"
read -r abort <&3
[ "$abort" != abort ] || exit 0
exit 93
"#.replace("__PROTOCOL__", &shellboy::protocol::PROTOCOL_VERSION.to_string());
    fs::write(&core, held_core).unwrap();
    let config = root.path().join("selected/config.toml");
    if let Some(bytes) = existing {
        fs::create_dir_all(config.parent().unwrap()).unwrap();
        fs::write(&config, bytes).unwrap();
    }

    let data = root.path().join("data");
    let progress_path = data.join("startup-progress.json");
    let stale = json!({
        "version": 1, "instance_id": "d6bc1f07-553b-4123-a67a-d61b43bf2ffc",
        "stage": "database_quick_check", "stage_started_at_ms": 1000, "last_progress_at_ms": 2000,
        "interruption": "restart_read_only_check", "work": {"unit": "cache_misses", "done": 1840}
    });
    let mut record = stale.clone();
    record["instance_id"] = json!("496caedd-7126-4ed9-b5e7-75d20a9ecd76");
    if progress {
        fs::create_dir_all(&data).unwrap();
        fs::write(&progress_path, stale.to_string()).unwrap();
        fs::write(core.with_file_name("announce-starting"), "").unwrap();
        fs::write(core.with_file_name("initial-progress"), record.to_string()).unwrap();
    }
    fs::set_permissions(&core, fs::Permissions::from_mode(0o700)).unwrap();
    let settings = root
        .path()
        .join("Library/Application Support/shellboy-studio");
    shellboy_studio::release_notice::set_enabled(&settings, false).unwrap();
    let mut child = tokio::process::Command::new(desktop)
        .args(["bundle-server", "--config"])
        .arg(&config)
        .arg("--data-dir")
        .arg(root.path().join("data"))
        .env_clear()
        .env("HOME", root.path())
        .env("PATH", "/usr/bin:/bin")
        .stdout(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    async fn http(
        addr: std::net::SocketAddr,
        request: Request<Body>,
    ) -> hyper::Response<hyper::body::Incoming> {
        let stream = tokio::net::TcpStream::connect(addr).await.unwrap();
        let (mut sender, connection) =
            hyper::client::conn::http1::handshake(hyper_util::rt::TokioIo::new(stream))
                .await
                .unwrap();
        tokio::spawn(connection);
        sender.send_request(request).await.unwrap()
    }
    let (origin, addr) =
        crate::common::hang::guard("verified HTTP while Core serve is still starting", async {
            use tokio::io::AsyncReadExt;
            tokio::select! {
                byte = entered.read_u8() => assert_eq!(byte.unwrap(), b'x'),
                exit = child.wait() => panic!("bundle server exited before Core serve: {exit:?}"),
            }
            let marker: Value =
                serde_json::from_slice(&fs::read(settings.join("running.json")).unwrap()).unwrap();
            let addr: std::net::SocketAddr = marker["address"].as_str().unwrap().parse().unwrap();
            assert!(addr.ip().is_loopback());
            let origin = format!("http://{addr}");
            let response = http(
                addr,
                Request::get("/healthz")
                    .header(header::HOST, addr.to_string())
                    .body(Body::empty())
                    .unwrap(),
            )
            .await;
            assert_eq!(response.status(), StatusCode::OK);
            let body = axum::body::to_bytes(Body::new(response.into_body()), 256)
                .await
                .unwrap();
            assert_eq!(
                body.as_ref(),
                marker["identity"].as_str().unwrap().as_bytes()
            );
            (origin, addr)
        })
        .await;
    assert_eq!(
        fs::read_to_string(core.with_file_name("config-path")).unwrap(),
        config.to_str().unwrap()
    );
    assert_eq!(fs::read(&config).unwrap(), existing.unwrap_or(b""));
    let token = fs::read_to_string(settings.join("token")).unwrap();
    let login = http(
        addr,
        Request::post("/auth")
            .header(header::HOST, addr.to_string())
            .header(header::ORIGIN, &origin)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(json!({"token": token.trim()}).to_string()))
            .unwrap(),
    )
    .await;
    assert_eq!(login.status(), StatusCode::NO_CONTENT);
    let cookie = login.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap();
    let mut ws = connect(addr, Some(cookie), Some(&origin)).await.unwrap();
    assert_eq!(
        next_t(&mut ws, "hello").await["owner"]["state"],
        "unreachable"
    );
    assert_eq!(
        next_t(&mut ws, "launcher_state").await["state"]["phase"],
        "starting"
    );
    if progress {
        async fn until_frame(
            ws: &mut Ws,
            expected: &str,
            mut matches: impl FnMut(&Value) -> bool,
        ) -> Value {
            crate::common::hang::guard(expected, async {
                loop {
                    let Message::Text(text) = ws.next().await.unwrap().unwrap() else {
                        continue;
                    };
                    let frame: Value = serde_json::from_str(text.as_str()).unwrap();
                    if matches(&frame) {
                        return frame;
                    }
                }
            })
            .await
        }
        fn is_phase(frame: &Value, phase: &str) -> bool {
            frame["t"] == "launcher_state" && frame["state"]["phase"] == phase
        }
        async fn phase_and_clear(ws: &mut Ws, expected: &str) {
            let (mut reached, mut cleared) = (false, false);
            until_frame(ws, expected, |frame| {
                reached |= is_phase(frame, expected);
                cleared |= frame["t"] == "startup_stage" && frame.get("progress").is_none();
                reached && cleared
            })
            .await;
        }
        let first = until_frame(&mut ws, "admitted quick check", |frame| {
            assert_ne!(frame["progress"]["instance_id"], stale["instance_id"]);
            frame["t"] == "startup_stage" && frame.get("progress").is_some()
        })
        .await;
        assert_eq!(first["progress"]["instance_id"], record["instance_id"]);
        assert_eq!(first["progress"]["work"]["done"], 1840);
        gate.0.write_all(b"release\n").unwrap();
        phase_and_clear(&mut ws, "running").await;
        gate.0.write_all(b"abort\n").unwrap();
        until_frame(&mut ws, "exited", |frame| is_phase(frame, "exited")).await;
        put(
            &mut ws,
            json!({"t":"call","id":90,"command":"bridge.studio_exit"}),
        )
        .await;
        assert_eq!(
            next_t(&mut ws, "result").await["response"]["result"]["accepted"],
            true
        );
        assert!(
            crate::common::hang::guard("the bundle server to exit after Quit", child.wait())
                .await
                .unwrap()
                .success()
        );
        return;
    }
    let pid = fs::read_to_string(core.with_file_name("entered")).unwrap();
    put(
        &mut ws,
        json!({"t":"call","id":90,"command":"bridge.studio_exit"}),
    )
    .await;
    // The bridge answers Quit on its own call before the drain stops this socket.
    assert_eq!(
        next_t(&mut ws, "result").await["response"]["result"]["accepted"],
        true
    );
    assert!(child.try_wait().unwrap().is_none());
    assert!(!core.with_file_name("ready").exists());
    assert!(!core.with_file_name("drained").exists());
    assert_eq!(
        fs::read_to_string(core.with_file_name("entered")).unwrap(),
        pid
    );
    assert_eq!(
        http(
            addr,
            Request::get("/healthz")
                .header(header::HOST, addr.to_string())
                .body(Body::empty())
                .unwrap()
        )
        .await
        .status(),
        StatusCode::OK
    );
    gate.0.write_all(b"release\n").unwrap();
    assert!(child.wait().await.unwrap().success());
    assert_eq!(
        fs::read_to_string(core.with_file_name("ready")).unwrap(),
        pid
    );
    assert_eq!(
        fs::read_to_string(core.with_file_name("drained")).unwrap(),
        pid
    );
}

#[tokio::test]
async fn ordinary_bridge_cannot_run_launcher_actions() {
    let (owner, _tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    next_t(&mut ws, "hello").await;
    put(
        &mut ws,
        json!({"t":"call","id":90,"command":"bridge.studio_exit"}),
    )
    .await;
    assert_eq!(
        next_t(&mut ws, "result").await["error"]["code"],
        "not_allowed"
    );
    // The old fire-and-forget launcher exit is not a frame any more.
    put(&mut ws, json!({"t":"launcher","action":"exit"})).await;
    assert_eq!(
        next_t(&mut ws, "error").await["error"]["code"],
        "invalid_frame"
    );
    assert!(!state.cancel.is_cancelled());
    cancel.cancel();
}

#[tokio::test]
async fn desktop_restart_follows_owner_transition_for_each_instance() {
    use shellboy_studio::{
        launcher::{Action, Control, Phase, Request, State},
        server::serve,
    };
    use tokio::sync::{mpsc, watch};
    let (owner, tx) = mock(list_handler);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let mut state = app_state(owner, false, addr);
    let (_diagnostic_tx, diagnostic) = watch::channel(None);
    let (_setup_tx, setup_warning) = watch::channel(None);
    let (send, mut requests) = mpsc::channel(1);
    let (state_tx, lifecycle) = watch::channel(State {
        phase: Phase::External,
        ..State::starting()
    });
    let exit_requested = tokio_util::sync::CancellationToken::new();
    std::sync::Arc::get_mut(&mut state).unwrap().launcher = Some(Control {
        rescue: None,
        exit_requested: exit_requested.clone(),
        setup_warning,
        studio_log: None,
        core_log: None,
        diagnostic,
        requests: send,
        state: lifecycle,
        marker: "test-marker".into(),
        startup_attempt: None,
    });
    let cancel = state.cancel.clone();
    let server = tokio::spawn(serve(listener, state.clone(), fast_poll(), cancel.clone()));
    let origin = format!("http://{addr}");
    assert_eq!(
        status_of(connect(addr, None, Some(&origin)).await.unwrap_err()),
        401
    );
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    assert_eq!(next_t(&mut ws, "hello").await["desktop"], true);
    for instance in ["attached", "spawned"] {
        tx.send(events(instance, "baseline", 1, &[], false))
            .unwrap();
        assert_eq!(
            next_t(&mut ws, "owner").await["owner"]["state"],
            "connected"
        );
        put(&mut ws, json!({"t":"launcher","action":"restart"})).await;
        assert_eq!(
            next_t(&mut ws, "error").await["error"]["code"],
            "invalid_state"
        );
        let maintenance = |id, selected: &str| json!({"t":"call","id":id,"command":"bridge.managed_maintenance","selected_instance":selected,"args":{"action":"vacuum","intent_id":"691dcda4-9322-45bc-a26d-c268a5e09180"}});
        if instance == "attached" {
            put(&mut ws, maintenance(24, instance)).await;
            assert_eq!(
                next_t(&mut ws, "result").await["error"]["code"],
                "invalid_state"
            );
            assert!(requests.try_recv().is_err());
        }
        if instance == "spawned" {
            state_tx.send_replace(State {
                phase: Phase::Running,
                instance_id: Some(instance.to_owned()),
                ..State::starting()
            });
            put(&mut ws, maintenance(25, instance)).await;
            let request =
                crate::common::hang::guard("the maintenance admission request", requests.recv())
                    .await
                    .unwrap();
            let Request::Maintenance {
                intent_id,
                action,
                instance_id,
                admitted,
            } = request
            else {
                panic!("expected maintenance admission")
            };
            assert_eq!(
                action,
                shellboy_studio::launcher::maintenance::MaintenanceAction::Vacuum
            );
            assert_eq!(instance_id, instance);
            assert_eq!(
                intent_id.to_string(),
                "691dcda4-9322-45bc-a26d-c268a5e09180"
            );
            admitted.send(false).unwrap();
            let refused = next_t(&mut ws, "result").await;
            assert_eq!(refused["id"], 25);
            assert_eq!(refused["error"]["code"], "invalid_state");
            put(
                &mut ws,
                json!({"t":"launcher","action":"restart","instance_id":"attached"}),
            )
            .await;
            assert_eq!(
                next_t(&mut ws, "error").await["error"]["code"],
                "invalid_state"
            );
            put(
                &mut ws,
                json!({"t":"launcher","action":"restart","instance_id":instance}),
            )
            .await;
            assert!(matches!(
                crate::common::hang::guard("the restart request for the spawned instance", requests.recv()).await,
                Some(Request::Lifecycle { action: Action::Restart, instance_id: Some(actual) }) if actual == instance
            ));
        }
        state_tx.send_replace(State {
            phase: Phase::Exited,
            ..State::starting()
        });
        tx.send(unreachable_owner()).unwrap();
        let down = next_t(&mut ws, "owner").await;
        assert_eq!(down["owner"], json!({"state":"unreachable"}));
        put(&mut ws, json!({"t":"launcher","action":"restart"})).await;
        assert!(matches!(
            crate::common::hang::guard("the restart request with no instance", requests.recv())
                .await,
            Some(Request::Lifecycle {
                action: Action::Restart,
                instance_id: None
            })
        ));
    }
    put(
        &mut ws,
        json!({"t":"call","id":90,"command":"bridge.studio_exit"}),
    )
    .await;
    assert_eq!(
        next_t(&mut ws, "result").await["response"]["result"]["accepted"],
        true
    );
    crate::common::hang::guard(
        "Quit to request the desktop exit",
        exit_requested.cancelled(),
    )
    .await;
    assert!(
        !cancel.is_cancelled(),
        "Quit must keep the handoff server alive during drain"
    );
    cancel.cancel();
    crate::common::hang::guard("the handoff server to stop after cancel", server)
        .await
        .unwrap()
        .unwrap();
    assert!(cancel.is_cancelled());
}

#[tokio::test]
async fn login_startup_is_unavailable_to_an_authenticated_remote_browser() {
    use shellboy_studio::{
        auth::Auth,
        hub::Hub,
        server::{ServerConfig, Shared, router},
    };
    for disabled in [false, true] {
        let dir = SyntheticDir::new();
        let (owner, _tx) = mock(list_handler);
        let auth = if disabled {
            Auth::disabled()
        } else {
            Auth::new("ab".repeat(32))
        };
        let cookie = if disabled {
            String::new()
        } else {
            format!(
                "{}={}",
                shellboy_studio::auth::cookie_name(8751),
                auth.issue_session().unwrap()
            )
        };
        let app = router(Shared::new(
            owner,
            Hub::new(),
            auth,
            ServerConfig {
                listen: "127.0.0.1:8751".parse().unwrap(),
                extra_hosts: vec!["studio.example.ts.net".into()],
                debug: false,
                data_dir: dir.path().into(),
                config_dir: dir.path().into(),
            },
        ));
        let request = |method, body| {
            Request::builder()
                .method(method)
                .uri("/login-startup")
                .header(header::HOST, "studio.example.ts.net")
                .header(header::ORIGIN, "https://studio.example.ts.net")
                .header(header::COOKIE, &cookie)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(body))
                .unwrap()
        };
        let read = app.clone().oneshot(request("GET", "")).await.unwrap();
        assert_eq!(read.status(), StatusCode::OK);
        assert_eq!(read.headers()[header::CACHE_CONTROL], "no-store");
        let read = axum::body::to_bytes(read.into_body(), 1024).await.unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&read).unwrap(),
            json!({"state":"unavailable", "refused":false})
        );
        let write = app
            .oneshot(request("POST", r#"{"enabled":true}"#))
            .await
            .unwrap();
        assert_eq!(write.status(), StatusCode::FORBIDDEN);
    }
}

#[tokio::test]
async fn desktop_release_preference_results_remain_correlated_when_watch_coalesces() {
    use shellboy_studio::{release_notice, server::router};
    use std::sync::Arc;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (owner, _tx) = mock(list_handler);
    let mut state = app_state(owner, false, addr);
    let preference = tokio::sync::watch::Sender::new(release_notice::State {
        enabled: release_notice::enabled(&state.config.config_dir).unwrap(),
        version: None,
    });
    Arc::get_mut(&mut state).unwrap().release_notice = Some(preference.clone());
    let app = router(state.clone());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let mut held_subscriber = preference.subscribe();
    let (finish_lookup, blocked_lookup) = tokio::sync::oneshot::channel();
    let lookup = tokio::spawn(async move {
        let version = blocked_lookup.await.unwrap();
        preference.send_modify(|snapshot| snapshot.version = Some(version));
    });
    let origin = format!("http://{addr}");
    let cookie = login(addr, &state).await;
    let mut first = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    let mut second = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    for view in [&mut first, &mut second] {
        let frame = next_t(view, "release_notice").await;
        let snapshot = &frame["state"];
        assert_eq!(snapshot["enabled"], true);
        assert!(snapshot["version"].is_null());
    }
    let command = "bridge.release_preference.set";
    // Do not poll the first socket's result or the held watch receiver until the opposing write settles.
    put(
        &mut first,
        json!({"t":"call","id":41,"command":command,"args":{"enabled":false}}),
    )
    .await;
    // Observe Off before submitting the opposing write, so it cannot coalesce here.
    let frame = next_t(&mut second, "release_notice").await;
    assert_eq!(frame["state"]["enabled"], false);
    assert!(frame["state"]["version"].is_null());
    assert!(!release_notice::enabled(&state.config.config_dir).unwrap());
    put(
        &mut second,
        json!({"t":"call","id":42,"command":command,"args":{"enabled":true}}),
    )
    .await;
    let result = next_t(&mut second, "result").await;
    assert_eq!(result["id"], 42);
    assert_eq!(result["response"]["result"]["enabled"], true);
    assert!(release_notice::enabled(&state.config.config_dir).unwrap());
    assert!(held_subscriber.has_changed().unwrap());
    assert!(held_subscriber.borrow_and_update().enabled);
    assert!(!held_subscriber.has_changed().unwrap());
    let result = next_t(&mut first, "result").await;
    assert_eq!(result["id"], 41);
    assert_eq!(result["response"]["result"]["enabled"], false);
    finish_lookup.send("v9.0.0".to_owned()).unwrap();
    for view in [&mut first, &mut second] {
        loop {
            let frame = next_t(view, "release_notice").await;
            let snapshot = &frame["state"];
            if snapshot["version"].is_null() {
                continue;
            }
            assert_eq!(snapshot["enabled"], true);
            assert_eq!(snapshot["version"], "v9.0.0");
            break;
        }
    }
    lookup.await.unwrap();
    server.abort();
    let _ = server.await;
    std::fs::remove_dir_all(state.config.config_dir.parent().unwrap()).unwrap();
}

#[tokio::test]
async fn markdown_image_serves_bounded_raster_for_selected_local_owner() {
    use shellboy_studio::{
        envelope::{OwnerEvent, OwnerState},
        hub::{EventUpdate, connected},
        server::router,
    };
    let dir = SyntheticDir::new();
    std::fs::create_dir(dir.path()).unwrap();
    let path = dir.path().join("plot.png");
    let png = b"\x89PNG\r\n\x1a\n";
    std::fs::write(&path, png).unwrap();
    let encoded: String =
        url::form_urlencoded::byte_serialize(path.to_str().unwrap().as_bytes()).collect();
    let uri = format!("/markdown-image/test-owner/1/{encoded}");
    for local in [false, true] {
        let (owner, _events) = mock_transport(local, |_| {
            panic!("an absolute image needs no owner request")
        });
        let state = app_state(owner, false, "127.0.0.1:8751".parse().unwrap());
        let mut selected = connected(
            Some("test-owner".into()),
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
        let get = |uri: &str, cookie: &str| {
            app.clone().oneshot(
                Request::get(uri)
                    .header(header::HOST, "127.0.0.1:8751")
                    .header(header::COOKIE, cookie)
                    .body(Body::empty())
                    .unwrap(),
            )
        };
        assert_eq!(get(&uri, "").await.unwrap().status(), StatusCode::FORBIDDEN);
        let response = get(&uri, &cookie).await.unwrap();
        if !local {
            assert_eq!(response.status(), StatusCode::FORBIDDEN);
            continue;
        }
        assert_eq!(
            get("/markdown-image/test-owner/1/chart.png", &cookie)
                .await
                .unwrap()
                .status(),
            StatusCode::BAD_REQUEST
        );
        let stale = get(
            &format!("/markdown-image/test-owner/stale/{encoded}"),
            &cookie,
        )
        .await
        .unwrap();
        assert_eq!(stale.status(), StatusCode::CONFLICT);
        assert!(
            axum::body::to_bytes(stale.into_body(), 64)
                .await
                .unwrap()
                .is_empty()
        );
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
        assert_eq!(
            axum::body::to_bytes(response.into_body(), 64)
                .await
                .unwrap()
                .as_ref(),
            png
        );
        std::fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_len(shellboy_protocol::wire_defaults::MAX_FRAME_BYTES as u64 + 1)
            .unwrap();
        assert_eq!(
            get(&uri, &cookie).await.unwrap().status(),
            StatusCode::PAYLOAD_TOO_LARGE
        );
    }
}

#[tokio::test]
async fn size_calls_and_cancellation_reject_unqualified_websocket_requests() {
    use shellboy_studio::{
        auth::Auth,
        hub::Hub,
        server::{ServerConfig, Shared, serve},
    };
    for no_auth in [false, true] {
        let forwarded = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let seen = forwarded.clone();
        let (owner, events_tx) = mock(move |command| match command {
            shellboy::protocol::Command::ThreadList(args) if args.limit == Some(50) => {
                Some(if args.cursor.is_none() {
                    json!({"items":[],"next_cursor":"next"})
                } else {
                    assert_eq!(args.cursor.as_deref(), Some("next"));
                    json!({"items":[]})
                })
            }
            shellboy::protocol::Command::ThreadArchive(args) => {
                assert_eq!(args.thread_ids, ["exact"]);
                seen.lock().unwrap().push(args.descendants);
                Some(json!({"archived":["exact"]}))
            }
            _ => list_handler(command),
        });
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let dir = SyntheticDir::new();
        let state = Shared::new(
            owner.clone(),
            Hub::new(),
            if no_auth {
                Auth::disabled()
            } else {
                Auth::new("ab".repeat(32))
            },
            ServerConfig {
                listen: addr,
                extra_hosts: Vec::new(),
                debug: false,
                data_dir: dir.path().into(),
                config_dir: dir.path().into(),
            },
        );
        let cancel = tokio_util::sync::CancellationToken::new();
        let task = tokio::spawn(serve(listener, state.clone(), fast_poll(), cancel.clone()));
        let cookie = if no_auth {
            None
        } else {
            Some(login(addr, &state).await)
        };
        let mut ws = connect(addr, cookie.as_deref(), Some(&format!("http://{addr}")))
            .await
            .unwrap();
        next_t(&mut ws, "hello").await;
        events_tx
            .send(events("inst1", "ok", 0, &[], false))
            .unwrap();
        next_t(&mut ws, "owner").await;
        for (cursor, next_cursor) in [(None, Some("next")), (Some("next"), None)] {
            let mut args = json!({"archived":"include","order":"created","limit":50});
            if let Some(cursor) = cursor {
                args["cursor"] = json!(cursor);
            }
            put(&mut ws, json!({"t":"call","id":2,"command":"thread.list","selected_instance":"inst1","args":args})).await;
            let frame = next_t(&mut ws, "result").await;
            assert_eq!(frame["response"]["ok"], true);
            assert_eq!(
                frame["response"]["result"]["next_cursor"],
                json!(next_cursor)
            );
        }
        put(&mut ws, json!({"t":"call","id":3,"command":"thread.list","selected_instance":"other","args":{"limit":50}})).await;
        let refused = next_t(&mut ws, "result").await;
        assert_eq!(refused["error"]["code"], "owner_call_failed");
        let pages = owner.other_calls.lock().unwrap().iter().filter(|command|
            matches!(command, shellboy::protocol::Command::ThreadList(args) if args.limit == Some(50))).count();
        assert_eq!(pages, 2);
        for (args, admitted) in [
            (json!({"thread_ids":["exact"]}), true),
            (json!({"thread_ids":["exact","other"]}), false),
            (json!({"thread_ids":["exact"],"descendants":true}), true),
            (json!({"thread_ids":["exact"],"descendants":"yes"}), false),
        ] {
            put(&mut ws, json!({"t":"call","id":4,"command":"thread.archive","selected_instance":"inst1","args":args})).await;
            let frame = next_t(&mut ws, "result").await;
            if admitted {
                assert_eq!(frame["response"]["result"]["archived"], json!(["exact"]));
            } else {
                assert_eq!(frame["error"]["code"], "not_allowed");
            }
        }
        // The flag reaches Core as sent: absent is false, true stays true.
        assert_eq!(*forwarded.lock().unwrap(), [false, true]);
        let id = "inst1.0:691dcda4-9322-45bc-a26d-c268a5e09180";
        for mut request in [
            json!({"command":"thread.size","operation_id":id,"args":{"thread_id":"t"}}),
            json!({"command":"thread.size","operation_id":id,"selected_instance":"other","args":{"thread_id":"t"}}),
            json!({"command":"thread.size","selected_instance":"inst1","args":{"thread_id":"t"}}),
            json!({"command":"bridge.thread_size.stop","selected_instance":"inst1","args":{"operation_id":id}}),
        ] {
            request["t"] = json!("call");
            request["id"] = json!(1);
            put(&mut ws, request).await;
            assert_eq!(
                next_t(&mut ws, "result").await["error"]["code"],
                "not_allowed"
            );
        }
        assert!(
            !owner
                .other_calls
                .lock()
                .unwrap()
                .iter()
                .any(|command| matches!(command.name(), "thread.size" | "operation.cancel"))
        );
        drop(ws);
        cancel.cancel();
        task.await.unwrap().unwrap();
    }
}

#[tokio::test]
async fn every_dispatched_call_settles_under_its_own_id() {
    use shellboy::protocol::Command;
    // A task that ends without publishing stands for any lost bridge call (#392).
    let (owner, _tx) = mock(|command| match command {
        Command::ThreadList(args) if args.limit == Some(7) => panic!("synthetic lost call"),
        other => list_handler(other),
    });
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    next_t(&mut ws, "hello").await;

    // A call frame this bridge cannot decode still answers its caller's ID.
    put(
        &mut ws,
        json!({"t":"call","id":11,"command":"thread.list","args":{},"unknown_field":true}),
    )
    .await;
    let undecodable = next_t(&mut ws, "result").await;
    assert_eq!(undecodable["id"], 11);
    assert_eq!(undecodable["error"]["code"], "invalid_call");

    put(
        &mut ws,
        json!({"t":"call","id":12,"command":"thread.list","args":{"limit":7}}),
    )
    .await;
    let lost = next_t(&mut ws, "result").await;
    assert_eq!(lost["id"], 12);
    assert_eq!(lost["error"]["code"], "call_lost");

    // The session stays usable and ordinary calls still settle with their reply.
    put(
        &mut ws,
        json!({"t":"call","id":13,"command":"thread.list","args":{}}),
    )
    .await;
    let ok = next_t(&mut ws, "result").await;
    assert_eq!(ok["id"], 13);
    assert_eq!(ok["response"]["result"], json!({"items": []}));
    cancel.cancel();
}

// ---- Studio #645: a call that no Core served is the connection's fact, sent before its result ----

/// Every frame up to and including the result of `id`.
async fn frames_until_result(ws: &mut Ws, id: u64) -> Vec<Value> {
    let mut frames = Vec::new();
    loop {
        let frame = next(ws).await;
        let done = frame["t"] == "result" && frame["id"] == id;
        frames.push(frame);
        if done {
            return frames;
        }
    }
}

fn owner_events(frames: &[Value]) -> Vec<&str> {
    frames
        .iter()
        .filter(|frame| frame["t"] == "owner")
        .map(|frame| frame["event"].as_str().unwrap())
        .collect()
}

fn no_core() -> Reply {
    Err(shellboy::protocol::ApiError::new(
        shellboy::protocol::ErrorCode::AppNotRunning,
        "Cannot connect to the owner of this data directory",
    ))
}

/// A tab that watches the list, on a bridge whose events loop has published `inst1`.
async fn connected_list_tab(
    owner: std::sync::Arc<MockOwner>,
    events_tx: &tokio::sync::mpsc::UnboundedSender<EventReply>,
) -> (
    Ws,
    shellboy_studio::server::AppState<MockOwner>,
    tokio_util::sync::CancellationToken,
) {
    let (addr, state, cancel) = start(owner, false).await;
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    next_t(&mut ws, "hello").await;
    put(&mut ws, json!({"t":"watch","thread_ids":[],"list":true})).await;
    events_tx
        .send(events("inst1", "baseline", 1, &[], false))
        .unwrap();
    assert_eq!(next_t(&mut ws, "owner").await["event"], "connected");
    (ws, state, cancel)
}

#[tokio::test]
async fn a_call_no_core_served_after_a_heartbeat_during_its_admission_retry_sends_the_owner_event_first()
 {
    use shellboy::protocol::{ApiError, Command, ErrorCode, Response};
    let attempts = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let seen = attempts.clone();
    let (owner, events_tx) = mock_requests(false, move |request| {
        let Command::ThreadList(args) = &request.command else {
            return None;
        };
        if args.limit != Some(3) {
            return Some(Ok(Response::success(
                request.operation_id.clone(),
                json!({"items":[]}),
            )));
        }
        if seen.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0 {
            Some(Ok(Response::failure(request.operation_id.clone(), ApiError::new(ErrorCode::InvalidState, "busy").details(json!({
                "phase": "admission", "request_may_have_been_applied": false, "retry_after_ms": 250,
            })))))
        } else {
            Some(no_core())
        }
    });
    let (armed, mut retry) = tokio::sync::mpsc::unbounded_channel();
    *owner.retry_wait.lock().unwrap() = Some(armed);
    let (mut ws, state, cancel) = connected_list_tab(owner, &events_tx).await;
    put(&mut ws, json!({"t":"call","id":1,"command":"thread.list","args":{"limit":3},"operation_id":"inst1.0:heartbeat"})).await;
    let (_, _, release) = crate::common::hang::guard("the admission retry", retry.recv())
        .await
        .unwrap();
    // A routine wait succeeds while the call waits to retry: no owner event, only a change.
    events_tx
        .send(events("inst1", "changed", 2, &["t1"], false))
        .unwrap();
    next_t(&mut ws, "changed").await;
    release.send(()).unwrap();
    let frames = frames_until_result(&mut ws, 1).await;
    // The count is taken before each attempt, so the heartbeat before the retry does not make it late.
    // `frames` ends with the result, so the owner event came before it.
    assert_eq!(owner_events(&frames), ["unreachable"]);
    let result = frames.last().unwrap();
    assert_eq!(result["error"]["code"], "owner_call_failed");
    assert_eq!(result["error"]["owner_error"]["code"], "app_not_running");
    assert!(matches!(
        state.hub.owner_state(),
        shellboy_studio::envelope::OwnerState::Unreachable
    ));
    assert_eq!(attempts.load(std::sync::atomic::Ordering::SeqCst), 2);
    cancel.cancel();
}

#[tokio::test]
async fn a_call_to_an_old_selected_instance_that_no_core_served_leaves_the_published_one() {
    use shellboy::protocol::Command;
    let (owner, events_tx) = mock_replies(|command| match command {
        Command::ThreadList(args) if args.limit == Some(3) => Some(no_core()),
        Command::ThreadList(_) => ok_reply(json!({"items":[]})),
        _ => None,
    });
    let (mut ws, state, cancel) = connected_list_tab(owner, &events_tx).await;
    // Core restarted: the events loop has published inst2.
    events_tx
        .send(events("inst2", "baseline", 1, &[], false))
        .unwrap();
    assert_eq!(next_t(&mut ws, "owner").await["event"], "restarted");
    // A call that still selects inst1 finds no Core: that is inst1's absence, not inst2's.
    put(&mut ws, json!({"t":"call","id":1,"command":"thread.list","selected_instance":"inst1","args":{"limit":3}})).await;
    let frames = frames_until_result(&mut ws, 1).await;
    assert!(owner_events(&frames).is_empty(), "{frames:?}");
    assert_eq!(
        frames.last().unwrap()["error"]["owner_error"]["code"],
        "app_not_running"
    );
    assert!(matches!(
        state.hub.owner_state(),
        shellboy_studio::envelope::OwnerState::Connected { info } if info.instance_id.as_deref() == Some("inst2")
    ));
    cancel.cancel();
}

/// Each round: Core goes away, a read finds no Core, then Core is back. The session loop takes a
/// finished task's result either from the channel or from the task-join drain; both go through
/// the pending cut first, so in every round the owner event precedes the result, and the next
/// good wait announces the return once.
#[tokio::test]
async fn in_every_restart_the_owner_event_precedes_the_failed_result_and_the_return_is_announced_once()
 {
    use shellboy::protocol::Command;
    let (owner, events_tx) = mock_replies(|command| match command {
        Command::ThreadList(args) if args.limit == Some(3) => Some(no_core()),
        Command::ThreadList(_) => ok_reply(json!({"items":[]})),
        _ => None,
    });
    let (mut ws, _state, cancel) = connected_list_tab(owner, &events_tx).await;
    for round in 0..16u64 {
        let id = 10 + round;
        put(
            &mut ws,
            json!({"t":"call","id":id,"command":"thread.list","args":{"limit":3}}),
        )
        .await;
        let frames = frames_until_result(&mut ws, id).await;
        assert_eq!(owner_events(&frames), ["unreachable"], "round {round}");
        assert_eq!(
            frames.last().unwrap()["error"]["owner_error"]["code"],
            "app_not_running"
        );
        // Core answers whichever wait is open. The wait the report retired may still take the
        // first answer; it is not a recovery (Studio #645), so the next wait takes the second.
        for _ in 0..2 {
            events_tx
                .send(events("inst1", "baseline", 2 + round, &[], false))
                .unwrap();
        }
        assert_eq!(
            next_t(&mut ws, "owner").await["event"],
            "connected",
            "round {round}"
        );
        // A routine wait after the return: a change, no second owner event.
        events_tx
            .send(events("inst1", "changed", 100 + round, &["t1"], false))
            .unwrap();
        let mut seen = Vec::new();
        loop {
            let frame = next(&mut ws).await;
            if frame["t"] == "changed" {
                break;
            }
            seen.push(frame);
        }
        assert!(owner_events(&seen).is_empty(), "round {round}: {seen:?}");
    }
    cancel.cancel();
}

#[tokio::test]
async fn a_send_no_core_served_is_delivered_unchanged_after_the_owner_event() {
    use shellboy::protocol::Command;
    let (owner, events_tx) = mock_replies(|command| match command {
        Command::MessageSend(_) => Some(no_core()),
        Command::ThreadList(_) => ok_reply(json!({"items":[]})),
        _ => None,
    });
    let (mut ws, _state, cancel) = connected_list_tab(owner, &events_tx).await;
    put(&mut ws, json!({"t":"call","id":1,"command":"message.send","args":{"thread_id":"t1","text":"hello"}})).await;
    let frames = frames_until_result(&mut ws, 1).await;
    assert_eq!(owner_events(&frames), ["unreachable"]);
    // The same definite refusal as before: nothing says the send may have been applied.
    let result = frames.last().unwrap();
    assert!(result["response"].is_null());
    assert_eq!(
        result["error"],
        json!({
            "code": "owner_call_failed",
            "message": "Cannot connect to the owner of this data directory",
            "owner_error": {"code": "app_not_running", "message": "Cannot connect to the owner of this data directory"},
        })
    );
    cancel.cancel();
}

#[tokio::test]
async fn a_refusal_by_a_connected_core_stays_the_readers_failure() {
    use shellboy::protocol::{ApiError, Command, ErrorCode, Response};
    let (owner, events_tx) = mock_requests(false, |request| match &request.command {
        Command::ThreadList(args) if args.limit == Some(3) => Some(Ok(Response::failure(
            request.operation_id.clone(),
            ApiError::new(ErrorCode::InvalidState, "refused by a connected Core"),
        ))),
        Command::ThreadList(_) => Some(Ok(Response::success(
            request.operation_id.clone(),
            json!({"items":[]}),
        ))),
        _ => None,
    });
    let (mut ws, state, cancel) = connected_list_tab(owner, &events_tx).await;
    put(
        &mut ws,
        json!({"t":"call","id":1,"command":"thread.list","args":{"limit":3}}),
    )
    .await;
    let frames = frames_until_result(&mut ws, 1).await;
    assert!(owner_events(&frames).is_empty(), "{frames:?}");
    assert_eq!(
        frames.last().unwrap()["response"]["error"]["code"],
        "invalid_state"
    );
    assert!(matches!(
        state.hub.owner_state(),
        shellboy_studio::envelope::OwnerState::Connected { .. }
    ));
    cancel.cancel();
}
