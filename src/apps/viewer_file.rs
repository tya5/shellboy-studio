//! Read-only paging for the one path accepted by an app launch.
use super::Apps;
use crate::{
    artifact_content::{ReadFileError, local_path, open_regular},
    envelope::OwnerState,
    owner::Owner,
};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

const FILE_LIMIT: u64 = 8 * 1024 * 1024;
const PAGE_BYTES: u64 = 48 * 1024;

#[derive(Clone)]
pub(super) struct Grant {
    pub instance: String,
    pub path: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Read {
    path: String,
    cursor: Option<String>,
}

type Refusal = (&'static str, &'static str);
const UNAVAILABLE: Refusal = ("file_unavailable", "The viewer launch is no longer current");
const INVALID: Refusal = (
    "invalid_file_request",
    "Use the accepted launch path and its current cursor",
);
const CHANGED: Refusal = (
    "file_changed",
    "The file changed while reading; reopen the viewer",
);

fn file_error(error: ReadFileError) -> Refusal {
    match error {
        ReadFileError::Missing => ("file_missing", "The file does not exist"),
        ReadFileError::Permission | ReadFileError::Refused => {
            ("file_refused", "The file cannot be read")
        }
        ReadFileError::TooLarge => (
            "file_too_large",
            "The file exceeds the viewer's 8 MiB limit",
        ),
    }
}

fn path_at(path: &str, cwd: Option<&str>) -> Option<PathBuf> {
    if path.is_empty() || path.chars().any(char::is_control) {
        return None;
    }
    let input = Path::new(path);
    if input.is_absolute() {
        return local_path(path);
    }
    if input.has_root()
        || input
            .components()
            .any(|component| matches!(component, std::path::Component::Prefix(_)))
    {
        return None;
    }
    let base = Path::new(cwd?);
    if !base.is_absolute() {
        return None;
    }
    let target = base.join(input);
    local_path(target.to_str()?)
}

fn page_cursor(value: &str) -> Option<(u64, &str)> {
    let (offset, mark) = value.split_once(':')?;
    let offset = offset.parse::<u64>().ok()?;
    (offset > 0
        && offset < FILE_LIMIT
        && offset % PAGE_BYTES == 0
        && mark.len() == 43
        && mark
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_')))
    .then_some((offset, mark))
}

async fn read_page(path: &Path, session: &str, cursor: Option<&str>) -> Result<Value, Refusal> {
    let parsed = cursor
        .map(|value| page_cursor(value).ok_or(INVALID))
        .transpose()?;
    let file = open_regular(path, None).await.map_err(file_error)?;
    if file.len() > FILE_LIMIT {
        return Err(file_error(ReadFileError::TooLarge));
    }
    let stamp = file.read_stamp().await.map_err(file_error)?;
    let mark = URL_SAFE_NO_PAD.encode(Sha256::digest(format!(
        "{session}\0{}\0{stamp}",
        path.display()
    )));
    let offset = match parsed {
        Some((offset, expected)) if expected == mark && offset < file.len() => offset,
        Some(_) => return Err(CHANGED),
        None => 0,
    };
    let next = (offset + PAGE_BYTES).min(file.len());
    let bytes = file
        .read_page(offset, next - offset, &stamp)
        .await
        .map_err(|_| CHANGED)?;
    Ok(
        json!({ "base64": STANDARD.encode(bytes), "next_cursor": (next > offset && next - offset == PAGE_BYTES && next < stamp.len).then(|| format!("{next}:{mark}")) }),
    )
}

impl<O: Owner> Apps<O> {
    pub(super) fn viewer_instance(&self) -> Option<String> {
        match self.hub.owner_state() {
            OwnerState::Connected { info } => info.instance_id,
            _ => None,
        }
    }

    pub(crate) async fn viewer_read(
        self: &Arc<Self>,
        name: &str,
        session: &str,
        instance: &str,
        args: Value,
    ) -> Value {
        let result = self.viewer_read_inner(name, session, instance, args).await;
        match result {
            Ok(page) => json!({ "ok": true, "result": page }),
            Err((code, message)) => {
                json!({ "ok": false, "error": { "code": code, "message": message } })
            }
        }
    }

    async fn viewer_read_inner(
        &self,
        name: &str,
        session: &str,
        instance: &str,
        args: Value,
    ) -> Result<Value, Refusal> {
        if self.viewer_instance().as_deref() != Some(instance) {
            return Err(UNAVAILABLE);
        }
        if !self.owner.is_local_ipc() {
            return Err((
                "remote_core_unavailable",
                "Viewer file reads are unavailable on a remote Core",
            ));
        }
        let request: Read = serde_json::from_value(args).map_err(|_| INVALID)?;
        let opened = {
            let sessions = self
                .sessions
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            sessions
                .iter()
                .find(|(id, opened)| {
                    id == session
                        && opened.artifact == name
                        && !opened.page
                        && opened.viewer.as_ref().is_some_and(|grant| {
                            grant.instance == instance && grant.path == request.path
                        })
                })
                .map(|(_, opened)| opened.clone())
                .ok_or(UNAVAILABLE)?
        };
        let grant = opened.viewer.ok_or(UNAVAILABLE)?;
        let cwd = if Path::new(&grant.path).is_absolute() {
            None
        } else {
            let command =
                crate::ws::build_command("thread.get", Some(json!({ "thread_id": opened.thread })))
                    .map_err(|_| UNAVAILABLE)?;
            let details = self
                .owner_value_at(command, Some(instance))
                .await
                .map_err(|_| UNAVAILABLE)?;
            if details["thread_id"].as_str() != Some(&opened.thread) {
                return Err(UNAVAILABLE);
            }
            details["cwd"].as_str().map(str::to_owned)
        };
        let target = path_at(&grant.path, cwd.as_deref()).ok_or(INVALID)?;
        let _permit = self
            .global
            .try_acquire()
            .map_err(|_| ("busy", "File readers are busy"))?;
        if self.viewer_instance().as_deref() != Some(instance) {
            return Err(UNAVAILABLE);
        }
        let page = read_page(&target, session, request.cursor.as_deref()).await?;
        if self.viewer_instance().as_deref() != Some(instance) {
            return Err(UNAVAILABLE);
        }
        Ok(page)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct NeverCall(bool);

    impl Owner for NeverCall {
        fn is_local_ipc(&self) -> bool {
            self.0
        }
        async fn call(
            &self,
            _: shellboy::protocol::Command,
            _: Option<String>,
            _: Option<shellboy::protocol::Origin>,
        ) -> Result<shellboy::protocol::Response<Value>, shellboy::protocol::ApiError> {
            panic!("Unqualified file requests must not query Core")
        }
    }

    fn with_owner(local: bool) -> Arc<Apps<NeverCall>> {
        let hub = crate::hub::Hub::new();
        hub.apply_events(
            Some((
                crate::hub::connected(
                    Some("owner-a".into()),
                    shellboy::protocol::PROTOCOL_VERSION,
                    None,
                ),
                crate::envelope::OwnerEvent::Connected,
            )),
            [],
            None,
            vec![],
            crate::hub::EventUpdate::default(),
        );
        Apps::new(
            Arc::new(NeverCall(local)),
            hub,
            Arc::new(tokio::sync::Semaphore::new(1)),
            tokio_util::sync::CancellationToken::new(),
        )
    }

    #[tokio::test]
    async fn denies_unaccepted_paths_and_wrong_owner_and_never_falls_back_for_remote_core() {
        let apps = with_owner(true);
        apps.sessions.lock().unwrap().push_back((
            "launch-a".into(),
            super::super::Opened {
                thread: "thread-a".into(),
                artifact: "app-a".into(),
                version: 1,
                page: false,
                viewer: Some(Grant {
                    instance: "owner-a".into(),
                    path: "accepted.csv".into(),
                }),
            },
        ));
        for (app, session, owner, path) in [
            ("app-a", "launch-a", "owner-a", "other.csv"),
            ("app-a", "launch-b", "owner-a", "accepted.csv"),
            ("app-b", "launch-a", "owner-a", "accepted.csv"),
            ("app-a", "launch-a", "owner-b", "accepted.csv"),
        ] {
            assert_eq!(
                apps.viewer_read(app, session, owner, json!({ "path": path }))
                    .await["error"]["code"],
                UNAVAILABLE.0
            );
        }
        let remote = with_owner(false);
        let result = remote
            .viewer_read(
                "app-a",
                "launch-a",
                "owner-a",
                json!({ "path": "accepted.csv" }),
            )
            .await;
        assert_eq!(result["error"]["code"], "remote_core_unavailable");
    }

    #[test]
    fn relative_path_uses_only_the_supplied_thread_cwd() {
        let cwd = std::env::temp_dir();
        assert_eq!(
            path_at("sample.csv", cwd.to_str()),
            Some(cwd.join("sample.csv"))
        );
        assert!(path_at("sample.csv", None).is_none());
        assert!(path_at("sample.csv", Some("not-absolute")).is_none());
        assert_eq!(
            path_at(cwd.join("sample.csv").to_str().unwrap(), None),
            Some(cwd.join("sample.csv"))
        );
    }

    #[tokio::test]
    async fn pages_exact_bytes_and_refuses_a_cursor_from_another_launch_or_file_cut() {
        let path = std::env::temp_dir().join(format!("studio-viewer-{}", uuid::Uuid::new_v4()));
        struct Scratch(PathBuf);
        impl Drop for Scratch {
            fn drop(&mut self) {
                let _ = std::fs::remove_file(&self.0);
            }
        }
        let scratch = Scratch(path);
        let mut source = vec![b'a'; PAGE_BYTES as usize];
        source.extend_from_slice(b"tail");
        std::fs::write(&scratch.0, &source).unwrap();
        let first = read_page(&scratch.0, "launch-a", None).await.unwrap();
        assert_eq!(
            STANDARD.decode(first["base64"].as_str().unwrap()).unwrap(),
            &source[..PAGE_BYTES as usize]
        );
        let cursor = first["next_cursor"].as_str();
        assert!(cursor.is_some());
        assert_eq!(
            read_page(&scratch.0, "launch-b", cursor).await,
            Err(CHANGED)
        );
        let tail = read_page(&scratch.0, "launch-a", cursor).await.unwrap();
        assert_eq!(
            STANDARD.decode(tail["base64"].as_str().unwrap()).unwrap(),
            b"tail"
        );
        assert!(tail["next_cursor"].is_null());
        std::fs::write(&scratch.0, &source[..PAGE_BYTES as usize]).unwrap();
        assert_eq!(
            read_page(&scratch.0, "launch-a", cursor).await,
            Err(CHANGED)
        );
    }
}
