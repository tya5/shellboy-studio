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
        let message = tokio::time::timeout(Duration::from_secs(10), ws.next())
            .await
            .expect("frame in time")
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
    let mut ws = connect(addr, Some(&cookie), Some(&origin)).await.unwrap();
    let hello = next(&mut ws).await;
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
    tokio::time::timeout(std::time::Duration::from_secs(5), applied.notified())
        .await
        .unwrap();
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
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(30),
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
    let output = result
        .expect("client witness watchdog")
        .expect("start Node");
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
async fn per_session_bound_replies_busy_and_cancel_frees_a_call() {
    use shellboy_studio::ws_limits::{SESSION_IN_FLIGHT, SESSION_QUEUE};
    let (owner, _tx) = mock(list_handler);
    let (addr, state, cancel) = start(owner.clone(), false).await;
    let cookie = login(addr, &state).await;
    let mut ws = connect(addr, Some(&cookie), Some(&format!("http://{addr}")))
        .await
        .unwrap();
    next_t(&mut ws, "hello").await;
    let limit = (SESSION_IN_FLIGHT + SESSION_QUEUE) as u64;
    // `status` hangs in the mock, so every call stays outstanding.
    for id in 1..=limit {
        put(
            &mut ws,
            json!({"t":"call","id":id,"command":"status","args":{}}),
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
    until("in-flight calls reach the owner", || {
        owner.other_calls.lock().unwrap().len() == SESSION_IN_FLIGHT
    })
    .await;
    // Only the per-session bound lets calls through to the owner at once.
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert_eq!(owner.other_calls.lock().unwrap().len(), SESSION_IN_FLIGHT);
    // Cancelling an in-flight call frees its slot: a queued call then starts.
    put(&mut ws, json!({"t":"cancel","id":1})).await;
    until("a queued call starts", || {
        owner.other_calls.lock().unwrap().len() == SESSION_IN_FLIGHT + 1
    })
    .await;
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
    assert_eq!(on_list["list"], true);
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
        input_through_node_id: None,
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
    let (owner, _tx) = mock(list_handler);
    let state = Shared::new(
        owner,
        Hub::new(),
        Auth::new("ab".repeat(32)),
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
    let response = app
        .clone()
        .oneshot(send("/auth", json!({"token":"ab".repeat(32)}), None))
        .await
        .unwrap();
    let cookie = response.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .to_owned();
    let issued = app
        .clone()
        .oneshot(send(
            "/pairing",
            json!({"host":"mac.tail123.ts.net"}),
            Some(&cookie),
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

#[tokio::test]
async fn no_auth_http_keeps_host_origin_and_disables_pairing_credentials() {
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
                ("/guide-preference", "GET", ""),
                ("/guide-preference", "POST", "{\"enabled\":false}"),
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
                let expected = if path == "/auth-mode" {
                    StatusCode::OK
                } else if disabled && method == "POST" && path.starts_with("/pairing") {
                    StatusCode::CONFLICT
                } else if disabled && method == "GET" {
                    StatusCode::OK
                } else if disabled {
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
                            json!({"hosts": []})
                        }
                    );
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
async fn bundled_server_serves_authenticated_startup_while_core_config_init_is_held() {
    bundled_startup_fixture(false).await;
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn bundled_server_defers_exit_until_the_same_core_is_ready() {
    bundled_startup_fixture(true).await;
}

#[cfg(target_os = "macos")]
async fn bundled_startup_fixture(defer_exit: bool) {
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
    assert!(
        std::process::Command::new("/usr/bin/mkfifo")
            .arg(&fifo)
            .status()
            .unwrap()
            .success()
    );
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
    let preflight = concat!(
        "#!/bin/sh\n",
        "[ \"$3 $4\" = 'config init' ] || exit 91\n",
        "dir=${0%/*}\n",
        ": > \"$dir/entered\"\n",
        "read -r release < \"$dir/release\"\n",
        "exit 7\n",
    );
    let held_core = r#"#!/bin/sh
[ "$3" = 'serve' ] || exit 91
dir=${0%/*}
exec 3< "$dir/release"
stop() {
    printf '%s\n' "$$" >> "$dir/drained"
    [ -f "$dir/ready" ] || exit 94
    printf '%s\n' '{"protocol_version":__PROTOCOL__,"event":"stopped","state":"stopped","ok":true,"instance_id":"fixture-owner"}'
    exit 0
}
trap stop TERM
printf '%s\n' "$$" > "$dir/entered"
read -r release <&3 || exit 92
printf '%s\n' "$$" > "$dir/ready"
printf '%s\n' '{"event":"ready","state":"ready","instance_id":"fixture-owner"}'
read -r abort <&3
exit 93
"#.replace("__PROTOCOL__", &shellboy::protocol::PROTOCOL_VERSION.to_string());
    fs::write(&core, if defer_exit { &held_core } else { preflight }).unwrap();
    let config = root.path().join("config.toml");
    if defer_exit {
        fs::write(&config, "").unwrap();
    }
    fs::set_permissions(&core, fs::Permissions::from_mode(0o700)).unwrap();
    let settings = root
        .path()
        .join("Library/Application Support/shellboy-studio");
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
    let (origin, addr, marker) = tokio::time::timeout(Duration::from_secs(5), async {
        let marker = loop {
            assert!(
                child.try_wait().unwrap().is_none(),
                "bundle server exited before preflight"
            );
            if core.with_file_name("entered").exists() {
                let marker = fs::read(settings.join("running.json")).unwrap();
                break serde_json::from_slice::<Value>(&marker).unwrap();
            }
            tokio::task::yield_now().await;
        };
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
        (origin, addr, marker)
    })
    .await
    .expect("verified HTTP must answer while Core preflight is still held");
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
    if defer_exit {
        let pid = fs::read_to_string(core.with_file_name("entered")).unwrap();
        put(&mut ws, json!({"t":"launcher","action":"exit"})).await;
        // A subsequent rejected action proves the authenticated socket handled Exit first.
        put(&mut ws, json!({"t":"launcher","action":"restart"})).await;
        assert_eq!(
            next_t(&mut ws, "error").await["error"]["code"],
            "invalid_state"
        );
        assert!(child.try_wait().unwrap().is_none());
        assert!(!core.with_file_name("ready").exists());
        assert!(!core.with_file_name("drained").exists());
        assert_eq!(
            fs::read_to_string(core.with_file_name("entered")).unwrap(),
            pid
        );
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(settings.join("running.json")).unwrap())
                .unwrap(),
            marker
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
        assert!(
            tokio::time::timeout(Duration::from_secs(5), child.wait())
                .await
                .unwrap()
                .unwrap()
                .success()
        );
        assert_eq!(
            fs::read_to_string(core.with_file_name("ready")).unwrap(),
            pid
        );
        assert_eq!(
            fs::read_to_string(core.with_file_name("drained")).unwrap(),
            pid
        );
        assert!(
            fs::read_to_string(settings.join("studio.log"))
                .unwrap()
                .contains("Managed Core stop: Clean")
        );
        assert!(!settings.join("running.json").exists());
    } else {
        gate.0.write_all(b"release\n").unwrap();
        assert_eq!(
            next_t(&mut ws, "launcher_state").await["state"]["failure"]["kind"],
            "configuration"
        );
        put(&mut ws, json!({"t":"launcher","action":"exit"})).await;
        assert!(
            tokio::time::timeout(Duration::from_secs(5), child.wait())
                .await
                .unwrap()
                .unwrap()
                .success()
        );
    }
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
    put(&mut ws, json!({"t":"launcher","action":"exit"})).await;
    assert_eq!(
        next_t(&mut ws, "error").await["error"]["code"],
        "not_allowed"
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
        exit_requested: exit_requested.clone(),
        setup_warning,
        studio_log: None,
        core_log: None,
        diagnostic,
        requests: send,
        state: lifecycle,
        marker: "test-marker".into(),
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
        if instance == "spawned" {
            state_tx.send_replace(State {
                phase: Phase::Running,
                instance_id: Some(instance.to_owned()),
                ..State::starting()
            });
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
            assert_eq!(
                tokio::time::timeout(Duration::from_secs(2), requests.recv())
                    .await
                    .unwrap(),
                Some(Request {
                    action: Action::Restart,
                    instance_id: Some(instance.to_owned())
                })
            );
        }
        state_tx.send_replace(State {
            phase: Phase::Exited,
            ..State::starting()
        });
        tx.send(unreachable_owner()).unwrap();
        let down = next_t(&mut ws, "owner").await;
        assert_eq!(down["owner"], json!({"state":"unreachable"}));
        put(&mut ws, json!({"t":"launcher","action":"restart"})).await;
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(2), requests.recv())
                .await
                .unwrap(),
            Some(Request {
                action: Action::Restart,
                instance_id: None
            })
        );
    }
    put(&mut ws, json!({"t":"launcher","action":"exit"})).await;
    tokio::time::timeout(Duration::from_secs(2), exit_requested.cancelled())
        .await
        .unwrap();
    assert!(
        !cancel.is_cancelled(),
        "Quit must keep the handoff server alive during drain"
    );
    cancel.cancel();
    tokio::time::timeout(Duration::from_secs(2), server)
        .await
        .unwrap()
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
