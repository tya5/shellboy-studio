//! A fixed read for the enrolled owner's Thread facts, never a Core event relay.
use super::{
    AppState, BODY_LIMIT, Command, Owner, TIMEOUT, auth, bearer, json_response, person,
    request_body, tree, upstream_reply,
};
use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::Response,
};
use serde::{Deserialize, Serialize};
use shellboy_protocol::{
    command_args::{EventsWaitArgs, NamedRequestFence},
    event_reply::{
        EventsWaitResult, EventsWaitStatus, NamedRequestDisposition, NamedRequestFenceResult,
    },
};

pub(super) const PATH: &str = "/enrolled-read/changes";
pub(super) const NAMED_RELAY_PATH: &str = "/enrolled-read/question-changes";
pub(super) const NAMED_PATH: &str = "/enrolled-read/human-question-changes";
const WAIT_MS: u64 = 8_000;
const LIMIT: usize = 64;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Request {
    cursor: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    named: Option<NamedDemand>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct NamedDemand {
    grant: String,
    fence: Option<NamedRequestFence>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct NamedChanges {
    grant: String,
    instance: String,
    epoch: String,
    fence: Option<NamedRequestFenceResult>,
    unit_cursor: Option<String>,
    gap: bool,
    facts: Vec<NamedFact>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct NamedFact {
    message_id: String,
    disposition: NamedRequestDisposition,
    #[serde(skip_serializing_if = "Option::is_none")]
    row: Option<super::answer::Question>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Changes {
    cursor: String,
    reset: bool,
    reconcile: bool,
    thread_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    named: Option<NamedChanges>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ReadRequest {
    cursor: Option<String>,
}

#[derive(Clone, Copy)]
enum Route {
    Read,
    NamedIssuer,
    NamedRelay,
}

pub(super) async fn handle<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(request): Json<ReadRequest>,
) -> Result<Response, StatusCode> {
    handle_route(
        state,
        headers,
        Request {
            cursor: request.cursor,
            named: None,
        },
        Route::Read,
    )
    .await
}

pub(super) async fn handle_named<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(request): Json<Request>,
) -> Result<Response, StatusCode> {
    handle_route(state, headers, request, Route::NamedIssuer).await
}

pub(super) async fn handle_named_relay<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(request): Json<Request>,
) -> Result<Response, StatusCode> {
    handle_route(state, headers, request, Route::NamedRelay).await
}

async fn handle_route<O: Owner>(
    state: AppState<O>,
    headers: HeaderMap,
    request: Request,
    route: Route,
) -> Result<Response, StatusCode> {
    if !matches!(route, Route::Read) && request.named.is_none() {
        return Err(StatusCode::BAD_REQUEST);
    }
    let token_ok = |cursor: &str| !cursor.is_empty() && cursor.len() <= 1024;
    if request
        .cursor
        .as_deref()
        .is_some_and(|cursor| !token_ok(cursor))
        || request.named.as_ref().is_some_and(|named| {
            !super::valid_hex(&named.grant)
                || named.fence.as_ref().is_some_and(|fence| {
                    request.cursor.is_none()
                        || !token_ok(&fence.page_cursor)
                        || fence
                            .unit_cursor
                            .as_deref()
                            .is_some_and(|cursor| !token_ok(cursor))
                })
        })
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    let _permit = state
        .global
        .try_acquire()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    tokio::time::timeout(TIMEOUT, async {
        match route {
            Route::NamedIssuer => issuer(&state, &headers, request).await,
            Route::Read
                if headers.contains_key(header::AUTHORIZATION)
                    && state.enrolled.issuer.is_some() =>
            {
                issuer(&state, &headers, request).await
            }
            _ => relay(&state, &headers, request).await,
        }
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
        if let Some(named) = &request.named
            && !auth::same(&slot.answer(token)?.tag, &named.grant)
        {
            return Err(StatusCode::CONFLICT);
        }
        state.enrolled.revoked.subscribe()
    };
    let opening = request.cursor.is_none() && request.named.is_none();
    // The existing read grant is for this owner, not for a browser-supplied list of IDs.
    let command = Command::EventsWait(EventsWaitArgs {
        execution_thread_id: None,
        named_request_recipient: request.named.as_ref().map(|_| "human".into()),
        named_request_fence: request.named.as_ref().and_then(|named| named.fence.clone()),
        change_cursor: request.cursor,
        thread_ids: Vec::new(),
        timeout_ms: WAIT_MS,
        history_display: false,
        history_thread_ids: Vec::new(),
        outputs_thread_ids: Vec::new(),
        include_text: false,
        include_reasoning_activity: false,
        include_calls: false,
        include_output: false,
    });
    let read = async {
        if request.named.is_some() {
            state
                .owner
                .call_with_welcome(command, None, None)
                .await
                .map(|(owner, response)| (Some(owner), response))
        } else {
            state
                .owner
                .call(command, None, None)
                .await
                .map(|response| (None, response))
        }
    };
    let (owner, response) = tokio::select! {
        _ = state.cancel.cancelled() => return Err(StatusCode::SERVICE_UNAVAILABLE),
        _ = revoked.changed() => return Err(StatusCode::UNAUTHORIZED),
        result = read => result.map_err(|_| StatusCode::BAD_GATEWAY)?,
    };
    let events: EventsWaitResult =
        serde_json::from_value(response.result.ok_or(StatusCode::BAD_GATEWAY)?)
            .map_err(|_| StatusCode::BAD_GATEWAY)?;
    let named = match (request.named, owner) {
        (Some(named), Some(owner)) => Some(project_named(
            &events,
            named.grant,
            owner.instance_id,
            owner.operation_epoch,
        )?),
        _ => None,
    };
    let mut changes = project(events)?;
    changes.named = named;
    let slot = issuer.lock().await;
    if !slot.permits(token) || revoked.has_changed().unwrap_or(true) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    let mut response = json_response(changes);
    if opening {
        tree::advertise(&mut response);
    }
    Ok(response)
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
        named: None,
    })
}

fn project_named(
    events: &EventsWaitResult,
    grant: String,
    instance: String,
    epoch: String,
) -> Result<NamedChanges, StatusCode> {
    let invalid = StatusCode::BAD_GATEWAY;
    let mut facts = Vec::new();
    let mut gap = false;
    if let Some(changes) = &events.named_request_changes {
        gap = changes.gap;
        if changes.facts.len() > LIMIT || (gap && !changes.facts.is_empty()) {
            return Err(invalid);
        }
        for fact in &changes.facts {
            if fact.recipient != "human"
                || fact.message_id.is_empty()
                || fact.message_id.len() > 128
            {
                return Err(invalid);
            }
            let row = match (&fact.disposition, &fact.row) {
                (NamedRequestDisposition::Pending, Some(row))
                    if row["message_id"] == fact.message_id =>
                {
                    Some(super::answer::question(row.clone())?)
                }
                (NamedRequestDisposition::Pending, _) | (_, Some(_)) => return Err(invalid),
                (_, None) => None,
            };
            facts.push(NamedFact {
                message_id: fact.message_id.clone(),
                disposition: fact.disposition,
                row,
            });
        }
    }
    if events
        .named_request_unit_cursor
        .as_ref()
        .is_some_and(|cursor| cursor.is_empty() || cursor.len() > 1024)
        || (events.named_request_unit_cursor.is_some() != !facts.is_empty())
    {
        return Err(invalid);
    }
    Ok(NamedChanges {
        grant,
        instance,
        epoch,
        fence: events.named_request_fence.clone(),
        unit_cursor: events.named_request_unit_cursor.clone(),
        gap,
        facts,
    })
}

async fn relay<O: Owner>(
    state: &AppState<O>,
    headers: &HeaderMap,
    mut request: Request,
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
        if request.named.as_ref().is_some_and(|named| {
            !session
                .answer
                .as_ref()
                .is_some_and(|tag| auth::same(tag, &named.grant))
        }) {
            request.named = None;
        }
        session.bearer.clone()
    };
    // Never hold the one-operation session lock while waiting for a question to change.
    let route = if request.named.is_some() {
        NAMED_PATH
    } else {
        PATH
    };
    let call = request_body(upstream.request(route).bearer_auth(&token), &request)?;
    let opening = request.cursor.is_none() && request.named.is_none();
    let reply = upstream_reply::<Changes, _>(call, &state.cancel, BODY_LIMIT, |headers| {
        opening
            && headers
                .get(tree::CAPABILITY_HEADER)
                .is_some_and(|value| value == tree::CAPABILITY)
    })
    .await;
    let mut slot = upstream.session.lock().await;
    if !slot.as_ref().is_some_and(|session| {
        auth::same(&session.browser, &browser) && auth::same(&session.bearer, &token)
    }) {
        return Ok(denied());
    }
    match reply {
        Ok((page, supported)) => {
            let mut response =
                json_response(serde_json::json!({"state": "ready", "owner": owner, "page": page}));
            if supported {
                tree::advertise(&mut response);
            }
            Ok(response)
        }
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

    struct Quiet;

    impl Owner for Quiet {
        async fn call(
            &self,
            command: Command,
            _: Option<String>,
            _: Option<Origin>,
        ) -> Result<OwnerResponse<Value>, ApiError> {
            assert!(matches!(command, Command::EventsWait(_)));
            Ok(OwnerResponse::success(
                "read",
                json!({
                    "status":"changed", "change_cursor":"opaque", "changes":[], "more":false,
                    "config_changed":false, "index_changed":false, "retention_changed":false
                }),
            ))
        }
    }

    #[tokio::test]
    async fn tree_capability_crosses_only_an_advertised_opening_watch() {
        let make_state = |issuer, upstream| {
            let mut state = Shared::new(
                Arc::new(Quiet),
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
                .configure_enrolled_read(issuer, upstream)
                .unwrap();
            state
        };
        let issuer_state = make_state(true, None);
        let code = "c".repeat(64);
        let now = std::time::Instant::now();
        let mut slot = Slot::Pending {
            code: super::super::digest(&code),
            expires: now + TIMEOUT,
            answer: false,
        };
        let grant = slot.redeem(&code, now).unwrap();
        *issuer_state.enrolled.issuer.as_ref().unwrap().lock().await = slot;
        let mut bearer_headers = HeaderMap::new();
        bearer_headers.insert(
            header::AUTHORIZATION,
            format!("Bearer {}", grant.bearer).parse().unwrap(),
        );
        let request = |cursor: Option<&str>| {
            Json(ReadRequest {
                cursor: cursor.map(str::to_owned),
            })
        };
        for (cursor, advertised) in [(None, true), (Some("opaque"), false)] {
            let response = handle(
                State(issuer_state.clone()),
                bearer_headers.clone(),
                request(cursor),
            )
            .await
            .unwrap();
            assert_eq!(
                response.headers().contains_key(tree::CAPABILITY_HEADER),
                advertised
            );
        }

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let relay_state = make_state(false, Some(address.as_str()));
        let browser = relay_state.auth.issue_session().unwrap();
        let mut browser_headers = HeaderMap::new();
        browser_headers.insert(
            header::COOKIE,
            format!(
                "{}={browser}",
                auth::cookie_name(relay_state.config.listen.port())
            )
            .parse()
            .unwrap(),
        );
        *relay_state
            .enrolled
            .upstream
            .as_ref()
            .unwrap()
            .session
            .lock()
            .await = Some(super::super::Session {
            browser,
            bearer: grant.bearer,
            answer: None,
        });
        let app = axum::Router::new().route(
            PATH,
            axum::routing::post(|Json(watch): Json<Request>| async move {
                let mut response = json_response(
                    json!({"cursor":"opaque", "reset":false, "reconcile":false, "thread_ids":[]}),
                );
                match watch.cursor.as_deref() {
                    None => tree::advertise(&mut response),
                    Some("opaque") => tree::advertise(&mut response), // Never forward a capability on continuation.
                    _ => {}
                }
                response
            }),
        );
        let legacy = axum::Router::new().route(
            PATH,
            axum::routing::post(|| async {
                json_response(
                    json!({"cursor":"opaque", "reset":false, "reconcile":false, "thread_ids":[]}),
                )
            }),
        );
        let server = tokio::spawn(async { axum::serve(listener, app).await.unwrap() });
        for (cursor, advertised) in [(None, true), (Some("opaque"), false)] {
            let response = handle(
                State(relay_state.clone()),
                browser_headers.clone(),
                request(cursor),
            )
            .await
            .unwrap();
            assert_eq!(
                response.headers().contains_key(tree::CAPABILITY_HEADER),
                advertised
            );
        }
        server.abort();
        let _ = server.await;

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let legacy_relay = make_state(false, Some(address.as_str()));
        let browser = legacy_relay.auth.issue_session().unwrap();
        browser_headers.insert(
            header::COOKIE,
            format!(
                "{}={browser}",
                auth::cookie_name(legacy_relay.config.listen.port())
            )
            .parse()
            .unwrap(),
        );
        *legacy_relay
            .enrolled
            .upstream
            .as_ref()
            .unwrap()
            .session
            .lock()
            .await = Some(super::super::Session {
            browser,
            bearer: "fixture".into(),
            answer: None,
        });
        let server = tokio::spawn(async { axum::serve(listener, legacy).await.unwrap() });
        let response = handle(State(legacy_relay), browser_headers, request(None))
            .await
            .unwrap();
        assert!(!response.headers().contains_key(tree::CAPABILITY_HEADER));
        server.abort();
        let _ = server.await;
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
                    Json(ReadRequest {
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
