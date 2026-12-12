//! The bridge owns bounded file access, not Console layout semantics.
use crate::{
    artifact_content::open_regular,
    owner::Owner,
    server::{AppState, authorized},
};
use axum::{
    Json,
    extract::{Path as RoutePath, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};

const MAX_BYTES: u64 = 32 * 1024;
const MAX_ENTRIES: usize = 64;

fn slug(id: &str) -> bool {
    let first = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    (1..=32).contains(&id.len())
        && id.as_bytes().first().copied().is_some_and(first)
        && id.bytes().all(|c| first(c) || c == b'-')
}

async fn directory(data: &Path) -> std::io::Result<Option<PathBuf>> {
    let expected = tokio::fs::canonicalize(data)
        .await?
        .join("studio")
        .join("layouts");
    match tokio::fs::canonicalize(&expected).await {
        Ok(path) if path == expected => Ok(Some(path)),
        Ok(_) => Err(std::io::ErrorKind::PermissionDenied.into()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err),
    }
}

async fn read(dir: &Path, id: &str) -> Result<Vec<u8>, StatusCode> {
    let path = dir.join(format!("{id}.json"));
    match tokio::fs::symlink_metadata(&path).await {
        Ok(meta) if meta.is_file() => {
            if meta.len() > MAX_BYTES {
                return Err(StatusCode::PAYLOAD_TOO_LARGE);
            }
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Err(StatusCode::NOT_FOUND);
        }
        _ => return Err(StatusCode::UNPROCESSABLE_ENTITY),
    }
    if tokio::fs::canonicalize(&path).await.ok().as_ref() != Some(&path) {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }
    let file = open_regular(&path, Some(dir))
        .await
        .map_err(|_| StatusCode::UNPROCESSABLE_ENTITY)?;
    file.read_bounded(MAX_BYTES)
        .await
        .map_err(|_| StatusCode::UNPROCESSABLE_ENTITY)
}

fn revision(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

async fn catalogue(data: &Path) -> std::io::Result<BTreeMap<String, Option<String>>> {
    let Some(dir) = directory(data).await? else {
        return Ok(BTreeMap::new());
    };
    let mut entries = tokio::fs::read_dir(&dir).await?;
    let mut ids = BTreeMap::new();
    let mut count = 0;
    while let Some(entry) = entries.next_entry().await? {
        count += 1;
        if count > MAX_ENTRIES {
            return Err(std::io::Error::other("layout directory limit"));
        }
        let name = entry.file_name();
        if let Some(id) = name
            .to_str()
            .and_then(|name| name.strip_suffix(".json"))
            .filter(|id| slug(id))
        {
            let rev = read(&dir, id).await.ok().map(|bytes| revision(&bytes));
            ids.insert(id.to_owned(), rev);
        }
    }
    Ok(ids)
}

pub(crate) async fn list<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
) -> Response {
    if !authorized(&state, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let Ok(_permit) = state.global.try_acquire() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    match catalogue(&state.config.data_dir).await {
        Ok(ids) => ([(header::CACHE_CONTROL, "no-store")], Json(ids)).into_response(),
        Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

pub(crate) async fn file<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    RoutePath(id): RoutePath<String>,
) -> Response {
    if !authorized(&state, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if !slug(&id) {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let Ok(_permit) = state.global.try_acquire() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let dir = match directory(&state.config.data_dir).await {
        Ok(Some(dir)) => dir,
        Ok(None) => return StatusCode::NOT_FOUND.into_response(),
        Err(_) => return StatusCode::SERVICE_UNAVAILABLE.into_response(),
    };
    match read(&dir, &id).await {
        Ok(bytes) => {
            let rev = format!("\"{}\"", revision(&bytes));
            (
                [
                    (header::CACHE_CONTROL, "no-store"),
                    (header::CONTENT_TYPE, "application/octet-stream"),
                    (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
                    (header::ETAG, rev.as_str()),
                ],
                bytes,
            )
                .into_response()
        }
        Err(status) => status.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn layout_files_catalogues_only_slug_names_and_reads_the_current_bounded_file() {
        struct Fixture(PathBuf);
        impl Drop for Fixture {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        let root =
            Fixture(std::env::temp_dir().join(format!("studio-layouts-{}", uuid::Uuid::new_v4())));
        tokio::fs::create_dir(&root.0).await.unwrap();
        let dir = root.0.join("studio/layouts");
        assert!(catalogue(&root.0).await.unwrap().is_empty());
        tokio::fs::create_dir_all(&dir).await.unwrap();
        let dir = directory(&root.0).await.unwrap().unwrap();
        tokio::fs::write(dir.join("work.json"), b"{}")
            .await
            .unwrap();
        tokio::fs::write(dir.join("other.txt"), b"ignored")
            .await
            .unwrap();
        assert_eq!(
            catalogue(&root.0).await.unwrap(),
            BTreeMap::from([("work".into(), Some(revision(b"{}")))])
        );
        tokio::fs::write(dir.join("work.json"), vec![b' '; MAX_BYTES as usize + 1])
            .await
            .unwrap();
        assert_eq!(read(&dir, "work").await, Err(StatusCode::PAYLOAD_TOO_LARGE));
        assert_eq!(read(&dir, "missing").await, Err(StatusCode::NOT_FOUND));
        for i in 0..MAX_ENTRIES {
            tokio::fs::create_dir(dir.join(format!("entry-{i}")))
                .await
                .unwrap();
        }
        assert!(catalogue(&root.0).await.is_err());
    }
}
