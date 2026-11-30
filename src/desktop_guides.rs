//! One desktop worker owns source and pointer writes, independently of owner observations.
use crate::owner::Owner;
use serde_json::{Value, json};
use shellboy::{
    control::mint_operation_id,
    protocol::{ApiError, Command, ErrorCode, Origin, Response},
};
use std::{path::Path, sync::Arc};
use tokio::sync::watch;
use tokio_util::sync::CancellationToken;

#[derive(Clone, PartialEq)]
pub struct OwnerIdentity {
    pub instance_id: String,
    pub operation_epoch: String,
}

pub struct Guides<'a> {
    pub config: &'a Path,
    pub data: &'a Path,
    pub studio: Option<&'a Path>,
    pub recipes: Option<&'a Path>,
}

/// The watch retains only the latest owner. One attempt at a time; never retry the same instance.
pub async fn register<O: Owner>(
    owner: &Arc<O>,
    guides: Guides<'_>,
    mut owners: watch::Receiver<Option<OwnerIdentity>>,
    cancel: &CancellationToken,
    ready: impl FnOnce(),
) {
    let mut ready = Some(ready);
    let mut attempted = None;
    loop {
        let current = tokio::select! {
            biased;
            _ = cancel.cancelled() => return,
            result = owners.wait_for(|current| current.as_ref().is_some_and(|w| ready.is_some() || attempted.as_ref() != Some(&w.instance_id))) => {
                let Ok(current) = result else { return };
                current.as_ref().unwrap().clone()
            }
        };
        if attempted.as_ref() == Some(&current.instance_id) {
            // The completed owner is current again; do not repeat its writes.
            if let Some(ready) = ready.take() {
                ready();
            }
            continue;
        }
        attempted = Some(current.instance_id.clone());
        let owner = Selected {
            owner: owner.clone(),
            current,
        };
        tokio::select! {
            biased;
            _ = cancel.cancelled() => return,
            () = write(&owner, &guides) => {},
        }
        // Recheck the latest owner before advertising readiness.
    }
}

async fn write(owner: &impl Owner, guides: &Guides<'_>) {
    if let Some(path) = guides.studio
        && let Err(error) = crate::docs_source::register(owner, guides.config, path).await
    {
        crate::diagnostics::line(&format!(
            "shellboy-studio: cannot set up the Studio docs source: {error}"
        ));
    }
    if let Some(path) = guides.recipes
        && let Err(error) = crate::docs_source::register_recipes(owner, guides.config, path).await
    {
        crate::diagnostics::line(&format!(
            "shellboy-studio: cannot set up the bundled recipes source: {error}"
        ));
    }
    #[cfg(feature = "next-shellboy")]
    match tokio::time::timeout(
        std::time::Duration::from_secs(10),
        crate::guide_preference::register(owner, guides.config, guides.data),
    )
    .await
    {
        Ok(Ok(())) => {}
        Ok(Err(error)) => {
            crate::diagnostics::line(&format!("shellboy-studio: guide registration: {error}"))
        }
        Err(_) => crate::diagnostics::line("shellboy-studio: guide registration timed out"),
    }
}

// Reads must come from the selected instance; mutations use the epoch from that
// instance's Welcome so Core refuses them before applying on a replacement.
struct Selected<O> {
    owner: Arc<O>,
    current: OwnerIdentity,
}

impl<O: Owner> Owner for Selected<O> {
    async fn call(
        &self,
        command: Command,
        _: Option<String>,
        origin: Option<Origin>,
    ) -> Result<Response<Value>, ApiError> {
        match command {
            Command::DocsSourceAdd(_) | Command::ConfigSet(_) => {
                self.owner
                    .call(
                        command,
                        Some(mint_operation_id(&self.current.operation_epoch)),
                        origin,
                    )
                    .await
            }
            _ => {
                let (welcome, response) =
                    self.owner.call_with_welcome(command, None, origin).await?;
                if welcome.instance_id == self.current.instance_id {
                    Ok(response)
                } else {
                    Err(ApiError::new(
                        ErrorCode::InvalidState,
                        "Owner changed during desktop guide registration",
                    )
                    .details(json!({"request_may_have_been_applied": false})))
                }
            }
        }
    }

    async fn call_announcing(
        &self,
        command: Command,
        origin: Option<Origin>,
        announce: &mut (dyn FnMut(&str) + Send),
    ) -> Result<Response<Value>, ApiError> {
        let id = mint_operation_id(&self.current.operation_epoch);
        announce(&id);
        self.owner.call(command, Some(id), origin).await
    }
}
