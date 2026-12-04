//! Install bundled documentation for local Studio use.
use std::{
    fs, io,
    path::{Path, PathBuf},
};

#[doc(hidden)]
pub static ACCESS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub(crate) const COPY_NAMES: [&str; 2] = ["user-guide.md", "app-guide.md"];

pub fn install(data_dir: &Path, guide: &str) -> io::Result<PathBuf> {
    let folder = std::path::absolute(data_dir.join("studio").join("docs"))?;
    fs::create_dir_all(&folder)?;
    fs::write(folder.join(COPY_NAMES[0]), guide)?;
    fs::write(folder.join(COPY_NAMES[1]), crate::apps::GUIDE)?;
    Ok(folder)
}
