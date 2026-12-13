use serde::{Deserialize, Serialize};
use std::{
    future::Future,
    io,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::{Child, Command},
    sync::OwnedSemaphorePermit,
};
use tokio_util::sync::CancellationToken;

const VERSION: u32 = 1;
const REQUEST_BYTES: usize = 32 * 1024;
const RESPONSE_BYTES: usize = 8 * 1024 * 1024;
const DEADLINE: Duration = Duration::from_secs(5);
const TOOL: &str = if cfg!(windows) {
    "shellboy-path-picker.exe"
} else {
    "shellboy-path-picker"
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Browse {
    pub instance_id: String,
    path: Option<String>,
    hidden: bool,
}

#[derive(Serialize)]
struct Request {
    version: u32,
    path: Option<String>,
    hidden: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Ancestor {
    name: String,
    path: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum ListingStatus {
    Complete,
    Truncated,
    Unavailable,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    name: String,
    path: String,
    folder: bool,
    bytes: Option<u64>,
    modified: Option<u64>,
    #[serde(skip_deserializing)]
    kind: Option<shellboy::protocol::AttachmentKind>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Listing {
    directory: String,
    ancestors: Vec<Ancestor>,
    home: Option<String>,
    file: Option<Entry>,
    entries: Vec<Entry>,
    listing_status: ListingStatus,
}

#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "snake_case", deny_unknown_fields)]
enum Reply {
    Ok {
        version: u32,
        result: Listing,
    },
    Error {
        version: u32,
        code: ErrorCode,
        message: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum ErrorCode {
    InvalidRequest,
    UnsupportedVersion,
    PathUnavailable,
    ResponseTooLarge,
}

pub(crate) enum Failure {
    Path(String),
    Process,
}

fn executable(studio: &Path) -> Option<PathBuf> {
    let bin = studio.parent()?;
    if cfg!(target_os = "macos")
        && bin.ends_with("Contents/MacOS")
        && bin
            .parent()?
            .parent()?
            .extension()
            .is_some_and(|ext| ext == "app")
    {
        return Some(bin.parent()?.join("Resources/bin").join(TOOL));
    }
    Some(bin.join(TOOL))
}

fn decode(bytes: &[u8]) -> Result<serde_json::Value, Failure> {
    match serde_json::from_slice(bytes).map_err(|_| Failure::Process)? {
        Reply::Ok {
            version: VERSION,
            mut result,
        } if result.entries.len() <= 200 => {
            for row in result.entries.iter_mut().chain(result.file.iter_mut()) {
                row.kind = row
                    .bytes
                    .map(|_| shellboy::attachments::infer_kind(Path::new(&row.path)));
            }
            serde_json::to_value(result).map_err(|_| Failure::Process)
        }
        Reply::Error {
            version: VERSION,
            code: ErrorCode::PathUnavailable,
            message,
        } => Err(Failure::Path(message)),
        _ => Err(Failure::Process),
    }
}

pub(crate) async fn browse(
    args: Browse,
    permit: OwnedSemaphorePermit,
) -> Result<serde_json::Value, Failure> {
    let cancel = CancellationToken::new();
    let _cancel_on_drop = cancel.clone().drop_guard();
    // This task owns the permit independently of the WebSocket's abortable reply task.
    tokio::spawn(async move {
        let studio = std::env::current_exe().map_err(|_| Failure::Process)?;
        let tool = executable(&studio)
            .filter(|path| path.is_absolute())
            .ok_or(Failure::Process)?;
        let request = serde_json::to_vec(&Request {
            version: VERSION,
            path: args.path,
            hidden: args.hidden,
        })
        .map_err(|_| Failure::Process)?;
        if request.len() > REQUEST_BYTES {
            return Err(Failure::Path("Enter an absolute path".into()));
        }
        let reply = exchange(&tool, &request, &cancel, DEADLINE, permit)
            .await
            .map_err(|_| Failure::Process)?;
        decode(&reply)
    })
    .await
    .map_err(|_| Failure::Process)?
}

async fn exchange(
    tool: &Path,
    request: &[u8],
    cancel: &CancellationToken,
    deadline: Duration,
    permit: OwnedSemaphorePermit,
) -> io::Result<Vec<u8>> {
    if cancel.is_cancelled() {
        return Err(io::ErrorKind::Interrupted.into());
    }
    let mut command = Command::new(tool);
    command
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let home = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    if let Some(value) = std::env::var_os(home) {
        command.env(home, value);
    }
    #[cfg(windows)]
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    paired_worker(
        &mut command.spawn()?,
        request,
        cancel,
        tokio::time::sleep(deadline),
        permit,
    )
    .await
}

async fn paired_worker(
    child: &mut Child,
    request: &[u8],
    cancel: &CancellationToken,
    deadline: impl Future<Output = ()>,
    _permit: OwnedSemaphorePermit,
) -> io::Result<Vec<u8>> {
    let result = {
        let mut stdin = child.stdin.take().expect("piped stdin");
        let stdout = child.stdout.take().expect("piped stdout");
        let transfer = async {
            let write = async move { stdin.write_all(request).await };
            let read = async move {
                let mut bytes = Vec::new();
                stdout
                    .take((RESPONSE_BYTES + 1) as u64)
                    .read_to_end(&mut bytes)
                    .await?;
                if bytes.len() > RESPONSE_BYTES {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                Ok::<_, io::Error>(bytes)
            };
            let ((), bytes) = tokio::try_join!(write, read)?;
            if !child.wait().await?.success() {
                return Err(io::Error::other("Path picker failed"));
            }
            Ok(bytes)
        };
        tokio::select! {
            biased;
            _ = cancel.cancelled() => Err(io::ErrorKind::Interrupted.into()),
            _ = deadline => Err(io::ErrorKind::TimedOut.into()),
            result = transfer => result,
        }
    };
    if result.is_err()
        && let Err(kill_error) = child.kill().await
    {
        // Exit can race the kill. Even if it fails, do not give back the
        // admission permit until the child has been collected.
        child.wait().await?;
        return Err(kill_error);
    }
    result
}

#[cfg(test)]
#[path = "paired_picker_tests.rs"]
mod tests;
