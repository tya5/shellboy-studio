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
        if !desktop_owner(&state, &instance)
            || !crate::server::authorized(&state, &headers)
            || !uuid(&attachment)
        {
            return None;
        }
        let _permit = state.global.try_acquire().ok()?;
        let reply = tokio::time::timeout(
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
        .ok()?
        .ok()?;
        if !reply.ok || reply.protocol_version != PROTOCOL_VERSION {
            return None;
        }
        let value = reply.result?;
        let [row] = value.get("items")?.as_array()?.as_slice() else {
            return None;
        };
        if row.get("attachment_id")?.as_str()? != attachment
            || row.get("thread_id")?.as_str()? != thread
            || row.get("kind")?.as_str()? != "image"
            || !row.get("managed")?.as_bool()?
        {
            return None;
        }
        let path = Path::new(row.get("path")?.as_str()?);
        let name = path.file_stem()?.to_str()?;
        let root = &state.config.data_dir;
        if managed_path(root, name)?.as_path() != path || !safe_path(root, path) {
            return None;
        }
        let mut open = tokio::fs::OpenOptions::new();
        open.read(true);
        #[cfg(unix)]
        open.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        #[cfg(windows)]
        open.custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT);
        let file = open.open(path).await.ok()?;
        let meta = file.metadata().await.ok()?;
        if !ordinary(&meta) || !meta.is_file() {
            return None;
        }
        let mut file = file.take(meta.len());
        let mut prefix = [0; 8];
        file.read_exact(&mut prefix).await.ok()?;
        if prefix != *b"\x89PNG\r\n\x1a\n" {
            return None;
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
                        return Ok::<_, io::Error>(None);
                    }
                    chunk.truncate(size);
                    Ok(Some((Bytes::from(chunk), file)))
                },
            )),
        );
        Some(
            (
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
                .into_response(),
        )
    };
    read.await
        .unwrap_or_else(|| StatusCode::NOT_FOUND.into_response())
}
