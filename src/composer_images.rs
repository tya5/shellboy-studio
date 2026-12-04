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
    use serde_json::json;

    #[test]
    fn exact_preview_separates_owner_absence_unavailability_and_bad_replies() {
        assert_eq!(
            preview_path(Some(&json!({"items":[]})), "t", "a"),
            Err(StatusCode::NOT_FOUND)
        );
        assert_eq!(preview_path(None, "t", "a"), Err(StatusCode::BAD_GATEWAY));
        let mut reply = json!({"items":[{"attachment_id":"a","thread_id":"t","kind":"image","managed":true,"path":"managed.png"}]});
        assert_eq!(
            preview_path(Some(&reply), "t", "a"),
            Ok(Path::new("managed.png"))
        );
        assert_eq!(
            preview_path(Some(&reply), "other", "a"),
            Err(StatusCode::BAD_GATEWAY)
        );
        reply["items"][0]["unavailable_reason"] = json!("Core reclaimed this image");
        assert_eq!(preview_path(Some(&reply), "t", "a"), Err(StatusCode::GONE));
    }
}
