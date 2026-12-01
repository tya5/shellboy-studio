use super::desktop::{OwnerEnvironment, io};
use std::{
    ffi::OsString,
    fs::OpenOptions,
    os::unix::{fs::OpenOptionsExt, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Stdio},
    time::Duration,
};
use tokio::process::{Child as TokioChild, Command as Process};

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

pub(super) enum PayloadOutcome {
    Exited(std::process::ExitStatus),
    Retired,
}

pub(super) async fn wait_for_payload(child: Child) -> Result<PayloadOutcome, String> {
    let mut child = TokioChild::from_std(child).map_err(io)?;
    let mut terminate =
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(signal) => signal,
            Err(error) => {
                let _ = retire_bundle_server(child).await;
                return Err(io(error));
            }
        };
    let mut interrupt =
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::interrupt()) {
            Ok(signal) => signal,
            Err(error) => {
                let _ = retire_bundle_server(child).await;
                return Err(io(error));
            }
        };
    let status = tokio::select! {
        status = child.wait() => Some(status.map_err(io)?),
        _ = terminate.recv() => None,
        _ = interrupt.recv() => None,
    };
    if let Some(status) = status {
        return Ok(PayloadOutcome::Exited(status));
    }
    retire_bundle_server(child).await?;
    Ok(PayloadOutcome::Retired)
}

pub(super) async fn retire_bundle_server(mut child: TokioChild) -> Result<(), String> {
    let _ = child.start_kill();
    if let Ok(status) = tokio::time::timeout(Duration::from_secs(15), child.wait()).await {
        return status.map(|_| ()).map_err(io);
    }
    let _ = child.start_kill();
    tokio::time::timeout(Duration::from_secs(5), child.wait())
        .await
        .map_err(|_| "Timed out reaping the retired Studio bundle server".to_owned())?
        .map(|_| ())
        .map_err(io)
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

pub(super) use super::unix::{check_file, process_start, stop_child};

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

    #[tokio::test]
    async fn payload_wait_reports_typed_child_exit_outcome() {
        let success = std::process::Command::new("/bin/sh")
            .args(["-c", "exit 0"])
            .spawn()
            .unwrap();
        assert!(matches!(
            wait_for_payload(success).await.unwrap(),
            PayloadOutcome::Exited(status) if status.success()
        ));

        let failure = std::process::Command::new("/bin/sh")
            .args(["-c", "exit 7"])
            .spawn()
            .unwrap();
        assert!(matches!(
            wait_for_payload(failure).await.unwrap(),
            PayloadOutcome::Exited(status) if status.code() == Some(7)
        ));
    }
}
