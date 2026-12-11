use axum::{Router, extract::WebSocketUpgrade, http::StatusCode, routing::get};
use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{UnixListener, UnixStream},
};
use tokio_util::sync::CancellationToken;

pub(super) struct Fixture(pub(super) PathBuf);
impl Fixture {
    pub(super) fn new() -> Self {
        let path = std::env::temp_dir().canonicalize().unwrap().join(format!(
            "s221-{}",
            &uuid::Uuid::new_v4().simple().to_string()[..10]
        ));
        fs::create_dir(&path).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o750)).unwrap();
        Self(path)
    }
    pub(super) fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub(super) fn backend(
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

pub(super) async fn request(path: &Path, identity: Option<&str>) -> String {
    request_path(path, identity, "/").await
}

pub(super) async fn request_path(path: &Path, identity: Option<&str>, target: &str) -> String {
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

pub(super) async fn socket_ready(path: &Path) {
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while !path.exists() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
}
