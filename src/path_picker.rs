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
    bytes: Option<u64>,
    modified: Option<u64>,
}

fn display(path: &Path) -> io::Result<String> {
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "Path is not valid Unicode"))
}

pub(crate) fn browse(args: Browse) -> io::Result<serde_json::Value> {
    let home = home_dir()
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "Home folder is unavailable"))?;
    let input = args.path.map(PathBuf::from).unwrap_or_else(|| home.clone());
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
            Some(display(&path)?),
        )
    } else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "Not a file or folder",
        ));
    };
    let mut entries = Vec::new();
    let mut truncated = false;
    for (index, item) in fs::read_dir(dir)?.enumerate() {
        if index >= LISTING_BUDGET {
            truncated = true;
            break;
        }
        let item = item?;
        let Ok(name) = item.file_name().into_string() else {
            continue;
        };
        if !args.hidden && name.starts_with('.') {
            continue;
        }
        let Ok(metadata) = item.metadata() else {
            continue;
        };
        if !metadata.is_file() && !metadata.is_dir() {
            continue;
        }
        entries.push(Entry {
            name,
            path: display(&item.path())?,
            folder: metadata.is_dir(),
            bytes: metadata.is_file().then_some(metadata.len()),
            modified: metadata
                .modified()
                .ok()
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|time| time.as_secs()),
        });
    }
    let mut ancestors = dir.ancestors().skip(1).map(|part| {
        Ok(serde_json::json!({"name": display(part.file_name().map(Path::new).unwrap_or(part))?, "path":display(part)?}))
    }).collect::<io::Result<Vec<_>>>()?;
    ancestors.reverse();
    Ok(
        serde_json::json!({"directory": display(dir)?, "ancestors": ancestors, "home": display(&home)?, "file": file, "entries": entries, "truncated": truncated}),
    )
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
        assert_eq!(shown["file"], display(&canonical).unwrap());
        assert!(
            shown["entries"]
                .as_array()
                .unwrap()
                .iter()
                .any(|entry| entry["path"] == shown["file"])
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
        assert_eq!(listing["truncated"], true);
        let rows = listing["entries"].as_array().unwrap();
        assert_eq!(rows.len(), LISTING_BUDGET);
        let canonical = dir.canonicalize().unwrap();
        let unlisted = (0..=LISTING_BUDGET)
            .map(|index| canonical.join(format!("entry-{index:03}.md")))
            .find(|path| !rows.iter().any(|row| row["path"] == display(path).unwrap()))
            .unwrap();
        assert_eq!(query(&unlisted)["file"], display(&unlisted).unwrap());
        fs::remove_dir_all(dir).unwrap();
    }
}
