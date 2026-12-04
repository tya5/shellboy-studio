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

/// The same instance-only guide inputs are used for managed startup and manual setup.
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

pub(crate) fn serve_line(data: &Path, recipes: Option<&Path>, powershell: bool) -> Option<String> {
    if !data.is_absolute() || recipes.is_some_and(|path| !path.is_absolute()) {
        return None;
    }
    let args = guide_args(data, recipes);
    if args.is_empty() {
        return None;
    }
    let mut line = String::from("shellboy serve");
    for pair in args.as_chunks::<2>().0 {
        let value = pair[1].to_str()?;
        if value.len() > 4096 || value.chars().any(char::is_control) {
            return None;
        }
        line.push(' ');
        line.push_str(pair[0].to_str()?);
        line.push_str(" '");
        if powershell {
            for c in value.chars() {
                if matches!(c, '\'' | '\u{2018}' | '\u{2019}' | '\u{201a}' | '\u{201b}') {
                    line.push(c);
                }
                line.push(c);
            }
        } else {
            line.push_str(&value.replace('\'', "'\\''"));
        }
        line.push('\'');
    }
    Some(line)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serve_line_quotes_only_available_fixed_guide_inputs() {
        struct Scratch(PathBuf);
        impl Drop for Scratch {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }
        let root = std::env::temp_dir().join(format!(
            "studio-serve-line-{}",
            crate::auth::random_hex().unwrap()
        ));
        fs::create_dir(&root).unwrap();
        let root = Scratch(root);
        let data = root.0.join("guide's data $HOME");
        let recipes = root.0.join("recipes");
        assert!(serve_line(&data, Some(&recipes), false).is_none());
        let docs = install(&data, "fixture").unwrap();
        let pointer = data.join("studio").join("agent-pointer.md");
        fs::write(&pointer, "fixture").unwrap();
        let line = serve_line(&data, Some(&recipes), true).unwrap();
        assert_eq!(
            line,
            format!(
                "shellboy serve --instructions '{}' --docs-source 'studio-guide={}'",
                pointer.display().to_string().replace('\'', "''"),
                docs.display().to_string().replace('\'', "''")
            )
        );
        fs::create_dir(&recipes).unwrap();
        let line = serve_line(&data, Some(&recipes), false).unwrap();
        #[cfg(unix)]
        {
            // Let the shell decode the line against an inert shellboy function.
            let command = format!("shellboy() {{ printf '%s\\0' \"$@\"; }}; {line}");
            let output = std::process::Command::new("/bin/sh")
                .args(["-c", &command])
                .output()
                .unwrap();
            assert!(output.status.success());
            let args = std::str::from_utf8(&output.stdout)
                .unwrap()
                .trim_end_matches('\0');
            assert_eq!(
                args.split('\0')
                    .map(std::ffi::OsString::from)
                    .collect::<Vec<_>>(),
                std::iter::once("serve".into())
                    .chain(guide_args(&data, Some(&recipes)))
                    .collect::<Vec<_>>()
            );
        }
        #[cfg(not(unix))]
        assert!(line.contains("studio-recipes="));
    }
}
