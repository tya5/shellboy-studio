//! Bounded metadata-only directory browsing on the bridge machine.
//! The single listing budget is 200 directory entries examined per request, including skipped
//! entries, so at most 200 rows can be returned. A lookahead only marks the slice partial.
//! Exact typed paths resolve independently of the listing budget.

use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
};

const LISTING_BUDGET: usize = 200;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Browse {
    pub instance_id: String,
    path: Option<String>,
    hidden: bool,
}

#[derive(Serialize)]
struct Entry {
    name: String,
    path: String,
    folder: bool,
    kind: Option<shellboy::protocol::AttachmentKind>,
    bytes: Option<u64>,
    modified: Option<u64>,
}

impl Entry {
    fn from_metadata(path: &Path, name: String, metadata: &fs::Metadata) -> io::Result<Self> {
        Ok(Self {
            name,
            path: display(path)?,
            folder: metadata.is_dir(),
            kind: metadata
                .is_file()
                .then(|| shellboy::attachments::infer_kind(path)),
            bytes: metadata.is_file().then_some(metadata.len()),
            modified: metadata
                .modified()
                .ok()
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|time| time.as_secs()),
        })
    }
}

fn display(path: &Path) -> io::Result<String> {
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "Path is not valid Unicode"))
}

pub(crate) fn browse(args: Browse) -> io::Result<serde_json::Value> {
    browse_with(args, home_dir(), |dir, hidden| {
        list_directory(fs::read_dir(dir)?, hidden)
    })
}

fn browse_with(
    args: Browse,
    home: Option<PathBuf>,
    list: impl FnOnce(&Path, bool) -> io::Result<(Vec<Entry>, bool)>,
) -> io::Result<serde_json::Value> {
    let input = args
        .path
        .map(PathBuf::from)
        .or_else(|| home.clone())
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "Home folder is unavailable"))?;
    if !input.is_absolute() || input.as_os_str().len() > 4096 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Enter an absolute path",
        ));
    }
    let path = input.canonicalize()?;
    let metadata = path.metadata()?;
    let hidden_path = |value: &Path| {
        value.components().any(|part| match part {
            std::path::Component::Normal(name) => {
                name.to_str().is_some_and(|name| name.starts_with('.'))
            }
            _ => false,
        })
    };
    if !args.hidden && (hidden_path(&input) || hidden_path(&path)) {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "Turn on Show hidden items to select this path",
        ));
    }
    let (dir, file) = if metadata.is_dir() {
        (path.as_path(), None)
    } else if metadata.is_file() {
        (
            path.parent()
                .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "No parent folder"))?,
            Some(Entry::from_metadata(
                &path,
                display(path.file_name().map(Path::new).unwrap_or(&path))?,
                &metadata,
            )?),
        )
    } else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Not a file or folder",
        ));
    };
    let (entries, listing_status) = match list(dir, args.hidden) {
        Ok((entries, true)) => (entries, "truncated"),
        Ok((entries, false)) => (entries, "complete"),
        Err(_) => (Vec::new(), "unavailable"),
    };
    let mut ancestors = dir.ancestors().skip(1).map(|part| {
        Ok(serde_json::json!({"name": display(part.file_name().map(Path::new).unwrap_or(part))?, "path":display(part)?}))
    }).collect::<io::Result<Vec<_>>>()?;
    ancestors.reverse();
    Ok(
        serde_json::json!({"directory": display(dir)?, "ancestors": ancestors, "home": home.as_deref().and_then(|path| display(path).ok()), "file": file, "entries": entries, "listing_status": listing_status}),
    )
}

fn list_directory(items: fs::ReadDir, hidden: bool) -> io::Result<(Vec<Entry>, bool)> {
    let mut entries = Vec::new();
    let mut truncated = false;
    for (index, item) in items.enumerate() {
        if index >= LISTING_BUDGET {
            truncated = true;
            break;
        }
        let item = item?;
        let Ok(name) = item.file_name().into_string() else {
            continue;
        };
        if !hidden && name.starts_with('.') {
            continue;
        }
        let Ok(metadata) = item.metadata() else {
            continue;
        };
        if !metadata.is_file() && !metadata.is_dir() {
            continue;
        }
        entries.push(Entry::from_metadata(&item.path(), name, &metadata)?);
    }
    Ok((entries, truncated))
}

fn home_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    let name = "USERPROFILE";
    #[cfg(not(windows))]
    let name = "HOME";
    std::env::var_os(name)
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolved_file_survives_unavailable_home_and_parent_listing() {
        let dir = std::env::temp_dir().join(format!("studio-picker-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let file = dir.join("selected.md");
        fs::write(&file, "fixture").unwrap();
        let result = browse_with(
            Browse {
                instance_id: "fixture".into(),
                path: Some(display(&file).unwrap()),
                hidden: true,
            },
            None,
            |_, _| {
                Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "unavailable listing",
                ))
            },
        );
        let expected = display(&file.canonicalize().unwrap()).unwrap();
        fs::remove_dir_all(dir).unwrap();
        let result = result.unwrap();
        assert_eq!(result["file"]["path"], expected);
        assert_eq!(result["file"]["kind"], "file");
        assert!(result["home"].is_null());
        assert_eq!(result["entries"], serde_json::json!([]));
        assert_eq!(result["listing_status"], "unavailable");
    }

    #[test]
    fn typed_hidden_file_requires_visibility_and_listing_has_ordered_ancestors() {
        let dir = std::env::temp_dir().join(format!("studio-picker-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let file = dir.join(".instructions.md");
        fs::write(&file, "instructions").unwrap();
        let read = |hidden| {
            browse(Browse {
                instance_id: "fixture".into(),
                path: Some(display(&file).unwrap()),
                hidden,
            })
        };
        assert_eq!(read(false).unwrap_err().kind(), io::ErrorKind::NotFound);
        let shown = read(true).unwrap();
        let canonical = file.canonicalize().unwrap();
        assert_eq!(shown["file"]["path"], display(&canonical).unwrap());
        assert!(
            shown["entries"]
                .as_array()
                .unwrap()
                .iter()
                .any(|entry| entry["path"] == shown["file"]["path"])
        );
        let ancestors = shown["ancestors"].as_array().unwrap();
        assert_eq!(
            ancestors.last().unwrap()["path"],
            display(canonical.parent().unwrap().parent().unwrap()).unwrap()
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn partial_listing_keeps_exact_file_resolution() {
        let dir = std::env::temp_dir().join(format!("studio-picker-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        for index in 0..=LISTING_BUDGET {
            fs::write(dir.join(format!("entry-{index:03}.md")), "fixture").unwrap();
        }
        let query = |path: &Path| {
            browse(Browse {
                instance_id: "fixture".into(),
                path: Some(display(path).unwrap()),
                hidden: false,
            })
            .unwrap()
        };
        let listing = query(&dir);
        assert_eq!(listing["listing_status"], "truncated");
        let rows = listing["entries"].as_array().unwrap();
        assert_eq!(rows.len(), LISTING_BUDGET);
        let canonical = dir.canonicalize().unwrap();
        let unlisted = (0..=LISTING_BUDGET)
            .map(|index| canonical.join(format!("entry-{index:03}.md")))
            .find(|path| !rows.iter().any(|row| row["path"] == display(path).unwrap()))
            .unwrap();
        let exact = query(&unlisted);
        assert_eq!(exact["file"]["path"], display(&unlisted).unwrap());
        assert_eq!(exact["file"]["bytes"], 7);
        assert_eq!(exact["file"]["kind"], "file");
        fs::remove_dir_all(dir).unwrap();
    }
}
