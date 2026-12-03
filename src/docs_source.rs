//! Install bundled documentation for local Studio use.
use std::{
    fs, io,
    path::{Path, PathBuf},
};

pub fn install(data_dir: &Path, guide: &str) -> io::Result<PathBuf> {
    let folder = std::path::absolute(data_dir.join("studio").join("docs"))?;
    fs::create_dir_all(&folder)?;
    fs::write(folder.join("user-guide.md"), guide)?;
    fs::write(folder.join("app-guide.md"), crate::apps::GUIDE)?;
    Ok(folder)
}
