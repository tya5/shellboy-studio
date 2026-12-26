//! Bounded, fixed named-human projection on B's qualified Core connection.
use super::{AppState, Owner, answer_grant, bearer, bounded, json_response};
use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode},
    response::Response,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use shellboy::protocol::{Command, MessageListArgs, MessageListPage, MessageListReplyState};

const QUESTION_LIMIT: u32 = 16;

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct QuestionsRequest {
    cursor: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub(in crate::enrolled) struct Question {
    thread_id: String,
    message_id: String,
    excerpt: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    created_at: Option<String>,
    text_answer: bool,
    order_key: [String; 2],
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct Questions {
    grant: String,
    instance: String,
    epoch: String,
    items: Vec<Question>,
    next_cursor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    change_cursor: Option<String>,
}

pub(in crate::enrolled) fn question(row: Value) -> Result<Question, StatusCode> {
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
    let order_key: [String; 2] =
        serde_json::from_value(row["order_key"].clone()).map_err(|_| malformed)?;
    if order_key
        .iter()
        .any(|part| part.is_empty() || part.len() > 128)
    {
        return Err(malformed);
    }
    Ok(Question {
        thread_id: id("asked_by")?,
        message_id: id("message_id")?,
        excerpt: row["excerpt"].as_str().ok_or(malformed)?.to_owned(),
        created_at: row["created_at"].as_str().map(str::to_owned),
        text_answer: row.get("answer_schema").is_none(),
        order_key,
    })
}

pub(super) async fn questions<O: Owner>(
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
        let first = request.cursor.is_none();
        let (owner, reply) = state
            .owner
            .call_with_welcome(
                Command::MessageList(MessageListArgs {
                    include_change_cursor: first,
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
        if page.items.len() > QUESTION_LIMIT as usize
            || first != page.change_cursor.is_some()
            || page
                .change_cursor
                .as_ref()
                .is_some_and(|cursor| cursor.is_empty() || cursor.len() > 1024)
        {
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
            change_cursor: page.change_cursor,
        }))
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn named_human_projection_keeps_the_saved_thread_and_never_exposes_typed_schema() {
        let mut row = json!({"recipient":{"kind":"name","name":"human"}, "sender":{"kind":"model","thread_id":"t"},
            "asked_by":"t", "reply":{"state":"pending"}, "message_id":"q", "excerpt":"Which option?", "order_key":["2026-12-13T00:00:00Z", "receipt"]});
        let older = question(row.clone()).unwrap();
        assert!(older.text_answer);
        assert!(
            serde_json::to_value(older)
                .unwrap()
                .get("created_at")
                .is_none()
        );
        row["created_at"] = json!("2026-12-12T22:17:00Z");
        row["answer_schema"] = json!({"type":"object"});
        let typed = question(row.clone()).unwrap();
        assert!(!typed.text_answer);
        assert_eq!(typed.thread_id, "t");
        assert_eq!(typed.message_id, "q");
        assert_eq!(typed.created_at.as_deref(), Some("2026-12-12T22:17:00Z"));
        row["recipient"]["name"] = json!("other");
        assert!(question(row).is_err());
    }
}
