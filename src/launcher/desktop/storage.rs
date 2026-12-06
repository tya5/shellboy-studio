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
    group: StorageGroup,
    mut each: impl FnMut(&Path, u64) -> Result<()>,
) -> Result<()> {
    directory(root)?;
    let mut file = |path: &Path| -> Result<()> {
        if let Some(bytes) = regular_file_size(path)? {
            each(path, bytes)?;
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
        StorageGroup::Rescue => unreachable!("rescue inventory is owned by the rescue worker"),
    }
    Ok(())
}

pub(super) fn measure(root: &Path, group: StorageGroup) -> Total {
    let mut total = Total::default();
    total.reason = visit(root, group, |_, bytes| {
        total.count += 1;
        total.bytes = total.bytes.saturating_add(bytes);
        Ok(())
    })
    .err()
    .map(io);
    total
}

pub(super) fn remove(root: &Path, group: StorageGroup) -> super::super::rescue::Outcome {
    let mut removed = false;
    visit(root, group, |path, _| {
        fs::remove_file(path)?;
        removed = true;
        Ok(())
    })
    .map_err(|e| super::super::rescue::ActionFailure::removal(io(e), removed))
}

pub(super) fn measure_guides(data: &Path) -> Total {
    let mut total = Total::default();
    let mut measure = || -> Result<()> {
        let docs = crate::docs_source::generated_directory(data);
        for dir in [
            data,
            docs.parent().expect("generated directory has a parent"),
            &docs,
        ] {
            if optional(directory(dir))?.is_none() {
                return Ok(());
            }
        }
        for copy in crate::docs_source::generated_outputs(&docs) {
            if let Some(bytes) = regular_file_size(&copy.path)? {
                total.count += 1;
                total.bytes = total.bytes.saturating_add(bytes);
            }
        }
        Ok(())
    };
    total.reason = measure().err().map(io);
    total
}

fn regular_file_size(path: &Path) -> Result<Option<u64>> {
    optional(fs::symlink_metadata(path))?
        .map(|meta| {
            if ordinary(&meta) && meta.is_file() {
                Ok(meta.len())
            } else {
                Err(Error::other(
                    "A Studio storage entry is redirected or is not a regular file",
                ))
            }
        })
        .transpose()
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
        let total = measure(root, StorageGroup::Reports);
        assert_eq!(total.bytes, fs::metadata(&published).unwrap().len());
        assert!(total.reason.is_none());
        remove(root, StorageGroup::Reports).unwrap();
        assert!(!published.exists());
        assert!(staging.is_file());
        assert!(legacy.is_file());
    }

    #[test]
    fn guide_inventory_only_counts_the_installer_copies() {
        let dir = Temp::new();
        let docs = crate::docs_source::install(&dir.0, "user guide fixture").unwrap();
        let installed: Vec<_> = ["app-guide.md", "user-guide.md"]
            .into_iter()
            .map(|name| fs::metadata(docs.join(name)).unwrap().len())
            .chain(
                ["file-viewer", "diff-viewer", "table-viewer"]
                    .into_iter()
                    .flat_map(|name| {
                        let folder = docs.join("viewers").join(name);
                        ["app.json", "index.html", "viewer.js", "viewer.css"]
                            .map(|file| fs::metadata(folder.join(file)).unwrap().len())
                    }),
            )
            .collect();
        fs::write(docs.join("personal.md"), "not a Studio copy").unwrap();
        fs::write(
            docs.join("viewers/file-viewer/notes.txt"),
            "not a Studio copy",
        )
        .unwrap();
        let total = measure_guides(&dir.0);
        assert_eq!(total.bytes, installed.iter().sum::<u64>());
        assert_eq!(total.count, installed.len() as u64);
        assert!(total.reason.is_none());
    }

    #[test]
    fn only_rotated_logs_are_measured_and_removed() {
        let dir = Temp::new();
        let root = &dir.0;
        fs::write(root.join("studio.log"), b"live").unwrap();
        fs::write(root.join("owner.log.1"), b"rotated").unwrap();
        let total = measure(root, StorageGroup::Logs);
        assert_eq!(
            total.bytes,
            fs::metadata(root.join("owner.log.1")).unwrap().len()
        );
        assert!(total.reason.is_none());
        remove(root, StorageGroup::Logs).unwrap();
        assert!(!root.join("owner.log.1").exists());
        assert_eq!(fs::read(root.join("studio.log")).unwrap(), b"live");
    }
}
