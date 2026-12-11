//! The shared `events.wait` loop against a scripted owner (no real owner, no network).
mod common;
use common::*;
use serde_json::json;
use shellboy_studio::{
    envelope::{OwnerEvent, OwnerState},
    events,
    hub::{Hub, Pending, SessionGuard},
};
use std::collections::BTreeSet;
use tokio_util::sync::CancellationToken;

fn start_loop(owner: std::sync::Arc<MockOwner>, hub: std::sync::Arc<Hub>) -> CancellationToken {
    let cancel = CancellationToken::new();
    tokio::spawn(events::run(owner, hub, fast_poll(), cancel.clone()));
    cancel
}

async fn wait_owner_state(
    hub: &Hub,
    tab: &shellboy_studio::hub::SessionGuard,
    matches: impl Fn(OwnerState) -> bool,
) {
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        while !matches(hub.owner_state()) {
            tab.wake.notified().await;
        }
    })
    .await
    .expect("owner state was not published");
}

async fn wait_hint(hub: &Hub, tab: &SessionGuard, matches: impl Fn(&Pending) -> bool) -> Pending {
    tokio::time::timeout(std::time::Duration::from_secs(10), async {
        loop {
            let (pending, _) = hub.take(tab);
            if matches(&pending) {
                return pending;
            }
            tab.wake.notified().await;
        }
    })
    .await
    .expect("named subscriber hint")
}

async fn drain_initial_resync(hub: &Hub, tab: &SessionGuard) -> Pending {
    wait_hint(hub, tab, |p| {
        p.resync && p.owner == Some(OwnerEvent::Connected)
    })
    .await
}

#[tokio::test(start_paused = true)]
async fn fans_out_thread_list_and_config_hints() {
    let (owner, tx) = mock(|_| None);
    let hub = Hub::new();
    let (tab, _) = hub.register().unwrap();
    hub.watch(&tab, vec!["t1".into()], true).unwrap();
    let cancel = start_loop(owner, hub.clone());

    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    let _ = drain_initial_resync(&hub, &tab).await;
    tx.send(events_with_config(
        "inst1",
        "changed",
        2,
        &["t1", "t9"],
        true,
        true,
    ))
    .unwrap();
    let pending = wait_hint(&hub, &tab, |p| p.threads.contains("t1") && p.config_changed).await;
    assert_eq!(
        pending.threads,
        BTreeSet::from(["t1".to_owned(), "t9".to_owned()]),
        "watched Threads and changed IDs for list subscribers are marked"
    );
    assert!(
        pending.list,
        "a tab showing the list is told about any change"
    );
    assert!(pending.config_changed);
    assert!(!hub.take(&tab).0.config_changed);
    assert!(!pending.resync);
    assert!(matches!(hub.owner_state(), OwnerState::Connected { .. }));
    cancel.cancel();
}

#[tokio::test(start_paused = true)]
async fn resync_required_resyncs_every_tab() {
    let (owner, tx) = mock(|_| None);
    let hub = Hub::new();
    let (a, _) = hub.register().unwrap();
    let (b, _) = hub.register().unwrap();
    hub.watch(&a, vec!["t1".into()], false).unwrap();
    let cancel = start_loop(owner, hub.clone());
    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    drain_initial_resync(&hub, &a).await;
    drain_initial_resync(&hub, &b).await;
    tx.send(events("inst1", "resync_required", 9, &[], false))
        .unwrap();
    wait_hint(&hub, &a, |p| p.resync).await;
    wait_hint(&hub, &b, |p| p.resync).await;
    cancel.cancel();
}

#[tokio::test(start_paused = true)]
async fn unreachable_owner_reconnects_and_resyncs() {
    let (owner, tx) = mock(|_| None);
    let hub = Hub::new();
    let (tab, _) = hub.register().unwrap();
    let cancel = start_loop(owner, hub.clone());
    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    drain_initial_resync(&hub, &tab).await;
    tx.send(unreachable_owner()).unwrap();
    wait_owner_state(&hub, &tab, |state| matches!(state, OwnerState::Unreachable)).await;
    tx.send(events("inst1", "baseline", 2, &[], false)).unwrap();
    drain_initial_resync(&hub, &tab).await;
    cancel.cancel();
}

#[tokio::test(start_paused = true)]
async fn a_new_owner_instance_is_reported_as_restarted() {
    let (owner, tx) = mock(|_| None);
    let hub = Hub::new();
    let (tab, _) = hub.register().unwrap();
    let cancel = start_loop(owner, hub.clone());
    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    drain_initial_resync(&hub, &tab).await;
    tx.send(events("inst2", "baseline", 1, &[], false)).unwrap();
    wait_owner_state(&hub, &tab, |state| {
        matches!(state, OwnerState::Connected { info } if info.instance_id.as_deref() == Some("inst2"))
    }).await;
    let (pending, state) = hub.take(&tab);
    assert_eq!(pending.owner, Some(OwnerEvent::Restarted));
    assert!(pending.resync);
    let OwnerState::Connected { info } = state else {
        panic!("connected")
    };
    assert_eq!(info.instance_id.as_deref(), Some("inst2"));
    assert_eq!(
        info.capabilities.iter().any(|c| c == "live.text"),
        cfg!(feature = "next-shellboy"),
        "live text is advertised only by a build that asks for it"
    );
    if !cfg!(feature = "next-shellboy") {
        assert!(
            info.capabilities.is_empty(),
            "protocol 2 owners advertise nothing"
        );
    }
    cancel.cancel();
}

#[tokio::test(start_paused = true)]
async fn work_capacity_busy_does_not_report_an_owner_loss() {
    let (owner, tx) = mock(|_| None);
    let hub = Hub::new();
    let (tab, _) = hub.register().unwrap();
    hub.watch(&tab, vec!["t1".into()], false).unwrap();
    let cancel = start_loop(owner, hub.clone());
    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    let baseline = drain_initial_resync(&hub, &tab).await;
    assert_eq!(baseline.owner, Some(OwnerEvent::Connected));
    let busy = || {
        Err(shellboy::protocol::ApiError::new(
            shellboy::protocol::ErrorCode::InvalidState,
            "Local IPC work capacity is busy; this request was not accepted",
        )
        .details(json!({"phase":"admission","request_may_have_been_applied":false})))
    };
    tx.send(busy()).unwrap();
    tx.send(busy()).unwrap();
    tx.send(events("inst1", "changed", 2, &["t1"], false))
        .unwrap();
    let pending = wait_hint(&hub, &tab, |p| {
        !p.threads.is_empty() || p.owner.is_some() || p.resync
    })
    .await;
    assert!(pending.threads.contains("t1"));
    assert!(pending.owner.is_none());
    assert!(!pending.resync);
    cancel.cancel();
}

#[tokio::test(start_paused = true)]
async fn other_invalid_state_errors_are_still_an_unreachable_owner() {
    let (owner, tx) = mock(|_| None);
    let hub = Hub::new();
    let (tab, _) = hub.register().unwrap();
    let cancel = start_loop(owner, hub.clone());
    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    tx.send(Err(shellboy::protocol::ApiError::new(
        shellboy::protocol::ErrorCode::InvalidState,
        "something else",
    )))
    .unwrap();
    wait_owner_state(&hub, &tab, |state| matches!(state, OwnerState::Unreachable)).await;
    let _ = hub.take(&tab);
    cancel.cancel();
}

/// Live text, against a scripted owner. These need a Shellboy that has `include_text`.
#[cfg(feature = "next-shellboy")]
mod live_text {
    use super::*;
    use serde_json::Value;
    use shellboy_studio::live::Out;

    fn text(status: &str, seq: u64, live: Value, more: bool) -> EventReply {
        event_reply(
            "inst1",
            json!({"status": status, "change_cursor": event_cursor("inst1", seq), "changes": [], "more": more, "config_changed": false, "index_changed": false, "retention_changed": false, "live_text": live}),
        )
    }
    fn entry(thread: &str, attempt: &str, gap: bool, deltas: Value) -> Value {
        json!({"thread_id": thread, "attempt_id": attempt, "gap": gap, "deltas": deltas})
    }
    fn delta(offset: u64, text: &str) -> Value {
        json!({"offset": offset, "reasoning": false, "text": text})
    }
    async fn wait_live(hub: &Hub, tab: &SessionGuard) -> Vec<Out> {
        tokio::time::timeout(std::time::Duration::from_secs(10), async {
            loop {
                let frames = hub.take_live(tab);
                if !frames.is_empty() {
                    return frames;
                }
                tab.wake.notified().await;
            }
        })
        .await
        .expect("subscriber live text")
    }

    fn texts(out: Vec<Out>) -> Vec<(String, bool, String)> {
        out.into_iter()
            .map(|o| match o {
                Out::Text {
                    attempt_id,
                    gap,
                    deltas,
                    ..
                } => (
                    attempt_id,
                    gap,
                    deltas.iter().map(|d| d.text.as_str()).collect::<String>(),
                ),
                Out::End { thread_id } => (format!("end:{thread_id}"), false, String::new()),
            })
            .collect()
    }

    #[tokio::test(start_paused = true)]
    async fn forwards_live_text_and_gap() {
        let (owner, tx) = mock(|_| None);
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        hub.watch(&tab, vec!["t1".into()], false).unwrap();
        let cancel = start_loop(owner, hub.clone());
        // A baseline mid-attempt carries the retained tail.
        let identified = |offset, body| {
            let mut value = entry("t1", "a1", false, json!([delta(offset, body)]));
            value["input_operation_id"] = json!("owner-epoch:trigger-send");
            value
        };
        tx.send(text("baseline", 1, json!([identified(5, "tail")]), false))
            .unwrap();
        let _ = drain_initial_resync(&hub, &tab).await;
        let out = wait_live(&hub, &tab).await;
        let [
            Out::Text {
                input_operation_id, ..
            },
        ] = out.as_slice()
        else {
            panic!("expected one live text frame: {out:?}");
        };
        assert_eq!(
            input_operation_id.as_deref(),
            Some("owner-epoch:trigger-send")
        );
        let frames = texts(out);
        assert_eq!(frames, vec![("a1".into(), false, "tail".into())]);
        // A gap: the tab must discard first.
        tx.send(text(
            "text",
            3,
            json!([entry("t1", "a1", true, json!([delta(40, "after")]))]),
            false,
        ))
        .unwrap();
        assert_eq!(
            texts(wait_live(&hub, &tab).await),
            vec![("a1".into(), true, "after".into())]
        );
        // Absent from live_text: no text is held (ended, or past the cap).
        tx.send(text("timeout", 5, json!([]), false)).unwrap();
        assert_eq!(
            texts(wait_live(&hub, &tab).await),
            vec![("end:t1".into(), false, String::new())]
        );
        cancel.cancel();
    }

    #[tokio::test(start_paused = true)]
    async fn terminal_survives_replacement_by_next_attempt() {
        let (owner, tx) = mock(|_| None);
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        hub.watch(&tab, vec!["t1".into()], false).unwrap();
        let cancel = start_loop(owner, hub.clone());
        tx.send(text("baseline", 1, json!([]), false)).unwrap();
        let _ = drain_initial_resync(&hub, &tab).await;
        tx.send(event_reply("inst1", json!({"status":"text","change_cursor":event_cursor("inst1", 2),"changes":[],"more":false,"config_changed":false,"index_changed":false,"retention_changed":false,
            "attempt_ends":[{"thread_id":"t1","attempt_id":"r0","outcome":"not_adopted","seq":2}],
            "live_text":[{"thread_id":"t1","attempt_id":"r1","input_through_node_id":"p","gap":false,"deltas":[delta(0,"next")]}]}))).unwrap();
        let pending = wait_hint(&hub, &tab, |p| {
            p.attempt_ends.iter().any(|end| end.attempt_id == "r0")
        })
        .await;
        assert_eq!(
            serde_json::to_value(&pending.attempt_ends).unwrap(),
            json!([
                {"thread_id":"t1","attempt_id":"r0","outcome":"not_adopted","seq":2}
            ])
        );
        assert!(
            matches!(&hub.take_live(&tab)[..], [Out::Text { attempt_id, input_through_node_id: Some(p), .. }] if attempt_id == "r1" && p == "p")
        );
        cancel.cancel();
    }

    #[tokio::test(start_paused = true)]
    async fn busy_preserves_live_delivery_and_owner_loss_drops_text() {
        let (owner, tx) = mock(|_| None);
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        hub.watch(&tab, vec!["t1".into()], false).unwrap();
        let cancel = start_loop(owner, hub.clone());
        tx.send(text(
            "baseline",
            1,
            json!([entry("t1", "a1", false, json!([delta(0, "hi")]))]),
            false,
        ))
        .unwrap();
        let _ = drain_initial_resync(&hub, &tab).await;
        assert_eq!(
            texts(wait_live(&hub, &tab).await),
            vec![("a1".into(), false, "hi".into())]
        );
        tx.send(Err(shellboy::protocol::ApiError::new(
            shellboy::protocol::ErrorCode::InvalidState,
            "Local IPC work capacity is busy; this request was not accepted",
        )
        .details(
            json!({"phase":"admission","request_may_have_been_applied":false}),
        )))
        .unwrap();
        tx.send(text(
            "text",
            2,
            json!([entry("t1", "a1", false, json!([delta(2, "!")]))]),
            false,
        ))
        .unwrap();
        assert_eq!(
            texts(wait_live(&hub, &tab).await),
            vec![("a1".into(), false, "!".into())]
        );
        tx.send(unreachable_owner()).unwrap();
        wait_owner_state(&hub, &tab, |state| matches!(state, OwnerState::Unreachable)).await;
        tx.send(text("baseline", 1, json!([]), false)).unwrap();
        wait_owner_state(&hub, &tab, |state| {
            matches!(state, OwnerState::Connected { .. })
        })
        .await;
        assert!(
            texts(hub.take_live(&tab)).is_empty(),
            "nothing was held across the loss"
        );
        cancel.cancel();
    }
}
