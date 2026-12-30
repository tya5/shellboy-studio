//! The bridge owns bounded file access, not Console layout semantics.
use crate::{
    owner::Owner,
    page_reads::PAGE_READ,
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
    io::{self, Read},
    path::Path,
};
use tokio::time::Instant;

const MAX_BYTES: u64 = 32 * 1024;
const MAX_ENTRIES: usize = 64;

fn slug(id: &str) -> bool {
    let first = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    (1..=32).contains(&id.len())
        && id.as_bytes().first().copied().is_some_and(first)
        && id.bytes().all(|c| first(c) || c == b'-')
}

mod directory;
use directory::Directory;

fn read(dir: &Directory, id: &str) -> Result<Vec<u8>, StatusCode> {
    let file = dir.file(&format!("{id}.json")).map_err(|err| {
        if err.kind() == io::ErrorKind::NotFound {
            StatusCode::NOT_FOUND
        } else {
            StatusCode::UNPROCESSABLE_ENTITY
        }
    })?;
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| StatusCode::UNPROCESSABLE_ENTITY)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(StatusCode::PAYLOAD_TOO_LARGE);
    }
    Ok(bytes)
}

fn revision(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn catalogue(data: &Path) -> io::Result<BTreeMap<String, Option<String>>> {
    let Some(dir) = Directory::open(data)? else {
        return Ok(BTreeMap::new());
    };
    let mut ids = BTreeMap::new();
    for name in dir.names(MAX_ENTRIES)? {
        if let Some(id) = name.strip_suffix(".json").filter(|id| slug(id)) {
            let rev = read(&dir, id).ok().map(|bytes| revision(&bytes));
            ids.insert(id.to_owned(), rev);
        }
    }
    Ok(ids)
}

fn selected(data: &Path, id: &str) -> Result<Vec<u8>, StatusCode> {
    let dir = Directory::open(data)
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        .ok_or(StatusCode::NOT_FOUND)?;
    read(&dir, id)
}

pub(crate) async fn list<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
) -> Response {
    if !authorized(&state, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let permit = match state.page_reads.permit(Instant::now() + PAGE_READ).await {
        Ok(permit) => permit,
        Err(status) => return status.into_response(),
    };
    let data = state.config.data_dir.clone();
    match tokio::task::spawn_blocking(move || {
        let _permit = permit;
        catalogue(&data)
    })
    .await
    {
        Ok(Ok(ids)) => ([(header::CACHE_CONTROL, "no-store")], Json(ids)).into_response(),
        _ => StatusCode::SERVICE_UNAVAILABLE.into_response(),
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
    let permit = match state.page_reads.permit(Instant::now() + PAGE_READ).await {
        Ok(permit) => permit,
        Err(status) => return status.into_response(),
    };
    let data = state.config.data_dir.clone();
    match tokio::task::spawn_blocking(move || {
        let _permit = permit;
        selected(&data, &id)
    })
    .await
    {
        Ok(Ok(bytes)) => {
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
        Ok(Err(status)) => status.into_response(),
        Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    struct Fixture(PathBuf);
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    impl Fixture {
        fn new() -> Self {
            let root =
                Self(std::env::temp_dir().join(format!("studio-layouts-{}", uuid::Uuid::new_v4())));
            std::fs::create_dir(&root.0).unwrap();
            root
        }
    }

    #[cfg(unix)]
    #[test]
    fn layout_files_open_only_named_regular_children() {
        use std::os::unix::fs::symlink;
        let root = Fixture::new();
        let path = root.0.join("studio/layouts");
        std::fs::create_dir_all(&path).unwrap();
        std::fs::write(path.join("work.json"), b"regular").unwrap();
        symlink("work.json", path.join("alias.json")).unwrap();
        assert_eq!(
            selected(&root.0, "alias"),
            Err(StatusCode::UNPROCESSABLE_ENTITY)
        );
        assert_eq!(
            catalogue(&root.0).unwrap(),
            BTreeMap::from([
                ("alias".into(), None),
                ("work".into(), Some(revision(b"regular"))),
            ])
        );
        let pinned = Directory::open(&root.0).unwrap().unwrap();
        std::fs::rename(&path, root.0.join("relocated")).unwrap();
        std::fs::create_dir(&path).unwrap();
        std::fs::write(path.join("work.json"), b"replacement").unwrap();
        assert_eq!(read(&pinned, "work").unwrap(), b"regular");
        assert_eq!(selected(&root.0, "work").unwrap(), b"replacement");
    }

    #[tokio::test]
    async fn layout_files_catalogues_only_slug_names_and_reads_the_current_bounded_file() {
        let root = Fixture::new();
        let dir = root.0.join("studio/layouts");
        assert!(catalogue(&root.0).unwrap().is_empty());
        tokio::fs::create_dir_all(&dir).await.unwrap();
        tokio::fs::write(dir.join("work.json"), b"{}")
            .await
            .unwrap();
        tokio::fs::write(dir.join("other.txt"), b"ignored")
            .await
            .unwrap();
        assert_eq!(
            catalogue(&root.0).unwrap(),
            BTreeMap::from([("work".into(), Some(revision(b"{}")))])
        );
        tokio::fs::write(dir.join("work.json"), vec![b' '; MAX_BYTES as usize + 1])
            .await
            .unwrap();
        assert_eq!(
            selected(&root.0, "work"),
            Err(StatusCode::PAYLOAD_TOO_LARGE)
        );
        assert_eq!(selected(&root.0, "missing"), Err(StatusCode::NOT_FOUND));
        for i in 0..MAX_ENTRIES {
            tokio::fs::create_dir(dir.join(format!("entry-{i}")))
                .await
                .unwrap();
        }
        assert!(catalogue(&root.0).is_err());
    }
}
