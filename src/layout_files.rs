//! The layout catalogue owns enumeration; Studio file access owns opening.
use crate::{
    owner::Owner,
    server::AppState,
    studio_files::{self, Directory, Kind, authorized_permit, revision, slug, status},
};
use axum::{
    Json,
    extract::{Path as RoutePath, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use std::{collections::BTreeMap, io, path::Path};

const MAX_ENTRIES: usize = 64;

fn catalogue(data: &Path) -> io::Result<BTreeMap<String, Option<String>>> {
    let Some(dir) = Directory::open(data, Kind::Layout)? else {
        return Ok(BTreeMap::new());
    };
    let mut ids = BTreeMap::new();
    for name in dir.names(MAX_ENTRIES)? {
        if let Some(id) = name.strip_suffix(".json").filter(|id| slug(id)) {
            let rev = studio_files::read(&dir, &format!("{id}.json"), Kind::Layout.limit())
                .ok()
                .map(|bytes| revision(&bytes));
            ids.insert(id.to_owned(), rev);
        }
    }
    Ok(ids)
}

pub(crate) async fn list<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
) -> Response {
    let permit = match authorized_permit(&state, &headers, None).await {
        Ok(permit) => permit,
        Err(error) => return status(error).into_response(),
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
    studio_files::proposal(&state, &headers, id, Kind::Layout)
        .await
        .unwrap_or_else(|error| status(error).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn selected(data: &Path, id: &str) -> Result<Vec<u8>, StatusCode> {
        studio_files::selected(data, id, Kind::Layout).map_err(status)
    }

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
        let pinned = Directory::open(&root.0, Kind::Layout).unwrap().unwrap();
        std::fs::rename(&path, root.0.join("relocated")).unwrap();
        std::fs::create_dir(&path).unwrap();
        std::fs::write(path.join("work.json"), b"replacement").unwrap();
        assert_eq!(
            studio_files::read(&pinned, "work.json", Kind::Layout.limit()).unwrap(),
            b"regular"
        );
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
        tokio::fs::write(dir.join("work.json"), vec![b' '; Kind::Layout.limit() + 1])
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
