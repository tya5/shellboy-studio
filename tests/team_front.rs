#![cfg(unix)]

mod common;

use axum::{Router, extract::WebSocketUpgrade, http::StatusCode, routing::get};
use futures_util::{SinkExt, StreamExt};
use serde_json::json;
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{UnixListener, UnixStream},
};
use tokio_tungstenite::{client_async, tungstenite::client::IntoClientRequest};
use tokio_util::sync::CancellationToken;

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let path = std::env::temp_dir().canonicalize().unwrap().join(format!(
            "s221-{}",
            &uuid::Uuid::new_v4().simple().to_string()[..10]
        ));
        fs::create_dir(&path).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o750)).unwrap();
        Self(path)
    }
    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn backend(
    path: &Path,
    marker: &'static str,
    cancel: CancellationToken,
) -> tokio::task::JoinHandle<()> {
    let listener = UnixListener::bind(path).unwrap();
    let app = Router::new()
        .route(
            "/_team/backend-status",
            get(|| async { StatusCode::NO_CONTENT }),
        )
        .route("/", get(move || async move { marker }))
        .route(
            "/ws",
            get(move |ws: WebSocketUpgrade| async move {
                ws.on_upgrade(move |mut socket| async move {
                    socket
                        .send(axum::extract::ws::Message::Text(marker.into()))
                        .await
                        .unwrap();
                    while let Some(Ok(_)) = socket.recv().await {}
                })
            }),
        );
    tokio::spawn(async move {
        axum::serve(listener, app)
            .with_graceful_shutdown(cancel.cancelled_owned())
            .await
            .unwrap()
    })
}

async fn request(path: &Path, identity: Option<&str>) -> String {
    request_path(path, identity, "/").await
}

async fn request_path(path: &Path, identity: Option<&str>, target: &str) -> String {
    let mut stream = UnixStream::connect(path).await.unwrap();
    let identity = identity.map_or(String::new(), |id| format!("X-Team-Identity: {id}\r\n"));
    stream
        .write_all(
            format!(
                "GET {target} HTTP/1.1\r\nHost: studio.example.test\r\n{identity}Connection: close\r\n\r\n"
            )
            .as_bytes(),
        )
        .await
        .unwrap();
    let mut result = String::new();
    stream.read_to_string(&mut result).await.unwrap();
    result
}

async fn socket_ready(path: &Path) {
    tokio::time::timeout(Duration::from_secs(5), async {
        while !path.exists() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn proxy_routes_http_and_streams_and_retires_old_assignments() {
    tokio::time::timeout(Duration::from_secs(15), async {
        let f = Fixture::new();
        let uid = unsafe { libc::geteuid() };
        let (front, a, b, routes, config) = (f.path("front"), f.path("a"), f.path("b"), f.path("routes"), f.path("config"));
        let front_cancel = CancellationToken::new();
        let a_cancel = CancellationToken::new();
        let b_cancel = CancellationToken::new();
        let a_task = backend(&a, "Alice Thread", a_cancel.clone());
        let b_task = backend(&b, "Bob Thread", b_cancel.clone());
        let a_route = json!({"identity":"alice", "backend":{"socket":a,"uid":uid}});
        let b_route = json!({"identity":"bob", "backend":{"socket":b,"uid":uid}});
        fs::write(&routes, json!([a_route,b_route]).to_string()).unwrap();
        fs::write(&config, json!({"listen_socket":front,"public_host":"studio.example.test","gateway_url":"https://gateway.example.test/","trusted_proxy":{"uid":uid,"identity_header":"x-team-identity"},"owner_routes":routes}).to_string()).unwrap();
        let token = front_cancel.clone();
        let task = tokio::spawn(async move { shellboy_studio::team::serve(&config, token).await.unwrap() });
        socket_ready(&front).await;
        let alice = request(&front, Some("alice")).await;
        assert!(alice.contains("Alice Thread") && !alice.contains("Bob Thread"), "{alice}");
        let bob = request(&front, Some("bob")).await;
        assert!(bob.contains("Bob Thread") && !bob.contains("Alice Thread"), "{bob}");
        assert!(request(&front, None).await.starts_with("HTTP/1.1 401"));
        assert!(request(&front, Some("unknown")).await.starts_with("HTTP/1.1 503"));
        let mut upgrade = "ws://studio.example.test/ws".into_client_request().unwrap();
        upgrade.headers_mut().insert("origin", "https://studio.example.test".parse().unwrap());
        upgrade.headers_mut().insert("x-team-identity", "alice".parse().unwrap());
        let (mut ws, _) = client_async(upgrade, UnixStream::connect(&front).await.unwrap()).await.unwrap();
        assert_eq!(ws.next().await.unwrap().unwrap().into_text().unwrap(), "Alice Thread");
        let replacement = f.path("replacement");
        let replacement_route = json!({"identity":"alice", "backend":{"socket":b,"uid":uid}});
        fs::write(&replacement, json!([replacement_route]).to_string()).unwrap();
        fs::rename(&replacement, &routes).unwrap();
        // No intervening HTTP read: the file event itself has to retire the old tunnel.
        let end = ws.next().await;
        assert!(matches!(end, None | Some(Err(tokio_tungstenite::tungstenite::Error::Protocol(tokio_tungstenite::tungstenite::error::ProtocolError::ResetWithoutClosingHandshake)))), "expected EOF from the retired tunnel, got {end:?}");
        // EOF proves retirement, not publication. Reject stale routing even during the transition.
        let routed = loop {
            let response = request(&front, Some("alice")).await;
            let (headers, body) = response.split_once("\r\n\r\n").unwrap();
            // Without the embedded Team entry page the same state is plain text.
            let not_ready = headers.starts_with("HTTP/1.1 503 ")
                && (body == "not_ready" || body.contains("data-entry-state=\"not_ready\""));
            if !not_ready { break response; }
        };
        assert!(routed.contains("Bob Thread") && !routed.contains("Alice Thread"), "{routed}");
        assert!(request(&front, Some("bob")).await.starts_with("HTTP/1.1 503"));
        front_cancel.cancel(); task.await.unwrap();
        a_cancel.cancel(); a_task.await.unwrap();
        b_cancel.cancel(); b_task.await.unwrap();
    }).await.unwrap();
}

#[tokio::test]
async fn invalid_route_config_rejects_startup_without_binding() {
    let f = Fixture::new();
    let front = f.path("front");
    let routes = f.path("routes");
    let config = f.path("config");
    fs::write(&routes, "not JSON").unwrap();
    fs::write(&config, json!({"listen_socket":front,"public_host":"studio.example.test","gateway_url":"https://gateway.example.test/","trusted_proxy":{"uid":0,"identity_header":"x-team-identity"},"owner_routes":routes}).to_string()).unwrap();
    assert!(
        shellboy_studio::team::serve(&config, CancellationToken::new())
            .await
            .is_err()
    );
    assert!(!front.exists());
}

#[tokio::test]
async fn a_socket_peer_with_the_wrong_uid_is_refused_before_http() {
    let f = Fixture::new();
    let uid = unsafe { libc::geteuid() };
    let front = f.path("front");
    let routes = f.path("routes");
    let config = f.path("config");
    fs::write(&routes, "[]").unwrap();
    fs::write(&config, json!({"listen_socket":front,"public_host":"studio.example.test","gateway_url":"https://gateway.example.test/","trusted_proxy":{"uid":uid.wrapping_add(1),"identity_header":"x-team-identity"},"owner_routes":routes}).to_string()).unwrap();
    let cancel = CancellationToken::new();
    let token = cancel.clone();
    let task =
        tokio::spawn(async move { shellboy_studio::team::serve(&config, token).await.unwrap() });
    socket_ready(&front).await;
    let mut peer = UnixStream::connect(&front).await.unwrap();
    let _ = peer
        .write_all(b"GET / HTTP/1.1\r\nHost: studio.example.test\r\nX-Team-Identity: alice\r\n\r\n")
        .await;
    let mut byte = [0];
    let read = tokio::time::timeout(Duration::from_secs(5), peer.read(&mut byte))
        .await
        .unwrap();
    assert!(
        matches!(read, Ok(0) | Err(_)),
        "untrusted peer received HTTP data: {read:?}"
    );
    cancel.cancel();
    task.await.unwrap();
}

#[tokio::test]
async fn backend_maps_owner_startup_loss_and_recovery_without_rebinding() {
    use shellboy::protocol::Command;
    use shellboy_studio::{
        auth::Auth,
        hub::Hub,
        server::{ServerConfig, Shared, serve_team_backend},
    };
    tokio::time::timeout(Duration::from_secs(10), async {
        let f = Fixture::new();
        // SAFETY: geteuid takes no inputs and does not change process state.
        let uid = unsafe { libc::geteuid() };
        let front = f.path("front");
        let backend_path = f.path("backend");
        let routes = f.path("routes");
        let config = f.path("config");
        fs::write(&routes, json!([{ "identity":"alice", "backend":{"socket":backend_path,"uid":uid} }]).to_string()).unwrap();
        fs::write(&config, json!({"listen_socket":front,"public_host":"studio.example.test","gateway_url":"https://gateway.example.test/","trusted_proxy":{"uid":uid,"identity_header":"x-team-identity"},"owner_routes":routes}).to_string()).unwrap();
        let (owner, events) = common::mock(|command| match command {
            Command::ConfigGet(_) => Some(json!({"file":{"valid":true,"present":true,"values":{"notify":{}}}})),
            _ => None,
        });
        let backend = Shared::new(owner, Hub::new(), Auth::disabled(), ServerConfig {
            listen: "127.0.0.1:8751".parse().unwrap(),
            extra_hosts: vec!["studio.example.test".into()],
            debug: false,
            data_dir: f.0.clone(),
            config_dir: f.0.clone(),
        });
        let back_cancel = CancellationToken::new();
        let token = back_cancel.clone();
        let path = backend_path.clone();
        let back_task = tokio::spawn(async move { serve_team_backend(&path, backend, common::fast_poll(), token).await.unwrap() });
        socket_ready(&backend_path).await;
        let front_cancel = CancellationToken::new();
        let token = front_cancel.clone();
        let front_task = tokio::spawn(async move { shellboy_studio::team::serve(&config, token).await.unwrap() });
        socket_ready(&front).await;
        assert!(request(&front, Some("alice")).await.starts_with("HTTP/1.1 503"), "before the first owner reply, the backend is not ready");
        events.send(common::unreachable_owner()).unwrap();
        await_status(&front, 502).await;
        // The Core startup snapshot is a separate fact from the failed IPC call.
        let stage = f.path("startup-stage.json");
        fs::write(&stage, r#""database_migration""#).unwrap();
        events.send(common::unreachable_owner()).unwrap();
        await_status(&front, 503).await;
        fs::remove_file(stage).unwrap();
        events.send(common::unreachable_owner()).unwrap();
        await_status(&front, 502).await;
        events.send(common::events("alice-owner", "baseline", 1, &[], false)).unwrap();
        await_connected(&front, &backend_path).await;
        let mut upgrade = "ws://studio.example.test/ws".into_client_request().unwrap();
        upgrade.headers_mut().insert("origin", "https://studio.example.test".parse().unwrap());
        upgrade.headers_mut().insert("x-team-identity", "alice".parse().unwrap());
        let (mut ws, _) = client_async(upgrade, UnixStream::connect(&front).await.unwrap()).await.unwrap();
        let hello: serde_json::Value = serde_json::from_str(&ws.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
        assert!(hello["owner"]["info"]["capabilities"].as_array().unwrap().contains(&json!("connection.setup")));
        ws.send(tokio_tungstenite::tungstenite::Message::Text(json!({"t":"call","id":1,"command":"config.get","args":{}}).to_string().into())).await.unwrap();
        loop {
            let frame: serde_json::Value = serde_json::from_str(&ws.next().await.unwrap().unwrap().into_text().unwrap()).unwrap();
            if frame["id"] == 1 && frame["t"] == "result" {
                let values = frame["response"]["result"]["file"]["values"].as_object().expect("config values from assigned backend");
                assert!(!values.get("default_model").is_some_and(serde_json::Value::is_string), "no configured default model: {frame}");
                break;
            }
        }
        ws.close(None).await.unwrap();
        drop(ws);
        events.send(common::unreachable_owner()).unwrap();
        await_status(&front, 502).await;
        events.send(common::events("alice-owner-restarted", "baseline", 2, &[], false)).unwrap();
        await_connected(&front, &backend_path).await;
        front_cancel.cancel(); front_task.await.unwrap();
        back_cancel.cancel(); back_task.await.unwrap();
    }).await.unwrap();
}

async fn await_status(front: &Path, expected: u16) {
    // Observe the public response; the fake owner controls transitions, not elapsed time.
    let status = format!("HTTP/1.1 {expected}");
    loop {
        if request(front, Some("alice")).await.starts_with(&status) {
            return;
        }
        tokio::task::yield_now().await;
    }
}

async fn await_connected(front: &Path, backend: &Path) {
    loop {
        if request_path(backend, None, "/_team/backend-status")
            .await
            .starts_with("HTTP/1.1 204")
        {
            break;
        }
        tokio::task::yield_now().await;
    }
    // `cargo test` also works without an embedded web build. Compare against the ordinary
    // backend root (including its missing-bundle response, where applicable).
    let direct = request(backend, None).await;
    let proxied = request(front, Some("alice")).await;
    assert_eq!(proxied.lines().next(), direct.lines().next());
    assert_eq!(
        proxied.split_once("\r\n\r\n").unwrap().1,
        direct.split_once("\r\n\r\n").unwrap().1
    );
}

#[tokio::test]
async fn resolver_admits_then_refuses_the_same_signed_in_member() {
    tokio::time::timeout(Duration::from_secs(15), async {
        let f = Fixture::new();
        let uid = unsafe { libc::geteuid() };
        let (front, owner, resolver, config) = (f.path("front"), f.path("owner"), f.path("lookup"), f.path("config"));
        let front_cancel = CancellationToken::new();
        let owner_cancel = CancellationToken::new();
        let owner_task = backend(&owner, "Assigned owner", owner_cancel.clone());
        let listener = UnixListener::bind(&resolver).unwrap();
        let allow = json!({"backend":{"socket":owner,"uid":uid}}).to_string();
        let oversized_allow = format!("{allow:4097}");
        assert_eq!(oversized_allow.len(), 4097);
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&oversized_allow).unwrap(),
            serde_json::from_str::<serde_json::Value>(&allow).unwrap(),
        );
        let lookup = tokio::spawn(async move {
            for (name, reply) in [
                ("alice", allow.clone()), ("alice", allow.clone()),
                ("alice", r#"{"denied":true}"#.into()), ("bob", allow.clone()),
                ("alice", format!("{}{{}}", allow)),
                ("alice", oversized_allow),
            ] {
                let (mut peer, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                peer.read_to_end(&mut request).await.unwrap();
                assert_eq!(serde_json::from_slice::<serde_json::Value>(&request).unwrap(), json!({"identity":name}));
                let _ = peer.write_all(reply.as_bytes()).await;
            }
        });
        fs::write(&config, json!({"listen_socket":front,"public_host":"studio.example.test","gateway_url":"https://gateway.example.test/","trusted_proxy":{"uid":uid,"identity_header":"x-team-identity"},"owner_resolver":{"socket":resolver,"uid":uid}}).to_string()).unwrap();
        let token = front_cancel.clone();
        let task = tokio::spawn(async move { shellboy_studio::team::serve(&config, token).await.unwrap() });
        socket_ready(&front).await;
        assert!(request(&front, None).await.starts_with("HTTP/1.1 401"));
        assert!(request(&front, Some("alice")).await.contains("Assigned owner"));
        let mut upgrade = "ws://studio.example.test/ws".into_client_request().unwrap();
        upgrade.headers_mut().insert("origin", "https://studio.example.test".parse().unwrap());
        upgrade.headers_mut().insert("x-team-identity", "alice".parse().unwrap());
        let (mut ws, _) = client_async(upgrade, UnixStream::connect(&front).await.unwrap()).await.unwrap();
        assert_eq!(ws.next().await.unwrap().unwrap().into_text().unwrap(), "Assigned owner");
        let denied = request(&front, Some("alice")).await;
        assert!(denied.starts_with("HTTP/1.1 403") && !denied.contains("Assigned owner"));
        ws.send(tokio_tungstenite::tungstenite::Message::Ping(vec![1].into())).await.unwrap();
        assert!(matches!(ws.next().await, Some(Ok(tokio_tungstenite::tungstenite::Message::Pong(payload))) if payload.as_ref() == [1]));
        assert!(request(&front, Some("bob")).await.contains("Assigned owner"));
        for _ in 0..2 {
            let unavailable = request(&front, Some("alice")).await;
            assert!(unavailable.starts_with("HTTP/1.1 503") && !unavailable.contains("Assigned owner"));
        }
        lookup.await.unwrap();
        let down = request(&front, Some("alice")).await;
        assert!(down.starts_with("HTTP/1.1 503") && down.contains("resolver unavailable"));
        drop(ws);
        front_cancel.cancel(); task.await.unwrap();
        owner_cancel.cancel(); owner_task.await.unwrap();
    }).await.unwrap();
}
