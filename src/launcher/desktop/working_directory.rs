use std::path::{Path, PathBuf};

pub(super) fn core_working_directory(
    incoming: &Path,
    desktop_default: Option<&Path>,
    home: Option<&Path>,
    resolve: impl Fn(&Path) -> Option<PathBuf>,
    openable: impl Fn(&Path) -> bool,
) -> PathBuf {
    if let (Some(default), Some(home)) = (desktop_default, home)
        && let (Some(incoming), Some(default)) = (resolve(incoming), resolve(default))
        && incoming == default
        && openable(home)
    {
        return home.to_owned();
    }
    incoming.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn core_command_starts_in_home_only_from_the_desktop_default() {
        let path = |name: &str| PathBuf::from(name);
        for (incoming, default, home, openable, expected) in [
            ("/", Some("/"), Some("home"), true, "home"),
            ("app", Some("app"), Some("home"), true, "home"),
            ("app-alias", Some("app"), Some("home"), true, "home"),
            ("work", Some("app"), Some("home"), true, "work"),
            ("app", Some("app"), None, true, "app"),
            ("app", Some("app"), Some("home"), false, "app"),
            (
                "unresolved",
                Some("unresolved"),
                Some("home"),
                true,
                "unresolved",
            ),
            ("app", None, Some("home"), true, "app"),
        ] {
            let mut command = std::process::Command::new("fixture-core");
            command.current_dir(core_working_directory(
                Path::new(incoming),
                default.map(Path::new),
                home.map(Path::new),
                |p| match p.to_str().unwrap() {
                    "app-alias" => Some(path("app")),
                    "unresolved" => None,
                    _ => Some(p.to_owned()),
                },
                |_| openable,
            ));
            assert_eq!(
                command.get_current_dir(),
                Some(Path::new(expected)),
                "{incoming}"
            );
        }
    }
}
