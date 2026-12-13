use super::*;

#[test]
fn rejects_nonpaired_reply_versions_and_extra_fields() {
    for reply in [
        br#"{"version":2,"status":"error","code":"path_unavailable","message":"no"}"#.as_slice(),
        br#"{"version":1,"status":"error","code":"path_unavailable","message":"no","extra":1}"#,
    ] {
        assert!(matches!(decode(reply), Err(Failure::Process)));
    }
}

#[test]
fn selects_one_packaged_path_without_searching() {
    let sibling = std::env::temp_dir().join("standalone");
    assert_eq!(
        executable(&sibling.join("shellboy-studio")),
        Some(sibling.join(TOOL))
    );
    #[cfg(target_os = "macos")]
    {
        let contents = sibling.join("Studio.app/Contents");
        assert_eq!(
            executable(&contents.join("MacOS/shellboy-studio")),
            Some(contents.join("Resources/bin").join(TOOL))
        );
    }
}

#[cfg(unix)]
#[tokio::test]
async fn cancellation_and_deadline_wait_for_child_exit() {
    for cancelled in [true, false] {
        let mut command = Command::new("/bin/sleep");
        command
            .args(["60"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true);
        let child = command.spawn().unwrap();
        let pid = child.id().unwrap();
        let token = CancellationToken::new();
        if cancelled {
            token.cancel();
        }
        let result = exchange_child(child, b"", &token, Duration::ZERO).await;
        assert_eq!(
            result.unwrap_err().kind(),
            if cancelled {
                io::ErrorKind::Interrupted
            } else {
                io::ErrorKind::TimedOut
            }
        );
        let status = Command::new("/bin/kill")
            .args(["-0", &pid.to_string()])
            .stderr(Stdio::null())
            .status()
            .await
            .unwrap();
        assert!(
            !status.success(),
            "paired worker returned while its child still existed"
        );
    }
}
