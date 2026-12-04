//! One streamed image per request, followed by one selected-owner Add. No client path enters IPC.
use crate::{envelope::OwnerState, owner::Owner, server::AppState};
use axum::{
    Json,
    body::Body,
    extract::{Path as RoutePath, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use futures_util::StreamExt;
use serde::Serialize;
use shellboy::protocol::{
    AttachmentAddArgs, AttachmentKind, Command, ConfigGetArgs, PROTOCOL_VERSION,
};
use std::{
    fs,
    io::{self, ErrorKind},
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::{io::AsyncWriteExt, sync::Mutex};
use uuid::Uuid;

// The desktop launcher owns this root and already excludes a second desktop server.
// Serialize publication and confirmed removal; a second upload is refused, not queued.
pub(crate) static IMAGE_FILES: Mutex<()> = Mutex::const_new(());
const UPLOAD_TIME: Duration = Duration::from_secs(120);

#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum Outcome {
    Accepted,
    Refused { reason: String },
    Unconfirmed { reason: String },
}

fn refused(status: StatusCode, reason: impl Into<String>) -> Response {
    (
        status,
        Json(Outcome::Refused {
            reason: reason.into(),
        }),
    )
        .into_response()
}

pub(crate) async fn upload<O: Owner>(
    State(state): State<AppState<O>>,
    RoutePath((instance, thread)): RoutePath<(String, String)>,
    headers: HeaderMap,
    body: Body,
) -> Response {
    if state.auth.is_disabled()
        || headers
            .get(header::ORIGIN)
            .and_then(|h| h.to_str().ok())
            .is_none()
        || !crate::server::authorized(&state, &headers)
    {
        return refused(
            StatusCode::FORBIDDEN,
            "An authenticated Studio origin is required",
        );
    }
    if state.launcher.is_none() || !state.owner.is_local_ipc() {
        return refused(
            StatusCode::FORBIDDEN,
            "Image upload requires the desktop Studio bridge",
        );
    }
    if instance.is_empty()
        || thread.is_empty()
        || !matches!(state.hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some(instance.as_str()))
    {
        return refused(
            StatusCode::CONFLICT,
            "The selected Core is no longer connected",
        );
    }
    let (Ok(_files), Ok(_owner)) = (IMAGE_FILES.try_lock(), state.global.try_acquire()) else {
        return refused(
            StatusCode::SERVICE_UNAVAILABLE,
            "Studio is busy; no image was attached",
        );
    };
    let config = match state
        .owner
        .call_selected(&instance, Command::ConfigGet(ConfigGetArgs {}), None)
        .await
    {
        Ok(reply) if reply.protocol_version == PROTOCOL_VERSION && reply.ok => reply.result,
        Ok(reply) if reply.protocol_version == PROTOCOL_VERSION => {
            return refused(
                StatusCode::CONFLICT,
                reply.error.map_or_else(
                    || "Core did not report its attachment limit".into(),
                    |error| error.message,
                ),
            );
        }
        _ => None,
    };
    let Some(limit) = config
        .as_ref()
        .and_then(|value| value.pointer("/loaded/values/limits/attachment_file_bytes"))
        .and_then(|value| value.as_u64())
        .filter(|limit| *limit > 0)
    else {
        return refused(
            StatusCode::CONFLICT,
            "Core did not report its attachment limit",
        );
    };
    let root = root(&state.config.config_dir);
    let stored = tokio::select! {
        _ = state.cancel.cancelled() => return refused(StatusCode::SERVICE_UNAVAILABLE, "Studio is closing"),
        result = tokio::time::timeout(UPLOAD_TIME, stage(&root, body, limit)) => result,
    };
    let path = match stored {
        Ok(Ok(path)) => path,
        Ok(Err(StageError::Limit)) => {
            return refused(
                StatusCode::PAYLOAD_TOO_LARGE,
                format!("Attachment exceeds Core's single-file raw-byte limit ({limit} bytes)"),
            );
        }
        Ok(Err(StageError::Format)) => {
            return refused(
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "Choose a PNG, JPEG, GIF or WebP image",
            );
        }
        Ok(Err(StageError::Io)) => {
            return refused(
                StatusCode::BAD_REQUEST,
                "Studio could not store the complete image",
            );
        }
        Err(_) => return refused(StatusCode::REQUEST_TIMEOUT, "Image upload did not complete"),
    };
    let Some(path) = path.to_str() else {
        return refused(
            StatusCode::BAD_REQUEST,
            "The Studio image path is not valid UTF-8",
        );
    };
    let command = Command::AttachmentAdd(AttachmentAddArgs {
        thread_id: Some(thread),
        paths: vec![path.to_owned()],
        kind: AttachmentKind::Image,
    });
    debug_assert!(crate::allowlist::allows_studio_image_add(&command));
    let mut admitted = false;
    let reply = state
        .owner
        .call_selected(&instance, command, Some(&mut |_| admitted = true))
        .await;
    let outcome = match reply {
        Ok(reply) if reply.protocol_version == PROTOCOL_VERSION && reply.ok => Outcome::Accepted,
        Ok(reply)
            if reply.protocol_version == PROTOCOL_VERSION && !reply.ok && reply.error.is_some() =>
        {
            Outcome::Refused {
                reason: reply.error.expect("checked owner refusal").message,
            }
        }
        Err(error) if !admitted => Outcome::Refused {
            reason: error.message,
        },
        _ => Outcome::Unconfirmed {
            reason: "Core did not confirm whether it attached this image".into(),
        },
    };
    Json(outcome).into_response()
}

pub(crate) fn root(config: &Path) -> PathBuf {
    config.join("composer-images")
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

fn directory(path: &Path) -> io::Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if !ordinary(&meta) || !meta.is_dir() {
        return Err(io::Error::other(
            "Studio image folder is not an ordinary directory",
        ));
    }
    Ok(())
}

fn ensure_root(root: &Path) -> io::Result<()> {
    directory(root.parent().expect("image root has a parent"))?;
    let builder = fs::DirBuilder::new();
    #[cfg(unix)]
    let builder = {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = builder;
        builder.mode(0o700);
        builder
    };
    match builder.create(root) {
        Ok(()) => (),
        Err(error) if error.kind() == ErrorKind::AlreadyExists => (),
        Err(error) => return Err(error),
    }
    directory(root)
}

#[derive(Debug)]
enum StageError {
    Io,
    Limit,
    Format,
}
impl From<io::Error> for StageError {
    fn from(_: io::Error) -> Self {
        Self::Io
    }
}

fn format(prefix: &[u8]) -> Option<&'static str> {
    if prefix.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if prefix.starts_with(b"\xff\xd8\xff") {
        Some("jpg")
    } else if prefix.starts_with(b"GIF87a") || prefix.starts_with(b"GIF89a") {
        Some("gif")
    } else if prefix.starts_with(b"RIFF") && prefix.get(8..12) == Some(b"WEBP") {
        Some("webp")
    } else {
        None
    }
}

struct Staging(Option<PathBuf>);
impl Drop for Staging {
    fn drop(&mut self) {
        if let Some(path) = &self.0 {
            let _ = fs::remove_file(path);
        }
    }
}

async fn stage(root: &Path, body: Body, limit: u64) -> Result<PathBuf, StageError> {
    // Count the actual stream, not browser MIME, filename or Content-Length.
    ensure_root(root)?;
    let id = Uuid::new_v4().simple().to_string();
    let temporary = root.join(format!("{id}.part"));
    let mut staging = Staging(None);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let file = options.open(&temporary)?;
    staging.0 = Some(temporary.clone());
    let mut file = tokio::fs::File::from_std(file);
    let mut stream = body.into_data_stream();
    let (mut bytes, mut prefix) = (0u64, Vec::with_capacity(12));
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| StageError::Io)?;
        bytes = bytes
            .checked_add(chunk.len() as u64)
            .filter(|n| *n <= limit)
            .ok_or(StageError::Limit)?;
        prefix.extend_from_slice(&chunk[..chunk.len().min(12 - prefix.len())]);
        if prefix.len() == 12 && format(&prefix).is_none() {
            return Err(StageError::Format);
        }
        file.write_all(&chunk).await?;
    }
    let ext = format(&prefix).ok_or(StageError::Format)?;
    file.flush().await?;
    drop(file);
    let path = root.join(format!("{id}.{ext}"));
    fs::rename(temporary, &path)?;
    staging.0 = None;
    Ok(path)
}
