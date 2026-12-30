//! Owns the single kept Home in a Studio data directory.
use crate::{
    home_contract::{
        MAX_SELECTION_BYTES, Profile, Record, Refusal, STANDARD_REVISION, Selection, Source,
        UNREADABLE_REVISION, Write,
    },
    local_browser::{RequestKind, admit},
    owner::Owner,
    server::{AppState, authorized},
    studio_files::{self, Directory, Kind, revision, slug},
};
use axum::{
    Json,
    body::to_bytes,
    extract::{Path as RoutePath, Request, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::json;
use shellboy::protocol::{Command, ThreadGetArgs};
use std::{
    fs,
    io::{self, Write as _},
    path::Path,
};

const FILE: &str = "home.json";

fn refused(reason: Refusal) -> Response {
    reply(
        studio_files::status(reason),
        json!({"kind":"refused", "reason":reason}),
    )
}

fn reply(status: StatusCode, value: impl serde::Serialize) -> Response {
    (status, [(header::CACHE_CONTROL, "no-store")], Json(value)).into_response()
}

fn validate(record: &Record) -> Result<(), Refusal> {
    if record.version != 1 {
        return Err(Refusal::InvalidFormat);
    }
    if !slug(&record.slug) {
        return Err(Refusal::InvalidSlug);
    }
    let profile = Profile::parse(record.source.as_bytes())?;
    if record.digest != revision(record.source.as_bytes()) {
        return Err(Refusal::InvalidDigest);
    }
    match (
        profile.sources.contains(&Source::Schedule),
        &record.schedule_thread_id,
    ) {
        (false, None) => Ok(()),
        (true, Some(id)) if !id.is_empty() && id.len() <= 128 => Ok(()),
        _ => Err(Refusal::InvalidThread),
    }
}

fn standard() -> Selection {
    Selection::Standard {
        revision: STANDARD_REVISION.into(),
    }
}

fn broken(revision: String) -> Selection {
    Selection::Broken { revision }
}

fn selection(data: &Path, dir: &Directory) -> Result<Selection, Refusal> {
    match fs::symlink_metadata(data.join("studio").join(FILE)) {
        Ok(meta) if !meta.is_file() || meta.len() > MAX_SELECTION_BYTES as u64 => {
            return Ok(broken(UNREADABLE_REVISION.into()));
        }
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(standard()),
        Err(_) => return Err(Refusal::Unavailable),
    }
    let bytes = match studio_files::read(dir, FILE, MAX_SELECTION_BYTES) {
        Ok(bytes) => bytes,
        Err(Refusal::TooLarge) => return Ok(broken(UNREADABLE_REVISION.into())),
        Err(Refusal::Missing) => return Ok(standard()),
        Err(_) => return Err(Refusal::Unavailable),
    };
    let revision = revision(&bytes);
    Ok(match serde_json::from_slice::<Record>(&bytes) {
        Ok(record) if validate(&record).is_ok() => Selection::Kept { revision, record },
        _ => broken(revision),
    })
}

pub(crate) async fn file<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    RoutePath(id): RoutePath<String>,
) -> Response {
    studio_files::proposal(&state, &headers, id, Kind::Home)
        .await
        .unwrap_or_else(refused)
}

pub(crate) async fn get<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
) -> Response {
    let permit = match studio_files::authorized_permit(&state, &headers, None) {
        Ok(permit) => permit,
        Err(error) => return refused(error),
    };
    let data = state.config.data_dir.clone();
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        match Directory::studio(&data) {
            Ok(dir) => selection(&data, &dir),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(standard()),
            Err(_) => Err(Refusal::Unavailable),
        }
    })
    .await
    .unwrap_or(Err(Refusal::Unavailable))
    .map_or_else(refused, |current| reply(StatusCode::OK, current))
}

pub(crate) async fn post<O: Owner>(state: AppState<O>, team: bool, request: Request) -> Response {
    if team {
        return refused(Refusal::Forbidden);
    }
    if !authorized(&state, request.headers()) {
        return refused(Refusal::Unauthorized);
    }
    if admit(&state, None, request.headers(), RequestKind::Post).is_none() {
        return refused(Refusal::Forbidden);
    }
    let Ok(permit) = state.global.clone().try_acquire_owned() else {
        return refused(Refusal::Busy);
    };
    let Ok(body) = to_bytes(request.into_body(), MAX_SELECTION_BYTES + 512).await else {
        return refused(Refusal::TooLarge);
    };
    let Ok(write) = serde_json::from_slice::<Write>(&body) else {
        return refused(Refusal::InvalidFormat);
    };
    let verification = match &write {
        Write::Keep { record, .. } => verify(&state, record).await,
        Write::Reset { .. } => Ok(()),
    };
    let data = state.config.data_dir.clone();
    match tokio::task::spawn_blocking(move || {
        let _permit = permit;
        commit(&data, write, verification)
    })
    .await
    .unwrap_or(Err(Refusal::Unavailable))
    {
        Ok((true, current)) => reply(StatusCode::OK, current),
        Ok((false, current)) => reply(
            StatusCode::CONFLICT,
            json!({"kind":"refused", "reason":Refusal::Stale, "current":current}),
        ),
        Err(reason) => refused(reason),
    }
}

async fn verify<O: Owner>(state: &AppState<O>, record: &Record) -> Result<(), Refusal> {
    validate(record)?;
    let Some(id) = &record.schedule_thread_id else {
        return Ok(());
    };
    let response = state
        .owner
        .call(
            Command::ThreadGet(ThreadGetArgs {
                thread_id: Some(id.clone()),
                display: false,
                include_execution: false,
            }),
            None,
            None,
        )
        .await
        .map_err(|_| Refusal::Unavailable)?;
    if !response.ok
        || response
            .result
            .is_none_or(|value| value["thread_id"] != *id)
    {
        return Err(Refusal::InvalidThread);
    }
    Ok(())
}

fn commit(
    data: &Path,
    write: Write,
    verification: Result<(), Refusal>,
) -> Result<(bool, Selection), Refusal> {
    let studio = data.join("studio");
    fs::create_dir_all(&studio).map_err(|_| Refusal::Unavailable)?;
    let dir = Directory::studio(data).map_err(|_| Refusal::Unavailable)?;
    let lock = lock_file(&studio).map_err(|_| Refusal::Unavailable)?;
    match lock.try_lock() {
        Ok(()) => {}
        Err(fs::TryLockError::WouldBlock) => return Err(Refusal::Busy),
        Err(fs::TryLockError::Error(_)) => return Err(Refusal::Unavailable),
    }
    let current = selection(data, &dir)?;
    let seen = match &write {
        Write::Keep { revision, .. } | Write::Reset { revision } => revision,
    };
    let actual = match &current {
        Selection::Kept { revision, .. }
        | Selection::Broken { revision }
        | Selection::Standard { revision } => revision,
    };
    if seen != actual {
        return Ok((false, current));
    }
    verification?;
    let path = studio.join(FILE);
    let updated = match write {
        Write::Reset { .. } => {
            if !matches!(current, Selection::Standard { .. }) {
                remove_selection(&path).map_err(|_| Refusal::Unavailable)?;
            }
            standard()
        }
        Write::Keep { record, .. } => {
            let bytes = serde_json::to_vec(&record).map_err(|_| Refusal::InvalidFormat)?;
            if bytes.len() > MAX_SELECTION_BYTES {
                return Err(Refusal::TooLarge);
            }
            replace(&path, &bytes).map_err(|_| Refusal::Unavailable)?;
            Selection::Kept {
                revision: revision(&bytes),
                record,
            }
        }
    };
    Ok((true, updated))
}

fn lock_file(studio: &Path) -> io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options.open(studio.join("home.lock"))?;
    if !file.metadata()?.is_file() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(file)
}

fn remove_selection(path: &Path) -> io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::FileTypeExt;
        if fs::symlink_metadata(path)?.file_type().is_symlink_dir() {
            return fs::remove_dir(path);
        }
    }
    fs::remove_file(path)
}

fn replace(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let temp = path.with_file_name(format!("home-{}.tmp", uuid::Uuid::new_v4()));
    let mut file = fs::File::create_new(&temp)?;
    let result = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);
    let result = result.and_then(|()| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}
