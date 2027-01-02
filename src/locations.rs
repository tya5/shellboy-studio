//! Owner-resolved profile locations and the person-only reveal action.
use crate::{
    artifact_content::{Platform, RevealError, RevealRunner, SystemRunner, run_reveal},
    envelope::OwnerState,
    local_browser::{BrowserAccess, RequestKind, admit},
    owner::Owner,
    server::AppState,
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
    let fields = result.as_object()?;
    Some(Locations {
        data_dir: fields.get("data_dir").and_then(path_fact),
        config_path: fields.get("config_path").and_then(path_fact),
    })
}

/// The file manager this browser may open: a local Core, and a browser on this computer. One rule for
/// Settings' locations and for artifacts; the hello tells the page (Studio issue 769).
pub(crate) fn reveal_platform<O: Owner>(
    state: &AppState<O>,
    peer: Option<SocketAddr>,
    headers: &HeaderMap,
) -> Option<Platform> {
    (state.owner.is_local_ipc()
        && admit(state, peer, headers, RequestKind::Post) == Some(BrowserAccess::Local))
    .then(Platform::current)
    .flatten()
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
    reveal_with(
        &state,
        peer.map(|Extension(ConnectInfo(addr))| addr),
        &headers,
        request,
        &SystemRunner,
    )
    .await
}

async fn reveal_with<O: Owner>(
    state: &AppState<O>,
    peer: Option<SocketAddr>,
    headers: &HeaderMap,
    request: Request,
    runner: &impl RevealRunner,
) -> Response {
    let Some(platform) = reveal_platform(state, peer, headers) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Some(value) = selected_path(state, &request) else {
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
    if selected_path(state, &request).as_deref() != Some(value.as_str()) {
        return StatusCode::CONFLICT.into_response();
    }
    match run_reveal(runner, platform, &path).await {
        Ok(()) => StatusCode::NO_CONTENT,
        Err(RevealError::Busy) => StatusCode::SERVICE_UNAVAILABLE,
        Err(RevealError::Failed) => StatusCode::BAD_GATEWAY,
    }
    .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        auth::{Auth, cookie_name},
        envelope::OwnerEvent,
        hub::{Hub, connected},
        owner::IpcOwner,
        server::{ServerConfig, Shared},
    };
    use axum::http::header;
    use std::{
        ffi::OsString,
        path::{Path, PathBuf},
        process::ExitStatus,
        sync::{Arc, Mutex},
    };

    #[derive(Clone, Default)]
    struct Runner(Arc<Mutex<Vec<OsString>>>);
    impl RevealRunner for Runner {
        fn explorer_path(&self) -> Option<PathBuf> {
            Some(std::env::temp_dir().join("explorer.exe"))
        }
        async fn run(&self, _: &Path, args: &[OsString]) -> std::io::Result<ExitStatus> {
            self.0.lock().unwrap().extend_from_slice(args);
            #[cfg(unix)]
            use std::os::unix::process::ExitStatusExt;
            #[cfg(windows)]
            use std::os::windows::process::ExitStatusExt;
            Ok(ExitStatus::from_raw(0))
        }
    }

    #[tokio::test]
    async fn reveal_requires_authorized_current_owner_and_resolves_selected_kind() {
        let Some(platform) = Platform::current() else {
            return;
        };
        let root = crate::startup_attempt::ProgressTestDir::new();
        let config = root.path().join("config.toml");
        let data = root.path().join("data");
        std::fs::write(&config, "").unwrap();
        std::fs::create_dir(&data).unwrap();
        let hub = Hub::new();
        let mut cut = connected(
            Some("selected".into()),
            shellboy::protocol::PROTOCOL_VERSION,
            None,
        );
        let OwnerState::Connected { info } = &mut cut else {
            unreachable!()
        };
        info.operation_epoch = Some("current".into());
        hub.apply_events(
            Some((cut, OwnerEvent::Connected)),
            [],
            None,
            vec![],
            Default::default(),
        );
        assert!(hub.publish_locations(
            "selected",
            "current",
            Locations {
                config_path: Some(config.to_str().unwrap().into()),
                data_dir: Some(data.to_str().unwrap().into()),
            }
        ));
        let listen = "127.0.0.1:8751".parse().unwrap();
        let auth = Auth::new("fixture".into());
        let cookie = format!("{}={}", cookie_name(8751), auth.issue_session().unwrap());
        let state = Shared::new(
            Arc::new(IpcOwner::new(data.clone())),
            hub,
            auth,
            ServerConfig {
                listen,
                extra_hosts: vec![],
                debug: false,
                data_dir: data.clone(),
                config_dir: root.path().into(),
            },
        );
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, "127.0.0.1:8751".parse().unwrap());
        headers.insert(header::ORIGIN, "http://127.0.0.1:8751".parse().unwrap());
        let peer = Some("127.0.0.1:50000".parse().unwrap());
        let request = |kind, epoch: &str| Request {
            instance: "selected".into(),
            epoch: epoch.into(),
            kind,
        };
        let runner = Runner::default();
        assert_eq!(
            reveal_with(
                &state,
                peer,
                &headers,
                request(Kind::Configuration, "current"),
                &runner
            )
            .await
            .status(),
            StatusCode::FORBIDDEN
        );
        headers.insert(header::COOKIE, cookie.parse().unwrap());
        assert_eq!(
            reveal_with(
                &state,
                None,
                &headers,
                request(Kind::Configuration, "current"),
                &runner
            )
            .await
            .status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            reveal_with(
                &state,
                peer,
                &headers,
                request(Kind::Configuration, "retired"),
                &runner
            )
            .await
            .status(),
            StatusCode::CONFLICT
        );
        assert!(runner.0.lock().unwrap().is_empty());
        let no_auth = Shared::new(
            state.owner.clone(),
            state.hub.clone(),
            Auth::disabled(),
            ServerConfig {
                listen,
                extra_hosts: vec!["tail.test".into()],
                debug: false,
                data_dir: data.clone(),
                config_dir: root.path().into(),
            },
        );
        let mut browser = headers.clone();
        browser.remove(header::COOKIE);
        for (host, origin) in [
            ("127.0.0.1:8751", "http://cross.test"),
            ("tail.test", "https://tail.test"),
        ] {
            browser.insert(header::HOST, host.parse().unwrap());
            browser.insert(header::ORIGIN, origin.parse().unwrap());
            assert_eq!(
                reveal_with(
                    &no_auth,
                    peer,
                    &browser,
                    request(Kind::Configuration, "current"),
                    &runner
                )
                .await
                .status(),
                StatusCode::FORBIDDEN
            );
            assert!(reveal_platform(&no_auth, peer, &browser).is_none());
        }
        assert!(runner.0.lock().unwrap().is_empty());
        browser.insert(header::HOST, "127.0.0.1:8751".parse().unwrap());
        browser.insert(header::ORIGIN, "http://127.0.0.1:8751".parse().unwrap());
        assert!(reveal_platform(&no_auth, peer, &browser).is_some());
        assert_eq!(
            reveal_with(
                &no_auth,
                peer,
                &browser,
                request(Kind::Configuration, "current"),
                &runner
            )
            .await
            .status(),
            StatusCode::NO_CONTENT
        );
        assert!(!std::mem::take(&mut *runner.0.lock().unwrap()).is_empty());
        for (kind, target) in [(Kind::Configuration, config), (Kind::Data, data)] {
            assert_eq!(
                reveal_with(&state, peer, &headers, request(kind, "current"), &runner)
                    .await
                    .status(),
                StatusCode::NO_CONTENT
            );
            let args = std::mem::take(&mut *runner.0.lock().unwrap());
            let expected = match platform {
                Platform::Linux => target.parent().unwrap().as_os_str().to_owned(),
                Platform::Mac => target.into_os_string(),
                Platform::Windows => {
                    let mut selection = OsString::from("/select,");
                    selection.push(target);
                    selection
                }
            };
            assert_eq!(args.last(), Some(&expected));
        }
    }
}
