use super::{ManagedOwner, Process, Stdio, platform};
use crate::launcher::maintenance::{MaintenanceAction, MaintenanceOutcome, MaintenanceReport};
use tokio::io::{AsyncRead, AsyncReadExt};

const MAINTENANCE_OUTPUT_BYTES: usize = 64 * 1024;

fn command(owner: &ManagedOwner, action: MaintenanceAction) -> Option<Process> {
    if !(owner.data.is_absolute()
        && owner.config.is_absolute()
        && owner.bundled.is_absolute()
        && owner.cwd.is_absolute())
    {
        return None;
    }
    let mut process = Process::new(&owner.bundled);
    platform::configure_owner(&mut process, owner.env.as_ref()?);
    process
        .arg("--config")
        .arg(&owner.config)
        .arg("--data-dir")
        .arg(&owner.data)
        .current_dir(&owner.cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(false);
    match action {
        MaintenanceAction::ClearLogs => process.args(["storage", "clear", "--logs"]),
        MaintenanceAction::Vacuum => process.args(["storage", "vacuum"]),
    };
    Some(process)
}

async fn capture(
    mut stream: impl AsyncRead + Unpin,
    remaining: &std::sync::atomic::AtomicUsize,
) -> std::io::Result<(Vec<u8>, bool)> {
    let mut output = Vec::new();
    let mut chunk = [0; 4096];
    let mut truncated = false;
    loop {
        let n = stream.read(&mut chunk).await?;
        if n == 0 {
            return Ok((output, truncated));
        }
        use std::sync::atomic::Ordering::Relaxed;
        let available = remaining
            .try_update(Relaxed, Relaxed, |old| Some(old.saturating_sub(n)))
            .expect("always update");
        let take = n.min(available);
        output.extend_from_slice(&chunk[..take]);
        truncated |= take != n;
    }
}

fn decode(
    action: MaintenanceAction,
    bytes: &[u8],
    success: bool,
) -> (Option<MaintenanceReport>, Option<String>) {
    let Some(value) = serde_json::from_slice::<serde_json::Value>(bytes).ok() else {
        return (None, None);
    };
    if value.get("ok").and_then(|v| v.as_bool()) != Some(success) {
        return (None, None);
    }
    let error = (!success)
        .then(|| value["error"]["message"].as_str().map(str::to_owned))
        .flatten();
    let result = if success {
        &value["result"]
    } else {
        &value["error"]["details"]
    };
    let report = (|| match action {
        MaintenanceAction::ClearLogs => Some(MaintenanceReport::Logs {
            removed: serde_json::from_value(result["removed"].clone()).ok()?,
            failures: serde_json::from_value(result["failures"].clone()).ok()?,
        }),
        MaintenanceAction::Vacuum if success => Some(MaintenanceReport::Vacuum {
            bytes_freed: result["bytes_freed"].as_u64()?,
            db_file_bytes_before: result["db_file_bytes_before"].as_u64()?,
            db_file_bytes_after: result["db_file_bytes_after"].as_u64()?,
            quick_check: result["quick_check"].as_str().map(str::to_owned),
        }),
        MaintenanceAction::Vacuum => None,
    })();
    (report, error)
}

/// The boolean is true only when no child was spawned or the child was reaped.
pub(super) async fn run(
    mut process: Process,
    action: MaintenanceAction,
) -> (MaintenanceOutcome, bool) {
    let Ok(mut child) = process.spawn() else {
        return (MaintenanceOutcome::SpawnFailed, true);
    };
    let stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");
    let remaining = std::sync::atomic::AtomicUsize::new(MAINTENANCE_OUTPUT_BYTES);
    let (status, stdout, stderr) = tokio::join!(
        child.wait(),
        capture(stdout, &remaining),
        capture(stderr, &remaining)
    );
    let Ok(status) = status else {
        return (MaintenanceOutcome::Unknown, false);
    };
    let (report, error) = match &stdout {
        Ok((bytes, false)) => decode(action, bytes, status.success()),
        _ => (None, None),
    };
    let truncated = stdout.as_ref().is_ok_and(|(_, truncated)| *truncated)
        || stderr.as_ref().is_ok_and(|(_, truncated)| *truncated);
    let stderr = stderr.map_or_else(
        |_| String::new(),
        |(bytes, _)| String::from_utf8_lossy(&bytes).into_owned(),
    );
    (
        retained_exit(
            status.success(),
            status.to_string(),
            report,
            error,
            stderr,
            truncated,
        ),
        true,
    )
}

fn retained_exit(
    success: bool,
    status: String,
    report: Option<MaintenanceReport>,
    error: Option<String>,
    stderr: String,
    truncated: bool,
) -> MaintenanceOutcome {
    let mut outcome = MaintenanceOutcome::Exited {
        success,
        status,
        report,
        error,
        stderr,
        truncated,
    };
    if serialized_len(&outcome) > MAINTENANCE_OUTPUT_BYTES {
        let MaintenanceOutcome::Exited {
            stderr, truncated, ..
        } = &mut outcome
        else {
            unreachable!()
        };
        stderr.clear();
        *truncated = true;
    }
    if serialized_len(&outcome) > MAINTENANCE_OUTPUT_BYTES {
        let MaintenanceOutcome::Exited { report, error, .. } = &mut outcome else {
            unreachable!()
        };
        *error = None;
        *report = None;
    }
    outcome
}

fn serialized_len(outcome: &MaintenanceOutcome) -> usize {
    struct Count(usize);
    impl std::io::Write for Count {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0 += bytes.len();
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut count = Count(0);
    serde_json::to_writer(&mut count, outcome).map_or(usize::MAX, |()| count.0)
}

impl ManagedOwner {
    pub(super) fn maintenance_command(&self, action: MaintenanceAction) -> Option<Process> {
        command(self, action)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partial_log_error_keeps_core_paths_but_vacuum_failure_never_claims_bytes() {
        let raw = br#"{"ok":false,"error":{"message":"partial","details":{"removed":["owner.log.1"],"failures":[{"path":"owner.log.2","reason":"denied"}],"bytes_freed":99}}}"#;
        let (report, error) = decode(MaintenanceAction::ClearLogs, raw, false);
        assert_eq!(error.as_deref(), Some("partial"));
        assert!(
            matches!(report, Some(MaintenanceReport::Logs { removed, failures }) if removed == ["owner.log.1"] && failures[0].path == "owner.log.2")
        );
        assert_eq!(decode(MaintenanceAction::Vacuum, raw, false).0, None);
    }

    #[test]
    fn retained_report_budget_includes_utf8_replacement_and_json_escaping() {
        let stderr =
            String::from_utf8_lossy(&vec![0xff; MAINTENANCE_OUTPUT_BYTES / 2]).into_owned();
        let outcome = retained_exit(true, "exit status: 0".into(), None, None, stderr, false);
        assert!(serialized_len(&outcome) <= MAINTENANCE_OUTPUT_BYTES);
        assert!(matches!(
            outcome,
            MaintenanceOutcome::Exited {
                success: true,
                truncated: true,
                ..
            }
        ));
        let report = MaintenanceReport::Logs {
            removed: vec!["\u{0}".repeat(MAINTENANCE_OUTPUT_BYTES / 5)],
            failures: vec![],
        };
        let outcome = retained_exit(
            false,
            "exit status: 1".into(),
            Some(report),
            None,
            String::new(),
            false,
        );
        assert!(serialized_len(&outcome) <= MAINTENANCE_OUTPUT_BYTES);
        assert!(matches!(
            outcome,
            MaintenanceOutcome::Exited {
                success: false,
                truncated: true,
                report: None,
                ..
            }
        ));
    }

    #[tokio::test]
    async fn both_streams_share_one_budget_and_drain() {
        let remaining = std::sync::atomic::AtomicUsize::new(MAINTENANCE_OUTPUT_BYTES);
        let stdout = vec![b'o'; MAINTENANCE_OUTPUT_BYTES / 2];
        let stderr = vec![b'e'; MAINTENANCE_OUTPUT_BYTES];
        let (out, err) = tokio::join!(
            capture(stdout.as_slice(), &remaining),
            capture(stderr.as_slice(), &remaining)
        );
        let (out, out_truncated) = out.unwrap();
        let (err, err_truncated) = err.unwrap();
        assert_eq!(out.len() + err.len(), MAINTENANCE_OUTPUT_BYTES);
        assert!(out_truncated || err_truncated);
    }
}
