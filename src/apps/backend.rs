//! `shellboy.call(serviceName, path, body)`: resolve a named service of the app's owning Thread
//! through Core, then forward one HTTP request with its current token. No retry or polling: failures
//! are returned to the page.
use super::host::{ApiFail, MAX_DATA, WAIT};
use serde_json::{Value, json};
use shellboy::protocol::ServiceEndpoint;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

fn visible(text: &str) -> bool {
    !text.is_empty() && text.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

pub(super) fn endpoint_error(error: Value) -> ApiFail {
    let reason = error["details"]["reason"].as_str().unwrap_or_default();
    match reason {
        "service_not_found" => ("no_backend", "The named service does not exist".to_owned()),
        "service_not_running" | "service_endpoint_unavailable" => (
            "backend_down",
            "The named service is not running or has not published its endpoint".to_owned(),
        ),
        _ => (
            "backend_failed",
            error["message"]
                .as_str()
                .unwrap_or("Core could not resolve the named service")
                .to_owned(),
        ),
    }
}

pub(super) struct PreparedCall {
    path: String,
    body: Vec<u8>,
}

/// Validate user-controlled request data before service resolution can fail.
pub(super) fn prepare(args: &Value) -> Result<PreparedCall, ApiFail> {
    let path = args.get("path").and_then(Value::as_str).unwrap_or_default();
    if !path.starts_with('/') || path.starts_with("//") || path.contains('#') || !visible(path) {
        return Err((
            "invalid_path",
            "path must start with / and hold only printable characters, without #".to_owned(),
        ));
    }
    let body = match args.get("body") {
        None | Some(Value::Null) => Vec::new(),
        Some(value) => serde_json::to_vec(value).map_err(|e| ("invalid_args", e.to_string()))?,
    };
    if body.len() > MAX_DATA {
        return Err(("too_large", "The request body is over 8 MiB".to_owned()));
    }
    Ok(PreparedCall {
        path: path.to_owned(),
        body,
    })
}

/// Forward one validated request to the exact endpoint returned by Core.
pub(super) async fn call(
    endpoint: ServiceEndpoint,
    prepared: PreparedCall,
) -> Result<Value, ApiFail> {
    if endpoint.port == 0 || !visible(&endpoint.token) {
        return Err((
            "backend_failed",
            "Core returned an invalid service endpoint".to_owned(),
        ));
    }
    let mut request = format!(
        "POST {} HTTP/1.0\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\nConnection: close\r\nContent-Length: {}\r\n",
        prepared.path,
        endpoint.port,
        endpoint.token,
        prepared.body.len()
    );
    if !prepared.body.is_empty() {
        request.push_str("Content-Type: application/json\r\n");
    }
    request.push_str("\r\n");
    let exchange = async {
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", endpoint.port))
            .await
            .map_err(|e| ("backend_down", format!("The backend does not answer: {e}")))?;
        let io = |e: std::io::Error| ("backend_failed", format!("The backend failed: {e}"));
        stream.write_all(request.as_bytes()).await.map_err(io)?;
        stream.write_all(&prepared.body).await.map_err(io)?;
        read_response(stream).await
    };
    let (raw, split) = match tokio::time::timeout(WAIT, exchange).await {
        Ok(done) => done?,
        Err(_) => {
            return Err((
                "backend_timeout",
                "The backend did not answer in time".to_owned(),
            ));
        }
    };
    let head = String::from_utf8_lossy(&raw[..split]).into_owned();
    let status: u16 = head
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|s| s.parse().ok())
        .ok_or_else(bad_http)?;
    if status == 401 || status == 403 {
        return Err((
            "backend_refused",
            format!("The backend refused the token ({status}); its service may have restarted"),
        ));
    }
    let payload = &raw[split + 4..];
    let json = head.lines().skip(1).any(|l| {
        l.to_ascii_lowercase().starts_with("content-type:")
            && l.to_ascii_lowercase().contains("json")
    });
    let body = match json.then(|| serde_json::from_slice::<Value>(payload)) {
        Some(Ok(value)) => value,
        _ => Value::String(String::from_utf8_lossy(payload).into_owned()),
    };
    Ok(json!({"status": status, "body": body}))
}

fn bad_http() -> ApiFail {
    (
        "backend_failed",
        "The backend did not answer with HTTP".to_owned(),
    )
}

async fn read_response(stream: tokio::net::TcpStream) -> Result<(Vec<u8>, usize), ApiFail> {
    let io = |e: std::io::Error| ("backend_failed", format!("The backend failed: {e}"));
    let too_large = || ("too_large", "The response is over 8 MiB".to_owned());
    let mut reader = BufReader::new(stream.take(MAX_DATA as u64 + 1));
    let mut raw = Vec::new();
    while !raw.ends_with(b"\r\n\r\n") {
        let count = reader.read_until(b'\n', &mut raw).await.map_err(io)?;
        if raw.len() > MAX_DATA {
            return Err(too_large());
        }
        if count == 0 {
            return Err(bad_http());
        }
    }
    let split = raw.len() - 4;
    let mut length = None;
    for (name, value) in String::from_utf8_lossy(&raw[..split])
        .lines()
        .skip(1)
        .filter_map(|line| line.split_once(':'))
    {
        // App backends use plain HTTP/1.0; transfer coding cannot authorize either body mode.
        if name.trim().eq_ignore_ascii_case("transfer-encoding") {
            return Err((
                "backend_failed",
                "The backend used unsupported transfer encoding".to_owned(),
            ));
        }
        if name.eq_ignore_ascii_case("content-length") {
            let value = value.trim();
            if !value.bytes().all(|byte| byte.is_ascii_digit()) {
                return Err(bad_http());
            }
            let next = value.parse::<usize>().map_err(|_| bad_http())?;
            if length
                .replace(next)
                .is_some_and(|previous| previous != next)
            {
                return Err(bad_http());
            }
        }
    }
    if let Some(length) = length {
        let start = raw.len();
        if length > MAX_DATA - start {
            return Err(too_large());
        }
        // With framing, the full body is sufficient; do not read the socket's closing status.
        raw.resize(start + length, 0);
        reader.read_exact(&mut raw[start..]).await.map_err(io)?;
    } else {
        reader.read_to_end(&mut raw).await.map_err(io)?;
        if raw.len() > MAX_DATA {
            return Err(too_large());
        }
    }
    Ok((raw, split))
}
