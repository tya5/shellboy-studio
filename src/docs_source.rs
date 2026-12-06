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

/// Declare the guide pointer and available Docs sources independently for managed startup.
#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
pub(crate) fn guide_args(data: &Path, recipes: Option<&Path>) -> Vec<std::ffi::OsString> {
    let mut args = Vec::new();
    let pointer = data.join("studio").join("agent-pointer.md");
    if pointer.is_file() {
        args.extend(["--instructions".into(), pointer.into_os_string()]);
    }
    for (name, path) in [
        ("studio-guide", Some(generated_directory(data))),
        ("studio-recipes", recipes.map(Path::to_owned)),
    ] {
        if let Some(path) = path.filter(|path| path.is_dir()) {
            let mut source = std::ffi::OsString::from(name);
            source.push("=");
            source.push(path);
            args.extend(["--docs-source".into(), source]);
        }
    }
    args
}
