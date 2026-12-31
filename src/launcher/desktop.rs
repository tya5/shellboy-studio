mod maintenance;
mod rescue;
mod storage;
mod working_directory;

#[cfg(target_os = "linux")]
use super::linux as platform;
#[cfg(target_os = "macos")]
use super::macos as platform;
#[cfg(windows)]
use super::windows as platform;
use super::{
    Control,
    startup::{self, Refusal},
};
use crate::{
    auth::{Auth, random_hex},
    diagnostics::LogWriter,
    owner::{IpcOwner, Owner},
};
use serde::{Deserialize, Serialize};
use shellboy::config::{Config, PathEnvironment, resolve_config_path};
use std::{
    ffi::OsString,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    net::SocketAddr,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    process::{Child, Command as Process},
    sync::{mpsc, watch},
    time::timeout,
};
use tokio_util::sync::CancellationToken;

pub(super) const OWNER_START_TIMEOUT: Duration = Duration::from_secs(15);

enum ServerOwnership {
    Reused,
    Started {
        child: Box<tokio::process::Child>,
        retirement: Retirement,
    },
}

pub struct Retirement {
    pub cancel: CancellationToken,
    #[cfg(unix)]
    task: Option<tokio::task::JoinHandle<()>>,
}

impl Retirement {
    pub fn register(_receive_signals: bool) -> Result<Self, String> {
        #[cfg(unix)]
        if _receive_signals {
            return Self::register_for(CancellationToken::new());
        }
        Ok(Self {
            cancel: CancellationToken::new(),
            #[cfg(unix)]
            task: None,
        })
    }

    #[cfg(unix)]
    pub fn register_for(cancel: CancellationToken) -> Result<Self, String> {
        let task = {
            let mut terminate =
                tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                    .map_err(io)?;
            let mut interrupt =
                tokio::signal::unix::signal(tokio::signal::unix::SignalKind::interrupt())
                    .map_err(io)?;
            let mut hangup = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::hangup())
                .map_err(io)?;
            let signal_cancel = cancel.clone();
            Some(tokio::spawn(async move {
                tokio::select! {
                    _ = terminate.recv() => {},
                    _ = interrupt.recv() => {},
                    _ = hangup.recv() => {},
                }
                signal_cancel.cancel();
            }))
        };
        Ok(Self {
            cancel,
            #[cfg(unix)]
            task,
        })
    }

    pub(super) fn stop(&self) {
        #[cfg(unix)]
        if let Some(task) = &self.task {
            task.abort();
        }
    }
}

impl Drop for Retirement {
    fn drop(&mut self) {
        self.stop();
    }
}

struct ServerHandoff {
    ownership: ServerOwnership,
    result: Result<(), super::startup_report::Failure>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Marker {
    version: u8,
    pid: u32,
    started: String,
    address: SocketAddr,
    token_file: PathBuf,
    identity: String,
    data_dir: PathBuf,
}

/// The desktop options, with Core's meaning: `--config PATH` and `--data-dir PATH`.
#[derive(clap::Parser, Debug, Default)]
pub struct PathArgs {
    #[arg(long)]
    pub config: Option<PathBuf>,
    #[arg(long)]
    pub data_dir: Option<PathBuf>,
}

impl PathArgs {
    pub fn from_args(args: impl IntoIterator<Item = OsString>) -> Result<Self, String> {
        <Self as clap::Parser>::try_parse_from(
            std::iter::once(OsString::from("shellboy-studio")).chain(args),
        )
        .map_err(|_| "Studio accepts only --config PATH and --data-dir PATH.".into())
    }
}

/// The Core config file and owner data directory one desktop Studio uses.
#[derive(Clone, Debug, PartialEq)]
pub struct CorePaths {
    pub config: PathBuf,
    pub data_dir: PathBuf,
}

impl CorePaths {
    /// Core's precedence (config: argument > OS default; data directory: argument >
    /// SHELLBOY_DATA_DIR > config `data_dir` > OS default); relative arguments resolve
    /// against `cwd`. Reads the config file.
    pub fn resolve(args: &PathArgs, cwd: &Path, env: &PathEnvironment) -> Result<Self, String> {
        let unusable = |e: shellboy::config::ConfigError| {
            format!("Cannot use the Shellboy config or data directory: {e}")
        };
        Ok(Self {
            config: resolve_config_path(args.config.as_deref(), cwd, env).map_err(unusable)?,
            data_dir: Config::load_with_overrides(
                args.config.as_deref(),
                args.data_dir.as_deref(),
                cwd,
                env,
            )
            .map_err(unusable)?
            .data_dir,
        })
    }

    /// The bundle server uses the pair its launcher resolved, as given.
    pub fn resolved(args: PathArgs) -> Result<Self, String> {
        match (args.config, args.data_dir) {
            (Some(config), Some(data_dir)) if config.is_absolute() && data_dir.is_absolute() => {
                Ok(Self { config, data_dir })
            }
            _ => Err("The bundle server needs absolute --config and --data-dir".into()),
        }
    }

    fn server_args(&self) -> [OsString; 5] {
        [
            "bundle-server".into(),
            "--config".into(),
            self.config.clone().into(),
            "--data-dir".into(),
            self.data_dir.clone().into(),
        ]
    }
}

pub struct Launch {
    pub listener: Option<TcpListener>,
    pub data_dir: PathBuf,
    pub auth: Option<Auth>,
    pub control: Control,
    pub setup_warning: watch::Sender<Option<String>>,
    marker: PathBuf,
    rescue: Option<rescue::Worker>,
    owner: ManagedOwner,
    requests: mpsc::Receiver<super::Request>,
    state: watch::Sender<super::State>,
    diagnostic: watch::Sender<Option<String>>,
    crashes: std::collections::VecDeque<String>,
}

impl Drop for Launch {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.marker);
    }
}

impl Launch {
    /// Only in the process that holds running.lock (`hold_running`).
    pub async fn prepare(
        dir: &Path,
        cwd: &Path,
        paths: CorePaths,
    ) -> Result<Self, super::startup_report::Failure> {
        use super::startup_report::{Cause, Failure};
        if RUNNING.get().is_none() {
            return Err(Failure::new(
                Cause::Storage,
                "This process does not hold Studio's running lock",
            ));
        }
        let marker_path = dir.join("running.json");
        let exe = std::env::current_exe().map_err(|e| Failure::new(Cause::Settings, io(e)))?;
        let bundled =
            platform::bundled_core(&exe).map_err(|e| Failure::new(Cause::MissingCore, e))?;
        #[cfg(target_os = "macos")]
        let desktop_default = Some(Path::new("/"));
        #[cfg(windows)]
        let desktop_default = exe.parent();
        #[cfg(target_os = "linux")]
        let app_image = std::env::var_os("APPIMAGE")
            .map(PathBuf::from)
            .filter(|path| path.is_absolute());
        #[cfg(target_os = "linux")]
        let desktop_default = app_image.as_deref().unwrap_or(&exe).parent();
        let home = PathEnvironment::current()
            .home
            .filter(|path| path.is_absolute());
        let core_cwd = working_directory::core_working_directory(
            cwd,
            desktop_default,
            home.as_deref(),
            |path| path.canonicalize().ok(),
            |path| fs::read_dir(path).is_ok(),
        );
        if !bundled.is_file() {
            return Err(Failure::new(
                Cause::MissingCore,
                "Bundled Shellboy is missing",
            ));
        }
        let listener = bind_loopback(8751)
            .await
            .map_err(|e| Failure::new(Cause::Port, io(e)))?;
        let address = listener
            .local_addr()
            .map_err(|e| Failure::new(Cause::Port, io(e)))?;
        let auth = Auth::load_or_create(dir).map_err(|e| Failure::new(Cause::Verification, e))?;
        let CorePaths { config, data_dir } = paths;
        let pid = std::process::id();
        let identity = random_hex().map_err(|e| Failure::new(Cause::Verification, e))?;
        let marker = Marker {
            version: 2,
            pid,
            started: platform::process_start(pid).await.ok_or_else(|| {
                Failure::new(Cause::Verification, "Cannot identify the Studio process")
            })?,
            address,
            token_file: dir.join("token"),
            identity: identity.clone(),
            data_dir: data_dir.clone(),
        };
        let temporary = dir.join(format!(".running-{identity}"));
        let write = (|| -> std::io::Result<()> {
            let mut file = open_file(
                &temporary,
                OpenOptions::new().write(true).create_new(true),
                true,
            )?;
            serde_json::to_writer(&mut file, &marker)?;
            file.flush()?;
            fs::rename(&temporary, &marker_path)
        })();
        if write.is_err() {
            let _ = fs::remove_file(&temporary);
        }
        write.map_err(|e| Failure::new(Cause::Storage, io(e)))?;
        let (send, requests) = mpsc::channel(1);
        let (state, state_rx) = watch::channel(super::State::starting());
        let (diagnostic, receiver) = watch::channel(None);
        let (setup_warning, warning_rx) = watch::channel(None);
        let owner = ManagedOwner {
            bundled,
            config,
            cwd: core_cwd,
            log: dir.join("owner.log"),
            data: data_dir.clone(),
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
        let (rescue, rescue_control) = rescue::Worker::new(dir, &owner);
        Ok(Self {
            rescue: Some(rescue),
            listener: Some(listener),
            data_dir,
            auth: Some(auth),
            control: Control {
                rescue: Some(rescue_control),
                exit_requested: CancellationToken::new(),
                diagnostic: receiver,
                requests: send,
                startup_attempt: None,
                state: state_rx,
                marker: identity,
                setup_warning: warning_rx,
                studio_log: Some(dir.join("studio.log").display().to_string()),
                core_log: Some(owner.log.display().to_string()),
            },
            setup_warning,
            marker: marker_path,
            owner,
            requests,
            state,
            diagnostic,
            crashes: std::collections::VecDeque::new(),
        })
    }

    #[doc(hidden)]
    pub fn startup_admission(&mut self) -> crate::startup_attempt::Admission {
        let (input, admission) = crate::startup_attempt::Admission::channel();
        self.owner.startup_attempt = Some(input.clone());
        self.control.startup_attempt = Some(input);
        admission
    }

    pub async fn start_initial(&mut self) {
        self.start().await;
    }

    pub async fn supervise(&mut self, cancel: CancellationToken) {
        let rescue_cancel = cancel.child_token();
        let rescue = self
            .rescue
            .take()
            .map(|worker| tokio::spawn(worker.run(rescue_cancel.clone())));
        self.supervise_main(cancel).await;
        rescue_cancel.cancel();
        if let Some(rescue) = rescue {
            let _ = rescue.await;
        }
    }

    async fn supervise_main(&mut self, cancel: CancellationToken) {
        self.supervise_main_with(cancel, platform::stop_child).await;
    }

    async fn supervise_main_with(
        &mut self,
        cancel: CancellationToken,
        stop: impl AsyncFn(Option<&mut Child>, &Path, Option<&str>, Option<Duration>) -> Option<bool>,
    ) {
        use super::{
            Action, Phase, Request, State,
            maintenance::{MaintenanceOutcome, MaintenancePhase},
        };
        use crate::launcher::supervisor::{Decision, RestartState};
        let mut restart_state = RestartState::new();
        // An unconfirmed stop keeps the reservation until the original child is reaped or Studio quits.
        let mut maintenance_reserved = false;
        loop {
            if maintenance_reserved {
                let child = &mut self.owner.child;
                tokio::select! {
                    biased;
                    _ = cancel.cancelled() => {
                        if let Some(child) = child { let _ = child.try_wait(); }
                        return;
                    }
                    request = self.requests.recv() => match request {
                        Some(Request::Maintenance { admitted, .. }) => { let _ = admitted.send(false); }
                        Some(_) => {},
                        None => return,
                    },
                    Ok(_) = async { match child { Some(child) => child.wait().await, None => std::future::pending().await } } => {
                        self.owner.child = None;
                        self.owner.startup_event(crate::startup_attempt::Event::Exited).await;
                        if let Some(output) = self.owner.output.take() {
                            let _ = output.await;
                        }
                        let restart = !cancel.is_cancelled();
                        self.state.send_modify(|state| {
                            let mut operation = state.maintenance.take().expect("reserved");
                            operation.outcome = Some(MaintenanceOutcome::NotRun);
                            operation.phase = if restart { MaintenancePhase::Starting } else { MaintenancePhase::NotRestarted };
                            if restart {
                                *state = State::starting();
                            }
                            state.maintenance = Some(operation);
                        });
                        if !restart { return; }
                        maintenance_reserved = false;
                        self.start().await;
                    }
                }
                continue;
            }
            if self.owner.child.is_none() {
                tokio::select! {
                    biased;
                    _ = cancel.cancelled() => break,
                    request = self.requests.recv() => {
                        let Some(request) = request else { break };
                        match request {
                            Request::Lifecycle { action: Action::Start | Action::Restart, instance_id: None } => {
                                restart_state.manual_start();
                                self.replace_lifecycle(State::starting());
                                self.start().await;
                            }
                            Request::Maintenance { admitted, .. } => { let _ = admitted.send(false); }
                            _ => {}
                        }
                    }
                }
                continue;
            }
            let mut ready = false;
            let mut ready_closed = false;
            let mut manual = None;
            let mut maintenance = None;
            let exit = loop {
                let child = &mut self.owner.child;
                let ready_signal = &mut self.owner.ready;
                let starting_signal = &mut self.owner.starting;
                let has_starting_signal = starting_signal.is_some();
                tokio::select! {
                    biased;
                    _ = cancel.cancelled() => break None,
                    request = self.requests.recv() => {
                        let Some(request) = request else { break None; };
                        match request {
                            Request::Lifecycle { action, instance_id }
                                if matches!(action, Action::Stop | Action::Restart)
                                    && instance_id == self.owner.instance_id
                                    && (instance_id.is_some() || action == Action::Stop) => {
                                manual = Some(action);
                                break None;
                            }
                            Request::Maintenance { intent_id, action, instance_id, admitted } => {
                                if ready && !admitted.is_closed()
                                    && self.owner.instance_id.as_deref() == Some(instance_id.as_str())
                                    && self.owner.child.as_mut().is_some_and(|child| matches!(child.try_wait(), Ok(None)))
                                    && let Some(process) = self.owner.maintenance_command(action)
                                {
                                    maintenance = Some((intent_id, action, process, admitted));
                                    break None;
                                }
                                let _ = admitted.send(false);
                            }
                            _ => {}
                        }
                    },
                    result = async { match child { Some(p) => p.wait().await, None => std::future::pending().await } } => {
                        self.owner.startup_event(crate::startup_attempt::Event::Exited).await;
                        self.owner.child = None;
                        break Some(result);
                    },
                    changed = ready_signal.changed(), if !ready && !ready_closed => {
                        if changed.is_ok() {
                            let instance = ready_signal.borrow_and_update().clone();
                            if let Some(instance_id) = instance {
                                self.owner.startup_event(crate::startup_attempt::Event::Ready).await;
                                ready = true;
                                self.state.send_modify(|state| {
                                    state.phase = Phase::Running;
                                    state.instance_id = Some(instance_id.clone());
                                    if let Some(operation) = &mut state.maintenance
                                        && operation.phase == MaintenancePhase::Starting
                                    {
                                        operation.phase = MaintenancePhase::Ready;
                                    }
                                    state.ready_at_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok().and_then(|elapsed| elapsed.as_millis().try_into().ok());
                                });
                                self.owner.instance_id = Some(instance_id);
                                self.crashes.clear();
                                let warning = self.owner.env.as_ref().and_then(|env| env.warning.clone());
                                self.diagnostic.send_replace(warning);
                            }
                        } else {
                            ready_closed = true;
                        }
                    },
                    result = async { starting_signal.as_mut().expect("guarded").await }, if !ready && has_starting_signal => {
                        self.owner.starting = None;
                        if let Ok(instance_id) = result {
                            self.owner.startup_event(crate::startup_attempt::Event::Starting(instance_id)).await;
                        }
                    },
                }
            };
            if let Some((intent_id, action, process, admitted)) = maintenance {
                restart_state.manual_start();
                maintenance_reserved = self
                    .maintain_with(intent_id, action, process, admitted, &cancel, &stop)
                    .await;
                continue;
            }
            if let Some(action) = manual {
                let _ = self.drain_owner_with(&stop).await;
                self.owner.instance_id = None;
                if cancel.is_cancelled() {
                    break;
                }
                if restart_state.explicit_exit(action == Action::Restart) {
                    self.replace_lifecycle(State::starting());
                    self.start().await;
                } else {
                    let stop_outcome = self.state.borrow().stop_outcome;
                    self.replace_lifecycle(State {
                        phase: Phase::Stopped,
                        stop_outcome,
                        automatic_restart_available: restart_state.available(),
                        ..State::starting()
                    });
                }
                continue;
            }
            let Some(result) = exit else { break };
            if let Some(output) = self.owner.output.take() {
                let _ = output.await;
            }
            if let Some(instance_id) = self.owner.ready.borrow().clone() {
                ready = true;
                self.owner.instance_id = Some(instance_id);
            }
            let status = result.ok();
            let status_text = match &status {
                Some(status) if ready => format!("Core exited with {status}"),
                Some(status) => format!("Core exited before ready with {status}"),
                None if ready => "Core child wait failed".into(),
                None => "Core child wait failed before ready".into(),
            };
            let startup_failure = if ready {
                None
            } else {
                self.owner.startup_failure()
            };
            let exit_detail = status
                .as_ref()
                .map_or_else(|| "Status unavailable".into(), ToString::to_string);
            let child_exit = super::supervisor::classify(
                ready,
                status.as_ref().map(std::process::ExitStatus::success),
                status_text,
                startup_failure
                    .as_ref()
                    .map(|diagnostic| diagnostic.message.clone()),
            );
            self.state.send_if_modified(|state| {
                if let Some(operation) = &mut state.maintenance
                    && operation.phase == MaintenancePhase::Starting
                {
                    operation.phase = MaintenancePhase::StartFailed;
                    return true;
                }
                false
            });
            let decision = restart_state.exited(ready, child_exit);
            match decision {
                Decision::Stop => {
                    self.replace_lifecycle(State {
                        phase: Phase::Exited,
                        failure: (!ready)
                            .then(|| super::Failure::ExitedBeforeReady(exit_detail.clone())),
                        startup_stage: startup_failure.as_ref().and_then(|d| d.stage),
                        startup_diagnostic: startup_failure.map(|d| d.message),
                        automatic_restart_available: restart_state.available(),
                        ..State::starting()
                    });
                    continue;
                }
                Decision::ShowFailure(reason) => {
                    self.state.send_modify(|state| {
                        state.phase = Phase::Failed;
                        state.instance_id = None;
                        state.ready_at_ms = None;
                        state.startup_stage = startup_failure.as_ref().and_then(|d| d.stage);
                        state.startup_diagnostic = startup_failure.map(|d| d.message);
                        state.failure = Some(if ready {
                            super::Failure::OwnerFailure(super::startup::OWNER_FAILURE.into())
                        } else {
                            super::Failure::ExitedBeforeReady(exit_detail.clone())
                        });
                    });
                    self.publish_crash(reason);
                    continue;
                }
                Decision::Retry { reason } => {
                    self.replace_lifecycle(State {
                        automatic_restart_available: false,
                        restarted_after: Some(reason.clone()),
                        ..State::starting()
                    });
                    self.publish_crash(format!(
                        "Core crashed after ready ({reason}); restarting now"
                    ));
                    self.start().await;
                }
            }
        }
        let _ = self.drain_owner_with(&stop).await;
    }

    fn replace_lifecycle(&self, mut next: super::State) {
        self.state.send_modify(|current| {
            next.maintenance = current.maintenance.take();
            *current = next;
        });
    }

    async fn maintain_with(
        &mut self,
        intent_id: uuid::Uuid,
        action: super::maintenance::MaintenanceAction,
        process: Process,
        admitted: tokio::sync::oneshot::Sender<bool>,
        cancel: &CancellationToken,
        stop: impl AsyncFnOnce(
            Option<&mut Child>,
            &Path,
            Option<&str>,
            Option<Duration>,
        ) -> Option<bool>,
    ) -> bool {
        use super::{
            State, StopOutcome,
            maintenance::{Maintenance, MaintenanceOutcome, MaintenancePhase},
        };
        if cancel.is_cancelled() {
            let _ = admitted.send(false);
            return false;
        }
        self.state.send_modify(|state| {
            state.maintenance = Some(Maintenance {
                attempt_id: intent_id,
                action,
                phase: MaintenancePhase::Stopping,
                outcome: None,
            });
        });
        let _ = admitted.send(true);
        let stopped = self.drain_owner_with(stop).await;
        let reaped = stopped.is_some();
        self.owner.instance_id = None;
        let clean = stopped == Some(StopOutcome::Clean);
        let (outcome, may_restart) = if !clean {
            (MaintenanceOutcome::StopUnconfirmed, reaped)
        } else if cancel.is_cancelled() {
            (MaintenanceOutcome::NotRun, false)
        } else {
            self.state.send_modify(|state| {
                state.maintenance.as_mut().expect("reserved").phase = MaintenancePhase::Running
            });
            maintenance::run(process, action).await
        };
        let restart = may_restart && !cancel.is_cancelled();
        self.state.send_modify(|state| {
            let operation = state.maintenance.as_mut().expect("reserved");
            operation.outcome = Some(outcome);
            operation.phase = if restart {
                MaintenancePhase::Starting
            } else if !may_restart && !cancel.is_cancelled() {
                MaintenancePhase::ExitUnconfirmed
            } else {
                MaintenancePhase::NotRestarted
            };
        });
        if restart {
            self.replace_lifecycle(State::starting());
            self.start().await;
        }
        !reaped || (!may_restart && !cancel.is_cancelled())
    }

    async fn drain_owner_with(
        &mut self,
        stop: impl AsyncFnOnce(
            Option<&mut Child>,
            &Path,
            Option<&str>,
            Option<Duration>,
        ) -> Option<bool>,
    ) -> Option<super::StopOutcome> {
        use super::{Phase, StopOutcome};
        let Some(mut child) = self.owner.child.take() else {
            return Some(StopOutcome::Unconfirmed);
        };
        // Leave startup alone. The ready watch retains the report even if the child exits immediately.
        let reaped_successfully = match wait_for_ready(&mut child, &mut self.owner.ready).await {
            Ok(instance) => {
                self.owner
                    .startup_event(crate::startup_attempt::Event::Ready)
                    .await;
                self.state
                    .send_modify(|state| state.phase = Phase::Stopping);
                stop(
                    Some(&mut child),
                    &self.owner.data,
                    Some(&instance),
                    self.owner.stop_budget,
                )
                .await
            }
            Err(status) => status.ok().map(|status| status.success()),
        };
        if reaped_successfully.is_none() {
            self.owner.child = Some(child);
            self.state
                .send_modify(|state| state.stop_outcome = Some(StopOutcome::Unconfirmed));
            return None;
        }
        self.owner
            .startup_event(crate::startup_attempt::Event::Exited)
            .await;
        let output_drained = match self.owner.output.take() {
            Some(output) => output.await.is_ok(),
            None => false,
        };
        let reported = self.owner.stopped.borrow();
        let ready = self.owner.ready.borrow();
        let outcome = match reaped_successfully {
            Some(true) if output_drained && ready.is_some() && *reported == *ready => {
                StopOutcome::Clean
            }
            _ => StopOutcome::Unconfirmed,
        };
        crate::diagnostics::line(&format!("Managed Core stop: {outcome:?}"));
        self.state.send_modify(|state| {
            state.phase = Phase::Stopped;
            state.instance_id = None;
            state.ready_at_ms = None;
            state.stop_outcome = Some(outcome);
        });
        Some(outcome)
    }

    fn publish_crash(&mut self, message: String) {
        const HISTORY: usize = 20;
        self.crashes.push_back(message);
        if self.crashes.len() > HISTORY {
            self.crashes.pop_front();
        }
        self.diagnostic.send_replace(Some(
            self.crashes.iter().cloned().collect::<Vec<_>>().join("\n"),
        ));
    }

    async fn start(&mut self) {
        match self.owner.start().await {
            Ok(warning) => {
                if self.owner.child.is_none() {
                    self.state.send_modify(|state| {
                        state.phase = super::Phase::External;
                        if let Some(operation) = &mut state.maintenance
                            && operation.phase == super::maintenance::MaintenancePhase::Starting
                        {
                            operation.phase = super::maintenance::MaintenancePhase::Attached;
                        }
                    });
                }
                self.crashes.clear();
                self.diagnostic.send_replace(warning);
            }
            Err(reason) => {
                crate::diagnostics::line(&format!(
                    "shellboy-studio: bundled owner start refused or failed: {}",
                    reason.reason
                ));
                let message = reason.failure.message().to_owned();
                self.state.send_modify(|state| {
                    state.phase = super::Phase::Failed;
                    if let Some(operation) = &mut state.maintenance
                        && operation.phase == super::maintenance::MaintenancePhase::Starting
                    {
                        operation.phase = super::maintenance::MaintenancePhase::StartFailed;
                    }
                    state.failure = Some(reason.failure);
                    state.startup_diagnostic = Some(reason.reason);
                });
                self.publish_crash(message);
            }
        }
    }
}

pub(super) struct OwnerEnvironment {
    pub(super) vars: Vec<(OsString, OsString)>,
    pub(super) warning: Option<String>,
}

struct ManagedOwner {
    bundled: PathBuf,
    config: PathBuf,
    cwd: PathBuf,
    log: PathBuf,
    data: PathBuf,
    env: Option<OwnerEnvironment>,
    child: Option<Child>,
    starting: Option<tokio::sync::oneshot::Receiver<uuid::Uuid>>,
    ready: watch::Receiver<Option<String>>,
    stopped: watch::Receiver<Option<String>>,
    stop_budget: Option<Duration>,
    instance_id: Option<String>,
    output: Option<tokio::task::JoinHandle<()>>,
    /// Where this start's output begins in `log`; the log's writer resets it when it rotates.
    start_log_offset: Arc<AtomicU64>,
    startup_attempt: Option<crate::startup_attempt::Input>,
}

fn bundle_resources(bundled: &Path) -> &Path {
    let resources = bundled.parent().expect("bundled Core has a parent");
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let resources = resources.parent().expect("Core bin is in Resources");
    resources
}

impl ManagedOwner {
    fn resources(&self) -> &Path {
        bundle_resources(&self.bundled)
    }

    fn guide_args(&self) -> Vec<OsString> {
        crate::docs_source::guide_args(&self.data, Some(&self.resources().join("recipes")))
    }

    async fn startup_event(&mut self, event: crate::startup_attempt::Event) {
        if let Some(attempt) = &self.startup_attempt {
            attempt.send(event).await;
        }
    }

    fn startup_failure(&self) -> Option<super::supervisor::StartupDiagnostic> {
        use std::io::{Read, Seek, SeekFrom};
        let mut file = File::open(&self.log).ok()?;
        let length = file.metadata().ok()?.len();
        const TAIL: u64 = 16 * 1024;
        let start = self
            .start_log_offset
            .load(Ordering::SeqCst)
            .min(length)
            .max(length.saturating_sub(TAIL));
        file.seek(SeekFrom::Start(start)).ok()?;
        let mut bytes = Vec::with_capacity((length - start) as usize);
        file.take(length - start).read_to_end(&mut bytes).ok()?;
        bytes
            .split(|byte| *byte == b'\n')
            .rev()
            .find_map(super::supervisor::startup_error_line)
    }

    async fn start(&mut self) -> Result<Option<String>, Refusal> {
        let owner = IpcOwner::new(self.data.clone());
        self.start_with(&owner, |mut command| command.spawn().map_err(io))
            .await
    }

    async fn start_with(
        &mut self,
        owner: &impl Owner,
        spawn: impl FnOnce(Process) -> Result<Child, String>,
    ) -> Result<Option<String>, Refusal> {
        if startup::probe(owner).await? {
            return Ok(None);
        }
        if let Some(child) = &mut self.child {
            if child.try_wait().map_err(io)?.is_none() {
                return Err("The existing bundled process has not exited".into());
            }
            self.startup_event(crate::startup_attempt::Event::Exited)
                .await;
            self.child = None;
        }
        self.spawn_owned(spawn, false).await
    }

    async fn spawn_owned(
        &mut self,
        spawn: impl FnOnce(Process) -> Result<Child, String>,
        rescue: bool,
    ) -> Result<Option<String>, Refusal> {
        if self.env.is_none() {
            self.env = Some(
                platform::owner_environment(self.bundled.parent().expect("bundled Core directory"))
                    .await?,
            );
        }
        let env = self.env.as_ref().expect("captured environment");
        let process = || {
            let mut command = Process::new(&self.bundled);
            platform::configure_owner(&mut command, env);
            command
                .arg("--config")
                .arg(&self.config)
                .current_dir(&self.cwd)
                .stdin(Stdio::null())
                .kill_on_drop(true);
            command
        };
        // The one writer of owner.log: Core's stdout and stderr from `serve`.
        let log = Arc::new(Mutex::new(
            LogWriter::open(self.log.clone(), self.start_log_offset.clone(), open_log)
                .map_err(io)?,
        ));
        let config = self.config.clone();
        tokio::task::spawn_blocking(move || ensure_config_file(&config))
            .await
            .map_err(io)
            .and_then(|result| result.map_err(io))
            .map_err(|reason| Refusal {
                reason,
                failure: super::Failure::Configuration(
                    "Core configuration file could not be created.".into(),
                ),
            })?;
        let config = self.config.clone();
        self.stop_budget = tokio::task::spawn_blocking(move || {
            let config = shellboy::config::Config::parse(&fs::read_to_string(config).ok()?).ok()?;
            Some(Duration::from_millis(
                config
                    .io
                    .term_grace_ms
                    .saturating_add(config.io.drain_timeout_ms.saturating_mul(2))
                    .saturating_add(config.io.shutdown_grace_ms)
                    .saturating_add(if cfg!(unix) { 250 } else { 0 }),
            ))
        })
        .await
        .ok()
        .flatten();
        let mut command = process();
        command
            .kill_on_drop(false)
            .arg("serve")
            .arg("--data-dir")
            .arg(&self.data)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if !rescue {
            command.args(self.guide_args());
        }
        let written = log.lock().unwrap_or_else(|p| p.into_inner()).len();
        self.start_log_offset.store(written, Ordering::SeqCst);
        let mut child = spawn(command)?;
        let (starting_tx, starting_rx) = tokio::sync::oneshot::channel();
        self.starting = Some(starting_rx);
        let (ready_tx, ready_rx) = watch::channel(None);
        self.ready = ready_rx;
        let (stopped_tx, stopped_rx) = watch::channel(None);
        self.stopped = stopped_rx;
        self.instance_id = None;
        let (stdout, stderr) = (child.stdout.take(), child.stderr.take());
        self.output = (stdout.is_some() || stderr.is_some()).then(|| {
            tokio::spawn(async move {
                use super::supervisor::{ServeEvent, serve_event_line};
                let mut starting_tx = Some(starting_tx);
                copy_output(&log, stdout, stderr, |line| match serve_event_line(line) {
                    ServeEvent::Starting(instance_id) => {
                        if let Some(tx) = starting_tx.take() {
                            let _ = tx.send(instance_id);
                        }
                    }
                    ServeEvent::Ready(instance_id) => {
                        ready_tx.send_replace(Some(instance_id));
                    }
                    ServeEvent::CleanStopped(instance_id) => {
                        stopped_tx.send_replace(Some(instance_id));
                    }
                    ServeEvent::Other => {}
                })
                .await;
            })
        });
        self.child = Some(child);
        Ok(env.warning.clone())
    }
}

/// Up to this much of an unfinished line is held back, so the two streams don't mix within a line.
const LOG_LINE: usize = 8192;

/// Copies a child's stdout and stderr into `log` until both close, a whole line at a time per stream, so a
/// line from one never splits a line of the other. A line over `LOG_LINE` is cut into records of that
/// size, each ending in a newline. `on_line` sees each stdout line up to `LOG_LINE`; a longer one is
/// skipped. Writes go to the blocking pool. A failed write ends the
/// copy, and the pipes close with it.
async fn copy_output(
    log: &Arc<Mutex<LogWriter>>,
    stdout: Option<tokio::process::ChildStdout>,
    stderr: Option<tokio::process::ChildStderr>,
    mut on_line: impl FnMut(&[u8]),
) {
    let (mut stdout, mut stderr) = (stdout, stderr);
    let mut out = [0_u8; 4096];
    let mut err = [0_u8; 4096];
    let (mut out_line, mut err_line) = (Vec::new(), Vec::new());
    let mut oversized = false;
    while stdout.is_some() || stderr.is_some() {
        let (read, line, is_stdout) = tokio::select! {
            read = async { stdout.as_mut().expect("guarded").read(&mut out).await }, if stdout.is_some() => {
                match read {
                    Ok(0) | Err(_) => { stdout = None; (&[][..], &mut out_line, true) }
                    Ok(count) => (&out[..count], &mut out_line, true),
                }
            }
            read = async { stderr.as_mut().expect("guarded").read(&mut err).await }, if stderr.is_some() => {
                match read {
                    Ok(0) | Err(_) => { stderr = None; (&[][..], &mut err_line, false) }
                    Ok(count) => (&err[..count], &mut err_line, false),
                }
            }
        };
        let closed = read.is_empty();
        let mut ready = Vec::new();
        for piece in read.split_inclusive(|byte| *byte == b'\n') {
            line.extend_from_slice(piece);
            let complete = line.ends_with(b"\n");
            if is_stdout && complete && !oversized {
                on_line(&line[..line.len() - 1]);
            }
            if complete || line.len() >= LOG_LINE {
                if is_stdout {
                    oversized = !complete;
                }
                if !complete {
                    // A cut line still ends its record, so the next line starts on its own.
                    line.push(b'\n');
                }
                ready.append(line);
            }
        }
        if closed && !line.is_empty() {
            line.push(b'\n');
            ready.append(line);
        }
        if ready.is_empty() {
            continue;
        }
        let log = log.clone();
        let written = tokio::task::spawn_blocking(move || {
            log.lock().unwrap_or_else(|p| p.into_inner()).write(&ready)
        })
        .await;
        if !matches!(written, Ok(Ok(()))) {
            return;
        }
    }
}

fn ensure_config_file(path: &Path) -> std::io::Result<()> {
    use std::io::ErrorKind;
    match fs::symlink_metadata(path) {
        Ok(_) => return Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    match options.open(path) {
        Ok(_) => Ok(()),
        Err(error) if error.kind() == ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(error),
    }
}

pub(super) fn io(error: impl std::fmt::Display) -> String {
    error.to_string()
}

async fn wait_for_ready(
    child: &mut Child,
    ready: &mut watch::Receiver<Option<String>>,
) -> Result<String, std::io::Result<std::process::ExitStatus>> {
    loop {
        if let Some(instance) = ready.borrow_and_update().clone() {
            return Ok(instance);
        }
        tokio::select! {
            changed = ready.changed() => if changed.is_err() { return Err(child.wait().await); },
            status = child.wait() => return Err(status),
        }
    }
}

pub(super) async fn stop_owned_child(
    child: &mut Child,
    shutdown: impl std::future::Future<Output = bool>,
    budget: Option<Duration>,
) -> Option<bool> {
    if let Ok(Some(status)) = child.try_wait() {
        return Some(status.success());
    }
    if !shutdown.await {
        crate::diagnostics::line(
            "Managed Core did not acknowledge shutdown; observing its actual exit without force.",
        );
        return child.wait().await.ok().map(|status| status.success());
    }
    if let Some(budget) = budget {
        match timeout(budget, child.wait()).await {
            Ok(status) => return status.ok().map(|status| status.success()),
            Err(_) => crate::diagnostics::line(
                "Managed Core exceeded its configured shutdown threshold; still waiting without force.",
            ),
        }
    } else {
        crate::diagnostics::line(
            "Managed Core shutdown threshold unavailable; observing its actual exit without force.",
        );
    }
    child.wait().await.ok().map(|status| status.success())
}

async fn bind_loopback(port: u16) -> std::io::Result<TcpListener> {
    match TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], port))).await {
        Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => {
            TcpListener::bind("127.0.0.1:0").await
        }
        result => result,
    }
}

fn open_file(path: &Path, options: &mut OpenOptions, private: bool) -> std::io::Result<File> {
    platform::protect_file(options, private);
    let file = options.open(path)?;
    platform::check_file(&file)?;
    Ok(file)
}

/// running.lock of the config dir this process serves, held from before studio.log is opened until the
/// process exits, past its last diagnostic line. A refused second server never touches the live log.
static RUNNING: OnceLock<File> = OnceLock::new();

/// Takes `<dir>/running.lock` for the rest of this process. False when another server holds it.
pub fn hold_running(dir: &Path) -> Result<bool, String> {
    fs::create_dir_all(dir).map_err(io)?;
    platform::check_directory(dir).map_err(io)?;
    let lock = launcher_lock(dir, "running.lock")?;
    match lock.try_lock() {
        Ok(()) => {}
        Err(std::fs::TryLockError::WouldBlock) => return Ok(false),
        Err(std::fs::TryLockError::Error(error)) => return Err(io(error)),
    }
    RUNNING
        .set(lock)
        .map_err(|_| "This process already holds a running.lock".to_owned())?;
    Ok(true)
}

/// A desktop server's own diagnostics and panics go to `<dir>/studio.log`, capped like owner.log. The
/// launcher starts the server with no stdout or stderr, and only the holder of running.lock
/// (`hold_running`) opens it, so this server is the file's one writer.
pub fn studio_log(dir: &Path) -> Result<(), String> {
    if RUNNING.get().is_none() {
        return Err("This process doesn't hold Studio's running.lock".into());
    }
    let log = LogWriter::open(dir.join("studio.log"), Arc::default(), open_log).map_err(io)?;
    crate::diagnostics::write_to(log)
}

fn open_log(path: &Path) -> std::io::Result<File> {
    open_file(path, OpenOptions::new().append(true).create(true), true)
}

fn launcher_lock(dir: &Path, name: &str) -> Result<File, String> {
    open_file(
        &dir.join(name),
        OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true),
        true,
    )
    .map_err(io)
}

pub async fn open_or_start(
    dir: &Path,
    args: PathArgs,
) -> Result<(), super::startup_report::Failure> {
    use super::startup_report::{Cause, Failure};
    let cwd = std::env::current_dir().map_err(|e| Failure::new(Cause::Settings, io(e)))?;
    let paths = CorePaths::resolve(&args, &cwd, &PathEnvironment::current())
        .map_err(|e| Failure::new(Cause::Settings, e))?;
    let handoff = open_or_start_with(
        dir,
        &paths.data_dir,
        || {
            let exe = std::env::current_exe().map_err(|e| Failure::new(Cause::Server, io(e)))?;
            let bundled =
                platform::bundled_core(&exe).map_err(|e| Failure::new(Cause::MissingCore, e))?;
            if !bundled.is_file() {
                return Err(Failure::new(
                    Cause::MissingCore,
                    format!(
                        "Bundled Shellboy executable not found: {}",
                        bundled.display()
                    ),
                ));
            }
            let mut command = Process::new(exe);
            platform::detach(command.as_std_mut());
            command
                .args(paths.server_args())
                .stdin(Stdio::null())
                .stderr(Stdio::null());
            command.stdout(Stdio::null());
            command
                .spawn()
                .map(Some)
                .map_err(|e| Failure::new(Cause::Server, io(e)))
        },
        |url| async move { platform::open_browser(&url).await },
    )
    .await
    .map_err(|mut failure| {
        failure.data_dir = Some(paths.data_dir.clone());
        failure
    })?;
    finish_handoff(handoff).await.map_err(|mut failure| {
        failure.data_dir = Some(paths.data_dir);
        failure
    })
}

async fn open_or_start_with<F: std::future::Future<Output = Result<(), String>>>(
    dir: &Path,
    data_dir: &Path,
    spawn: impl FnOnce() -> Result<Option<tokio::process::Child>, super::startup_report::Failure>,
    open: impl FnOnce(String) -> F,
) -> Result<ServerHandoff, super::startup_report::Failure> {
    open_or_start_inner(
        dir,
        data_dir,
        spawn,
        open,
        #[cfg(test)]
        |_| {},
    )
    .await
}

async fn open_or_start_inner<F: std::future::Future<Output = Result<(), String>>>(
    dir: &Path,
    data_dir: &Path,
    spawn: impl FnOnce() -> Result<Option<tokio::process::Child>, super::startup_report::Failure>,
    open: impl FnOnce(String) -> F,
    #[cfg(test)] on_probe_locked: impl FnOnce(&File),
) -> Result<ServerHandoff, super::startup_report::Failure> {
    use super::startup_report::{Cause, Failure};
    let storage_error = |path: &Path, cause: &dyn std::fmt::Display| {
        Failure::new(
            Cause::Storage,
            format!(
                "Cannot use Studio's settings or log path {}: {cause}. Make sure the folder is available and your account can write there; on a managed PC, ask IT to check access.",
                path.display()
            ),
        )
    };
    fs::create_dir_all(dir).map_err(|e| storage_error(dir, &e))?;
    platform::check_directory(dir).map_err(|e| storage_error(dir, &e))?;
    let guard = launcher_lock(dir, "launcher.lock")
        .map_err(|e| storage_error(&dir.join("launcher.lock"), &e))?;
    let _guard = tokio::task::spawn_blocking(move || {
        guard.lock()?;
        Ok::<_, std::io::Error>(guard)
    })
    .await
    .map_err(|e| Failure::new(Cause::Storage, io(e)))?
    .map_err(|e| Failure::new(Cause::Storage, io(e)))?;
    let running = launcher_lock(dir, "running.lock")
        .map_err(|e| storage_error(&dir.join("running.lock"), &e))?;
    let can_start = match running.try_lock() {
        Ok(()) => {
            #[cfg(test)]
            on_probe_locked(&running);
            let marker = dir.join("running.json");
            fs::remove_file(&marker)
                .or_else(|e| {
                    if e.kind() == std::io::ErrorKind::NotFound {
                        Ok(())
                    } else {
                        Err(e)
                    }
                })
                .map_err(|e| storage_error(&marker, &e))?;
            let path = dir.join("studio.log");
            open_log(&path).map_err(|e| storage_error(&path, &e))?;
            // A fork in another thread can briefly hold a copy of this descriptor.
            // Release the probe lock itself before handing off to the server.
            running
                .unlock()
                .map_err(|e| storage_error(&dir.join("running.lock"), &e))?;
            drop(running);
            true
        }
        Err(std::fs::TryLockError::WouldBlock) => false,
        Err(std::fs::TryLockError::Error(error)) => {
            return Err(Failure::new(Cause::Storage, io(error)));
        }
    };
    // Spawn is the last fallible setup operation; ownership then stays in this handoff result.
    let mut ownership = if can_start {
        let retirement = Retirement::register(cfg!(target_os = "linux"))
            .map_err(|error| Failure::new(Cause::Server, error))?;
        match spawn()? {
            Some(child) => ServerOwnership::Started {
                child: Box::new(child),
                retirement,
            },
            None => ServerOwnership::Reused,
        }
    } else {
        ServerOwnership::Reused
    };
    let retirement_cancel = match &ownership {
        ServerOwnership::Started { retirement, .. } => Some(retirement.cancel.clone()),
        ServerOwnership::Reused => None,
    };
    let handoff = async {
        let deadline = tokio::time::Instant::now() + OWNER_START_TIMEOUT;
        loop {
            if let Some(marker) = read_marker(&dir.join("running.json"), dir)
                && platform::process_start(marker.pid).await.as_deref() == Some(&marker.started)
                && endpoint_matches(&marker).await
            {
                if !same_dir(&marker.data_dir, data_dir) {
                    break Err(Failure::new(
                        Cause::OtherDirectory,
                        format!(
                            "Studio is already running with another data directory.\n\nRunning: {}\nRequested: {}\n\nUse Exit in the running Studio, then open it again.",
                            marker.data_dir.display(),
                            data_dir.display()
                        ),
                    ));
                }
                let auth = match Auth::load_or_create(dir) {
                    Ok(auth) => auth,
                    Err(error) => break Err(Failure::new(Cause::Verification, error)),
                };
                let opened = open(format!("http://{}/#token={}", marker.address, auth.token()));
                let opened = opened.await;
                break opened.map_err(|error| Failure::new(
                    Cause::Browser,
                    format!("The operating system did not open Studio in the default browser: {error}"),
                ));
            }
            if let ServerOwnership::Started { child, .. } = &mut ownership
                && let Some(status) = child
                    .try_wait()
                    .map_err(|error| Failure::new(Cause::Server, io(error)))?
            {
                break Err(Failure::new(
                    Cause::from_child_exit(status.code()),
                    format!("Studio server stopped ({status}). See studio.log."),
                ));
            }
            if tokio::time::Instant::now() >= deadline {
                break Err(Failure::new(
                    Cause::Verification,
                    "No verified Studio response before the startup deadline.",
                ));
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    let result = if let Some(cancel) = retirement_cancel {
        tokio::select! {
            result = handoff => result,
            _ = cancel.cancelled() => Err(Failure::new(Cause::Server, "Studio launcher was asked to retire")),
        }
    } else {
        handoff.await
    };
    drop(_guard);
    Ok(ServerHandoff { ownership, result })
}

async fn finish_handoff(handoff: ServerHandoff) -> Result<(), super::startup_report::Failure> {
    let ServerHandoff { ownership, result } = handoff;
    match ownership {
        ServerOwnership::Reused => result,
        ServerOwnership::Started { child, retirement } => {
            #[cfg(target_os = "linux")]
            {
                use super::startup_report::{Cause, Failure};
                let child_result = platform::wait_for_payload(*child, retirement, result.is_err())
                    .await
                    .map_err(|detail| Failure::new(Cause::Server, detail));
                let child_result = match child_result {
                    Ok(platform::PayloadOutcome::Exited(status)) if status.success() => Ok(()),
                    Ok(platform::PayloadOutcome::Exited(_)) => Err(Failure::new(
                        Cause::Server,
                        "Studio bundle server exited unsuccessfully",
                    )),
                    Ok(platform::PayloadOutcome::Retired) => Ok(()),
                    Err(failure) => Err(failure),
                };
                match (result, child_result) {
                    (Err(original), Err(child)) => Err(Failure::new(
                        original.cause,
                        format!("{}; {}", original.detail, child.detail),
                    )),
                    (Err(original), Ok(())) => Err(original),
                    (Ok(()), Err(child)) => Err(child),
                    (Ok(()), Ok(())) => Ok(()),
                }
            }
            #[cfg(not(target_os = "linux"))]
            {
                drop((child, retirement));
                result
            }
        }
    }
}

/// Same directory, even when spelled differently (case, `..`, relative base).
/// The canonical form is only compared, never stored or shown.
fn same_dir(running: &Path, requested: &Path) -> bool {
    running == requested
        || matches!(
            (fs::canonicalize(running), fs::canonicalize(requested)),
            (Ok(a), Ok(b)) if a == b
        )
}

fn read_marker(path: &Path, dir: &Path) -> Option<Marker> {
    let file = open_file(path, OpenOptions::new().read(true), false).ok()?;
    let mut bytes = Vec::new();
    file.take(4097).read_to_end(&mut bytes).ok()?;
    let marker: Marker = serde_json::from_slice(&bytes).ok()?;
    (bytes.len() <= 4096
        && marker.version == 2
        && marker.pid > 0
        && marker.data_dir.is_absolute()
        && marker.address.ip().is_loopback()
        && marker.address.port() != 0
        && marker.token_file == dir.join("token")
        && marker.identity.len() == 64
        && marker.identity.bytes().all(|b| b.is_ascii_hexdigit()))
    .then_some(marker)
}

async fn endpoint_matches(marker: &Marker) -> bool {
    timeout(Duration::from_secs(1), async {
        let mut stream = TcpStream::connect(marker.address).await?;
        stream
            .write_all(
                format!("GET /healthz HTTP/1.0\r\nHost: {}\r\n\r\n", marker.address).as_bytes(),
            )
            .await?;
        let mut bytes = Vec::new();
        stream.take(4096).read_to_end(&mut bytes).await?;
        Ok::<_, std::io::Error>(
            String::from_utf8_lossy(&bytes)
                .split_once("\r\n\r\n")
                .is_some_and(|(head, body)| {
                    head.starts_with("HTTP/1.0 200 ") && body == marker.identity
                }),
        )
    })
    .await
    .is_ok_and(|result| result.unwrap_or(false))
}

/// A failed launch publishes one private report in Studio's report directory.
/// Leave it available after the launcher exits so the browser can load it.
async fn open_local_report<F: std::future::Future<Output = Result<(), String>>>(
    failure: &super::startup_report::Failure,
    settings: Option<&Path>,
    root: Option<&Path>,
    temporary: &Path,
    open: impl FnOnce(String) -> F,
) -> Result<(), String> {
    let page = super::startup_report::page(failure, settings);
    let path = root
        .filter(|_| failure.cause != super::startup_report::Cause::Storage)
        .map(|root| storage::write_report(root, page.as_bytes()))
        .and_then(Result::ok)
        .map_or_else(
            || storage::write_temporary_report(temporary, page.as_bytes()),
            Ok,
        )
        .map_err(|error| {
            format!(
                "Studio could not write a troubleshooting page: {error}. {}",
                failure.detail
            )
        })?;
    let url = url::Url::from_file_path(&path).map_err(|()| manual_path(&path))?;
    open(url.into()).await.map_err(|_| manual_path(&path))
}

fn manual_path(path: &Path) -> String {
    format!(
        "Open this troubleshooting page manually: {}",
        path.display()
    )
}

pub async fn recover_startup(
    outcome: Result<(), super::startup_report::Failure>,
    settings: Option<&Path>,
) -> Result<(), String> {
    recover_startup_with(
        outcome,
        settings,
        settings,
        &std::env::temp_dir(),
        |url| async move { platform::open_browser(&url).await },
        |message| async move { show_manual_error(&message, settings).await },
    )
    .await
}

async fn recover_startup_with<F, G>(
    outcome: Result<(), super::startup_report::Failure>,
    settings: Option<&Path>,
    root: Option<&Path>,
    temporary: &Path,
    open: impl FnOnce(String) -> F,
    manual: impl FnOnce(String) -> G,
) -> Result<(), String>
where
    F: std::future::Future<Output = Result<(), String>>,
    G: std::future::Future<Output = ()>,
{
    let Err(failure) = outcome else {
        return Ok(());
    };
    if let Err(message) = open_local_report(&failure, settings, root, temporary, open).await {
        manual(message).await;
    }
    Err(failure.detail)
}

async fn show_manual_error(message: &str, _settings: Option<&Path>) {
    #[cfg(windows)]
    platform::show_error(message, _settings);
    #[cfg(target_os = "macos")]
    {
        let _ = Process::new("/usr/bin/osascript")
            .args(["-e", "on run argv", "-e", "display alert \"Shellboy Studio could not open\" message (item 1 of argv) as critical", "-e", "end run", "--", message])
            .status().await;
    }
    #[cfg(target_os = "linux")]
    crate::diagnostics::line(message);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "subprocess fixture only"]
    fn child_fixture() {
        std::thread::sleep(Duration::from_secs(30));
    }

    #[test]
    #[ignore = "subprocess fixture only"]
    fn graceful_child_fixture() {
        use std::io::Read;
        let mut input = std::io::stdin();
        let mut bytes = Vec::new();
        let _ = input.read_to_end(&mut bytes);
    }

    #[test]
    #[ignore = "subprocess fixture only"]
    fn fake_core_child() {
        match std::env::var("STUDIO_FAKE_CORE_MODE").as_deref() {
            Ok("ready-crash") => {
                println!();
                println!(r#"{{"event":"ready","state":"ready","instance_id":"fixture-instance"}}"#);
                std::io::stdout().flush().unwrap();
                std::process::exit(1);
            }
            Ok("long-then-error") => {
                // An unfinished stdout line longer than one record, then the error on stderr.
                print!("{}", "x".repeat(9_000));
                std::io::stdout().flush().unwrap();
                eprintln!(
                    r#"{{"ok":false,"error":{{"message":"bad config","hint":"repair the config"}}}}"#
                );
                std::process::exit(1);
            }
            Ok("startup-error") => {
                eprintln!(
                    r#"{{"ok":false,"error":{{"message":"bad config","hint":"repair the config"}}}}"#
                );
                std::process::exit(1);
            }
            mode => panic!("unexpected fake child mode: {mode:?}"),
        }
    }

    #[tokio::test]
    #[ignore = "subprocess fixture only"]
    async fn maintenance_lock_child_fixture() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let data = PathBuf::from(std::env::var_os("STUDIO_MAINT_TEST_DATA").unwrap());
        let address = std::env::var("STUDIO_MAINT_TEST_ADDRESS").unwrap();
        let lock = shellboy::app::OwnerLock::acquire(&data).unwrap();
        let mut barrier = tokio::net::TcpStream::connect(address).await.unwrap();
        barrier.write_u8(1).await.unwrap();
        assert_eq!(barrier.read_u8().await.unwrap(), 3);
        drop(lock);
        if std::env::var_os("STUDIO_MAINT_TEST_FAIL").is_some() {
            std::process::exit(1);
        }
    }

    #[tokio::test]
    async fn maintenance_supervisor_reaps_then_runs_under_exclusive_lock_then_restarts() {
        for mode in [
            MaintenanceCase::Clean,
            MaintenanceCase::Unclean,
            MaintenanceCase::Quit,
            MaintenanceCase::Failed,
            MaintenanceCase::Unreaped,
            MaintenanceCase::LateReap,
        ] {
            maintenance_case(mode).await;
        }
    }

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum MaintenanceCase {
        Clean,
        Unclean,
        Quit,
        Failed,
        Unreaped,
        LateReap,
    }

    async fn maintenance_case(mode: MaintenanceCase) {
        use super::super::{
            Phase, State, StopOutcome,
            maintenance::{MaintenanceAction, MaintenanceOutcome, MaintenancePhase},
        };
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let dir = Temp::new();
        let data = dir.0.join("data");
        let listeners = (
            TcpListener::bind("127.0.0.1:0").await.unwrap(),
            TcpListener::bind("127.0.0.1:0").await.unwrap(),
        );
        let command = |listener: &TcpListener| {
            let mut cmd = Process::new(std::env::current_exe().unwrap());
            cmd.args([
                "--exact",
                "launcher::desktop::tests::maintenance_lock_child_fixture",
                "--ignored",
                "--quiet",
                "--nocapture",
            ])
            .env("STUDIO_MAINT_TEST_DATA", &data)
            .env(
                "STUDIO_MAINT_TEST_ADDRESS",
                listener.local_addr().unwrap().to_string(),
            )
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
            cmd
        };
        let mut original_command = command(&listeners.0);
        if mode == MaintenanceCase::Unclean {
            original_command.env("STUDIO_MAINT_TEST_FAIL", "1");
        }
        let mut child = original_command.spawn().unwrap();
        let mut stdout = child.stdout.take().unwrap();
        let output = tokio::spawn(async move {
            tokio::io::copy(&mut stdout, &mut tokio::io::sink())
                .await
                .unwrap();
        });
        let mut maintenance = command(&listeners.1);
        if mode == MaintenanceCase::Failed {
            maintenance.env("STUDIO_MAINT_TEST_FAIL", "1");
        }
        let config = dir.0.join("core.toml");
        fs::write(&config, "").unwrap();
        let (send, requests) = mpsc::channel(1);
        let (state, mut observed) = watch::channel(State::starting());
        let (diagnostic, receiver) = watch::channel(None);
        let (setup_warning, warning_rx) = watch::channel(None);
        let ready_id = Some("fixture-instance".to_owned());
        let (stopped, stopped_rx) = watch::channel(None);
        let mut launch = Launch {
            listener: None,
            data_dir: data.clone(),
            auth: None,
            control: Control {
                rescue: None,
                exit_requested: CancellationToken::new(),
                diagnostic: receiver,
                requests: send,
                startup_attempt: None,
                state: observed.clone(),
                marker: "fixture".into(),
                setup_warning: warning_rx,
                studio_log: None,
                core_log: None,
            },
            setup_warning,
            marker: dir.0.join("running.json"),
            rescue: None,
            owner: ManagedOwner {
                bundled: dir.0.join("bin/absent"),
                config,
                cwd: dir.0.clone(),
                log: dir.0.join("owner.log"),
                data: data.clone(),
                env: None,
                child: Some(child),
                starting: None,
                ready: watch::channel(ready_id.clone()).1,
                stopped: stopped_rx,
                stop_budget: Some(Duration::from_secs(10)),
                instance_id: ready_id.clone(),
                output: Some(output),
                start_log_offset: Arc::default(),
                startup_attempt: None,
            },
            requests,
            state,
            diagnostic,
            crashes: Default::default(),
        };
        let intent_id = uuid::Uuid::new_v4();
        let (admit, accepted) = tokio::sync::oneshot::channel::<bool>();
        let cancel = CancellationToken::new();
        // Begin stop only after the child has taken the production profile lock.
        let (mut original, _) = timeout(Duration::from_secs(10), listeners.0.accept())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(original.read_u8().await.unwrap(), 1);
        if matches!(mode, MaintenanceCase::Unreaped | MaintenanceCase::LateReap) {
            launch.owner.env = Some(OwnerEnvironment {
                vars: vec![],
                warning: None,
            });
            let (ready, receiver) = watch::channel(None);
            launch.owner.ready = receiver;
            ready.send_replace(ready_id.clone());
            let mut view = launch.control.state.clone();
            let requests = launch.control.requests.clone();
            let stops = std::sync::atomic::AtomicUsize::new(0);
            let person = async {
                view.wait_for(|s| s.phase == Phase::Running).await.unwrap();
                requests
                    .send(super::super::Request::Maintenance {
                        intent_id,
                        action: MaintenanceAction::Vacuum,
                        instance_id: "fixture-instance".into(),
                        admitted: admit,
                    })
                    .await
                    .unwrap();
                assert!(accepted.await.unwrap());
                view.wait_for(|s| {
                    s.maintenance
                        .as_ref()
                        .is_some_and(|m| m.phase == MaintenancePhase::ExitUnconfirmed)
                })
                .await
                .unwrap();
                let (admitted, receipt) = tokio::sync::oneshot::channel();
                requests
                    .send(super::super::Request::Maintenance {
                        intent_id: uuid::Uuid::new_v4(),
                        action: MaintenanceAction::ClearLogs,
                        instance_id: "fixture-instance".into(),
                        admitted,
                    })
                    .await
                    .unwrap();
                assert!(!receipt.await.unwrap());
                assert!(shellboy::app::OwnerLock::acquire(&data).is_err());
                if mode == MaintenanceCase::LateReap {
                    original.write_u8(3).await.unwrap();
                    let recovered = view
                        .wait_for(|s| {
                            s.maintenance
                                .as_ref()
                                .is_some_and(|m| m.phase == MaintenancePhase::StartFailed)
                        })
                        .await
                        .unwrap();
                    let operation = recovered.maintenance.as_ref().unwrap();
                    assert_eq!(operation.attempt_id, intent_id);
                    assert_eq!(operation.outcome, Some(MaintenanceOutcome::NotRun));
                    assert!(shellboy::app::OwnerLock::acquire(&data).is_ok());
                }
                cancel.cancel();
            };
            timeout(Duration::from_secs(10), async {
                tokio::join!(
                    launch.supervise_main_with(
                        cancel.clone(),
                        async |child: Option<&mut Child>, _, _, _| {
                            assert!(child.is_some());
                            assert_eq!(
                                stops.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
                                0,
                                "late exit or Quit must not stop the original child again"
                            );
                            None
                        }
                    ),
                    person
                );
            })
            .await
            .unwrap();
            assert_eq!(stops.load(std::sync::atomic::Ordering::Relaxed), 1);
            if mode == MaintenanceCase::LateReap {
                assert!(launch.owner.child.is_none());
                return;
            }
            assert!(shellboy::app::OwnerLock::acquire(&data).is_err());
            original.write_u8(3).await.unwrap();
            assert!(
                timeout(
                    Duration::from_secs(10),
                    launch.owner.child.as_mut().unwrap().wait()
                )
                .await
                .unwrap()
                .unwrap()
                .success()
            );
            return;
        }
        let (shutdown, shutdown_requested) = tokio::sync::oneshot::channel::<()>();
        let exercise = async {
            assert!(accepted.await.unwrap());
            assert_eq!(
                observed.borrow().maintenance.as_ref().unwrap().attempt_id,
                intent_id
            );
            shutdown_requested.await.unwrap();
            assert_eq!(
                observed.borrow().maintenance.as_ref().unwrap().phase,
                MaintenancePhase::Stopping
            );
            assert!(
                shellboy::app::OwnerLock::acquire(&data).is_err(),
                "original child still excludes competitors"
            );
            if mode == MaintenanceCase::Quit {
                cancel.cancel();
            }
            stopped.send_replace(ready_id);
            original.write_u8(3).await.unwrap();
            if matches!(mode, MaintenanceCase::Quit | MaintenanceCase::Unclean) {
                return;
            }
            let (mut standalone, _) = listeners.1.accept().await.unwrap();
            assert_eq!(standalone.read_u8().await.unwrap(), 1);
            {
                let running = observed.borrow();
                assert_eq!(running.phase, Phase::Stopped);
                assert_eq!(running.stop_outcome, Some(StopOutcome::Clean));
                let operation = running.maintenance.as_ref().unwrap();
                assert_eq!(operation.phase, MaintenancePhase::Running);
                assert!(operation.outcome.is_none());
            }
            assert!(
                shellboy::app::OwnerLock::acquire(&data).is_err(),
                "standalone excludes a competing owner"
            );
            standalone.write_u8(3).await.unwrap();
            let ended = observed
                .wait_for(|s| {
                    s.maintenance
                        .as_ref()
                        .is_some_and(|m| m.phase == MaintenancePhase::StartFailed)
                })
                .await
                .unwrap();
            assert!(matches!(
                ended.maintenance.as_ref().unwrap().outcome,
                Some(MaintenanceOutcome::Exited { success, .. }) if success == (mode == MaintenanceCase::Clean)
            ));
            assert!(shellboy::app::OwnerLock::acquire(&data).is_ok());
        };
        timeout(Duration::from_secs(15), async {
            tokio::join!(
                launch.maintain_with(
                    intent_id,
                    MaintenanceAction::Vacuum,
                    maintenance,
                    admit,
                    &cancel,
                    async move |child, _data, _instance, budget| {
                        stop_owned_child(
                            child.unwrap(),
                            async move { shutdown.send(()).is_ok() },
                            budget,
                        )
                        .await
                    }
                ),
                exercise,
            );
        })
        .await
        .unwrap_or_else(|_| panic!("maintenance fixture exceeded deadline: {mode:?}"));
        let final_state = observed.borrow();
        let operation = final_state.maintenance.as_ref().unwrap();
        match mode {
            MaintenanceCase::Quit => {
                assert_eq!(operation.phase, MaintenancePhase::NotRestarted);
                assert_eq!(operation.outcome, Some(MaintenanceOutcome::NotRun));
            }
            MaintenanceCase::Unclean => {
                assert_eq!(operation.phase, MaintenancePhase::StartFailed);
                assert_eq!(operation.outcome, Some(MaintenanceOutcome::StopUnconfirmed));
            }
            MaintenanceCase::Unreaped | MaintenanceCase::LateReap => {
                unreachable!("handled through the supervisor loop")
            }
            MaintenanceCase::Clean | MaintenanceCase::Failed => {
                assert_eq!(operation.phase, MaintenancePhase::StartFailed);
            }
        }
    }

    async fn fake_core(owner: &mut ManagedOwner, mode: &str) -> std::process::ExitStatus {
        use shellboy::protocol::{ApiError, Command, ErrorCode, Origin, Response};
        struct Probe;
        impl Owner for Probe {
            async fn call(
                &self,
                _: Command,
                _: Option<String>,
                _: Option<Origin>,
            ) -> Result<Response<serde_json::Value>, ApiError> {
                Err(ApiError::new(ErrorCode::AppNotRunning, "fixture offline"))
            }
        }
        owner
            .start_with(&Probe, move |_| {
                // Piped like the real command: stderr reaches owner.log through the one writer.
                let mut command = Process::new(std::env::current_exe().unwrap());
                command
                    .args([
                        "--exact",
                        "launcher::desktop::tests::fake_core_child",
                        "--ignored",
                        "--nocapture",
                    ])
                    .env("STUDIO_FAKE_CORE_MODE", mode)
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped());
                command.spawn().map_err(io)
            })
            .await
            .unwrap();
        let status = owner.child.as_mut().unwrap().wait().await.unwrap();
        if let Some(output) = owner.output.take() {
            output.await.unwrap();
        }
        status
    }

    fn sleeper() -> Child {
        Process::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "launcher::desktop::tests::child_fixture",
                "--ignored",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .unwrap()
    }
    fn child_held_by_stdin() -> Child {
        Process::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "launcher::desktop::tests::graceful_child_fixture",
                "--ignored",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .unwrap()
    }

    #[tokio::test]
    async fn reaping_does_not_depend_on_shutdown_admission() {
        for acknowledged in [true, false] {
            let mut child = child_held_by_stdin();
            let stdin = child.stdin.take().unwrap();
            assert!(
                stop_owned_child(
                    &mut child,
                    async move {
                        drop(stdin);
                        acknowledged
                    },
                    Some(Duration::from_secs(1))
                )
                .await
                    == Some(true)
            );
        }
        let mut child = child_held_by_stdin();
        drop(child.stdin.take().unwrap());
        assert!(child.wait().await.unwrap().success());
        assert_eq!(
            stop_owned_child(&mut child, async { panic!("already reaped") }, None).await,
            Some(true)
        );
    }

    #[test]
    fn clean_close_requires_the_positive_core_report() {
        let mut report = serde_json::json!({
            "protocol_version": shellboy::protocol::PROTOCOL_VERSION,
            "event": "stopped", "state": "stopped", "ok": true, "instance_id": "owner-a"
        });
        use crate::launcher::supervisor::{ServeEvent, serve_event_line};
        let read =
            |report: &serde_json::Value| serve_event_line(&serde_json::to_vec(report).unwrap());
        assert_eq!(read(&report), ServeEvent::CleanStopped("owner-a".into()));
        report["ok"] = false.into();
        assert_eq!(read(&report), ServeEvent::Other);
        report["ok"] = true.into();
        report["instance_id"] = "".into();
        assert_eq!(read(&report), ServeEvent::Other);
    }

    #[tokio::test]
    async fn shutdown_only_signals_the_owned_child() {
        let mut unrelated = sleeper();
        platform::stop_child(None, Path::new("unused"), None, None).await;
        assert!(unrelated.try_wait().unwrap().is_none());
        let mut owned = sleeper();
        let pid = owned.id().unwrap();
        assert!(platform::process_start(pid).await.is_some());
        owned.kill().await.unwrap();
        assert!(platform::process_start(pid).await.is_none());
        assert!(unrelated.try_wait().unwrap().is_none());
        unrelated.kill().await.unwrap();
    }

    pub(super) struct Temp(pub(super) PathBuf);
    impl Temp {
        pub(super) fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("studio-desktop-{}", random_hex().unwrap()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[cfg(windows)]
    #[test]
    fn windows_resolves_case_before_matching_the_application_folder() {
        let dir = Temp::new();
        let app = dir.0.join("FixtureApp");
        let home = dir.0.join("home");
        std::fs::create_dir(&app).unwrap();
        std::fs::create_dir(&home).unwrap();
        assert_eq!(
            working_directory::core_working_directory(
                &dir.0.join("fixtureapp"),
                Some(&app),
                Some(&home),
                |p| p.canonicalize().ok(),
                |p| std::fs::read_dir(p).is_ok(),
            ),
            home,
        );
    }

    #[tokio::test]
    async fn reachable_owner_is_not_owned_and_absent_owner_spawns_once() {
        use shellboy::protocol::{ApiError, Command, ErrorCode, Origin, Response};
        struct Probe(bool);
        impl Owner for Probe {
            async fn call(
                &self,
                command: Command,
                _: Option<String>,
                _: Option<Origin>,
            ) -> Result<Response<serde_json::Value>, ApiError> {
                assert!(matches!(command, Command::ThreadList(_)));
                if self.0 {
                    Ok(Response::success("fixture", serde_json::json!({})))
                } else {
                    Err(ApiError::new(ErrorCode::AppNotRunning, "fixture offline"))
                }
            }
        }
        // A custom (non-default) pair, as a TUI owner elsewhere would use it.
        let dir = Temp::new();
        let custom = dir.0.join("work");
        fs::create_dir_all(custom.join("data")).unwrap();
        let config = custom.join("config.toml");
        fs::write(&config, "").unwrap();
        let data = custom.join("data");
        let mut owner = ManagedOwner {
            bundled: dir.0.join("bundle/bin/fixture-core"),
            config: config.clone(),
            cwd: dir.0.clone(),
            log: dir.0.join("owner.log"),
            data: data.clone(),
            env: Some(OwnerEnvironment {
                vars: vec![],
                warning: None,
            }),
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
        let pointer = data.join("studio").join("agent-pointer.md");
        let guide = data.join("studio").join("docs");
        let recipes = owner.resources().join("recipes");
        fs::create_dir_all(&guide).unwrap();
        fs::create_dir_all(&recipes).unwrap();
        fs::write(&pointer, "fixture pointer").unwrap();
        let source_arg = |name: &str, path: &Path| {
            let mut arg = OsString::from(name);
            arg.push(path);
            arg
        };
        let guide_arg = source_arg("studio-guide=", &guide);
        let recipes_arg = source_arg("studio-recipes=", &recipes);
        // Keep the unrelated process alive until the witness explicitly releases it.
        let mut external = child_held_by_stdin();
        owner
            .start_with(&Probe(true), |_| panic!("reachable owner must not spawn"))
            .await
            .unwrap();
        assert!(owner.child.is_none(), "attached, not owned");
        platform::stop_child(
            owner.child.as_mut(),
            &owner.data,
            owner.instance_id.as_deref(),
            owner.stop_budget,
        )
        .await;
        assert!(external.try_wait().unwrap().is_none());
        owner
            .start_with(&Probe(false), |command| {
                let args: Vec<_> = command.as_std().get_args().collect();
                let values = |flag: &str| {
                    args.windows(2)
                        .filter(|pair| pair[0] == std::ffi::OsStr::new(flag))
                        .map(|pair| pair[1])
                        .collect::<Vec<_>>()
                };
                assert_eq!(values("--instructions"), [pointer.as_os_str()]);
                assert!(values("--docs-source").contains(&guide_arg.as_os_str()));
                assert!(values("--docs-source").contains(&recipes_arg.as_os_str()));
                Ok(sleeper())
            })
            .await
            .unwrap();
        let pid = owner.child.as_ref().unwrap().id().unwrap();
        assert!(
            owner
                .start_with(&Probe(false), |_| panic!(
                    "unreaped child must not spawn again"
                ))
                .await
                .is_err()
        );
        owner
            .start_with(&Probe(true), |_| {
                panic!("reachable owner must not spawn again")
            })
            .await
            .unwrap();
        assert_eq!(owner.child.as_ref().unwrap().id(), Some(pid));
        // The synthetic child has no OwnerShutdown endpoint; fixture cleanup is not a drain.
        owner.child.take().unwrap().kill().await.unwrap();
        assert!(external.try_wait().unwrap().is_none());
        external.kill().await.unwrap();
    }

    #[tokio::test]
    async fn fake_child_ready_crash_retries_and_pre_ready_error_stops_with_typed_reason() {
        use crate::launcher::supervisor::{Decision, RestartState};
        let dir = Temp::new();
        let config = dir.0.join("config.toml");
        fs::write(&config, "").unwrap();
        let make_owner = || ManagedOwner {
            bundled: dir.0.join("bin/shellboy"),
            config: config.clone(),
            cwd: dir.0.clone(),
            log: dir.0.join("owner.log"),
            data: dir.0.join("data"),
            env: Some(OwnerEnvironment {
                vars: vec![],
                warning: None,
            }),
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

        let mut crashing = make_owner();
        let status = fake_core(&mut crashing, "ready-crash").await;
        assert_eq!(status.code(), Some(1));
        assert_eq!(crashing.ready.borrow().as_deref(), Some("fixture-instance"));
        let mut state = RestartState::new();
        let crash = crate::launcher::supervisor::classify(
            crashing.ready.borrow().is_some(),
            Some(status.success()),
            format!("Core exited with {status}"),
            None,
        );
        assert!(matches!(state.exited(true, crash), Decision::Retry { .. }));

        let mut failing = make_owner();
        let status = fake_core(&mut failing, "startup-error").await;
        assert_eq!(status.code(), Some(1));
        assert!(failing.ready.borrow().is_none());
        let reason = failing
            .startup_failure()
            .expect("typed startup error from child log");
        assert_eq!(reason.message, "bad config repair the config");
        let failure = crate::launcher::supervisor::classify(
            failing.ready.borrow().is_some(),
            Some(status.success()),
            format!("Core exited before ready with {status}"),
            Some(reason.message),
        );
        assert_eq!(
            state.exited(false, failure),
            Decision::ShowFailure("bad config repair the config".into())
        );

        // A cut line on one stream doesn't run into the other stream's record.
        let mut cut = make_owner();
        fake_core(&mut cut, "long-then-error").await;
        assert_eq!(
            cut.startup_failure().as_ref().map(|d| d.message.as_str()),
            Some("bad config repair the config")
        );
    }

    #[tokio::test]
    async fn inaccessible_desktop_storage_names_path_before_spawn_or_browser() {
        let temp = Temp::new();
        let blocked_settings = temp.0.join("settings-file");
        fs::write(&blocked_settings, "not a directory").unwrap();
        let settings = temp.0.join("settings");
        let blocked_log = settings.join("studio.log");
        fs::create_dir_all(&blocked_log).unwrap();
        for (dir, blocked) in [
            (&blocked_settings, &blocked_settings),
            (&settings, &blocked_log),
        ] {
            let error = open_or_start_with(
                dir,
                &temp.0.join("data"),
                || panic!("must not spawn with inaccessible storage"),
                |_| std::future::ready(Err("browser was called".into())),
            )
            .await
            .map(|handoff| handoff.result)
            .and_then(|result| result)
            .unwrap_err();
            assert!(
                error.detail.contains(&blocked.display().to_string()),
                "{}",
                error.detail
            );
            assert!(
                error.detail.contains("your account can write there"),
                "{}",
                error.detail
            );
        }
    }

    #[tokio::test]
    async fn concurrent_opens_reuse_one_verified_authenticated_server() {
        use std::cell::RefCell;
        let dir = Temp::new();
        let path = &dir.0;
        let listener = bind_loopback(0).await.unwrap();
        let address = listener.local_addr().unwrap();
        let listener = RefCell::new(Some(listener));
        let started = platform::process_start(std::process::id()).await.unwrap();
        let token = Auth::load_or_create(path).unwrap();
        let data = path.join("data");
        let task = RefCell::new(None);
        let spawn = || {
            let listener = listener.borrow_mut().take().expect("start exactly once");
            *task.borrow_mut() = Some(fixture_studio(path, listener, started.clone(), &data));
            Ok(None)
        };
        let opens = RefCell::new(Vec::new());
        let open = |url| {
            opens.borrow_mut().push(url);
            std::future::ready(Ok(()))
        };
        let retained_probe = RefCell::new(None);
        let retain_probe = |running: &File| {
            // Keep the same open file description alive across the handoff, as a fork can.
            assert!(
                retained_probe
                    .replace(Some(running.try_clone().unwrap()))
                    .is_none()
            );
        };
        let (first, second) = tokio::join!(
            open_or_start_inner(path, &data, spawn, open, retain_probe),
            open_or_start_inner(path, &data, spawn, open, retain_probe)
        );
        if let Some(task) = task.into_inner() {
            task.abort();
            let _ = task.await;
        }
        first.unwrap().result.unwrap();
        second.unwrap().result.unwrap();
        let expected = format!("http://{address}/#token={}", token.token());
        assert_eq!(opens.into_inner(), vec![expected.clone(), expected]);
        // Both authenticated handoffs have completed before releasing the duplicate.
        drop(
            retained_probe
                .into_inner()
                .expect("successful running-lock probe"),
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn deferred_exit_allows_verified_reattachment_and_publishes_clean() {
        use crate::launcher::{Phase, State, StopOutcome};
        use tokio::io::AsyncWriteExt;

        let dir = Temp::new();
        let path = &dir.0;
        let data = path.join("data");
        let config = path.join("config.toml");
        fs::write(&config, "").unwrap();
        let listener = bind_loopback(0).await.unwrap();
        let address = listener.local_addr().unwrap();
        let started = platform::process_start(std::process::id()).await.unwrap();
        let server = fixture_studio(path, listener, started, &data);
        let mut owner = ManagedOwner {
            bundled: path.join("fixture-core"),
            config,
            cwd: path.clone(),
            log: path.join("owner.log"),
            data: data.clone(),
            env: Some(OwnerEnvironment {
                vars: vec![],
                warning: None,
            }),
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
        owner
            .start_with(&IpcOwner::new(data.clone()), |_| {
                Process::new("/bin/sh").arg("-c").arg(r#"
stop() { printf '%s\n' "$1"; exit 0; }
trap 'stop "$1"' TERM
read -r release || exit 91
printf '%s\n' '{"event":"ready","state":"ready","instance_id":"fixture-owner"}'
read -r abort
exit 92
"#).arg("fixture-core").arg(serde_json::json!({
                "protocol_version": shellboy::protocol::PROTOCOL_VERSION,
                "event": "stopped", "state": "stopped", "ok": true, "instance_id": "fixture-owner"
            }).to_string()).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
                .kill_on_drop(true).spawn().map_err(io)
            })
            .await
            .unwrap();
        let mut input = owner.child.as_mut().unwrap().stdin.take().unwrap();
        let (state, observed) = watch::channel(State::starting());
        let (send, requests) = mpsc::channel(1);
        let (diagnostic, receiver) = watch::channel(None);
        let (setup_warning, warning_rx) = watch::channel(None);
        let auth = Auth::load_or_create(path).unwrap();
        let exit = CancellationToken::new();
        let mut launch = Launch {
            rescue: None,
            listener: None,
            data_dir: data.clone(),
            auth: None,
            control: Control {
                rescue: None,
                exit_requested: exit.clone(),
                diagnostic: receiver,
                requests: send,
                startup_attempt: None,
                state: observed.clone(),
                marker: String::new(),
                setup_warning: warning_rx,
                studio_log: None,
                core_log: None,
            },
            setup_warning,
            marker: path.join("running.json"),
            owner,
            requests,
            state,
            diagnostic,
            crashes: Default::default(),
        };
        exit.cancel();
        let result = timeout(Duration::from_secs(5), async {
            tokio::join!(biased; launch.supervise(exit), async {
                let handoff = open_or_start_with(path, &data, || panic!("must reuse the draining server"), |url| {
                    assert_eq!(url, format!("http://{address}/#token={}", auth.token()));
                    std::future::ready(Ok(()))
                }).await.unwrap();
                finish_handoff(handoff).await.unwrap();
                assert_eq!(observed.borrow().phase, Phase::Starting);
                input.write_all(b"release\n").await.unwrap();
                // Do not close stdin before the exact child receives its stop request.
                observed.clone().wait_for(|state| state.phase == Phase::Stopped).await.unwrap();
            });
        }).await;
        server.abort();
        let _ = server.await;
        result.expect("deferred shutdown watchdog");
        assert_eq!(observed.borrow().stop_outcome, Some(StopOutcome::Clean));
    }

    /// A verified running Studio: holds running.lock, writes its marker, answers /healthz.
    fn fixture_studio(
        path: &Path,
        listener: TcpListener,
        started: String,
        data_dir: &Path,
    ) -> tokio::task::JoinHandle<()> {
        let lock = launcher_lock(path, "running.lock").unwrap();
        lock.try_lock().unwrap();
        let identity = random_hex().unwrap();
        let marker = Marker {
            version: 2,
            pid: std::process::id(),
            started,
            address: listener.local_addr().unwrap(),
            token_file: path.join("token"),
            identity: identity.clone(),
            data_dir: data_dir.into(),
        };
        let disk = path.join("running.json");
        serde_json::to_writer(File::create(&disk).unwrap(), &marker).unwrap();
        tokio::spawn(async move {
            let _lock = lock;
            axum::serve(
                listener,
                axum::Router::new().route(
                    "/healthz",
                    axum::routing::get(move || async move { identity }),
                ),
            )
            .await
            .unwrap();
        })
    }

    #[tokio::test]
    async fn reopen_with_another_data_dir_is_refused_with_both_paths() {
        let dir = Temp::new();
        let path = &dir.0;
        let running = path.join("running-data");
        let requested = path.join("requested-data");
        let started = platform::process_start(std::process::id()).await.unwrap();
        let listener = bind_loopback(0).await.unwrap();
        let task = fixture_studio(path, listener, started, &running);
        let error = open_or_start_with(
            path,
            &requested,
            || panic!("a running Studio must not be started again"),
            |_: String| std::future::ready(Err("opened another data directory".into())),
        )
        .await
        .map(|handoff| handoff.result)
        .and_then(|result| result)
        .unwrap_err();
        assert!(
            error.detail.contains(&running.display().to_string()),
            "{}",
            error.detail
        );
        assert!(
            error.detail.contains(&requested.display().to_string()),
            "{}",
            error.detail
        );
        let opened = open_or_start_with(
            path,
            &running,
            || panic!("a running Studio must not be started again"),
            |url: String| async move {
                assert!(url.contains("#token="));
                Ok(())
            },
        )
        .await
        .unwrap()
        .result;
        // The running folder spelled differently is the same folder, not a refusal.
        fs::create_dir_all(running.join("sub")).unwrap();
        let respelled = open_or_start_with(
            path,
            &running.join("sub").join(".."),
            || panic!("a running Studio must not be started again"),
            |url: String| async move {
                assert!(url.contains("#token="));
                Ok(())
            },
        )
        .await;
        let respelled = respelled.unwrap();
        assert!(matches!(respelled.ownership, ServerOwnership::Reused));
        assert!(respelled.result.is_ok());
        task.abort();
        let _ = task.await;
        assert!(opened.is_ok());
    }

    #[test]
    fn desktop_paths_follow_core_precedence_and_launch_cwd() {
        let dir = Temp::new();
        let cwd = dir.0.join("launch");
        fs::create_dir_all(cwd.join("cfg")).unwrap();
        fs::write(cwd.join("cfg/config.toml"), "data_dir = \"from-toml\"\n").unwrap();
        let mut env = PathEnvironment::current();
        env.home = Some(dir.0.join("home"));
        env.xdg_config_home = None;
        env.xdg_data_home = None;
        env.appdata = Some(dir.0.join("appdata"));
        env.localappdata = Some(dir.0.join("localappdata"));
        env.data_dir = Some("env-data".into());
        let args = |data: Option<&str>| {
            PathArgs::from_args(
                ["--config", "cfg/config.toml"]
                    .into_iter()
                    .chain(data.into_iter().flat_map(|d| ["--data-dir", d]))
                    .map(OsString::from),
            )
            .unwrap()
        };
        let config = cwd.join("cfg/config.toml");
        // Relative arguments resolve against the launch cwd; the argument wins.
        let explicit = CorePaths::resolve(&args(Some("data")), &cwd, &env).unwrap();
        assert_eq!(
            explicit,
            CorePaths {
                config: config.clone(),
                data_dir: cwd.join("data")
            }
        );
        // Then SHELLBOY_DATA_DIR, then the config's data_dir (relative to the config).
        let from_env = CorePaths::resolve(&args(None), &cwd, &env).unwrap();
        assert_eq!(from_env.data_dir, cwd.join("env-data"));
        env.data_dir = None;
        let from_toml = CorePaths::resolve(&args(None), &cwd, &env).unwrap();
        assert_eq!(from_toml.data_dir, cwd.join("cfg/from-toml"));
        // Without arguments: Core's OS defaults.
        let default = CorePaths::resolve(&PathArgs::default(), &cwd, &env).unwrap();
        assert_eq!(default.config, env.default_config_path().unwrap());
        assert_eq!(default.data_dir, env.default_data_dir().unwrap());
        // The bundle server receives exactly the launcher's resolved pair.
        let server = explicit.server_args();
        assert_eq!(server[0], "bundle-server");
        let received = PathArgs::from_args(server.into_iter().skip(1)).unwrap();
        assert_eq!(CorePaths::resolved(received).unwrap(), explicit);
        assert!(CorePaths::resolved(args(Some("data"))).is_err());
        assert!(PathArgs::from_args(["--no-auth".into()]).is_err());
    }

    #[tokio::test]
    async fn occupied_loopback_port_falls_back() {
        let first = bind_loopback(0).await.unwrap();
        let second = bind_loopback(first.local_addr().unwrap().port())
            .await
            .unwrap();
        assert!(second.local_addr().unwrap().ip().is_loopback());
        assert_ne!(first.local_addr().unwrap(), second.local_addr().unwrap());
    }

    #[test]
    fn launcher_and_server_locks_serialize_separately_and_release() {
        let dir = std::env::temp_dir().join(format!("studio-locks-{}", random_hex().unwrap()));
        fs::create_dir(&dir).unwrap();
        struct Cleanup(PathBuf);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }
        let _cleanup = Cleanup(dir.clone());
        let launcher = launcher_lock(&dir, "launcher.lock").unwrap();
        launcher.lock().unwrap();
        let server = launcher_lock(&dir, "running.lock").unwrap();
        server.try_lock().unwrap();
        let contender = launcher_lock(&dir, "launcher.lock").unwrap();
        assert!(matches!(
            contender.try_lock(),
            Err(std::fs::TryLockError::WouldBlock)
        ));
        drop(launcher);
        contender.lock().unwrap();
        let running = launcher_lock(&dir, "running.lock").unwrap();
        assert!(matches!(
            running.try_lock(),
            Err(std::fs::TryLockError::WouldBlock)
        ));
        drop(server);
        running.try_lock().unwrap();
    }

    #[test]
    fn a_refused_second_server_leaves_the_live_log_alone() {
        let dir = std::env::temp_dir().join(format!("studio-refused-{}", random_hex().unwrap()));
        fs::create_dir(&dir).unwrap();
        struct Cleanup(PathBuf);
        impl Drop for Cleanup {
            fn drop(&mut self) {
                let _ = fs::remove_dir_all(&self.0);
            }
        }
        let _cleanup = Cleanup(dir.clone());
        let live = launcher_lock(&dir, "running.lock").unwrap();
        live.try_lock().unwrap();
        fs::write(dir.join("studio.log"), "live\n").unwrap();
        assert_eq!(hold_running(&dir), Ok(false));
        assert!(
            studio_log(&dir).is_err(),
            "only the holder opens studio.log"
        );
        assert_eq!(
            fs::read_to_string(dir.join("studio.log")).unwrap(),
            "live\n"
        );
        assert!(!dir.join("studio.log.1").exists());
    }

    #[tokio::test]
    async fn failed_desktop_handoff_opens_a_local_report() {
        let dir = Temp::new();
        let data_dir = dir.0.join("data");
        let failure = open_or_start_with(
            &dir.0,
            &data_dir,
            || {
                Err(super::super::startup_report::Failure::new(
                    super::super::startup_report::Cause::Server,
                    "fixture <launch> failed",
                ))
            },
            |_| async { panic!("no serving endpoint") },
        )
        .await
        .map(|handoff| handoff.result)
        .and_then(|result| result);
        assert!(
            recover_startup_with(
                failure,
                Some(&dir.0),
                Some(&dir.0),
                &dir.0,
                |url| async move {
                    let path = url::Url::parse(&url).unwrap().to_file_path().unwrap();
                    let page = fs::read_to_string(path).unwrap();
                    assert!(page.contains("fixture &lt;launch&gt; failed"));
                    assert!(page.contains(">Copy details</button>"));
                    assert!(!page.contains(">Retry</button>"));
                    Ok(())
                },
                |_| async { panic!("working file opener must not open a popup") }
            )
            .await
            .is_err()
        );
    }

    #[tokio::test]
    async fn unavailable_studio_storage_still_opens_temporary_report() {
        let temp = Temp::new();
        let unavailable = temp.0.join("blocked");
        fs::write(&unavailable, b"not a directory").unwrap();
        let diagnostic_marker = "storage-fixture-4f49";
        let failure = super::super::startup_report::Failure::new(
            super::super::startup_report::Cause::Storage,
            diagnostic_marker,
        );
        let expected_root = &temp.0;
        assert!(
            recover_startup_with(
                Err(failure),
                Some(&unavailable),
                Some(&unavailable),
                &temp.0,
                |url| async move {
                    let path = url::Url::parse(&url).unwrap().to_file_path().unwrap();
                    assert!(path.starts_with(expected_root));
                    assert!(!path.starts_with(expected_root.join("startup-reports")));
                    assert!(
                        fs::read_to_string(path)
                            .unwrap()
                            .contains(diagnostic_marker)
                    );
                    Ok(())
                },
                |_| async { panic!("temporary report should open") }
            )
            .await
            .is_err()
        );
    }

    #[tokio::test]
    async fn marker_requires_exact_live_studio_identity() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            axum::serve(
                listener,
                axum::Router::new().route(
                    "/healthz",
                    axum::routing::get(|| async { "fixture-identity" }),
                ),
            )
            .await
            .unwrap();
        });
        let mut marker = Marker {
            version: 1,
            pid: std::process::id(),
            started: String::new(),
            address,
            token_file: PathBuf::from("token"),
            identity: "wrong".into(),
            data_dir: PathBuf::new(),
        };
        assert!(!endpoint_matches(&marker).await);
        marker.identity = "fixture-identity".into();
        assert!(endpoint_matches(&marker).await);
        server.abort();
        let _ = server.await;
    }
}
