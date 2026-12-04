//! Install bundled documentation for local Studio use.
use std::{
    fs, io,
    path::{Path, PathBuf},
};

pub(crate) fn generated_directory(data: &Path) -> PathBuf {
    data.join("studio").join("docs")
}

pub(crate) struct GeneratedCopy {
    pub path: PathBuf,
    contents: fn(&str) -> &str,
}

pub(crate) fn generated_outputs(folder: &Path) -> impl Iterator<Item = GeneratedCopy> {
    [
        GeneratedCopy {
            path: folder.join("user-guide.md"),
            contents: |guide| guide,
        },
        GeneratedCopy {
            path: folder.join("app-guide.md"),
            contents: |_| crate::apps::GUIDE,
        },
    ]
    .into_iter()
}

pub fn install(data_dir: &Path, guide: &str) -> io::Result<PathBuf> {
    let folder = std::path::absolute(generated_directory(data_dir))?;
    fs::create_dir_all(&folder)?;
    for copy in generated_outputs(&folder) {
        fs::write(copy.path, (copy.contents)(guide))?;
    }
    Ok(folder)
}
