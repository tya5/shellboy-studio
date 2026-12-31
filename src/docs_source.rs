//! Install bundled documentation for local Studio use.
use std::{
    fs, io,
    path::{Path, PathBuf},
};

/// The Docs source name of the bundled guides: what Studio registers and what its pointer names.
pub const GUIDE_SOURCE: &str = "studio-guide";

pub(crate) fn generated_directory(data: &Path) -> PathBuf {
    data.join("studio").join("docs")
}

pub(crate) struct GeneratedCopy {
    pub path: PathBuf,
    contents: Contents,
}

enum Contents {
    User,
    Bundled(&'static str),
}

pub(crate) fn generated_outputs(folder: &Path) -> impl Iterator<Item = GeneratedCopy> {
    [
        GeneratedCopy {
            path: folder.join("user-guide.md"),
            contents: Contents::User,
        },
        GeneratedCopy {
            path: folder.join("app-guide.md"),
            contents: Contents::Bundled(crate::apps::GUIDE),
        },
        GeneratedCopy {
            path: folder.join("agent-guide.md"),
            contents: Contents::Bundled(include_str!("../docs/guides/agent-guide.md")),
        },
        GeneratedCopy {
            path: folder.join("enrolled-answers.md"),
            contents: Contents::Bundled(include_str!("../docs/guides/enrolled-answers.md")),
        },
    ]
    .into_iter()
    .chain(viewers(folder))
}

fn viewers(folder: &Path) -> impl Iterator<Item = GeneratedCopy> + '_ {
    macro_rules! viewer {
        ($name:literal) => {
            (
                $name,
                include_str!(concat!("../docs/guides/viewers/", $name, "/app.json")),
                include_str!(concat!("../docs/guides/viewers/", $name, "/index.html")),
            )
        };
    }
    [
        viewer!("file-viewer"),
        viewer!("diff-viewer"),
        viewer!("table-viewer"),
    ]
    .into_iter()
    .flat_map(move |(name, manifest, html)| {
        let dir = folder.join("viewers").join(name);
        [
            ("app.json", manifest),
            ("index.html", html),
            (
                "viewer.js",
                include_str!("../docs/guides/viewers/viewer.js"),
            ),
            (
                "viewer-content.js",
                include_str!("../docs/guides/viewers/viewer-content.js"),
            ),
            (
                "viewer.css",
                include_str!("../docs/guides/viewers/viewer.css"),
            ),
        ]
        .map(|(file, contents)| GeneratedCopy {
            path: dir.join(file),
            contents: Contents::Bundled(contents),
        })
    })
}

pub fn install(data_dir: &Path, guide: &str) -> io::Result<PathBuf> {
    let folder = std::path::absolute(generated_directory(data_dir))?;
    fs::create_dir_all(&folder)?;
    for copy in generated_outputs(&folder) {
        fs::create_dir_all(copy.path.parent().expect("guide copy has a parent"))?;
        fs::write(
            copy.path,
            match copy.contents {
                Contents::User => guide,
                Contents::Bundled(text) => text,
            },
        )?;
    }
    Ok(folder)
}

/// Declare the guide pointer and available Docs sources independently for managed startup.
#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
pub fn guide_args(data: &Path, recipes: Option<&Path>) -> Vec<std::ffi::OsString> {
    let mut args = Vec::new();
    let pointer = data.join("studio").join("agent-pointer.md");
    if pointer.is_file() {
        args.extend(["--instructions".into(), pointer.into_os_string()]);
    }
    for (name, path) in [
        (GUIDE_SOURCE, Some(generated_directory(data))),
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

#[cfg(test)]
mod tests {
    /// Every bundled guide must be installed, so Docs search can reach it.
    #[test]
    fn every_bundled_guide_is_a_generated_output() {
        let folder = std::path::Path::new("docs-out");
        let outputs: Vec<_> = super::generated_outputs(folder)
            .map(|copy| copy.path)
            .collect();
        let guides = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("docs/guides");
        let mut seen = 0;
        for entry in std::fs::read_dir(guides).unwrap() {
            let name = entry.unwrap().file_name();
            let name = name.to_str().unwrap();
            if name.ends_with(".md") {
                seen += 1;
                assert!(
                    outputs.contains(&folder.join(name)),
                    "{name} is not installed through generated_outputs"
                );
            }
        }
        assert!(seen >= 3, "guide folder scan found {seen} guides");
    }
}
