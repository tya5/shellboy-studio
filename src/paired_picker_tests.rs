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

// Run a separate copy of the test executable on every host. EOF on the
// picker protocol input cannot release this fixture's independent hold.
#[test]
fn held_picker_child() {
    use std::io::Read;
    if let Some(address) = std::env::var_os("STUDIO_HELD_PICKER_ADDRESS") {
        let mut hold = std::net::TcpStream::connect(address.to_str().unwrap()).unwrap();
        let mut release = [0];
        hold.read_exact(&mut release).unwrap();
    }
}

#[tokio::test]
async fn paired_worker_reaps_before_releasing_admission_on_cancel_or_deadline() {
    use std::sync::Arc;
    use tokio::{
        net::TcpListener,
        sync::{Semaphore, oneshot},
    };

    for cancel_browse in [true, false] {
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .await
            .unwrap();
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "paired_picker::tests::held_picker_child"])
            .env(
                "STUDIO_HELD_PICKER_ADDRESS",
                listener.local_addr().unwrap().to_string(),
            )
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let (_hold, _) = tokio::time::timeout(Duration::from_secs(10), listener.accept())
            .await
            .unwrap()
            .unwrap();
        assert!(child.try_wait().unwrap().is_none());
        let admission = Arc::new(Semaphore::new(1));
        let permit = admission.clone().try_acquire_owned().unwrap();
        let cancel = CancellationToken::new();
        // Windows pipe I/O holds a blocking task while the child is alive.
        // Drive the deadline independently of the runtime's clock.
        let (expire, expired) = oneshot::channel();
        let deadline = async { expired.await.expect("deadline signal") };
        let (result, ()) = tokio::time::timeout(Duration::from_secs(10), async {
            tokio::join!(biased;
                paired_worker(&mut child, b"{}", &cancel, deadline, permit),
                async {
                    assert!(admission.try_acquire().is_err());
                    if cancel_browse {
                        cancel.cancel();
                    } else {
                        expire.send(()).unwrap();
                    }
                },
            )
        })
        .await
        .expect("held picker must exit and be reaped");
        assert_eq!(
            result.unwrap_err().kind(),
            if cancel_browse {
                io::ErrorKind::Interrupted
            } else {
                io::ErrorKind::TimedOut
            }
        );
        assert!(
            child.try_wait().unwrap().is_some(),
            "admission returned before child exit"
        );
        assert!(admission.try_acquire().is_ok());
    }
}
