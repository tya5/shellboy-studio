use std::path::{Path, PathBuf};

pub(super) fn core_working_directory(
    incoming: &Path,
    home: Option<&Path>,
    openable: impl Fn(&Path) -> bool,
) -> PathBuf {
    if incoming.as_os_str() == "/"
        && let Some(home) = home
        && home.is_absolute()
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
    fn core_command_starts_in_home_only_from_macos_root() {
        for (incoming, home, openable, expected) in [
            ("/", Some("/home"), true, "/home"),
            ("/work", Some("/home"), true, "/work"),
            ("/.", Some("/home"), true, "/."),
            ("/", Some("relative"), true, "/"),
            ("/", Some("/home"), false, "/"),
            ("/", None, true, "/"),
        ] {
            let mut command = std::process::Command::new("fixture-core");
            command.current_dir(core_working_directory(
                Path::new(incoming),
                home.map(Path::new),
                |_| openable,
            ));
            assert_eq!(
                command.get_current_dir().map(Path::as_os_str),
                Some(Path::new(expected).as_os_str()),
                "{incoming} {home:?} {openable}"
            );
        }
    }
}
