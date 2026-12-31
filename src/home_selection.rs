//! Revision-checked Home and shortcut selections in a Studio data directory.
use crate::{
    home_contract::{
        MAX_SELECTION_BYTES, Profile, Record, Refusal, STANDARD_REVISION, Selection, Source,
        UNREADABLE_REVISION, Write,
    },
    local_browser::{AdmissionRefusal, RequestKind, admit_checked},
    owner::Owner,
    server::{AppState, authorized},
    studio_files::{self, Directory, Kind, revision, slug},
};
use axum::{
    Json,
    body::to_bytes,
    extract::{Path as RoutePath, Request, State},
    http::{HeaderMap, StatusCode, Uri, header},
    response::{IntoResponse, Response},
};
use serde_json::json;
use shellboy::protocol::{Command, ThreadGetArgs};
use std::{
    fs,
    io::{self, Write as _},
    path::Path,
};

pub(crate) trait KeptRecord:
    serde::de::DeserializeOwned + serde::Serialize + Send + Sync + 'static
{
    const KIND: Kind;
    const FILE: &'static str;
    const LIMIT: usize;
    fn validate(&self) -> Result<(), Refusal>;
    fn schedule(&self) -> Option<&str> {
        None
    }
    fn verify_proposal(&self, _: &Path) -> Result<(), Refusal> {
        Ok(())
    }
}

impl KeptRecord for Record {
    const KIND: Kind = Kind::Home;
    const FILE: &'static str = "home.json";
    const LIMIT: usize = MAX_SELECTION_BYTES;
    fn validate(&self) -> Result<(), Refusal> {
        validate(self)
    }
    fn schedule(&self) -> Option<&str> {
        self.schedule_thread_id.as_deref()
    }
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct KeysRecord {
    version: u8,
    slug: String,
    digest: String,
    source: String,
}

impl KeptRecord for KeysRecord {
    const KIND: Kind = Kind::Keys;
    const FILE: &'static str = "keys.json";
    const LIMIT: usize = 32 * 1024;
    fn validate(&self) -> Result<(), Refusal> {
        if self.source.len() > Kind::Keys.limit() {
            return Err(Refusal::TooLarge);
        }
        if !slug(&self.slug) {
            return Err(Refusal::InvalidSlug);
        }
        let value: serde_json::Value =
            serde_json::from_str(&self.source).map_err(|_| Refusal::InvalidFormat)?;
        if self.version != 1 || value.get("version").and_then(serde_json::Value::as_u64) != Some(1)
        {
            return Err(Refusal::InvalidFormat);
        }
        if self.digest != revision(self.source.as_bytes()) {
            return Err(Refusal::InvalidDigest);
        }
        Ok(())
    }
    fn verify_proposal(&self, data: &Path) -> Result<(), Refusal> {
        if studio_files::selected(data, &self.slug, Kind::Keys)? != self.source.as_bytes() {
            return Err(Refusal::InvalidDigest);
        }
        Ok(())
    }
}
// The compact Keep envelope is larger than Reset; the longest revision is SHA-256 hex.
const MAX_REVISION_BYTES: usize = 64;
const WRITE_OVERHEAD: usize =
    MAX_REVISION_BYTES + br#"{"kind":"keep","revision":"","record":}"#.len();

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
        (true, Some(id)) if !id.is_empty() => Ok(()),
        _ => Err(Refusal::InvalidThread),
    }
}

fn standard<R>() -> Selection<R> {
    Selection::Standard {
        revision: STANDARD_REVISION.into(),
    }
}

struct Observed {
    revision: String,
    bytes: Option<Vec<u8>>,
}

impl Observed {
    fn sentinel(revision: &str) -> Self {
        Self {
            revision: revision.into(),
            bytes: None,
        }
    }

    fn describe<R: KeptRecord>(self) -> Selection<R> {
        let Self { revision, bytes } = self;
        if revision == STANDARD_REVISION {
            return standard();
        }
        match bytes.and_then(|bytes| serde_json::from_slice::<R>(&bytes).ok()) {
            Some(record) if record.validate().is_ok() => Selection::Kept { revision, record },
            _ => Selection::Broken { revision },
        }
    }
}

fn observe<R: KeptRecord>(data: &Path, dir: &Directory) -> Result<Observed, Refusal> {
    match fs::symlink_metadata(data.join("studio").join(R::FILE)) {
        Ok(meta) if !meta.is_file() || meta.len() > R::LIMIT as u64 => {
            return Ok(Observed::sentinel(UNREADABLE_REVISION));
        }
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Ok(Observed::sentinel(STANDARD_REVISION));
        }
        Err(_) => return Err(Refusal::Unavailable),
    }
    match studio_files::read(dir, R::FILE, R::LIMIT) {
        Ok(bytes) => Ok(Observed {
            revision: revision(&bytes),
            bytes: Some(bytes),
        }),
        Err(Refusal::TooLarge) => Ok(Observed::sentinel(UNREADABLE_REVISION)),
        Err(Refusal::Missing) => Ok(Observed::sentinel(STANDARD_REVISION)),
        Err(_) => Err(Refusal::Unavailable),
    }
}

pub(crate) async fn file<O: Owner, R: KeptRecord>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    RoutePath(id): RoutePath<String>,
) -> Response {
    studio_files::proposal(&state, &headers, id, R::KIND)
        .await
        .unwrap_or_else(refused)
}

/// The page names the directory it was admitted to exactly as this bridge's hello did.
fn admit_directory(data: &Path, uri: &Uri) -> Result<(), Refusal> {
    let query = uri.query().unwrap_or_default();
    let own = data.display().to_string();
    url::form_urlencoded::parse(query.as_bytes())
        .any(|(key, value)| key == "directory" && value == own)
        .then_some(())
        .ok_or(Refusal::OtherDirectory)
}

pub(crate) async fn get<O: Owner, R: KeptRecord>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    uri: Uri,
) -> Response {
    // Sign-in, then the directory, then capacity: as for a write.
    let admitted = if authorized(&state, &headers) {
        admit_directory(&state.config.data_dir, &uri)
    } else {
        Err(Refusal::Unauthorized)
    };
    let permit = match admitted {
        Ok(()) => studio_files::authorized_permit(&state, &headers, None).await,
        Err(error) => Err(error),
    };
    let permit = match permit {
        Ok(permit) => permit,
        Err(error) => return refused(error),
    };
    let data = state.config.data_dir.clone();
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        match Directory::studio(&data) {
            Ok(dir) => observe::<R>(&data, &dir).map(Observed::describe::<R>),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(standard()),
            Err(_) => Err(Refusal::Unavailable),
        }
    })
    .await
    .unwrap_or(Err(Refusal::Unavailable))
    .map_or_else(refused, |current| reply(StatusCode::OK, current))
}

pub(crate) async fn post<O: Owner, R: KeptRecord>(
    state: AppState<O>,
    team: bool,
    request: Request,
) -> Response {
    if team {
        return refused(Refusal::Forbidden);
    }
    match admit_checked(&state, None, request.headers(), RequestKind::Post) {
        Ok(_) => {}
        Err(AdmissionRefusal::Unauthorized) => return refused(Refusal::Unauthorized),
        Err(AdmissionRefusal::Forbidden) => return refused(Refusal::Forbidden),
    }
    if let Err(error) = admit_directory(&state.config.data_dir, request.uri()) {
        return refused(error);
    }
    let Ok(permit) = state.global.clone().try_acquire_owned() else {
        return refused(Refusal::Busy);
    };
    let Ok(body) = to_bytes(request.into_body(), R::LIMIT + WRITE_OVERHEAD).await else {
        return refused(Refusal::TooLarge);
    };
    let Ok(write) = serde_json::from_slice::<Write<R>>(&body) else {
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

async fn verify<O: Owner, R: KeptRecord>(state: &AppState<O>, record: &R) -> Result<(), Refusal> {
    record.validate()?;
    let Some(id) = record.schedule() else {
        return Ok(());
    };
    let response = state
        .owner
        .call(
            Command::ThreadGet(ThreadGetArgs {
                thread_id: Some(id.to_owned()),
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

fn commit<R: KeptRecord>(
    data: &Path,
    write: Write<R>,
    verification: Result<(), Refusal>,
) -> Result<(bool, Selection<R>), Refusal> {
    let studio = data.join("studio");
    fs::create_dir_all(&studio).map_err(|_| Refusal::Unavailable)?;
    let dir = Directory::studio(data).map_err(|_| Refusal::Unavailable)?;
    let lock = lock_file(&studio, R::FILE).map_err(|_| Refusal::Unavailable)?;
    match lock.try_lock() {
        Ok(()) => {}
        Err(fs::TryLockError::WouldBlock) => return Err(Refusal::Busy),
        Err(fs::TryLockError::Error(_)) => return Err(Refusal::Unavailable),
    }
    let current = observe::<R>(data, &dir)?;
    let (Write::Keep { revision: seen, .. } | Write::Reset { revision: seen }) = &write;
    if seen != &current.revision {
        return Ok((false, current.describe()));
    }
    verification?;
    let path = studio.join(R::FILE);
    let updated = match write {
        Write::Reset { .. } => {
            if current.revision != STANDARD_REVISION {
                remove_selection(&path).map_err(|_| Refusal::Unavailable)?;
            }
            standard()
        }
        Write::Keep { record, .. } => {
            let bytes = serde_json::to_vec(&record).map_err(|_| Refusal::InvalidFormat)?;
            record.verify_proposal(data)?;
            if bytes.len() > R::LIMIT {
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

fn lock_file(studio: &Path, file: &str) -> io::Result<fs::File> {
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
    let file = options.open(studio.join(file).with_extension("lock"))?;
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
    let temp = path.with_file_name(format!(
        "{}-{}.tmp",
        path.file_stem().unwrap_or_default().to_string_lossy(),
        uuid::Uuid::new_v4()
    ));
    let mut file = fs::File::create_new(&temp)?;
    let result = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);
    let result = result.and_then(|()| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

#[cfg(test)]
mod keys_tests {
    use super::*;

    #[test]
    fn kept_keys_snapshot_and_revision_are_independent_of_the_proposal() {
        let data = std::env::temp_dir().join(format!("studio-keys-test-{}", uuid::Uuid::new_v4()));
        let proposals = data.join("studio/keys");
        fs::create_dir_all(&proposals).unwrap();
        let source = r#"{"version":1,"bindings":[{"command":"unknown.future"}],"without":[]}"#;
        let proposal = proposals.join("offered.json");
        fs::write(&proposal, source).unwrap();
        fs::write(data.join("studio/home.json"), b"unchanged Home").unwrap();
        let keep = || Write::Keep {
            revision: STANDARD_REVISION.into(),
            record: KeysRecord {
                version: 1,
                slug: "offered".into(),
                digest: revision(source.as_bytes()),
                source: source.into(),
            },
        };
        let (true, Selection::Kept { revision: kept, .. }) = commit(&data, keep(), Ok(())).unwrap()
        else {
            panic!("Keep must confirm");
        };
        let dir = Directory::studio(&data).unwrap();
        fs::write(&proposal, r#"{"version":2}"#).unwrap();
        let Selection::Kept { record, .. } = observe::<KeysRecord>(&data, &dir)
            .unwrap()
            .describe::<KeysRecord>()
        else {
            panic!("kept snapshot missing");
        };
        assert_eq!(record.source, source);
        assert!(matches!(
            commit(&data, keep(), Ok(())).unwrap(),
            (false, Selection::Kept { .. })
        ));
        assert!(matches!(
            commit::<KeysRecord>(&data, Write::Reset { revision: kept }, Ok(())).unwrap(),
            (true, Selection::Standard { .. })
        ));
        assert!(matches!(
            commit(&data, keep(), Ok(())),
            Err(Refusal::InvalidDigest)
        ));
        assert_eq!(fs::read_to_string(proposal).unwrap(), r#"{"version":2}"#);
        assert_eq!(
            fs::read(data.join("studio/home.json")).unwrap(),
            b"unchanged Home"
        );
        drop(dir);
        fs::remove_dir_all(data).unwrap();
    }
}
