//! The shared `events.wait` loop against a scripted owner (no real owner, no network).
mod common;
use common::*;
use serde_json::json;
use shellboy_studio::{
    envelope::{OwnerEvent, OwnerState},
    events,
    hub::Hub,
};
use std::collections::BTreeSet;
use tokio_util::sync::CancellationToken;

fn start_loop(owner: std::sync::Arc<MockOwner>, hub: std::sync::Arc<Hub>) -> CancellationToken {
    let cancel = CancellationToken::new();
    tokio::spawn(events::run(owner, hub, fast_poll(), cancel.clone()));
    cancel
}

async fn drain_initial_resync(
    owner: &MockOwner,
    hub: &Hub,
    tab: &shellboy_studio::hub::SessionGuard,
) -> shellboy_studio::hub::Pending {
    until("initial baseline consumed", || {
        owner.event_args.lock().unwrap().len() >= 2
    })
    .await;
    let pending = hub.take(tab).0;
    assert!(pending.resync, "initial baseline resync is delivered");
    pending
}

#[tokio::test]
async fn keeps_the_cursor_drains_more_with_zero_timeout_and_fans_out_hints() {
    let (owner, tx) = mock(|_| None);
    let hub = Hub::new();
    let (tab, _) = hub.register().unwrap();
    hub.watch(&tab, vec!["t1".into()], true).unwrap();
    let cancel = start_loop(owner.clone(), hub.clone());

    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    let _ = drain_initial_resync(&owner, &hub, &tab).await;
    tx.send(events_with_config(
        "inst1",
        "changed",
        2,
        &["t1", "t9"],
        true,
        true,
    ))
    .unwrap();
    tx.send(events("inst1", "timeout", 3, &[], false)).unwrap();
    until("4 polls", || owner.event_args.lock().unwrap().len() == 4).await;

    let args = owner.event_args.lock().unwrap().clone();
    assert_eq!(args[0].change_cursor, None);
    assert_eq!(args[0].timeout_ms, 30_000);
    assert!(
        args.iter().all(|a| a.thread_ids.is_empty()),
        "empty filter = all Threads"
    );
    assert_eq!(
        args[1].change_cursor.as_deref(),
        Some(event_cursor("inst1", 1).as_str())
    );
    assert_eq!(
        args[2].change_cursor.as_deref(),
        Some(event_cursor("inst1", 2).as_str())
    );
    assert_eq!(args[2].timeout_ms, 0, "more=true is drained at once");
    assert_eq!(
        args[3].change_cursor.as_deref(),
        Some(event_cursor("inst1", 3).as_str()),
        "cursor survives a timeout"
    );
    assert_eq!(args[3].timeout_ms, 30_000);

    let (pending, owner_state) = hub.take(&tab);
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
    assert!(matches!(owner_state, OwnerState::Connected { .. }));
    cancel.cancel();
}

#[tokio::test]
async fn resync_required_resyncs_every_tab_and_continues_with_the_new_cursor() {
    let (owner, tx) = mock(|_| None);
    let hub = Hub::new();
    let (a, _) = hub.register().unwrap();
    let (b, _) = hub.register().unwrap();
    hub.watch(&a, vec!["t1".into()], false).unwrap();
    let cancel = start_loop(owner.clone(), hub.clone());
    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    tx.send(events("inst1", "resync_required", 9, &[], false))
        .unwrap();
    until("3 polls", || owner.event_args.lock().unwrap().len() == 3).await;
    assert_eq!(
        owner.event_args.lock().unwrap()[2].change_cursor.as_deref(),
        Some(event_cursor("inst1", 9).as_str())
    );
    assert!(hub.take(&a).0.resync);
    assert!(hub.take(&b).0.resync);
    cancel.cancel();
}

#[tokio::test]
async fn unreachable_owner_backs_off_restarts_from_baseline_and_resyncs() {
    let (owner, tx) = mock(|_| None);
    let hub = Hub::new();
    let (tab, _) = hub.register().unwrap();
    let cancel = start_loop(owner.clone(), hub.clone());
    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    tx.send(unreachable_owner()).unwrap();
    tx.send(unreachable_owner()).unwrap();
    // Same instance comes back (owner was only briefly unreachable).
    tx.send(events("inst1", "baseline", 2, &[], false)).unwrap();
    until("5 polls", || owner.event_args.lock().unwrap().len() == 5).await;
    let args = owner.event_args.lock().unwrap().clone();
    assert_eq!(
        args[2].change_cursor, None,
        "after an error the loop starts again without a cursor"
    );
    assert_eq!(args[3].change_cursor, None);
    assert_eq!(
        args[4].change_cursor.as_deref(),
        Some(event_cursor("inst1", 2).as_str())
    );
    let (pending, state) = hub.take(&tab);
    assert_eq!(
        pending.owner,
        Some(OwnerEvent::Connected),
        "latest owner event wins"
    );
    assert!(
        pending.resync,
        "changes may have been missed while unreachable"
    );
    assert!(matches!(state, OwnerState::Connected { .. }));
    cancel.cancel();
}

#[tokio::test]
async fn a_new_owner_instance_is_reported_as_restarted() {
    let (owner, tx) = mock(|_| None);
    let hub = Hub::new();
    let (tab, _) = hub.register().unwrap();
    let cancel = start_loop(owner.clone(), hub.clone());
    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    until("first poll answered", || {
        owner.event_args.lock().unwrap().len() == 2
    })
    .await;
    let _ = hub.take(&tab);
    tx.send(events("inst2", "baseline", 1, &[], false)).unwrap();
    until("new Welcome on successful wait", || {
        matches!(hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some("inst2"))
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

#[tokio::test]
async fn only_one_poll_is_ever_in_flight() {
    let (owner, tx) = mock(|_| None);
    let hub = Hub::new();
    let _sessions: Vec<_> = (0..10).map(|_| hub.register().unwrap().0).collect();
    let cancel = start_loop(owner.clone(), hub);
    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    until("second poll", || {
        owner.event_args.lock().unwrap().len() == 2
    })
    .await;
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    assert_eq!(
        owner.event_args.lock().unwrap().len(),
        2,
        "the second poll waits for the owner"
    );
    cancel.cancel();
}

#[tokio::test]
async fn work_capacity_busy_is_a_routine_retry_with_the_same_cursor() {
    let (owner, tx) = mock(|_| None);
    let hub = Hub::new();
    let (tab, _) = hub.register().unwrap();
    let cancel = start_loop(owner.clone(), hub.clone());
    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    let baseline = drain_initial_resync(&owner, &hub, &tab).await;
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
    tx.send(events("inst1", "timeout", 2, &[], false)).unwrap();
    until("5 polls", || owner.event_args.lock().unwrap().len() == 5).await;
    let args = owner.event_args.lock().unwrap().clone();
    assert_eq!(
        args[1].change_cursor.as_deref(),
        Some(event_cursor("inst1", 1).as_str())
    );
    assert_eq!(
        args[2].change_cursor.as_deref(),
        Some(event_cursor("inst1", 1).as_str()),
        "same cursor after busy"
    );
    assert_eq!(
        args[3].change_cursor.as_deref(),
        Some(event_cursor("inst1", 1).as_str())
    );
    assert_eq!(
        args[4].change_cursor.as_deref(),
        Some(event_cursor("inst1", 2).as_str())
    );
    let (pending, state) = hub.take(&tab);
    assert!(
        pending.owner.is_none(),
        "no later owner transition was reported"
    );
    assert!(!pending.resync);
    assert!(matches!(state, OwnerState::Connected { .. }));
    cancel.cancel();
}

#[tokio::test]
async fn other_invalid_state_errors_are_still_an_unreachable_owner() {
    let (owner, tx) = mock(|_| None);
    let hub = Hub::new();
    let (tab, _) = hub.register().unwrap();
    let cancel = start_loop(owner.clone(), hub.clone());
    tx.send(events("inst1", "baseline", 1, &[], false)).unwrap();
    tx.send(Err(shellboy::protocol::ApiError::new(
        shellboy::protocol::ErrorCode::InvalidState,
        "something else",
    )))
    .unwrap();
    until("unreachable", || {
        matches!(hub.owner_state(), OwnerState::Unreachable)
    })
    .await;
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

    #[tokio::test]
    async fn the_poll_asks_for_text_from_a_baseline_and_forwards_baseline_deltas_and_gap() {
        let (owner, tx) = mock(|_| None);
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        hub.watch(&tab, vec!["t1".into()], false).unwrap();
        let cancel = start_loop(owner.clone(), hub.clone());
        // A baseline mid-attempt carries the retained tail.
        let identified = |offset, body| {
            let mut value = entry("t1", "a1", false, json!([delta(offset, body)]));
            value["input_operation_id"] = json!("owner-epoch:trigger-send");
            value
        };
        tx.send(text("baseline", 1, json!([identified(5, "tail")]), false))
            .unwrap();
        let _ = drain_initial_resync(&owner, &hub, &tab).await;
        tx.send(text("text", 2, json!([identified(9, " more")]), false))
            .unwrap();
        until("3 polls", || owner.event_args.lock().unwrap().len() == 3).await;
        let args = owner.event_args.lock().unwrap().clone();
        assert!(
            args.iter().all(|a| a.include_text),
            "every poll asks for text"
        );
        assert_eq!(args[0].change_cursor, None, "text starts with a baseline");
        let out = hub.take_live(&tab);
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
        assert_eq!(frames, vec![("a1".into(), false, "tail more".into())]);
        // A gap: the tab must discard first.
        tx.send(text(
            "text",
            3,
            json!([entry("t1", "a1", true, json!([delta(40, "after")]))]),
            false,
        ))
        .unwrap();
        until("4 polls", || owner.event_args.lock().unwrap().len() == 4).await;
        assert_eq!(
            texts(hub.take_live(&tab)),
            vec![("a1".into(), true, "after".into())]
        );
        // A timeout lists the attempt with no deltas: nothing to send.
        tx.send(text(
            "timeout",
            4,
            json!([entry("t1", "a1", false, json!([]))]),
            false,
        ))
        .unwrap();
        until("5 polls", || owner.event_args.lock().unwrap().len() == 5).await;
        assert!(hub.take_live(&tab).is_empty());
        // Absent from live_text: no text is held (ended, or past the cap).
        tx.send(text("timeout", 5, json!([]), false)).unwrap();
        until("6 polls", || owner.event_args.lock().unwrap().len() == 6).await;
        assert_eq!(
            texts(hub.take_live(&tab)),
            vec![("end:t1".into(), false, String::new())]
        );
        cancel.cancel();
    }

    #[tokio::test]
    async fn terminal_survives_replacement_by_next_attempt() {
        let (owner, tx) = mock(|_| None);
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        hub.watch(&tab, vec!["t1".into()], false).unwrap();
        let cancel = start_loop(owner.clone(), hub.clone());
        tx.send(text("baseline", 1, json!([]), false)).unwrap();
        let _ = drain_initial_resync(&owner, &hub, &tab).await;
        tx.send(event_reply("inst1", json!({"status":"text","change_cursor":event_cursor("inst1", 2),"changes":[],"more":false,"config_changed":false,"index_changed":false,"retention_changed":false,
            "attempt_ends":[{"thread_id":"t1","attempt_id":"r0","outcome":"not_adopted","seq":2}],
            "live_text":[{"thread_id":"t1","attempt_id":"r1","input_through_node_id":"p","gap":false,"deltas":[delta(0,"next")]}]}))).unwrap();
        until("3 polls", || owner.event_args.lock().unwrap().len() == 3).await;
        let (pending, _) = hub.take(&tab);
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

    #[tokio::test]
    async fn busy_keeps_the_text_and_the_cursor_and_an_owner_loss_drops_the_text() {
        let (owner, tx) = mock(|_| None);
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        hub.watch(&tab, vec!["t1".into()], false).unwrap();
        let cancel = start_loop(owner.clone(), hub.clone());
        tx.send(text(
            "baseline",
            1,
            json!([entry("t1", "a1", false, json!([delta(0, "hi")]))]),
            false,
        ))
        .unwrap();
        let _ = drain_initial_resync(&owner, &hub, &tab).await;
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
        until("4 polls", || owner.event_args.lock().unwrap().len() == 4).await;
        assert_eq!(
            owner.event_args.lock().unwrap()[2].change_cursor.as_deref(),
            Some(event_cursor("inst1", 1).as_str())
        );
        assert_eq!(
            texts(hub.take_live(&tab)),
            vec![("a1".into(), false, "hi!".into())]
        );
        tx.send(unreachable_owner()).unwrap();
        until("unreachable", || {
            matches!(hub.owner_state(), OwnerState::Unreachable)
        })
        .await;
        tx.send(text("baseline", 1, json!([]), false)).unwrap();
        until("reconnected", || {
            matches!(hub.owner_state(), OwnerState::Connected { .. })
        })
        .await;
        assert!(
            texts(hub.take_live(&tab)).is_empty(),
            "nothing was held across the loss"
        );
        cancel.cancel();
    }
}

// Guide reconciliation precedes Connected. Exercise that startup dependency
// separately from hint fixtures, whose ConfigGet must always be answered.
#[cfg(feature = "next-shellboy")]
mod guide_startup {
    use super::*;
    use shellboy::protocol::Command;
    use shellboy::protocol::{ApiError, ErrorCode, Origin};
    use shellboy_studio::owner::Owner;
    use std::sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    };
    use tokio::sync::Semaphore;

    struct ConfigGate {
        inner: Arc<MockOwner>,
        entered: AtomicUsize,
        release: Semaphore,
        fail: bool,
    }
    impl Owner for ConfigGate {
        async fn call_with_welcome(
            &self,
            command: Command,
            operation_id: Option<String>,
            origin: Option<Origin>,
        ) -> EventReply {
            self.inner
                .call_with_welcome(command, operation_id, origin)
                .await
        }

        async fn call(
            &self,
            command: Command,
            operation_id: Option<String>,
            origin: Option<Origin>,
        ) -> Reply {
            if matches!(command, Command::ConfigGet(_)) {
                self.entered.fetch_add(1, Ordering::SeqCst);
                self.release.acquire().await.unwrap().forget();
                return if self.fail {
                    Err(ApiError::new(
                        ErrorCode::InvalidState,
                        "synthetic unavailable config",
                    ))
                } else {
                    ok("instance", json!({}))
                };
            }
            self.inner.call(command, operation_id, origin).await
        }
    }

    async fn startup(disabled: bool, fail: bool) {
        let (inner, tx) = mock(|_| None);
        let state = app_state(inner.clone(), false, "127.0.0.1:0".parse().unwrap());
        if disabled {
            shellboy_studio::guide_preference::set_enabled(&state.config.config_dir, false)
                .unwrap();
        }
        let owner = Arc::new(ConfigGate {
            inner: inner.clone(),
            entered: AtomicUsize::new(0),
            release: Semaphore::new(0),
            fail,
        });
        let hub = Hub::new();
        let (tab, _) = hub.register().unwrap();
        hub.watch(&tab, vec!["t1".into()], true).unwrap();
        let cancel = CancellationToken::new();
        let task = tokio::spawn(events::run_with_guide(
            owner.clone(),
            hub.clone(),
            fast_poll(),
            cancel.clone(),
            events::ObserverMode::Personal {
                config_dir: state.config.config_dir.clone(),
                data_dir: state.config.data_dir.clone(),
            },
        ));
        tx.send(events("instance", "baseline", 1, &[], false))
            .unwrap();
        if !disabled {
            until("registration entered", || {
                owner.entered.load(Ordering::SeqCst) == 1
            })
            .await;
            assert_eq!(
                inner.event_args.lock().unwrap().len(),
                1,
                "ConfigGet blocks the next poll, not cursor decoding"
            );
            assert!(!matches!(hub.take(&tab).1, OwnerState::Connected { .. }));
            owner.release.add_permits(1);
        }
        let _ = drain_initial_resync(&inner, &hub, &tab).await;
        tx.send(events("instance", "changed", 2, &["t1"], false))
            .unwrap();
        until("changed consumed", || {
            inner.event_args.lock().unwrap().len() == 3
        })
        .await;
        assert_eq!(owner.entered.load(Ordering::SeqCst), usize::from(!disabled));
        assert_eq!(
            inner.event_args.lock().unwrap()[1].change_cursor.as_deref(),
            Some(event_cursor("instance", 1).as_str())
        );
        let (pending, owner_state) = hub.take(&tab);
        assert!(matches!(owner_state, OwnerState::Connected { .. }));
        assert!(pending.threads.contains("t1"));
        cancel.cancel();
        task.await.unwrap();
        if disabled {
            std::fs::remove_dir_all(state.config.config_dir.parent().unwrap()).unwrap();
        }
    }

    #[tokio::test]
    async fn slow_guide_config_delays_connected_until_released_without_losing_cursor() {
        startup(false, false).await;
    }
    #[tokio::test]
    async fn guide_error_does_not_prevent_connected_or_hints() {
        startup(false, true).await;
    }
    #[tokio::test]
    async fn guide_disabled_never_reads_owner_config() {
        startup(true, false).await;
    }
}

#[cfg(feature = "next-shellboy")]
#[tokio::test]
async fn desktop_reconciles_each_owner_without_blocking_replacement_hints() {
    use shellboy::{
        ipc::Welcome,
        protocol::{ApiError, Command, ErrorCode, Origin},
    };
    use shellboy_studio::{desktop_guides, owner::Owner};
    use std::sync::{Arc, Mutex};
    use tokio::sync::{Semaphore, watch};

    struct Script {
        events: Arc<MockOwner>,
        current: Mutex<String>,
        read_started: Semaphore,
        release_read: Semaphore,
        refused: Mutex<Vec<String>>,
        entered: Mutex<Vec<String>>,
        saved: Mutex<Vec<String>>,
        release: Semaphore,
    }
    impl Owner for Script {
        async fn call_with_welcome(
            &self,
            command: Command,
            id: Option<String>,
            origin: Option<Origin>,
        ) -> EventReply {
            if matches!(command, Command::EventsWait(_)) {
                let reply = self.events.call_with_welcome(command, id, origin).await?;
                *self.current.lock().unwrap() = reply.0.instance_id.clone();
                return Ok(reply);
            }

            let id = self.current.lock().unwrap().clone();
            if id == "first" && matches!(command, Command::DocsSourceList(_)) {
                self.read_started.add_permits(1);
                self.release_read.acquire().await.unwrap().forget();
            }
            let welcome = Welcome {
                protocol_version: shellboy::protocol::PROTOCOL_VERSION,
                instance_id: id.clone(),
                operation_epoch: format!("{id}.0"),
                capabilities: vec![],
                owner_version: None,
            };
            Ok((
                welcome,
                ok(
                    &id,
                    match command {
                        Command::DocsSourceList(_) => json!({"items": [], "content_hash": id}),
                        Command::ConfigGet(_) => json!({"file": {
                            "valid": true, "content_hash": id, "values": {"extra_instructions": []}
                        }}),
                        _ => panic!("unexpected guide read"),
                    },
                )?,
            ))
        }

        async fn call(&self, _: Command, _: Option<String>, _: Option<Origin>) -> Reply {
            panic!("desktop guide writes must be selected")
        }

        async fn call_selected(
            &self,
            selected: &str,
            command: Command,
            announce: Option<&mut (dyn FnMut(&str) + Send)>,
        ) -> Reply {
            let instance = self.current.lock().unwrap().clone();
            if selected != instance {
                self.refused.lock().unwrap().push(selected.to_owned());
                return Err(ApiError::new(ErrorCode::InvalidState, "owner changed")
                    .details(json!({"request_may_have_been_applied": false})));
            }
            if let Some(announce) = announce {
                announce(&format!("{instance}.1:test"));
            }
            match command {
                Command::ConfigSet(args) => {
                    assert_eq!(args.expected_hash.as_deref(), Some(instance.as_str()));
                    return ok(&instance, json!({}));
                }
                Command::DocsSourceAdd(args) => {
                    assert_eq!(args.name, "studio");
                    assert_eq!(args.expected_hash, instance);
                }
                _ => panic!("unexpected guide write"),
            }
            self.entered.lock().unwrap().push(instance.clone());
            self.release.acquire().await.unwrap().forget();
            self.saved.lock().unwrap().push(instance.clone());
            ok(&instance, json!({}))
        }
    }

    let (events, send) = mock(|_| None);
    let owner = Arc::new(Script {
        events: events.clone(),
        current: Mutex::new(String::new()),
        read_started: Semaphore::new(0),
        release_read: Semaphore::new(0),
        refused: Mutex::new(vec![]),
        entered: Mutex::new(vec![]),
        saved: Mutex::new(vec![]),
        release: Semaphore::new(0),
    });
    let state = app_state(events.clone(), false, "127.0.0.1:0".parse().unwrap());
    let hub = Hub::new();
    let (tab, _) = hub.register().unwrap();
    hub.watch(&tab, vec!["t1".into()], true).unwrap();
    let cancel = CancellationToken::new();
    let (publish, owners) = watch::channel(None);
    let observer = tokio::spawn(events::run_with_guide(
        owner.clone(),
        hub.clone(),
        fast_poll(),
        cancel.clone(),
        events::ObserverMode::Desktop {
            data_dir: state.config.data_dir.clone(),
            publish,
        },
    ));
    let mut ready = hub.desktop_ready();
    let worker = tokio::spawn({
        let (owner, cancel, hub) = (owner.clone(), cancel.clone(), hub.clone());
        async move {
            desktop_guides::register(
                &owner,
                desktop_guides::Guides {
                    config: &state.config.config_dir,
                    data: &state.config.data_dir,
                    studio: Some(&state.config.data_dir),
                    recipes: None,
                },
                owners,
                &cancel,
                &hub,
                |_| {},
            )
            .await;
        }
    });
    send.send(common::events("first", "baseline", 1, &[], false))
        .unwrap();
    drain_initial_resync(&events, &hub, &tab).await;
    tokio::time::timeout(
        std::time::Duration::from_secs(2),
        owner.read_started.acquire(),
    )
    .await
    .unwrap()
    .unwrap()
    .forget();
    assert_eq!(
        ready.try_recv(),
        Err(tokio::sync::oneshot::error::TryRecvError::Empty)
    );

    send.send(common::events("replacement", "baseline", 2, &[], false))
        .unwrap();
    until("replacement published before stale write starts", || matches!(hub.owner_state(), OwnerState::Connected { info } if info.instance_id.as_deref() == Some("replacement"))).await;
    assert!(owner.entered.lock().unwrap().is_empty());
    owner.release_read.add_permits(1);
    until("replacement write entered", || {
        *owner.entered.lock().unwrap() == ["replacement"]
    })
    .await;
    assert_eq!(*owner.refused.lock().unwrap(), ["first"]);
    hub.take(&tab);
    send.send(common::events("replacement", "changed", 3, &["t1"], false))
        .unwrap();
    until("replacement hint delivered before write completes", || {
        hub.take(&tab).0.threads.contains("t1")
    })
    .await;
    assert!(owner.saved.lock().unwrap().is_empty());
    assert_eq!(
        ready.try_recv(),
        Err(tokio::sync::oneshot::error::TryRecvError::Empty)
    );
    owner.release.add_permits(1);
    until("replacement write completed", || {
        *owner.saved.lock().unwrap() == ["replacement"]
    })
    .await;
    tokio::time::timeout(std::time::Duration::from_secs(2), ready)
        .await
        .unwrap()
        .unwrap();
    cancel.cancel();
    observer.await.unwrap();
    worker.await.unwrap();
}
