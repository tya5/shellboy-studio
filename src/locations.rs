//! Owner-resolved profile locations and the person-only reveal action.
use crate::{
    artifact_content::{Platform, SystemRunner, run_reveal},
    envelope::OwnerState,
    local_browser::direct_browser,
    owner::Owner,
    server::{AppState, authorized},
};
use axum::{
    Extension, Json,
    extract::{ConnectInfo, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use shellboy::protocol::{Command, StatusArgs};
use std::{net::SocketAddr, time::Duration};

static REVEAL_SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Locations {
    pub data_dir: Option<String>,
    pub config_path: Option<String>,
}

fn path_fact(value: &serde_json::Value) -> Option<String> {
    value
        .as_str()
        .filter(|path| !path.is_empty())
        .map(str::to_owned)
}

pub(crate) async fn observe(owner: &impl Owner, instance: &str, epoch: &str) -> Option<Locations> {
    let args = StatusArgs {
        limit: 1,
        ..Default::default()
    };
    let (welcome, response) = tokio::time::timeout(
        Duration::from_secs(2),
        owner.call_with_welcome(Command::Status(args), None, None),
    )
    .await
    .ok()?
    .ok()?;
    if welcome.instance_id != instance || welcome.operation_epoch != epoch || !response.ok {
        return None;
    }
    let result = response.result?;
    let locations = Locations {
        data_dir: path_fact(&result["data_dir"]),
        config_path: path_fact(&result["config_path"]),
    };
    (locations.data_dir.is_some() || locations.config_path.is_some()).then_some(locations)
}

pub(crate) fn available<O: Owner>(
    state: &AppState<O>,
    peer: Option<SocketAddr>,
    headers: &HeaderMap,
) -> bool {
    !state.auth.is_disabled()
        && state.rescue_thread.is_none()
        && state.owner.is_local_ipc()
        && Platform::current().is_some()
        && direct_browser(state.config.listen, peer, headers, true)
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Kind {
    Configuration,
    Data,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Request {
    instance: String,
    epoch: String,
    kind: Kind,
}

fn selected_path<O: Owner>(state: &AppState<O>, request: &Request) -> Option<String> {
    let OwnerState::Connected { info } = state.hub.owner_state() else {
        return None;
    };
    if request.instance.is_empty()
        || request.epoch.is_empty()
        || info.instance_id.as_deref() != Some(request.instance.as_str())
        || info.operation_epoch.as_deref() != Some(request.epoch.as_str())
    {
        return None;
    }
    let locations = info.locations?;
    match request.kind {
        Kind::Configuration => locations.config_path,
        Kind::Data => locations.data_dir,
    }
}

pub(crate) async fn reveal<O: Owner>(
    State(state): State<AppState<O>>,
    peer: Option<Extension<ConnectInfo<SocketAddr>>>,
    headers: HeaderMap,
    Json(request): Json<Request>,
) -> Response {
    if !authorized(&state, &headers)
        || !available(
            &state,
            peer.map(|Extension(ConnectInfo(addr))| addr),
            &headers,
        )
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(platform) = Platform::current() else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Ok(_slot) = REVEAL_SLOTS.try_acquire() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let Some(value) = selected_path(&state, &request) else {
        return StatusCode::CONFLICT.into_response();
    };
    let Some(path) = crate::artifact_content::local_path(&value) else {
        return StatusCode::UNPROCESSABLE_ENTITY.into_response();
    };
    if !tokio::time::timeout(Duration::from_secs(2), tokio::fs::metadata(&path))
        .await
        .ok()
        .and_then(Result::ok)
        .is_some_and(|meta| match request.kind {
            Kind::Configuration => meta.is_file(),
            Kind::Data => meta.is_dir(),
        })
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    if selected_path(&state, &request).as_deref() != Some(value.as_str()) {
        return StatusCode::CONFLICT.into_response();
    }
    match run_reveal(&SystemRunner, platform, &path).await {
        Ok(()) => StatusCode::NO_CONTENT,
        Err(()) => StatusCode::BAD_GATEWAY,
    }
    .into_response()
}
