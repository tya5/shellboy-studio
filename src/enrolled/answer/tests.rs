use super::*;
use crate::{
    enrolled::Slot,
    hub::Hub,
    server::{ServerConfig, Shared},
};
use axum::{body::to_bytes, http::header};
use serde_json::{Value, json};
use shellboy::protocol::{ApiError, ErrorCode, Origin, Response as OwnerResponse};
use std::{sync::Arc, time::Instant};
use tokio::sync::Notify;

struct Core {
    details: Value,
    pause_at: Option<&'static str>,
    entered: Notify,
    resume: Notify,
    terminal: Option<ErrorCode>,
    receipt_error: ErrorCode,
    wrong_reply_id: bool,
    qualified: std::sync::atomic::AtomicUsize,
    writes: std::sync::atomic::AtomicUsize,
    committed_cancellation: std::sync::atomic::AtomicBool,
}

impl Owner for Core {
    async fn call(
        &self,
        _: Command,
        _: Option<String>,
        _: Option<Origin>,
    ) -> Result<OwnerResponse<Value>, ApiError> {
        panic!("enrolled mutation and receipt must be instance-selected")
    }

    async fn call_selected(
        &self,
        instance: &str,
        command: Command,
        operation: Option<String>,
        announce: Option<&mut (dyn FnMut(&str) + Send)>,
    ) -> Result<OwnerResponse<Value>, ApiError> {
        let missing = || ApiError::new(ErrorCode::TargetUnavailable, "fixture target unavailable");
        if instance != "b" {
            return Err(missing());
        }
        let step = match &command {
            Command::MessageGet(_) => "qualify",
            Command::MessageReply(_) => "admitted",
            Command::OperationGet(_) => "receipt",
            _ => panic!("unexpected Core command"),
        };
        if self.pause_at == Some(step) {
            self.entered.notify_one();
            self.resume.notified().await;
        }
        Ok(match command {
            Command::OperationGet(_) => {
                announce.expect("receipt read announces its operation")("receipt-read");
                OwnerResponse::failure(
                    "receipt-read",
                    ApiError::new(self.receipt_error, "fixture receipt"),
                )
            }
            Command::MessageGet(_) => {
                self.qualified
                    .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                OwnerResponse::success("read", self.details.clone())
            }
            Command::MessageReply(MessageReplyArgs::Text { message_id, .. }) => {
                self.writes
                    .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let id = operation.expect("operation identity before dispatch");
                let id = if self.wrong_reply_id {
                    "wrong-reply".into()
                } else {
                    id
                };
                if self.terminal == Some(ErrorCode::InvalidState) {
                    self.committed_cancellation
                        .store(true, std::sync::atomic::Ordering::Relaxed);
                }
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
    setup_with(recipient, pause_at, terminal, |_| {}).await
}

async fn setup_with(
    recipient: &str,
    pause_at: Option<&'static str>,
    terminal: Option<ErrorCode>,
    configure: impl FnOnce(&mut Core),
) -> (AppState<Core>, HeaderMap, Answer) {
    let mut core = Core {
        details: json!({"message_id":"q", "thread_id":"t", "named_recipient": recipient,
            "sender":{"kind":"model","thread_id":"t"}, "expect_reply":true, "reply":{"state":"pending"},
            "delivery_status":"applied", "assignment":"pending", "context":{"state":"applied"}}),
        pause_at,
        entered: Notify::new(),
        resume: Notify::new(),
        terminal,
        receipt_error: ErrorCode::OperationNotFound,
        wrong_reply_id: false,
        qualified: Default::default(),
        writes: Default::default(),
        committed_cancellation: Default::default(),
    };
    configure(&mut core);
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
        Ok(Outcome::NotApplied)
    );
    let (state, headers, mut request) = setup("human", None, None).await;
    request.target.instance = "a".into();
    request.target.epoch = "a.0".into();
    assert_eq!(
        read(answer(State(state), headers, Json(request)).await).await,
        Ok(Outcome::NotAnswered)
    );
}

#[tokio::test]
async fn only_matching_domain_refusals_prove_not_applied() {
    use ErrorCode::*;
    for (code, wrong_id, outcome) in [
        (TargetUnavailable, false, Outcome::NotApplied),
        (InputLimit, false, Outcome::NotApplied),
        (InvalidArgument, false, Outcome::NotApplied),
        (InvalidArgument, true, Outcome::NotAnswered),
        (InvalidState, false, Outcome::NotAnswered), // can report committed cancellation
        (IoFailed, false, Outcome::NotAnswered),
        (AppNotRunning, false, Outcome::NotAnswered),
        (ProtocolMismatch, false, Outcome::NotAnswered),
    ] {
        let (state, headers, request) = setup_with("human", None, Some(code), |core| {
            core.wrong_reply_id = wrong_id;
        })
        .await;
        assert_eq!(
            read(answer(State(state.clone()), headers, Json(request)).await).await,
            Ok(outcome),
            "{code:?}, wrong id: {wrong_id}"
        );
        assert_eq!(
            state
                .owner
                .committed_cancellation
                .load(std::sync::atomic::Ordering::Relaxed),
            code == InvalidState
        );
    }
}

#[tokio::test]
async fn failed_receipt_does_not_read_terminal_or_unreadable_target_or_dispatch() {
    for details in [json!({"reply":{"state":"answered"}}), json!("unreadable")] {
        let (state, headers, request) = setup_with("human", None, None, |core| {
            core.details = details;
            core.receipt_error = ErrorCode::IoFailed;
        })
        .await;
        assert_eq!(
            read(answer(State(state.clone()), headers, Json(request)).await).await,
            Ok(Outcome::NotAnswered)
        );
        assert_eq!(
            state
                .owner
                .qualified
                .load(std::sync::atomic::Ordering::Relaxed),
            0
        );
        assert_eq!(
            state
                .owner
                .writes
                .load(std::sync::atomic::Ordering::Relaxed),
            0
        );
    }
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
async fn relay_distinguishes_busy_from_unknown_after_forwarding() {
    let (mut state, _, request) = setup("human", None, None).await;
    let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", socket.local_addr().unwrap());
    Arc::get_mut(&mut state)
        .unwrap()
        .configure_enrolled_read(false, Some(&origin))
        .unwrap();
    let browser = state.auth.issue_session().unwrap();
    let mut headers = HeaderMap::new();
    headers.insert(header::HOST, "localhost".parse().unwrap());
    headers.insert(header::ORIGIN, "http://localhost".parse().unwrap());
    headers.insert(
        header::COOKIE,
        format!("{}={browser}", auth::cookie_name(0))
            .parse()
            .unwrap(),
    );
    *state
        .enrolled
        .upstream
        .as_ref()
        .unwrap()
        .session
        .lock()
        .await = Some(super::super::Session {
        browser,
        bearer: "fake bearer".into(),
        answer: Some(request.target.grant.clone()),
    });
    let (received, handed_off) = tokio::sync::oneshot::channel();
    let server = tokio::spawn(async move {
        let received = Arc::new(std::sync::Mutex::new(Some(received)));
        let app = Router::new().route(
            ANSWER,
            post(move |Json(body): Json<Answer>| {
                let received = received.clone();
                async move {
                    // Hold the response after accepting the answer; losing this exchange cannot prove non-delivery.
                    if let Some(received) = received.lock().unwrap().take() {
                        received.send(body.text).unwrap();
                    }
                    std::future::pending::<Json<Outcome>>().await
                }
            }),
        );
        axum::serve(socket, app).await.unwrap();
    });
    async fn envelope(response: Result<Response, StatusCode>) -> Value {
        serde_json::from_slice(&to_bytes(response.unwrap().into_body(), 1024).await.unwrap())
            .unwrap()
    }
    let permits = state
        .global
        .acquire_many(u32::try_from(state.global.available_permits()).unwrap())
        .await
        .unwrap();
    let busy_request =
        serde_json::from_value::<Answer>(serde_json::to_value(&request).unwrap()).unwrap();
    let busy =
        envelope(relay(State(state.clone()), headers.clone(), Json(busy_request)).await).await;
    assert_eq!(busy, json!({"state":"not_applied", "owner":origin}));
    drop(permits);
    let exchange = tokio::spawn(relay(State(state.clone()), headers, Json(request)));
    let delivered = tokio::time::timeout(TIMEOUT, handed_off)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(delivered, "a saved answer");
    state.cancel.cancel();
    let cancelled = envelope(exchange.await.unwrap()).await;
    assert_eq!(cancelled, json!({"state":"not_answered", "owner":origin}));
    server.abort();
    assert!(server.await.unwrap_err().is_cancelled());
}
