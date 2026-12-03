use super::*;
use crate::launcher::{self, rescue};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use shellboy::protocol::{ApiError, Command, ErrorCode, Origin, Response as OwnerResponse};
use std::time::Duration;
use tokio::{
    sync::{Notify, mpsc, watch},
    time::timeout,
};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{Message, client::IntoClientRequest},
};

#[derive(Clone, Default)]
struct Fixture {
    replaced: CancellationToken,
    old_read_entered: Arc<Notify>,
    release_old_body: CancellationToken,
}

impl Owner for Fixture {
    async fn call(
        &self,
        _: Command,
        _: Option<String>,
        _: Option<Origin>,
    ) -> Result<OwnerResponse<Value>, ApiError> {
        panic!("The rescue bridge must select an exact instance")
    }

    async fn call_selected(
        &self,
        instance: &str,
        command: Command,
        _: Option<&mut (dyn FnMut(&str) + Send)>,
    ) -> Result<OwnerResponse<Value>, ApiError> {
        match (instance, command) {
            ("old", Command::EventsWait(args)) => {
                assert!(args.thread_ids.iter().any(|id| id == "admitted"));
                self.replaced.cancelled().await;
                Err(ApiError::new(ErrorCode::ProtocolMismatch, "replaced"))
            }
            ("old", Command::HistoryRead(args)) => {
                let selected = args.display.and_then(|display| display.selection);
                assert_eq!(
                    selected.as_ref().map(|s| s.thread_id.as_str()),
                    Some("admitted")
                );
                self.old_read_entered.notify_one();
                self.release_old_body.cancelled().await;
                Ok(reply("retired body"))
            }
            ("new", Command::HistoryRead(args)) => {
                let selected = args.display.and_then(|display| display.selection);
                assert_eq!(
                    selected.as_ref().map(|s| s.thread_id.as_str()),
                    Some("admitted")
                );
                Ok(reply("current body"))
            }
            _ => panic!("Unexpected rescue call"),
        }
    }
}

fn reply(text: &str) -> OwnerResponse<Value> {
    serde_json::from_value(
        json!({"protocol_version":shellboy::protocol::PROTOCOL_VERSION,
        "operation_id":"fixture", "ok":true, "result":{"text":text}}),
    )
    .unwrap()
}

fn scope(instance: &str) -> Arc<rescue::Scope> {
    Arc::new(rescue::Scope {
        welcome: Arc::new(
            serde_json::from_value(
                json!({"protocol_version":shellboy::protocol::PROTOCOL_VERSION,
            "instance_id":instance,"operation_epoch":"fixture"}),
            )
            .unwrap(),
        ),
        thread: "admitted".into(),
        hub: Hub::new(),
        cancel: CancellationToken::new(),
    })
}

fn body(id: u64, thread: &str) -> Message {
    Message::Text(json!({"t":"call", "id":id, "command":"history.read", "args":{
        "node_id":"body", "display":{"position":{"kind":"tail"},"selection":{"thread_id":thread}}
    }}).to_string().into())
}

type Ws =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn result(ws: &mut Ws, id: u64) -> Value {
    while let Some(Ok(Message::Text(text))) = ws.next().await {
        let frame: Value = serde_json::from_str(&text).unwrap();
        if frame["t"] == "result" && frame["id"] == id {
            return frame;
        }
    }
    panic!("No response for the selected History call")
}

#[tokio::test]
async fn rescue_scoped_bridge_retires_held_history_on_exact_instance_replacement() {
    timeout(Duration::from_secs(5), async {
        let owner = Fixture::default();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let listen = listener.local_addr().unwrap();
        let auth = Auth::new("fixture".into());
        let cookie = format!(
            "{}={}",
            auth::cookie_name(listen.port()),
            auth.issue_session().unwrap()
        );
        let old = scope("old");
        let mut initial = rescue::State::default();
        initial.set_scope(Some(old.clone()));
        let (publish, state) = watch::channel(initial);
        let mut main = Shared::new(
            Arc::new(owner.clone()),
            Hub::new(),
            auth,
            ServerConfig {
                listen,
                extra_hosts: vec![],
                debug: false,
                data_dir: PathBuf::new(),
                config_dir: PathBuf::new(),
            },
        );
        Arc::get_mut(&mut main).unwrap().launcher = Some(launcher::Control {
            rescue: Some(rescue::Control {
                requests: mpsc::channel(1).0,
                state,
                data_dir: PathBuf::new(),
            }),
            exit_requested: CancellationToken::new(),
            startup_attempt: None,
            diagnostic: watch::channel(None).1,
            requests: mpsc::channel(1).0,
            state: watch::channel(launcher::State::starting()).1,
            marker: "fixture".into(),
            setup_warning: watch::channel(None).1,
            studio_log: None,
            core_log: None,
        });
        let fixture = owner.clone();
        let router = Router::new().route(
            "/rescue-history",
            get(move |headers: HeaderMap, upgrade: WebSocketUpgrade| {
                let fixture = fixture.clone();
                let main = main.clone();
                async move { scoped_history_upgrade(main, headers, upgrade, |_| fixture).await }
            }),
        );
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let connect = || {
            let mut request = format!("ws://{listen}/rescue-history")
                .into_client_request()
                .unwrap();
            request
                .headers_mut()
                .insert("origin", format!("http://{listen}").parse().unwrap());
            request
                .headers_mut()
                .insert("cookie", cookie.parse().unwrap());
            connect_async(request)
        };
        let observer = tokio::spawn(crate::events::run_rescue(
            Arc::new(owner.clone()),
            old.clone(),
            Default::default(),
        ));
        let (mut original, _) = connect().await.unwrap();
        original.send(body(1, "different")).await.unwrap();
        assert_eq!(
            result(&mut original, 1).await["error"]["code"],
            "not_allowed"
        );
        original.send(body(2, "admitted")).await.unwrap();
        owner.old_read_entered.notified().await;

        owner.replaced.cancel();
        observer.await.unwrap();
        assert!(
            old.cancel.is_cancelled(),
            "A replaced instance must retire its scope"
        );
        publish.send_modify(|s| s.set_scope(Some(scope("new"))));
        owner.release_old_body.cancel();
        while let Some(Ok(Message::Text(text))) = original.next().await {
            let frame: Value = serde_json::from_str(&text).unwrap();
            assert_ne!(
                frame["id"], 2,
                "A retired History result reached the browser"
            );
        }
        let (mut replacement, _) = connect().await.unwrap();
        replacement.send(body(3, "admitted")).await.unwrap();
        assert_eq!(
            result(&mut replacement, 3).await["response"]["result"]["text"],
            "current body"
        );
        server.abort();
    })
    .await
    .expect("rescue fixture timed out");
}
