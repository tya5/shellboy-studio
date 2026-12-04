//! Browser composer admission for Core-managed images. Studio writes no image files.
use crate::{envelope::OwnerState, owner::Owner, server::AppState};
use axum::{
    body::{Body, Bytes},
    extract::{Path as RoutePath, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use futures_util::StreamExt;
use shellboy::protocol::{AttachmentListArgs, Command, DraftSubmitArgs, PROTOCOL_VERSION};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tokio::io::AsyncReadExt;
use uuid::Uuid;

pub(crate) fn desktop_owner<O: Owner>(state: &AppState<O>, instance: &str) -> bool {
    !state.auth.is_disabled()
        && state.launcher.is_some()
        && state.rescue_thread.is_none()
        && state.owner.is_local_ipc()
        && matches!(state.hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some(instance))
}

pub(crate) fn uuid(id: &str) -> bool {
    Uuid::parse_str(id).is_ok_and(|value| value.hyphenated().to_string() == id)
}

fn managed_path(root: &Path, id: &str) -> Option<PathBuf> {
    uuid(id).then(|| {
        root.join("managed")
            .join("clipboard")
            .join(format!("{id}.png"))
    })
}

pub(crate) fn submit_scope(args: &DraftSubmitArgs) -> bool {
    args.thread_id
        .as_ref()
        .is_some_and(|thread| !thread.is_empty())
        && args.expected_thread_revision.is_none()
        && args.expected_source_message.is_none()
        && args.create.agents.is_none()
        && args.create.connection.is_none()
        && args.create.cwd.is_none()
        && args.create.model.is_none()
        && args.create.effort.is_none()
        && args.create.parent_thread_id.is_none()
        && uuid(&args.draft.draft_id)
        && args.draft.edit.is_none()
        && args.draft.folds.is_empty()
        && !args.draft.attachments.is_empty()
        && args.draft.attachments.iter().all(|item| {
            uuid(&item.id)
                && item.kind == "image"
                && item.state == "ready"
                && item.position.is_some()
        })
}

pub(crate) fn submit_paths(args: &DraftSubmitArgs, root: &Path) -> bool {
    args.draft.attachments.iter().all(|item| {
        managed_path(root, &item.id).as_deref() == Some(item.path.as_path())
            && safe_path(root, &item.path)
    })
}

fn ordinary(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    !meta.is_symlink()
}

fn safe_path(root: &Path, path: &Path) -> bool {
    let managed = root.join("managed");
    [root, managed.as_path(), managed.join("clipboard").as_path()]
        .into_iter()
        .all(|dir| fs::symlink_metadata(dir).is_ok_and(|m| ordinary(&m) && m.is_dir()))
        && fs::symlink_metadata(path).is_ok_and(|m| ordinary(&m) && m.is_file())
}

pub(crate) async fn preview<O: Owner>(
    State(state): State<AppState<O>>,
    RoutePath((instance, thread, attachment)): RoutePath<(String, String, String)>,
    headers: HeaderMap,
) -> Response {
    let read = async {
        if state.auth.is_disabled() || !crate::server::authorized(&state, &headers) {
            return Err(StatusCode::FORBIDDEN);
        }
        if !uuid(&attachment) || thread.is_empty() {
            return Err(StatusCode::BAD_REQUEST);
        }
        if !desktop_owner(&state, &instance) {
            return Err(StatusCode::SERVICE_UNAVAILABLE);
        }
        let reply = {
            let _permit = state
                .global
                .try_acquire()
                .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
            tokio::time::timeout(
                std::time::Duration::from_secs(10),
                state.owner.call_selected(
                    &instance,
                    Command::AttachmentList(AttachmentListArgs {
                        attachment_ids: Some(vec![attachment.clone()]),
                        thread_id: Some(thread.clone()),
                        limit: 1,
                        cursor: None,
                    }),
                    None,
                    None,
                ),
            )
            .await
            .map_err(|_| StatusCode::GATEWAY_TIMEOUT)?
            .map_err(|_| StatusCode::BAD_GATEWAY)?
        };
        if reply.protocol_version != PROTOCOL_VERSION {
            return Err(StatusCode::BAD_GATEWAY);
        }
        if !reply.ok {
            return Err(
                if reply.error.is_some_and(|error| {
                    error.code == shellboy::protocol::ErrorCode::ThreadNotFound
                }) {
                    StatusCode::NOT_FOUND
                } else {
                    StatusCode::BAD_GATEWAY
                },
            );
        }
        let path = preview_path(reply.result.as_ref(), &thread, &attachment)?;
        let name = path
            .file_stem()
            .and_then(|name| name.to_str())
            .ok_or(StatusCode::BAD_GATEWAY)?;
        let root = &state.config.data_dir;
        if managed_path(root, name).as_deref() != Some(path) || !safe_path(root, path) {
            return Err(StatusCode::BAD_GATEWAY);
        }
        let mut open = tokio::fs::OpenOptions::new();
        open.read(true);
        #[cfg(unix)]
        open.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        #[cfg(windows)]
        open.custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT);
        let file = open.open(path).await.map_err(|_| StatusCode::BAD_GATEWAY)?;
        let meta = file.metadata().await.map_err(|_| StatusCode::BAD_GATEWAY)?;
        if !ordinary(&meta) || !meta.is_file() {
            return Err(StatusCode::BAD_GATEWAY);
        }
        let mut file = file.take(meta.len());
        let mut prefix = [0; 8];
        file.read_exact(&mut prefix)
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?;
        if prefix != *b"\x89PNG\r\n\x1a\n" {
            return Err(StatusCode::BAD_GATEWAY);
        }
        let body = Body::from_stream(
            futures_util::stream::once(async move {
                Ok::<_, io::Error>(Bytes::copy_from_slice(&prefix))
            })
            .chain(futures_util::stream::try_unfold(
                file,
                |mut file| async move {
                    let mut chunk = vec![0; 16 * 1024];
                    let size = file.read(&mut chunk).await?;
                    if size == 0 {
                        return if file.limit() == 0 {
                            Ok(None)
                        } else {
                            Err(io::ErrorKind::UnexpectedEof.into())
                        };
                    }
                    chunk.truncate(size);
                    Ok(Some((Bytes::from(chunk), file)))
                },
            )),
        );
        Ok((
            [
                (header::CONTENT_TYPE, "image/png"),
                (header::CACHE_CONTROL, "no-store"),
                (
                    header::HeaderName::from_static("x-content-type-options"),
                    "nosniff",
                ),
            ],
            body,
        )
            .into_response())
    };
    read.await.unwrap_or_else(IntoResponse::into_response)
}

// Only an exact, well-formed Core reply can establish absence or unavailability.
fn preview_path<'a>(
    value: Option<&'a serde_json::Value>,
    thread: &str,
    attachment: &str,
) -> Result<&'a Path, StatusCode> {
    let bad = StatusCode::BAD_GATEWAY;
    let items = value
        .and_then(|v| v.get("items"))
        .and_then(|v| v.as_array())
        .ok_or(bad)?;
    let row = match items.as_slice() {
        [] => return Err(StatusCode::NOT_FOUND),
        [row] => row,
        _ => return Err(bad),
    };
    if row.get("attachment_id").and_then(|id| id.as_str()) != Some(attachment)
        || row.get("thread_id").and_then(|id| id.as_str()) != Some(thread)
    {
        return Err(bad);
    }
    if row
        .get("kind")
        .and_then(|value| value.as_str())
        .ok_or(bad)?
        != "image"
        || !row
            .get("managed")
            .and_then(|value| value.as_bool())
            .ok_or(bad)?
    {
        return Err(StatusCode::NOT_FOUND);
    }
    if let Some(reason) = row
        .get("unavailable_reason")
        .filter(|reason| !reason.is_null())
    {
        reason.as_str().ok_or(bad)?;
        return Err(StatusCode::GONE);
    }
    row.get("path")
        .and_then(|value| value.as_str())
        .map(Path::new)
        .ok_or(bad)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        auth::Auth,
        envelope::OwnerEvent,
        hub::{self, EventUpdate, Hub},
        launcher::{Control, State},
        server::{ServerConfig, Shared, router},
    };
    use axum::http::Request;
    use base64::{Engine, engine::general_purpose::STANDARD};
    use serde_json::{Value, json};
    use shellboy::protocol::{ApiError, ErrorCode, Origin, Response as OwnerResponse};
    use std::sync::{Arc, Mutex};
    use tokio::sync::{mpsc, watch};
    use tokio_util::sync::CancellationToken;
    use tower::ServiceExt;

    const INSTANCE: &str = "selected-core";
    const THREAD: &str = "selected-thread";
    const ATTACHMENT: &str = "8dffbb55-2235-4dc5-a218-a74662208f35";
    const HOST: &str = "127.0.0.1:8751";

    struct PreviewOwner(Mutex<Result<Value, ApiError>>);

    struct TestDirectory(PathBuf);

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    impl Owner for PreviewOwner {
        fn is_local_ipc(&self) -> bool {
            true
        }

        async fn call_selected(
            &self,
            instance: &str,
            command: Command,
            operation_id: Option<String>,
            announce: Option<&mut (dyn FnMut(&str) + Send)>,
        ) -> Result<OwnerResponse<Value>, ApiError> {
            assert_eq!(instance, INSTANCE);
            assert!(operation_id.is_none() && announce.is_none());
            let Command::AttachmentList(args) = command else {
                panic!("preview must use an exact attachment lookup");
            };
            assert_eq!(args.thread_id.as_deref(), Some(THREAD));
            assert_eq!(args.attachment_ids, Some(vec![ATTACHMENT.into()]));
            assert_eq!(args.limit, 1);
            assert!(args.cursor.is_none());
            self.0
                .lock()
                .unwrap()
                .clone()
                .map(|result| OwnerResponse::success("preview", result))
        }

        async fn call(
            &self,
            _: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Result<OwnerResponse<Value>, ApiError> {
            panic!("preview must call the selected owner");
        }
    }

    #[tokio::test]
    async fn authenticated_preview_serves_bytes_and_separates_absence_from_retry() {
        let root = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("studio-preview-{}", Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let _directory = TestDirectory(root.clone());
        let path = managed_path(&root, ATTACHMENT).unwrap();
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let png = STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP476DwHwAGAAJfNM1AwAAAAABJRU5ErkJggg==").unwrap();
        fs::write(&path, &png).unwrap();
        let ready = json!({"items":[{"attachment_id":ATTACHMENT,"thread_id":THREAD,"kind":"image","managed":true,"path":path}]});
        let owner = Arc::new(PreviewOwner(Mutex::new(Ok(ready.clone()))));
        let hub = Hub::new();
        hub.apply_events(
            Some((
                hub::connected(
                    Some(INSTANCE.into()),
                    shellboy::protocol::PROTOCOL_VERSION,
                    None,
                ),
                OwnerEvent::Connected,
            )),
            [],
            None,
            vec![],
            EventUpdate::default(),
        );
        let mut state = Shared::new(
            owner.clone(),
            hub,
            Auth::new("fixture-token".into()),
            ServerConfig {
                listen: HOST.parse().unwrap(),
                extra_hosts: Vec::new(),
                debug: false,
                data_dir: root.clone(),
                config_dir: root,
            },
        );
        let (_lifecycle, lifecycle) = watch::channel(State::starting());
        let (_diagnostic, diagnostic) = watch::channel(None);
        let (_warning, setup_warning) = watch::channel(None);
        let (requests, _requests) = mpsc::channel(1);
        Arc::get_mut(&mut state).unwrap().launcher = Some(Control {
            state: lifecycle,
            diagnostic,
            setup_warning,
            requests,
            rescue: None,
            exit_requested: CancellationToken::new(),
            marker: "test-preview".into(),
            startup_attempt: None,
            studio_log: None,
            core_log: None,
        });
        let cancel = state.cancel.clone();
        let app = router(state);
        let login = app
            .clone()
            .oneshot(
                Request::post("/auth")
                    .header(header::HOST, HOST)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(r#"{"token":"fixture-token"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(login.status(), StatusCode::NO_CONTENT);
        let cookie = login.headers()[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap();
        let preview = |authenticated| {
            let mut request = Request::get(format!(
                "/composer-image-preview/{INSTANCE}/{THREAD}/{ATTACHMENT}"
            ))
            .header(header::HOST, HOST);
            if authenticated {
                request = request.header(header::COOKIE, cookie);
            }
            app.clone().oneshot(request.body(Body::empty()).unwrap())
        };
        assert_eq!(
            preview(false).await.unwrap().status(),
            StatusCode::FORBIDDEN
        );
        let assert_bytes = |response: Response| async {
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
            assert_eq!(
                axum::body::to_bytes(response.into_body(), 4096)
                    .await
                    .unwrap()
                    .as_ref(),
                png.as_slice()
            );
        };
        assert_bytes(preview(true).await.unwrap()).await;
        *owner.0.lock().unwrap() = Ok(json!({"items":[]}));
        assert_eq!(preview(true).await.unwrap().status(), StatusCode::NOT_FOUND);
        let mut unavailable = ready.clone();
        unavailable["items"][0]["unavailable_reason"] = json!("Core reclaimed this image");
        *owner.0.lock().unwrap() = Ok(unavailable);
        assert_eq!(preview(true).await.unwrap().status(), StatusCode::GONE);
        *owner.0.lock().unwrap() = Err(ApiError::new(
            ErrorCode::IoFailed,
            "temporary preview read failure",
        ));
        assert_eq!(
            preview(true).await.unwrap().status(),
            StatusCode::BAD_GATEWAY
        );
        *owner.0.lock().unwrap() = Ok(ready);
        assert_bytes(preview(true).await.unwrap()).await;
        cancel.cancel();
    }
}
