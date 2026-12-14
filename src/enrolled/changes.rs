//! A fixed read for the enrolled owner's Thread facts, never a Core event relay.
use super::{
    AppState, BODY_LIMIT, Command, Owner, TIMEOUT, auth, bearer, json_response, person,
    request_body, upstream_request,
};
use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::Response,
};
use serde::{Deserialize, Serialize};
use shellboy_protocol::{
    command_args::EventsWaitArgs,
    event_reply::{EventsWaitResult, EventsWaitStatus},
};

pub(super) const PATH: &str = "/enrolled-read/changes";
const WAIT_MS: u64 = 8_000;
const LIMIT: usize = 64;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Request {
    cursor: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Changes {
    cursor: String,
    reset: bool,
    reconcile: bool,
    thread_ids: Vec<String>,
}

pub(super) async fn handle<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(request): Json<Request>,
) -> Result<Response, StatusCode> {
    if request
        .cursor
        .as_ref()
        .is_some_and(|cursor| cursor.is_empty() || cursor.len() > 1024)
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    let _permit = state
        .global
        .try_acquire()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    tokio::time::timeout(TIMEOUT, async {
        if headers.contains_key(header::AUTHORIZATION) && state.enrolled.issuer.is_some() {
            return issuer(&state, &headers, request).await;
        }
        relay(&state, &headers, request).await
    })
    .await
    .map_err(|_| StatusCode::GATEWAY_TIMEOUT)?
}

async fn issuer<O: Owner>(
    state: &AppState<O>,
    headers: &HeaderMap,
    request: Request,
) -> Result<Response, StatusCode> {
    let token = bearer(headers)?;
    let issuer = state.enrolled.issuer.as_ref().expect("issuer route");
    let mut revoked = {
        let slot = issuer.lock().await;
        if !slot.permits(token) {
            return Err(StatusCode::UNAUTHORIZED);
        }
        state.enrolled.revoked.subscribe()
    };
    // The existing read grant is for this owner, not for a browser-supplied list of IDs.
    let read = state.owner.call(
        Command::EventsWait(EventsWaitArgs {
            change_cursor: request.cursor,
            thread_ids: Vec::new(),
            timeout_ms: WAIT_MS,
            history_display: false,
            history_thread_ids: Vec::new(),
            execution_thread_id: None,
            named_request_recipient: None,
            named_request_fence: None,
            include_text: false,
            include_reasoning_activity: false,
            include_output: false,
        }),
        None,
        None,
    );
    let response = tokio::select! {
        _ = state.cancel.cancelled() => return Err(StatusCode::SERVICE_UNAVAILABLE),
        _ = revoked.changed() => return Err(StatusCode::UNAUTHORIZED),
        result = read => result.map_err(|_| StatusCode::BAD_GATEWAY)?,
    };
    let events: EventsWaitResult =
        serde_json::from_value(response.result.ok_or(StatusCode::BAD_GATEWAY)?)
            .map_err(|_| StatusCode::BAD_GATEWAY)?;
    let changes = project(events)?;
    let slot = issuer.lock().await;
    if !slot.permits(token) || revoked.has_changed().unwrap_or(true) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    Ok(json_response(changes))
}

fn project(events: EventsWaitResult) -> Result<Changes, StatusCode> {
    if events.changes.len() > LIMIT {
        return Err(StatusCode::BAD_GATEWAY);
    }
    let mut reconcile = events.retention_changed;
    let thread_ids = events
        .changes
        .into_iter()
        .filter_map(|change| {
            let covered = change
                .summary
                .map(|image| image.summary)
                .filter(|row| row.thread_id == change.thread_id && row.archived_at.is_none());
            reconcile |= covered.is_none();
            covered.map(|row| row.thread_id)
        })
        .collect();
    Ok(Changes {
        cursor: events.change_cursor,
        reset: matches!(events.status, EventsWaitStatus::ResyncRequired),
        reconcile,
        thread_ids,
    })
}

async fn relay<O: Owner>(
    state: &AppState<O>,
    headers: &HeaderMap,
    request: Request,
) -> Result<Response, StatusCode> {
    let browser = person(state, headers)?;
    let upstream = state
        .enrolled
        .upstream
        .as_ref()
        .ok_or(StatusCode::NOT_FOUND)?;
    let owner = upstream.origin.origin().ascii_serialization();
    let denied = || json_response(serde_json::json!({"state": "sign_in_needed", "owner": owner}));
    let token = {
        let slot = upstream.session.lock().await;
        let Some(session) = slot
            .as_ref()
            .filter(|slot| auth::same(&slot.browser, &browser))
        else {
            return Ok(denied());
        };
        session.bearer.clone()
    };
    // Never hold the one-operation session lock while waiting for a question to change.
    let call = request_body(upstream.request(PATH).bearer_auth(&token), &request)?;
    let reply = upstream_request::<Changes>(call, &state.cancel, BODY_LIMIT).await;
    let mut slot = upstream.session.lock().await;
    if !slot.as_ref().is_some_and(|session| {
        auth::same(&session.browser, &browser) && auth::same(&session.bearer, &token)
    }) {
        return Ok(denied());
    }
    match reply {
        Ok(page) => Ok(json_response(
            serde_json::json!({"state": "ready", "owner": owner, "page": page}),
        )),
        Err(StatusCode::UNAUTHORIZED) => {
            *slot = None;
            Ok(denied())
        }
        Err(error) => Err(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        enrolled::grant::Slot,
        hub::Hub,
        server::{ServerConfig, Shared},
    };
    use serde_json::{Value, json};
    use shellboy::protocol::{ApiError, Origin, Response as OwnerResponse};
    use std::sync::Arc;
    use tokio::sync::Notify;

    #[test]
    fn projection_reconciles_unknown_membership_without_exposing_keys_or_core_payloads() {
        let reply: EventsWaitResult = serde_json::from_value(json!({
            "status":"changed", "change_cursor":"opaque", "changes":[{"thread_id":"thread", "seq":4}],
            "more":true, "config_changed":true, "index_changed":true, "retention_changed":false,
            "output":[{"thread_id":"thread","execution_id":"private-output","output_at":"now","seq":4}]
        })).unwrap();
        assert_eq!(
            serde_json::to_value(project(reply).unwrap()).unwrap(),
            json!({
                "cursor":"opaque", "reset":false, "reconcile":true, "thread_ids":[]
            })
        );
    }

    #[test]
    fn retention_loss_reconciles_without_keys_but_quiet_advances_do_not() {
        for retention_changed in [false, true] {
            let reply = serde_json::from_value(json!({
                "status":"changed", "change_cursor":"opaque", "changes":[], "more":false,
                "config_changed":false, "index_changed":false, "retention_changed":retention_changed
            }))
            .unwrap();
            assert_eq!(
                serde_json::to_value(project(reply).unwrap()).unwrap(),
                json!({"cursor":"opaque", "reset":false, "reconcile":retention_changed, "thread_ids":[]})
            );
        }
    }

    #[test]
    fn projection_keeps_only_proven_keys_and_one_scoped_indication() {
        let summary = |id: &str, archived_at: Option<&str>| {
            json!({
                "thread_id":id, "title":"not an enrolled change fact", "state":"running",
                "activity":"running", "cwd":"/", "excerpt":"", "updated_at":"now",
                "has_children":false, "archived_at":archived_at, "active":true, "detail_revision":0,
                "awaiting_replies":0, "awaiting_named_count":0, "awaiting_thread_count":0,
                "awaiting_replies_count_exact":true, "awaiting_named_count_exact":true,
                "awaiting_thread_count_exact":true
            })
        };
        let reply = serde_json::from_value(json!({
            "status":"changed", "change_cursor":"opaque", "more":false,
            "config_changed":false, "index_changed":false, "retention_changed":false, "changes":[
                {"thread_id":"covered", "seq":1, "summary":summary("covered", None)},
                {"thread_id":"archived", "seq":2, "summary":summary("archived", Some("now"))},
                {"thread_id":"mismatched", "seq":3, "summary":summary("different", None)}
            ]
        }))
        .unwrap();
        let cut = project(reply).unwrap();
        assert!(cut.reconcile);
        assert_eq!(cut.thread_ids, ["covered"]);
        let wire = serde_json::to_value(cut).unwrap();
        assert!(!wire.to_string().contains("not an enrolled change fact"));
    }

    struct Waiting {
        entered: Notify,
        dropped: Notify,
    }

    impl Owner for Waiting {
        async fn call(
            &self,
            command: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Result<OwnerResponse<Value>, ApiError> {
            let Command::EventsWait(args) = command else {
                panic!("only changes may wait")
            };
            assert_eq!(args.change_cursor.as_deref(), Some("opaque"));
            assert!(!args.include_output);
            assert!(args.history_thread_ids.is_empty());
            struct OnDrop<'a>(&'a Notify);
            impl Drop for OnDrop<'_> {
                fn drop(&mut self) {
                    self.0.notify_one();
                }
            }
            let _drop = OnDrop(&self.dropped);
            self.entered.notify_one();
            std::future::pending().await
        }
    }

    #[tokio::test]
    async fn revoking_the_grant_cancels_the_admitted_owner_wait() {
        let core = Arc::new(Waiting {
            entered: Notify::new(),
            dropped: Notify::new(),
        });
        let mut state = Shared::new(
            core.clone(),
            Hub::new(),
            auth::Auth::new("unused".into()),
            ServerConfig {
                listen: "127.0.0.1:0".parse().unwrap(),
                extra_hosts: vec![],
                debug: false,
                data_dir: Default::default(),
                config_dir: Default::default(),
            },
        );
        Arc::get_mut(&mut state)
            .unwrap()
            .configure_enrolled_read(true, None)
            .unwrap();
        let code = "c".repeat(64);
        let now = std::time::Instant::now();
        let mut slot = Slot::Pending {
            code: super::super::digest(&code),
            expires: now + TIMEOUT,
            answer: false,
        };
        let grant = slot.redeem(&code, now).unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            header::AUTHORIZATION,
            format!("Bearer {}", grant.bearer).parse().unwrap(),
        );
        let issuer_slot = state.enrolled.issuer.as_ref().unwrap();
        *issuer_slot.lock().await = slot;
        let serve = {
            let state = state.clone();
            tokio::spawn(async move {
                handle(
                    State(state),
                    headers,
                    Json(Request {
                        cursor: Some("opaque".into()),
                    }),
                )
                .await
            })
        };
        core.entered.notified().await;
        {
            let mut slot = issuer_slot.lock().await;
            super::super::revoke_slot(&state.enrolled, &mut slot);
        }
        assert_eq!(serve.await.unwrap().unwrap_err(), StatusCode::UNAUTHORIZED);
        core.dropped.notified().await;
    }
}
