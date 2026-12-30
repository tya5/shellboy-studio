//! Read-only paging for the one path accepted by an app launch.
use super::Apps;
use crate::{
    artifact_content::{ReadFileError, local_path, open_regular},
    envelope::OwnerState,
    owner::Owner,
    page_reads::PAGE_READ,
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
use tokio::time::Instant;

const FILE_LIMIT: u64 = 8 * 1024 * 1024;
const PAGE_BYTES: u64 = 48 * 1024;

#[derive(Clone)]
pub(super) struct Grant {
    pub instance: String,
    pub path: String,
    target: PathBuf,
    pub retired: tokio_util::sync::CancellationToken,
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

    pub(super) async fn bind_viewer(
        &self,
        instance: &str,
        thread: &str,
        path: &str,
    ) -> Result<Grant, Refusal> {
        let cwd = if Path::new(path).is_absolute() {
            None
        } else {
            let command =
                crate::ws::build_command("thread.get", Some(json!({ "thread_id": thread })))
                    .map_err(|_| UNAVAILABLE)?;
            let details = self
                .owner_value_at(command, Some(instance))
                .await
                .map_err(|_| UNAVAILABLE)?;
            if details["thread_id"].as_str() != Some(thread) {
                return Err(UNAVAILABLE);
            }
            details["cwd"].as_str().map(str::to_owned)
        };
        let target = path_at(path, cwd.as_deref()).ok_or(INVALID)?;
        if self.viewer_instance().as_deref() != Some(instance) {
            return Err(UNAVAILABLE);
        }
        Ok(Grant {
            instance: instance.into(),
            path: path.into(),
            target,
            retired: tokio_util::sync::CancellationToken::new(),
        })
    }

    pub(crate) fn retire_viewer(&self, name: &str, session: &str, instance: &str) {
        let mut sessions = self
            .sessions
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if let Some(index) = sessions.iter().position(|(id, opened)| {
            id == session
                && opened.artifact == name
                && opened
                    .viewer
                    .as_ref()
                    .is_some_and(|grant| grant.instance == instance)
        }) && let Some((_, retired)) = sessions.remove(index)
        {
            retired.retire();
        }
    }

    pub(crate) async fn viewer_read(
        self: &Arc<Self>,
        name: &str,
        session: &str,
        instance: &str,
        args: Value,
    ) -> Value {
        let result = self
            .viewer_read_inner(name, session, instance, args, read_page)
            .await;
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
        reader: impl for<'a> AsyncFnOnce(&'a Path, &'a str, Option<&'a str>) -> Result<Value, Refusal>,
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
        let _permit = tokio::select! {
            biased;
            _ = grant.retired.cancelled() => return Err(UNAVAILABLE),
            permit = self.page_reads.permit(Instant::now() + PAGE_READ) => permit
                .map_err(|_| ("busy", "File readers are busy"))?,
        };
        if self.viewer_instance().as_deref() != Some(instance) {
            return Err(UNAVAILABLE);
        }
        let page = tokio::select! {
            biased;
            _ = grant.retired.cancelled() => return Err(UNAVAILABLE),
            page = reader(&grant.target, session, request.cursor.as_deref()) => page?,
        };
        if grant.retired.is_cancelled() || self.viewer_instance().as_deref() != Some(instance) {
            return Err(UNAVAILABLE);
        }
        Ok(page)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use shellboy::protocol::{ApiError, Command, Origin, Response};

    struct FixtureOwner {
        folder: PathBuf,
        local: bool,
    }

    impl Owner for FixtureOwner {
        fn is_local_ipc(&self) -> bool {
            self.local
        }
        async fn call(
            &self,
            _: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Result<Response<Value>, ApiError> {
            panic!("Unexpected unselected call")
        }
        async fn call_selected(
            &self,
            instance: &str,
            command: Command,
            _: Option<String>,
            _: Option<&mut (dyn FnMut(&str) + Send)>,
        ) -> Result<Response<Value>, ApiError> {
            assert_eq!(instance, "owner-a");
            assert!(self.local);
            let result = match command {
                Command::ArtifactGet(args) => {
                    assert_eq!(args.artifact_id, "app-a");
                    json!({ "artifact_id": "app-a", "thread_id": "thread-a", "latest": {
                        "title": "Viewer", "version": 1, "uri": format!("shellboy-app:{}", self.folder.display())
                    } })
                }
                Command::ThreadGet(args) => {
                    assert_eq!(args.thread_id.as_deref(), Some("thread-a"));
                    json!({ "thread_id": "thread-a", "cwd": self.folder })
                }
                _ => panic!("Unexpected selected call"),
            };
            Ok(Response::success("test", result))
        }
    }

    fn with_owner(folder: &Path, local: bool) -> Arc<Apps<FixtureOwner>> {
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
            Arc::new(FixtureOwner {
                folder: folder.into(),
                local,
            }),
            hub,
            Arc::new(tokio::sync::Semaphore::new(1)),
            tokio_util::sync::CancellationToken::new(),
        )
    }

    #[tokio::test]
    async fn launch_grants_only_declared_path_and_retires_a_held_page() {
        let folder = std::env::temp_dir().join(format!("studio-viewer-{}", uuid::Uuid::new_v4()));
        struct Scratch(PathBuf);
        impl Drop for Scratch {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }
        std::fs::create_dir(&folder).unwrap();
        let _scratch = Scratch(folder.clone());
        let manifest = |viewer_file| {
            json!({ "viewer_file": viewer_file, "params": [
            { "name": "path", "label": "File path", "kind": "text", "required": true }
        ] })
        };
        std::fs::write(folder.join("app.json"), manifest(false).to_string()).unwrap();
        std::fs::write(folder.join("accepted.csv"), "name\nvalue\n").unwrap();
        let apps = with_owner(&folder, true);
        let launch = || apps.open_at("app-a", Some(&ARGS), &super::super::OpenIntent::Ordinary);
        static ARGS: std::sync::LazyLock<Value> =
            std::sync::LazyLock::new(|| json!({ "path": "accepted.csv" }));
        assert!(
            launch().await.unwrap_or_else(|error| panic!("{}", error.1))["viewer_session"]
                .is_null()
        );
        std::fs::write(folder.join("app.json"), manifest(true).to_string()).unwrap();
        let opened = launch().await.unwrap_or_else(|error| panic!("{}", error.1));
        let session = opened["viewer_session"].as_str().unwrap();
        let result = apps
            .viewer_read("app-a", session, "owner-a", ARGS.clone())
            .await;
        assert_eq!(
            STANDARD
                .decode(result["result"]["base64"].as_str().unwrap())
                .unwrap(),
            b"name\nvalue\n"
        );
        assert_eq!(
            apps.viewer_read("app-a", session, "owner-a", json!({ "path": "other.csv" }))
                .await["error"]["code"],
            UNAVAILABLE.0
        );
        // Every permit is taken: the page's read waits, and arrives once one is free.
        {
            use futures_util::FutureExt;
            let taken = apps.global.try_acquire().unwrap();
            let mut waiting = Box::pin(apps.viewer_read("app-a", session, "owner-a", ARGS.clone()));
            assert!(waiting.as_mut().now_or_never().is_none());
            drop(taken);
            assert_eq!(waiting.await["ok"], true);
        }
        let (entered, held) = tokio::sync::oneshot::channel();
        let read = apps.viewer_read_inner(
            "app-a",
            session,
            "owner-a",
            ARGS.clone(),
            async |target, _, _| {
                assert_eq!(target, folder.join("accepted.csv"));
                entered.send(()).unwrap();
                std::future::pending().await
            },
        );
        let retire = async {
            held.await.unwrap();
            apps.retire_viewer("app-a", session, "owner-a");
        };
        let (result, ()) = tokio::join!(read, retire);
        assert_eq!(result, Err(UNAVAILABLE));
        let remote = with_owner(&folder, false);
        assert_eq!(
            remote
                .viewer_read("app-a", session, "owner-a", ARGS.clone())
                .await["error"]["code"],
            "remote_core_unavailable"
        );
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
