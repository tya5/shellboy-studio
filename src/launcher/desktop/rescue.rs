use super::*;
use crate::launcher::rescue::{
    Admission, Control, Kind, Request, Scope, SeedProblem, State, StorageAction, StorageGroup,
    StorageTotals, Total, Totals,
};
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
    requests: mpsc::Receiver<Admission>,
    state: watch::Sender<State>,
    launcher: watch::Receiver<super::super::State>,
}

struct Session {
    owner: ManagedOwner,
    scope: Arc<Scope>,
    name: String,
    thread: String,
}

impl Worker {
    pub(super) fn new(
        root: &Path,
        owner: &ManagedOwner,
        launcher: watch::Receiver<super::super::State>,
    ) -> (Self, Control) {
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
                launcher,
            },
            Control {
                requests: send,
                state: receive,
            },
        )
    }

    pub(super) async fn run(mut self, cancel: CancellationToken, guide_owner: impl Owner) {
        let mut active: Option<Session> = None;
        loop {
            let Admission { request, reply } = tokio::select! {
                biased;
                _ = cancel.cancelled() => break,
                request = self.requests.recv() => match request { Some(r) => r, None => break },
            };
            let refusal = match &request {
                Request::Open { .. } if active.is_some() => Some("A rescue is already open"),
                Request::Close { session }
                    if active.as_ref().is_none_or(|a| a.name != *session) =>
                {
                    Some("That rescue is no longer open")
                }
                _ => None,
            };
            if let Some(reason) = refusal {
                let _ = reply.send(Err(reason.into()));
                continue;
            }
            let reply = if matches!(request, Request::Open { .. } | Request::Close { .. }) {
                let _ = reply.send(Ok(()));
                None
            } else {
                Some(reply)
            };
            match request {
                Request::Open { startup_facts } => {
                    self.state.send_modify(|s| {
                        s.starting = true;
                        s.problem = None;
                        s.seed_problem = None;
                    });
                    match self.open(&cancel, &startup_facts).await {
                        Ok((session, seed_problem)) => {
                            self.state.send_modify(|s| {
                                s.starting = false;
                                s.session = Some(session.name.clone());
                                s.thread = Some(session.thread.clone());
                                s.scope = Some(session.scope.clone());
                                s.seed_problem = seed_problem;
                            });
                            active = Some(session);
                        }
                        Err(reason) => self.state.send_modify(|s| {
                            s.starting = false;
                            s.problem = Some(reason);
                        }),
                    }
                    if self.state.borrow().totals.is_some() {
                        let _ = self.refresh_rescue(active.as_ref()).await;
                    }
                }
                Request::Close { .. } => {
                    let session = active.take().expect("checked session");
                    self.state.send_modify(|s| {
                        s.closing = true;
                        s.scope = None;
                    });
                    let result = self.close(session).await;
                    self.state.send_modify(|s| {
                        s.seed_problem = None;
                        s.session = None;
                        s.thread = None;
                        s.closing = false;
                        s.problem = result.err();
                    });
                    if self.state.borrow().totals.is_some() {
                        let _ = self.refresh_rescue(None).await;
                    }
                }
                Request::Storage { action } => {
                    let result = self.storage(active.as_ref(), action, &guide_owner).await;
                    let _ = reply.expect("storage reply").send(result);
                }
            }
        }
        if let Some(session) = active {
            session.scope.cancel.cancel();
            stop(session).await;
        }
    }

    async fn open(
        &self,
        cancel: &CancellationToken,
        facts: &str,
    ) -> Result<(Session, Option<SeedProblem>), String> {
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
        let seed_problem = seed_thread(&data, &instance, &thread, facts).await;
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
        Ok((
            Session {
                owner,
                scope,
                name,
                thread,
            },
            seed_problem,
        ))
    }

    async fn close(&self, session: Session) -> Result<(), String> {
        session.scope.cancel.cancel();
        let export = self.export(&session).await;
        stop(session).await;
        export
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

    fn publish_group(&self, group: StorageGroup, total: Total) {
        self.state.send_modify(|state| {
            let totals = state.totals.get_or_insert_with(StorageTotals::default);
            *match group {
                StorageGroup::Reports => &mut totals.reports,
                StorageGroup::Rescue => &mut totals.rescue,
                StorageGroup::Logs => &mut totals.logs,
                StorageGroup::Guides => &mut totals.guides,
            } = Some(total);
        });
    }

    async fn refresh_rescue(&self, active: Option<&Session>) -> Result<(), String> {
        let root = self.root.clone();
        let active = active.map(|s| s.name.clone());
        let total = tokio::task::spawn_blocking(move || measure_rescue(&root, active.as_deref()))
            .await
            .map_err(io)?;
        self.publish_group(StorageGroup::Rescue, total);
        Ok(())
    }

    async fn storage(
        &self,
        active: Option<&Session>,
        action: StorageAction,
        guide_owner: &impl Owner,
    ) -> Result<(), String> {
        use super::storage;
        let root = self.root.clone();
        let active = active.map(|s| s.name.clone());
        let protected = [self.main_data.clone(), self.config.clone()];
        let StorageAction::Delete { group } = action else {
            let measured = tokio::task::spawn_blocking(move || StorageTotals {
                rescue: Some(measure_rescue(&root, active.as_deref())),
                reports: Some(storage::measure(
                    &root,
                    &protected[0],
                    StorageGroup::Reports,
                )),
                logs: Some(storage::measure(&root, &protected[0], StorageGroup::Logs)),
                guides: Some(storage::measure(&root, &protected[0], StorageGroup::Guides)),
            })
            .await
            .map_err(io)?;
            self.state
                .send_modify(|state| state.totals = Some(measured));
            return Ok(());
        };
        let launcher = self.launcher.clone();
        // The connected list protects standing registrations, not concurrent same-user hand registration.
        let guide_paths = if group == StorageGroup::Guides {
            if launcher.borrow().phase == super::super::Phase::Starting {
                Err("Core is starting. Try again after startup.".into())
            } else {
                storage::registered_guides(guide_owner).await
            }
        } else {
            Ok(Vec::new())
        };
        let (total, removal) = tokio::task::spawn_blocking(move || {
            let removal = match group {
                StorageGroup::Rescue if active.is_some() => {
                    Err("A rescue folder is in use. Close the rescue and try again.".into())
                }
                StorageGroup::Rescue => {
                    [Kind::Export, Kind::Folder]
                        .into_iter()
                        .try_for_each(|kind| {
                            delete_group(&root, kind, None, &protected).map_or(Ok(()), Err)
                        })
                }
                StorageGroup::Guides => guide_paths.and_then(|paths| {
                    if launcher.borrow().phase == super::super::Phase::Starting {
                        return Err("Core is starting. Try again after startup.".into());
                    }
                    storage::remove_guides(&root, &protected[0], &paths).map_err(io)
                }),
                _ => storage::remove(&root, &protected[0], group).map_err(io),
            };
            let total = if group == StorageGroup::Rescue {
                measure_rescue(&root, active.as_deref())
            } else {
                storage::measure(&root, &protected[0], group)
            };
            (total, removal)
        })
        .await
        .map_err(io)?;
        self.publish_group(group, total);
        removal
    }
}

async fn seed_thread(
    data: &Path,
    instance: &str,
    thread: &str,
    facts: &str,
) -> Option<SeedProblem> {
    let command = serde_json::from_value(serde_json::json!({"command":"message.send","args":{
        "thread_id": thread, "text": facts, "deliver": "next", "sender_label": "Studio"
    }}))
    .expect("valid startup facts send");
    match timeout(
        OWNER_START_TIMEOUT,
        ipc::call_selected(data, instance, command, None, None),
    )
    .await
    {
        Ok(Ok(reply)) if reply.ok => None,
        Ok(Ok(reply)) => Some(SeedProblem::Refused(
            reply
                .error
                .map_or_else(|| "Core refused the message".into(), |e| e.message),
        )),
        Ok(Err(e)) => Some(SeedProblem::Unconfirmed(e.message)),
        Err(_) => Some(SeedProblem::Unconfirmed(
            "Core did not return a result".into(),
        )),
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
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        fs::DirBuilder::new().mode(0o700).create(path)
    }
    #[cfg(not(unix))]
    fs::create_dir(path)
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

fn size(path: &Path) -> stdio::Result<u64> {
    let meta = fs::symlink_metadata(path)?;
    if !plain(&meta) {
        return Ok(0);
    }
    if meta.is_file() {
        return Ok(meta.len());
    }
    if !meta.is_dir() {
        return Ok(0);
    }
    let mut bytes = 0u64;
    for child in fs::read_dir(path)? {
        bytes = bytes.saturating_add(size(&child?.path())?);
    }
    Ok(bytes)
}

fn visit(
    root: &Path,
    kind: Kind,
    active: Option<&str>,
    mut entry: impl FnMut(&str, &Path) -> stdio::Result<()>,
) -> Option<String> {
    let path = match checked_root(root, kind, false) {
        Ok(path) => path,
        Err(e) if e.kind() == ErrorKind::NotFound => return None,
        Err(e) => return Some(io(e)),
    };
    let children = match fs::read_dir(path) {
        Ok(children) => children,
        Err(e) => return Some(io(e)),
    };
    let mut first = None;
    for child in children {
        let result = (|| {
            let child = child?;
            let Ok(name) = child.file_name().into_string() else {
                return Ok(());
            };
            if !valid_name(kind, &name) || (matches!(kind, Kind::Folder) && active == Some(&name)) {
                return Ok(());
            }
            let path = child.path();
            let meta = fs::symlink_metadata(&path)?;
            if plain(&meta)
                && match kind {
                    Kind::Export => meta.is_file(),
                    Kind::Folder => meta.is_dir(),
                }
            {
                entry(&name, &path)?;
            }
            Ok::<(), stdio::Error>(())
        })();
        if let Err(e) = result {
            first.get_or_insert_with(|| io(e));
        }
    }
    first
}

fn totals(root: &Path, active: Option<&str>) -> (Totals, Option<String>) {
    let mut out = Totals::default();
    let export_error = visit(root, Kind::Export, active, |_, path| {
        out.exports.count += 1;
        out.exports.bytes = out.exports.bytes.saturating_add(size(path)?);
        Ok(())
    });
    let folder_error = visit(root, Kind::Folder, active, |_, path| {
        out.folders.count += 1;
        out.folders.bytes = out.folders.bytes.saturating_add(size(path)?);
        Ok(())
    });
    (out, export_error.or(folder_error))
}

fn measure_rescue(root: &Path, active: Option<&str>) -> Total {
    let (rescue, reason) = totals(root, active);
    Total {
        count: rescue.exports.count.saturating_add(rescue.folders.count),
        bytes: rescue.exports.bytes.saturating_add(rescue.folders.bytes),
        reason,
    }
}

fn delete_group(
    root: &Path,
    kind: Kind,
    active: Option<&str>,
    protected: &[PathBuf],
) -> Option<String> {
    visit(root, kind, active, |name, _| {
        remove(root, kind, name, active, protected)
    })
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

    #[tokio::test]
    async fn guide_delete_refuses_during_start_then_revalidates_and_removes() {
        use shellboy::protocol::{ApiError, Origin, Response};
        use std::sync::atomic::{AtomicUsize, Ordering};
        struct Registry(Arc<AtomicUsize>);
        impl Owner for Registry {
            async fn call(
                &self,
                command: Command,
                _: Option<String>,
                _: Option<Origin>,
            ) -> Result<Response<serde_json::Value>, ApiError> {
                assert!(matches!(command, Command::DocsSourceList(_)));
                self.0.fetch_add(1, Ordering::SeqCst);
                Ok(Response::success(
                    "fixture",
                    serde_json::json!({"items": []}),
                ))
            }
        }

        let dir = Temp::new();
        let root = &dir.0;
        let data = root.join("data");
        let docs = crate::docs_source::install(&data, "fixture").unwrap();
        let copy = docs.join("app-guide.md");
        let (send, requests) = mpsc::channel(1);
        let (state, observed) = watch::channel(State::default());
        let (launcher, phase) = watch::channel(crate::launcher::State::starting());
        let worker = Worker {
            root: root.clone(),
            bundled: root.join("unused"),
            config: root.join("config.toml"),
            main_data: data,
            cwd: root.clone(),
            requests,
            state,
            launcher: phase,
        };
        let calls = Arc::new(AtomicUsize::new(0));
        let cancel = CancellationToken::new();
        let task = tokio::spawn(worker.run(cancel.clone(), Registry(calls.clone())));
        let delete = || async {
            let (reply, result) = tokio::sync::oneshot::channel();
            send.send(Admission {
                request: Request::Storage {
                    action: StorageAction::Delete {
                        group: StorageGroup::Guides,
                    },
                },
                reply,
            })
            .await
            .unwrap();
            result.await.unwrap()
        };
        assert!(delete().await.unwrap_err().contains("Core is starting"));
        assert!(copy.is_file());
        assert_eq!(calls.load(Ordering::SeqCst), 0);
        launcher.send_modify(|state| state.phase = crate::launcher::Phase::Running);
        delete().await.unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert!(!copy.exists());
        let snapshot = observed.borrow().totals.clone().unwrap();
        assert_eq!(snapshot.guides.unwrap().count, 0);
        assert!(snapshot.logs.is_none() && snapshot.reports.is_none() && snapshot.rescue.is_none());
        cancel.cancel();
        task.await.unwrap();
    }

    #[tokio::test]
    async fn partial_rescue_removal_publishes_remaining_totals_before_refusing() {
        let dir = Temp::new();
        let root = &dir.0;
        let name = "1700000000.000000000";
        let folder = checked_root(root, Kind::Folder, true).unwrap().join(name);
        fs::create_dir(&folder).unwrap();
        let protected = folder.join("config.toml");
        fs::write(&protected, b"protected").unwrap();
        let export = checked_root(root, Kind::Export, true)
            .unwrap()
            .join(format!("{name}.jsonl"));
        fs::write(&export, b"export").unwrap();
        let (_, requests) = mpsc::channel(1);
        let (state, mut observed) = watch::channel(State::default());
        let worker = Worker {
            root: root.clone(),
            bundled: root.join("core"),
            config: protected.clone(),
            main_data: root.join("main"),
            cwd: root.clone(),
            requests,
            state,
            launcher: watch::channel(super::super::super::State::starting()).1,
        };
        worker
            .storage(None, StorageAction::List, &IpcOwner::new(root.clone()))
            .await
            .unwrap();
        assert_eq!(
            observed
                .borrow_and_update()
                .totals
                .as_ref()
                .unwrap()
                .rescue
                .as_ref()
                .unwrap()
                .count,
            2
        );
        let error = worker
            .storage(
                None,
                StorageAction::Delete {
                    group: StorageGroup::Rescue,
                },
                &IpcOwner::new(root.clone()),
            )
            .await
            .unwrap_err();
        assert!(error.contains("contains the main Core"));
        assert!(observed.has_changed().unwrap());
        let snapshot = observed.borrow();
        let total = snapshot.totals.as_ref().unwrap().rescue.as_ref().unwrap();
        assert_eq!((total.count, total.bytes), (1, 9));
        assert!(protected.is_file());
        assert!(!export.exists());
    }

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
        let (counts, problem) = totals(root, Some(a));
        assert!(problem.is_none());
        assert_eq!((counts.folders.count, counts.folders.bytes), (1, 3));
        assert_eq!((counts.exports.count, counts.exports.bytes), (1, 6));
        assert!(
            delete_group(root, Kind::Folder, Some(a), &[folders.join(b).join("main")]).is_some()
        );
        assert!(folders.join(b).is_dir());
        assert!(delete_group(root, Kind::Folder, Some(a), &[]).is_none());
        assert!(delete_group(root, Kind::Export, Some(a), &[]).is_none());
        assert!(folders.join(a).is_dir() && history.join("unknown.jsonl").exists());
        assert!(!folders.join(b).exists() && !history.join(format!("{a}.jsonl")).exists());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn first_send_uses_real_ipc_for_refusal_and_lost_result() {
        use shellboy::protocol::{PROTOCOL_VERSION, read_frame, write_frame};
        use std::{
            io::Write,
            os::unix::fs::{OpenOptionsExt, PermissionsExt},
        };
        for refuse in [true, false] {
            let root = PathBuf::from("/tmp").join(format!("sb-seed-{}", random_hex().unwrap()));
            fs::create_dir(&root).unwrap();
            let dir = Temp(root);
            let socket = dir.0.join("owner.sock");
            let listener = tokio::net::UnixListener::bind(&socket).unwrap();
            let instance = "fixture";
            let thread = "rescue";
            let facts = "startup record";
            let endpoint = serde_json::json!({"protocol_version": PROTOCOL_VERSION, "instance_id": instance, "transport": "unix", "address": socket});
            let release = dir.0.join("release");
            assert!(
                std::process::Command::new("/usr/bin/mkfifo")
                    .arg(&release)
                    .status()
                    .unwrap()
                    .success()
            );
            // Keep the FIFO open until shutdown; dropping it on failure gives the child EOF.
            let mut release = fs::OpenOptions::new()
                .read(true)
                .write(true)
                .custom_flags(libc::O_NONBLOCK)
                .open(&release)
                .unwrap();
            let child = dir.0.join("fixture-core");
            fs::write(
                &child,
                format!(
                    r#"#!/bin/sh
set -eu
printf '%s' '{endpoint}' > "$5/endpoint.json"
exec 3< release
printf '%s\n' '{{"event":"ready","state":"ready","instance_id":"{instance}"}}'
read -r shutdown <&3
[ "$shutdown" = shutdown ]
"#
                ),
            )
            .unwrap();
            fs::set_permissions(&child, fs::Permissions::from_mode(0o700)).unwrap();
            let (send, requests) = mpsc::channel(1);
            let (state, mut observed) = watch::channel(State::default());
            let worker = Worker {
                root: dir.0.clone(),
                bundled: child,
                config: dir.0.join("config.toml"),
                main_data: dir.0.join("main"),
                cwd: dir.0.clone(),
                requests,
                state,
                launcher: watch::channel(super::super::super::State::starting()).1,
            };
            let cancel = CancellationToken::new();
            let task = tokio::spawn(worker.run(cancel.clone(), IpcOwner::new(dir.0.clone())));
            let peer = async move {
                let mut submissions = 0;
                loop {
                    let (mut stream, _) = listener.accept().await.unwrap();
                    let _: ipc::Hello = read_frame(&mut stream).await.unwrap().unwrap();
                    write_frame(
                        &mut stream,
                        &ipc::Welcome {
                            protocol_version: PROTOCOL_VERSION,
                            instance_id: instance.into(),
                            operation_epoch: "fixture.0".into(),
                            capabilities: vec![],
                            owner_version: None,
                        },
                    )
                    .await
                    .unwrap();
                    let Some(frame) = read_frame::<_, serde_json::Value>(&mut stream)
                        .await
                        .unwrap()
                    else {
                        continue;
                    };
                    // The event subscription is unrelated to the seed command.
                    let Ok(request) = serde_json::from_value::<shellboy::protocol::Request>(frame)
                    else {
                        continue;
                    };
                    let operation_id = request.operation_id;
                    let result = match request.command {
                        Command::Status(_) => serde_json::json!({}),
                        Command::ThreadCreate(_) => serde_json::json!({"thread_id": thread}),
                        Command::MessageSend(args) => {
                            submissions += 1;
                            assert_eq!(args.thread_id.as_deref(), Some(thread));
                            assert_eq!(args.text, facts);
                            if refuse {
                                write_frame(&mut stream, &serde_json::json!({"protocol_version": PROTOCOL_VERSION, "operation_id": operation_id, "ok": false, "error": {"code":"input_limit", "message":"fixture refusal"}})).await.unwrap();
                            }
                            continue;
                        }
                        Command::OwnerShutdown(_) => {
                            release.write_all(b"shutdown\n").unwrap();
                            write_frame(&mut stream, &serde_json::json!({"protocol_version": PROTOCOL_VERSION, "operation_id": operation_id, "ok": true, "result": {}})).await.unwrap();
                            break submissions;
                        }
                        other => panic!("unexpected fixture command {other:?}"),
                    };
                    write_frame(&mut stream, &serde_json::json!({"protocol_version": PROTOCOL_VERSION, "operation_id": operation_id, "ok": true, "result": result})).await.unwrap();
                }
            };
            let open = async {
                let (reply, receipt) = tokio::sync::oneshot::channel();
                send.send(Admission {
                    request: Request::Open {
                        startup_facts: facts.into(),
                    },
                    reply,
                })
                .await
                .unwrap();
                receipt.await.unwrap().unwrap();
                let published = observed
                    .wait_for(|s| !s.starting && (s.session.is_some() || s.problem.is_some()))
                    .await
                    .unwrap()
                    .clone();
                assert!(published.problem.is_none(), "{:?}", published.problem);
                assert!(published.session.is_some());
                assert_eq!(published.thread.as_deref(), Some(thread));
                assert!(matches!(
                    (refuse, published.seed_problem),
                    (true, Some(SeedProblem::Refused(_)))
                        | (false, Some(SeedProblem::Unconfirmed(_)))
                ));
                cancel.cancel();
                task.await.unwrap();
            };
            let (submissions, ()) = timeout(std::time::Duration::from_secs(10), async {
                tokio::join!(peer, open)
            })
            .await
            .unwrap();
            assert_eq!(submissions, 1);
        }
    }

    #[tokio::test]
    async fn storage_replies_without_consuming_inventory_watch() {
        let dir = Temp::new();
        let root = &dir.0;
        let name = "123.000000001";
        let history = checked_root(root, Kind::Export, true).unwrap();
        fs::write(history.join(format!("{name}.jsonl")), b"export").unwrap();
        let folders = checked_root(root, Kind::Folder, true).unwrap();
        fs::create_dir(folders.join(name)).unwrap();
        let (send, requests) = mpsc::channel(1);
        let (state, mut held) = watch::channel(State::default());
        let worker = Worker {
            root: root.into(),
            bundled: root.join("unused"),
            config: root.join("config.toml"),
            main_data: folders.join(name).join("main"),
            cwd: root.into(),
            requests,
            state,
            launcher: watch::channel(super::super::super::State::starting()).1,
        };
        let cancel = CancellationToken::new();
        let task = tokio::spawn(worker.run(cancel.clone(), IpcOwner::new(dir.0.clone())));
        for (action, success) in [
            (StorageAction::List, true),
            (
                StorageAction::Delete {
                    group: StorageGroup::Rescue,
                },
                false,
            ),
        ] {
            let (reply, result) = tokio::sync::oneshot::channel();
            send.send(Admission {
                request: Request::Storage { action },
                reply,
            })
            .await
            .unwrap();
            assert_eq!(
                timeout(std::time::Duration::from_secs(5), result)
                    .await
                    .unwrap()
                    .unwrap()
                    .is_ok(),
                success
            );
        }
        assert!(held.has_changed().unwrap());
        let totals = held.borrow_and_update().totals.clone().unwrap();
        assert_eq!(totals.rescue.unwrap().count, 1);
        cancel.cancel();
        task.await.unwrap();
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
        assert_eq!(totals(&dir.0, None).0.folders.count, 0);
        assert!(remove(&dir.0, Kind::Folder, name, None, &[]).is_err());
        assert!(outside.0.join("kept").exists());
    }

    #[tokio::test]
    #[ignore = "requires a checksum-verified pinned Core binary in SHELLBOY_BIN"]
    async fn real_close_exports_and_export_failure_leaves_a_fresh_folder() {
        let dir = Temp::new();
        let root = &dir.0;
        fs::write(root.join("config.toml"), "default_connection='fixture'\ndefault_model='fixture'\n[connections.fixture]\nbase_url='http://127.0.0.1:1/v1'\n").unwrap();
        let (state, _) = watch::channel(State::default());
        let (_, requests) = mpsc::channel(1);
        let worker = Worker {
            root: root.into(),
            bundled: std::env::var_os("SHELLBOY_BIN").unwrap().into(),
            config: root.join("config.toml"),
            main_data: root.join("main"),
            cwd: root.into(),
            requests,
            state,
            launcher: watch::channel(super::super::super::State::starting()).1,
        };
        let cancel = CancellationToken::new();
        let mut previous = None;
        for fail in [false, true] {
            let record = serde_json::json!({"version": 1, "stage": "database", "interruption": "reopen_database", "estimated_remaining_ms": 42});
            let launcher = crate::launcher::State {
                phase: crate::launcher::Phase::Starting,
                instance_id: None,
                ready_at_ms: None,
                automatic_restart_available: false,
                restarted_after: None,
                failure: Some(crate::launcher::Failure::ExitedBeforeReady(
                    "raw fixture error".into(),
                )),
                stop_outcome: None,
                startup_stage: None,
                startup_diagnostic: None,
                studio_log: None,
                core_log: None,
                setup_warning: None,
            };
            let progress = (!fail).then_some(&record);
            let first = crate::launcher::rescue::startup_facts(
                &launcher,
                None,
                progress,
                root,
                Some("studio.log"),
                Some("core.log"),
            );
            if fail {
                assert!(first.contains("exited_before_ready"));
                assert!(!first.contains("raw fixture error"));
            } else {
                assert!(first.contains(&record.to_string()));
                assert!(!first.contains("exited_before_ready"));
            }
            let (mut session, seed_problem) = worker.open(&cancel, &first).await.unwrap();
            assert!(seed_problem.is_none());
            let name = session.name.clone();
            assert_ne!(Some(&name), previous.as_ref());
            let instance = session.scope.welcome.instance_id.clone();
            let seeded = format!("rescue fixture seeded message {fail}");
            let command =
                serde_json::from_value(serde_json::json!({"command":"message.send", "args":{
                    "thread_id":session.thread,"text":seeded,"human":true
                }}))
                .unwrap();
            let receipt = ipc::call_selected(&session.scope.data, &instance, command, None, None)
                .await
                .unwrap();
            assert!(receipt.ok, "{:?}", receipt.error);
            let message_id = receipt.result.unwrap()["message_id"]
                .as_str()
                .unwrap()
                .to_owned();
            let command =
                serde_json::from_value(serde_json::json!({"command":"wait","args":{"conditions":[
                {"type":"message_delivered","message_id":message_id}
            ],"timeout_ms":5000}}))
                .unwrap();
            let applied = ipc::call_selected(&session.scope.data, &instance, command, None, None)
                .await
                .unwrap();
            assert!(applied.ok, "{:?}", applied.error);
            let history = root.join("rescue-history");
            if fail {
                fs::rename(&history, root.join("first-export")).unwrap();
                fs::write(&history, b"blocked").unwrap();
            }
            // Retain only the fixture's observation of the actual child's stopped event.
            let mut stopped = session.owner.stopped.clone();
            assert!(stopped.borrow().is_none());
            let child = session.owner.child.take().unwrap();
            let result = worker.close(session).await;
            assert_eq!(result.is_err(), fail, "{result:?}");
            assert!(root.join("rescue").join(&name).is_dir());
            if !fail {
                let jsonl = fs::read_to_string(history.join(format!("{name}.jsonl"))).unwrap();
                assert!(jsonl.contains("shellboy-thread-export"));
                let user_rows: Vec<_> = jsonl
                    .lines()
                    .map(|line| serde_json::from_str::<serde_json::Value>(line).unwrap())
                    .filter(|row| {
                        row["type"] == "node"
                            && row["role"] == "current"
                            && row["node"]["provenance"]["kind"] == "user"
                    })
                    .map(|row| {
                        serde_json::from_str::<serde_json::Value>(
                            row["node"]["payload_json"].as_str().unwrap(),
                        )
                        .unwrap()
                    })
                    .collect();
                let contains = |row: &serde_json::Value, text: &str| {
                    row["content"].as_array().is_some_and(|items| {
                        items.iter().any(|item| item["text"].as_str() == Some(text))
                    })
                };
                assert_eq!(
                    user_rows.iter().filter(|row| contains(row, &first)).count(),
                    1,
                    "{user_rows:?}"
                );
                assert!(
                    user_rows.first().is_some_and(|row| contains(row, &first)),
                    "{user_rows:?}"
                );
                assert!(
                    user_rows.iter().skip(1).any(|row| contains(row, &seeded)),
                    "{user_rows:?}"
                );
            }
            let exact = timeout(
                OWNER_START_TIMEOUT,
                stopped.wait_for(|event| event.as_deref() == Some(&instance)),
            )
            .await
            .unwrap()
            .unwrap()
            .clone();
            assert_eq!(exact.as_deref(), Some(instance.as_str()));
            drop(child);
            let (counts, problem) = totals(root, None);
            assert_eq!(counts.folders.count, if fail { 2 } else { 1 });
            assert_eq!(problem.is_some(), fail);
            previous = Some(name);
        }
    }
}
