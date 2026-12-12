//! The only write behind enrollment: reply to one saved named human question.
mod receipt;

use super::{
    AppState, Enrolled, Owner, TIMEOUT, auth, bearer, json_response, person, request_body,
    upstream_request, valid_hex,
};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode},
    response::Response,
    routing::post,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use shellboy::protocol::{
    Command, DeliveryStatus, ErrorCode, MessageDetails, MessageListArgs, MessageListPage,
    MessageListReplyState, MessageReplyArgs, MessageTarget,
};
use std::future::Future;

const QUESTIONS: &str = "/enrolled-read/human-questions";
const ANSWER: &str = "/enrolled-read/answer-human";
const CHECK: &str = "/enrolled-read/check-human-answer";
const QUESTION_LIMIT: u32 = 16;
const TEXT_LIMIT: usize = 64 * 1024;
const REQUEST_LIMIT: usize = 6 * TEXT_LIMIT + 4096; // worst-case JSON escaping

pub(super) fn routes<O: Owner>(
    mut router: Router<AppState<O>>,
    enrolled: &Enrolled,
) -> Router<AppState<O>> {
    if enrolled.issuer.is_some() {
        router = router
            .route(
                QUESTIONS,
                post(questions::<O>).layer(DefaultBodyLimit::max(4096)),
            )
            .route(
                ANSWER,
                post(answer::<O>).layer(DefaultBodyLimit::max(REQUEST_LIMIT)),
            )
            .route(CHECK, post(check::<O>).layer(DefaultBodyLimit::max(4096)));
    }
    if enrolled.upstream.is_some() {
        router = router
            .route(
                "/enrolled-read/questions",
                post(relay_questions::<O>).layer(DefaultBodyLimit::max(4096)),
            )
            .route(
                "/enrolled-read/answer",
                post(relay_answer::<O>).layer(DefaultBodyLimit::max(REQUEST_LIMIT)),
            )
            .route(
                "/enrolled-read/check-answer",
                post(relay_check::<O>).layer(DefaultBodyLimit::max(4096)),
            );
    }
    router
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct QuestionsRequest {
    cursor: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
struct Question {
    thread_id: String,
    message_id: String,
    excerpt: String,
    text_answer: bool,
}

#[derive(Debug, Serialize, Deserialize)]
struct Questions {
    grant: String,
    instance: String,
    epoch: String,
    items: Vec<Question>,
    next_cursor: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Target {
    grant: String,
    instance: String,
    epoch: String,
    thread_id: String,
    message_id: String,
    attempt: String,
}

impl Target {
    fn valid(&self) -> bool {
        valid_hex(&self.grant)
            && valid_hex(&self.attempt)
            && [&self.instance, &self.thread_id, &self.message_id]
                .iter()
                .all(|id| !id.is_empty() && id.len() <= 128)
            && self
                .epoch
                .rsplit_once('.')
                .is_some_and(|(instance, counter)| {
                    instance == self.instance && counter.parse::<u64>().is_ok()
                })
            && self.epoch.len() <= 160
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Answer {
    target: Target,
    text: String,
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Outcome {
    Answered,
    Stale,
    Refused,
    NotSent,
    Unconfirmed,
}

async fn bounded<O: Owner, T>(
    state: &AppState<O>,
    work: impl Future<Output = T>,
) -> Result<T, StatusCode> {
    tokio::select! {
        _ = state.cancel.cancelled() => Err(StatusCode::SERVICE_UNAVAILABLE),
        result = tokio::time::timeout(TIMEOUT, work) => result.map_err(|_| StatusCode::GATEWAY_TIMEOUT),
    }
}

async fn answer_grant<O: Owner>(
    state: &AppState<O>,
    bearer: &str,
    expected: Option<&str>,
) -> Result<(String, String), StatusCode> {
    let slot = state
        .enrolled
        .issuer
        .as_ref()
        .expect("issuer route")
        .lock()
        .await;
    let grant = slot.answer(bearer)?;
    if expected.is_some_and(|tag| !auth::same(tag, &grant.tag)) {
        return Err(StatusCode::CONFLICT);
    }
    Ok((grant.tag.clone(), grant.key.clone()))
}

fn question(row: Value) -> Result<Question, StatusCode> {
    let malformed = StatusCode::BAD_GATEWAY;
    if row["recipient"]["kind"] != "name"
        || row["recipient"]["name"] != "human"
        || row["sender"]["kind"] != "model"
        || row["sender"]["thread_id"] != row["asked_by"]
        || row["reply"]["state"] != "pending"
    {
        return Err(malformed);
    }
    let id = |field: &str| {
        row[field]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 128)
            .map(str::to_owned)
            .ok_or(malformed)
    };
    Ok(Question {
        thread_id: id("asked_by")?,
        message_id: id("message_id")?,
        excerpt: row["excerpt"].as_str().ok_or(malformed)?.to_owned(),
        text_answer: row.get("answer_schema").is_none(),
    })
}

async fn questions<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(request): Json<QuestionsRequest>,
) -> Result<Response, StatusCode> {
    let bearer = bearer(&headers)?;
    let _permit = state
        .global
        .try_acquire()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    bounded(&state, async {
        let (grant, _) = answer_grant(&state, bearer, None).await?;
        let (owner, reply) = state
            .owner
            .call_with_welcome(
                Command::MessageList(MessageListArgs {
                    reply_state: Some(MessageListReplyState::Awaiting),
                    owed_by_thread_id: None,
                    asked_by_thread_id: None,
                    to: Some("human".into()),
                    limit: QUESTION_LIMIT,
                    cursor: request.cursor,
                }),
                None,
                None,
            )
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?;
        let page: MessageListPage =
            serde_json::from_value(reply.result.ok_or(StatusCode::BAD_GATEWAY)?)
                .map_err(|_| StatusCode::BAD_GATEWAY)?;
        if page.items.len() > QUESTION_LIMIT as usize {
            return Err(StatusCode::BAD_GATEWAY);
        }
        let items = page
            .items
            .into_iter()
            .map(question)
            .collect::<Result<Vec<_>, _>>()?;
        Ok(json_response(Questions {
            grant,
            instance: owner.instance_id,
            epoch: owner.operation_epoch,
            items,
            next_cursor: page.next_cursor,
        }))
    })
    .await?
}

fn eligible(message: &MessageDetails, target: &Target) -> bool {
    message.message_id == target.message_id
        && message.thread_id == target.thread_id
        && message.named_recipient.as_deref() == Some("human")
        && message.expect_reply
        && message.delivery_status == DeliveryStatus::Applied
        && message.answer_schema.is_none()
        && message
            .reply
            .as_ref()
            .is_some_and(|reply| reply["state"] == "pending")
}

async fn answer<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(request): Json<Answer>,
) -> Result<Response, StatusCode> {
    let bearer = bearer(&headers)?;
    let _permit = state
        .global
        .try_acquire()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let target = &request.target;
    if !target.valid() || request.text.trim().is_empty() || request.text.len() > TEXT_LIMIT {
        return Ok(json_response(Outcome::Refused));
    }
    let mut admitted = false;
    let result = bounded(&state, async {
        let (_, key) = answer_grant(&state, bearer, Some(&target.grant)).await?;
        let operation = receipt::operation(&key, target);
        if receipt::check(state.owner.as_ref(), target, &operation).await == Outcome::Answered {
            answer_grant(&state, bearer, Some(&target.grant)).await?;
            return Ok::<_, StatusCode>(Outcome::Answered);
        }
        let evidence = state
            .owner
            .call_selected(
                &target.instance,
                Command::MessageGet(MessageTarget {
                    message_id: target.message_id.clone(),
                    source_thread_id: None,
                }),
                None,
                None,
            )
            .await;
        let details = match evidence {
            Ok(response) if response.ok => response
                .result
                .and_then(|result| serde_json::from_value::<MessageDetails>(result).ok()),
            Ok(response)
                if response
                    .error
                    .is_some_and(|err| err.code == ErrorCode::TargetUnavailable) =>
            {
                return Ok(Outcome::Stale);
            }
            _ => return Ok(Outcome::NotSent),
        };
        let Some(details) = details else {
            return Ok(Outcome::NotSent);
        };
        if !eligible(&details, target) {
            return Ok(Outcome::Stale);
        }
        // The exact message's recipient is immutable. Core owns the final pending-state race.
        answer_grant(&state, bearer, Some(&target.grant)).await?;
        admitted = true;
        let reply = state
            .owner
            .call_selected(
                &target.instance,
                Command::MessageReply(MessageReplyArgs::Text {
                    message_id: target.message_id.clone(),
                    text: request.text,
                    sender_label: None,
                }),
                Some(operation.clone()),
                None,
            )
            .await;
        Ok(match reply {
            Ok(reply)
                if reply.operation_id == operation
                    && reply.ok
                    && receipt::matches_reply(reply.result, target) =>
            {
                Outcome::Answered
            }
            Ok(reply) if reply.operation_id == operation && !reply.ok => {
                match reply.error.map(|e| e.code) {
                    Some(ErrorCode::TargetUnavailable | ErrorCode::InvalidState) => Outcome::Stale,
                    Some(ErrorCode::InputLimit | ErrorCode::InvalidArgument) => Outcome::Refused,
                    _ => Outcome::Unconfirmed,
                }
            }
            _ => Outcome::Unconfirmed,
        })
    })
    .await;
    Ok(json_response(match result {
        Ok(outcome) => outcome?,
        Err(_) if admitted => Outcome::Unconfirmed,
        Err(_) => Outcome::NotSent,
    }))
}

async fn check<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(target): Json<Target>,
) -> Result<Response, StatusCode> {
    let bearer = bearer(&headers)?;
    let _permit = state
        .global
        .try_acquire()
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    if !target.valid() {
        return Err(StatusCode::BAD_REQUEST);
    }
    bounded(&state, async {
        let (_, key) = answer_grant(&state, bearer, Some(&target.grant)).await?;
        Ok(json_response(
            receipt::check(
                state.owner.as_ref(),
                &target,
                &receipt::operation(&key, &target),
            )
            .await,
        ))
    })
    .await?
}

async fn relay_questions<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(request): Json<QuestionsRequest>,
) -> Result<Response, StatusCode> {
    relay::<O, Questions>(&state, &headers, QUESTIONS, &request, None).await
}
async fn relay_answer<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(request): Json<Answer>,
) -> Result<Response, StatusCode> {
    relay::<O, Outcome>(
        &state,
        &headers,
        ANSWER,
        &request,
        Some(&request.target.grant),
    )
    .await
}
async fn relay_check<O: Owner>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(target): Json<Target>,
) -> Result<Response, StatusCode> {
    relay::<O, Outcome>(&state, &headers, CHECK, &target, Some(&target.grant)).await
}

async fn relay<O: Owner, T: serde::de::DeserializeOwned + Serialize>(
    state: &AppState<O>,
    headers: &HeaderMap,
    route: &str,
    body: &impl Serialize,
    grant: Option<&str>,
) -> Result<Response, StatusCode> {
    let browser = person(state, headers)?;
    let upstream = state.enrolled.upstream.as_ref().expect("upstream route");
    let owner = upstream.origin.origin().ascii_serialization();
    let response = |state| json_response(serde_json::json!({"state": state, "owner": owner}));
    let Ok(_permit) = state.global.try_acquire() else {
        return Ok(response("not_sent"));
    };
    let mut slot = match bounded(state, upstream.session.lock()).await {
        Ok(slot) => slot,
        Err(_) => return Ok(response("not_sent")),
    };
    let Some(session) = slot.as_ref().filter(|s| auth::same(&s.browser, &browser)) else {
        return Ok(response("sign_in_needed"));
    };
    let Some(tag) = session.answer.as_deref() else {
        return Ok(response("read_only"));
    };
    if grant.is_some_and(|expected| !auth::same(tag, expected)) {
        return Ok(response("grant_changed"));
    }
    let request = request_body(upstream.request(route).bearer_auth(&session.bearer), body)?;
    match upstream_request::<T>(request, &state.cancel, super::BODY_LIMIT).await {
        Ok(result) => Ok(json_response(
            serde_json::json!({"state": "ready", "owner": owner, "result": result}),
        )),
        Err(StatusCode::UNAUTHORIZED) => {
            *slot = None;
            Ok(response("sign_in_needed"))
        }
        Err(StatusCode::FORBIDDEN) => Ok(response("read_only")),
        Err(StatusCode::CONFLICT) => Ok(response("grant_changed")),
        Err(_) => Ok(response(if route == ANSWER {
            "unconfirmed"
        } else {
            "unavailable"
        })),
    }
}
