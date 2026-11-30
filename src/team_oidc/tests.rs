use super::*;
use axum::{
    Json, Router,
    body::Bytes,
    extract::State,
    http::StatusCode,
    routing::{get, post},
};
use openidconnect::{JsonWebKeyId, PrivateSigningKey, core::CoreEdDsaPrivateSigningKey};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, sync::Arc};

const CALLBACK: &str = "https://studio.example.test/_team/callback";

// Public fixture seed, never used outside this local issuer.
const TEST_KEY: &str = "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n-----END PRIVATE KEY-----";

pub(crate) struct Fake {
    pub(crate) base: String,
    key: CoreEdDsaPrivateSigningKey,
    grant: Mutex<Option<Grant>>,
}

struct Grant {
    nonce: String,
    challenge: String,
    fault: Fault,
}

#[derive(Clone, Copy)]
pub(crate) enum Fault {
    None,
    Issuer,
    Audience,
    Nonce,
    Expired,
    Signature,
}

impl Fake {
    pub(crate) async fn code(&self, login: &Login, fault: Fault) -> String {
        let query: BTreeMap<_, _> = login.authorization_url.query_pairs().into_owned().collect();
        assert_eq!(login.authorization_url.path(), "/authorize");
        assert_eq!(query["response_type"], "code");
        assert_eq!(query["scope"], "openid");
        assert_eq!(query["client_id"], "studio");
        assert_eq!(query["redirect_uri"], CALLBACK);
        assert_eq!(query["code_challenge_method"], "S256");
        assert_ne!(query["state"], login.browser_binding);
        assert_ne!(query["state"], query["nonce"]);
        assert_eq!(query["code_challenge"].len(), 43);
        *self.grant.lock().await = Some(Grant {
            nonce: query["nonce"].clone(),
            challenge: query["code_challenge"].clone(),
            fault,
        });
        query["state"].clone()
    }
}

async fn token(State(fake): State<Arc<Fake>>, body: Bytes) -> Result<Json<Value>, StatusCode> {
    let form: BTreeMap<_, _> = url::form_urlencoded::parse(&body).into_owned().collect();
    let bad = StatusCode::BAD_REQUEST;
    let grant = fake.grant.lock().await.take().ok_or(bad)?;
    let verifier = form.get("code_verifier").ok_or(bad)?;
    if URL_SAFE_NO_PAD.encode(Sha256::digest(verifier)) != grant.challenge
        || form.get("code").map(String::as_str) != Some("fixture-code")
        || form.get("redirect_uri").map(String::as_str) != Some(CALLBACK)
        || form.get("grant_type").map(String::as_str) != Some("authorization_code")
    {
        return Err(bad);
    }
    let now = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    let mut claims = json!({
        "iss": fake.base,
        "sub": "person-42",
        "aud": "studio",
        "iat": now - 60,
        "exp": now + 7200,
        "nonce": grant.nonce,
        "email": "not-an-owner-route@example.test",
    });
    match grant.fault {
        Fault::Issuer => claims["iss"] = json!("https://different.example.test"),
        Fault::Audience => claims["aud"] = json!("another-client"),
        Fault::Nonce => claims["nonce"] = json!("different-nonce"),
        Fault::Expired => claims["exp"] = json!(now - 10),
        _ => (),
    }
    let header = URL_SAFE_NO_PAD.encode(br#"{"alg":"EdDSA","kid":"fixture"}"#);
    let payload = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&claims).unwrap());
    let content = format!("{header}.{payload}");
    let mut signature = fake
        .key
        .sign(&CoreJwsSigningAlgorithm::EdDsa, content.as_bytes())
        .unwrap();
    if matches!(grant.fault, Fault::Signature) {
        signature[0] ^= 1;
    }
    let signature = URL_SAFE_NO_PAD.encode(signature);
    Ok(Json(json!({
        "id_token": format!("{content}.{signature}"),
        "access_token": "fixture-unused",
        "token_type": "Bearer",
    })))
}

pub(crate) async fn issuer() -> (Arc<Fake>, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let fake = Arc::new(Fake {
        base: format!("http://{}", listener.local_addr().unwrap()),
        key: CoreEdDsaPrivateSigningKey::from_ed25519_pem(
            TEST_KEY,
            Some(JsonWebKeyId::new("fixture".into())),
        )
        .unwrap(),
        grant: Mutex::new(None),
    });
    let app = Router::new()
        .route(
            "/.well-known/openid-configuration",
            get(async |State(fake): State<Arc<Fake>>| {
                Json(json!({
                    "issuer": fake.base,
                    "authorization_endpoint": format!("{}/authorize", fake.base),
                    "token_endpoint": format!("{}/token", fake.base),
                    "jwks_uri": format!("{}/keys", fake.base),
                    "response_types_supported": ["code"],
                    "subject_types_supported": ["public"],
                    "id_token_signing_alg_values_supported": ["EdDSA"],
                }))
            }),
        )
        .route(
            "/keys",
            get(async |State(fake): State<Arc<Fake>>| {
                Json(json!({"keys": [fake.key.as_verification_key()]}))
            }),
        )
        .route("/token", post(token))
        .with_state(fake.clone());
    (
        fake,
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() }),
    )
}

pub(crate) async fn discover(fake: &Fake) -> Oidc {
    Oidc::discover_with(
        fake.base.clone(),
        "studio".into(),
        None,
        CALLBACK.into(),
        true,
    )
    .await
    .unwrap()
}

#[tokio::test]
async fn fake_issuer_rejects_each_invalid_token_fact() {
    let (fake, task) = issuer().await;
    let oidc = discover(&fake).await;
    for fault in [
        Fault::Issuer,
        Fault::Audience,
        Fault::Nonce,
        Fault::Expired,
        Fault::Signature,
    ] {
        let login = oidc.begin().await.unwrap();
        let state = fake.code(&login, fault).await;
        assert_eq!(
            oidc.complete(&login.browser_binding, &state, "fixture-code".into())
                .await,
            Err(Error::InvalidToken)
        );
    }
    task.abort();
}

#[tokio::test]
async fn state_binds_to_browser_and_is_consumed_once() {
    let (fake, task) = issuer().await;
    let oidc = discover(&fake).await;
    let login = oidc.begin().await.unwrap();
    let other = oidc.begin().await.unwrap();
    let state = fake.code(&login, Fault::None).await;
    for (binding, state) in [
        (&other.browser_binding, state.as_str()),
        (&login.browser_binding, "wrong"),
    ] {
        assert_eq!(
            oidc.complete(binding, state, "fixture-code".into()).await,
            Err(Error::InvalidCallback)
        );
    }
    let id = oidc
        .complete(&login.browser_binding, &state, "fixture-code".into())
        .await
        .unwrap();
    assert_eq!(
        oidc.complete(&login.browser_binding, &state, "fixture-code".into())
            .await,
        Err(Error::InvalidCallback)
    );
    let principal = Principal {
        issuer: fake.base.clone(),
        subject: "person-42".into(),
    };
    assert_eq!(oidc.session(&id).await.unwrap().principal, principal);
    let second = oidc.begin().await.unwrap();
    let second_state = fake.code(&second, Fault::None).await;
    let same_principal_id = oidc
        .complete(
            &second.browser_binding,
            &second_state,
            "fixture-code".into(),
        )
        .await
        .unwrap();
    assert_eq!(oidc.sign_out(&id).await, Some(principal.clone()));
    assert!(oidc.session(&id).await.is_none());
    assert_eq!(
        oidc.session(&same_principal_id).await.unwrap().principal,
        principal
    );
    assert_eq!(oidc.sign_out(&id).await, None);

    tokio::time::pause();
    assert!(oidc.expire(&same_principal_id).await.is_none());
    tokio::time::advance(SESSION_TTL).await;
    assert!(oidc.session(&same_principal_id).await.is_none());
    assert_eq!(oidc.expire(&same_principal_id).await, Some(principal));
    assert_eq!(oidc.expire(&same_principal_id).await, None);
    task.abort();
}

#[tokio::test]
async fn production_configuration_rejects_cleartext_issuer_before_discovery() {
    assert!(matches!(
        Oidc::discover(
            "http://127.0.0.1:9".into(),
            "studio".into(),
            None,
            CALLBACK.into()
        )
        .await,
        Err(Error::BadConfig)
    ));
}
