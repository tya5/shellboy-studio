use super::desktop::{OwnerEnvironment, io};
use std::{
    ffi::OsString,
    fs::{File, OpenOptions},
    io::BufRead,
    os::unix::{fs::OpenOptionsExt, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Stdio},
    time::Duration,
};
use tokio::{
    process::{Child as TokioChild, Command as Process},
    time::timeout,
};

pub(super) fn bundled_core(exe: &Path) -> Result<PathBuf, String> {
    Ok(exe.with_file_name("shellboy"))
}

pub(super) fn detach(command: &mut std::process::Command) {
    command.process_group(0);
}
pub(super) fn configure_owner(command: &mut Process, env: &OwnerEnvironment) {
    command.env_clear().envs(env.vars.iter().cloned());
}
pub(super) fn protect_file(options: &mut OpenOptions, private: bool) {
    options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    if private {
        options.mode(0o600);
    }
}
pub(super) fn check_file(file: &File) -> std::io::Result<()> {
    if file.metadata()?.is_file() {
        Ok(())
    } else {
        Err(std::io::Error::other("not a regular file"))
    }
}
pub(super) fn check_directory(_: &Path) -> std::io::Result<()> {
    Ok(())
}

fn owner_environment_vars(
    bin: &Path,
    current: impl IntoIterator<Item = (OsString, OsString)>,
) -> Vec<(OsString, OsString)> {
    let mut env = current.into_iter().collect::<Vec<_>>();
    let inherited_path = env
        .iter()
        .rev()
        .find(|(key, _)| key == "PATH")
        .map(|(_, value)| value.clone())
        .unwrap_or_default();
    env.retain(|(key, _)| key != "PATH" && key != "SHELLBOY_DATA_DIR" && key != "SHELLBOY_CONFIG");
    let mut path = bin.as_os_str().to_os_string();
    path.push(":");
    path.push(inherited_path);
    env.push((OsString::from("PATH"), path));
    env
}

pub(super) async fn owner_environment(bin: &Path) -> Result<OwnerEnvironment, String> {
    Ok(OwnerEnvironment {
        vars: owner_environment_vars(bin, std::env::vars_os()),
        warning: None,
    })
}

pub(super) async fn retain_payload(mut child: Child) -> Result<(), String> {
    let output = child
        .stdout
        .take()
        .ok_or("bundle server readiness pipe is missing")?;
    let ready = tokio::task::spawn_blocking(move || {
        let mut reader = std::io::BufReader::new(output);
        let mut line = String::new();
        reader.read_line(&mut line)?;
        let status = child.wait()?;
        Ok::<_, std::io::Error>((line, status))
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(io)?;
    if !ready.0.starts_with("open http://") {
        return Err(format!(
            "bundled Core did not report ready before the bundle server exited ({})",
            ready.1
        ));
    }
    eprintln!(
        "shellboy-studio: bundled Core ready; keeping the AppImage payload available until Studio exits"
    );
    Ok(())
}

pub(super) async fn stop_child(child: Option<Child>, _data_dir: &Path, _instance_id: Option<&str>) {
    let Some(mut child) = child else {
        return;
    };
    if let Some(pid) = child.id() {
        // Only signal the unreaped child, never an owner identified by discovery.
        let _ = Process::new("/bin/kill")
            .args(["-TERM", &pid.to_string()])
            .status()
            .await;
    }
    if timeout(Duration::from_secs(15), child.wait())
        .await
        .is_err()
    {
        let _ = child.kill().await;
    }
}

pub(super) async fn process_start(pid: u32) -> Option<String> {
    let out = timeout(
        Duration::from_secs(1),
        Process::new("/bin/ps")
            .args(["-o", "lstart=", "-p", &pid.to_string()])
            .env("LC_ALL", "C")
            .kill_on_drop(true)
            .output(),
    )
    .await
    .ok()?
    .ok()?;
    out.status
        .success()
        .then(|| String::from_utf8_lossy(&out.stdout).trim().to_owned())
        .filter(|s| !s.is_empty())
}

pub(super) async fn open_browser(url: &str) -> Result<(), String> {
    let status = Process::new("xdg-open")
        .arg(url)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .await
        .map_err(io)?;
    if !status.success() {
        return Err("Could not open Studio in the default browser".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn environment_preserves_desktop_session_and_prepends_bundled_tools() {
        let env = owner_environment_vars(
            Path::new("/app/usr/bin"),
            [
                ("DISPLAY".into(), ":0".into()),
                ("PATH".into(), "/usr/bin".into()),
                ("SHELLBOY_DATA_DIR".into(), "/wrong".into()),
                ("XDG_SESSION_TYPE".into(), "wayland".into()),
            ],
        );
        assert!(env.contains(&("DISPLAY".into(), ":0".into())));
        assert!(env.contains(&("XDG_SESSION_TYPE".into(), "wayland".into())));
        assert!(!env.iter().any(|(key, _)| key == "SHELLBOY_DATA_DIR"));
        assert!(
            env.iter()
                .any(|(key, value)| key == "PATH" && value == "/app/usr/bin:/usr/bin")
        );
    }
}
