use std::{path::Path, time::Duration};
use tokio::{
    process::{Child, Command as Process},
    time::timeout,
};

pub(super) async fn stop_child(child: Option<Child>, _data_dir: &Path, _instance_id: Option<&str>) {
    let Some(mut child) = child else {
        return;
    };
    if let Some(pid) = child.id() {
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

pub(super) fn check_file(file: &std::fs::File) -> std::io::Result<()> {
    if file.metadata()?.is_file() {
        Ok(())
    } else {
        Err(std::io::Error::other("not a regular file"))
    }
}
