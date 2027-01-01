//! The bridge against a real `shellboy serve` from the pinned revision, with a temporary
//! data directory and temporary HOME/XDG (so no user config or data is read). No model is
//! called outside local mock providers. Selected explicitly with `real-owner-tests`;
//! requires `SHELLBOY_BIN` pointing at the binary built from the exact pinned revision.
mod common;
use common::*;
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use shellboy::protocol::{
    Command as CoreCommand, DocsSourceEntry, DocsSourceListResult, DocsSourceRemoveResult,
    ExecutionTarget, ThreadListArgs, ThreadListOrder, ThreadListState, TurnTarget,
};
use shellboy_studio::owner::{IpcOwner, Owner};
use std::{
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Arc,
};
use tokio::io::AsyncBufReadExt;
use tokio_tungstenite::tungstenite::{Message, client::IntoClientRequest};

/// Owns the `shellboy serve` child. Dropping it (normal end, failed assertion, panic) kills and Tokio
/// reaps the process, so a failed test never leaves an owner holding resources such as the
/// build-slot lock inherited from the test runner.
struct Serve {
    child: tokio::process::Child,
    instance: String,
}

impl Serve {
    async fn wait_for_exit(&mut self) -> std::process::ExitStatus {
        self.child.wait().await.expect("wait for owner exit")
    }
}

impl Drop for Serve {
    fn drop(&mut self) {
        let _ = self.child.start_kill();
    }
}

fn isolated_command(bin: &Path, home: &Path) -> Command {
    let mut command = Command::new(bin.canonicalize().expect("explicit owner binary"));
    let path = std::iter::once(bin.parent().expect("owner executable directory").to_owned())
        .chain(std::env::split_paths(
            &std::env::var_os("PATH").unwrap_or_default(),
        ))
        .collect::<Vec<_>>();
    command
        .current_dir(home)
        .env_clear()
        .env(
            "PATH",
            std::env::join_paths(path).expect("valid owner PATH"),
        )
        .env("HOME", home)
        .env("USERPROFILE", home)
        .env("XDG_CONFIG_HOME", home.join("xdg-config"))
        .env("XDG_DATA_HOME", home.join("xdg-data"))
        .env("APPDATA", home.join("appdata"))
        .env("LOCALAPPDATA", home.join("localappdata"));
    #[cfg(windows)]
    {
        // Winsock needs SystemRoot; PowerShell needs PATHEXT to resolve `shellboy` to
        // shellboy.exe and PSModulePath to load its modules. Pass only these OS values, never
        // proxies.
        for name in [
            "SystemRoot",
            "WINDIR",
            "TEMP",
            "TMP",
            "PATHEXT",
            "PSModulePath",
        ] {
            if let Some(value) = std::env::var_os(name) {
                command.env(name, value);
            }
        }
    }
    command
}

async fn start_owner(bin: &Path, root: &Path, data: &Path) -> Serve {
    start_owner_with(bin, root, data, "http://127.0.0.1:9/v1").await
}

async fn start_owner_with(bin: &Path, root: &Path, data: &Path, base_url: &str) -> Serve {
    let home = root.join("home");
    std::fs::create_dir_all(&home).unwrap();
    // A keyless loopback connection nobody listens on: Threads can be created, and any
    // model request would fail locally. No network, no credentials.
    let config = root.join("config.toml");
    std::fs::write(
        &config,
        format!("default_connection = \"local\"\ndefault_model = \"mock\"\n[connections.local]\nbase_url = \"{base_url}\"\n"),
    )
    .unwrap();
    start_configured_owner(bin, root, data).await
}

async fn start_configured_owner(bin: &Path, root: &Path, data: &Path) -> Serve {
    let home = root.join("home");
    std::fs::create_dir_all(&home).unwrap();
    let config = root.join("config.toml");
    assert_eq!(data, root.join("data"));
    assert_eq!(data.parent(), Some(root));
    assert!(!data.is_symlink());
    assert_ne!(
        std::env::var_os("SHELLBOY_DATA_DIR").as_deref(),
        Some(data.as_os_str())
    );
    let mut command = isolated_command(bin, &home);
    command
        .args(["serve", "--config"])
        .arg(&config)
        .arg("--data-dir")
        .arg(data);
    let child = tokio::process::Command::from(command)
        .kill_on_drop(true)
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .expect("spawn shellboy serve");
    let mut serve = Serve {
        child,
        instance: String::new(),
    };
    // Guard from the moment of spawn: any panic below still kills the child.
    let mut lines = tokio::io::BufReader::new(serve.child.stdout.take().unwrap()).lines();
    // Readiness, EOF and child exit are observable; the job timeout backs up a real hang.
    let ready = loop {
        let line = tokio::select! {
            biased;
            line = lines.next_line() => line.expect("serve stdout").expect("serve stdout closed before ready"),
            exit = serve.child.wait() => panic!("serve exited before ready: {}", exit.expect("wait for owner exit")),
        };
        let value: Value = serde_json::from_str(&line).expect("serve prints JSON rows");
        if value["event"] == "ready" {
            break value;
        }
    };
    // Keep draining stdout so the owner never blocks on a full pipe.
    tokio::spawn(async move { while let Ok(Some(_)) = lines.next_line().await {} });
    assert_eq!(
        Path::new(ready["data_dir"].as_str().expect("ready data dir"))
            .canonicalize()
            .unwrap(),
        data.canonicalize().unwrap()
    );
    serve.instance = ready["instance_id"].as_str().unwrap().to_owned();
    serve
}

async fn stop_owner(bin: &Path, data: &Path, mut serve: Serve) {
    let root = data.parent().expect("scratch root");
    let mut command = isolated_command(bin, &root.join("home"));
    command
        .args(["shutdown", "--data-dir"])
        .arg(data)
        .arg("--config")
        .arg(root.join("config.toml"));
    let status = tokio::process::Command::from(command)
        .status()
        .await
        .expect("shutdown");
    assert!(status.success(), "shutdown request");
    serve.wait_for_exit().await;
}

async fn next_t(ws: &mut common_ws::Ws, t: &str) -> Value {
    loop {
        let message = crate::common::hang::guard(format!("a `{t}` frame"), ws.next())
            .await
            .expect("socket open")
            .expect("ws ok");
        if let Message::Text(text) = message {
            let frame: Value = serde_json::from_str(text.as_str()).unwrap();
            if frame["t"] == t {
                return frame;
            }
        }
    }
}

mod common_ws {
    pub type Ws = tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >;
}

async fn connected_owner_frame(ws: &mut common_ws::Ws, mut frame: Value) -> Value {
    while frame["owner"]["state"] != "connected" {
        frame = next_t(ws, "owner").await;
    }
    frame["owner"].clone()
}

/// The documented `shellboy-app:` form: an absolute folder path. A canonicalised Windows path carries the
/// `\\?\` namespace prefix, which Core refuses as not local, so the URI names the plain drive path.
fn app_uri(dir: &Path) -> String {
    let text = dir.display().to_string();
    format!(
        "shellboy-app:{}",
        text.strip_prefix(r"\\?\").unwrap_or(&text)
    )
}

#[test]
fn the_app_uri_drops_the_windows_namespace_prefix() {
    assert_eq!(
        app_uri(Path::new(r"\\?\C:\Temp\probe")),
        r"shellboy-app:C:\Temp\probe"
    );
    assert_eq!(app_uri(Path::new("/tmp/probe")), "shellboy-app:/tmp/probe");
}

fn temp_root() -> PathBuf {
    let root = std::env::temp_dir().join(format!("shellboy-studio-it-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    root.canonicalize().unwrap()
}

#[tokio::test]
async fn standalone_reply_has_no_delivery_against_the_pinned_owner() {
    use shellboy::protocol::{Command as CoreCommand, ThreadCreateArgs};
    let bin = PathBuf::from(
        std::env::var_os("SHELLBOY_BIN").expect("explicit real-owner-tests require SHELLBOY_BIN"),
    );
    let root = temp_root();
    let data = root.join("data");
    let (reply_command, scripted_reply) = tokio::sync::watch::channel(String::new());
    let url = mock_provider_scripted(vec![("studio-standalone-source", scripted_reply)]).await;
    let _serve = start_owner_with(&bin, &root, &data, &url).await;
    let owner = Arc::new(IpcOwner::new(data.clone()));
    let created = owner
        .call(
            CoreCommand::ThreadCreate(ThreadCreateArgs {
                agents: None,
                connection: None,
                cwd: Some(root.to_string_lossy().into_owned()),
                model: None,
                effort: None,
                parent_thread_id: None,
            }),
            None,
            None,
        )
        .await
        .unwrap();
    let thread = serde_json::to_value(created).unwrap()["result"]["thread_id"]
        .as_str()
        .unwrap()
        .to_owned();

    // A person's CLI Ask has no asking Thread, so the recipient model's Reply has no delivery.
    let ask = cli_json(
        &bin,
        &root,
        &[
            "message",
            "ask",
            "--thread",
            &thread,
            "--text",
            "studio-standalone-source",
        ],
    )
    .await;
    let accepted = &ask["result"];
    assert_eq!(accepted["thread_id"], thread, "CLI Ask: {ask}");
    assert_eq!(accepted["expect_reply"], true, "CLI Ask: {ask}");
    let ask_id = accepted["message_id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .expect("CLI Ask message assignment")
        .to_owned();
    let run_id = accepted["run_id"]
        .as_str()
        .expect("Ask run assignment")
        .to_owned();
    let (addr, state, cancel) = start(owner.clone(), true).await;
    let cookie = login(addr, &state).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut client = Client { ws, next: 0 };
    next_t(&mut client.ws, "hello").await;
    let target = json!({"message_id":ask_id});
    let pending = client.ok("message.get", target.clone()).await;
    assert_eq!(pending["message_id"], ask_id, "{pending}");
    assert_eq!(pending["thread_id"], thread, "{pending}");
    assert_eq!(pending["reply"]["state"], "pending", "{pending}");

    // The mock holds the recipient's first model request until this exact ID is known.
    reply_command
        .send(format!(
            "shellboy message reply --message {ask_id} --text ok"
        ))
        .unwrap();
    wait_run_ended(owner.as_ref(), &thread, &run_id).await;

    let replied = saved_shell_result(owner.as_ref(), &thread, "shellboy message reply").await;
    let reply = &replied["result"];
    assert_eq!(reply["reply_to"], ask_id.as_str(), "model Reply: {replied}");
    assert!(
        reply["message_id"]
            .as_str()
            .is_some_and(|id| !id.is_empty()),
        "model Reply: {replied}"
    );
    assert!(
        reply
            .as_object()
            .is_some_and(|reply| !reply.contains_key("delivery")),
        "a Reply to a person's Ask omits delivery: {replied}"
    );
    let window = client
        .ok(
            "history.window",
            json!({"thread_id":thread,"items":true,"before":20,"after":0,"excerpt_chars":160}),
        )
        .await;
    let request = window["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["node_id"] == ask_id)
        .expect("request in recipient History");
    let message = &request["provenance"]["message"];
    assert_eq!(message["expect_reply"], true);
    assert!(message.get("reply_state").is_none(), "{message}");
    assert!(message.get("reply_node_id").is_none(), "{message}");
    let exact = client.ok("message.get", target).await;
    assert_eq!(exact["message_id"], ask_id, "{exact}");
    assert_eq!(exact["thread_id"], thread, "{exact}");
    assert_eq!(exact["expect_reply"], true, "{exact}");
    assert_eq!(exact["reply"]["state"], "replied", "{exact}");
    assert_eq!(exact["reply"]["node_id"], reply["message_id"], "{exact}");
    drop(client);
    cancel.cancel();
}

#[tokio::test]
async fn routed_reply_delivery_is_returned_by_the_pinned_owner() {
    use shellboy::protocol::{Command as CoreCommand, MessageSendArgs, ThreadCreateArgs};
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("explicit owner binary"));
    let root = temp_root();
    let data = root.join("data");
    let (_ask_command, scripted_ask) =
        tokio::sync::watch::channel("shellboy message ask --to human --text q".to_owned());
    let url = mock_provider_scripted(vec![("studio-route-source", scripted_ask)]).await;
    let _serve = start_owner_with(&bin, &root, &data, &url).await;
    let owner = IpcOwner::new(data);
    let created = owner
        .call(
            CoreCommand::ThreadCreate(ThreadCreateArgs {
                agents: None,
                connection: None,
                cwd: Some(root.to_string_lossy().into_owned()),
                model: None,
                effort: None,
                parent_thread_id: None,
            }),
            None,
            None,
        )
        .await
        .unwrap();
    let asking = serde_json::to_value(created).unwrap()["result"]["thread_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let started = owner
        .call(
            CoreCommand::MessageSend(MessageSendArgs {
                max_model_requests: None,
                human: false,
                resume_recovery: false,
                sender_label: None,
                thread_id: Some(asking.clone()),
                text: "studio-route-source".into(),
                deliver: shellboy::protocol::Deliver::Next,
            }),
            None,
            None,
        )
        .await
        .unwrap();
    let run_id = serde_json::to_value(started).unwrap()["result"]["run_id"]
        .as_str()
        .unwrap()
        .to_owned();
    wait_run_ended(&owner, &asking, &run_id).await;

    // The asking model's saved tool result names its Ask exactly.
    let asked = saved_shell_result(&owner, &asking, "shellboy message ask").await;
    let accepted = &asked["result"];
    assert_eq!(accepted["to_human"], true, "model Ask: {asked}");
    assert_eq!(accepted["thread_id"], asking.as_str(), "model Ask: {asked}");
    let ask_id = accepted["message_id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .expect("model Ask message assignment")
        .to_owned();

    let replied = cli_json(
        &bin,
        &root,
        &["message", "reply", "--message", &ask_id, "--text", "a"],
    )
    .await;
    let reply = &replied["result"];
    assert_eq!(
        reply["reply_to"],
        ask_id.as_str(),
        "person Reply: {replied}"
    );
    let answer_id = reply["message_id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .expect("person Reply answer message");
    let delivery = reply
        .get("delivery")
        .expect("a Reply to a Thread's Ask returns delivery");
    assert_eq!(delivery["message_id"], answer_id, "person Reply: {replied}");
    assert_eq!(
        delivery["thread_id"],
        asking.as_str(),
        "person Reply: {replied}"
    );
}

/// Runs one `shellboy` CLI command as a person (no Thread environment) against the test owner
/// and returns its single JSON result line.
async fn cli_json(bin: &Path, root: &Path, args: &[&str]) -> Value {
    let mut command = isolated_command(bin, &root.join("home"));
    command
        .args(args)
        .arg("--data-dir")
        .arg(root.join("data"))
        .arg("--config")
        .arg(root.join("config.toml"));
    command_json(command).await
}

async fn assert_installed_user_guide(bin: &Path, root: &Path) {
    let expected = include_str!("../docs/guides/user-guide.md");
    let id = "studio/user-guide.md";
    let mut text = String::new();
    let mut cursor = None::<String>;
    loop {
        let mut args = vec!["docs", "get", "--id", id, "--limit-bytes", "65536"];
        if let Some(cursor) = cursor.as_deref() {
            args.extend(["--cursor", cursor]);
        }
        let response = cli_json(bin, root, &args).await;
        let page = &response["result"];
        let chunk = page["text"].as_str().expect("installed guide page text");
        assert_eq!(page["id"], id);
        assert_eq!(page["start"].as_u64(), Some(text.len() as u64));
        text.push_str(chunk);
        assert_eq!(page["end"].as_u64(), Some(text.len() as u64));
        assert!(
            text.len() <= expected.len(),
            "installed guide exceeds bundled size"
        );
        if page["next_cursor"].is_null() {
            break;
        }
        assert!(!chunk.is_empty(), "guide continuation did not advance");
        cursor = Some(
            page["next_cursor"]
                .as_str()
                .expect("guide cursor")
                .to_owned(),
        );
    }
    assert_eq!(
        text, expected,
        "installed guide should match the bundled file"
    );
}

async fn command_json(command: Command) -> Value {
    let mut command = tokio::process::Command::from(command);
    let output = command.output().await.expect("run shellboy CLI");
    assert!(
        output.status.success(),
        "shellboy CLI {:?}: {}{}",
        command.as_std().get_args(),
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).expect("CLI JSON result")
}

async fn start_studio_for_docs(root: &Path) -> (tokio::process::Child, std::net::SocketAddr) {
    start_studio_binary(root, Path::new(env!("CARGO_BIN_EXE_shellboy-studio"))).await
}

async fn start_studio_binary(
    root: &Path,
    bin: &Path,
) -> (tokio::process::Child, std::net::SocketAddr) {
    use tokio::io::AsyncBufReadExt;

    let mut command = tokio::process::Command::from(isolated_command(bin, &root.join("home")));
    let mut child = command
        .args(["--listen", "127.0.0.1:0", "--data-dir", "../data"])
        .arg("--config-dir")
        .arg(root.join("studio-config"))
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut lines = tokio::io::BufReader::new(child.stdout.take().unwrap()).lines();
    let address = crate::common::hang::guard("Studio to print its address", async {
        while let Some(line) = lines.next_line().await.unwrap() {
            if let Some(url) = line.strip_prefix("open http://") {
                return url.split('/').next().unwrap().parse().unwrap();
            }
        }
        panic!("Studio exited before startup");
    })
    .await;
    (child, address)
}

async fn studio_docs_registration(bin: &Path, root: &Path) -> Option<DocsSourceEntry> {
    let mut response = cli_json(bin, root, &["docs", "source", "list"]).await;
    let registry: DocsSourceListResult =
        serde_json::from_value(response["result"].take()).expect("owner's Docs registration list");
    registry
        .items
        .into_iter()
        .find(|entry| entry.name == "studio")
}

#[tokio::test]
async fn attached_studio_never_recreates_a_user_removed_docs_registration() {
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("explicit owner binary"));
    let root = temp_root();
    let data = root.join("data");
    let owner = start_owner(&bin, &root, &data).await;
    let (mut studio, address) = start_studio_for_docs(&root).await;
    assert!(studio_docs_registration(&bin, &root).await.is_none());
    let local_guide = std::fs::read_to_string(data.join("studio/docs/app-guide.md")).unwrap();
    let response = http_get(address, "/_shellboy/guide.md").await;
    let (headers, body) = response.split_once("\r\n\r\n").unwrap();
    assert!(headers.starts_with("HTTP/1.1 200 "), "{headers}");
    assert_eq!(body, local_guide, "HTTP guide response body");
    let docs = data.join("studio/docs");
    cli_json(
        &bin,
        &root,
        &[
            "docs",
            "source",
            "add",
            "--name",
            "studio",
            "--path",
            docs.to_str().unwrap(),
        ],
    )
    .await;
    let registered = studio_docs_registration(&bin, &root)
        .await
        .expect("person's saved Studio registration");
    assert_eq!(registered.path, docs.canonicalize().unwrap());
    assert_ne!(registered.launch_provided, Some(true));
    assert_installed_user_guide(&bin, &root).await;
    let search = cli_json(
        &bin,
        &root,
        &[
            "docs",
            "search",
            "--source",
            "studio",
            "--query",
            "shellboy.call",
        ],
    )
    .await;
    let hit = search["result"]["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == "studio/app-guide.md")
        .expect("find app guide");
    let args = hit["owner_read"]["args"]
        .as_array()
        .expect("read arguments")
        .iter()
        .map(|arg| arg.as_str().unwrap());
    let mut read = isolated_command(&bin, &root.join("home"));
    read.args(args).arg("--data-dir").arg(&data);
    let section = command_json(read).await;
    let text = section["result"]["text"].as_str().unwrap();
    assert!(text.contains("shellboy.call"), "{text}");
    let layout = cli_json(
        &bin,
        &root,
        &[
            "docs",
            "search",
            "--source",
            "studio",
            "--query",
            "leftSidebar",
        ],
    )
    .await;
    assert!(
        layout["result"]["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|item| item["id"] == "studio/agent-guide.md"),
        "{layout}"
    );
    // Only the person creates the saved row; Studio installs files, not registrations.
    let mut removed = cli_json(
        &bin,
        &root,
        &["docs", "source", "remove", "--name", "studio"],
    )
    .await;
    let removed: DocsSourceRemoveResult =
        serde_json::from_value(removed["result"].take()).expect("owner's registry removal receipt");
    assert!(removed.removed && removed.written, "{removed:?}");
    assert_eq!(removed.source.name, registered.name);
    assert_eq!(removed.source.path, registered.path);
    assert!(studio_docs_registration(&bin, &root).await.is_none());
    assert_eq!(
        std::fs::read_to_string(docs.join("app-guide.md")).unwrap(),
        local_guide
    );
    studio.kill().await.unwrap();
    let path = data.join("studio/docs/user-guide.md");
    std::fs::write(&path, "# Outdated guide fixture\n").unwrap();
    let (mut restarted, _) = start_studio_for_docs(&root).await;
    assert!(studio_docs_registration(&bin, &root).await.is_none());
    let restored = std::fs::read_to_string(&path).unwrap();
    assert_eq!(
        restored,
        include_str!("../docs/guides/user-guide.md"),
        "guide after restart at {}: {restored:?}",
        path.display()
    );
    restarted.kill().await.unwrap();
    stop_owner(&bin, &data, owner).await;
    std::fs::remove_dir_all(root).unwrap();
}

#[cfg(all(windows, feature = "windows-desktop"))]
struct WindowsMarkerWatch(usize);

#[cfg(all(windows, feature = "windows-desktop"))]
impl Drop for WindowsMarkerWatch {
    fn drop(&mut self) {
        // SAFETY: this guard owns the notification handle returned by FindFirst.
        unsafe {
            windows_sys::Win32::Storage::FileSystem::FindCloseChangeNotification(self.0 as _)
        };
    }
}

#[cfg(all(windows, feature = "windows-desktop"))]
impl WindowsMarkerWatch {
    fn handle(&self) -> windows_sys::Win32::Foundation::HANDLE {
        self.0 as _
    }

    fn new(dir: &Path) -> std::io::Result<Self> {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::{Foundation::INVALID_HANDLE_VALUE, Storage::FileSystem::*};
        let dir: Vec<u16> = dir.as_os_str().encode_wide().chain([0]).collect();
        // SAFETY: dir is a NUL-terminated UTF-16 path valid for the duration of the call.
        let handle =
            unsafe { FindFirstChangeNotificationW(dir.as_ptr(), 0, FILE_NOTIFY_CHANGE_FILE_NAME) };
        if handle == INVALID_HANDLE_VALUE {
            return Err(std::io::Error::last_os_error());
        }
        Ok(Self(handle as usize))
    }

    fn read_on_publication(
        self,
        path: PathBuf,
        desktop: &tokio::process::Child,
    ) -> std::io::Result<tokio::sync::oneshot::Receiver<std::io::Result<Vec<u8>>>> {
        use std::os::windows::io::{AsRawHandle, BorrowedHandle};
        use windows_sys::Win32::{
            Foundation::WAIT_OBJECT_0,
            Storage::FileSystem::FindNextChangeNotification,
            System::Threading::{INFINITE, WaitForMultipleObjects},
        };
        // SAFETY: the fixture owns the live handle until we duplicate it below.
        let process =
            unsafe { BorrowedHandle::borrow_raw(desktop.raw_handle().expect("desktop handle")) }
                .try_clone_to_owned()?;
        let (send, receive) = tokio::sync::oneshot::channel();
        std::thread::spawn(move || {
            let read = || loop {
                let handles = [process.as_raw_handle(), self.handle()];
                // SAFETY: both handles have live owners on this thread and the array has two entries.
                match unsafe { WaitForMultipleObjects(2, handles.as_ptr(), 0, INFINITE) } {
                    WAIT_OBJECT_0 => {
                        break Err(std::io::Error::other(
                            "desktop exited before marker publication",
                        ));
                    }
                    result if result == WAIT_OBJECT_0 + 1 => {
                        // Rearm before reading so a concurrent rename cannot be missed.
                        // SAFETY: the guard owns this directory notification handle.
                        if unsafe { FindNextChangeNotification(handles[1]) } == 0 {
                            break Err(std::io::Error::last_os_error());
                        }
                        match std::fs::read(&path) {
                            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                            result => break result,
                        }
                    }
                    _ => break Err(std::io::Error::last_os_error()),
                }
            };
            let result = read();
            // Release the directory handle before the test can begin cleanup.
            drop(self);
            let _ = send.send(result);
        });
        Ok(receive)
    }
}

#[cfg(all(windows, feature = "windows-desktop"))]
#[tokio::test]
async fn windows_desktop_starts_the_bundled_owner_with_empty_or_existing_config() {
    // If an assertion or watchdog fires, stop the owned process tree, not just Studio.
    struct Desktop(tokio::process::Child);
    impl Drop for Desktop {
        fn drop(&mut self) {
            if matches!(self.0.try_wait(), Ok(None)) {
                if let Some(system_root) = std::env::var_os("SystemRoot") {
                    let _ = Command::new(PathBuf::from(system_root).join("System32/taskkill.exe"))
                        .args(["/F", "/T", "/PID", &self.0.id().unwrap().to_string()])
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .status();
                }
                let _ = self.0.start_kill();
            }
        }
    }

    let core = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("explicit owner binary"));
    let existing = b"# Settings to keep\r\n[connections.local]\r\napi = 'responses'\r\nbase_url = 'http://127.0.0.1:9/v1'\r\n";
    for initial in [None, Some(existing.as_slice())] {
        let root = temp_root();
        let home = root.join("home");
        let config = root.join("selected/settings.toml");
        std::fs::create_dir_all(&home).unwrap();
        if let Some(bytes) = initial {
            std::fs::create_dir_all(config.parent().unwrap()).unwrap();
            std::fs::write(&config, bytes).unwrap();
        } else {
            assert!(!config.exists());
        }
        let desktop_bin = root.join("Shellboy Studio.exe");
        std::fs::copy(env!("CARGO_BIN_EXE_shellboy-studio-desktop"), &desktop_bin).unwrap();
        std::fs::copy(&core, root.join("shellboy.exe")).unwrap();
        let settings = home.join("appdata/shellboy-studio");
        shellboy_studio::release_notice::set_enabled(&settings, false).unwrap();
        let watcher = WindowsMarkerWatch::new(&settings).unwrap();
        let path = settings.join("running.json");
        let mut desktop = Desktop(
            tokio::process::Command::from(isolated_command(&desktop_bin, &home))
                .kill_on_drop(true)
                .args(["bundle-server", "--data-dir"])
                .arg(root.join("data"))
                .arg("--config")
                .arg(&config)
                .spawn()
                .unwrap(),
        );
        let publication = watcher.read_on_publication(path, &desktop.0).unwrap();
        crate::common::hang::guard("the desktop handoff run", async {
            // The GUI executable need not have a console. Use the desktop handoff's address.
            let marker: Value =
                serde_json::from_slice(&publication.await.unwrap().unwrap()).unwrap();
            let addr: std::net::SocketAddr = marker["address"].as_str().unwrap().parse().unwrap();
            assert!(addr.ip().is_loopback());
            let token = std::fs::read_to_string(settings.join("token")).unwrap();
            let cookie = login_with_token(addr, token.trim()).await;
            let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
            request
                .headers_mut()
                .insert("origin", format!("http://{addr}").parse().unwrap());
            request
                .headers_mut()
                .insert("cookie", cookie.parse().unwrap());
            let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
            let mut client = Client { ws, next: 0 };
            loop {
                let frame = next_t(&mut client.ws, "launcher_state").await;
                match frame["state"]["phase"].as_str() {
                    Some("running") => break,
                    Some("starting") => continue,
                    _ => panic!("bundled owner did not reach Ready: {frame}"),
                }
            }
            let state = client.ok("config.get", json!({})).await;
            assert_eq!(state["file"]["present"], true);
            assert_eq!(state["file"]["valid"], true);
            let reported = Path::new(state["config_path"].as_str().expect("owner config path"));
            assert_eq!(
                reported.canonicalize().unwrap(),
                config.canonicalize().unwrap()
            );
            let connections = &state["loaded"]["values"]["connections"];
            if initial.is_some() {
                assert_eq!(connections["local"]["base_url"], "http://127.0.0.1:9/v1");
            } else {
                assert!(
                    connections.is_null()
                        || connections.as_object().is_some_and(|map| map.is_empty())
                );
            }
            assert_eq!(std::fs::read(&config).unwrap(), initial.unwrap_or(b""));
            client
                .ws
                .send(Message::Text(
                    json!({"t":"call","id":90,"command":"bridge.studio_exit"})
                        .to_string()
                        .into(),
                ))
                .await
                .unwrap();
            assert!(desktop.0.wait().await.unwrap().success());
        })
        .await;
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn managed_desktop_restart_preserves_independently_added_exact_guide_rows() {
    use std::os::unix::process::CommandExt;
    use tokio::io::AsyncBufReadExt;

    // Own the process group so a panic stops both the desktop server and Core.
    struct Desktop(tokio::process::Child);
    impl Drop for Desktop {
        fn drop(&mut self) {
            if let Some(pid) = self.0.id().and_then(|pid| i32::try_from(pid).ok()) {
                // SAFETY: the fixture created this process group at spawn.
                unsafe { libc::kill(-pid, libc::SIGKILL) };
            }
        }
    }

    let core = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("explicit owner binary"));
    let root = temp_root();
    let home = root.join("home");
    std::fs::create_dir_all(&home).unwrap();
    let config = root.join("config.toml");
    let data = root.join("data");
    let pointer = root.join("manual-pointer.md");
    std::fs::write(&pointer, "# Independently managed instructions\n").unwrap();
    let docs = data.join("studio/docs");
    std::fs::create_dir_all(&docs).unwrap();
    // This pin stores an independently configured Docs source in the user's TOML.
    let config_bytes = format!(
        "default_connection = 'local'\ndefault_model = 'mock'\n[[docs.sources]]\nname = 'studio'\npath = {:?}\n[connections.local]\nbase_url = 'http://127.0.0.1:9/v1'\n",
        docs.to_str().unwrap(),
    ).into_bytes();
    std::fs::write(&config, &config_bytes).unwrap();
    let bundle = root.join("Studio.app/Contents");
    let desktop_bin = bundle.join("MacOS/shellboy-studio");
    let core_bin = bundle.join("Resources/bin/shellboy");
    std::fs::create_dir_all(desktop_bin.parent().unwrap()).unwrap();
    std::fs::create_dir_all(core_bin.parent().unwrap()).unwrap();
    std::fs::copy(env!("CARGO_BIN_EXE_shellboy-studio"), &desktop_bin).unwrap();
    std::fs::copy(&core, &core_bin).unwrap();

    let picker =
        PathBuf::from(std::env::var_os("SHELLBOY_PICKER_TEST_BIN").expect("exact Services picker"));
    std::fs::copy(picker, bundle.join("Resources/bin/shellboy-path-picker")).unwrap();

    let settings = home.join("Library/Application Support/shellboy-studio");
    shellboy_studio::release_notice::set_enabled(&settings, false).unwrap();
    let start = || async {
        let mut command = isolated_command(&desktop_bin, &home);
        command.process_group(0);
        let mut desktop = Desktop(
            tokio::process::Command::from(command)
                .args(["bundle-server", "--data-dir"])
                .arg(root.join("data"))
                .arg("--config")
                .arg(&config)
                .stdout(Stdio::piped())
                .spawn()
                .unwrap(),
        );
        let stdout = desktop.0.stdout.take().unwrap();
        let mut lines = tokio::io::BufReader::new(stdout).lines();
        let addr: std::net::SocketAddr =
            crate::common::hang::guard("the desktop to print its address", async {
                while let Some(line) = lines.next_line().await.unwrap() {
                    if let Some(url) = line.strip_prefix("open http://") {
                        return url.split('/').next().unwrap().parse().unwrap();
                    }
                }
                panic!("desktop exited before startup");
            })
            .await;
        (desktop, addr)
    };
    let stop = |mut desktop: Desktop, signal| async move {
        let pid = i32::try_from(desktop.0.id().unwrap()).unwrap();
        // SAFETY: the child PID remains owned by this unreaped process handle.
        assert_eq!(unsafe { libc::kill(pid, signal) }, 0);
        let status =
            crate::common::hang::guard("the desktop to exit on the signal", desktop.0.wait())
                .await
                .unwrap();
        assert!(status.success(), "{status}");
    };
    let (desktop, addr) = start().await;
    assert_eq!(std::fs::read(&config).unwrap(), config_bytes);
    let token = std::fs::read_to_string(settings.join("token")).unwrap();
    let cookie = login_with_token(addr, token.trim()).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut client = Client { ws, next: 0 };
    let hello = next_t(&mut client.ws, "hello").await;
    let connected = connected_owner_frame(&mut client.ws, hello).await;
    let instance = connected["info"]["instance_id"].as_str().unwrap();
    let result = client
        .ok(
            "bridge.path_browse",
            json!({"instance_id":instance, "path":pointer, "hidden":false}),
        )
        .await;
    assert_eq!(result["file"]["name"], "manual-pointer.md");
    assert_eq!(result["file"]["kind"], "file");
    drop(client);
    let cli = |args: &[&str]| {
        let mut command = isolated_command(&core, &home);
        command
            .args(args)
            .arg("--data-dir")
            .arg(&data)
            .arg("--config")
            .arg(&config);
        command
    };
    command_json(cli(&[
        "layer",
        "add",
        "--global",
        "--id",
        "manual-pointer",
        "--file",
        pointer.to_str().unwrap(),
    ]))
    .await;
    let assert_paths = || async {
        let layers = command_json(cli(&["layer", "list", "--global"])).await;
        let entry = layers["result"]["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["id"] == "manual-pointer")
            .expect("manual pointer still registered");
        assert_eq!(entry["source"]["path"], pointer.to_str().unwrap());
        let source = command_json(cli(&["docs", "source", "get", "--name", "studio"])).await;
        assert_eq!(source["result"]["source"]["path"], docs.to_str().unwrap());
    };
    assert_paths().await;
    stop(desktop, libc::SIGHUP).await;
    let startup_log = root.join("data/logs/shellboy.log");
    let quick_checks = || {
        std::fs::read_to_string(&startup_log)
            .unwrap()
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .filter(|row| row["startup_stage"]["stage"] == "database_quick_check")
            .count()
    };
    let first_checks = quick_checks();
    assert!(
        first_checks > 0,
        "fresh start must witness the recovery check"
    );
    let (restarted, _) = start().await;
    assert_paths().await;
    assert_eq!(std::fs::read(&config).unwrap(), config_bytes);
    stop(restarted, libc::SIGTERM).await;
    assert_eq!(
        quick_checks(),
        first_checks,
        "the clean restart must skip recovery checking"
    );
    std::fs::remove_dir_all(root).unwrap();
}

/// Waits for the owner's `run_ended` condition on exactly this Run in `thread_id`.
async fn wait_run_ended(owner: &IpcOwner, thread_id: &str, run_id: &str) {
    use shellboy::protocol::{Command as CoreCommand, WaitArgs, WaitCondition};
    let ended = owner
        .call(
            CoreCommand::Wait(WaitArgs {
                conditions: vec![WaitCondition::RunEnded {
                    run_id: run_id.into(),
                }],
                // Watchdog only, not a pass condition: the Run's own end is the signal. The
                // mock's shell step can take a variable time (Windows PowerShell prepares its
                // modules on first use), so this bound only stops a hung Run.
                timeout_ms: 300_000,
                settlement_cursor: None,
            }),
            None,
            None,
        )
        .await
        .unwrap();
    let ended = serde_json::to_value(ended).unwrap()["result"].clone();
    if ended["status"] != "satisfied" {
        let shells = run_shell_report(owner, thread_id, run_id).await;
        panic!("Run completion: {ended}\nshells of Run {run_id}:\n{shells}");
    }
    assert!(
        ended["matched"].as_array().is_some_and(|items| {
            items
                .iter()
                .any(|item| item["type"] == "run_ended" && item["run_id"] == run_id)
        }),
        "completion must identify this Run: {ended}"
    );
}

/// Diagnostics for a Run that did not end: each of its shells with command, state, exit code
/// and the tail of its saved stdout and stderr.
async fn run_shell_report(owner: &IpcOwner, thread_id: &str, run_id: &str) -> String {
    use shellboy::protocol::{Command as CoreCommand, ShellListArgs, ShellReadArgs};
    let tail = |text: &str| {
        let chars = text.chars().count();
        text.chars()
            .skip(chars.saturating_sub(2_000))
            .collect::<String>()
    };
    let shells = owner
        .call(
            CoreCommand::ShellList(ShellListArgs {
                thread_id: Some(thread_id.to_owned()),
                since: None,
                until: None,
                command_contains: None,
                state: None,
                exit_code: None,
                limit: 50,
                cursor: None,
                execution_ids: None,
                active_run_ids: None,
            }),
            None,
            None,
        )
        .await;
    let shells = match shells {
        Ok(shells) => serde_json::to_value(shells).unwrap(),
        Err(error) => return format!("shell list failed: {error:?}"),
    };
    let mut report = String::new();
    for shell in shells["result"]["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|shell| shell["run_id"] == run_id)
    {
        report.push_str(&format!(
            "- {} command={} state={} exit_code={}\n",
            shell["execution_id"], shell["command_excerpt"], shell["state"], shell["exit_code"]
        ));
        let read = owner
            .call(
                CoreCommand::ShellRead(ShellReadArgs {
                    expected_owner: None,
                    tail: false,
                    execution_id: shell["execution_id"].as_str().unwrap_or_default().into(),
                    segments: true,
                    cursor: None,
                    encoding: Some("UTF-8".into()),
                    limit_bytes: 65_536,
                }),
                None,
                None,
            )
            .await;
        let read = match read {
            Ok(read) => serde_json::to_value(read).unwrap()["result"].clone(),
            Err(error) => {
                report.push_str(&format!("  shell read failed: {error:?}\n"));
                continue;
            }
        };
        let text = read["text"].as_str().unwrap_or_default();
        for stream in ["stdout", "stderr"] {
            let part = read["segments"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|segment| segment["stream"] == stream)
                .filter_map(|segment| {
                    let start = segment["start_byte"].as_u64()? as usize;
                    let end = segment["end_byte"].as_u64()? as usize;
                    text.get(start..end)
                })
                .collect::<String>();
            report.push_str(&format!("  {stream} tail: {}\n", tail(&part)));
        }
    }
    if report.is_empty() {
        report.push_str(&format!("(no shells for this Run): {shells}"));
    }
    report
}

/// The root JSON result printed on stdout by the one shell in `thread_id` whose command
/// contains `command`, read from the owner's saved output segments. Stderr (for example
/// PowerShell progress records on Windows) is excluded by stream, not by text.
async fn saved_shell_result(owner: &IpcOwner, thread_id: &str, command: &str) -> Value {
    use shellboy::protocol::{Command as CoreCommand, ShellListArgs, ShellReadArgs};
    let shells = owner
        .call(
            CoreCommand::ShellList(ShellListArgs {
                thread_id: Some(thread_id.to_owned()),
                since: None,
                until: None,
                command_contains: Some(command.to_owned()),
                state: None,
                exit_code: None,
                limit: 50,
                cursor: None,
                execution_ids: None,
                active_run_ids: None,
            }),
            None,
            None,
        )
        .await
        .unwrap();
    let shells = serde_json::to_value(shells).unwrap();
    let items = shells["result"]["items"]
        .as_array()
        .expect("shell list items");
    assert_eq!(items.len(), 1, "one `{command}` shell: {shells}");
    let output = owner
        .call(
            CoreCommand::ShellRead(ShellReadArgs {
                expected_owner: None,
                tail: false,
                execution_id: items[0]["execution_id"].as_str().unwrap().into(),
                segments: true,
                cursor: None,
                encoding: Some("UTF-8".into()),
                limit_bytes: 65_536,
            }),
            None,
            None,
        )
        .await
        .unwrap();
    let output = serde_json::to_value(output).unwrap();
    let read = &output["result"];
    assert_eq!(
        read["output_complete"], true,
        "whole `{command}` output: {output}"
    );
    let text = read["text"].as_str().expect("shell output text");
    let stdout = read["segments"]
        .as_array()
        .expect("shell output segments")
        .iter()
        .filter(|segment| segment["stream"] == "stdout")
        .map(|segment| {
            let start = segment["start_byte"].as_u64().unwrap() as usize;
            let end = segment["end_byte"].as_u64().unwrap() as usize;
            &text[start..end]
        })
        .collect::<String>();
    serde_json::from_str(&stdout)
        .unwrap_or_else(|error| panic!("`{command}` stdout JSON ({error}): {output}"))
}

#[tokio::test]
async fn sidebar_filter_pages_from_the_pinned_owner() {
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("SHELLBOY_BIN required"));
    let root = temp_root();
    let data = root.join("data");
    let cwd = root.to_string_lossy().into_owned();
    let (_script, ask) =
        tokio::sync::watch::channel("shellboy message ask --to human --text q".to_owned());
    let url = mock_provider_scripted(vec![
        ("ask-pinned", ask.clone()),
        ("ask-archived", ask.clone()),
        ("ask-other", ask.clone()),
        ("ask-ordinary", ask),
    ])
    .await;
    let _serve = start_owner_with(&bin, &root, &data, &url).await;
    let owner = IpcOwner::new(data);
    let mut ids = serde_json::Map::new();
    for (key, title, pin, archive, marker) in [
        ("pinned", "needle pinned", true, false, Some("ask-pinned")),
        (
            "archived",
            "needle archived",
            true,
            true,
            Some("ask-archived"),
        ),
        ("other", "different pinned", true, false, Some("ask-other")),
        ("quiet", "needle quiet", true, true, None),
        (
            "ordinary",
            "needle ordinary",
            false,
            false,
            Some("ask-ordinary"),
        ),
    ] {
        let created = owner
            .call(
                CoreCommand::ThreadCreate(serde_json::from_value(json!({"cwd": cwd})).unwrap()),
                None,
                None,
            )
            .await
            .unwrap();
        let created = serde_json::to_value(created).unwrap();
        let id = created["result"]["thread_id"].as_str().unwrap();
        owner
            .call(
                CoreCommand::ThreadSet(Box::new(
                    serde_json::from_value(json!({"thread_id": id,"title": title})).unwrap(),
                )),
                None,
                None,
            )
            .await
            .unwrap();
        let mut tags = vec!["project"];
        if pin {
            tags.push("pin");
        }
        owner
            .call(
                CoreCommand::ThreadTag(
                    serde_json::from_value(json!({"thread_ids":[id],"add":tags})).unwrap(),
                ),
                None,
                None,
            )
            .await
            .unwrap();
        if let Some(marker) = marker {
            let sent = owner
                .call(
                    CoreCommand::MessageSend(
                        serde_json::from_value(json!({"thread_id":id,"text":marker})).unwrap(),
                    ),
                    None,
                    None,
                )
                .await
                .unwrap();
            let sent = serde_json::to_value(sent).unwrap();
            wait_run_ended(&owner, id, sent["result"]["run_id"].as_str().unwrap()).await;
            assert_eq!(
                saved_shell_result(&owner, id, "shellboy message ask").await["result"]["to_human"],
                true
            );
        }
        if archive {
            owner
                .call(
                    CoreCommand::ThreadArchive(
                        serde_json::from_value(json!({"thread_ids":[id],"descendants":false}))
                            .unwrap(),
                    ),
                    None,
                    None,
                )
                .await
                .unwrap();
        }
        ids.insert(key.into(), json!(id));
    }
    for awaiting in [false, true] {
        for band in ["all", "pins", "archive"] {
            let mut args =
                json!({"query":"needle","cwd":cwd,"tags":["project"],"order":"created","limit":50});
            if awaiting {
                args["awaiting"] = json!("human");
            }
            if band == "pins" {
                args["tags"] = json!(["project", "pin"]);
                args["archived"] = json!("include");
            }
            if band == "archive" {
                args["archived"] = json!("only");
            }
            let reply = owner
                .call(
                    CoreCommand::ThreadList(serde_json::from_value(args).unwrap()),
                    None,
                    None,
                )
                .await
                .unwrap();
            let reply = serde_json::to_value(reply).unwrap();
            let rows = reply["result"]["items"].as_array().unwrap();
            let expected = if band == "all" {
                vec![&ids["pinned"], &ids["ordinary"]]
            } else if band == "archive" && !awaiting {
                vec![&ids["archived"], &ids["quiet"]]
            } else if band == "archive" {
                vec![&ids["archived"]]
            } else if awaiting {
                vec![&ids["pinned"], &ids["archived"]]
            } else {
                vec![&ids["pinned"], &ids["archived"], &ids["quiet"]]
            };
            let actual = rows
                .iter()
                .map(|row| row["thread_id"].as_str().unwrap())
                .collect::<std::collections::BTreeSet<_>>();
            assert_eq!(
                actual,
                expected
                    .into_iter()
                    .map(|id| id.as_str().unwrap())
                    .collect()
            );
        }
    }
}

#[tokio::test]
async fn constrained_thread_lists_are_accepted_by_the_pinned_owner() {
    let bin = PathBuf::from(
        std::env::var_os("SHELLBOY_BIN").expect("explicit real-owner-tests require SHELLBOY_BIN"),
    );
    let root = temp_root();
    let data = root.join("data");
    let _serve = start_owner(&bin, &root, &data).await;
    let owner = IpcOwner::new(data);
    let created = owner
        .call(
            shellboy::protocol::Command::ThreadCreate(
                serde_json::from_value(json!({"cwd": root.to_string_lossy()})).unwrap(),
            ),
            None,
            None,
        )
        .await
        .unwrap();
    let created_id = serde_json::to_value(created).unwrap()["result"]["thread_id"]
        .as_str()
        .unwrap()
        .to_owned();

    let cases = [
        // The pinned band applies the selected query and adds its pin tag.
        ThreadListArgs {
            query: Some("never-match".into()),
            tags: vec!["pin".into()],
            limit: Some(50),
            ..Default::default()
        },
        ThreadListArgs {
            query: Some("never-match".into()),
            limit: Some(50),
            ..Default::default()
        },
        ThreadListArgs {
            tags: vec!["pin".into()],
            limit: Some(50),
            ..Default::default()
        },
        ThreadListArgs {
            cwd: Some(root.to_string_lossy().into_owned()),
            tags: vec!["pin".into()],
            limit: Some(50),
            ..Default::default()
        },
        ThreadListArgs {
            tags: vec!["pin".into()],
            archived: shellboy::protocol::ArchivedFilter::Include,
            limit: Some(50),
            ..Default::default()
        },
        // The pinned read keeps archived pins (#126), with the selected query or directory.
        ThreadListArgs {
            query: Some("never-match".into()),
            tags: vec!["pin".into()],
            archived: shellboy::protocol::ArchivedFilter::Include,
            limit: Some(50),
            ..Default::default()
        },
        ThreadListArgs {
            cwd: Some(root.to_string_lossy().into_owned()),
            tags: vec!["pin".into()],
            archived: shellboy::protocol::ArchivedFilter::Include,
            limit: Some(50),
            ..Default::default()
        },
        // The Archive band applies the list's filter to archived-only (#126).
        ThreadListArgs {
            query: Some("never-match".into()),
            archived: shellboy::protocol::ArchivedFilter::Only,
            limit: Some(50),
            ..Default::default()
        },
        ThreadListArgs {
            cwd: Some(root.to_string_lossy().into_owned()),
            archived: shellboy::protocol::ArchivedFilter::Only,
            limit: Some(50),
            ..Default::default()
        },
        ThreadListArgs {
            tags: vec!["project".into()],
            archived: shellboy::protocol::ArchivedFilter::Only,
            limit: Some(50),
            ..Default::default()
        },
        ThreadListArgs {
            cwd: Some(root.to_string_lossy().into_owned()),
            limit: Some(50),
            ..Default::default()
        },
        ThreadListArgs {
            awaiting: Some("human".into()),
            limit: Some(50),
            ..Default::default()
        },
        ThreadListArgs {
            state: Some(ThreadListState::Failed),
            archived: shellboy::protocol::ArchivedFilter::Include,
            limit: Some(50),
            ..Default::default()
        },
        ThreadListArgs {
            state: Some(ThreadListState::RecoveryWait),
            archived: shellboy::protocol::ArchivedFilter::Include,
            limit: Some(50),
            ..Default::default()
        },
    ];
    for args in cases {
        let response = owner
            .call(shellboy::protocol::Command::ThreadList(args), None, None)
            .await
            .expect("the exact pinned Core accepts a constrained membership read");
        let value = serde_json::to_value(response).unwrap();
        assert_eq!(value["ok"], true, "{value}");
        if let Some(row) = value["result"]["items"]
            .as_array()
            .and_then(|rows| rows.first())
        {
            assert_eq!(row["awaiting_replies_count_exact"], true, "{row}");
            assert_eq!(row["awaiting_thread_count_exact"], true, "{row}");
            assert_ne!(
                row["excerpt_complete"], false,
                "fresh empty Thread has a complete excerpt scan: {row}"
            );
        }
    }

    let exactness = owner
        .call(
            shellboy::protocol::Command::ThreadList(ThreadListArgs {
                archived: shellboy::protocol::ArchivedFilter::Include,
                limit: Some(50),
                ..Default::default()
            }),
            None,
            None,
        )
        .await
        .unwrap();
    let exactness = serde_json::to_value(exactness).unwrap();
    let row = exactness["result"]["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["thread_id"] == created_id)
        .expect("created thread summary");
    assert_eq!(row["awaiting_replies_count_exact"], true, "{row}");
    assert_eq!(row["awaiting_thread_count_exact"], true, "{row}");
    assert_ne!(
        row["excerpt_complete"], false,
        "fresh empty Thread excerpt is complete: {row}"
    );

    owner
        .call(
            shellboy::protocol::Command::ThreadList(ThreadListArgs {
                order: Some(ThreadListOrder::Created),
                archived: shellboy::protocol::ArchivedFilter::Include,
                limit: Some(50),
                ..Default::default()
            }),
            None,
            None,
        )
        .await
        .expect("the exact pinned Core accepts created order with archived-only");

    // The unfiltered Archive band read (#126).
    owner
        .call(
            shellboy::protocol::Command::ThreadList(ThreadListArgs {
                order: Some(ThreadListOrder::Created),
                archived: shellboy::protocol::ArchivedFilter::Only,
                limit: Some(50),
                ..Default::default()
            }),
            None,
            None,
        )
        .await
        .expect("the exact pinned Core accepts created order with archived only");

    for awaiting in [None, Some("human".into())] {
        let response = owner
            .call(
                CoreCommand::ThreadList(ThreadListArgs {
                    query: Some("never-match".into()),
                    tags: vec!["project".into()],
                    cwd: Some(root.to_string_lossy().into_owned()),
                    awaiting,
                    order: Some(ThreadListOrder::Created),
                    limit: Some(50),
                    ..Default::default()
                }),
                None,
                None,
            )
            .await
            .unwrap();
        let response = serde_json::to_value(response).unwrap();
        assert_eq!(response["result"]["filters"]["order"], "created");
        assert_eq!(response["result"]["items"], json!([]));
    }
}

#[tokio::test]
async fn hints_and_restart_against_a_real_owner() {
    let bin = PathBuf::from(
        std::env::var_os("SHELLBOY_BIN").expect("explicit real-owner-tests require SHELLBOY_BIN"),
    );
    let root = temp_root();
    let data = root.join("data");
    let first = start_owner(&bin, &root, &data).await;
    let first_instance = first.instance.clone();

    let owner = Arc::new(IpcOwner::new(data.clone()));
    let (addr, state, cancel) = start(owner.clone(), true).await;
    let cookie = login(addr, &state).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (mut ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    next_t(&mut ws, "hello").await;
    ws.send(Message::Text(
        json!({"t":"watch","thread_ids":[],"list":true})
            .to_string()
            .into(),
    ))
    .await
    .unwrap();
    // The first owner frame says connected, with the instance and no capabilities (protocol 2).
    let connected = if matches!(
        state.hub.owner_state(),
        shellboy_studio::envelope::OwnerState::Connected { .. }
    ) {
        None
    } else {
        Some(next_t(&mut ws, "owner").await)
    };
    if let Some(frame) = connected {
        assert_eq!(
            frame["owner"]["info"]["instance_id"],
            first_instance.as_str()
        );
    }

    // List interest receives keyed changes even for Threads not yet in the tab's watch set.
    ws.send(Message::Text(
        json!({"t":"call","id":1,"command":"thread.create","args":{"cwd": root.to_str().unwrap()}})
            .to_string()
            .into(),
    ))
    .await
    .unwrap();
    // The keyed publication can overtake the call reply. Join them by the created Thread ID.
    let (mut thread_id, mut first_id) = (None::<String>, None);
    let mut changed_ids = std::collections::BTreeSet::new();
    while first_id.is_none()
        || !thread_id
            .as_ref()
            .is_some_and(|id| changed_ids.contains(id))
    {
        let message = crate::common::hang::guard(
            "the create result, operation ID and keyed publication",
            ws.next(),
        )
        .await
        .expect("socket open")
        .expect("ws ok");
        let Message::Text(text) = message else {
            continue;
        };
        let frame: Value = serde_json::from_str(text.as_str()).unwrap();
        match frame["t"].as_str() {
            Some("result") if frame["id"] == 1 => {
                assert_eq!(frame["response"]["ok"], true, "{frame}");
                thread_id = Some(
                    frame["response"]["result"]["thread_id"]
                        .as_str()
                        .unwrap()
                        .to_owned(),
                );
            }
            Some("operation_id") if frame["id"] == 1 => {
                first_id = Some(frame["operation_id"].as_str().unwrap().to_owned());
            }
            Some("changed") => {
                changed_ids.extend(
                    frame["thread_ids"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .map(|id| id.as_str().unwrap().to_owned()),
                );
            }
            _ => {}
        }
    }
    let (thread_id, first_id) = (thread_id.unwrap(), first_id.unwrap());

    // The list reader reconciles membership and finds the newly created Thread.
    ws.send(Message::Text(
        json!({"t":"call","id":2,"command":"thread.list","args":{}})
            .to_string()
            .into(),
    ))
    .await
    .unwrap();
    let listed = next_t(&mut ws, "result").await;
    assert!(
        listed["response"]["result"]["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["thread_id"] == thread_id),
        "{listed}"
    );

    // A Core-side artifact change wakes the global catalogue via its Thread key,
    // independently of Studio writes.
    let app_dir = root.join("catalogue-app");
    std::fs::create_dir_all(&app_dir).unwrap();
    std::fs::write(
        app_dir.join("index.html"),
        "<!doctype html><title>Catalogue app</title>",
    )
    .unwrap();
    let added = owner
        .call(
            shellboy::protocol::Command::ArtifactAdd(shellboy::protocol::ArtifactAddArgs {
                thread_id: thread_id.clone(),
                uri: app_uri(&app_dir),
                title: "Catalogue app".into(),
                mime: None,
            }),
            None,
            None,
        )
        .await
        .unwrap();
    assert!(added.ok, "{added:?}");
    crate::common::hang::guard("the keyed change for the Thread", async {
        loop {
            let hint = next_t(&mut ws, "changed").await;
            if hint["thread_ids"]
                .as_array()
                .unwrap()
                .iter()
                .any(|id| id == &thread_id)
            {
                break;
            }
        }
    })
    .await;
    ws.send(Message::Text(
        json!({"t":"call","id":29,"command":"apps.list","args":{}})
            .to_string()
            .into(),
    ))
    .await
    .unwrap();
    let catalogue = next_t(&mut ws, "result").await;
    assert_eq!(
        catalogue["response"]["result"]["apps"][0]["title"], "Catalogue app",
        "{catalogue}"
    );

    // The same pinned owner must return a page, even for a Thread with no attachments.
    ws.send(Message::Text(
        json!({"t":"call","id":30,"command":"attachment.list","args":{"thread_id":thread_id,"limit":1}})
            .to_string().into(),
    ))
    .await
    .unwrap();
    let attachments = next_t(&mut ws, "result").await;
    assert_eq!(attachments["response"]["ok"], true, "{attachments}");
    assert_eq!(attachments["response"]["result"]["items"], json!([]));
    assert!(attachments["response"]["result"]["next_cursor"].is_null());
    // At this pin the public Core attachment inspection path still returns the bare page.

    // The Analytics and Settings reads pass the allowlist and the owner decodes them: strict
    // decoding on both sides, so a wrong argument name here would fail.
    let reads = [
        (
            "usage.get",
            json!({"group_by":"day","timezone":"+09:00","since":"2026-11-01T00:00:00.000Z","until":"2026-11-08T00:00:00.000Z","limit":168}),
        ),
        (
            "usage.get",
            json!({"group_by":"thread","timezone":"+09:00","since":"2026-11-01T00:00:00.000Z","until":"2026-11-08T00:00:00.000Z","limit":168}),
        ),
        ("compact.list", json!({"thread_id":thread_id,"limit":50})),
        ("storage.status", json!({})),
        ("index.status", json!({})),
        ("status", json!({"memory":true})),
        ("status", json!({"limit":1})),
    ];
    let mut replies = Vec::new();
    for (n, (command, args)) in reads.iter().enumerate() {
        ws.send(Message::Text(
            json!({"t":"call","id":100 + n,"command":command,"args":args})
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
        let reply = next_t(&mut ws, "result").await;
        assert_eq!(reply["id"], 100 + n, "{reply}");
        assert_eq!(reply["response"]["ok"], true, "{command}: {reply}");
        replies.push(reply["response"]["result"].clone());
    }
    assert_eq!(replies[0]["group_by"], "day");
    assert_eq!(replies[0]["more"], false);
    // The ranking sends one unscoped, bounded Thread grouping for the selected period.
    let ranking = &replies[1];
    assert_eq!(ranking["group_by"], "thread");
    assert_eq!(ranking["timezone"], "+09:00");
    assert_eq!(ranking["group_limit"], 168);
    assert_eq!(ranking["scope_complete"], true);
    assert_eq!(ranking["coverage"]["summary"], "recorded_first_request_at");
    assert_eq!(ranking["items"], json!([]));
    assert_eq!(ranking["more"], false);
    assert!(ranking["next_cursor"].is_null());
    assert!(replies[2]["items"].is_array());
    assert_eq!(replies[2]["limit"], 50);
    assert_eq!(replies[2]["filters"]["thread_id"], thread_id);
    assert!(replies[2].get("next_cursor").is_none());
    assert!(replies[3]["logical_live_bytes"].is_u64());
    assert!(replies[3]["warning"].is_boolean());
    assert!(replies[4]["spaces"].is_array());
    assert!(replies[5]["caches"]["replay"]["limit_bytes"].is_u64());
    assert!(replies[6]["receipt_budget"]["limit_bytes"].is_u64());
    // Nothing the owner returned here names a credential.
    for reply in &replies {
        let text = reply.to_string().to_lowercase();
        assert!(!text.contains("api_key"), "{text}");
    }
    // Collection has no preview at this version, so the bridge refuses it.
    ws.send(Message::Text(
        json!({"t":"call","id":200,"command":"storage.collect","args":{"category":"raw"}})
            .to_string()
            .into(),
    ))
    .await
    .unwrap();
    let refused = next_t(&mut ws, "result").await;
    assert_eq!(refused["error"]["code"], "not_allowed", "{refused}");

    // Owner restart on the same data directory: restarted + resync, new instance.
    stop_owner(&bin, &data, first).await;
    let unreachable = next_t(&mut ws, "owner").await;
    assert_eq!(unreachable["event"], "unreachable");
    let second = start_owner(&bin, &root, &data).await;
    assert_ne!(second.instance, first_instance);
    let back = next_t(&mut ws, "owner").await;
    assert_eq!(back["event"], "restarted", "{back}");
    assert_eq!(
        back["owner"]["info"]["instance_id"],
        second.instance.as_str()
    );
    next_t(&mut ws, "resync").await;

    // The browser keeps its socket; only the independent owner changes.
    ws.send(Message::Text(
        json!({"t":"call","id":201,"command":"thread.create","args":{"cwd": root.to_str().unwrap()}})
            .to_string().into(),
    ))
    .await
    .unwrap();
    let fresh = next_t(&mut ws, "operation_id").await;
    assert_eq!(fresh["id"], 201);
    let fresh_id = fresh["operation_id"].as_str().unwrap();
    assert_ne!(
        fresh_id.split_once(':').unwrap().0,
        first_id.split_once(':').unwrap().0
    );
    let created = next_t(&mut ws, "result").await;
    assert_eq!(created["id"], 201);
    assert_eq!(created["response"]["ok"], true, "{created}");

    cancel.cancel();
    stop_owner(&bin, &data, second).await;
    let _ = std::fs::remove_dir_all(&root);
}

// Use Core's disposable pressure fixture, but cross the real IPC and browser socket boundaries.
#[tokio::test]
async fn fresh_websocket_write_uses_the_new_epoch_on_the_same_running_owner() {
    use shellboy::{
        app::DataOwner,
        control::{Control, EpochPressureFixture},
        ipc::{self, LocalServer},
        protocol::StatusArgs,
    };
    let root = temp_root();
    let data = root.join("data");
    let config = root.join("config.toml");
    std::fs::write(&config, "default_connection='fixture'\ndefault_model='fixture'\n[connections.fixture]\nbase_url='http://127.0.0.1:1/v1'\n").unwrap();
    let core = DataOwner::start(Some(config), Some(data.clone()), root.clone())
        .await
        .unwrap();
    let control = Control::new(&core, root.clone());
    control.start().await.unwrap();
    let (send, receive) = tokio::sync::mpsc::channel(8);
    let server = LocalServer::bind(&core, send).await.unwrap();
    let serving = tokio::spawn(control.serve(receive));
    let (addr, studio, cancel) = common::start(Arc::new(IpcOwner::new(data.clone())), true).await;
    let cookie = login(addr, &studio).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (mut ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    next_t(&mut ws, "hello").await;

    let status = || async {
        ipc::call(
            &data,
            CoreCommand::Status(StatusArgs::default()),
            None,
            None,
        )
        .await
        .unwrap()
        .result
        .unwrap()
    };
    let before = status().await;
    let epoch = before["operation_epoch"].as_str().unwrap().to_owned();
    let instance = before["instance_id"].as_str().unwrap().to_owned();
    let pressure = core
        .db
        .call(move |db| Ok(EpochPressureFixture::seed(db, &epoch, &instance)?))
        .await
        .unwrap();
    let rolled = ipc::call(
        &data,
        serde_json::from_value(json!({"command":"thread.create","args":{}})).unwrap(),
        None,
        None,
    )
    .await
    .unwrap();
    assert_eq!(
        rolled
            .error
            .as_ref()
            .and_then(|error| error.details.as_ref())
            .and_then(|details| details.get("reason")),
        Some(&json!("operation_epoch_rolled")),
        "unexpected epoch-pressure response: {rolled:#?}"
    );
    core.db
        .call(move |db| Ok(pressure.clear(db)?))
        .await
        .unwrap();
    let after = status().await;
    assert_eq!(after["instance_id"], before["instance_id"]);
    assert_ne!(after["operation_epoch"], before["operation_epoch"]);

    ws.send(Message::Text(
        json!({"t":"call","id":1,"command":"thread.create","args":{"cwd":root.to_str().unwrap()}})
            .to_string()
            .into(),
    ))
    .await
    .unwrap();
    let minted = next_t(&mut ws, "operation_id").await;
    assert_eq!(minted["id"], 1);
    assert_eq!(
        minted["operation_id"]
            .as_str()
            .unwrap()
            .split_once(':')
            .unwrap()
            .0,
        after["operation_epoch"].as_str().unwrap()
    );
    let result = next_t(&mut ws, "result").await;
    assert_eq!(result["id"], 1);
    assert_eq!(result["response"]["ok"], true, "{result}");
    assert_eq!(result["response"]["operation_id"], minted["operation_id"]);
    ws.close(None).await.unwrap();
    server.shutdown().await.unwrap();
    serving.abort();
    let _ = serving.await;
    core.shutdown().await.unwrap();
    cancel.cancel();
}

/// A loopback stand-in for a Responses endpoint: every request gets one finished reply. No network
/// beyond loopback and no credentials. Ends when the test's runtime does.
async fn mock_provider() -> String {
    mock_provider_scripted(Vec::new()).await
}

/// Like `mock_provider`, plus one scripted `shell` call per `(marker, command)`: the first request
/// whose body contains `marker` waits until `command` is nonempty, then receives a call running it.
async fn mock_provider_scripted(
    calls: Vec<(&'static str, tokio::sync::watch::Receiver<String>)>,
) -> String {
    use std::sync::atomic::{AtomicBool, Ordering};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let calls: Arc<[_]> = calls
        .into_iter()
        .map(|(marker, command)| (marker, command, AtomicBool::new(false)))
        .collect();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let calls = calls.clone();
            tokio::spawn(async move {
                let mut seen = Vec::new();
                let mut chunk = [0u8; 8192];
                loop {
                    let Ok(n) = socket.read(&mut chunk).await else {
                        return;
                    };
                    if n == 0 {
                        return;
                    }
                    seen.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&seen);
                    if let Some(end) = text.find("\r\n\r\n") {
                        let length = text[..end]
                            .lines()
                            .find_map(|l| {
                                let l = l.to_ascii_lowercase();
                                l.strip_prefix("content-length:")?
                                    .trim()
                                    .parse::<usize>()
                                    .ok()
                            })
                            .unwrap_or(0);
                        if seen.len() >= end + 4 + length {
                            break;
                        }
                    }
                }
                if seen.starts_with(b"GET ") {
                    let body = r#"{"object":"list","data":[{"id":"mock-model","object":"model"}]}"#;
                    let head = format!(
                        "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = socket.write_all(head.as_bytes()).await;
                    let _ = socket.write_all(body.as_bytes()).await;
                    return;
                }
                let request = String::from_utf8_lossy(&seen);
                let scripted = calls.iter().find(|(marker, _, used)| {
                    request.contains(marker) && !used.swap(true, Ordering::Relaxed)
                });
                let output = if let Some((_, command, _)) = scripted {
                    let mut command = command.clone();
                    let command = command
                        .wait_for(|command| !command.is_empty())
                        .await
                        .expect("scripted command")
                        .clone();
                    json!([{"type":"function_call","status":"completed","call_id":"studio-scripted-call","name":"shell","arguments":json!({"command":command}).to_string()}])
                } else {
                    json!([{"id":"m","type":"message","role":"assistant","status":"completed","content":[{"type":"output_text","text":"done"}]}])
                };
                let reply = json!({"type":"response.completed","response":{"id":"r","status":"completed","output":output,"usage":{"input_tokens":10,"input_tokens_details":{"cached_tokens":0},"output_tokens":1,"output_tokens_details":{"reasoning_tokens":0},"total_tokens":11}}});
                let body = format!("data: {reply}\n\n");
                let head = format!(
                    "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                let _ = socket.write_all(head.as_bytes()).await;
                let _ = socket.write_all(body.as_bytes()).await;
            });
        }
    });
    format!("http://{addr}/v1")
}

struct Client {
    ws: common_ws::Ws,
    next: u64,
}

impl Client {
    async fn call_with_announcement(
        &mut self,
        command: &str,
        args: Value,
    ) -> (Value, Option<String>) {
        self.call_for_owner(command, args, None, None).await
    }

    async fn call_for_owner(
        &mut self,
        command: &str,
        args: Value,
        instance: Option<&str>,
        operation: Option<&str>,
    ) -> (Value, Option<String>) {
        self.next += 1;
        let id = self.next;
        let mut frame = json!({"t":"call","id":id,"command":command,"args":args});
        if let Some(instance) = instance {
            frame["selected_instance"] = json!(instance);
        }
        if let Some(operation) = operation {
            frame["operation_id"] = json!(operation);
        }
        self.ws
            .send(Message::Text(frame.to_string().into()))
            .await
            .unwrap();
        let mut announced = None;
        loop {
            let message = crate::common::hang::guard("the gateway reply", self.ws.next())
                .await
                .expect("socket open")
                .expect("ws ok");
            let Message::Text(text) = message else {
                continue;
            };
            let frame: Value = serde_json::from_str(text.as_str()).unwrap();
            if frame["id"] != id {
                continue;
            }
            match frame["t"].as_str() {
                Some("operation_id") => {
                    assert!(announced.is_none(), "duplicate announcement: {frame}");
                    announced = Some(
                        frame["operation_id"]
                            .as_str()
                            .expect("announced ID")
                            .to_owned(),
                    );
                }
                Some("result") => {
                    if let Some(operation_id) = &announced
                        && frame["response"]["ok"] == true
                    {
                        assert_eq!(frame["response"]["operation_id"], *operation_id);
                    }
                    return (frame, announced);
                }
                _ => {}
            }
        }
    }

    async fn call(&mut self, command: &str, args: Value) -> Value {
        self.call_with_announcement(command, args).await.0
    }

    async fn ok(&mut self, command: &str, args: Value) -> Value {
        let reply = self.call(command, args).await;
        assert_eq!(reply["response"]["ok"], true, "{command}: {reply}");
        reply["response"]["result"].clone()
    }

    async fn event_cursor(owner: &IpcOwner) -> String {
        let response = owner
            .call(
                shellboy::protocol::Command::EventsWait(shellboy::protocol::EventsWaitArgs {
                    include_output: false,
                    change_cursor: None,
                    thread_ids: vec![],
                    timeout_ms: 0,
                    include_text: false,
                    include_calls: false,
                    include_reasoning_activity: false,
                    history_display: false,
                    history_thread_ids: Vec::new(),
                    outputs_thread_ids: Vec::new(),
                    execution_thread_id: None,
                    named_request_recipient: None,
                    named_request_fence: None,
                }),
                None,
                None,
            )
            .await
            .unwrap();
        serde_json::to_value(response).unwrap()["result"]["change_cursor"]
            .as_str()
            .expect("owner event cursor")
            .to_owned()
    }

    async fn wait_owner_change(owner: &IpcOwner, thread: &str, cursor: &mut String) {
        // IPC wait pages can expire without a change. Renew the subscription, not the read.
        loop {
            let response = owner
                .call(
                    shellboy::protocol::Command::EventsWait(shellboy::protocol::EventsWaitArgs {
                        include_output: false,
                        change_cursor: Some(cursor.clone()),
                        thread_ids: vec![thread.to_owned()],
                        timeout_ms: 10_000,
                        include_text: false,
                        include_calls: false,
                        include_reasoning_activity: false,
                        history_display: false,
                        history_thread_ids: Vec::new(),
                        outputs_thread_ids: Vec::new(),
                        execution_thread_id: None,
                        named_request_recipient: None,
                        named_request_fence: None,
                    }),
                    None,
                    None,
                )
                .await
                .unwrap();
            let value = serde_json::to_value(response).unwrap();
            assert_eq!(value["ok"], true, "{value}");
            let result: shellboy_protocol::event_reply::EventsWaitResult =
                serde_json::from_value(value["result"].clone()).unwrap();
            *cursor = result.change_cursor;
            match result.status {
                shellboy_protocol::event_reply::EventsWaitStatus::Timeout => continue,
                shellboy_protocol::event_reply::EventsWaitStatus::Changed
                | shellboy_protocol::event_reply::EventsWaitStatus::ResyncRequired => return,
                status => panic!("unexpected owner event status: {status:?}"),
            }
        }
    }

    async fn shell_failure_details(owner: &IpcOwner, execution: &str) -> String {
        match owner
            .call(
                CoreCommand::ShellGet(ExecutionTarget {
                    execution_id: execution.into(),
                }),
                None,
                None,
            )
            .await
        {
            Ok(reply) => serde_json::to_value(reply).unwrap().to_string(),
            Err(error) => format!("shell.get unavailable: {error:?}"),
        }
    }

    fn terminal_shell(item: &Value) -> bool {
        matches!(
            item["state"].as_str(),
            Some("exited" | "failed" | "stopped")
        )
    }

    async fn wait_shell_fact<F>(
        &mut self,
        owner: &IpcOwner,
        thread: &str,
        execution: &str,
        phase: &str,
        mut ready: F,
    ) -> Value
    where
        F: FnMut(&Value) -> bool,
    {
        let mut cursor = Self::event_cursor(owner).await;
        loop {
            let listed = self
                .ok("shell.list", json!({"thread_id":thread,"limit":20}))
                .await;
            if let Some(item) = listed["items"]
                .as_array()
                .unwrap()
                .iter()
                .find(|item| item["execution_id"] == execution)
            {
                if ready(item) {
                    return item.clone();
                }
                if Self::terminal_shell(item) {
                    let details = Self::shell_failure_details(owner, execution).await;
                    panic!(
                        "{phase}: shell {execution} reached a terminal state without the expected fact: {item}; shell.get: {details}"
                    );
                }
            }
            Self::wait_owner_change(owner, thread, &mut cursor).await;
        }
    }

    async fn wait_running_shell(&mut self, owner: &IpcOwner, thread: &str, message: &str) -> Value {
        let mut cursor = Self::event_cursor(owner).await;
        loop {
            let delivery = Self::owner_message(owner, message).await;
            assert_ne!(delivery["delivery_status"], "cancelled", "{delivery}");
            if let Some(turn) = delivery["turn_id"].as_str() {
                let got = self.ok("turn.get", json!({"turn_id":turn})).await;
                assert!(
                    !Self::terminal_turn(&got),
                    "Turn ended before publishing its interactive shell: {got}"
                );
                let listed = self
                    .ok("shell.list", json!({"thread_id":thread,"limit":20}))
                    .await;
                if let Some(item) = listed["items"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .find(|item| item["turn_id"] == turn)
                {
                    if item["state"] == "running" && item["foreground"] == true {
                        return item.clone();
                    }
                    assert!(
                        !matches!(
                            item["state"].as_str(),
                            Some("exited" | "failed" | "stopped")
                        ),
                        "interactive fixture shell already ended: {item}"
                    );
                }
            }
            Self::wait_owner_change(owner, thread, &mut cursor).await;
        }
    }

    async fn owner_message(owner: &IpcOwner, message: &str) -> Value {
        let response = owner
            .call(
                CoreCommand::MessageGet(shellboy::protocol::MessageTarget {
                    source_thread_id: None,
                    message_id: message.to_owned(),
                }),
                None,
                None,
            )
            .await
            .unwrap();
        assert!(response.ok, "{response:?}");
        response.result.unwrap()
    }

    fn terminal_turn(turn: &Value) -> bool {
        matches!(
            turn["state"].as_str(),
            Some("completed" | "stopped" | "failed")
        )
    }

    async fn wait_turn_state<F>(
        &mut self,
        owner: &IpcOwner,
        thread: &str,
        turn: &str,
        mut ready: F,
    ) -> Value
    where
        F: FnMut(&Value) -> bool,
    {
        let mut cursor = Self::event_cursor(owner).await;
        loop {
            let got = self.ok("turn.get", json!({"turn_id":turn})).await;
            if ready(&got) {
                return got;
            }
            assert!(
                !Self::terminal_turn(&got),
                "Turn {turn} reached a terminal state without the expected fact: {got}"
            );
            Self::wait_owner_change(owner, thread, &mut cursor).await;
        }
    }

    async fn settled(&mut self, owner: &IpcOwner, thread: &str) {
        let mut cursor = Self::event_cursor(owner).await;
        crate::common::hang::guard("the Thread to settle", async {
            loop {
                let got = self.ok("thread.get", json!({"thread_id":thread})).await;
                assert!(
                    got.get("recovery_reason").is_none_or(Value::is_null),
                    "synthetic request entered recovery: {}",
                    got["recovery_reason"]
                );
                if got.get("run_id").is_none_or(Value::is_null) {
                    return;
                }
                Self::wait_owner_change(owner, thread, &mut cursor).await;
            }
        })
        .await;
    }
}

#[tokio::test]
async fn schedule_and_service_activity_against_the_pinned_owner() {
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("SHELLBOY_BIN required"));
    let root = temp_root();
    let data = root.join("data");
    let serve = start_owner(&bin, &root, &data).await;
    let owner = Arc::new(IpcOwner::new(data.clone()));
    let (addr, state, cancel) = start(owner.clone(), true).await;
    let cookie = login(addr, &state).await;
    let request = || {
        let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
        request
            .headers_mut()
            .insert("origin", format!("http://{addr}").parse().unwrap());
        request
            .headers_mut()
            .insert("cookie", cookie.parse().unwrap());
        request
    };
    let (ws, _) = tokio_tungstenite::connect_async(request()).await.unwrap();
    let mut c = Client { ws, next: 0 };
    next_t(&mut c.ws, "hello").await;
    let thread = c
        .ok("thread.create", json!({"cwd":root.to_string_lossy()}))
        .await;
    let tid = &thread["thread_id"];
    let schedule = owner
        .call(
            shellboy::protocol::Command::ScheduleAdd(
                serde_json::from_value(
                    json!({"thread_id":tid,"in_seconds":3600,"command":"echo studio-test"}),
                )
                .unwrap(),
            ),
            None,
            None,
        )
        .await
        .unwrap();
    let ready = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = ready.local_addr().unwrap().port();
    // Signal each start, then block until Core stops the service process.
    std::fs::write(
        root.join("activity_service.py"),
        format!("import socket, threading\nwith socket.create_connection(('127.0.0.1', {port})):\n    pass\nthreading.Event().wait()\n"),
    )
    .unwrap();
    let wait_ready = || async {
        crate::common::hang::guard("the activity service readiness connection", ready.accept())
            .await
            .expect("activity service readiness connection");
    };
    let python = if cfg!(windows) { "python" } else { "python3" };
    let service = owner
        .call(
            shellboy::protocol::Command::ServiceAdd(
                serde_json::from_value(json!({"thread_id":tid,"cwd":root.to_string_lossy(),"command":format!("{python} activity_service.py")})).unwrap(),
            ),
            None,
            None,
        )
        .await
        .unwrap();
    let schedule = serde_json::to_value(schedule).unwrap();
    let service = serde_json::to_value(service).unwrap();
    let sid = schedule["result"]["schedule_id"].as_str().unwrap();
    let vid = service["result"]["service_id"].as_str().unwrap();
    wait_ready().await;
    for (command, key, id) in [
        ("schedule.list", "schedule_id", sid),
        ("service.list", "service_id", vid),
    ] {
        let result = c.ok(command, json!({"thread_id":tid})).await;
        assert_eq!(result["thread_id"], *tid);
        assert_eq!(result["items"][0][key], id);
        assert!(result.get("next_cursor").is_none());
    }
    for (command, enabled) in [("schedule.disable", false), ("schedule.enable", true)] {
        c.ok(command, json!({"schedule_id":sid})).await;
        assert_eq!(
            c.ok("schedule.list", json!({"thread_id":tid})).await["items"][0]["enabled"],
            enabled
        );
    }
    for (command, enabled) in [
        ("service.stop", false),
        ("service.start", true),
        ("service.stop", false),
    ] {
        c.ok(command, json!({"service_id":vid})).await;
        if enabled {
            wait_ready().await;
        }
        assert_eq!(
            c.ok("service.list", json!({"thread_id":tid})).await["items"][0]["enabled"],
            enabled
        );
    }
    c.ok("schedule.remove", json!({"schedule_id":sid})).await;
    assert_eq!(
        c.ok("schedule.list", json!({"thread_id":tid})).await["items"],
        json!([])
    );
    // Use a separate Thread and a one-shot fixture so no service output can be mistaken for this read.
    let output_thread = c
        .ok("thread.create", json!({"cwd":root.to_string_lossy()}))
        .await;
    let output_tid = &output_thread["thread_id"];
    let (ws, _) = tokio_tungstenite::connect_async(request()).await.unwrap();
    let mut observer = Client { ws, next: 0 };
    next_t(&mut observer.ws, "hello").await;
    observer
        .ws
        .send(Message::Text(
            json!({"t":"watch","thread_ids":[output_tid],"list":false})
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    observer
        .ok("thread.get", json!({"thread_id":output_tid}))
        .await;
    let command = if cfg!(windows) {
        "[Console]::Out.Write('OOOO'); [Console]::Error.Write('EEEE')"
    } else {
        "printf OOOO; printf EEEE >&2"
    };
    let scheduled = owner
        .call(
            shellboy::protocol::Command::ScheduleAdd(
                serde_json::from_value(json!({
                    "thread_id":output_tid,"in_seconds":1,"command":command
                }))
                .unwrap(),
            ),
            None,
            None,
        )
        .await
        .unwrap();
    assert_eq!(serde_json::to_value(scheduled).unwrap()["ok"], true);
    let execution = crate::common::hang::guard("the fixture shell to exit", async {
        loop {
            let hint = next_t(&mut observer.ws, "changed").await;
            if !hint["thread_ids"]
                .as_array()
                .is_some_and(|ids| ids.contains(output_tid))
            {
                continue;
            }
            let list = c.ok("shell.list", json!({"thread_id":output_tid})).await;
            let item = &list["items"][0];
            if item["state"] == "exited" {
                assert_eq!(item["exit_code"], 0);
                let id = item["execution_id"].as_str().unwrap();
                let details = c.ok("shell.get", json!({"execution_id":id})).await;
                if details["output_complete"] == true {
                    break id.to_owned();
                }
            }
        }
    })
    .await;
    drop(observer);
    let plain = c.ok("shell.read", json!({"execution_id":execution})).await;
    assert!(plain.get("segments").is_none());
    let first = c
        .ok(
            "shell.read",
            json!({"execution_id":execution,"segments":true,"limit_bytes":4}),
        )
        .await;
    let second = c
        .ok(
            "shell.read",
            json!({"execution_id":execution,"segments":true,"limit_bytes":4,"cursor":first["cursor"]}),
        )
        .await;
    // The pipe readers can save either stream first; each short page is its own coordinate space.
    let mut joined = String::new();
    let mut streams = Vec::new();
    for page in [first, second] {
        assert_eq!(page["execution_id"], execution);
        let text = page["text"].as_str().unwrap();
        let stream = match text {
            "OOOO" => "stdout",
            "EEEE" => "stderr",
            other => panic!("unexpected fixture page: {other:?}"),
        };
        assert_eq!(
            page["segments"],
            json!([{ "stream":stream, "start_byte":0, "end_byte":4 }])
        );
        joined.push_str(text);
        streams.push(stream);
    }
    assert_ne!(streams[0], streams[1]);
    assert_eq!(plain["text"], joined);
    drop(c);
    cancel.cancel();
    stop_owner(&bin, &data, serve).await;
}

#[tokio::test]
async fn branches_fork_rewind_and_unarchive_against_a_real_owner() {
    let bin = PathBuf::from(
        std::env::var_os("SHELLBOY_BIN").expect("explicit real-owner-tests require SHELLBOY_BIN"),
    );
    let root = temp_root();
    let data = root.join("data");
    let url = mock_provider().await;
    let serve = start_owner_with(&bin, &root, &data, &url).await;

    let owner = Arc::new(IpcOwner::new(data.clone()));
    let (addr, state, cancel) = start(owner.clone(), true).await;
    let cookie = login(addr, &state).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut c = Client { ws, next: 0 };
    next_t(&mut c.ws, "hello").await;

    let thread = c
        .ok("thread.create", json!({"cwd": root.to_str().unwrap()}))
        .await;
    let thread = thread["thread_id"].as_str().unwrap().to_owned();
    for text in ["first", "second", "third"] {
        c.ok("message.send", json!({"thread_id":thread,"text":text}))
            .await;
        c.settled(&owner, &thread).await;
    }
    let history = c
        .ok("history.list", json!({"thread_id":thread,"limit":200}))
        .await;
    let nodes: Vec<&Value> = history["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|i| i["kind"] == "assistant_response")
        .collect();
    assert!(nodes.len() >= 2, "{history}");
    let point = nodes[0]["node_id"].as_str().unwrap().to_owned();
    assert!(history["limit"].is_u64(), "{history}");
    assert_eq!(history["filters"]["thread_id"], thread);
    assert_eq!(nodes[0]["execution_count_exact"], true);
    let first = c
        .ok("history.read", json!({"node_id":point,"limit_bytes":2}))
        .await;
    let cursor = first["next_cursor"].as_str().expect("body continuation");
    let next = c
        .ok(
            "history.read",
            json!({"node_id":point,"limit_bytes":2,"cursor":cursor}),
        )
        .await;
    assert!(!next["text"].as_str().unwrap().is_empty(), "{next}");
    let end = c
        .ok(
            "history.read",
            json!({"node_id":point,"end_message_only":true}),
        )
        .await;
    assert!(!end["text"].as_str().unwrap().is_empty(), "{end}");
    let retired = c.call("history.get", json!({"node_id":point})).await;
    assert_eq!(retired["error"]["code"], "invalid_call", "{retired}");

    // A Thread alone: the root, no divergence, sized by the owner.
    let alone = c
        .ok("thread.branches", json!({"thread_id":thread,"limit":200}))
        .await;
    assert_eq!(alone["items"].as_array().unwrap().len(), 1, "{alone}");
    assert!(alone["items"][0]["divergence"].is_null());
    assert!(alone["items"][0]["size"]["path_nodes"].is_u64());

    // A dry run changes nothing and names what would leave.
    let preview = c
        .ok(
            "thread.rewind",
            json!({"thread_id":thread,"node_id":point,"dry_run":true}),
        )
        .await;
    assert_eq!(preview["dry_run"], true);
    assert!(
        preview.get("branch_thread_id").is_none_or(Value::is_null),
        "{preview}"
    );
    assert!(preview["removed"]["nodes"].as_u64().unwrap() > 0);
    assert_eq!(
        c.ok("thread.branches", json!({"thread_id":thread})).await["items"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    // Fork: a child with a real divergence, parent unchanged.
    let fork = c
        .ok("thread.fork", json!({"thread_id":thread,"node_id":point}))
        .await;
    let fork = fork["thread_id"].as_str().unwrap().to_owned();
    let family = c
        .ok("thread.branches", json!({"thread_id":thread,"limit":200}))
        .await;
    let child = family["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["thread_id"] == fork.as_str())
        .unwrap();
    assert_eq!(child["divergence"]["node_id"], point.as_str(), "{family}");
    assert_eq!(child["divergence"]["parent_continues"], true);
    assert_eq!(child["parent_thread_id"], thread.as_str());
    let parent = family["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["thread_id"] == thread)
        .unwrap();
    assert!(child["selection_revision"].is_u64(), "{child}");
    assert_eq!(
        child["divergence"]["parent_selection_revision"],
        parent["selection_revision"]
    );
    assert!(child["divergence"]["ordinal"].is_u64());
    assert!(child["size"]["nodes_after_divergence"].is_u64());

    // Branches lane reads (#138): each JSON shape Studio sends decodes to exactly this typed Core command,
    // and the real owner answers it. Head of a branch (split node and the one after), head of a root
    // (position 0), one node (a split or tip), and "Show more" guarded by the node before the run.
    let window = |wire: Value, typed: shellboy::protocol::HistoryWindowArgs| {
        let decoded: shellboy::protocol::HistoryWindowArgs =
            serde_json::from_value(wire.clone()).expect("Studio's lane read decodes");
        assert_eq!(decoded, typed, "{wire}");
        assert_eq!(
            shellboy_studio::allowlist::access(&shellboy::protocol::Command::HistoryWindow(
                decoded
            )),
            shellboy_studio::allowlist::Access::Read
        );
        wire
    };
    let head = window(
        json!({"thread_id":fork,"node_id":point,"before":0,"after":1,"excerpt_chars":160}),
        shellboy::protocol::HistoryWindowArgs {
            include_placement: false,
            outstanding_operation_ids: vec![],
            terminal_reply_id: None,
            include_observation: false,
            observe_node_ids: Vec::new(),
            thread_id: fork.clone(),
            items: false,
            ordinal: None,
            node_id: Some(point.clone()),
            expect_node_id: None,
            before: 0,
            after: 1,
            excerpt_chars: 160,
        },
    );
    let head = c.ok("history.window", head).await;
    assert_eq!(head["thread_id"], fork.as_str(), "{head}");
    assert_eq!(head["revision"], child["selection_revision"], "{head}");
    assert_eq!(head["items"][0]["node_id"], point.as_str(), "{head}");
    let ordinal = head["items"][0]["selection"]["ordinal"].as_u64().unwrap();
    let revision = head["revision"].as_u64().unwrap();
    let range = json!({"first_ordinal":ordinal,"last_ordinal":ordinal});
    let marked = c
        .ok(
            "thread.branches",
            json!({"thread_id":fork,"revision":revision,"range":range}),
        )
        .await;
    assert_eq!(
        marked,
        json!({"thread_id":fork,"revision":revision,"status":"current",
            "marks":[{"ordinal":ordinal,"node_id":point,"role":"fork","alternatives_count":1}]})
    );
    let stale = c
        .ok(
            "thread.branches",
            json!({"thread_id":fork,"revision":revision+1,"range":range}),
        )
        .await;
    assert_eq!(
        stale,
        json!({"thread_id":fork,"revision":revision,"status":"stale"})
    );

    let origin = window(
        json!({"thread_id":thread,"ordinal":0,"before":0,"after":0,"excerpt_chars":160}),
        shellboy::protocol::HistoryWindowArgs {
            include_placement: false,
            outstanding_operation_ids: vec![],
            terminal_reply_id: None,
            include_observation: false,
            observe_node_ids: Vec::new(),
            thread_id: thread.clone(),
            items: false,
            ordinal: Some(0),
            node_id: None,
            expect_node_id: None,
            before: 0,
            after: 0,
            excerpt_chars: 160,
        },
    );
    let origin = c.ok("history.window", origin).await;
    assert_eq!(origin["items"].as_array().unwrap().len(), 1, "{origin}");
    assert_eq!(origin["items"][0]["selection"]["ordinal"], 0, "{origin}");
    let first = origin["items"][0]["node_id"].as_str().unwrap().to_owned();
    let node = window(
        json!({"thread_id":thread,"node_id":point,"before":0,"after":0,"excerpt_chars":160}),
        shellboy::protocol::HistoryWindowArgs {
            include_placement: false,
            outstanding_operation_ids: vec![],
            terminal_reply_id: None,
            include_observation: false,
            observe_node_ids: Vec::new(),
            thread_id: thread.clone(),
            items: false,
            ordinal: None,
            node_id: Some(point.clone()),
            expect_node_id: None,
            before: 0,
            after: 0,
            excerpt_chars: 160,
        },
    );
    let node = c.ok("history.window", node).await;
    assert_eq!(node["items"][0]["node_id"], point.as_str(), "{node}");
    let more = window(
        json!({"thread_id":thread,"ordinal":0,"expect_node_id":first,"before":0,"after":2,"excerpt_chars":160}),
        shellboy::protocol::HistoryWindowArgs {
            include_placement: false,
            outstanding_operation_ids: vec![],
            terminal_reply_id: None,
            include_observation: false,
            observe_node_ids: Vec::new(),
            thread_id: thread.clone(),
            items: false,
            ordinal: Some(0),
            node_id: None,
            expect_node_id: Some(first.clone()),
            before: 0,
            after: 2,
            excerpt_chars: 160,
        },
    );
    let more = c.ok("history.window", more).await;
    assert_eq!(more["items"][0]["node_id"], first.as_str(), "{more}");
    assert_eq!(more["items"].as_array().unwrap().len(), 3, "{more}");

    // Rewind: the removed part stays as a child, which is the undo path.
    let done = c
        .ok("thread.rewind", json!({"thread_id":thread,"node_id":point}))
        .await;
    let kept = done["branch_thread_id"]
        .as_str()
        .expect("branch_thread_id")
        .to_owned();
    let family = c
        .ok("thread.branches", json!({"thread_id":thread,"limit":200}))
        .await;
    let child = family["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["thread_id"] == kept.as_str())
        .unwrap();
    assert_eq!(child["divergence"]["parent_continues"], false, "{family}");

    // A stale cursor would need a family change; a bad one is refused as cursor_expired or invalid.
    let stale = c
        .call(
            "thread.branches",
            json!({"thread_id":thread,"limit":1,"cursor":"nope"}),
        )
        .await;
    assert_eq!(stale["response"]["ok"], false, "{stale}");

    // Archive and unarchive with descendants, then a list in each mode.
    let archived = c
        .ok(
            "thread.archive",
            json!({"thread_ids":[thread],"descendants":true}),
        )
        .await;
    assert!(
        archived["archived"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t == kept.as_str()),
        "{archived}"
    );
    let only = c
        .ok("thread.list", json!({"archived":"only","limit":200}))
        .await;
    assert_eq!(only["items"].as_array().unwrap().len(), 3, "{only}");
    let back = c
        .ok(
            "thread.unarchive",
            json!({"thread_ids":[thread],"descendants":true}),
        )
        .await;
    assert!(
        back["unarchived"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t == fork.as_str()),
        "{back}"
    );

    let ask = isolated_command(&bin, &root.join("home"))
        .args([
            "message",
            "ask",
            "--thread",
            &thread,
            "--sender-label",
            "Studio probe",
            "--text",
            "Synthetic question",
        ])
        .arg("--data-dir")
        .arg(&data)
        .output()
        .unwrap();
    assert!(
        ask.status.success(),
        "{}",
        String::from_utf8_lossy(&ask.stderr)
    );
    let owed = c
        .ok(
            "message.list",
            json!({"owed_by_thread_id":thread,"limit":16}),
        )
        .await;
    assert_eq!(owed["filters"]["owed_by_thread_id"], thread);
    assert!(
        owed["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["sender"]["kind"] == "external_cli"
                && row["sender"]["label"] == "Studio probe"),
        "{owed}"
    );
    c.settled(&owner, &thread).await;

    // Create a real Summary through the owner, rather than writing fixtures into its DB.
    let sources = c
        .ok("history.list", json!({"thread_id":thread,"limit":200}))
        .await;
    let first_user = sources["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["kind"] == "user")
        .unwrap()["node_id"]
        .as_str()
        .unwrap();
    let mut cursor = Client::event_cursor(&owner).await;
    let compact = isolated_command(&bin, &root.join("home"))
        .args([
            "compact",
            "--summary",
            "--thread",
            &thread,
            "--from",
            first_user,
            "--to",
            &point,
        ])
        .arg("--data-dir")
        .arg(&data)
        .output()
        .unwrap();
    assert!(
        compact.status.success(),
        "{} {}",
        String::from_utf8_lossy(&compact.stdout),
        String::from_utf8_lossy(&compact.stderr)
    );
    let compact: Value = serde_json::from_slice(&compact.stdout).unwrap();
    assert_eq!(compact["result"]["status"], "queued", "{compact}");
    let operation = compact["operation_id"].as_str().unwrap();
    let summary_id =
        loop {
            let receipt = owner
                .call(
                    CoreCommand::OperationGet(shellboy::protocol::OperationTarget {
                        operation_id: operation.to_owned(),
                    }),
                    None,
                    None,
                )
                .await
                .unwrap();
            assert!(receipt.ok, "{receipt:?}");
            let receipt = receipt.result.unwrap();
            let downstream = &receipt["downstream"];
            match downstream["state"].as_str() {
                Some("queued" | "running") => {
                    Client::wait_owner_change(&owner, &thread, &mut cursor).await;
                }
                Some("completed") => {
                    let selected = c
                        .ok("history.list", json!({"thread_id":thread,"limit":200}))
                        .await;
                    let summary_id = downstream["outcome"]["result"]["compact"]["summary_node_id"]
                        .as_str()
                        .expect("completed compaction must identify its Summary");
                    assert!(
                        selected["items"].as_array().unwrap().iter().any(|row| {
                            row["kind"] == "summary" && row["node_id"] == summary_id
                        }),
                        "completed compaction did not adopt its Summary: {selected}"
                    );
                    break summary_id.to_owned();
                }
                _ => panic!("compaction did not adopt a Summary: {receipt}"),
            }
        };
    let parts = c
        .ok("history.read", json!({"node_id":summary_id,"parts":true}))
        .await;
    assert_eq!(parts["node_id"], summary_id);
    assert_eq!(parts["kind"], "summary");
    // The small manual Summary has no retained map/reduce parts.
    assert_eq!(
        parts["parts"],
        json!({"items":[],"reduce_keys_recorded":false}),
        "{parts}"
    );
    assert_eq!(parts["text"], "", "{parts}");
    let ordinary = c.ok("history.read", json!({"node_id":summary_id})).await;
    assert!(ordinary.get("parts").is_none(), "{ordinary}");
    assert!(!ordinary["text"].as_str().unwrap().is_empty(), "{ordinary}");

    drop(c);
    cancel.cancel();
    drop(serve);
    let _ = std::fs::remove_dir_all(&root);
}

/// A throwaway app in a temp folder, against a real owner: what a page sends is recorded as from the app.
#[tokio::test]
async fn an_app_message_is_recorded_as_from_the_app() {
    let bin = PathBuf::from(
        std::env::var_os("SHELLBOY_BIN").expect("explicit real-owner-tests require SHELLBOY_BIN"),
    );
    let root = temp_root();
    let data = root.join("data");
    let url = mock_provider().await;
    let serve_owner = start_owner_with(&bin, &root, &data, &url).await;
    let owner = Arc::new(IpcOwner::new(data.clone()));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let cancel = tokio_util::sync::CancellationToken::new();
    let state = shellboy_studio::server::Shared::with_cancel(
        owner.clone(),
        shellboy_studio::hub::Hub::new(),
        shellboy_studio::auth::Auth::new("ab".repeat(32)),
        shellboy_studio::server::ServerConfig {
            listen: addr,
            extra_hosts: vec![],
            data_dir: "/temp/data".into(),
            config_dir: "/temp/config".into(),
            debug: false,
        },
        cancel.clone(),
    );
    let connected = state.hub.desktop_ready();
    tokio::spawn(shellboy_studio::server::serve(
        listener,
        state.clone(),
        fast_poll(),
        cancel.clone(),
    ));
    connected.await.unwrap();
    let created = shellboy_studio::owner::Owner::call(
        &*owner,
        shellboy::protocol::Command::ThreadCreate(
            serde_json::from_value(json!({"cwd": root.to_str().unwrap()})).unwrap(),
        ),
        None,
        None,
    )
    .await
    .unwrap();
    let thread = serde_json::to_value(&created).unwrap()["result"]["thread_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let dir = root.join("probe");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("index.html"), "<!doctype html><title>x</title>").unwrap();
    // The app is an artifact of the Thread: Core's own registry, not a folder Studio scans.
    let added = shellboy_studio::owner::Owner::call(
        &*owner,
        shellboy::protocol::Command::ArtifactAdd(
            serde_json::from_value(
                json!({"thread_id": thread, "uri": app_uri(&dir), "title": "Probe"}),
            )
            .unwrap(),
        ),
        None,
        None,
    )
    .await
    .unwrap();
    let artifact = serde_json::to_value(&added).unwrap()["result"]["artifact_id"]
        .as_str()
        .unwrap()
        .to_owned();

    let apps = state.apps.clone();
    let listed = apps.list(Some(&thread), None).await.unwrap();
    assert_eq!(listed["apps"][0]["name"], artifact.as_str(), "{listed}");
    let opened = apps.open(&artifact).await.unwrap();
    let page = opened["url"].as_str().unwrap().to_owned();
    let served = http_get(addr, &page).await;
    assert!(
        served.contains("<title>x</title>"),
        "the owner served the entry: {served}"
    );
    let call = |op: &'static str, args: Value| {
        let apps = apps.clone();
        let artifact = artifact.clone();
        async move { apps.call(&artifact, op, args).await }
    };

    // Exercise the actual Apps API against the pinned owner, not a hand-built DTO.
    let detail = call("thread.get", json!({})).await;
    assert_eq!(detail["ok"], true, "{detail}");
    assert_eq!(detail["result"]["thread_id"], thread);
    assert!(detail["result"]["title"].is_string(), "{detail}");
    assert_eq!(detail["result"]["cwd"], root.to_str().unwrap());
    let list = call("threads.list", json!({"limit": 50})).await;
    assert_eq!(list["ok"], true, "{list}");
    let row = list["result"]["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["thread_id"] == thread)
        .expect("created Thread in list");
    assert!(row["title"].is_string(), "{row}");
    assert_eq!(row["cwd"], root.to_str().unwrap());

    let mut cursor = Client::event_cursor(&owner).await;
    let sent = call("thread.send", json!({"text": "from the page"})).await;
    assert_eq!(sent["ok"], true, "{sent}");
    let id = sent["result"]["message_id"].as_str().expect("sent node");
    let sender = crate::common::hang::guard("the app message in History", async {
        loop {
            let read = call("thread.messages", json!({"limit": 50})).await;
            assert_eq!(read["ok"], true, "{read}");
            if let Some(item) = read["result"]["items"]
                .as_array()
                .unwrap()
                .iter()
                .find(|i| i["kind"] == "user" && i["node_id"] == id)
            {
                return item["provenance"]["sender"].clone();
            }
            Client::wait_owner_change(&owner, &thread, &mut cursor).await;
        }
    })
    .await;
    assert_eq!(sender["label"], "app:Probe", "{sender}");
    assert_ne!(sender["kind"], "human", "{sender}");

    // The bound Thread goes: the owner's error reaches the page, and its own data still works.
    let gone = call(
        "thread.send",
        json!({"text": "x", "thread": "no-such-thread"}),
    )
    .await;
    assert_eq!(gone["ok"], false, "{gone}");
    assert_eq!(gone["error"]["code"], "thread_not_found", "{gone}");
    // Core owns the delivery rule: its typed refusal of `now` reaches the page as is.
    let now = call("thread.send", json!({"text": "x", "deliver": "now"})).await;
    assert_eq!(now["ok"], false, "{now}");
    assert_eq!(now["error"]["code"], "invalid_argument", "{now}");
    assert_eq!(
        call("data.write", json!({"path": "k.txt", "text": "ok"})).await["ok"],
        true
    );

    cancel.cancel();
    drop(serve_owner);
    let _ = std::fs::remove_dir_all(&root);
}

/// `config.get` and `config.set` through the bridge, on a temp config with a synthetic value.
#[cfg(feature = "next-shellboy")]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn settings_read_and_write_the_file_and_values_stay_hidden() {
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("SHELLBOY_BIN"));
    let root = temp_root();
    let data = root.join("data");
    let url = mock_provider().await;
    let serve = start_owner_with(&bin, &root, &data, &url).await;
    let path = root.join("config.toml");
    let hidden = "synthetic-value-not-a-credential";
    let mut text = std::fs::read_to_string(&path).unwrap();
    text.push_str(&format!("\n[shell.env]\nMY_VAR = \"{hidden}\"\n"));
    std::fs::write(&path, &text).unwrap();
    let owner = Arc::new(IpcOwner::new(data.clone()));
    let (addr, state, cancel) = start(owner.clone(), true).await;
    let cookie = login(addr, &state).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut c = Client { ws, next: 0 };
    let hello = next_t(&mut c.ws, "hello").await;
    assert!(
        hello.to_string().contains("config.edit") || !hello["owner"]["info"].is_object(),
        "{hello}"
    );

    let saved = c
        .ok(
            "credentials.set",
            json!({"connection":"local", "value":"synthetic-test-key"}),
        )
        .await;
    assert_eq!(saved["stored"], true, "{saved}");
    assert!(saved["credentials_path"].is_string(), "{saved}");
    let checked = c.ok("connection.test", json!({"connection":"local"})).await;
    assert_eq!(checked["sent"], true, "{checked}");
    assert_eq!(checked["ok"], true, "{checked}");
    assert!(
        checked["models"].to_string().contains("mock-model"),
        "{checked}"
    );
    assert!(checked["credential"].is_object(), "{checked}");
    let cleared = c
        .ok("credentials.clear", json!({"connection":"local"}))
        .await;
    assert_eq!(cleared["cleared"], true, "{cleared}");
    let thread = c
        .ok("thread.create", json!({"cwd":root.to_str().unwrap()}))
        .await;
    let id = thread["thread_id"].as_str().unwrap();
    let tags = c
        .ok("thread.tag", json!({"thread_ids":[id],"add":["wire-test"]}))
        .await;
    assert!(tags["changed"].to_string().contains(id));
    let listed = c.ok("thread.tags", json!({"limit":20})).await;
    assert!(
        listed["items"].to_string().contains("wire-test"),
        "{listed}"
    );
    let cwds = c.ok("thread.cwds", json!({"limit":20})).await;
    let expected_cwd = root.to_str().unwrap();
    assert!(
        cwds["items"]
            .as_array()
            .is_some_and(|items| { items.iter().any(|item| item.as_str() == Some(expected_cwd)) }),
        "{cwds}"
    );
    let window = c
        .ok(
            "history.window",
            json!({"thread_id":id,"before":20,"after":0}),
        )
        .await;
    assert!(window.is_object(), "{window}");
    if let Some(snippet) = window["items"].as_array().and_then(|items| items.first()) {
        assert!(snippet["execution_count"].is_u64(), "{snippet}");
        assert!(
            snippet["execution_count_exact"].is_boolean()
                || snippet.get("execution_count_exact").is_none(),
            "{snippet}"
        );
    }

    let read = c.ok("config.get", json!({})).await;
    assert!(
        !read.to_string().contains(hidden),
        "the value left the owner"
    );
    assert_eq!(
        read["file"]["values"]["shell"]["env"]["MY_VAR"],
        "[redacted]"
    );
    assert_eq!(read["differs"], true, "{read}");
    assert_eq!(read["restart"]["all_fields_require_restart"], false);
    let hash = read["file"]["content_hash"].as_str().unwrap().to_owned();

    // A form posting back what it was shown is refused, and the file keeps the secret.
    let back = c
        .call(
            "config.set",
            json!({"expected_hash": hash, "changes": [{"field": "shell.env.MY_VAR", "value": "[redacted]"}]}),
        )
        .await;
    assert_eq!(
        back["response"]["error"]["details"]["reason"], "redacted_placeholder_refused",
        "unexpected redacted-placeholder rejection: {}",
        back["response"]["error"]
    );
    assert!(std::fs::read_to_string(&path).unwrap().contains(hidden));

    let stale = c
        .call(
            "config.set",
            json!({"expected_hash": "0".repeat(64), "changes": [{"field": "default_model", "value": "m"}]}),
        )
        .await;
    assert_eq!(
        stale["response"]["error"]["code"], "operation_conflict",
        "{stale}"
    );

    let wrote = c
        .ok(
            "config.set",
            json!({"expected_hash": hash, "changes": [{"field": "default_model", "value": "changed"}]}),
        )
        .await;
    assert_eq!(wrote["written"], true, "{wrote}");
    assert_eq!(wrote["restart_required"], false, "{wrote}");
    assert_eq!(wrote["applied_to_running_owner"], true, "{wrote}");
    assert_eq!(wrote["changes"][0]["value"], "changed", "{wrote}");
    let after = std::fs::read_to_string(&path).unwrap();
    assert!(
        after.contains("\"changed\"") && after.contains(hidden),
        "only the named field changes"
    );
    let read = c.ok("config.get", json!({})).await;
    assert!(
        !read["differing_fields"]
            .to_string()
            .contains("default_model"),
        "{read}"
    );
    drop(c);
    cancel.cancel();
    drop(serve);
    let _ = std::fs::remove_dir_all(&root);
}

/// A loopback stand-in for a streaming Responses endpoint: it sends "Hello " at once, waits for
/// the test's gate, then sends "world" and finishes. Loopback only, no credentials.
#[cfg(feature = "next-shellboy")]
async fn streaming_provider(gate: Arc<tokio::sync::Notify>) -> String {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let gate = gate.clone();
            tokio::spawn(async move {
                let mut seen = Vec::new();
                let mut chunk = [0u8; 8192];
                loop {
                    let Ok(n) = socket.read(&mut chunk).await else {
                        return;
                    };
                    if n == 0 {
                        return;
                    }
                    seen.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&seen).to_string();
                    if let Some(end) = text.find("\r\n\r\n") {
                        let length = text[..end]
                            .lines()
                            .find_map(|l| {
                                l.to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .map(|v| v.trim().parse::<usize>().unwrap_or(0))
                            })
                            .unwrap_or(0);
                        if seen.len() >= end + 4 + length {
                            break;
                        }
                    }
                }
                let sse = |value: Value| format!("data: {value}\n\n");
                let head = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n";
                let _ = socket.write_all(head.as_bytes()).await;
                let _ = socket
                    .write_all(
                        sse(json!({"type":"response.output_text.delta","item_id":"m","content_index":0,"delta":"Hello "}))
                            .as_bytes(),
                    )
                    .await;
                let _ = socket.flush().await;
                gate.notified().await;
                let _ = socket
                    .write_all(
                        sse(json!({"type":"response.output_text.delta","item_id":"m","content_index":0,"delta":"world"}))
                            .as_bytes(),
                    )
                    .await;
                let item = json!({"id":"m","type":"message","role":"assistant","status":"completed","content":[{"type":"output_text","text":"Hello world"}]});
                let reply = json!({"type":"response.completed","response":{"id":"r","status":"completed","output":[item],"usage":{"input_tokens":10,"input_tokens_details":{"cached_tokens":0},"output_tokens":2,"output_tokens_details":{"reasoning_tokens":0},"total_tokens":12}}});
                let _ = socket.write_all(sse(reply).as_bytes()).await;
                let _ = socket.shutdown().await;
            });
        }
    });
    format!("http://{addr}/v1")
}

/// Live text end to end: the owner's unsaved text reaches a watching tab as `live` frames while
/// the model is still writing, the tab is told when no text is held, and the saved message is the
/// one history returns. Only with `next-shellboy`, against the exact pinned owner.
#[cfg(feature = "next-shellboy")]
#[tokio::test]
async fn live_text_reaches_a_watching_tab_and_the_saved_message_follows() {
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("SHELLBOY_BIN"));
    let root = temp_root();
    let data = root.join("data");
    let gate = Arc::new(tokio::sync::Notify::new());
    let url = streaming_provider(gate.clone()).await;
    let serve = start_owner_with(&bin, &root, &data, &url).await;

    let owner = Arc::new(IpcOwner::new(data.clone()));
    let (addr, state, cancel) = start(owner.clone(), true).await;
    let cookie = login(addr, &state).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut c = Client { ws, next: 0 };
    let hello = next_t(&mut c.ws, "hello").await;
    connected_owner_frame(&mut c.ws, hello).await;
    let thread = c
        .ok("thread.create", json!({"cwd": root.to_str().unwrap()}))
        .await["thread_id"]
        .as_str()
        .unwrap()
        .to_owned();
    c.ws.send(Message::Text(
        json!({"t":"watch","thread_ids":[thread],"list":false})
            .to_string()
            .into(),
    ))
    .await
    .unwrap();
    c.ok("thread.list", json!({})).await; // the watch is in place once this answers
    let (send, operation) = c
        .call_with_announcement("message.send", json!({"thread_id":thread,"text":"hi"}))
        .await;
    assert_eq!(send["response"]["ok"], true, "{send}");
    let operation = operation.expect("gateway announced the triggering operation");

    let notification = |page: &Value| {
        page["items"].as_array().unwrap().iter().any(|row| {
            row["provenance"]["notification"]["kind"] == "turn_started"
                && row["provenance"]["notification"]["input_operation_id"] == operation
        })
    };
    // Frames in order, with everything else skipped, until the first text is seen.
    let mut text = String::new();
    let mut attempt: Option<String> = None;
    let mut reply: Option<String> = None;
    while !text.contains("Hello ") {
        let frame = next_t(&mut c.ws, "live").await;
        assert_eq!(frame["thread_id"], thread.as_str());
        assert_eq!(frame["gap"], false, "{frame}");
        let frame_attempt = frame["attempt_id"]
            .as_str()
            .filter(|id| !id.is_empty())
            .expect("live frame attempt_id");
        if let Some(original) = attempt.as_deref() {
            assert_eq!(
                frame_attempt, original,
                "live attempt changed before saved response: {frame}"
            );
        } else {
            attempt = Some(frame_attempt.to_owned());
        }
        if let Some(id) = frame["reply_id"].as_str() {
            assert_eq!(*reply.get_or_insert_with(|| id.to_owned()), id, "{frame}");
        }
        for d in frame["deltas"].as_array().unwrap() {
            if d["reasoning"] == false {
                text.push_str(d["text"].as_str().unwrap());
            }
        }
    }
    let attempt = attempt.expect("initial live attempt");
    // Published reply text names the node it is saved as.
    let reply = reply.expect("live text names its reply node");
    // Still being written: nothing is saved yet.
    let before = c
        .ok("history.list", json!({"thread_id":thread,"limit":50}))
        .await;
    assert!(
        !before["items"].to_string().contains("Hello world"),
        "the text is live, not saved: {before}"
    );
    assert!(
        notification(&before),
        "typed start must already be in History: {before}"
    );
    // The capable-owner Outbox settles from the consumed input in the window,
    // not from a live declaration, which can precede input admission.
    let consumed = c
        .ok(
            "history.window",
            json!({"thread_id":thread,"before":99,"after":0,"items":false,
                "include_placement":true,"outstanding_operation_ids":[operation]}),
        )
        .await;
    let [input] = consumed["placement"]["outstanding_inputs"]
        .as_array()
        .expect("exact input results")
        .as_slice()
    else {
        panic!("expected one exact input result: {consumed}");
    };
    assert_eq!(input["client_operation_id"], operation, "{consumed}");
    let message = send["response"]["result"]["message_id"]
        .as_str()
        .expect("accepted message id");
    assert_eq!(input["position"]["node_id"], message, "{consumed}");
    gate.notify_one();
    let mut ended = false;
    while !ended {
        let message = crate::common::hang::guard("the next frame", c.ws.next())
            .await
            .expect("socket open")
            .expect("ws ok");
        let Message::Text(raw) = message else {
            continue;
        };
        let frame: Value = serde_json::from_str(raw.as_str()).unwrap();
        match frame["t"].as_str() {
            Some("live") => {
                assert_eq!(frame["attempt_id"], attempt.as_str());
                for d in frame["deltas"].as_array().unwrap() {
                    if d["reasoning"] == false {
                        text.push_str(d["text"].as_str().unwrap());
                    }
                }
            }
            Some("live_end") => ended = true,
            _ => {}
        }
    }
    // A reader that lost the end of the text (no text not yet read is kept) still has a prefix of it.
    assert!(
        "Hello world".starts_with(text.trim_end()) || text.contains("Hello"),
        "{text}"
    );
    c.settled(&owner, &thread).await;
    let window_args =
        json!({"thread_id":thread,"before":99,"after":0,"excerpt_chars":4096,"items":true});
    let window = c.ok("history.window", window_args.clone()).await;
    assert_eq!(window["thread_id"], thread.as_str(), "{window}");
    println!(
        "STUDIO_ROW12_PRODUCER_CONSUMER_RECORD {}",
        json!({"request":window_args,"original_attempt_id":attempt,"result":window})
    );
    let after = c
        .ok("history.list", json!({"thread_id":thread,"limit":50}))
        .await;
    assert!(
        after["items"].to_string().contains("Hello world"),
        "{after}"
    );
    assert!(
        notification(&after),
        "typed start must survive saving the answer: {after}"
    );
    let saved_matches: Vec<&Value> = after["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|item| {
            item["kind"] == "assistant_response"
                && item["excerpt"] == "Hello world"
                && item["selection"]["thread_id"] == thread.as_str()
        })
        .collect();
    assert_eq!(
        saved_matches.len(),
        1,
        "saved assistant witness must be unique: {after}"
    );
    assert_eq!(saved_matches[0]["node_id"], reply.as_str(), "{after}");
    // Separate plain Stop phase on the same gated owner stream.
    let stop_thread = c
        .ok("thread.create", json!({"cwd": root.to_str().unwrap()}))
        .await["thread_id"]
        .as_str()
        .unwrap()
        .to_owned();
    c.ok(
        "message.send",
        json!({"thread_id":stop_thread,"text":"stop me"}),
    )
    .await;
    let live = c.ok("thread.get", json!({"thread_id":stop_thread})).await;
    let run_id = live["run_id"]
        .as_str()
        .expect("active exact Run")
        .to_owned();
    let stopping = c.ok("run.stop", json!({"run_id":run_id})).await;
    assert_eq!(stopping["run_id"], run_id.as_str(), "{stopping}");
    assert_eq!(stopping["state"], "stopping", "{stopping}");
    gate.notify_one();
    c.settled(&owner, &stop_thread).await;
    let stopped = c.ok("run.get", json!({"run_id":run_id})).await;
    assert_eq!(stopped["run_id"], run_id.as_str(), "{stopped}");
    assert_eq!(stopped["state"], "stopped", "{stopped}");
    cancel.cancel();
    drop(serve);
    let _ = std::fs::remove_dir_all(&root);
}

// These channel ends must outlive the bridge task, as they do with a real launcher.
struct DesktopTestLauncher {
    _diagnostic: tokio::sync::watch::Sender<Option<String>>,
    _setup: tokio::sync::watch::Sender<Option<String>>,
    _lifecycle: tokio::sync::watch::Sender<shellboy_studio::launcher::State>,
    _requests: tokio::sync::mpsc::Receiver<shellboy_studio::launcher::Request>,
}

fn desktop_test_bridge(
    addr: std::net::SocketAddr,
    data: PathBuf,
    root: &Path,
) -> (
    Arc<shellboy_studio::server::Shared<IpcOwner>>,
    DesktopTestLauncher,
) {
    use shellboy_studio::{
        auth::Auth,
        hub::Hub,
        launcher::{Control, Phase, State},
        server::{ServerConfig, Shared},
    };
    use tokio::sync::{mpsc, watch};
    let mut state = Shared::new(
        Arc::new(IpcOwner::new(data.clone())),
        Hub::new(),
        Auth::disabled(),
        ServerConfig {
            listen: addr,
            extra_hosts: vec![],
            debug: false,
            data_dir: data,
            config_dir: root.join("studio-config"),
        },
    );
    // Supply the desktop context without launching a GUI or touching an installed launcher.
    let (diagnostic_tx, diagnostic) = watch::channel(None);
    let (setup_tx, setup_warning) = watch::channel(None);
    let (requests, request_rx) = mpsc::channel(1);
    let (lifecycle_tx, lifecycle) = watch::channel(State {
        phase: Phase::External,
        ..State::starting()
    });
    Arc::get_mut(&mut state).unwrap().launcher = Some(Control {
        rescue: None,
        exit_requested: tokio_util::sync::CancellationToken::new(),
        setup_warning,
        studio_log: None,
        core_log: None,
        diagnostic,
        requests,
        state: lifecycle,
        marker: "no-auth-test".into(),
        startup_attempt: None,
    });
    (
        state,
        DesktopTestLauncher {
            _diagnostic: diagnostic_tx,
            _setup: setup_tx,
            _lifecycle: lifecycle_tx,
            _requests: request_rx,
        },
    )
}

#[tokio::test]
async fn studio_saves_first_connections_against_empty_pinned_owner() {
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("explicit owner binary"));
    let root = temp_root();
    let provider = mock_provider().await;
    for kind in ["model", "agent"] {
        let scratch = root.join(kind);
        std::fs::create_dir(&scratch).unwrap();
        std::fs::write(scratch.join("config.toml"), "").unwrap();
        let data = scratch.join("data");
        let core = start_configured_owner(&bin, &scratch, &data).await;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let (state, test_launcher) = desktop_test_bridge(addr, data.clone(), &scratch);
        let cancel = state.cancel.clone();
        let task = tokio::spawn(shellboy_studio::server::serve(
            listener,
            state,
            fast_poll(),
            cancel.clone(),
        ));
        let result = tokio::process::Command::new("node")
            .kill_on_drop(true)
            .current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).join("web"))
            .args([
                "test-support/first-connection-exact.mjs",
                &addr.to_string(),
                &provider,
                kind,
            ])
            .output()
            .await;
        cancel.cancel();
        task.await.unwrap().unwrap();
        drop(test_launcher);
        stop_owner(&bin, &data, core).await;
        let output = result.expect("run the Studio connection witness with Node");
        assert!(
            output.status.success(),
            "{kind}: {}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
    }
}

#[tokio::test]
async fn no_auth_bridge_checks_connection_attaches_image_and_manages_exact_core() {
    use shellboy_studio::server::serve as serve_bridge;
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("explicit owner binary"));
    let root = temp_root();
    let data = root.as_path().join("data");
    let mut core = start_owner_with(&bin, root.as_path(), &data, &mock_provider().await).await;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (state, test_launcher) = desktop_test_bridge(addr, data, &root);
    let cancel = state.cancel.clone();
    let task = tokio::spawn(serve_bridge(listener, state, fast_poll(), cancel.clone()));
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut client = Client { ws, next: 0 };
    let hello = next_t(&mut client.ws, "hello").await;
    assert_eq!(hello["core_management"], true);
    assert_eq!(hello["desktop"], true);
    let owner = if hello["owner"]["state"] == "connected" {
        hello["owner"].clone()
    } else {
        next_t(&mut client.ws, "owner").await["owner"].clone()
    };
    assert_eq!(owner["info"]["instance_id"], core.instance);
    let wrong = client
        .call_for_owner(
            "connection.test",
            json!({"connection":"local"}),
            Some("retired"),
            None,
        )
        .await
        .0;
    assert_eq!(wrong["error"]["code"], "owner_call_failed");
    let checked = client
        .call_for_owner(
            "connection.test",
            json!({"connection":"local"}),
            Some(&core.instance),
            None,
        )
        .await
        .0;
    assert_eq!(checked["response"]["ok"], true, "{checked}");
    let draft = uuid::Uuid::new_v4().to_string();
    let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP476DwHwAGAAJfNM1AwAAAAABJRU5ErkJggg==";
    let image_args = |action| json!({"instance_id":core.instance,"draft_id":draft,"action":action});
    let begin = client
        .ok(
            "draft.image",
            image_args(json!({"type":"begin","encoded_bytes":70})),
        )
        .await;
    let upload = begin["upload_id"].as_str().unwrap();
    let appended = client
        .ok(
            "draft.image",
            image_args(json!({"type":"append","upload_id":upload,"offset":0,"base64":png})),
        )
        .await;
    assert_eq!(appended["received_bytes"], 70);
    let committed = client
        .ok(
            "draft.image",
            image_args(json!({"type":"commit","upload_id":upload})),
        )
        .await;
    let path = Path::new(committed["attachment"]["path"].as_str().unwrap());
    assert!(path.starts_with(root.as_path()));
    assert_eq!(std::fs::read(path).unwrap().len(), 70);
    let epoch = owner["info"]["operation_epoch"].as_str().unwrap();
    let operation = || format!("{epoch}:{}", uuid::Uuid::new_v4());
    let refused = client
        .call_for_owner(
            "owner.shutdown",
            json!({"instance_id":"retired"}),
            None,
            Some(&operation()),
        )
        .await
        .0;
    assert_eq!(refused["error"]["code"], "not_allowed");
    let accepted = client
        .call_for_owner(
            "owner.shutdown",
            json!({"instance_id":core.instance}),
            None,
            Some(&operation()),
        )
        .await
        .0;
    assert_eq!(
        accepted["response"]["result"]["state"], "accepted",
        "{accepted}"
    );
    let exit = core.wait_for_exit().await;
    assert!(exit.success());
    drop(client);
    cancel.cancel();
    task.await.unwrap().unwrap();
    drop(test_launcher);
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn core_management_status_and_shutdown_are_instance_bound() {
    use shellboy::protocol::{Command, ErrorCode, OwnerShutdownArgs};
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("SHELLBOY_BIN"));
    let root = temp_root();
    let data = root.join("data");
    let mut serve = start_owner(&bin, &root, &data).await;
    let owner = IpcOwner::new(data);
    let status = owner
        .call(
            Command::Status(serde_json::from_value(json!({"limit": 200})).unwrap()),
            None,
            None,
        )
        .await
        .unwrap();
    assert!(status.ok);
    let status = status.result.unwrap();
    assert_eq!(status["instance_id"], serve.instance);
    assert_eq!(status["items"], json!([]));
    assert_eq!(status["limit"], 200);
    for removed in ["limit", "cursor", "memory"] {
        assert!(status["filters"].get(removed).is_none(), "{status}");
    }
    let wrong = owner
        .call(
            Command::OwnerShutdown(OwnerShutdownArgs {
                instance_id: "wrong".into(),
            }),
            None,
            None,
        )
        .await;
    let wrong = match wrong {
        Ok(response) => response.error.unwrap(),
        Err(error) => error,
    };
    assert_eq!(wrong.code, ErrorCode::ProtocolMismatch);
    let accepted = owner
        .call(
            Command::OwnerShutdown(OwnerShutdownArgs {
                instance_id: serve.instance.clone(),
            }),
            None,
            None,
        )
        .await
        .unwrap();
    assert!(
        accepted.ok,
        "owner.shutdown was rejected: {:?}",
        accepted.error
    );
    assert_eq!(
        accepted.result.unwrap(),
        json!({"state":"accepted", "instance_id": serve.instance, "shutdown_complete":false})
    );
    let status = serve.wait_for_exit().await;
    assert!(status.success(), "isolated Core exit: {status}");
    drop(serve);
    std::fs::remove_dir_all(&root).unwrap();
}

#[tokio::test]
async fn message_delivered_wait_and_operation_receipt_match_the_exact_pinned_owner() {
    use shellboy::protocol::{Command as CoreCommand, WaitArgs, WaitCondition};
    let bin = PathBuf::from(
        std::env::var_os("SHELLBOY_BIN").expect("explicit real-owner-tests require SHELLBOY_BIN"),
    );
    let root = temp_root();
    let data = root.join("data");
    let url = mock_provider().await;
    let serve = start_owner_with(&bin, &root, &data, &url).await;
    let owner = Arc::new(IpcOwner::new(data.clone()));
    let (addr, state, cancel) = start(owner.clone(), true).await;
    let cookie = login(addr, &state).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut client = Client { ws, next: 0 };
    next_t(&mut client.ws, "hello").await;
    let created = client
        .ok("thread.create", json!({"cwd":root.to_str().unwrap()}))
        .await;
    let thread = created["thread_id"].as_str().expect("created Thread ID");
    let (accepted, operation_id) = client
        .call_with_announcement(
            "message.send",
            json!({"thread_id":thread,"text":"apply this exact message"}),
        )
        .await;
    assert_eq!(accepted["response"]["ok"], true, "{accepted}");
    let operation_id = operation_id.expect("gateway announced the message operation");
    let message_id = accepted["response"]["result"]["message_id"]
        .as_str()
        .expect("accepted message id")
        .to_owned();

    let receipt = owner
        .call(
            CoreCommand::OperationGet(shellboy::protocol::OperationTarget {
                operation_id: operation_id.clone(),
            }),
            None,
            None,
        )
        .await
        .unwrap();
    let receipt = serde_json::to_value(receipt).unwrap()["result"].clone();
    assert_eq!(receipt["operation_id"], operation_id);
    assert_eq!(receipt["replay_policy"], "return_saved_outcome");
    assert_eq!(receipt["targets"]["message_id"], message_id);
    assert!(
        receipt.get("outcome").is_some(),
        "receipt retains its opaque outcome slot: {receipt}"
    );

    let delivered = owner
        .call(
            CoreCommand::Wait(WaitArgs {
                conditions: vec![WaitCondition::MessageDelivered {
                    message_id: message_id.clone(),
                }],
                timeout_ms: 30_000,
                settlement_cursor: None,
            }),
            None,
            None,
        )
        .await
        .unwrap();
    let delivered = serde_json::to_value(delivered).unwrap()["result"].clone();
    assert_eq!(
        delivered["status"], "satisfied",
        "message delivery wait: {delivered}"
    );
    assert!(
        delivered["matched"].as_array().is_some_and(|items| {
            items
                .iter()
                .any(|item| item["type"] == "message_delivered" && item["message_id"] == message_id)
        }),
        "wait must match this exact message: {delivered}"
    );

    let message = owner
        .call(
            CoreCommand::MessageGet(shellboy::protocol::MessageTarget {
                source_thread_id: None,
                message_id: message_id.clone(),
            }),
            None,
            None,
        )
        .await
        .unwrap();
    let message = serde_json::to_value(message).unwrap()["result"].clone();
    assert_eq!(message["delivery_status"], "applied");
    assert!(
        message.get("held_by").is_none(),
        "applied message has no live held_by: {message}"
    );
    drop(client);
    cancel.cancel();
    stop_owner(&bin, &data, serve).await;
    std::fs::remove_dir_all(root).unwrap();
}

/// First model response invokes a real long-lived shell; the next one waits on a
/// test-controlled gate so the owner remains in a live Turn during intervention calls.
async fn intervention_provider(
    gate: Arc<tokio::sync::Notify>,
    continued_requests: tokio::sync::mpsc::UnboundedSender<String>,
) -> String {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let requests = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let gate = gate.clone();
            let requests = requests.clone();
            let continued_requests = continued_requests.clone();
            tokio::spawn(async move {
                let mut seen = Vec::new();
                let mut chunk = [0u8; 8192];
                loop {
                    let Ok(n) = socket.read(&mut chunk).await else {
                        return;
                    };
                    if n == 0 {
                        return;
                    }
                    seen.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&seen);
                    if let Some(end) = text.find("\r\n\r\n") {
                        let length = text[..end]
                            .lines()
                            .find_map(|line| {
                                line.to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .and_then(|value| value.trim().parse::<usize>().ok())
                            })
                            .unwrap_or(0);
                        if seen.len() >= end + 4 + length {
                            break;
                        }
                    }
                }
                let request = String::from_utf8_lossy(&seen);
                let (content_type, body) = if request.starts_with("GET ") {
                    (
                        "application/json".to_owned(),
                        r#"{"object":"list","data":[{"id":"mock-model","object":"model"}]}"#
                            .to_owned(),
                    )
                } else if requests.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0 {
                    let command = if cfg!(windows) {
                        "Start-Sleep -Seconds 300"
                    } else {
                        // Signal readiness only after installing the TERM trap.
                        "trap '' TERM; printf R > .stop-fixture-ready; exec sleep 300"
                    };
                    let args = json!({"command":command,"description":"intervention fixture"});
                    let call = json!({"type":"function_call","id":"intervention-shell","call_id":"intervention-shell","name":"shell","arguments":args.to_string()});
                    let reply = json!({"id":"intervention-tool","status":"completed","output":[call],"usage":{"input_tokens":1,"input_tokens_details":{"cached_tokens":0},"output_tokens":1,"output_tokens_details":{"reasoning_tokens":0},"total_tokens":2}});
                    ("application/json".to_owned(), reply.to_string())
                } else {
                    let _ = continued_requests.send(request.to_string());
                    gate.notified().await;
                    let item = json!({"id":"done","type":"message","role":"assistant","status":"completed","content":[{"type":"output_text","text":"done"}]});
                    let reply = json!({"id":"intervention-done","status":"completed","output":[item],"usage":{"input_tokens":1,"input_tokens_details":{"cached_tokens":0},"output_tokens":1,"output_tokens_details":{"reasoning_tokens":0},"total_tokens":2}});
                    ("application/json".to_owned(), reply.to_string())
                };
                let head = format!(
                    "HTTP/1.1 200 OK\r\ncontent-type: {content_type}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                let _ = socket.write_all(head.as_bytes()).await;
                let _ = socket.write_all(body.as_bytes()).await;
                let _ = socket.shutdown().await;
            });
        }
    });
    format!("http://{addr}/v1")
}

#[tokio::test]
async fn intervention_commands_reach_the_pinned_owner() {
    let bin = PathBuf::from(
        std::env::var_os("SHELLBOY_BIN").expect("explicit real-owner-tests require SHELLBOY_BIN"),
    );
    let root = temp_root();
    let data = root.join("data");
    #[cfg(unix)]
    let ready = {
        use std::os::unix::fs::OpenOptionsExt;
        let fifo = root.join(".stop-fixture-ready");
        assert!(
            Command::new("/usr/bin/mkfifo")
                .arg(&fifo)
                .status()
                .unwrap()
                .success()
        );
        // Hold both ends open so readiness is driven by the byte, not EOF.
        let file = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(fifo)
            .unwrap();
        // SAFETY: File owns a stable, nonblocking descriptor until it is deregistered.
        unsafe {
            tokio::io::unix::AsyncFd::register_with_interest(file, tokio::io::Interest::READABLE)
        }
        .unwrap()
    };
    let gate = Arc::new(tokio::sync::Notify::new());
    let (continued_tx, mut continued_rx) = tokio::sync::mpsc::unbounded_channel();
    let url = intervention_provider(gate.clone(), continued_tx).await;
    let serve = start_owner_with(&bin, &root, &data, &url).await;
    let owner = Arc::new(IpcOwner::new(data.clone()));
    let (addr, state, cancel) = start(owner.clone(), true).await;
    let cookie = login(addr, &state).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut client = Client { ws, next: 0 };
    next_t(&mut client.ws, "hello").await;
    let thread = client
        .ok("thread.create", json!({"cwd":root.to_str().unwrap()}))
        .await["thread_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let sent = client
        .ok(
            "message.send",
            json!({"thread_id":thread,"text":"start shell"}),
        )
        .await;
    let started = client
        .wait_running_shell(
            owner.as_ref(),
            &thread,
            sent["message_id"].as_str().unwrap(),
        )
        .await;
    #[cfg(unix)]
    {
        use std::io::Read;
        let mut byte = [0];
        crate::common::hang::guard(
            "the Unix Stop fixture TERM-trap readiness",
            ready.async_io(tokio::io::Interest::READABLE, |file| {
                let mut file = file;
                file.read_exact(&mut byte)
            }),
        )
        .await
        .expect("read Unix Stop fixture readiness");
        assert_eq!(byte, *b"R");
    }
    let execution = started["execution_id"].as_str().unwrap().to_owned();
    let tail = owner
        .call(
            CoreCommand::ShellRead(shellboy::protocol::ShellReadArgs {
                expected_owner: None,
                execution_id: execution.clone(),
                tail: true,
                segments: false,
                cursor: None,
                encoding: Some("UTF-8".into()),
                limit_bytes: 65_536,
            }),
            None,
            None,
        )
        .await
        .unwrap();
    let tail = serde_json::to_value(tail).unwrap()["result"].clone();
    assert_eq!(tail["execution_id"], execution, "tail shell.read: {tail}");
    let live = client.ok("thread.get", json!({"thread_id":thread})).await;
    let turn = live["turn_id"]
        .as_str()
        .expect("foreground live turn")
        .to_owned();
    let (queued, queued_operation) = client
        .call_with_announcement(
            "message.send",
            json!({"thread_id":thread,"text":"verify held evidence"}),
        )
        .await;
    assert_eq!(queued["response"]["ok"], true, "queued message: {queued}");
    let message_id = queued["response"]["result"]["message_id"]
        .as_str()
        .expect("message acceptance ID")
        .to_owned();

    let message = Client::owner_message(owner.as_ref(), &message_id).await;
    assert_eq!(message["message_id"], message_id, "{message}");
    assert_eq!(message["delivery_status"], "accepted", "{message}");
    // Core v0.18.0 can report unknown on read-side lock contention without a change event.
    match message["held_by"]["kind"].as_str() {
        Some("foreground_shell") => {
            assert_eq!(message["held_by"]["execution_id"], execution, "{message}");
        }
        Some("unknown") => {}
        _ => panic!("unexpected hold while the foreground shell runs: {message}"),
    }
    let shells = client
        .ok("shell.list", json!({"thread_id":thread,"limit":20}))
        .await;
    let shell = shells["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["execution_id"] == execution)
        .expect("known foreground execution");
    assert_eq!(shell["state"], "running", "{shell}");
    assert_eq!(shell["foreground"], true, "{shell}");

    let receipt = owner
        .call(
            CoreCommand::OperationGet(shellboy::protocol::OperationTarget {
                operation_id: queued_operation.expect("gateway announced the queued mutation"),
            }),
            None,
            None,
        )
        .await
        .unwrap();
    let receipt = serde_json::to_value(receipt).unwrap()["result"].clone();
    assert_eq!(
        receipt["state"], "completed",
        "operation receipt: {receipt}"
    );
    assert_eq!(
        receipt["replay_policy"], "return_saved_outcome",
        "{receipt}"
    );
    assert_eq!(receipt["targets"]["message_id"], message_id, "{receipt}");

    let background = client
        .ok("shell.background", json!({"execution_id":execution}))
        .await;
    assert_eq!(background["execution_id"], execution);
    assert_eq!(background["requested"], true, "{background}");
    let continued = tokio::select! {
        biased;
        request = continued_rx.recv() => request.expect("continuation request"),
        terminal = client.wait_turn_state(owner.as_ref(), &thread, &turn, Client::terminal_turn) => {
            panic!("Turn ended before the provider continuation: {terminal}");
        }
    };
    assert!(
        continued.contains("shell_backgrounded"),
        "provider continuation lacked the owner-recorded Background release: {continued}"
    );
    let interrupted = owner
        .call(
            CoreCommand::TurnInterrupt(TurnTarget {
                turn_id: turn.clone(),
            }),
            None,
            None,
        )
        .await
        .expect("Core Turn interruption");
    let interrupted = interrupted.result.expect("Turn interruption result");
    assert_eq!(interrupted["requested"], true, "{interrupted}");
    assert_eq!(interrupted["turn_id"], turn);
    let stopped_turn = client
        .wait_turn_state(owner.as_ref(), &thread, &turn, |item| {
            item["state"] == "stopped"
        })
        .await;
    assert_eq!(stopped_turn["thread_id"], thread);
    let still_running = client
        .wait_shell_fact(
            owner.as_ref(),
            &thread,
            &execution,
            "after Turn interruption (Stop not sent)",
            |item| item["state"] == "running",
        )
        .await;
    assert_eq!(
        still_running["execution_id"], execution,
        "background execution should survive Turn interruption"
    );
    let stopped = client
        .call("shell.stop", json!({"execution_id":execution}))
        .await;
    if stopped["response"]["ok"] != true || stopped["response"]["result"]["accepted"] != true {
        let details = Client::shell_failure_details(owner.as_ref(), &execution).await;
        panic!(
            "Stop sent for {execution}, admission not confirmed: {stopped}; shell.get: {details}"
        );
    }
    let stopped_shell = client
        .wait_shell_fact(
            owner.as_ref(),
            &thread,
            &execution,
            "after explicit Stop (sent and accepted)",
            Client::terminal_shell,
        )
        .await;
    // The list reports settlement; only shell.get includes the forced-stop fact.
    let details = owner
        .call(
            CoreCommand::ShellGet(ExecutionTarget {
                execution_id: execution.clone(),
            }),
            None,
            None,
        )
        .await;
    assert!(
        details.as_ref().is_ok_and(|reply| {
            reply.ok
                && reply
                    .result
                    .as_ref()
                    .is_some_and(|item| item["execution_id"] == execution && item["forced"] == true)
        }),
        "after explicit Stop (sent and accepted): shell {execution} settled without a confirmed forced stop: {stopped_shell}; shell.get: {details:?}"
    );
    gate.notify_one();
    cancel.cancel();
    drop(serve);
    let _ = std::fs::remove_dir_all(&root);
}

/// The first model request runs one named human Ask; later requests finish the Turn.
async fn named_ask_provider() -> String {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let requests = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let requests = requests.clone();
            tokio::spawn(async move {
                let mut seen = Vec::new();
                let mut chunk = [0u8; 8192];
                loop {
                    let Ok(n) = socket.read(&mut chunk).await else {
                        return;
                    };
                    if n == 0 {
                        return;
                    }
                    seen.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&seen);
                    if let Some(end) = text.find("\r\n\r\n") {
                        let length = text[..end]
                            .lines()
                            .find_map(|line| {
                                line.to_ascii_lowercase()
                                    .strip_prefix("content-length:")
                                    .and_then(|value| value.trim().parse::<usize>().ok())
                            })
                            .unwrap_or(0);
                        if seen.len() >= end + 4 + length {
                            break;
                        }
                    }
                }
                let usage = json!({"input_tokens":1,"input_tokens_details":{"cached_tokens":0},"output_tokens":1,"output_tokens_details":{"reasoning_tokens":0},"total_tokens":2});
                let body = if seen.starts_with(b"GET ") {
                    r#"{"object":"list","data":[{"id":"mock-model","object":"model"}]}"#.to_owned()
                } else if requests.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0 {
                    let command = "shellboy message ask --to human --sender-label Release-assistant --text studio-named-ask";
                    let args = json!({"command":command,"description":"named ask fixture"});
                    let call = json!({"type":"function_call","id":"named-ask","call_id":"named-ask","name":"shell","arguments":args.to_string()});
                    json!({"id":"named-ask-tool","status":"completed","output":[call],"usage":usage}).to_string()
                } else {
                    let item = json!({"id":"done","type":"message","role":"assistant","status":"completed","content":[{"type":"output_text","text":"done"}]});
                    json!({"id":"named-ask-done","status":"completed","output":[item],"usage":usage}).to_string()
                };
                let head = format!(
                    "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                let _ = socket.write_all(head.as_bytes()).await;
                let _ = socket.write_all(body.as_bytes()).await;
                let _ = socket.shutdown().await;
            });
        }
    });
    format!("http://{addr}/v1")
}

/// Core #434 / Studio #163: the history window Studio reads carries the saved model sender of
/// a named in-Turn human Ask, so the timeline needs no Studio-side identity.
#[tokio::test]
async fn named_ask_history_window_carries_the_saved_model_sender() {
    let bin = PathBuf::from(
        std::env::var_os("SHELLBOY_BIN").expect("explicit real-owner-tests require SHELLBOY_BIN"),
    );
    let root = temp_root();
    let data = root.join("data");
    let url = named_ask_provider().await;
    let serve = start_owner_with(&bin, &root, &data, &url).await;
    let owner = Arc::new(IpcOwner::new(data.clone()));
    let (addr, state, cancel) = start(owner.clone(), true).await;
    let cookie = login(addr, &state).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut client = Client { ws, next: 0 };
    next_t(&mut client.ws, "hello").await;
    let thread = client
        .ok("thread.create", json!({"cwd":root.to_str().unwrap()}))
        .await["thread_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let sent = client
        .ok(
            "message.send",
            json!({"thread_id":thread,"text":"ask the person"}),
        )
        .await;
    let run_id = sent["run_id"].as_str().expect("message Run");
    wait_run_ended(owner.as_ref(), &thread, run_id).await;
    // Wait for the in-Turn shell result before taking the History snapshot. Run completion is
    // the owner's event; Thread state can appear settled before the saved message is readable.
    let accepted = saved_shell_result(owner.as_ref(), &thread, "studio-named-ask").await;
    assert_eq!(accepted["ok"], true, "named Ask accepted: {accepted}");
    let window = client
        .ok(
            "history.window",
            json!({"thread_id":thread,"items":true,"before":20,"after":0,"excerpt_chars":160}),
        )
        .await;
    let ask = window["items"]
        .as_array()
        .and_then(|items| {
            items
                .iter()
                .find(|item| item["provenance"]["sender"]["label"] == "Release-assistant")
        })
        .unwrap_or_else(|| panic!("named Ask node with its sender: {window}"));
    assert_eq!(ask["node_id"], accepted["result"]["message_id"], "{ask}");
    assert_eq!(ask["kind"], "assistant", "{ask}");
    let sender = &ask["provenance"]["sender"];
    assert_eq!(sender["kind"], "model", "{ask}");
    assert_eq!(sender["thread_id"], thread.as_str(), "{ask}");
    drop(client);
    cancel.cancel();
    drop(serve);
    let _ = std::fs::remove_dir_all(&root);
}

/// Core #579: exercise the authenticated Studio bridge against the exact pinned binary.
#[tokio::test]
async fn typed_ask_refusal_accept_and_decline_reach_the_pinned_owner() {
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("SHELLBOY_BIN required"));
    let root = temp_root();
    let data = root.join("data");
    let schema = json!({"type":"object","properties":{
        "a/b":{"type":"integer","minimum":2},
        "when":{"type":"string","format":"date-time"},
        "day":{"type":"string","format":"date"},
        "email":{"type":"string","format":"email"}
    },"required":["a/b","when","day","email"]});
    std::fs::write(root.join("answer.json"), schema.to_string()).unwrap();
    let (_accept, accept) = tokio::sync::watch::channel(
        "shellboy message ask --to human --schema answer.json --text typed-accept-question"
            .to_owned(),
    );
    let (_decline, decline) = tokio::sync::watch::channel(
        "shellboy message ask --to human --schema answer.json --text typed-decline-question"
            .to_owned(),
    );
    let url = mock_provider_scripted(vec![
        ("fixture-accept", accept),
        ("fixture-decline", decline),
    ])
    .await;
    let serve = start_owner_with(&bin, &root, &data, &url).await;
    let owner = Arc::new(IpcOwner::new(data));
    let (addr, state, cancel) = start(owner.clone(), true).await;
    let cookie = login(addr, &state).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut client = Client { ws, next: 0 };
    next_t(&mut client.ws, "hello").await;

    for (marker, question, action) in [
        ("fixture-accept", "typed-accept-question", "accept"),
        ("fixture-decline", "typed-decline-question", "decline"),
    ] {
        let created = client.ok("thread.create", json!({"cwd":root})).await;
        let thread = created["thread_id"].as_str().unwrap();
        let sent = client
            .ok("message.send", json!({"thread_id":thread,"text":marker}))
            .await;
        wait_run_ended(
            &owner,
            thread,
            sent["run_id"].as_str().expect("message Run"),
        )
        .await;
        let ask = saved_shell_result(&owner, thread, question).await;
        assert_eq!(ask["ok"], true, "{ask}");
        let id = ask["result"]["message_id"].as_str().unwrap();
        let pending = client
            .ok(
                "message.list",
                json!({"to":"human","reply_state":"awaiting"}),
            )
            .await;
        let row = pending["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["message_id"] == id)
            .expect("typed ask in Studio Inbox");
        assert_eq!(row["answer_schema"], schema);
        let answer = json!({"a/b":2,"when":"2026-12-04T17:00:00+05:30","day":"2026-12-04","email":"person@example"});
        let mut args = json!({"message_id":id,"action":action});
        if action == "accept" {
            let mut invalid = answer.clone();
            invalid["a/b"] = json!(1);
            let refused = client
                .call(
                    "message.reply",
                    json!({"message_id":id,"action":"accept","answer":invalid}),
                )
                .await;
            assert_eq!(
                refused["response"]["error"]["code"], "invalid_argument",
                "{refused}"
            );
            assert_eq!(
                refused["response"]["error"]["details"]["field"], "/a~1b",
                "{refused}"
            );
            let open = client.ok("message.get", json!({"message_id":id})).await;
            assert_eq!(open["reply"]["state"], "pending", "{open}");
            args["answer"] = answer.clone();
        }
        let result = client.ok("message.reply", args).await;
        assert_eq!(result["reply_to"], id);
        let settled = client.ok("message.get", json!({"message_id":id})).await;
        assert_eq!(settled["reply"]["state"], "replied", "{settled}");
        assert_eq!(settled["reply"]["action"], action);
        if action == "accept" {
            assert_eq!(settled["reply"]["answer"], answer);
        } else {
            assert!(settled["reply"].get("answer").is_none());
        }
    }
    drop(client);
    cancel.cancel();
    drop(serve);
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test]
async fn two_studio_pages_share_a_real_service_and_see_it_stop() {
    use shellboy::protocol::{
        ArtifactAddArgs, Command as CoreCommand, ServiceAddArgs, ThreadCreateArgs,
    };
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("SHELLBOY_BIN required"));
    let root = temp_root();
    let data = root.join("data");
    let serve = start_owner(&bin, &root, &data).await;
    let owner = Arc::new(IpcOwner::new(data.clone()));
    let (addr, state, cancel) = start(owner.clone(), true).await;
    let cookie = login(addr, &state).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut client = Client { ws, next: 0 };
    next_t(&mut client.ws, "hello").await;
    let created = owner
        .call(
            CoreCommand::ThreadCreate(ThreadCreateArgs {
                agents: None,
                connection: None,
                cwd: Some(root.to_string_lossy().into_owned()),
                model: None,
                effort: None,
                parent_thread_id: None,
            }),
            None,
            None,
        )
        .await
        .unwrap();
    let thread = serde_json::to_value(created).unwrap()["result"]["thread_id"]
        .as_str()
        .unwrap()
        .to_owned();

    let service_dir = root.join("tracker");
    std::fs::create_dir_all(&service_dir).unwrap();
    let (ready_addr, ready_rx) = {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        (listener.local_addr().unwrap(), listener)
    };
    std::fs::write(service_dir.join("service.py"), r#"import http.server, json, os, secrets, socket, socketserver, sys
TOKEN = secrets.token_hex(16)
class Handler(http.server.BaseHTTPRequestHandler):
 def do_POST(self):
  if self.headers.get('Authorization') != 'Bearer ' + TOKEN:
   self.send_response(401); self.end_headers(); return
  body = json.dumps({'issues': ['one']}).encode()
  self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(body)
# HTTPServer calls socket.getfqdn during bind; readiness must not depend on hostname resolution.
s = socketserver.TCPServer(('127.0.0.1', 0), Handler)
with open(os.environ['SHELLBOY_SERVICE_ENDPOINT_FILE'], 'w') as f: json.dump({'port': s.server_address[1], 'token': TOKEN}, f)
with socket.create_connection(('127.0.0.1', int(sys.argv[1]))) as ready:
 ready.sendall(b'ready')
s.serve_forever()
"#).unwrap();
    let python = if cfg!(windows) { "python" } else { "python3" };
    let service = owner
        .call(
            shellboy::protocol::Command::ServiceAdd(ServiceAddArgs {
                thread_id: Some(thread.clone()),
                name: Some("tracker".into()),
                cwd: Some(service_dir.to_string_lossy().into_owned()),
                description: None,
                command: format!("{python} service.py {}", ready_addr.port()),
            }),
            None,
            None,
        )
        .await
        .unwrap();
    assert!(service.ok, "Core accepted service.add: {service:?}");
    let service_id = serde_json::to_value(service).unwrap()["result"]["service_id"]
        .as_str()
        .unwrap()
        .to_owned();

    let mut app_names = Vec::new();
    for title in ["Board", "Report"] {
        let dir = root.join(title.to_lowercase());
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("index.html"), "<!doctype html><title>test</title>").unwrap();
        let added = owner
            .call(
                shellboy::protocol::Command::ArtifactAdd(ArtifactAddArgs {
                    thread_id: thread.clone(),
                    uri: app_uri(&dir),
                    title: title.into(),
                    mime: None,
                }),
                None,
                None,
            )
            .await
            .unwrap();
        assert!(added.ok, "Core accepted artifact.add: {added:?}");
        let added = serde_json::to_value(added).unwrap();
        app_names.push(added["result"]["artifact_id"].as_str().unwrap().to_owned());
    }
    let listing = state.apps.list(Some(&thread), None).await.unwrap();
    for name in &app_names {
        assert!(
            listing["apps"]
                .as_array()
                .unwrap()
                .iter()
                .any(|app| app["name"] == name.as_str()),
            "registered app {name} missing: {listing}"
        );
    }

    let ready = crate::common::hang::guard("the service fixture readiness signal", async {
        let (mut stream, _) = ready_rx
            .accept()
            .await
            .expect("accept service readiness signal");
        let mut signal = [0; 5];
        tokio::io::AsyncReadExt::read_exact(&mut stream, &mut signal)
            .await
            .expect("read service readiness signal");
        signal
    })
    .await;
    assert_eq!(&ready, b"ready", "service readiness channel payload");

    for name in &app_names {
        let result = state
            .apps
            .call(
                name,
                "call",
                json!({"service_name":"tracker","path":"/issues"}),
            )
            .await;
        assert_eq!(result["ok"], true, "{name}: {result}");
        assert_eq!(
            result["result"]["body"]["issues"],
            json!(["one"]),
            "{name}: {result}"
        );
    }
    let stopped = client
        .call("service.stop", json!({"service_id":service_id}))
        .await;
    assert_eq!(
        stopped["response"]["ok"], true,
        "Core accepted service.stop: {stopped}"
    );
    for name in &app_names {
        let result = state
            .apps
            .call(
                name,
                "call",
                json!({"service_name":"tracker","path":"/issues"}),
            )
            .await;
        assert_eq!(result["error"]["code"], "backend_down", "{name}: {result}");
    }
    drop(client);
    cancel.cancel();
    stop_owner(&bin, &data, serve).await;
    let _ = std::fs::remove_dir_all(&root);
}

#[tokio::test]
async fn fixture_admission_matches_the_pinned_owner() {
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("SHELLBOY_BIN required"));
    let root = temp_root();
    let data = root.join("data");
    let serve = start_owner(&bin, &root, &data).await;
    let owner = Arc::new(IpcOwner::new(data.clone()));

    // Import a selected path instead of sending messages: a live Turn adds
    // runtime nodes as well as the user and assistant messages.
    use sha2::{Digest, Sha256};
    use shellboy::protocol::{PROTOCOL_VERSION, ThreadImportArgs};
    let mut document = format!(
        "{}\n",
        json!({
            "type":"header", "format":"shellboy-thread-export", "version":1,
            "core_protocol":PROTOCOL_VERSION, "thread":{"thread_id":"fixture-source"}
        })
    );
    for ordinal in 0..4 {
        let link = |i| json!({"id":format!("row-{i}"),"scope":"internal"});
        let record = json!({
            "type":"node", "role":"current", "owner_thread_id":"fixture-source",
            "node":{
                "id":format!("row-{ordinal}"), "order":ordinal+1, "current_ordinal":ordinal,
                "payload_json":json!({"role":"user","content":[{"type":"input_text","text":format!("fixture row {ordinal}")}]}).to_string(),
                "provenance":{"kind":"message","created_at":"2026-11-28T00:00:00Z","source_revision":1}
            },
            "relations":{
                "previous":(ordinal > 0).then(|| link(ordinal-1)).into_iter().collect::<Vec<_>>(),
                "next":(ordinal < 3).then(|| link(ordinal+1)).into_iter().collect::<Vec<_>>(),
                "replacement_groups":[], "replaced_by":[]
            }
        });
        document.push_str(&format!("{record}\n"));
    }
    let hash: String = Sha256::digest(document.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    document.push_str(&format!(
        "{}\n",
        json!({"type":"trailer","lines":5,"sha256":hash})
    ));
    let imported = owner
        .call(
            CoreCommand::ThreadImport(ThreadImportArgs { document }),
            None,
            None,
        )
        .await
        .unwrap();
    assert!(imported.ok, "four-row fixture import: {imported:#?}");
    let imported = imported.result.unwrap();
    let thread = imported["thread_id"].as_str().unwrap();
    let (addr, state, cancel) = start(owner.clone(), true).await;
    let cookie = login(addr, &state).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut client = Client { ws, next: 0 };
    next_t(&mut client.ws, "hello").await;
    let history = client
        .ok(
            "history.window",
            json!({"thread_id":thread,"before":3,"after":0}),
        )
        .await;
    assert_eq!(history["total"], 4, "four-row #154 canary: {history}");
    let node = history["items"][0]["node_id"].as_str().unwrap();
    let cases: Vec<Value> =
        serde_json::from_str(include_str!("../web/data/test/owner-limit-cases.json")).unwrap();
    for case in cases {
        let command = case["command"].as_str().unwrap();
        let name = case["name"].as_str().unwrap();
        let mut args = case["args"].as_object().unwrap().clone();
        for value in args.values_mut() {
            match value.as_str() {
                Some("$thread") => *value = json!(thread),
                Some("$node") => *value = json!(node),
                _ => {}
            }
        }
        let ids = &case["ids"];
        if let Some(field) = ids["field"].as_str() {
            let count = ids["count"].as_u64().unwrap();
            let first = match ids["first"].as_str().unwrap() {
                "$thread" => thread,
                "$node" => node,
                other => panic!("unexpected fixture identity: {other}"),
            };
            let mut list = vec![json!(first)];
            list.extend((1..count).map(|i| json!(format!("missing-{i}"))));
            args.insert(field.into(), Value::Array(list));
        }
        let accepted = client.ok(command, json!(args)).await;
        use shellboy::protocol::{HistoryNodeAvailability, HistoryReadResult};
        use shellboy_protocol::history_reply::HistoryWindow;
        use shellboy_protocol::thread_reply::ThreadListPage;
        if command == "history.window" {
            let window: HistoryWindow = serde_json::from_value(accepted).unwrap();
            assert_eq!(window.total, 4, "{name}");
            assert_eq!(window.items.len(), 4, "{name}");
            if args.get("include_observation") == Some(&Value::Bool(true)) {
                let pending = window.observation.expect("observed window").pending;
                assert_eq!((pending.total, pending.total_exact), (0, true), "{name}");
            } else {
                assert!(window.observation.is_none(), "{name}");
            }
        } else if ids["field"] == "thread_ids" {
            let page: ThreadListPage = serde_json::from_value(accepted).unwrap();
            assert_eq!(page.items.len(), 1, "missing IDs are omitted");
            assert_eq!(page.items[0].thread_id, thread);
            assert!(page.next_cursor.is_none(), "exact selection does not page");
        } else if ids["field"] == "node_ids" {
            let HistoryReadResult::Selection(selection) = serde_json::from_value(accepted).unwrap()
            else {
                panic!("expected typed exact selection");
            };
            assert_eq!(selection.items.len(), 200);
            assert_eq!(selection.items[0].node_id, node);
            assert_eq!(
                selection.items[0].availability,
                HistoryNodeAvailability::Available
            );
            for item in &selection.items[1..] {
                assert_eq!(item.availability, HistoryNodeAvailability::Tombstoned);
                assert!(item.source_revision.is_none());
            }
        } else if args.get("limit_bytes").and_then(Value::as_u64) == Some(1) {
            let HistoryReadResult::Body(body) = serde_json::from_value(accepted).unwrap() else {
                panic!("expected typed body page");
            };
            assert_eq!(body.node_id, node);
            assert_eq!(body.text.len(), 1);
            assert!(
                body.next_cursor.is_some(),
                "truncated body must be continuable"
            );
        }
        if let Some(field) = ids["field"].as_str() {
            let count = ids["count"].as_u64().unwrap();
            args.get_mut(field)
                .unwrap()
                .as_array_mut()
                .unwrap()
                .push(json!(format!("missing-{count}")));
        }
        args.extend(case["one_over"].as_object().unwrap().clone());
        let refusal = client.call(command, json!(args)).await;
        let code = refusal
            .pointer("/response/error/code")
            .or_else(|| refusal.pointer("/error/owner_error/code"));
        assert_eq!(code, Some(&case["code"]), "{name}: {refusal}");
    }

    // An oversized native envelope fails before the operation runs, not as a Response refusal.
    use shellboy::protocol::{ErrorCode, MAX_FRAME_BYTES, Request};
    let epoch = owner
        .call_with_welcome(
            serde_json::from_value(json!({"command":"events.wait","args":{"timeout_ms":0}}))
                .unwrap(),
            None,
            None,
        )
        .await
        .unwrap()
        .0
        .operation_epoch;
    let op = format!("{epoch}:{}", uuid::Uuid::new_v4());
    let wait = |thread_id: String| -> CoreCommand {
        serde_json::from_value(
            json!({"command":"events.wait","args":{"timeout_ms":0,"thread_ids":[thread_id]}}),
        )
        .unwrap()
    };
    let base = Request::new(op.clone(), wait(String::new()));
    let payload = MAX_FRAME_BYTES - serde_json::to_vec(&base).unwrap().len();
    let mut padding = "\u{e9}".to_string() + &"a".repeat(payload - 2);
    let (fixture, events_tx) = mock(|_| None);
    events_tx
        .send(events("fixture", "baseline", 1, &[], false))
        .unwrap();
    for over in [false, true] {
        if over {
            padding.push('a');
        }
        let command = wait(padding.clone());
        let real = owner
            .call_with_welcome(command.clone(), Some(op.clone()), None)
            .await;
        let fake = crate::common::hang::guard(
            "the mock event frame",
            fixture.call_with_welcome(command, Some(op.clone()), None),
        )
        .await;
        if over {
            assert_eq!(
                real.err().expect("native owner oversized frame").code,
                ErrorCode::InputLimit
            );
            assert_eq!(
                fake.err().expect("mock oversized frame").code,
                ErrorCode::InputLimit
            );
        } else {
            assert!(real.unwrap().1.ok);
            assert!(fake.unwrap().1.ok);
        }
    }
    assert_eq!(fixture.event_args.lock().unwrap().len(), 1);

    let origin = shellboy::protocol::Origin {
        instance_id: "fixture".into(),
        thread_id: "fixture-thread".into(),
        run_id: "fixture-run".into(),
        turn_id: "fixture-turn".into(),
        execution_id: "fixture-execution".into(),
        token: "fixture-token".into(),
    };
    // This request fits without provenance; its complete native envelope does not.
    padding.pop();
    let failure = crate::common::hang::guard(
        "the mock origin frame",
        fixture.call_with_welcome(wait(padding), Some(op.clone()), Some(origin)),
    )
    .await
    .err()
    .expect("origin bytes must count toward the limit");
    assert_eq!(failure.code, ErrorCode::InputLimit);
    assert_eq!(fixture.event_args.lock().unwrap().len(), 1);

    let mut oversized = events("fixture", "baseline", 1, &[], false).unwrap();
    oversized.0.capabilities = vec!["a".repeat(MAX_FRAME_BYTES)];
    events_tx.send(Ok(oversized)).unwrap();
    let error = fixture
        .call_with_welcome(wait("fixture".into()), Some(op), None)
        .await
        .err()
        .expect("oversized Welcome must fail at the framing boundary");
    assert_eq!(error.code, ErrorCode::InputLimit);
    drop(client);
    cancel.cancel();
    stop_owner(&bin, &data, serve).await;
}

#[cfg(feature = "next-shellboy")]
#[tokio::test]
async fn managed_png_composer_commands_reach_the_pinned_owner() {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("explicit owner binary"));
    let root = temp_root();
    let data = root.join("data");
    let serve = start_owner(&bin, &root, &data).await;
    let owner = IpcOwner::new(data.clone());
    let call = |name: &str, args| {
        let command: CoreCommand =
            serde_json::from_value(json!({"command":name,"args":args})).unwrap();
        assert_ne!(
            shellboy_studio::allowlist::access(&command),
            shellboy_studio::allowlist::Access::Denied
        );
        let owner = &owner;
        let instance = &serve.instance;
        async move {
            let reply = owner
                .call_selected(instance, command, None, None)
                .await
                .unwrap();
            assert!(reply.ok, "{reply:?}");
            reply.result.unwrap()
        }
    };
    let thread = call("thread.create", json!({})).await["thread_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let draft_id = uuid::Uuid::new_v4().to_string();
    let transfer = |action| {
        call(
            "draft.image",
            json!({"instance_id":serve.instance,"draft_id":draft_id,"action":action}),
        )
    };
    let base64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP476DwHwAGAAJfNM1AwAAAAABJRU5ErkJggg==";
    let png = STANDARD.decode(base64).unwrap();
    let begin = transfer(json!({"type":"begin","encoded_bytes":png.len()})).await;
    let upload = begin["upload_id"].as_str().unwrap();
    assert_eq!(
        transfer(json!({"type":"append","upload_id":upload,"offset":0,"base64":base64})).await["received_bytes"],
        png.len()
    );
    let commit = transfer(json!({"type":"commit","upload_id":upload})).await;
    let image = &commit["attachment"];
    let path = Path::new(image["path"].as_str().unwrap());
    assert_eq!(std::fs::read(path).unwrap(), png);
    let submit = call("draft.submit", json!({"thread_id":thread,"create":{},"deliver":"next","draft":{
        "draft_id":draft_id,"revision":0,"text":"PNG\u{fffc}","cursor":6,
        "attachments":[{"id":image["id"],"kind":"image","state":"ready","position":3}],"folds":[],"literal_paste":false
    }})).await;
    let listed = call("attachment.list", json!({"thread_id":thread,"limit":50})).await;
    let [saved] = listed["items"].as_array().unwrap().as_slice() else {
        panic!("expected one saved image: {listed}");
    };
    assert_eq!(saved["source_node_id"], submit["message_id"]);
    assert_eq!(saved["kind"], "image");
    assert_eq!(saved["managed"], true);
    assert_eq!(saved["path"], image["path"]);
    // #521: the message saves the image under a new attachment ID; the file keeps its
    // managed_file ID. History names the attachment ID (Core protocol 87), so the browser
    // previews that ID and the bridge must resolve the file through Core's exact row.
    let attachment = saved["attachment_id"].as_str().unwrap();
    assert_ne!(attachment, image["id"].as_str().unwrap());
    let png_bytes = saved_image(&serve.instance, &data, &thread, attachment).await;
    assert_eq!(png_bytes, png);
    // #623: a model attaches a file where it is (`shellboy attachment add --path`). Core's row
    // is not managed and keeps that path; the bridge shows the image from the row.
    let attached = root.join("model work").join("chart.png");
    std::fs::create_dir_all(attached.parent().unwrap()).unwrap();
    std::fs::write(&attached, &png).unwrap();
    call(
        "attachment.add",
        json!({"thread_id":thread,"paths":[attached],"kind":"image"}),
    )
    .await;
    let listed = call("attachment.list", json!({"thread_id":thread,"limit":50})).await;
    let added = listed["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["managed"] == false)
        .unwrap_or_else(|| panic!("expected the attached file: {listed}"));
    assert_eq!(added["kind"], "image");
    let added = added["attachment_id"].as_str().unwrap();
    assert_eq!(
        saved_image(&serve.instance, &data, &thread, added).await,
        png
    );
    stop_owner(&bin, &data, serve).await;
    std::fs::remove_dir_all(root).unwrap();
}

/// The bridge's saved-image route, against the real owner and data dir. No desktop launcher:
/// the route is allowed where a Markdown image is (#623).
#[cfg(feature = "next-shellboy")]
async fn saved_image(instance: &str, data: &Path, thread: &str, attachment: &str) -> Vec<u8> {
    use axum::{
        body::Body,
        http::{Request, StatusCode, header},
    };
    use shellboy_studio::{
        auth::Auth,
        envelope::{OwnerEvent, OwnerState},
        hub::{self, EventUpdate, Hub},
        server::{ServerConfig, Shared, router},
    };
    use tower::ServiceExt;
    const HOST: &str = "127.0.0.1:8751";
    let status = IpcOwner::new(data.to_owned())
        .call(CoreCommand::Status(Default::default()), None, None)
        .await
        .unwrap()
        .result
        .unwrap();
    let epoch = status["operation_epoch"].as_str().unwrap().to_owned();
    let mut selected = hub::connected(
        Some(instance.into()),
        shellboy::protocol::PROTOCOL_VERSION,
        None,
    );
    let OwnerState::Connected { info } = &mut selected else {
        unreachable!()
    };
    info.operation_epoch = Some(epoch.clone());
    let hub = Hub::new();
    hub.apply_events(
        Some((selected, OwnerEvent::Connected)),
        [],
        None,
        vec![],
        EventUpdate::default(),
    );
    let state = Shared::new(
        Arc::new(IpcOwner::new(data.to_owned())),
        hub,
        Auth::new("ab".repeat(32)),
        ServerConfig {
            listen: HOST.parse().unwrap(),
            extra_hosts: Vec::new(),
            debug: false,
            data_dir: data.to_owned(),
            config_dir: data.with_file_name("studio-config"),
        },
    );
    let cancel = state.cancel.clone();
    let token = state.auth.token().to_owned();
    let app = router(state);
    let login = app
        .clone()
        .oneshot(
            Request::post("/auth")
                .header(header::HOST, HOST)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(json!({"token": token}).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(login.status(), StatusCode::NO_CONTENT);
    let cookie = login.headers()[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_owned();
    let response = app
        .oneshot(
            Request::get(format!(
                "/attachment-image/{instance}/{epoch}/{thread}/{attachment}"
            ))
            .header(header::HOST, HOST)
            .header(header::COOKIE, cookie)
            .body(Body::empty())
            .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK, "saved image");
    assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
    let bytes = axum::body::to_bytes(response.into_body(), 1 << 20)
        .await
        .unwrap()
        .to_vec();
    cancel.cancel();
    bytes
}

#[tokio::test]
async fn core_machine_picker_registers_a_real_file_without_copying() {
    let bin = PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("SHELLBOY_BIN"));
    let root = temp_root();
    let data = root.join("data");
    let file = root.join("picker-witness.md");
    std::fs::write(&file, "owned by the fixture").unwrap();
    let provider = mock_provider().await;
    let serve = start_owner_with(&bin, &root, &data, &provider).await;
    let picker =
        PathBuf::from(std::env::var_os("SHELLBOY_PICKER_TEST_BIN").expect("exact Services picker"));
    let suffix = std::env::consts::EXE_SUFFIX;
    let studio_bin = root
        .join("standalone")
        .join(format!("shellboy-studio{suffix}"));
    let picker_bin = studio_bin.with_file_name(format!("shellboy-path-picker{suffix}"));
    std::fs::create_dir(studio_bin.parent().unwrap()).unwrap();
    std::fs::copy(env!("CARGO_BIN_EXE_shellboy-studio"), &studio_bin).unwrap();
    std::fs::copy(&picker, &picker_bin).unwrap();
    let (mut studio, addr) = start_studio_binary(&root, &studio_bin).await;
    let token = std::fs::read_to_string(root.join("studio-config/token")).unwrap();
    let cookie = login_with_token(addr, &token).await;
    let mut request = format!("ws://{addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert("origin", format!("http://{addr}").parse().unwrap());
    request
        .headers_mut()
        .insert("cookie", cookie.parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut client = Client { ws, next: 0 };
    let hello = next_t(&mut client.ws, "hello").await;
    assert_eq!(hello["path_browse"], "available");
    let connected = connected_owner_frame(&mut client.ws, hello).await;
    let instance = connected["info"]["instance_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let thread = client.ok("thread.create", json!({"cwd": root})).await["thread_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let denied = client
        .call(
            "bridge.path_browse",
            json!({"instance_id":"retired", "path":root, "hidden":false}),
        )
        .await;
    assert_eq!(denied["error"]["code"], "not_allowed");
    let listing = client
        .ok(
            "bridge.path_browse",
            json!({"instance_id":instance, "path":root, "hidden":false}),
        )
        .await;
    let choice = listing["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["name"] == "picker-witness.md")
        .unwrap();
    assert_eq!(choice["folder"], false);
    let canonical = file.canonicalize().unwrap();
    assert_eq!(choice["path"], canonical.to_str().unwrap());
    let kind = serde_json::to_value(shellboy::attachments::infer_kind(&canonical)).unwrap();
    assert_eq!(choice["kind"], kind);
    assert_eq!(listing["listing_status"], "complete");
    let exact = client
        .ok(
            "bridge.path_browse",
            json!({"instance_id":instance, "path":file, "hidden":false}),
        )
        .await;
    assert_eq!(exact["file"], *choice);
    let unavailable = client
        .call(
            "bridge.path_browse",
            json!({"instance_id":instance, "path":root.join("missing"), "hidden":false}),
        )
        .await;
    assert_eq!(unavailable["error"]["code"], "path_unavailable");
    let args = json!({"thread_id":thread, "paths":[choice["path"]], "kind":"file"});
    let operation = format!(
        "{}:{}",
        connected["info"]["operation_epoch"].as_str().unwrap(),
        uuid::Uuid::new_v4()
    );
    let (receipt, _) = client
        .call_for_owner(
            "attachment.add",
            args.clone(),
            Some(&instance),
            Some(&operation),
        )
        .await;
    assert_eq!(receipt["response"]["ok"], true, "{receipt}");
    let (replayed, _) = client
        .call_for_owner("attachment.add", args, Some(&instance), Some(&operation))
        .await;
    assert_eq!(
        replayed["response"]["result"], receipt["response"]["result"],
        "{replayed}"
    );
    let id = receipt["response"]["result"][0]["attachment_id"]
        .as_str()
        .unwrap();
    let listed = client
        .ok(
            "attachment.list",
            json!({"thread_id":thread,"attachment_ids":[id],"limit":1}),
        )
        .await;
    assert_eq!(listed["items"][0]["path"], choice["path"], "{listed}");
    assert_eq!(listed["items"][0]["managed"], false, "{listed}");
    assert_eq!(
        std::fs::read_to_string(&file).unwrap(),
        "owned by the fixture"
    );
    std::fs::rename(&picker_bin, picker_bin.with_extension("held")).unwrap();
    let missing = client
        .call(
            "bridge.path_browse",
            json!({"instance_id":instance, "path":root, "hidden":false}),
        )
        .await;
    assert_eq!(missing["error"]["code"], "io_failed");
    drop(client);
    studio.kill().await.unwrap();

    stop_owner(&bin, &data, serve).await;
    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn enrolled_read_is_session_scoped_and_revocable_between_disposable_pairs() {
    use axum::http::{StatusCode, header};
    use shellboy_studio::{
        auth::Auth,
        hub::Hub,
        server::{ServerConfig, Shared, serve},
    };
    use tokio_util::sync::CancellationToken;

    struct Scratch(PathBuf);
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    async fn login(http: &reqwest::Client, origin: &str, token: &str) -> String {
        let reply = http
            .post(format!("{origin}/auth"))
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::ORIGIN, origin)
            .body(json!({"token": token}).to_string())
            .send()
            .await
            .unwrap();
        assert_eq!(reply.status(), StatusCode::NO_CONTENT);
        reply.headers()[header::SET_COOKIE]
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap()
            .to_owned()
    }

    async fn submit(
        http: &reqwest::Client,
        origin: &str,
        route: &str,
        cookie: Option<&str>,
        body: Value,
    ) -> reqwest::Response {
        let mut request = http
            .post(format!("{origin}/enrolled-read/{route}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(body.to_string());
        if let Some(cookie) = cookie {
            request = request
                .header(header::COOKIE, cookie)
                .header(header::ORIGIN, origin);
        }
        request.send().await.unwrap()
    }

    async fn value(reply: reqwest::Response) -> Value {
        assert_eq!(reply.status(), StatusCode::OK);
        serde_json::from_slice(&reply.bytes().await.unwrap()).unwrap()
    }

    async fn a_threads(client: &mut Client) -> Vec<String> {
        client.ok("thread.list", json!({})).await["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row["thread_id"].as_str().unwrap().to_owned())
            .collect()
    }

    let bin =
        PathBuf::from(std::env::var_os("SHELLBOY_BIN").expect("explicit pinned owner binary"));
    let roots = [Scratch(temp_root()), Scratch(temp_root())];
    let a_data = roots[0].0.join("data");
    let b_data = roots[1].0.join("data");
    let a_core = start_owner(&bin, &roots[0].0, &a_data).await;
    let b_core = start_owner(&bin, &roots[1].0, &b_data).await;
    let a_owner = Arc::new(IpcOwner::new(a_data.clone()));
    let b_owner = Arc::new(IpcOwner::new(b_data.clone()));
    let mut ids = Vec::new();
    for (owner, root) in [(&a_owner, &roots[0].0), (&b_owner, &roots[1].0)] {
        let reply = owner
            .call(
                CoreCommand::ThreadCreate(serde_json::from_value(json!({"cwd": root})).unwrap()),
                None,
                None,
            )
            .await
            .unwrap();
        ids.push(
            reply.result.unwrap()["thread_id"]
                .as_str()
                .unwrap()
                .to_owned(),
        );
    }
    assert_ne!(ids[0], ids[1]);
    let a_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let b_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let a_addr = a_listener.local_addr().unwrap();
    let b_addr = b_listener.local_addr().unwrap();
    let a = format!("http://{a_addr}");
    let b = format!("http://{b_addr}");
    let cancel = CancellationToken::new();
    let a_token = "ab".repeat(32);
    let b_token = "cd".repeat(32);
    let config = |listen, data_dir: PathBuf, root: &Path| ServerConfig {
        listen,
        data_dir,
        config_dir: root.join("studio"),
        extra_hosts: vec![],
        debug: false,
    };
    let mut a_state = Shared::with_cancel(
        a_owner,
        Hub::new(),
        Auth::new(a_token.clone()),
        config(a_addr, a_data.clone(), &roots[0].0),
        cancel.clone(),
    );
    let mut b_state = Shared::with_cancel(
        b_owner,
        Hub::new(),
        Auth::new(b_token.clone()),
        config(b_addr, b_data.clone(), &roots[1].0),
        cancel.clone(),
    );
    Arc::get_mut(&mut a_state)
        .unwrap()
        .configure_enrolled_read(false, Some(&b))
        .unwrap();
    Arc::get_mut(&mut b_state)
        .unwrap()
        .configure_enrolled_read(true, None)
        .unwrap();
    let a_server = tokio::spawn(serve(a_listener, a_state, fast_poll(), cancel.clone()));
    let b_server = tokio::spawn(serve(b_listener, b_state, fast_poll(), cancel.clone()));
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let a_cookie = login(&http, &a, &a_token).await;
    let another_a_cookie = login(&http, &a, &a_token).await;
    let b_cookie = login(&http, &b, &b_token).await;
    let mut request = format!("ws://{a_addr}/ws").into_client_request().unwrap();
    request
        .headers_mut()
        .insert(header::ORIGIN, a.parse().unwrap());
    request
        .headers_mut()
        .insert(header::COOKIE, a_cookie.parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(request).await.unwrap();
    let mut local = Client { ws, next: 0 };
    assert_eq!(a_threads(&mut local).await, [ids[0].clone()]);

    assert_eq!(
        submit(&http, &b, "issue", None, json!({})).await.status(),
        StatusCode::UNAUTHORIZED
    );
    let code = value(submit(&http, &b, "issue", Some(&b_cookie), json!({})).await).await;
    assert_eq!(
        submit(&http, &b, "redeem", Some(&b_cookie), code.clone())
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
    let connected = submit(&http, &a, "connect", Some(&a_cookie), code.clone()).await;
    assert_eq!(connected.status(), StatusCode::NO_CONTENT);
    assert!(connected.bytes().await.unwrap().is_empty());
    assert_eq!(
        submit(&http, &b, "redeem", None, code).await.status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        submit(&http, &b, "page", None, json!({})).await.status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        submit(&http, &a, "thread-list", None, json!({}))
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        submit(
            &http,
            &a,
            "thread-list",
            Some(&a_cookie),
            json!({"url":"http://127.0.0.1:9"})
        )
        .await
        .status(),
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let other =
        value(submit(&http, &a, "thread-list", Some(&another_a_cookie), json!({})).await).await;
    assert_eq!(other, json!({"state":"sign_in_needed", "owner":b}));

    let remote = value(submit(&http, &a, "thread-list", Some(&a_cookie), json!({})).await).await;
    assert_eq!(remote["state"], "ready");
    assert_eq!(remote["owner"], b);
    assert_eq!(remote["page"]["limit"], 50);
    let remote_ids: Vec<_> = remote["page"]["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| &row["thread_id"])
        .collect();
    assert_eq!(remote_ids, [&json!(ids[1])]);
    assert!(remote.get("bearer").is_none());

    assert_eq!(
        submit(&http, &b, "revoke", Some(&b_cookie), json!({}))
            .await
            .status(),
        StatusCode::NO_CONTENT
    );
    let remote = value(submit(&http, &a, "thread-list", Some(&a_cookie), json!({})).await).await;
    assert_eq!(remote, json!({"state":"sign_in_needed", "owner":b}));
    assert_eq!(a_threads(&mut local).await, [ids[0].clone()]);

    local.ws.close(None).await.unwrap();
    drop(local);
    cancel.cancel();
    for server in [a_server, b_server] {
        server.await.unwrap().unwrap();
    }
    stop_owner(&bin, &a_data, a_core).await;
    stop_owner(&bin, &b_data, b_core).await;
}
