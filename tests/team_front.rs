#![cfg(unix)]

use axum::{Router, extract::WebSocketUpgrade, http::StatusCode, routing::get};
use futures_util::StreamExt;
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
                    while socket.recv().await.is_some() {}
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
    let mut stream = UnixStream::connect(path).await.unwrap();
    let identity = identity.map_or(String::new(), |id| format!("X-Team-Identity: {id}\r\n"));
    stream
        .write_all(
            format!(
                "GET / HTTP/1.1\r\nHost: studio.example.test\r\n{identity}Connection: close\r\n\r\n"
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
        fs::write(&replacement, json!([b_route]).to_string()).unwrap();
        fs::rename(&replacement, &routes).unwrap();
        assert!(request(&front, Some("alice")).await.starts_with("HTTP/1.1 503"));
        assert!(!matches!(ws.next().await, Some(Ok(message)) if message.is_text()));
        drop(ws);
        b_cancel.cancel(); b_task.await.unwrap();
        fs::remove_file(&b).unwrap();
        assert!(request(&front, Some("bob")).await.starts_with("HTTP/1.1 502"));
        let b_cancel = CancellationToken::new();
        let b_task = backend(&b, "Bob Thread", b_cancel.clone());
        assert!(request(&front, Some("bob")).await.contains("Bob Thread"));
        front_cancel.cancel(); task.await.unwrap();
        a_cancel.cancel(); a_task.await.unwrap();
        b_cancel.cancel(); b_task.await.unwrap();
    }).await.unwrap();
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
