//! The bridge reaches the owner only through this trait. The real implementation is
//! `shellboy::ipc::call` (endpoint discovery, handshake and peer checks are Shellboy's code).
use serde_json::Value;
use shellboy::{
    ipc,
    protocol::{ApiError, Command, Origin, Response},
};
use std::{future::Future, path::PathBuf};

pub trait Owner: Send + Sync + 'static {
    fn is_local_ipc(&self) -> bool {
        false
    }

    /// Return the Welcome from the same connection as the event reply.
    fn call_with_welcome(
        &self,
        command: Command,
        operation_id: Option<String>,
        origin: Option<Origin>,
    ) -> impl Future<Output = Result<(ipc::Welcome, Response<Value>), ApiError>> + Send {
        async move {
            let _ = (command, operation_id, origin);
            Err(ApiError::new(
                shellboy::protocol::ErrorCode::InvalidState,
                "owner does not expose request Welcome",
            ))
        }
    }

    /// Mint and announce a fresh ID on the same connection before sending the request.
    fn call_announcing(
        &self,
        command: Command,
        origin: Option<Origin>,
        announce: &mut (dyn FnMut(&str) + Send),
    ) -> impl Future<Output = Result<Response<Value>, ApiError>> + Send {
        async move {
            let _ = (command, origin, announce);
            Err(ApiError::new(
                shellboy::protocol::ErrorCode::InvalidState,
                "owner does not support pre-send operation ID announcements",
            ))
        }
    }

    fn call_selected(
        &self,
        instance: &str,
        command: Command,
        operation_id: Option<String>,
        announce: Option<&mut (dyn FnMut(&str) + Send)>,
    ) -> impl Future<Output = Result<Response<Value>, ApiError>> + Send {
        async move {
            let _ = (instance, command, operation_id, announce);
            Err(ApiError::new(
                shellboy::protocol::ErrorCode::InvalidState,
                "owner does not support selected writes",
            ))
        }
    }

    /// One request on one owner connection. Dropping the future closes the connection,
    /// which cancels a read on the owner side.
    fn call(
        &self,
        command: Command,
        operation_id: Option<String>,
        origin: Option<Origin>,
    ) -> impl Future<Output = Result<Response<Value>, ApiError>> + Send;
}

/// Local IPC owner in a data directory.
pub struct IpcOwner {
    data_dir: PathBuf,
}

impl IpcOwner {
    pub fn new(data_dir: PathBuf) -> Self {
        Self { data_dir }
    }
}

impl Owner for IpcOwner {
    fn is_local_ipc(&self) -> bool {
        true
    }

    async fn call(
        &self,
        command: Command,
        operation_id: Option<String>,
        origin: Option<Origin>,
    ) -> Result<Response<Value>, ApiError> {
        ipc::call(&self.data_dir, command, operation_id, origin).await
    }

    async fn call_with_welcome(
        &self,
        command: Command,
        operation_id: Option<String>,
        origin: Option<Origin>,
    ) -> Result<(ipc::Welcome, Response<Value>), ApiError> {
        ipc::call_with_welcome(&self.data_dir, command, operation_id, origin).await
    }

    async fn call_selected(
        &self,
        instance: &str,
        command: Command,
        operation_id: Option<String>,
        announce: Option<&mut (dyn FnMut(&str) + Send)>,
    ) -> Result<Response<Value>, ApiError> {
        ipc::call_selected(&self.data_dir, instance, command, operation_id, announce).await
    }

    async fn call_announcing(
        &self,
        command: Command,
        origin: Option<Origin>,
        announce: &mut (dyn FnMut(&str) + Send),
    ) -> Result<Response<Value>, ApiError> {
        ipc::call_announcing(&self.data_dir, command, origin, announce).await
    }
}

/// IPC uses the same error code for retired endpoint metadata and actual version skew.
pub fn is_protocol_version_refusal(error: &ApiError) -> bool {
    if error.code != shellboy::protocol::ErrorCode::ProtocolMismatch {
        return false;
    }
    let Some(details) = error.details.as_ref() else {
        return false;
    };
    let protocol = |key: &str| {
        details
            .get(key)
            .and_then(Value::as_u64)
            .and_then(|n| u32::try_from(n).ok())
    };
    let expected = shellboy::protocol::PROTOCOL_VERSION;
    matches!((protocol("client_protocol_version"), protocol("owner_protocol_version")),
        (Some(client), Some(owner)) if client == expected && owner != client)
}

/// Explicit startup discovery, shared by CLI, bundle startup and manual Restart.
pub async fn startup_probe(owner: &impl Owner) -> Result<(), ApiError> {
    owner
        .call(
            Command::ThreadList(shellboy::protocol::ThreadListArgs {
                limit: 1,
                ..Default::default()
            }),
            None,
            None,
        )
        .await
        .map(|_| ())
}

/// A normal bridge connection bound to the fresh rescue instance, never to the main profile.
pub(crate) struct RescueOwner(pub std::sync::Arc<crate::launcher::rescue::Scope>);

impl Owner for RescueOwner {
    async fn call(
        &self,
        command: Command,
        operation_id: Option<String>,
        _: Option<Origin>,
    ) -> Result<Response<Value>, ApiError> {
        ipc::call_selected(
            &self.0.data,
            &self.0.welcome.instance_id,
            command,
            operation_id,
            None,
        )
        .await
    }

    async fn call_announcing(
        &self,
        command: Command,
        _: Option<Origin>,
        announce: &mut (dyn FnMut(&str) + Send),
    ) -> Result<Response<Value>, ApiError> {
        ipc::call_selected(
            &self.0.data,
            &self.0.welcome.instance_id,
            command,
            None,
            Some(announce),
        )
        .await
    }

    async fn call_with_welcome(
        &self,
        command: Command,
        id: Option<String>,
        origin: Option<Origin>,
    ) -> Result<(ipc::Welcome, Response<Value>), ApiError> {
        let response = self.call(command, id, origin).await?;
        let w = &self.0.welcome;
        Ok((
            ipc::Welcome {
                protocol_version: w.protocol_version,
                instance_id: w.instance_id.clone(),
                operation_epoch: w.operation_epoch.clone(),
                capabilities: w.capabilities.clone(),
                owner_version: w.owner_version.clone(),
            },
            response,
        ))
    }
}
