//! Studio's bounded, directory-relative file reads.
use crate::{
    home_contract::{MAX_PROFILE_BYTES, Refusal},
    owner::Owner,
    page_reads::PAGE_READ,
    server::{AppState, authorized},
};
use axum::{
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use sha2::{Digest, Sha256};
use std::{
    io::{self, Read},
    path::Path,
};
use tokio::{sync::OwnedSemaphorePermit, time::Instant};

mod directory;
pub(crate) use directory::Directory;

#[derive(Clone, Copy)]
pub(crate) enum Kind {
    Layout,
    Home,
    Keys,
}

impl Kind {
    pub(crate) fn limit(self) -> usize {
        match self {
            Self::Layout => 32 * 1024,
            Self::Home => MAX_PROFILE_BYTES,
            Self::Keys => 4096,
        }
    }

    fn directory(self) -> &'static str {
        match self {
            Self::Layout => "layouts",
            Self::Home => "homes",
            Self::Keys => "keys",
        }
    }
}

pub(crate) fn slug(id: &str) -> bool {
    let first = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    (1..=32).contains(&id.len())
        && id.as_bytes().first().copied().is_some_and(first)
        && id.bytes().all(|c| first(c) || c == b'-')
}

pub(crate) fn read(dir: &Directory, name: &str, limit: usize) -> Result<Vec<u8>, Refusal> {
    let file = dir.file(name).map_err(|error| match error.kind() {
        io::ErrorKind::NotFound => Refusal::Missing,
        _ => Refusal::InvalidFormat,
    })?;
    let mut bytes = Vec::new();
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Refusal::InvalidFormat)?;
    if bytes.len() > limit {
        return Err(Refusal::TooLarge);
    }
    Ok(bytes)
}

pub(crate) fn revision(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub(crate) fn selected(data: &Path, id: &str, kind: Kind) -> Result<Vec<u8>, Refusal> {
    let dir = Directory::open(data, kind)
        .map_err(|_| Refusal::Unavailable)?
        .ok_or(Refusal::Missing)?;
    read(&dir, &format!("{id}.json"), kind.limit())
}

/// A page's own load of a Studio file (a layout or Home): signed in and well named, it waits for a
/// shared permit as every file a page loads by itself does (Studio issue 728).
pub(crate) async fn authorized_permit<O: Owner>(
    state: &AppState<O>,
    headers: &HeaderMap,
    id: Option<&str>,
) -> Result<OwnedSemaphorePermit, Refusal> {
    if !authorized(state, headers) {
        return Err(Refusal::Unauthorized);
    }
    if id.is_some_and(|id| !slug(id)) {
        return Err(Refusal::InvalidSlug);
    }
    state
        .page_reads
        .permit(Instant::now() + PAGE_READ)
        .await
        .map_err(|status| match status {
            StatusCode::GATEWAY_TIMEOUT => Refusal::TimedOut,
            _ => Refusal::Unavailable,
        })
}

pub(crate) async fn proposal<O: Owner>(
    state: &AppState<O>,
    headers: &HeaderMap,
    id: String,
    kind: Kind,
) -> Result<Response, Refusal> {
    let permit = authorized_permit(state, headers, Some(&id)).await?;
    let data = state.config.data_dir.clone();
    let bytes = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        selected(&data, &id, kind)
    })
    .await
    .map_err(|_| Refusal::Unavailable)??;
    let etag = format!("\"{}\"", revision(&bytes));
    Ok((
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::CONTENT_TYPE, "application/octet-stream"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::ETAG, etag.as_str()),
        ],
        bytes,
    )
        .into_response())
}

pub(crate) fn status(reason: Refusal) -> StatusCode {
    match reason {
        Refusal::Unauthorized => StatusCode::UNAUTHORIZED,
        Refusal::Forbidden => StatusCode::FORBIDDEN,
        Refusal::InvalidSlug => StatusCode::BAD_REQUEST,
        Refusal::Missing => StatusCode::NOT_FOUND,
        Refusal::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
        Refusal::InvalidFormat | Refusal::InvalidDigest | Refusal::InvalidThread => {
            StatusCode::UNPROCESSABLE_ENTITY
        }
        Refusal::Stale | Refusal::OtherDirectory => StatusCode::CONFLICT,
        Refusal::Busy | Refusal::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
        Refusal::TimedOut => StatusCode::GATEWAY_TIMEOUT,
    }
}
