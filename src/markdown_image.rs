//! Same-origin raster images. Read the absolute target bound by Conversation.
use crate::{
    artifact_content::{ReadFileError, local_path, open_regular},
    envelope::OwnerState,
    owner::Owner,
    server::{AppState, authorized},
};
use axum::{
    extract::{Path as RoutePath, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use std::{path::Path, time::Duration};

struct ImageQuery {
    instance: String,
    epoch: String,
    path: String,
}

fn selected<O: Owner>(state: &AppState<O>, q: &ImageQuery) -> bool {
    matches!(state.hub.owner_state(), OwnerState::Connected { info }
        if info.instance_id.as_deref() == Some(&q.instance)
        && info.operation_epoch.as_deref() == Some(&q.epoch))
}

async fn read(
    q: &ImageQuery,
    selected: impl Fn() -> bool,
    reader: impl for<'a> AsyncFnOnce(&'a Path) -> Result<Vec<u8>, StatusCode>,
) -> Result<(&'static str, Vec<u8>), StatusCode> {
    if !selected() {
        return Err(StatusCode::CONFLICT);
    }
    let given = local_path(&q.path).ok_or(StatusCode::BAD_REQUEST)?;
    let format = given
        .extension()
        .and_then(|extension| extension.to_str())
        .and_then(|extension| {
            RASTER_FORMATS.iter().find(|format| {
                format
                    .suffixes
                    .iter()
                    .any(|suffix| extension.eq_ignore_ascii_case(suffix))
            })
        })
        .ok_or(StatusCode::UNSUPPORTED_MEDIA_TYPE)?;
    let bytes = reader(&given).await?;
    if !(format.matches)(&bytes) {
        return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }
    if !selected() {
        return Err(StatusCode::CONFLICT);
    }
    Ok((format.mime, bytes))
}

pub(crate) async fn read_local_file(path: &Path) -> Result<Vec<u8>, StatusCode> {
    let file_error = |error| match error {
        ReadFileError::Missing => StatusCode::NOT_FOUND,
        ReadFileError::Permission | ReadFileError::Refused => StatusCode::FORBIDDEN,
        ReadFileError::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
    };
    let file = open_regular(path, None).await.map_err(file_error)?;
    file.read_buffered().await.map_err(file_error)
}

struct RasterFormat {
    suffixes: &'static [&'static str],
    mime: &'static str,
    matches: fn(&[u8]) -> bool,
}

const RASTER_FORMATS: &[RasterFormat] = &[
    RasterFormat {
        suffixes: &["png"],
        mime: "image/png",
        matches: |bytes| bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
    },
    RasterFormat {
        suffixes: &["jpg", "jpeg"],
        mime: "image/jpeg",
        matches: |bytes| bytes.starts_with(b"\xff\xd8\xff"),
    },
    RasterFormat {
        suffixes: &["gif"],
        mime: "image/gif",
        matches: |bytes| bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
    },
    RasterFormat {
        suffixes: &["webp"],
        mime: "image/webp",
        matches: |bytes| bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
    },
];

pub(crate) async fn image<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    RoutePath((instance, epoch, path)): RoutePath<(String, String, String)>,
) -> Response {
    let q = ImageQuery {
        instance,
        epoch,
        path,
    };
    let safe_headers = [
        (header::CACHE_CONTROL, "no-store"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "no-referrer"),
        (
            header::HeaderName::from_static("cross-origin-resource-policy"),
            "same-origin",
        ),
    ];
    if state.auth.is_disabled()
        || state.rescue_thread.is_some()
        || !state.owner.is_local_ipc()
        || !authorized(&state, &headers)
        || headers
            .get("sec-fetch-site")
            .is_some_and(|v| v != "same-origin" && v != "none")
    {
        return (StatusCode::FORBIDDEN, safe_headers).into_response();
    }
    if q.path.is_empty()
        || q.path.len() > 4096
        || q.path.chars().any(char::is_control)
        || q.instance.is_empty()
        || q.epoch.is_empty()
    {
        return (StatusCode::BAD_REQUEST, safe_headers).into_response();
    }
    let Ok(_permit) = state.global.try_acquire() else {
        return (StatusCode::SERVICE_UNAVAILABLE, safe_headers).into_response();
    };
    match tokio::time::timeout(
        Duration::from_secs(10),
        read(&q, || selected(&state, &q), read_local_file),
    )
    .await
    {
        Ok(Ok((mime, bytes))) => {
            (safe_headers, [(header::CONTENT_TYPE, mime)], bytes).into_response()
        }
        Ok(Err(status)) => (status, safe_headers).into_response(),
        Err(_) => (StatusCode::GATEWAY_TIMEOUT, safe_headers).into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn replaced_owner_cannot_publish_completed_image_bytes() {
        use std::cell::Cell;
        let path = std::env::temp_dir().join("chart.png");
        let query = ImageQuery {
            instance: "old".into(),
            epoch: "old.0".into(),
            path: path.to_str().unwrap().into(),
        };
        let current = Cell::new("old.0");
        let result = read(
            &query,
            || current.get() == query.epoch,
            async |qualified| {
                assert_eq!(qualified, path);
                current.set("replacement.0");
                Ok(b"\x89PNG\r\n\x1a\n".to_vec())
            },
        )
        .await;
        assert_eq!(result, Err(StatusCode::CONFLICT));
    }

    #[tokio::test]
    async fn admits_only_supported_suffixes_with_matching_signatures() {
        let query = |name: &str| ImageQuery {
            instance: "owner".into(),
            epoch: "owner.0".into(),
            path: std::env::temp_dir().join(name).to_str().unwrap().into(),
        };
        for (name, bytes, mime) in [
            ("test.PNG", b"\x89PNG\r\n\x1a\n".as_slice(), "image/png"),
            ("test.jpg", b"\xff\xd8\xff".as_slice(), "image/jpeg"),
            ("test.jpeg", b"\xff\xd8\xff".as_slice(), "image/jpeg"),
            ("test.gif", b"GIF87a".as_slice(), "image/gif"),
            ("test.gif", b"GIF89a".as_slice(), "image/gif"),
            ("test.webp", b"RIFF....WEBP".as_slice(), "image/webp"),
        ] {
            assert_eq!(
                read(&query(name), || true, async |_| Ok(bytes.to_vec())).await,
                Ok((mime, bytes.to_vec()))
            );
        }
        assert_eq!(
            read(
                &query("test.png"),
                || true,
                async |_| Ok(b"GIF89a".to_vec())
            )
            .await,
            Err(StatusCode::UNSUPPORTED_MEDIA_TYPE),
        );
        assert_eq!(
            read(
                &query("test.svg"),
                || true,
                async |_| panic!("unsupported suffix must not read")
            )
            .await,
            Err(StatusCode::UNSUPPORTED_MEDIA_TYPE),
        );
    }
}
