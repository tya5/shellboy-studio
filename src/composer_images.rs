//! Browser composer admission for Core-managed attachments. Studio writes no attachment files.
#[cfg(feature = "next-shellboy")]
use crate::envelope::OwnerState;
use crate::{owner::Owner, server::AppState};
use shellboy::protocol::DraftSubmitArgs;
use uuid::Uuid;

pub(crate) fn local_attachments<O: Owner>(state: &AppState<O>) -> bool {
    state.rescue_thread.is_none() && state.owner.is_local_ipc()
}

#[cfg(feature = "next-shellboy")]
pub(crate) fn selected_owner<O: Owner>(state: &AppState<O>, instance: &str) -> bool {
    local_attachments(state)
        && matches!(state.hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some(instance))
}

pub(crate) fn uuid(id: &str) -> bool {
    Uuid::parse_str(id).is_ok_and(|value| value.hyphenated().to_string() == id)
}

pub(crate) fn submit_scope(args: &DraftSubmitArgs) -> bool {
    args.thread_id
        .as_ref()
        .is_some_and(|thread| !thread.is_empty())
        && args.expected_thread_revision.is_none()
        && args.expected_source_message.is_none()
        && args.create.agents.is_none()
        && args.create.connection.is_none()
        && args.create.cwd.is_none()
        && args.create.model.is_none()
        && args.create.effort.is_none()
        && args.create.parent_thread_id.is_none()
        && uuid(&args.draft.draft_id)
        && args.draft.edit.is_none()
        && args.draft.folds.is_empty()
        && !args.draft.attachments.is_empty()
        // A browser draft names Core's managed attachment by its ID alone; Core resolves
        // and refuses unknown, other-Thread or removed IDs (Core #718). The path form stays
        // for trusted local clients, so the bridge refuses it outright (#533).
        && args.draft.attachments.iter().all(|item| {
            uuid(&item.id)
                && item.path.is_none()
                && matches!(item.kind.as_str(), "image" | "file")
                && item.state == "ready"
                && item.position.is_some()
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    use shellboy::protocol::Command;

    const THREAD: &str = "selected-thread";
    const MANAGED: &str = "3f0c2a8e-5b7d-4e61-9a2f-0d4c6b8e1a57";

    fn submission(entry: Value) -> DraftSubmitArgs {
        let command: Command = serde_json::from_value(json!({"command":"draft.submit","args":{
            "thread_id":THREAD,"create":{},"deliver":"next","draft":{
                "draft_id":Uuid::new_v4().to_string(),"revision":0,"text":"\u{fffc}","cursor":3,
                "attachments":[entry],"folds":[],"literal_paste":false}}}))
        .unwrap();
        let Command::DraftSubmit(args) = command else {
            unreachable!()
        };
        *args
    }

    #[test]
    fn draft_submit_names_managed_attachments_by_id_and_never_by_path() {
        let entry = json!({"id":MANAGED,"kind":"image","state":"ready","position":0});
        assert!(submit_scope(&submission(entry.clone())));
        assert!(submit_scope(&submission(
            json!({"id":MANAGED,"kind":"file","state":"ready","position":0})
        )));
        // Core still opens the path form for trusted local clients; a browser never sends it,
        // not even for Core's own managed file (#533).
        for path in [
            "/etc/passwd".to_owned(),
            format!("/core/managed/clipboard/{MANAGED}.png"),
        ] {
            let mut named = entry.clone();
            named["path"] = json!(path);
            assert!(!submit_scope(&submission(named)), "{path}");
        }
    }
}
