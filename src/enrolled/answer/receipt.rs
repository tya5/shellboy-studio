use base64::Engine;

use super::{Outcome, Owner, Target};
use hmac::{Hmac, KeyInit, Mac};
use serde_json::Value;
use sha2::Sha256;
use shellboy::protocol::{Command, MessageReplied};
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

// A saved outcome is as true when an earlier instance of the same data directory wrote it: Core replays it
// without asking which instance answers (`current_instance` says only that). The instance stays part of the
// attempt: the answer was written by `target.instance`, which the operation ID and `instance_id` bind
// (Studio #615).
fn classify(receipt: OperationReceiptDetails, target: &Target, operation: &str) -> Outcome {
    if receipt.operation_id == operation
        && receipt.instance_id == target.instance
        && !receipt.result_expired
        && !receipt.result_uncertain
        && receipt.replay_policy == OperationReplayPolicy::ReturnSavedOutcome
        && receipt.state == "completed"
        && receipt.outcome["error"].is_null()
        && matches_reply(receipt.outcome.get("result"), target)
    {
        Outcome::Answered
    } else {
        Outcome::Unconfirmed
    }
}

/// The receipt is read from the owner of this data directory, whichever instance it is now: after a restart
/// the instance the answer was sent to no longer answers, and its saved outcome is still Core's.
pub(super) async fn check(owner: &impl Owner, target: &Target, operation: &str) -> Outcome {
    owner
        .call(
            Command::OperationGet(OperationTarget {
                operation_id: operation.to_owned(),
            }),
            None,
            None,
        )
        .await
        .ok()
        .filter(|reply| reply.ok)
        .and_then(|reply| reply.result)
        .and_then(|value| serde_json::from_value(value).ok())
        .map_or(Outcome::Unconfirmed, |receipt| {
            classify(receipt, target, operation)
        })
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
        let read =
            |value: &Value| classify(serde_json::from_value(value.clone()).unwrap(), &target, &id);
        assert_eq!(read(&saved), Outcome::Answered);
        saved["outcome"]["result"]["reply_to"] = "unrelated".into();
        assert_eq!(read(&saved), Outcome::Unconfirmed);
        saved["outcome"]["result"]["reply_to"] = "q".into();
        saved["result_expired"] = true.into();
        assert_eq!(read(&saved), Outcome::Unconfirmed);
    }
}
