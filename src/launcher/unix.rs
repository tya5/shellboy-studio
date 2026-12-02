use super::desktop::OwnerEnvironment;
use std::{
    fs::OpenOptions,
    os::unix::{fs::OpenOptionsExt, process::CommandExt},
    path::Path,
    time::Duration,
};
use tokio::{
    process::{Child, Command as Process},
    time::timeout,
};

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

pub(super) async fn stop_child(
    child: Option<Child>,
    _data_dir: &Path,
    _instance_id: Option<&str>,
    budget: Option<std::time::Duration>,
) -> bool {
    let Some(child) = child else { return false };
    let pid = child.id();
    super::desktop::stop_owned_child(
        child,
        async move {
            // The owned Child has not been reaped, so its PID cannot be reused here.
            pid.is_some_and(|pid| unsafe { libc::kill(pid as libc::pid_t, libc::SIGTERM) == 0 })
        },
        budget,
    )
    .await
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

pub(super) fn check_file(file: &std::fs::File) -> std::io::Result<()> {
    if file.metadata()?.is_file() {
        Ok(())
    } else {
        Err(std::io::Error::other("not a regular file"))
    }
}
