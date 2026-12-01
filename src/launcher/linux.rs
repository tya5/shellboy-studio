use super::desktop::{OwnerEnvironment, io};
use std::{
    ffi::OsString,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::process::{Child, Command as Process};

pub(super) fn bundled_core(exe: &Path) -> Result<PathBuf, String> {
    Ok(exe.with_file_name("shellboy"))
}

pub(super) use super::unix::{
    check_directory, check_file, configure_owner, detach, process_start, protect_file, stop_child,
};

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
    Forced,
}

const RETIRE_GRACE_SECS: u64 = 15;
const RETIRE_REAP_SECS: u64 = 5;

pub(super) async fn wait_for_payload(
    mut child: Child,
    retirement: super::desktop::Retirement,
    retire_now: bool,
) -> Result<PayloadOutcome, String> {
    if retire_now || retirement.cancel.is_cancelled() {
        return retire_bundle_server(child, retirement).await;
    }
    tokio::select! {
        status = child.wait() => {
            retirement.stop();
            Ok(PayloadOutcome::Exited(status.map_err(io)?))
        }
        _ = retirement.cancelled() => retire_bundle_server(child, retirement).await,
    }
}

async fn retire_bundle_server(
    mut child: Child,
    retirement: super::desktop::Retirement,
) -> Result<PayloadOutcome, String> {
    if let Some(status) = child.try_wait().map_err(io)? {
        retirement.stop();
        return Ok(PayloadOutcome::Exited(status));
    }
    let mut signal_error = None;
    if let Some(pid) = child.id() {
        // The owned Child is still unreaped here, so its PID cannot have been reused.
        let result = unsafe { libc::kill(pid as libc::pid_t, libc::SIGTERM) };
        if result != 0 {
            let error = std::io::Error::last_os_error();
            if error.raw_os_error() != Some(libc::ESRCH) {
                signal_error = Some(io(error));
            }
        }
    }
    let (status, forced) =
        match tokio::time::timeout(Duration::from_secs(RETIRE_GRACE_SECS), child.wait()).await {
            Ok(status) => (status.map_err(io)?, false),
            Err(_) => {
                let force_error = child.start_kill().err().map(io);
                let status =
                    tokio::time::timeout(Duration::from_secs(RETIRE_REAP_SECS), child.wait())
                        .await
                        .map_err(|_| {
                            format!(
                                "Timed out reaping the retired Studio bundle server{}",
                                force_error
                                    .as_deref()
                                    .map_or_else(String::new, |error| format!(": {error}"))
                            )
                        })?
                        .map_err(io)?;
                if let Some(error) = force_error {
                    retirement.stop();
                    return Err(format!(
                        "Could not force-kill retired Studio bundle server: {error}"
                    ));
                }
                (status, true)
            }
        };
    retirement.stop();
    if let Some(error) = signal_error {
        return Err(format!(
            "Could not send SIGTERM to Studio bundle server: {error}"
        ));
    }
    Ok(if forced {
        PayloadOutcome::Forced
    } else if status.success() {
        PayloadOutcome::Retired
    } else {
        PayloadOutcome::Exited(status)
    })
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

    #[tokio::test]
    async fn payload_wait_reports_typed_child_exit_outcome() {
        let success = Process::new("/bin/sh")
            .args(["-c", "exit 0"])
            .spawn()
            .unwrap();
        assert!(matches!(
            wait_for_payload(success, super::super::desktop::Retirement::register().unwrap(), false).await.unwrap(),
            PayloadOutcome::Exited(status) if status.success()
        ));

        let failure = Process::new("/bin/sh")
            .args(["-c", "exit 7"])
            .spawn()
            .unwrap();
        assert!(matches!(
            wait_for_payload(failure, super::super::desktop::Retirement::register().unwrap(), false).await.unwrap(),
            PayloadOutcome::Exited(status) if status.code() == Some(7)
        ));
    }

    #[tokio::test]
    async fn retirement_does_not_signal_a_child_after_try_wait_reaped_it() {
        let mut child = Process::new("/bin/sh")
            .args(["-c", "exit 0"])
            .spawn()
            .unwrap();
        let status = tokio::time::timeout(Duration::from_secs(RETIRE_REAP_SECS), child.wait())
            .await
            .expect("witness child did not exit before watchdog")
            .unwrap();
        assert!(status.success());
        assert!(matches!(
            wait_for_payload(
                child,
                super::super::desktop::Retirement::register().unwrap(),
                true
            )
            .await
            .unwrap(),
            PayloadOutcome::Exited(status) if status.success()
        ));
    }
}
