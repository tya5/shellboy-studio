//! Browser composer admission for Core-managed attachments and image previews. Studio writes no attachment files.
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
    state.launcher.is_some()
        && state.rescue_thread.is_none()
        && state.owner.is_local_ipc()
        && matches!(state.hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some(instance))
}

pub(crate) fn uuid(id: &str) -> bool {
    Uuid::parse_str(id).is_ok_and(|value| value.hyphenated().to_string() == id)
}

struct PreviewFormat {
    suffix: &'static str,
    mime: &'static str,
    signature: fn(&[u8; 12]) -> bool,
}

const PREVIEW_FORMATS: &[PreviewFormat] = &[
    PreviewFormat {
        suffix: "png",
        mime: "image/png",
        signature: |prefix| prefix.starts_with(b"\x89PNG\r\n\x1a\n"),
    },
    PreviewFormat {
        suffix: "jpg",
        mime: "image/jpeg",
        signature: |prefix| prefix.starts_with(&[0xff, 0xd8, 0xff]),
    },
    PreviewFormat {
        suffix: "gif",
        mime: "image/gif",
        signature: |prefix| prefix.starts_with(b"GIF87a") || prefix.starts_with(b"GIF89a"),
    },
    PreviewFormat {
        suffix: "webp",
        mime: "image/webp",
        signature: |prefix| prefix.starts_with(b"RIFF") && &prefix[8..12] == b"WEBP",
    },
];

/// A Core managed image leaf is `<managed_file id>.<extension>`. Returns that managed
/// file ID and the format. The managed file ID is Core's storage name; it is not the
/// attachment ID that Core assigns when a message saves the image.
fn managed_image(path: &Path) -> Option<(&str, &'static PreviewFormat)> {
    let (stem, suffix) = path.file_name()?.to_str()?.rsplit_once('.')?;
    if !uuid(stem) {
        return None;
    }
    let format = PREVIEW_FORMATS
        .iter()
        .find(|format| format.suffix == suffix)?;
    Some((stem, format))
}

fn managed_name(path: &Path, id: &str, kind: &str) -> bool {
    match kind {
        // A draft attachment is the managed file Core's upload returned, so its ID names the file.
        "image" => managed_image(path).is_some_and(|(managed, _)| managed == id),
        // Core's attachment upload owns filename validation; the bridge binds the managed ID.
        "file" if uuid(id) => path
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(|name| name.strip_prefix(id)?.strip_prefix("--"))
            .is_some_and(|name| !name.is_empty()),
        _ => false,
    }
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
                && matches!(item.kind.as_str(), "image" | "file")
                && item.state == "ready"
                && item.position.is_some()
        })
}

pub(crate) fn submit_paths(args: &DraftSubmitArgs, root: &Path) -> bool {
    args.draft.attachments.iter().all(|item| {
        managed_name(&item.path, &item.id, &item.kind) && managed_file(root, &item.path).is_some()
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

/// Resolves a Core-reported path to a managed clipboard file by identity, not spelling.
/// Core canonicalizes its data dir (a `\\?\` prefix on Windows), so both sides are resolved
/// with the same `fs::canonicalize` before comparing. A path that does not resolve is refused.
fn managed_file(root: &Path, path: &Path) -> Option<PathBuf> {
    let clipboard = fs::canonicalize(root.join("managed").join("clipboard")).ok()?;
    // The named leaf itself must be an ordinary file, never a link that resolves elsewhere.
    let leaf = path.file_name()?;
    if !fs::symlink_metadata(path).is_ok_and(|m| ordinary(&m) && m.is_file()) {
        return None;
    }
    let resolved = fs::canonicalize(path).ok()?;
    (resolved.parent() == Some(clipboard.as_path())
        && resolved.file_name() == Some(leaf)
        && fs::symlink_metadata(&clipboard).is_ok_and(|m| ordinary(&m) && m.is_dir())
        && fs::symlink_metadata(&resolved).is_ok_and(|m| ordinary(&m) && m.is_file()))
    .then_some(resolved)
}

pub(crate) async fn preview<O: Owner>(
    State(state): State<AppState<O>>,
    RoutePath((instance, thread, attachment)): RoutePath<(String, String, String)>,
    headers: HeaderMap,
) -> Response {
    let read = async {
        if !crate::server::authorized(&state, &headers) {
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
        // Core's exact row binds this attachment to its managed path. A saved attachment has
        // its own ID, so the leaf names the managed file, never the attachment.
        let path = preview_path(reply.result.as_ref(), &thread, &attachment)?;
        let root = &state.config.data_dir;
        let (_, format) = managed_image(path).ok_or(StatusCode::BAD_GATEWAY)?;
        let path = managed_file(root, path).ok_or(StatusCode::BAD_GATEWAY)?;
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
        let mut prefix = [0; 12];
        file.read_exact(&mut prefix)
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?;
        if !(format.signature)(&prefix) {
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
                (header::CONTENT_TYPE, format.mime),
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
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};
    use tokio::sync::{mpsc, watch};
    use tokio_util::sync::CancellationToken;
    use tower::ServiceExt;

    const INSTANCE: &str = "selected-core";
    const THREAD: &str = "selected-thread";
    const ATTACHMENT: &str = "8dffbb55-2235-4dc5-a218-a74662208f35";
    // Core stores a saved image under its managed_file ID, which differs from the attachment ID.
    const MANAGED: &str = "3f0c2a8e-5b7d-4e61-9a2f-0d4c6b8e1a57";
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

    #[test]
    fn draft_submit_binds_the_managed_file_to_its_id() {
        let file = format!("{ATTACHMENT}--notes.txt");
        assert!(managed_name(Path::new(&file), ATTACHMENT, "file"));
        assert!(!managed_name(Path::new(&file), ATTACHMENT, "image"));
        let image = format!("{ATTACHMENT}.png");
        assert!(managed_name(Path::new(&image), ATTACHMENT, "image"));
        assert!(!managed_name(Path::new(&image), MANAGED, "image"));
        assert!(!managed_name(
            Path::new(&file),
            "00000000-0000-4000-8000-000000000000",
            "file"
        ));
    }

    fn submission(path: &Path, id: &str) -> DraftSubmitArgs {
        let command: Command = serde_json::from_value(json!({"command":"draft.submit","args":{
            "thread_id":THREAD,"create":{},"deliver":"next","draft":{
                "draft_id":Uuid::new_v4().to_string(),"revision":0,"text":"\u{fffc}","cursor":3,
                "attachments":[{"id":id,"path":path,"kind":"image","state":"ready","position":0}],
                "folds":[],"literal_paste":false}}}))
        .unwrap();
        let Command::DraftSubmit(args) = command else {
            unreachable!()
        };
        assert!(submit_scope(&args));
        *args
    }

    /// A data dir with one managed clipboard image, as Core's upload leaves it.
    fn clipboard_image(name: &str) -> (TestDirectory, PathBuf) {
        let root = std::env::temp_dir().join(format!("studio-{name}-{}", Uuid::new_v4()));
        let clipboard = root.join("managed").join("clipboard");
        fs::create_dir_all(&clipboard).unwrap();
        let image = clipboard.join(format!("{MANAGED}.png"));
        fs::write(&image, b"\x89PNG\r\n\x1a\n....").unwrap();
        (TestDirectory(root), image)
    }

    #[test]
    fn draft_submit_compares_file_identity_not_spelling() {
        let (dir, image) = clipboard_image("submit");
        let root = dir.0.as_path();
        // Core canonicalizes its data dir and reports that spelling; Studio's config may not.
        let reported = fs::canonicalize(&image).unwrap();
        assert!(submit_paths(&submission(&reported, MANAGED), root));
        assert!(submit_paths(&submission(&image, MANAGED), root));
        // A non-canonical data dir spelling still names the same folder.
        let dotted = root.join("managed").join("..");
        assert!(submit_paths(&submission(&reported, MANAGED), &dotted));

        // Outside the clipboard folder, `..` escapes, and paths that do not resolve are refused.
        let outside = root.join(format!("{MANAGED}.png"));
        fs::write(&outside, b"png").unwrap();
        let sibling = root.join("managed").join(format!("{MANAGED}.png"));
        fs::write(&sibling, b"png").unwrap();
        let escape = image
            .parent()
            .unwrap()
            .join("..")
            .join(format!("{MANAGED}.png"));
        let missing = image.with_file_name(format!("{ATTACHMENT}.png"));
        for refused in [&outside, &sibling, &escape, &missing] {
            assert!(
                !submit_paths(&submission(refused, MANAGED), root),
                "{refused:?}"
            );
        }
        // The ID still binds the managed file name.
        assert!(!submit_paths(&submission(&reported, ATTACHMENT), root));
    }

    #[cfg(unix)]
    #[test]
    fn draft_submit_accepts_a_symlinked_data_dir_but_not_a_linked_leaf() {
        let (dir, image) = clipboard_image("linked");
        let link = dir.0.with_extension("link");
        std::os::unix::fs::symlink(&dir.0, &link).unwrap();
        let _link = TestDirectory(link.clone());
        let reported = fs::canonicalize(&image).unwrap();
        assert!(submit_paths(&submission(&reported, MANAGED), &link));
        // A link inside the clipboard folder that resolves to another file is not that file.
        let outside = dir.0.join("outside.png");
        fs::write(&outside, b"png").unwrap();
        let named = image.with_file_name(format!("{ATTACHMENT}.png"));
        std::os::unix::fs::symlink(&outside, &named).unwrap();
        assert!(!submit_paths(&submission(&named, ATTACHMENT), &link));
    }

    #[cfg(windows)]
    #[test]
    fn draft_submit_accepts_the_verbatim_path_core_reports() {
        let (dir, image) = clipboard_image("verbatim");
        // Core reports `\\?\C:\...` from its canonicalized data dir (#525).
        let reported = fs::canonicalize(&image).unwrap();
        assert!(reported.to_str().unwrap().starts_with(r"\\?\"));
        assert!(!dir.0.to_str().unwrap().starts_with(r"\\?\"));
        assert!(submit_paths(&submission(&reported, MANAGED), &dir.0));
    }

    #[tokio::test]
    async fn authenticated_preview_serves_bytes_and_separates_absence_from_retry() {
        // The data dir keeps the platform's temp spelling (on macOS `/var` links to
        // `/private/var`); the bridge must compare identity, not spelling (#525).
        let root = std::env::temp_dir().join(format!("studio-preview-{}", Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let _directory = TestDirectory(root.clone());
        let root_dir = root.clone();
        let path = root
            .join("managed")
            .join("clipboard")
            .join(format!("{MANAGED}.png"));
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
        for (extension, media, bytes) in [
            ("png", "image/png", png.as_slice()),
            ("jpg", "image/jpeg", b"\xff\xd8\xff........."),
            ("gif", "image/gif", b"GIF89a......"),
            ("webp", "image/webp", b"RIFF....WEBP"),
        ] {
            let image = path.with_extension(extension);
            fs::write(&image, bytes).unwrap();
            let mut item = ready.clone();
            item["items"][0]["path"] = json!(image);
            *owner.0.lock().unwrap() = Ok(item);
            let response = preview(true).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(response.headers()[header::CONTENT_TYPE], media);
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
            assert_eq!(
                axum::body::to_bytes(response.into_body(), 4096)
                    .await
                    .unwrap()
                    .as_ref(),
                bytes
            );
        }
        // Core's row, not the leaf, binds the attachment: the bridge still refuses anything that
        // is not a managed image in the managed clipboard directory.
        let unnamed = path.with_file_name("notes.png");
        let outside = root_dir.join(format!("{MANAGED}.png"));
        for refused in [&unnamed, &outside] {
            fs::write(refused, &png).unwrap();
            let mut item = ready.clone();
            item["items"][0]["path"] = json!(refused);
            *owner.0.lock().unwrap() = Ok(item);
            assert_eq!(
                preview(true).await.unwrap().status(),
                StatusCode::BAD_GATEWAY
            );
        }
        let wrong_signature = path.with_extension("jpg");
        fs::write(&wrong_signature, &png).unwrap();
        let mut item = ready.clone();
        item["items"][0]["path"] = json!(wrong_signature);
        *owner.0.lock().unwrap() = Ok(item);
        assert_eq!(
            preview(true).await.unwrap().status(),
            StatusCode::BAD_GATEWAY
        );
        let file = path.with_file_name(format!("{ATTACHMENT}--notes.jpg"));
        fs::write(&file, &png).unwrap();
        let mut item = ready.clone();
        item["items"][0]["path"] = json!(file);
        item["items"][0]["kind"] = json!("file");
        *owner.0.lock().unwrap() = Ok(item);
        assert_eq!(preview(true).await.unwrap().status(), StatusCode::NOT_FOUND);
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
        assert_eq!(preview(true).await.unwrap().status(), StatusCode::OK);
        cancel.cancel();
    }
}
