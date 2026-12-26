//! The only write behind enrollment: reply to one saved named human question.
mod projection;
pub(super) use projection::{Question, question};
mod receipt;
#[cfg(test)]
mod tests;

use projection::{Questions, QuestionsRequest, questions};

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
use shellboy::protocol::{
    Command, DeliveryStatus, ErrorCode, MessageDetails, MessageReplyArgs, MessageTarget,
};
use shellboy_protocol::sender::SenderKind;
use std::future::Future;

const QUESTIONS: &str = "/enrolled-read/human-questions";
const ANSWER: &str = "/enrolled-read/answer-human";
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
            );
    }
    if enrolled.upstream.is_some() {
        router = router
            .route(
                "/enrolled-read/questions",
                post(relay::<O, QuestionsRequest>).layer(DefaultBodyLimit::max(4096)),
            )
            .route(
                "/enrolled-read/answer",
                post(relay::<O, Answer>).layer(DefaultBodyLimit::max(REQUEST_LIMIT)),
            );
    }
    router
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

/// Delivery evidence for this submission, independent of whether the question is still open.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Outcome {
    Answered,
    NotAnswered,
    NotApplied,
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

fn eligible(message: &MessageDetails, target: &Target) -> bool {
    message.message_id == target.message_id
        && message.thread_id == target.thread_id
        && message.sender.kind == SenderKind::Model
        && message.sender.thread_id.as_deref() == Some(&target.thread_id)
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
    let Ok(_permit) = state.global.try_acquire() else {
        return Ok(json_response(Outcome::NotApplied));
    };
    let target = &request.target;
    if !target.valid() || request.text.trim().is_empty() || request.text.len() > TEXT_LIMIT {
        return Ok(json_response(Outcome::NotApplied));
    }
    let result = bounded(&state, async {
        let (_, key) = answer_grant(&state, bearer, Some(&target.grant)).await?;
        let operation = receipt::operation(&key, target);
        match receipt::lookup(state.owner.as_ref(), target, &operation).await {
            receipt::Lookup::Answered => {
                answer_grant(&state, bearer, Some(&target.grant)).await?;
                return Ok::<_, StatusCode>(Outcome::Answered);
            }
            receipt::Lookup::NotFound => (),
            receipt::Lookup::Unknown => return Ok(Outcome::NotAnswered),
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
            _ => None,
        };
        let Some(details) = details else {
            return Ok(Outcome::NotAnswered);
        };
        if !eligible(&details, target) {
            return Ok(Outcome::NotApplied);
        }
        // The exact message's recipient is immutable. Core owns the final pending-state race.
        answer_grant(&state, bearer, Some(&target.grant)).await?;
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
                    && receipt::matches_reply(reply.result.as_ref(), target) =>
            {
                Outcome::Answered
            }
            Ok(reply)
                if reply.operation_id == operation
                    && !reply.ok
                    && reply.error.as_ref().is_some_and(|error| {
                        matches!(
                            error.code,
                            ErrorCode::TargetUnavailable
                                | ErrorCode::InvalidArgument
                                | ErrorCode::InputLimit
                        )
                    }) =>
            {
                Outcome::NotApplied
            }
            _ => Outcome::NotAnswered,
        })
    })
    .await;
    Ok(json_response(match result {
        Ok(outcome) => outcome?,
        Err(_) => Outcome::NotAnswered,
    }))
}

// The two relay edges differ for an answer: only a refusal before forwarding proves non-delivery.
trait RelayOperation: Serialize {
    type Reply: serde::de::DeserializeOwned + Serialize;
    const PATH: &'static str;
    const FAILED: &'static str;
    const NOT_FORWARDED: &'static str = Self::FAILED;
    fn grant(&self) -> Option<&str> {
        None
    }
}

impl RelayOperation for QuestionsRequest {
    type Reply = Questions;
    const PATH: &'static str = QUESTIONS;
    const FAILED: &'static str = "unavailable";
}

impl RelayOperation for Answer {
    type Reply = Outcome;
    const PATH: &'static str = ANSWER;
    const FAILED: &'static str = "not_answered";
    const NOT_FORWARDED: &'static str = "not_applied";
    fn grant(&self) -> Option<&str> {
        Some(&self.target.grant)
    }
}

async fn relay<O: Owner, R: RelayOperation>(
    State(state): State<AppState<O>>,
    headers: HeaderMap,
    Json(request): Json<R>,
) -> Result<Response, StatusCode> {
    let browser = person(&state, &headers)?;
    let upstream = state.enrolled.upstream.as_ref().expect("upstream route");
    let owner = upstream.origin.origin().ascii_serialization();
    let response = |state| json_response(serde_json::json!({"state": state, "owner": owner}));
    let Ok(_permit) = state.global.try_acquire() else {
        return Ok(response(R::NOT_FORWARDED));
    };
    let mut slot = match bounded(&state, upstream.session.lock()).await {
        Ok(slot) => slot,
        Err(_) => return Ok(response(R::NOT_FORWARDED)),
    };
    let Some(session) = slot.as_ref().filter(|s| auth::same(&s.browser, &browser)) else {
        return Ok(response("sign_in_needed"));
    };
    let Some(tag) = session.answer.as_deref() else {
        return Ok(response("read_only"));
    };
    if request
        .grant()
        .is_some_and(|expected| !auth::same(tag, expected))
    {
        return Ok(response("grant_changed"));
    }
    let Ok(request) = request_body(
        upstream.request(R::PATH).bearer_auth(&session.bearer),
        &request,
    ) else {
        return Ok(response(R::NOT_FORWARDED));
    };
    match upstream_request::<R::Reply>(request, &state.cancel, super::BODY_LIMIT).await {
        Ok(result) => Ok(json_response(
            serde_json::json!({"state": "ready", "owner": owner, "result": result}),
        )),
        Err(StatusCode::UNAUTHORIZED) => {
            *slot = None;
            Ok(response("sign_in_needed"))
        }
        Err(StatusCode::FORBIDDEN) => Ok(response("read_only")),
        Err(StatusCode::CONFLICT) => Ok(response("grant_changed")),
        Err(_) => Ok(response(R::FAILED)),
    }
}
