use super::*;
use crate::team_oidc::{Login, tests::*};
use axum::body::{Bytes, to_bytes};
use futures_util::{StreamExt, stream};
use std::sync::atomic::{AtomicUsize, Ordering};

const HOST: &str = "studio.example.test";

fn request(method: Method, path: &str, cookie: &str) -> Request<Body> {
    Request::builder()
        .method(method)
        .uri(path)
        .header(header::HOST, HOST)
        .header(header::ORIGIN, format!("https://{HOST}"))
        .header(header::COOKIE, cookie)
        .header("x-team-identity", "untrusted")
        .body(Body::empty())
        .unwrap()
}

fn response_cookie(response: &Response, name: &str) -> String {
    let prefix = format!("{name}=");
    let value = response
        .headers()
        .get_all(header::SET_COOKIE)
        .iter()
        .map(|header| header.to_str().unwrap())
        .find(|s| s.starts_with(&prefix))
        .expect("cookie issued");
    let parts: Vec<_> = value.split("; ").collect();
    for attribute in ["Path=/", "Secure", "HttpOnly", "SameSite=Lax"] {
        assert!(parts.contains(&attribute));
    }
    assert!(!parts.iter().any(|part| part.starts_with("Domain=")));
    parts[0].to_owned()
}

async fn login(front: &Arc<Front>, fake: &Fake) -> (String, String) {
    let response = handle(State(front.clone()), request(Method::GET, LOGIN_PATH, "")).await;
    assert_eq!(response.status(), StatusCode::SEE_OTHER);
    let binding = response_cookie(&response, LOGIN_COOKIE);
    let authorization_url =
        url::Url::parse(response.headers()[header::LOCATION].to_str().unwrap()).unwrap();
    let state = fake
        .code(
            &Login {
                authorization_url,
                browser_binding: binding.split_once('=').unwrap().1.to_owned(),
            },
            Fault::None,
        )
        .await;
    let callback = format!("{CALLBACK_PATH}?state={state}&code=fixture-code");
    let response = handle(
        State(front.clone()),
        request(Method::GET, &callback, &binding),
    )
    .await;
    assert_eq!(response.status(), StatusCode::SEE_OTHER);
    assert_eq!(response.headers()[header::LOCATION], "/");
    (response_cookie(&response, SESSION_COOKIE), callback)
}

#[tokio::test]
async fn oidc_front_routes_only_a_verified_session_and_drains_on_sign_out() {
    oidc_front_session(Scenario::SignOut).await;
}

#[tokio::test]
async fn oidc_front_resolves_verified_subject_on_every_forward() {
    oidc_front_session(Scenario::Resolver).await;
}

#[tokio::test]
async fn oidc_auth_mode_remains_available_at_routing_capacity() {
    oidc_front_session(Scenario::Capacity).await;
}

#[tokio::test]
async fn oidc_front_drains_only_the_expired_session() {
    oidc_front_session(Scenario::Expiry).await;
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Scenario {
    SignOut,
    Resolver,
    Capacity,
    Expiry,
}

async fn oidc_front_session(scenario: Scenario) {
    let use_resolver = matches!(scenario, Scenario::Resolver | Scenario::Capacity);
    let (fake, issuer_task) = issuer().await;
    let dir = std::env::temp_dir().join(format!("s221b-{}", uuid::Uuid::new_v4().simple()));
    // Use a short directory on macOS, where sockaddr_un paths are limited.
    let short = Path::new("/tmp").join(dir.file_name().unwrap());
    std::fs::create_dir(&short).unwrap();
    struct Scratch(PathBuf);
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    let _scratch = Scratch(short.clone());
    let socket = short.join("backend");
    let backend = tokio::net::UnixListener::bind(&socket).unwrap();
    let hits = Arc::new(AtomicUsize::new(0));
    let backend_hits = hits.clone();
    let backend_task = tokio::spawn(async move {
        let app = Router::new().fallback(move |request: Request<Body>| {
            let hits = backend_hits.clone();
            async move {
                hits.fetch_add(1, Ordering::Relaxed);
                assert!(!request.headers().contains_key(header::COOKIE));
                if request.uri().path() == "/ws" {
                    return Body::from(
                        request.headers()[OWNER_MARK_HEADER]
                            .to_str()
                            .unwrap()
                            .to_owned(),
                    );
                }
                assert!(!request.headers().contains_key(OWNER_MARK_HEADER));
                if request.uri().path() == "/stream" {
                    let data = stream::once(async {
                        Ok::<_, std::convert::Infallible>(Bytes::from_static(b"open"))
                    })
                    .chain(stream::pending());
                    return Body::from_stream(data);
                }
                Body::from("assigned owner")
            }
        });
        axum::serve(backend, app).await.unwrap();
    });
    let cancel = CancellationToken::new();
    let callback = format!("https://{HOST}{CALLBACK_PATH}");
    let client = discover(&fake).await;
    let uid = unsafe { libc::geteuid() };
    let expected_mark = owner_mark(
        HOST,
        &Backend {
            socket: socket.clone(),
            uid,
        },
    );
    let resolver_socket = short.join("resolver");
    let resolver_hits = Arc::new(AtomicUsize::new(0));
    let (routing, resolver_task) = if use_resolver {
        let listener = tokio::net::UnixListener::bind(&resolver_socket).unwrap();
        let hits = resolver_hits.clone();
        let task = tokio::spawn(async move {
            loop {
                let (mut peer, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                peer.read_to_end(&mut request).await.unwrap();
                assert_eq!(
                    serde_json::from_slice::<serde_json::Value>(&request).unwrap(),
                    serde_json::json!({"identity":"person-42"})
                );
                let attempt = hits.fetch_add(1, Ordering::Relaxed);
                let reply = if scenario == Scenario::Resolver && attempt == 1 {
                    serde_json::json!({"denied":true})
                } else {
                    serde_json::json!({"backend":{"socket":socket,"uid":uid}})
                };
                peer.write_all(&serde_json::to_vec(&reply).unwrap())
                    .await
                    .unwrap();
                peer.shutdown().await.unwrap();
            }
        });
        (
            Routing::Resolver {
                resolver: Resolver {
                    socket: resolver_socket,
                    uid,
                },
                shutdown: cancel.clone(),
                forwards: Arc::new(Semaphore::new(if scenario == Scenario::Capacity {
                    1
                } else {
                    MAX_SESSIONS
                })),
            },
            Some(task),
        )
    } else {
        let mut admission = Admission::default();
        assert!(admission.publish(
            Some(BTreeMap::from([(
                RouteIdentity::Oidc {
                    issuer: fake.base.clone(),
                    subject: "person-42".into()
                },
                Backend { socket, uid },
            )])),
            0,
            &cancel
        ));
        (Routing::File(Arc::new(Mutex::new(admission))), None)
    };
    let front = Arc::new(Front {
        config: Config {
            listen_socket: short.join("front"),
            public_host: HOST.into(),
            gateway_url: None,
            trusted_proxy: None,
            oidc: Some(OidcConfig {
                peer_uid: uid,
                issuer: fake.base.clone(),
                client_id: "studio".into(),
                client_secret_env: None,
                callback,
            }),
            owner_routes: None,
            owner_resolver: None,
        },
        auth: Auth::Oidc(Box::new(OidcFront {
            client,
            sessions: Mutex::new(BTreeMap::new()),
        })),
        routing,
        cancel: cancel.clone(),
    });
    let response = handle(State(front.clone()), request(Method::GET, "/owner", "")).await;
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(hits.load(Ordering::Relaxed), 0);
    let (session, callback) = login(&front, &fake).await;
    let (second_session, _) = login(&front, &fake).await;
    assert_ne!(session, second_session);
    let response = handle(State(front.clone()), request(Method::GET, &callback, "")).await;
    assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    if scenario != Scenario::Capacity {
        let response = handle(
            State(front.clone()),
            request(Method::GET, "/owner", &session),
        )
        .await;
        assert_eq!(
            to_bytes(response.into_body(), 1024).await.unwrap(),
            "assigned owner"
        );
    }

    if scenario == Scenario::SignOut {
        let mut upgrade = request(Method::GET, "/ws", &session);
        upgrade
            .headers_mut()
            .insert(header::UPGRADE, "websocket".parse().unwrap());
        upgrade
            .headers_mut()
            .append(OWNER_MARK_HEADER, "untrusted".parse().unwrap());
        let response = handle(State(front.clone()), upgrade).await;
        assert_eq!(
            to_bytes(response.into_body(), 1024).await.unwrap(),
            expected_mark
        );
    }

    if scenario == Scenario::Resolver {
        assert_eq!(
            handle(
                State(front.clone()),
                request(Method::GET, "/owner", &session)
            )
            .await
            .status(),
            StatusCode::FORBIDDEN
        );
    }

    let expires_at = Instant::now() + std::time::Duration::from_secs(30);
    let session = if scenario == Scenario::Expiry {
        // Exercise front expiry without changing the IdP's wall clock.
        let Auth::Oidc(oidc) = &front.auth else {
            unreachable!()
        };
        let id = oidc
            .publish(
                &front,
                VerifiedSession {
                    principal: Principal {
                        issuer: fake.base.clone(),
                        subject: "person-42".into(),
                    },
                    expires_at,
                },
            )
            .unwrap();
        format!("{SESSION_COOKIE}={id}")
    } else {
        session
    };
    // No upstream setup deadline can close this already established stream.
    let established = handle(
        State(front.clone()),
        request(Method::GET, "/stream", &session),
    )
    .await;
    assert_eq!(established.status(), StatusCode::OK);
    let mut data = established.into_body().into_data_stream();
    assert_eq!(data.next().await.unwrap().unwrap(), "open");
    if scenario == Scenario::Capacity {
        assert_eq!(
            handle(
                State(front.clone()),
                request(Method::GET, "/stream", &session)
            )
            .await
            .status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
        let mode = handle(
            State(front.clone()),
            request(Method::GET, "/auth-mode", &session),
        )
        .await;
        assert_eq!(mode.status(), StatusCode::OK);
        let body = to_bytes(mode.into_body(), 1024).await.unwrap();
        let mode: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(mode["team_oidc"], true);
        assert_eq!(mode["team"], true);
    }
    if scenario == Scenario::Expiry {
        tokio::time::pause();
        tokio::time::advance(expires_at.saturating_duration_since(Instant::now())).await;
        tokio::time::resume();
    } else if scenario == Scenario::SignOut {
        let mut cross_site = request(Method::POST, LOGOUT_PATH, &session);
        cross_site.headers_mut().insert(
            header::ORIGIN,
            "https://different.example.test".parse().unwrap(),
        );
        assert_eq!(
            handle(State(front.clone()), cross_site).await.status(),
            StatusCode::FORBIDDEN
        );
        let response = tokio::time::timeout(
            LOCAL_SERVICE_DEADLINE,
            handle(
                State(front.clone()),
                request(Method::POST, LOGOUT_PATH, &session),
            ),
        )
        .await
        .expect("sign-out drains the established forward");
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        assert_eq!(
            response_cookie(&response, SESSION_COOKIE),
            format!("{SESSION_COOKIE}=")
        );
    }
    if matches!(scenario, Scenario::SignOut | Scenario::Expiry) {
        let closed = tokio::time::timeout(LOCAL_SERVICE_DEADLINE, data.next())
            .await
            .expect("retired session stream closes");
        assert!(closed.is_none_or(|frame| frame.is_err()));
        for (cookie, expected) in [
            (session, StatusCode::UNAUTHORIZED),
            (second_session, StatusCode::OK),
        ] {
            assert_eq!(
                handle(
                    State(front.clone()),
                    request(Method::GET, "/owner", &cookie)
                )
                .await
                .status(),
                expected
            );
        }
    }
    drop(data);
    cancel.cancel();
    if let Some(task) = resolver_task {
        task.abort();
    }
    backend_task.abort();
    issuer_task.abort();
}
