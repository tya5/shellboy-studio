use base64::Engine;

use super::{Owner, Target};
use hmac::{Hmac, KeyInit, Mac};
use serde_json::Value;
use sha2::Sha256;
use shellboy::protocol::{Command, ErrorCode, MessageReplied};
use shellboy_protocol::receipt::{OperationReceiptDetails, OperationReplayPolicy, OperationTarget};

// The pinned Core epoch is part of the attempt, not refreshed on retry.
pub(super) fn operation(key: &str, target: &Target) -> String {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(key.as_bytes()).expect("HMAC accepts any key length");
    let identity = serde_json::to_vec(&("studio/enrolled-human-answer/v1", target))
        .expect("serialize exact answer identity");
    mac.update(&identity);
    format!(
        "{}:{}",
        target.epoch,
        super::super::URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())
    )
}

pub(super) fn matches_reply(result: Option<&Value>, target: &Target) -> bool {
    result
        .and_then(|value| serde::Deserialize::deserialize(value).ok())
        .is_some_and(|reply: MessageReplied| {
            reply.reply_to == target.message_id && !reply.message_id.is_empty()
        })
}

/// The saved receipt proves this exact attempt's reply; anything else proves nothing.
fn answered_by(receipt: OperationReceiptDetails, target: &Target, operation: &str) -> bool {
    receipt.operation_id == operation
        && receipt.instance_id == target.instance
        && receipt.current_instance
        && !receipt.result_expired
        && !receipt.result_uncertain
        && receipt.replay_policy == OperationReplayPolicy::ReturnSavedOutcome
        && receipt.state == "completed"
        && receipt.outcome["error"].is_null()
        && matches_reply(receipt.outcome.get("result"), target)
}

pub(super) enum Lookup {
    Answered,
    NotFound,
    Unknown,
}

pub(super) async fn lookup(owner: &impl Owner, target: &Target, operation: &str) -> Lookup {
    let mut lookup_id = None;
    let reply = owner
        .call_selected(
            &target.instance,
            Command::OperationGet(OperationTarget {
                operation_id: operation.to_owned(),
            }),
            None,
            Some(&mut |id| lookup_id = Some(id.to_owned())),
        )
        .await;
    let Ok(reply) = reply else {
        return Lookup::Unknown;
    };
    if Some(reply.operation_id.as_str()) != lookup_id.as_deref() {
        return Lookup::Unknown;
    }
    if !reply.ok
        && reply
            .error
            .is_some_and(|error| error.code == ErrorCode::OperationNotFound)
    {
        return Lookup::NotFound;
    }
    if reply.ok
        && reply
            .result
            .and_then(|value| serde_json::from_value(value).ok())
            .is_some_and(|receipt| answered_by(receipt, target, operation))
    {
        return Lookup::Answered;
    }
    Lookup::Unknown
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_attempt_is_stable_and_wrong_targets_or_expired_receipts_do_not_settle() {
        let mut target = Target {
            grant: "g".into(),
            instance: "b".into(),
            epoch: "b.0".into(),
            thread_id: "t".into(),
            message_id: "q".into(),
            attempt: "nonce".into(),
        };
        let id = operation("key", &target);
        assert_eq!(id, operation("key", &target));
        assert_ne!(id, operation("replacement grant key", &target));
        target.thread_id = "other".into();
        assert_ne!(id, operation("key", &target));
        let mut saved = serde_json::json!({"operation_id": id, "instance_id": "b", "created_at": "now", "current_instance": true,
            "state": "completed", "outcome": {"result": {"reply_to": "q", "message_id": "answer"}}, "result_uncertain": false,
            "result_expired": false, "replay_policy": "return_saved_outcome", "targets": {}});
        let read = |value: &Value| {
            answered_by(serde_json::from_value(value.clone()).unwrap(), &target, &id)
        };
        assert!(read(&saved));
        saved["outcome"]["result"]["reply_to"] = "unrelated".into();
        assert!(!read(&saved));
        saved["outcome"]["result"]["reply_to"] = "q".into();
        saved["result_expired"] = true.into();
        assert!(!read(&saved));
    }
}
