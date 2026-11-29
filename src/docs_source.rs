//! Bundled documentation and one-time startup registration.
use crate::owner::Owner;
use shellboy::protocol::{
    Command, DocsSourceAddArgs, DocsSourceListArgs, DocsSourceListResult, ErrorCode,
};
use std::{
    fs, io,
    path::{Path, PathBuf},
};

pub fn install(data_dir: &Path, guide: &str) -> io::Result<PathBuf> {
    let folder = std::path::absolute(data_dir.join("studio").join("docs"))?;
    fs::create_dir_all(&folder)?;
    fs::write(folder.join("user-guide.md"), guide)?;
    fs::write(folder.join("app-guide.md"), crate::apps::GUIDE)?;
    Ok(folder)
}

pub async fn register(
    owner: &impl Owner,
    config_dir: &Path,
    folder: &Path,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    register_source(owner, config_dir, folder, "studio").await
}

pub async fn register_recipes(
    owner: &impl Owner,
    config_dir: &Path,
    folder: &Path,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    register_source(owner, config_dir, folder, "recipes").await
}

async fn register_source(
    owner: &impl Owner,
    config_dir: &Path,
    folder: &Path,
    name: &str,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let marker = config_dir.join(format!("{name}-docs-source.json"));
    if marker.try_exists()? {
        return Ok(());
    }
    let path = folder
        .to_str()
        .ok_or("Bundled docs source path is not Unicode")?;
    let listed = owner
        .call(Command::DocsSourceList(DocsSourceListArgs {}), None, None)
        .await?;
    if let Some(error) = listed.error {
        return Err(error.into());
    }
    let listing: DocsSourceListResult = serde_json::from_value(
        listed
            .result
            .ok_or("Core returned no docs source listing")?,
    )?;

    // An exclusive marker reserves this attempt before any mutation is sent.
    fs::create_dir_all(config_dir)?;
    let reservation = match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&marker)
    {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => return Ok(()),
        Err(error) => return Err(error.into()),
    };
    let synced = reservation.sync_all();
    drop(reservation);
    if let Err(error) = synced.and_then(|()| sync_directory(config_dir)) {
        clear_marker(&marker, config_dir).map_err(|cleanup| {
            io::Error::new(
                cleanup.kind(),
                format!(
                    "cannot reserve docs registration: {error}; cannot roll back marker: {cleanup}"
                ),
            )
        })?;
        return Err(error.into());
    }
    let outcome = owner
        .call(
            Command::DocsSourceAdd(DocsSourceAddArgs {
                name: name.into(),
                path: path.into(),
                expected_hash: listing.content_hash,
            }),
            None,
            None,
        )
        .await;
    let (error, explicit_reply) = match outcome {
        Ok(reply) if reply.ok => return Ok(()),
        Ok(reply) => (
            reply
                .error
                .ok_or("Core returned no docs source add outcome")?,
            true,
        ),
        Err(error) => (error, false),
    };
    let may_have_applied = error
        .details
        .as_ref()
        .and_then(|details| details["request_may_have_been_applied"].as_bool());
    // A generic owner error can follow a write (for example, receipt finalization).
    let refused = explicit_reply
        && (error
            .details
            .as_ref()
            .is_some_and(|d| d["written"] == false)
            || matches!(
                error.code,
                ErrorCode::InvalidArgument
                    | ErrorCode::ConfigInvalid
                    | ErrorCode::TargetUnavailable
                    | ErrorCode::OperationConflict
                    | ErrorCode::InputLimit
            ));
    if may_have_applied == Some(false) || (may_have_applied.is_none() && refused) {
        clear_marker(&marker, config_dir)?;
    }
    Err(error.into())
}

fn clear_marker(marker: &Path, directory: &Path) -> io::Result<()> {
    fs::remove_file(marker)?;
    sync_directory(directory)
}

fn sync_directory(directory: &Path) -> io::Result<()> {
    #[cfg(unix)]
    fs::File::open(directory)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = directory;
    Ok(())
}
