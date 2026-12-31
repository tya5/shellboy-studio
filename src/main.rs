use clap::{Parser, Subcommand, ValueEnum};
use shellboy::config::{PathEnvironment, resolve_cli_data_dir};
use shellboy_studio::{
    auth::{Auth, default_config_dir},
    events::PollConfig,
    hub::Hub,
    owner::{IpcOwner, startup_probe},
    server::{ServerConfig, Shared, serve},
};
use std::{io::IsTerminal, net::SocketAddr, path::PathBuf, process::ExitCode, sync::Arc};
use tokio_util::sync::CancellationToken;

/// Browser bridge for a running Shellboy owner.
#[derive(Parser)]
#[command(version)]
struct Args {
    #[command(subcommand)]
    command: Option<CliCommand>,
    /// Address to listen on. Loopback by default; anything else is plain HTTP.
    #[arg(long, default_value = "127.0.0.1:8751")]
    listen: SocketAddr,
    /// Owner data directory (default: SHELLBOY_DATA_DIR, then the OS default).
    #[arg(long)]
    data_dir: Option<PathBuf>,
    /// Directory for the bridge token (default: the OS config directory).
    #[arg(long)]
    config_dir: Option<PathBuf>,
    /// Extra Host names reachable from other devices via HTTPS proxy/VPN. Repeatable.
    #[arg(long = "allow-host")]
    allow_host: Vec<String>,
    /// Skip token/session checks. Only for trusted access; NEVER expose publicly (e.g. Funnel).
    #[arg(long)]
    no_auth: bool,
    /// Serve the team entry and route requests using this JSON config.
    #[cfg(unix)]
    #[arg(long, conflicts_with_all = ["listen", "no_auth", "debug", "data_dir", "config_dir", "allow_host", "team_backend_socket", "enrolled_read_issuer", "enrolled_read_upstream"])]
    team_config: Option<PathBuf>,
    /// Serve a team backend on its provisioned Unix socket instead of TCP.
    #[cfg(unix)]
    #[arg(long, conflicts_with_all = ["listen", "no_auth", "debug", "enrolled_read_issuer", "enrolled_read_upstream"])]
    team_backend_socket: Option<PathBuf>,
    /// Allow authenticated enrollment for one read-only Studio client.
    #[arg(long, conflicts_with = "no_auth")]
    enrolled_read_issuer: bool,
    /// Fixed upstream Studio origin for enrolled Thread-list reads.
    #[arg(long, conflicts_with = "no_auth")]
    enrolled_read_upstream: Option<String>,
    /// Enable the /debug page (off by default).
    #[arg(long)]
    debug: bool,
}

#[derive(Subcommand)]
enum CliCommand {
    /// Print a bundled Studio guide without starting the bridge.
    Guide { guide: GuideKind },
}

#[derive(Clone, ValueEnum)]
enum GuideKind {
    User,
    Agent,
}

const USER_GUIDE: &str = include_str!("../docs/guides/user-guide.md");
const AGENT_GUIDE: &str = include_str!("../docs/guides/agent-guide.md");

fn install_pointer(data_dir: &std::path::Path) -> std::io::Result<()> {
    let dir = data_dir.join("studio");
    std::fs::create_dir_all(&dir)?;
    let source = shellboy_studio::docs_source::GUIDE_SOURCE;
    std::fs::write(
        dir.join("agent-pointer.md"),
        format!(
            "To make the person a screen or app, or for layouts, viewers, enrolled answers: shellboy docs list --parent {source}\n"
        ),
    )?;
    // One-off cleanup until 1.0 (#578): Studio before #573 wrote this exact file, and nothing
    // updates it now. Remove only this path; an absent file is the normal case.
    match std::fs::remove_file(dir.join("agent-guide.md")) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

/// What to tell someone whose first probe of the owner failed: the fact, then the next step.
/// The page keeps retrying, so none of these stop the bridge.
fn owner_problem(data_dir: &std::path::Path, error: &shellboy::protocol::ApiError) -> String {
    use shellboy::protocol::ErrorCode;
    let dir = data_dir.display();
    let next = match error.code {
        ErrorCode::AppNotRunning => format!(
            "Core is not running for the data directory {dir}. Start Core there with `shellboy serve --data-dir {dir}` (or the Shellboy TUI), or, if Core uses another data directory, restart shellboy-studio with --data-dir pointing at it. This window keeps retrying."
        ),
        ErrorCode::ProtocolMismatch => format!(
            "Core for {dir} speaks a different Shellboy protocol than this shellboy-studio (built for protocol {}). Install the Shellboy release this Studio is paired with (see the README), restart Core, then reload the page. If the data directory is wrong instead, pass --data-dir.",
            shellboy::protocol::PROTOCOL_VERSION
        ),
        _ => format!(
            "Core for {dir} could not be used. Check that it runs under the same OS user and that --data-dir is the one it uses. This window keeps retrying."
        ),
    };
    let hint = error
        .hint
        .as_deref()
        .map(|h| format!(" Shellboy says: {h}."))
        .unwrap_or_default();
    format!("shellboy-studio: {} {next}{hint}", error.message)
}

struct EntryFailure {
    detail: String,
    code: u8,
}

impl From<String> for EntryFailure {
    fn from(detail: String) -> Self {
        Self { detail, code: 1 }
    }
}

#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
impl From<shellboy_studio::launcher::startup_report::Failure> for EntryFailure {
    fn from(failure: shellboy_studio::launcher::startup_report::Failure) -> Self {
        Self {
            detail: failure.detail,
            code: failure.cause.child_exit_code(),
        }
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    match entry().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(failure) => {
            shellboy_studio::diagnostics::line(&format!("shellboy-studio: {}", failure.detail));
            ExitCode::from(failure.code)
        }
    }
}

async fn entry() -> Result<(), EntryFailure> {
    #[cfg(target_os = "macos")]
    {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let bundled = exe
            .parent()
            .and_then(std::path::Path::parent)
            .is_some_and(|p| {
                p.ends_with("Contents")
                    && p.parent()
                        .and_then(std::path::Path::extension)
                        .is_some_and(|ext| ext == "app")
            });
        // Finder adds -psn_; only the desktop options select the launcher over the CLI.
        if bundled {
            let args = std::env::args_os()
                .skip(1)
                .filter(|a| !a.to_string_lossy().starts_with("-psn_"))
                .collect::<Vec<_>>();
            if args.first().is_some_and(|arg| arg == "bundle-server") {
                return bundle_server_entry(args.into_iter().skip(1)).await;
            }
            if shellboy_studio::launcher::desktop::PathArgs::from_args(args.iter().cloned())
                .is_err()
            {
                use clap::error::ErrorKind::{DisplayHelp, DisplayVersion};
                match Args::try_parse() {
                    Ok(cli) => return run(cli).await.map_err(Into::into),
                    Err(info) if matches!(info.kind(), DisplayHelp | DisplayVersion) => {
                        return info.print().map_err(|error| error.to_string().into());
                    }
                    Err(_) => {}
                }
            }
            return desktop_open(args).await.map_err(Into::into);
        }
    }
    #[cfg(any(windows, all(target_os = "linux", feature = "linux-desktop")))]
    if env!("CARGO_BIN_NAME") == "shellboy-studio-desktop" {
        let args = std::env::args_os().skip(1).collect::<Vec<_>>();
        if args.first().is_some_and(|arg| arg == "bundle-server") {
            return bundle_server_entry(args.into_iter().skip(1)).await;
        }
        #[cfg(all(target_os = "linux", feature = "linux-desktop"))]
        if args.len() == 1
            && args[0] == "--version"
            && let Err(info) = Args::try_parse_from([
                std::ffi::OsString::from("shellboy-studio"),
                std::ffi::OsString::from("--version"),
            ])
            && info.kind() == clap::error::ErrorKind::DisplayVersion
        {
            return info.print().map_err(|error| error.to_string().into());
        }
        return desktop_open(args).await.map_err(Into::into);
    }
    run(Args::parse()).await.map_err(Into::into)
}

#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
async fn desktop_open(args: Vec<std::ffi::OsString>) -> Result<(), String> {
    use shellboy_studio::launcher::{
        desktop::{self, PathArgs},
        startup_report::{Cause, Failure},
    };
    let dir = default_config_dir();
    let outcome = match (&dir, PathArgs::from_args(args)) {
        (Ok(dir), Ok(paths)) => desktop::open_or_start(dir, paths).await,
        (Err(error), _) => Err(Failure::new(Cause::Settings, error.clone())),
        (_, Err(error)) => Err(Failure::new(Cause::Settings, error)),
    };
    desktop::recover_startup(outcome, dir.as_deref().ok()).await
}

#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
async fn bundle_server_entry(
    args: impl IntoIterator<Item = std::ffi::OsString>,
) -> Result<(), EntryFailure> {
    use shellboy_studio::launcher::{
        desktop::PathArgs,
        startup_report::{Cause, Failure},
    };
    let paths = PathArgs::from_args(args).map_err(|e| Failure::new(Cause::Settings, e))?;
    run_bundle_server(paths).await.map_err(Into::into)
}

#[cfg(any(
    target_os = "macos",
    windows,
    all(target_os = "linux", feature = "linux-desktop")
))]
async fn run_bundle_server(
    paths: shellboy_studio::launcher::desktop::PathArgs,
) -> Result<(), shellboy_studio::launcher::startup_report::Failure> {
    use shellboy_studio::launcher::desktop::{CorePaths, Launch};
    use shellboy_studio::launcher::startup_report::{Cause, Failure};
    let config_dir = default_config_dir().map_err(|e| Failure::new(Cause::Settings, e))?;
    // Another server runs: leave its log alone.
    if !shellboy_studio::launcher::desktop::hold_running(&config_dir)
        .map_err(|e| Failure::new(Cause::Storage, e))?
    {
        return Ok(());
    }
    // From here this server's own lines and panics go to its capped studio.log.
    shellboy_studio::launcher::desktop::studio_log(&config_dir)
        .map_err(|e| Failure::new(Cause::Storage, e))?;
    let paths = CorePaths::resolved(paths).map_err(|e| Failure::new(Cause::Settings, e))?;
    let cwd = std::env::current_dir().map_err(|e| Failure::new(Cause::Settings, e.to_string()))?;
    let mut launch = Launch::prepare(&config_dir, &cwd, paths).await?;
    let exit_requested = launch.control.exit_requested.clone();
    #[cfg(unix)]
    let _retirement =
        shellboy_studio::launcher::desktop::Retirement::register_for(exit_requested.clone())
            .map_err(|error| Failure::new(Cause::Server, error))?;
    #[cfg(windows)]
    let _session =
        shellboy_studio::launcher::windows_session::SessionEnd::register(exit_requested.clone())
            .map_err(|error| Failure::new(Cause::Server, error.to_string()))?;
    let cancel = CancellationToken::new();
    // The launcher opens the token URL separately; this child's diagnostics are in studio.log.
    let listener = launch.listener.take().expect("prepared listener");
    let config = ServerConfig {
        listen: listener
            .local_addr()
            .map_err(|e| Failure::new(Cause::Port, e.to_string()))?,
        extra_hosts: Vec::new(),
        data_dir: launch.data_dir.clone(),
        config_dir,
        debug: false,
    };
    let admission = launch.startup_admission();
    let release_enabled = shellboy_studio::release_notice::enabled(&config.config_dir).ok();
    let release = release_enabled.map(|enabled| {
        tokio::sync::watch::Sender::new(shellboy_studio::release_notice::State {
            enabled,
            version: None,
        })
    });
    let mut state = bridge_state(
        config,
        launch.auth.take().expect("prepared authentication"),
        cancel.clone(),
        Some(launch.control.clone()),
    );
    Arc::get_mut(&mut state)
        .expect("new server state")
        .release_notice = release.clone();
    let setup_warning = launch.setup_warning.clone();
    let install_failures = install_guides(&state.config.data_dir);
    setup_warning.send_replace((!install_failures.is_empty()).then(|| install_failures.join("\n")));
    let ready = state.hub.desktop_ready();
    let ((), (), result, (), ()) = tokio::join!(
        async {
            let version = tokio::select! {
                biased;
                _ = cancel.cancelled() => None,
                version = shellboy_studio::release_notice::check(release_enabled == Some(true)) => version,
            };
            if let (Some(release), Some(version)) = (&release, version) {
                release.send_modify(|snapshot| snapshot.version = Some(version));
            }
        },
        admission.run(&state.hub, &cancel),
        shellboy_studio::server::serve(
            listener,
            state.clone(),
            PollConfig::default(),
            cancel.clone(),
        ),
        async {
            launch.start_initial().await;
            launch.supervise(exit_requested).await;
            cancel.cancel();
        },
        async {
            tokio::select! {
                biased;
                _ = cancel.cancelled() => {},
                Ok(()) = ready => println!("{}", startup_line(state.config.listen, false, &state.auth, false)),
            }
        },
    );
    result.map_err(|e| Failure::new(Cause::Server, e.to_string()))
}

fn bridge_state(
    config: ServerConfig,
    auth: Auth,
    cancel: CancellationToken,
    launcher: Option<shellboy_studio::launcher::Control>,
) -> shellboy_studio::server::AppState<IpcOwner> {
    let data_dir = &config.data_dir;
    let owner = Arc::new(IpcOwner::new(data_dir.clone()));
    let mut state = Shared::with_cancel(owner, Hub::new(), auth, config, cancel);
    Arc::get_mut(&mut state).expect("new server state").launcher = launcher;
    state
}

fn install_guides(data_dir: &std::path::Path) -> Vec<String> {
    let mut failures = Vec::new();
    let agent = install_pointer(data_dir);
    if let Err(error) = &agent {
        setup_error(
            &mut failures,
            format!("Cannot install the Studio agent pointer: {error}"),
        );
    }
    let user = shellboy_studio::docs_source::install(data_dir, USER_GUIDE);
    if let Err(error) = &user {
        setup_error(
            &mut failures,
            format!("Cannot install the Studio user guide: {error}"),
        );
    }
    failures
}

fn setup_error(failures: &mut Vec<String>, detail: String) {
    eprintln!("shellboy-studio: {detail}");
    failures.push(detail);
}

fn cancel_on_signal(cancel: CancellationToken) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        #[cfg(unix)]
        async fn terminate() {
            if let Ok(mut term) =
                tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            {
                term.recv().await;
            } else {
                std::future::pending::<()>().await;
            }
        }
        #[cfg(not(unix))]
        async fn terminate() {
            std::future::pending::<()>().await;
        }
        tokio::select! { _ = terminate() => {}, _ = tokio::signal::ctrl_c() => {} }
        cancel.cancel();
    })
}

async fn run(args: Args) -> Result<(), String> {
    match args.command {
        Some(CliCommand::Guide { guide }) => {
            print!(
                "{}",
                match guide {
                    GuideKind::User => USER_GUIDE,
                    GuideKind::Agent => AGENT_GUIDE,
                }
            );
            return Ok(());
        }
        None => {}
    }
    #[cfg(unix)]
    if let Some(path) = args.team_config {
        let cancel = CancellationToken::new();
        let signals = cancel_on_signal(cancel.clone());
        let result = shellboy_studio::team::serve(&path, cancel).await;
        signals.abort();
        return result;
    }
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    let data_dir =
        resolve_cli_data_dir(args.data_dir.as_deref(), &PathEnvironment::current(), &cwd)
            .map_err(|e| format!("cannot resolve the Core data directory: {e}"))?;
    // Core may select the forwarded socket when its inherited data-dir matches.
    // An explicit CLI directory must use the endpoint published in that directory.
    if args.data_dir.is_some()
        && inherited_socket_matches(
            &data_dir,
            std::env::var_os("SHELLBOY_DATA_DIR").as_deref(),
            std::env::var_os("SHELLBOY_SOCKET").as_deref(),
        )
    {
        return Err("refusing an inherited SHELLBOY_SOCKET for explicit --data-dir; unset SHELLBOY_SOCKET and SHELLBOY_INSTANCE_ID".into());
    }
    let config_dir = match args.config_dir {
        Some(dir) => dir,
        None => default_config_dir()?,
    };
    #[cfg(unix)]
    if let Some(path) = args.team_backend_socket {
        if args.allow_host.is_empty() {
            return Err("--team-backend-socket requires the team's --allow-host".into());
        }
        let cancel = CancellationToken::new();
        let config = ServerConfig {
            listen: args.listen,
            extra_hosts: args.allow_host,
            data_dir,
            config_dir,
            debug: false,
        };
        let state = bridge_state(config, Auth::disabled(), cancel.clone(), None);
        install_guides(&state.config.data_dir);
        let signals = cancel_on_signal(cancel.clone());
        let result = shellboy_studio::server::serve_team_backend(
            &path,
            state,
            PollConfig::default(),
            cancel,
        )
        .await;
        signals.abort();
        return result.map_err(|e| format!("team backend could not serve: {e}"));
    }
    let auth = if args.no_auth {
        eprintln!(
            "shellboy-studio: WARNING: authentication disabled (--no-auth). Anyone who can reach Studio, including other devices on your VPN and local processes, can read conversations and send messages, start or stop runs, or delete threads without signing in. Use only local or explicitly trusted private access; NEVER expose it to the public internet (for example via Tailscale Funnel). A VPN is not user authentication. Proxy/VPN exposure is NOT detected or guaranteed."
        );
        Auth::disabled()
    } else {
        Auth::load_or_create(&config_dir)?
    };
    if !args.listen.ip().is_loopback() {
        eprintln!(
            "shellboy-studio: warning: {} is not loopback; traffic is plain HTTP unless a TLS tunnel is in front. Host/Origin checks remain required; authentication depends on --no-auth.",
            args.listen
        );
    }
    let listener = tokio::net::TcpListener::bind(args.listen)
        .await
        .map_err(|e| format!("cannot listen on {}: {e}", args.listen))?;
    let addr = listener.local_addr().map_err(|e| e.to_string())?;
    let cancel = CancellationToken::new();
    let config = ServerConfig {
        listen: addr,
        extra_hosts: args.allow_host,
        data_dir,
        config_dir,
        debug: args.debug,
    };
    let mut state = bridge_state(config, auth, cancel.clone(), None);
    Arc::get_mut(&mut state)
        .expect("new server state")
        .configure_enrolled_read(
            args.enrolled_read_issuer,
            args.enrolled_read_upstream.as_deref(),
        )?;
    install_guides(&state.config.data_dir);
    if let Err(error) = startup_probe(state.owner.as_ref()).await {
        eprintln!("{}", owner_problem(&state.config.data_dir, &error));
    }
    let terminal = std::io::stdout().is_terminal();
    println!("{}", startup_line(addr, false, &state.auth, terminal));
    if args.debug {
        println!("{}", startup_line(addr, true, &state.auth, terminal));
    }
    let signals = cancel_on_signal(cancel.clone());
    let result = serve(listener, state, PollConfig::default(), cancel).await;
    signals.abort();
    result.map_err(|e| e.to_string())
}

fn inherited_socket_matches(
    data_dir: &std::path::Path,
    inherited_data: Option<&std::ffi::OsStr>,
    socket: Option<&std::ffi::OsStr>,
) -> bool {
    cfg!(unix)
        && inherited_data.map(std::path::Path::new) == Some(data_dir)
        && socket.is_some_and(|socket| !socket.is_empty())
}

fn startup_line(addr: SocketAddr, debug: bool, auth: &Auth, terminal: bool) -> String {
    let (label, path) = if debug {
        ("debug page:", "/debug")
    } else {
        ("open", "/")
    };
    let mut line = format!("{label} http://{addr}{path}");
    if auth.is_disabled() {
        line.push_str(" (NO AUTHENTICATION)");
    } else if terminal {
        line.push_str("#token=");
        line.push_str(auth.token());
    }
    line
}

#[cfg(test)]
mod tests {
    use super::{Auth, owner_problem, startup_line};
    use shellboy::protocol::{ApiError, ErrorCode};
    use std::path::Path;

    #[test]
    fn startup_output_omits_token_when_captured() {
        let addr = "127.0.0.1:8751".parse().unwrap();
        let auth = Auth::new("ab".repeat(32));
        for (debug, expected) in [
            (false, "open http://127.0.0.1:8751/"),
            (true, "debug page: http://127.0.0.1:8751/debug"),
        ] {
            assert_eq!(startup_line(addr, debug, &auth, false), expected);
            assert_eq!(
                startup_line(addr, debug, &auth, true),
                format!("{expected}#token={}", auth.token())
            );
            assert_eq!(
                startup_line(addr, debug, &Auth::disabled(), true),
                format!("{expected} (NO AUTHENTICATION)")
            );
        }
    }

    #[test]
    fn explicit_directory_detects_a_forwarded_socket_only_when_core_would_use_it() {
        use std::ffi::OsStr;
        let dir = Path::new("/scratch/data");
        let socket = Some(OsStr::new("/other-owner/socket"));
        for spelling in [
            "/scratch/data",
            "/scratch/data/",
            "/scratch//data",
            "/scratch/./data",
        ] {
            assert_eq!(
                super::inherited_socket_matches(dir, Some(OsStr::new(spelling)), socket),
                cfg!(unix),
                "{spelling}"
            );
        }
        assert!(!super::inherited_socket_matches(
            dir,
            Some(OsStr::new("/other/data")),
            socket
        ));
        assert!(!super::inherited_socket_matches(
            dir,
            Some(dir.as_os_str()),
            None
        ));
    }

    #[test]
    fn installed_guide_is_replaced_on_next_install() {
        let root = std::env::temp_dir().join(format!("studio-guide-{}", uuid::Uuid::new_v4()));
        super::install_pointer(&root).unwrap();
        assert!(!root.join("studio").join("agent-guide.md").exists());
        let pointer = std::fs::read(root.join("studio").join("agent-pointer.md")).unwrap();
        assert!(pointer.len() <= 8192);
        let docs = shellboy_studio::docs_source::install(&root, super::USER_GUIDE).unwrap();
        let path = docs.join("agent-guide.md");
        std::fs::write(&path, "edited").unwrap();
        shellboy_studio::docs_source::install(&root, super::USER_GUIDE).unwrap();
        assert_eq!(std::fs::read_to_string(path).unwrap(), super::AGENT_GUIDE);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(any(
        target_os = "macos",
        windows,
        all(target_os = "linux", feature = "linux-desktop")
    ))]
    #[test]
    fn pointer_names_a_docs_source_the_managed_core_is_given() {
        let root = std::env::temp_dir().join(format!("studio-guide-{}", uuid::Uuid::new_v4()));
        super::install_pointer(&root).unwrap();
        shellboy_studio::docs_source::install(&root, super::USER_GUIDE).unwrap();
        let pointer =
            std::fs::read_to_string(root.join("studio").join("agent-pointer.md")).unwrap();
        let named = pointer.split_once("--parent ").unwrap().1.trim();
        let args = shellboy_studio::docs_source::guide_args(&root, None);
        assert!(
            args.windows(2).any(|pair| pair[0] == "--docs-source"
                && pair[1].to_str().unwrap().split_once('=').unwrap().0 == named),
            "{named} is not registered by {args:?}"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn install_removes_only_the_retired_agent_guide_file() {
        let root = std::env::temp_dir().join(format!("studio-guide-{}", uuid::Uuid::new_v4()));
        let studio = root.join("studio");
        std::fs::create_dir_all(studio.join("docs")).unwrap();
        for name in [
            "agent-guide.md",
            "agent-guide.md.bak",
            "notes.md",
            "docs/agent-guide.md",
        ] {
            std::fs::write(studio.join(name), "kept unless retired").unwrap();
        }
        super::install_pointer(&root).unwrap();
        assert!(!studio.join("agent-guide.md").exists());
        for name in ["agent-guide.md.bak", "notes.md", "docs/agent-guide.md"] {
            assert!(studio.join(name).exists(), "{name} was removed");
        }
        super::install_pointer(&root).unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn guide_command_accepts_both_bundled_guides() {
        use clap::Parser;
        assert!(super::Args::try_parse_from(["studio", "guide", "user"]).is_ok());
        assert!(super::Args::try_parse_from(["studio", "guide", "agent"]).is_ok());
        assert!(super::Args::try_parse_from(["studio", "guide", "other"]).is_err());
    }

    #[test]
    fn each_owner_problem_says_what_to_do_next() {
        let dir = Path::new("/data");
        let none = owner_problem(
            dir,
            &ApiError::new(ErrorCode::AppNotRunning, "Cannot connect"),
        );
        assert!(none.contains("shellboy serve --data-dir /data") && none.contains("--data-dir"));
        let old = owner_problem(
            dir,
            &ApiError::new(ErrorCode::ProtocolMismatch, "CLI uses 2"),
        );
        assert!(old.contains("README") && old.contains("protocol"));
        let other = owner_problem(dir, &ApiError::new(ErrorCode::IoFailed, "x"));
        assert!(other.contains("same OS user"));
    }
}

#[cfg(test)]
mod no_auth_tests {
    use super::*;
    #[test]
    fn remote_help_uses_generic_hosts_and_keeps_public_exposure_prohibition() {
        use clap::CommandFactory;
        let help = Args::command().render_long_help().to_string();
        assert!(help.contains("HTTPS proxy/VPN"));
        assert!(help.contains("NEVER expose publicly"));
        assert!(!help.contains("tailnet"));
    }

    #[cfg(windows)]
    #[test]
    fn console_cli_rejects_desktop_dispatch() {
        assert!(Args::try_parse_from(["studio", "bundle-server"]).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn team_listeners_are_opt_in_and_cannot_share_personal_tcp() {
        let defaults = Args::try_parse_from(["studio"]).unwrap();
        assert!(defaults.team_config.is_none() && defaults.team_backend_socket.is_none());
        for option in ["--team-config", "--team-backend-socket"] {
            assert!(Args::try_parse_from(["studio", option, "/tmp/fixture"]).is_ok());
            assert!(Args::try_parse_from(["studio", option, "/tmp/fixture", "--no-auth"]).is_err());
            assert!(
                Args::try_parse_from([
                    "studio",
                    option,
                    "/tmp/fixture",
                    "--listen",
                    "127.0.0.1:8751"
                ])
                .is_err()
            );
        }
    }

    #[test]
    fn no_auth_is_explicit_and_composes_with_allow_host() {
        assert!(!Args::try_parse_from(["studio"]).unwrap().no_auth);
        let args = Args::try_parse_from([
            "studio",
            "--no-auth",
            "--allow-host",
            "studio.example.ts.net",
        ])
        .unwrap();
        assert!(args.no_auth);
        assert_eq!(args.allow_host, ["studio.example.ts.net"]);
    }
}
