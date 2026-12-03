use super::*;
use crate::launcher::rescue::{Control, Entry, Kind, Request, Scope, State};
use shellboy::{
    ipc,
    protocol::{Command, OwnerShutdownArgs},
    thread_export::{self, ExportOptions},
};
use std::io::{self as stdio, ErrorKind};

pub(super) struct Worker {
    root: PathBuf,
    bundled: PathBuf,
    config: PathBuf,
    main_data: PathBuf,
    cwd: PathBuf,
    requests: mpsc::Receiver<Request>,
    state: watch::Sender<State>,
}

struct Session {
    owner: ManagedOwner,
    scope: Arc<Scope>,
    name: String,
    thread: String,
}

impl Worker {
    pub(super) fn new(root: &Path, owner: &ManagedOwner) -> (Self, Control) {
        let (send, requests) = mpsc::channel(1);
        let (state, receive) = watch::channel(State::default());
        (
            Self {
                root: root.into(),
                bundled: owner.bundled.clone(),
                config: owner.config.clone(),
                main_data: owner.data.clone(),
                cwd: owner.cwd.clone(),
                requests,
                state,
            },
            Control {
                requests: send,
                state: receive,
            },
        )
    }

    pub(super) async fn run(mut self, cancel: CancellationToken) {
        let mut active: Option<Session> = None;
        loop {
            let request = tokio::select! {
                biased;
                _ = cancel.cancelled() => break,
                request = self.requests.recv() => match request { Some(r) => r, None => break },
            };
            match request {
                Request::Open if active.is_none() => {
                    self.state.send_modify(|s| {
                        s.starting = true;
                        s.problem = None;
                    });
                    match self.open(&cancel).await {
                        Ok(session) => {
                            self.state.send_modify(|s| {
                                s.starting = false;
                                s.session = Some(session.name.clone());
                                s.thread = Some(session.thread.clone());
                                s.scope = Some(session.scope.clone());
                            });
                            active = Some(session);
                        }
                        Err(reason) => self.state.send_modify(|s| {
                            s.starting = false;
                            s.problem = Some(reason);
                        }),
                    }
                    if self.state.borrow().entries.is_some() {
                        self.inventory(active.as_ref(), None).await;
                    }
                }
                Request::Close { session }
                    if active.as_ref().is_some_and(|a| a.name == session) =>
                {
                    let session = active.take().expect("checked session");
                    self.state.send_modify(|s| {
                        s.closing = true;
                        s.scope = None;
                    });
                    session.scope.cancel.cancel();
                    let result = self.export(&session).await;
                    stop(session).await;
                    self.state.send_modify(|s| {
                        s.session = None;
                        s.thread = None;
                        s.closing = false;
                        s.problem = result.err();
                    });
                    if self.state.borrow().entries.is_some() {
                        self.inventory(None, None).await;
                    }
                }
                Request::List => self.inventory(active.as_ref(), None).await,
                Request::Delete { kind, name } => {
                    self.inventory(active.as_ref(), Some((kind, name))).await
                }
                _ => {}
            }
        }
        if let Some(session) = active {
            session.scope.cancel.cancel();
            stop(session).await;
        }
    }

    async fn open(&self, cancel: &CancellationToken) -> Result<Session, String> {
        let root = checked_root(&self.root, Kind::Folder, true).map_err(io)?;
        let (name, data) = loop {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(io)?;
            let name = format!("{}.{:09}", now.as_secs(), now.subsec_nanos());
            let data = root.join(&name);
            match private_directory(&data) {
                Ok(()) => break (name, data),
                Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(io(e)),
            }
        };
        let mut owner = ManagedOwner {
            bundled: self.bundled.clone(),
            studio_config: self.root.clone(),
            config: self.config.clone(),
            cwd: self.cwd.clone(),
            log: data.join("owner.log"),
            data: data.clone(),
            env: None,
            child: None,
            starting: None,
            ready: watch::channel(None).1,
            stopped: watch::channel(None).1,
            stop_budget: None,
            instance_id: None,
            output: None,
            start_log_offset: Arc::default(),
            startup_attempt: None,
        };
        // The fresh directory is never probed for adoption. Before Ready only this retained child can be ended.
        owner
            .spawn_owned(|mut command| command.spawn().map_err(io), true)
            .await
            .map_err(|e| e.reason)?;
        let child = owner.child.as_mut().expect("spawned child");
        let ready = tokio::select! {
            _ = cancel.cancelled() => Err("Studio is closing".into()),
            ready = timeout(OWNER_START_TIMEOUT, wait_for_ready(child, &mut owner.ready)) => match ready {
                Ok(Ok(instance)) => Ok(instance),
                Ok(Err(status)) => Err(format!("Rescue Core exited before Ready: {status:?}")),
                Err(_) => Err("Rescue Core did not become Ready".into()),
            },
        };
        let instance = match ready {
            Ok(instance) => instance,
            Err(error) => {
                let _ = child.kill().await;
                return Err(error);
            }
        };
        let attachment = timeout(OWNER_START_TIMEOUT, attach(&data, &instance)).await;
        let (welcome, thread) = match attachment {
            Ok(Ok(attached)) => attached,
            result => {
                shutdown(&data, &instance).await;
                return Err(match result {
                    Ok(Err(error)) => error,
                    _ => "Rescue chat did not open".into(),
                });
            }
        };
        let scope = Arc::new(Scope {
            data,
            welcome,
            hub: crate::hub::Hub::new(),
            cancel: cancel.child_token(),
        });
        tokio::spawn(crate::events::run(
            Arc::new(crate::owner::RescueOwner(scope.clone())),
            scope.hub.clone(),
            Default::default(),
            scope.cancel.clone(),
        ));
        Ok(Session {
            owner,
            scope,
            name,
            thread,
        })
    }

    async fn export(&self, session: &Session) -> Result<(), String> {
        let dir = checked_root(&self.root, Kind::Export, true).map_err(io)?;
        thread_export::execute(
            ExportOptions {
                thread_id: session.thread.clone(),
                out: dir.join(format!("{}.jsonl", session.name)),
            },
            &session.scope.data,
            None,
        )
        .await
        .map(|_| ())
        .map_err(|e| e.message)
    }

    async fn inventory(&self, active: Option<&Session>, delete: Option<(Kind, String)>) {
        let active = active.map(|s| s.name.clone());
        let root = self.root.clone();
        let protected = [self.main_data.clone(), self.config.clone()];
        let result = tokio::task::spawn_blocking(move || {
            let problem = delete
                .and_then(|(kind, name)| {
                    remove(&root, kind, &name, active.as_deref(), &protected).err()
                })
                .map(io);
            let (entries, list_problem) = list(&root, active.as_deref());
            (entries, problem.or(list_problem))
        })
        .await;
        self.state.send_modify(|s| match result {
            Ok((entries, problem)) => {
                s.entries = Some(entries);
                s.storage_problem = problem;
            }
            Err(error) => s.storage_problem = Some(io(error)),
        });
    }
}

async fn attach(data: &Path, instance: &str) -> Result<(ipc::Welcome, String), String> {
    let command =
        serde_json::from_value(serde_json::json!({"command":"status","args":{}})).map_err(io)?;
    let (welcome, response) = ipc::call_with_welcome(data, command, None, None)
        .await
        .map_err(|e| e.message)?;
    if !response.ok || welcome.instance_id != instance {
        return Err("Could not identify the rescue Core".into());
    }
    let command =
        serde_json::from_value(serde_json::json!({"command":"thread.create","args":{"cwd":data}}))
            .map_err(io)?;
    let response = ipc::call_selected(data, instance, command, None, None)
        .await
        .map_err(|e| e.message)?;
    let thread = response
        .result
        .as_ref()
        .and_then(|v| v["thread_id"].as_str())
        .filter(|_| response.ok)
        .ok_or_else(|| {
            response.error.map_or_else(
                || "Could not create the rescue Thread".into(),
                |e| e.message,
            )
        })?;
    Ok((welcome, thread.into()))
}

async fn stop(session: Session) {
    shutdown(&session.owner.data, &session.scope.welcome.instance_id).await;
}

async fn shutdown(data: &Path, instance: &str) {
    let _ = timeout(
        OWNER_START_TIMEOUT,
        ipc::call_selected(
            data,
            instance,
            Command::OwnerShutdown(OwnerShutdownArgs {
                instance_id: instance.into(),
            }),
            None,
            None,
        ),
    )
    .await;
}

fn private_directory(path: &Path) -> stdio::Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

fn plain(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        } // FILE_ATTRIBUTE_REPARSE_POINT
    }
    !meta.is_symlink()
}

fn checked_root(root: &Path, kind: Kind, create: bool) -> stdio::Result<PathBuf> {
    let path = root.join(match kind {
        Kind::Folder => "rescue",
        Kind::Export => "rescue-history",
    });
    if create {
        match private_directory(&path) {
            Ok(()) => {}
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    let meta = fs::symlink_metadata(&path)?;
    if !plain(&meta) || !meta.is_dir() {
        return Err(stdio::Error::other(
            "Rescue storage is not an ordinary directory",
        ));
    }
    Ok(path)
}

fn valid_name(kind: Kind, name: &str) -> bool {
    let name = match kind {
        Kind::Folder => name,
        Kind::Export => match name.strip_suffix(".jsonl") {
            Some(n) => n,
            None => return false,
        },
    };
    name.split_once('.').is_some_and(|(seconds, nanos)| {
        !seconds.is_empty()
            && seconds.len() <= 20
            && seconds.bytes().all(|b| b.is_ascii_digit())
            && nanos.len() == 9
            && nanos.bytes().all(|b| b.is_ascii_digit())
    })
}

fn size(root: &Path) -> stdio::Result<u64> {
    let mut total = 0u64;
    let mut pending = vec![root.to_owned()];
    while let Some(path) = pending.pop() {
        let meta = fs::symlink_metadata(&path)?;
        if plain(&meta) {
            if meta.is_dir() {
                for child in fs::read_dir(path)? {
                    pending.push(child?.path());
                }
            } else if meta.is_file() {
                total = total.saturating_add(meta.len());
            }
        }
    }
    Ok(total)
}

fn list(root: &Path, active: Option<&str>) -> (Vec<Entry>, Option<String>) {
    let mut entries = Vec::new();
    let mut problems = Vec::new();
    for kind in [Kind::Export, Kind::Folder] {
        if let Err(error) = list_kind(root, kind, active, &mut entries) {
            problems.push(io(error));
        }
    }
    entries.sort_by(|a, b| b.name.cmp(&a.name));
    (entries, (!problems.is_empty()).then(|| problems.join("; ")))
}

fn list_kind(
    root: &Path,
    kind: Kind,
    active: Option<&str>,
    entries: &mut Vec<Entry>,
) -> stdio::Result<()> {
    let path = match checked_root(root, kind, false) {
        Ok(p) => p,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    for child in fs::read_dir(path)? {
        let child = child?;
        let Ok(name) = child.file_name().into_string() else {
            continue;
        };
        if !valid_name(kind, &name)
            || (matches!(kind, Kind::Folder) && Some(name.as_str()) == active)
        {
            continue;
        }
        let meta = fs::symlink_metadata(child.path())?;
        if plain(&meta)
            && matches!(kind, Kind::Folder) == meta.is_dir()
            && (meta.is_dir() || meta.is_file())
        {
            entries.push(Entry {
                kind,
                name,
                bytes: size(&child.path())?,
            });
        }
    }
    Ok(())
}

fn remove(
    root: &Path,
    kind: Kind,
    name: &str,
    active: Option<&str>,
    protected: &[PathBuf],
) -> stdio::Result<()> {
    if !valid_name(kind, name) || (matches!(kind, Kind::Folder) && active == Some(name)) {
        return Err(stdio::Error::other("This rescue entry cannot be deleted"));
    }
    let path = checked_root(root, kind, false)?.join(name);
    let meta = fs::symlink_metadata(&path)?;
    if plain(&meta) {
        let target = fs::canonicalize(&path)?;
        for protected in protected {
            // Include resolved ancestors even when the main profile has not been created yet.
            for ancestor in protected.ancestors() {
                match fs::canonicalize(ancestor) {
                    Ok(resolved) => {
                        let relative = protected.strip_prefix(ancestor).expect("ancestor");
                        if resolved.join(relative).starts_with(&target) {
                            return Err(stdio::Error::other(
                                "This entry contains the main Core configuration or data",
                            ));
                        }
                        break;
                    }
                    Err(e) if e.kind() == ErrorKind::NotFound => continue,
                    Err(e) => return Err(e),
                }
            }
        }
    }
    match kind {
        Kind::Folder if plain(&meta) && meta.is_dir() => fs::remove_dir_all(path),
        Kind::Export if plain(&meta) && meta.is_file() => fs::remove_file(path),
        _ => Err(stdio::Error::other(
            "This rescue entry is not an ordinary file or folder",
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::launcher::desktop::tests::Temp;

    #[test]
    fn inventory_and_delete_are_scoped_and_report_actual_sizes() {
        let dir = Temp::new();
        let root = &dir.0;
        let a = "1700000000.000000000";
        let b = "1700000000.000000001";
        let folders = checked_root(root, Kind::Folder, true).unwrap();
        let history = checked_root(root, Kind::Export, true).unwrap();
        for name in [a, b] {
            private_directory(&folders.join(name)).unwrap();
        }
        fs::write(folders.join(b).join("data"), b"abc").unwrap();
        fs::write(history.join(format!("{a}.jsonl")), b"export").unwrap();
        fs::write(history.join("unknown.jsonl"), b"untouched").unwrap();
        let (entries, problem) = list(root, Some(a));
        assert!(problem.is_none());
        assert_eq!(entries.len(), 2);
        assert!(
            entries
                .iter()
                .any(|e| matches!(e.kind, Kind::Folder) && e.name == b && e.bytes == 3)
        );
        assert!(
            entries
                .iter()
                .any(|e| matches!(e.kind, Kind::Export) && e.bytes == 6)
        );
        assert!(remove(root, Kind::Folder, a, Some(a), &[]).is_err());
        assert!(
            remove(
                root,
                Kind::Folder,
                b,
                Some(a),
                &[folders.join(b).join("main")]
            )
            .is_err()
        );
        assert!(remove(root, Kind::Folder, "../other", None, &[]).is_err());
        remove(root, Kind::Folder, b, Some(a), &[]).unwrap();
        remove(root, Kind::Export, &format!("{a}.jsonl"), Some(a), &[]).unwrap();
        assert!(folders.join(a).is_dir() && history.join("unknown.jsonl").exists());
    }

    #[cfg(unix)]
    #[test]
    fn inventory_and_delete_do_not_follow_redirected_entries() {
        let dir = Temp::new();
        let outside = Temp::new();
        let folders = checked_root(&dir.0, Kind::Folder, true).unwrap();
        let name = "1700000000.000000000";
        fs::write(outside.0.join("kept"), b"untouched").unwrap();
        std::os::unix::fs::symlink(&outside.0, folders.join(name)).unwrap();
        assert!(list(&dir.0, None).0.is_empty());
        assert!(remove(&dir.0, Kind::Folder, name, None, &[]).is_err());
        assert!(outside.0.join("kept").exists());
    }

    #[tokio::test]
    #[ignore = "requires a checksum-verified pinned Core binary in SHELLBOY_BIN"]
    async fn real_close_exports_and_export_failure_leaves_a_fresh_folder() {
        let dir = Temp::new();
        let root = &dir.0;
        fs::write(root.join("config.toml"), "default_connection='fixture'\ndefault_model='fixture'\n[connections.fixture]\nbase_url='http://127.0.0.1:1/v1'\n").unwrap();
        let (state, mut observe) = watch::channel(State::default());
        let (send, requests) = mpsc::channel(1);
        let worker = Worker {
            root: root.into(),
            bundled: std::env::var_os("SHELLBOY_BIN").unwrap().into(),
            config: root.join("config.toml"),
            main_data: root.join("main"),
            cwd: root.into(),
            requests,
            state,
        };
        let cancel = CancellationToken::new();
        let running = tokio::spawn(worker.run(cancel.clone()));
        let wait = Duration::from_secs(20);
        let mut previous = None;
        for fail in [false, true] {
            send.send(Request::Open).await.unwrap();
            let session = timeout(
                wait,
                observe.wait_for(|s| s.session.is_some() || s.problem.is_some()),
            )
            .await
            .unwrap()
            .unwrap()
            .clone();
            assert!(session.problem.is_none(), "{:?}", session.problem);
            let name = session.session.unwrap();
            assert_ne!(Some(&name), previous.as_ref());
            let history = root.join("rescue-history");
            if fail {
                // Refuse the destination without touching the first export.
                fs::rename(&history, root.join("first-export")).unwrap();
                fs::write(&history, b"blocked").unwrap();
            }
            send.send(Request::Close {
                session: name.clone(),
            })
            .await
            .unwrap();
            let closed = timeout(wait, observe.wait_for(|s| s.session.is_none()))
                .await
                .unwrap()
                .unwrap()
                .clone();
            assert_eq!(closed.problem.is_some(), fail);
            assert!(root.join("rescue").join(&name).is_dir());
            if !fail {
                let jsonl = fs::read_to_string(history.join(format!("{name}.jsonl"))).unwrap();
                assert!(jsonl.contains("shellboy-thread-export"));
            }
            send.send(Request::List).await.unwrap();
            let inventory = timeout(
                wait,
                observe.wait_for(|s| {
                    s.entries.as_ref().is_some_and(|entries| {
                        entries
                            .iter()
                            .any(|e| matches!(e.kind, Kind::Folder) && e.name == name)
                    })
                }),
            )
            .await
            .unwrap()
            .unwrap()
            .clone();
            assert_eq!(inventory.storage_problem.is_some(), fail);
            previous = Some(name);
        }
        cancel.cancel();
        running.await.unwrap();
    }
}
