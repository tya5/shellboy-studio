//! The bundled guide and its one-time startup registration.
use crate::owner::Owner;
use shellboy::protocol::{
    Command, DocsSourceAddArgs, DocsSourceListArgs, DocsSourceListResult, ErrorCode,
};
use std::{fs, io, path::Path};

pub async fn install_and_register(
    owner: &impl Owner,
    config_dir: &Path,
    data_dir: &Path,
    guide: &str,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let folder = data_dir.join("studio").join("docs");
    fs::create_dir_all(&folder)?;
    fs::write(folder.join("user-guide.md"), guide)?;

    let marker = config_dir.join("studio-docs-source.json");
    if marker.try_exists()? {
        return Ok(());
    }
    let absolute_folder = std::path::absolute(&folder)?;
    let path = absolute_folder
        .to_str()
        .ok_or("Studio docs source path is not Unicode")?;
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
    reservation.sync_all()?;
    drop(reservation);
    sync_directory(config_dir)?;
    let outcome = owner
        .call(
            Command::DocsSourceAdd(DocsSourceAddArgs {
                name: "studio".into(),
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
        fs::remove_file(marker)?;
        sync_directory(config_dir)?;
    }
    Err(error.into())
}

fn sync_directory(directory: &Path) -> io::Result<()> {
    #[cfg(unix)]
    fs::File::open(directory)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = directory;
    Ok(())
}
