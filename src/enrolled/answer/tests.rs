use super::*;
use crate::{
    enrolled::Slot,
    hub::Hub,
    server::{ServerConfig, Shared},
};
use axum::{body::to_bytes, http::header};
use serde_json::{Value, json};
use shellboy::protocol::{ApiError, Origin, Response as OwnerResponse};
use std::{sync::Arc, time::Instant};
use tokio::sync::Notify;

struct Core {
    details: Value,
    pause_at: Option<&'static str>,
    entered: Notify,
    resume: Notify,
    terminal: Option<ErrorCode>,
    /// The receipt this data directory's owner keeps, whichever instance wrote it.
    receipt: std::sync::Mutex<Option<Value>>,
}

impl Owner for Core {
    async fn call(
        &self,
        command: Command,
        _: Option<String>,
        _: Option<Origin>,
    ) -> Result<OwnerResponse<Value>, ApiError> {
        let Command::OperationGet(target) = command else {
            panic!("an enrolled mutation must be instance-selected")
        };
        let saved = self.receipt.lock().unwrap().clone();
        Ok(match saved {
            Some(mut receipt) => {
                receipt["operation_id"] = target.operation_id.into();
                OwnerResponse::success("read", receipt)
            }
            None => OwnerResponse::failure(
                "read",
                ApiError::new(ErrorCode::TargetUnavailable, "fixture has no receipt"),
            ),
        })
    }

    async fn call_selected(
        &self,
        instance: &str,
        command: Command,
        operation: Option<String>,
        _: Option<&mut (dyn FnMut(&str) + Send)>,
    ) -> Result<OwnerResponse<Value>, ApiError> {
        let missing = || ApiError::new(ErrorCode::TargetUnavailable, "fixture target unavailable");
        if instance != "b" {
            return Err(missing());
        }
        let step = match &command {
            Command::MessageGet(_) => "qualify",
            Command::MessageReply(_) => "admitted",
            _ => panic!("unexpected Core command"),
        };
        if self.pause_at == Some(step) {
            self.entered.notify_one();
            self.resume.notified().await;
        }
        Ok(match command {
            Command::MessageGet(_) => OwnerResponse::success("read", self.details.clone()),
            Command::MessageReply(MessageReplyArgs::Text { message_id, .. }) => {
                let id = operation.expect("operation identity before dispatch");
                match self.terminal {
                    Some(code) => {
                        OwnerResponse::failure(id, ApiError::new(code, "fixture no longer pending"))
                    }
                    None => OwnerResponse::success(
                        id,
                        json!({"reply_to": message_id, "message_id": "saved-reply"}),
                    ),
                }
            }
            _ => panic!("unexpected answer command"),
        })
    }
}

async fn setup(
    recipient: &str,
    pause_at: Option<&'static str>,
    terminal: Option<ErrorCode>,
) -> (AppState<Core>, HeaderMap, Answer) {
    let core = Core {
        details: json!({"message_id":"q", "thread_id":"t", "named_recipient": recipient,
            "sender":{"kind":"model","thread_id":"t"}, "expect_reply":true, "reply":{"state":"pending"},
            "delivery_status":"applied", "assignment":"pending", "context":{"state":"applied"}}),
        pause_at,
        entered: Notify::new(),
        resume: Notify::new(),
        terminal,
        receipt: Default::default(),
    };
    let mut state = Shared::new(
        Arc::new(core),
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
    let now = Instant::now();
    let mut slot = Slot::Pending {
        code: super::super::digest(&code),
        expires: now + TIMEOUT,
        answer: true,
    };
    let grant = slot.redeem(&code, now).unwrap();
    *state.enrolled.issuer.as_ref().unwrap().lock().await = slot;
    let mut headers = HeaderMap::new();
    headers.insert(
        header::AUTHORIZATION,
        format!("Bearer {}", grant.bearer).parse().unwrap(),
    );
    let target = Target {
        grant: grant.answer.unwrap(),
        instance: "b".into(),
        epoch: "b.0".into(),
        thread_id: "t".into(),
        message_id: "q".into(),
        attempt: "a".repeat(64),
    };
    (
        state,
        headers,
        Answer {
            target,
            text: "a saved answer".into(),
        },
    )
}

async fn read(out: Result<Response, StatusCode>) -> Result<Outcome, StatusCode> {
    let body = to_bytes(out?.into_body(), 128).await.unwrap();
    Ok(serde_json::from_slice(&body).unwrap())
}

#[tokio::test]
async fn wrong_recipient_and_wrong_instance_cannot_admit_reply() {
    let (state, headers, request) = setup("other", None, None).await;
    assert_eq!(
        read(answer(State(state), headers, Json(request)).await).await,
        Ok(Outcome::Stale)
    );
    let (state, headers, mut request) = setup("human", None, None).await;
    request.target.instance = "a".into();
    request.target.epoch = "a.0".into();
    assert_eq!(
        read(answer(State(state), headers, Json(request)).await).await,
        Ok(Outcome::NotSent)
    );
}

#[tokio::test]
async fn core_owns_terminal_race_after_exact_qualification() {
    let (state, headers, request) = setup("human", None, Some(ErrorCode::InvalidState)).await;
    assert_eq!(
        read(answer(State(state), headers, Json(request)).await).await,
        Ok(Outcome::Stale)
    );
}

#[tokio::test]
async fn revoke_refuses_queued_action_but_does_not_undo_admission() {
    for step in ["qualify", "admitted"] {
        let (state, headers, request) = setup("human", Some(step), None).await;
        let running = tokio::spawn(answer(State(state.clone()), headers, Json(request)));
        tokio::time::timeout(TIMEOUT, state.owner.entered.notified())
            .await
            .unwrap();
        *state.enrolled.issuer.as_ref().unwrap().lock().await = Slot::Empty;
        state.owner.resume.notify_one();
        let result = read(running.await.unwrap()).await;
        assert_eq!(
            result,
            if step == "qualify" {
                Err(StatusCode::UNAUTHORIZED)
            } else {
                Ok(Outcome::Answered)
            }
        );
    }
}

#[tokio::test]
async fn a_receipt_from_the_instance_before_a_restart_settles_the_answer() {
    let (state, headers, mut request) = setup("human", None, None).await;
    // The answer went to instance "a"; Core has restarted as "b" on the same data directory.
    request.target.instance = "a".into();
    request.target.epoch = "a.0".into();
    *state.owner.receipt.lock().unwrap() = Some(
        json!({"instance_id": "a", "created_at": "then", "current_instance": false,
            "state": "completed", "outcome": {"result": {"reply_to": "q", "message_id": "saved-reply"}},
            "result_uncertain": false, "result_expired": false, "replay_policy": "return_saved_outcome", "targets": {}}),
    );
    assert_eq!(
        read(check(State(state), headers, Json(request.target)).await).await,
        Ok(Outcome::Answered)
    );
}
