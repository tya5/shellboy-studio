//! Disk inventory for Studio-owned output only. The caller serializes explicit group operations.
use super::*;
use crate::launcher::rescue::{StorageGroup, Total};
use std::io::{Error, ErrorKind, Result};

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

fn directory(path: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if ordinary(&meta) && meta.is_dir() {
        Ok(())
    } else {
        Err(Error::other(
            "A Studio storage directory is redirected or is not a directory",
        ))
    }
}

fn report_directory(root: &Path) -> PathBuf {
    root.join("startup-reports")
}

pub(super) fn write_report(root: &Path, bytes: &[u8]) -> std::result::Result<PathBuf, String> {
    directory(root).map_err(io)?;
    let dir = report_directory(root);
    let builder = fs::DirBuilder::new();
    #[cfg(unix)]
    let builder = {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = builder;
        builder.mode(0o700);
        builder
    };
    match builder.create(&dir) {
        Ok(()) => (),
        Err(error) if error.kind() == ErrorKind::AlreadyExists => (),
        Err(error) => return Err(io(error)),
    }
    directory(&dir).map_err(io)?;
    let id = random_hex()?;
    let staging = dir.join(format!("{id}.part"));
    let report = dir.join(format!("{id}.html"));
    let mut file = open_file(
        &staging,
        OpenOptions::new().write(true).create_new(true),
        true,
    )
    .map_err(io)?;
    let written = file.write_all(bytes);
    drop(file);
    let result = written.and_then(|()| fs::rename(&staging, &report));
    if let Err(error) = result {
        let _ = fs::remove_file(&staging);
        return Err(io(error));
    }
    Ok(report)
}

pub(super) fn write_temporary_report(
    root: &Path,
    bytes: &[u8],
) -> std::result::Result<PathBuf, String> {
    let dir = root.join(format!("shellboy-studio-{}", random_hex()?));
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        fs::DirBuilder::new().mode(0o700).create(&dir).map_err(io)?;
    }
    #[cfg(windows)]
    fs::create_dir(&dir).map_err(io)?;
    let path = dir.join("startup.html");
    let result = open_file(&path, OpenOptions::new().write(true).create_new(true), true)
        .and_then(|mut file| file.write_all(bytes));
    if let Err(error) = result {
        let _ = fs::remove_file(&path);
        let _ = fs::remove_dir(&dir);
        return Err(io(error));
    }
    Ok(path)
}

fn optional<T>(result: Result<T>) -> Result<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn visit(
    root: &Path,
    data: &Path,
    group: StorageGroup,
    mut each: impl FnMut(&Path, u64) -> Result<()>,
) -> Result<()> {
    directory(root)?;
    let mut file = |path: &Path| {
        if let Some(meta) = optional(fs::symlink_metadata(path))? {
            if !ordinary(&meta) || !meta.is_file() {
                return Err(Error::other(
                    "A Studio storage entry is redirected or is not a regular file",
                ));
            }
            each(path, meta.len())?;
        }
        Ok(())
    };
    match group {
        StorageGroup::Reports => {
            let dir = report_directory(root);
            if optional(directory(&dir))?.is_none() {
                return Ok(());
            }
            for entry in fs::read_dir(dir)? {
                let entry = entry?;
                if entry
                    .file_name()
                    .to_str()
                    .and_then(|s| s.strip_suffix(".html"))
                    .is_some_and(|id| {
                        id.len() == 64
                            && id
                                .bytes()
                                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
                    })
                {
                    file(&entry.path())?;
                }
            }
        }
        StorageGroup::Logs => crate::diagnostics::with_rotated_logs(root, |paths| {
            paths.iter().try_for_each(|path| file(path))
        })?,
        StorageGroup::Guides => {
            let studio = data.join("studio");
            for dir in [data, &studio] {
                if optional(directory(dir))?.is_none() {
                    return Ok(());
                }
            }
            // Only the two Docs copies are covered by the owner's public source list.
            // Instructions and the editable pointer are not part of this inventory.
            let docs = studio.join("docs");
            if optional(directory(&docs))?.is_some() {
                for name in crate::docs_source::COPY_NAMES {
                    file(&docs.join(name))?;
                }
            }
        }
        StorageGroup::Rescue => unreachable!("rescue inventory is owned by the rescue worker"),
    }
    Ok(())
}

pub(super) fn measure(root: &Path, data: &Path, group: StorageGroup) -> Total {
    let mut total = Total::default();
    total.reason = visit(root, data, group, |_, bytes| {
        total.count += 1;
        total.bytes = total.bytes.saturating_add(bytes);
        Ok(())
    })
    .err()
    .map(io);
    total
}

pub(super) fn remove(
    root: &Path,
    data: &Path,
    group: StorageGroup,
) -> super::super::rescue::Outcome {
    debug_assert_ne!(group, StorageGroup::Guides);
    let mut removed = false;
    visit(root, data, group, |path, _| {
        fs::remove_file(path)?;
        removed = true;
        Ok(())
    })
    .map_err(|e| super::super::rescue::ActionFailure::removal(io(e), removed))
}

pub(super) async fn registered_guides(
    owner: &impl Owner,
) -> std::result::Result<Vec<PathBuf>, String> {
    use shellboy::protocol::{Command, DocsSourceListArgs, DocsSourceListResult, ErrorCode};
    let refusal = |error: shellboy::protocol::ApiError| {
        if error.code == ErrorCode::AppNotRunning {
            "Owner not connected".to_owned()
        } else {
            format!("Could not verify registered guide paths: {}", error.message)
        }
    };
    let response = owner
        .call(Command::DocsSourceList(DocsSourceListArgs {}), None, None)
        .await
        .map_err(refusal)?;
    if let Some(error) = response.error {
        return Err(refusal(error));
    }
    if !response.ok {
        return Err("Could not verify registered guide paths".into());
    }
    let result: DocsSourceListResult = serde_json::from_value(response.result.unwrap_or_default())
        .map_err(|_| "Could not verify registered guide paths".to_owned())?;
    Ok(result.items.into_iter().map(|entry| entry.path).collect())
}

pub(super) fn remove_guides(
    root: &Path,
    data: &Path,
    registered: &[PathBuf],
) -> super::super::rescue::Outcome {
    use super::super::rescue::ActionFailure;
    let copies = guide_deletion_candidates(root, data, registered)
        .map_err(|e| ActionFailure::nothing(io(e)))?;
    for (index, path) in copies.into_iter().enumerate() {
        fs::remove_file(path).map_err(|e| ActionFailure::removal(io(e), index > 0))?;
    }
    Ok(())
}

fn guide_deletion_candidates(
    root: &Path,
    data: &Path,
    registered: &[PathBuf],
) -> Result<Vec<PathBuf>> {
    let mut copies = Vec::new();
    visit(root, data, StorageGroup::Guides, |path, _| {
        copies.push((path.to_owned(), fs::canonicalize(path)?));
        Ok(())
    })?;
    if copies.is_empty() {
        return Ok(Vec::new());
    }
    for path in registered {
        // Canonicalize aliases before relating a source directory to its copies.
        let registered = match fs::canonicalize(path) {
            Ok(path) => path,
            Err(error) if error.kind() == ErrorKind::NotFound => continue,
            Err(error) => {
                return Err(Error::other(format!(
                    "Could not verify a registered guide path: {error}"
                )));
            }
        };
        if copies.iter().any(|(_, copy)| copy.starts_with(&registered)) {
            return Err(Error::other(
                "A generated guide copy is registered to the connected owner. Remove the registration before trying again.",
            ));
        }
    }
    Ok(copies.into_iter().map(|(path, _)| path).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::launcher::desktop::tests::Temp;

    #[test]
    fn reports_use_the_writer_root_and_never_sweep_other_entries() {
        let dir = Temp::new();
        let root = &dir.0;
        let published = write_report(root, b"report data").unwrap();
        let staging = published.with_extension("part");
        fs::write(&staging, b"another writer").unwrap();
        let legacy = root.join("shellboy-studio-legacy.html");
        fs::write(&legacy, b"left alone").unwrap();
        let total = measure(root, root, StorageGroup::Reports);
        assert_eq!((total.count, total.bytes, total.reason), (1, 11, None));
        remove(root, root, StorageGroup::Reports).unwrap();
        assert!(!published.exists());
        assert!(staging.is_file());
        assert!(legacy.is_file());
    }

    #[test]
    fn registered_guide_folder_refuses_deletion_without_touching_copies() {
        let dir = Temp::new();
        let root = &dir.0;
        let docs = crate::docs_source::install(root, "test guide").unwrap();
        let kept = docs.join("personal.md");
        fs::write(&kept, "personal").unwrap();
        let total = measure(root, root, StorageGroup::Guides);
        assert_eq!(total.count, 2);
        assert!(remove_guides(root, root, std::slice::from_ref(&docs)).is_err());
        assert_eq!(measure(root, root, StorageGroup::Guides).count, 2);
        remove_guides(root, root, &[root.join("missing-unrelated-source")]).unwrap();
        assert_eq!(measure(root, root, StorageGroup::Guides).count, 0);
        assert_eq!(fs::read_to_string(&kept).unwrap(), "personal");
        crate::docs_source::install(root, "test guide").unwrap();
        assert_eq!(measure(root, root, StorageGroup::Guides).count, 2);
    }

    #[test]
    fn only_rotated_logs_are_measured_and_removed() {
        let dir = Temp::new();
        let root = &dir.0;
        fs::write(root.join("studio.log"), b"live").unwrap();
        fs::write(root.join("owner.log.1"), b"rotated").unwrap();
        let total = measure(root, root, StorageGroup::Logs);
        assert_eq!((total.count, total.bytes, total.reason), (1, 7, None));
        remove(root, root, StorageGroup::Logs).unwrap();
        assert!(!root.join("owner.log.1").exists());
        assert_eq!(fs::read(root.join("studio.log")).unwrap(), b"live");
    }
}
