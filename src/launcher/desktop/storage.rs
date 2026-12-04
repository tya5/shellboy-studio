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
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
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
            file(&studio.join("agent-guide.md"))?;
            file(&studio.join("agent-pointer.md"))?;
            let docs = studio.join("docs");
            if optional(directory(&docs))?.is_some() {
                file(&docs.join("user-guide.md"))?;
                file(&docs.join("app-guide.md"))?;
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

pub(super) fn remove(root: &Path, data: &Path, group: StorageGroup) -> Result<()> {
    // A path match cannot establish what an independently started owner registered.
    if group == StorageGroup::Guides {
        return Err(Error::other(
            "Studio cannot confirm that the generated guide copies are not in use by Core",
        ));
    }
    visit(root, data, group, |path, _| fs::remove_file(path))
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
