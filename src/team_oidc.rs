//! OIDC authentication and process-local login/session state, independent of owner routing.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use openidconnect::{
    AuthorizationCode, ClientId, ClientSecret, CsrfToken, EndpointMaybeSet, EndpointNotSet,
    EndpointSet, HttpRequest, HttpResponse, IssuerUrl, Nonce, PkceCodeChallenge, PkceCodeVerifier,
    RedirectUrl, TokenResponse,
    core::{CoreAuthenticationFlow, CoreClient, CoreJwsSigningAlgorithm, CoreProviderMetadata},
};
use std::{
    collections::HashMap,
    io,
    time::{Duration, SystemTime},
};
use tokio::{
    sync::{Mutex, Semaphore},
    time::Instant,
};
use url::Url;

const LOGIN_TTL: Duration = Duration::from_secs(300);
const SESSION_TTL: Duration = Duration::from_secs(3600);
const LOGIN_LIMIT: usize = 256;
const SESSION_LIMIT: usize = 1024;
const EXCHANGE_LIMIT: usize = 16;
const RESPONSE_BYTES: usize = 256 * 1024;

type Client = CoreClient<
    EndpointSet,
    EndpointNotSet,
    EndpointNotSet,
    EndpointNotSet,
    EndpointMaybeSet,
    EndpointMaybeSet,
>;

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
pub struct Principal {
    pub issuer: String,
    pub subject: String,
}

#[derive(Clone)]
pub struct Session {
    pub principal: Principal,
    pub expires_at: Instant,
}

pub struct Login {
    pub authorization_url: Url,
    /// An independent browser binding. The front sends this as an HttpOnly cookie, not in the URL.
    pub browser_binding: String,
}

#[derive(Debug, Eq, PartialEq)]
pub enum Error {
    BadConfig,
    Discovery,
    Busy,
    InvalidCallback,
    Exchange,
    InvalidToken,
    Randomness,
}

struct Pending {
    state: CsrfToken,
    nonce: Nonce,
    verifier: PkceCodeVerifier,
    expires_at: Instant,
}

pub struct Oidc {
    client: Client,
    http: Http,
    pending: Mutex<HashMap<String, Pending>>,
    sessions: Mutex<HashMap<String, Session>>,
    exchanges: Semaphore,
}

impl Oidc {
    pub async fn discover(
        issuer: String,
        client_id: String,
        client_secret: Option<String>,
        callback: String,
    ) -> Result<Self, Error> {
        Self::discover_with(issuer, client_id, client_secret, callback, false).await
    }

    async fn discover_with(
        issuer: String,
        client_id: String,
        client_secret: Option<String>,
        callback: String,
        allow_test_http: bool,
    ) -> Result<Self, Error> {
        let issuer = IssuerUrl::new(issuer).map_err(|_| Error::BadConfig)?;
        let callback = RedirectUrl::new(callback).map_err(|_| Error::BadConfig)?;
        if client_id.trim().is_empty()
            || client_secret.as_ref().is_some_and(String::is_empty)
            || !endpoint(issuer.url(), allow_test_http)
            || issuer.url().query().is_some()
            || !endpoint(callback.url(), false)
            || callback.url().query().is_some()
        {
            return Err(Error::BadConfig);
        }
        let http = Http {
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .no_proxy()
                .timeout(Duration::from_secs(10))
                .build()
                .map_err(|_| Error::BadConfig)?,
            allow_test_http,
        };
        let metadata = CoreProviderMetadata::discover_async(issuer, &http)
            .await
            .map_err(|_| Error::Discovery)?;
        if !endpoint(metadata.authorization_endpoint().url(), allow_test_http)
            || !metadata
                .token_endpoint()
                .is_some_and(|url| endpoint(url.url(), allow_test_http))
            || !metadata
                .id_token_signing_alg_values_supported()
                .iter()
                .any(asymmetric)
        {
            return Err(Error::BadConfig);
        }
        let client = CoreClient::from_provider_metadata(
            metadata,
            ClientId::new(client_id),
            client_secret.map(ClientSecret::new),
        )
        .set_redirect_uri(callback);
        Ok(Self {
            client,
            http,
            pending: Mutex::new(HashMap::new()),
            sessions: Mutex::new(HashMap::new()),
            exchanges: Semaphore::new(EXCHANGE_LIMIT),
        })
    }

    pub async fn begin(&self) -> Result<Login, Error> {
        let mut pending = self.pending.lock().await;
        let now = Instant::now();
        pending.retain(|_, value| value.expires_at > now);
        if pending.len() >= LOGIN_LIMIT {
            return Err(Error::Busy);
        }
        let browser_binding = random_id()?;
        let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
        let (authorization_url, state, nonce) = self
            .client
            .authorize_url(
                CoreAuthenticationFlow::AuthorizationCode,
                CsrfToken::new_random,
                Nonce::new_random,
            )
            .set_pkce_challenge(challenge)
            .url();
        pending.insert(
            browser_binding.clone(),
            Pending {
                state,
                nonce,
                verifier,
                expires_at: now + LOGIN_TTL,
            },
        );
        Ok(Login {
            authorization_url,
            browser_binding,
        })
    }

    /// Consume the browser-bound login once before making any token request.
    pub async fn complete(
        &self,
        binding: &str,
        state: &str,
        code: String,
    ) -> Result<String, Error> {
        if binding.len() != 43
            || state.is_empty()
            || state.len() > 256
            || code.is_empty()
            || code.len() > 4096
        {
            return Err(Error::InvalidCallback);
        }
        let _permit = self.exchanges.try_acquire().map_err(|_| Error::Busy)?;
        let pending = {
            let mut logins = self.pending.lock().await;
            if !logins.get(binding).is_some_and(|login| {
                login.expires_at > Instant::now() && login.state.secret() == state
            }) {
                return Err(Error::InvalidCallback);
            }
            logins.remove(binding).expect("matched pending login")
        };
        let tokens = self
            .client
            .exchange_code(AuthorizationCode::new(code))
            .map_err(|_| Error::Exchange)?
            .set_pkce_verifier(pending.verifier)
            .request_async(&self.http)
            .await
            .map_err(|_| Error::Exchange)?;
        let token = tokens.id_token().ok_or(Error::InvalidToken)?;
        if !asymmetric(token.signing_alg().map_err(|_| Error::InvalidToken)?) {
            return Err(Error::InvalidToken);
        }
        let verifier = self.client.id_token_verifier();
        let claims = token
            .claims(&verifier, &pending.nonce)
            .map_err(|_| Error::InvalidToken)?;
        let subject = claims.subject().as_str();
        if !valid_subject(subject) {
            return Err(Error::InvalidToken);
        }
        let exp =
            u64::try_from(claims.expiration().timestamp()).map_err(|_| Error::InvalidToken)?;
        let now = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .map_err(|_| Error::InvalidToken)?;
        let lifetime = Duration::from_secs(exp)
            .checked_sub(now)
            .ok_or(Error::InvalidToken)?;
        let session = Session {
            principal: Principal {
                issuer: claims.issuer().as_str().to_owned(),
                subject: subject.to_owned(),
            },
            expires_at: Instant::now() + lifetime.min(SESSION_TTL),
        };
        drop(tokens);
        let mut sessions = self.sessions.lock().await;
        // The front retires expired sessions through expire(), preserving the
        // identity for revocation instead of silently dropping it.
        if sessions.len() >= SESSION_LIMIT {
            return Err(Error::Busy);
        }
        let id = random_id()?;
        sessions.insert(id.clone(), session);
        Ok(id)
    }

    pub async fn session(&self, id: &str) -> Option<Session> {
        self.sessions
            .lock()
            .await
            .get(id)
            .filter(|s| s.expires_at > Instant::now())
            .cloned()
    }

    /// After this session's deadline, remove it and return the principal to revoke.
    pub async fn expire(&self, id: &str) -> Option<Principal> {
        let mut sessions = self.sessions.lock().await;
        if sessions
            .get(id)
            .is_some_and(|s| s.expires_at <= Instant::now())
        {
            return sessions.remove(id).map(|s| s.principal);
        }
        None
    }

    /// Remove exactly this session, not all sessions with the same identity.
    pub async fn sign_out(&self, id: &str) -> Option<Principal> {
        self.sessions
            .lock()
            .await
            .remove(id)
            .map(|session| session.principal)
    }
}

pub(crate) fn valid_subject(subject: &str) -> bool {
    !subject.is_empty()
        && subject.len() <= 255
        && subject.is_ascii()
        && !subject.bytes().any(|b| b.is_ascii_control())
}

fn asymmetric(alg: &CoreJwsSigningAlgorithm) -> bool {
    use CoreJwsSigningAlgorithm::*;
    matches!(
        alg,
        RsaSsaPkcs1V15Sha256
            | RsaSsaPkcs1V15Sha384
            | RsaSsaPkcs1V15Sha512
            | RsaSsaPssSha256
            | RsaSsaPssSha384
            | RsaSsaPssSha512
            | EcdsaP256Sha256
            | EcdsaP384Sha384
            | EdDsa
    )
}

fn endpoint(url: &Url, allow_test_http: bool) -> bool {
    (url.scheme() == "https"
        || (cfg!(test)
            && allow_test_http
            && url.scheme() == "http"
            && url.host_str() == Some("127.0.0.1")))
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
}

fn random_id() -> Result<String, Error> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|_| Error::Randomness)?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

struct Http {
    client: reqwest::Client,
    allow_test_http: bool,
}

impl<'c> openidconnect::AsyncHttpClient<'c> for Http {
    type Error = io::Error;
    type Future =
        std::pin::Pin<Box<dyn Future<Output = Result<HttpResponse, io::Error>> + Send + 'c>>;

    fn call(&'c self, request: HttpRequest) -> Self::Future {
        Box::pin(async move {
            let failure = || io::Error::other("OIDC HTTP request failed");
            let (parts, body) = request.into_parts();
            let url = Url::parse(&parts.uri.to_string()).map_err(|_| failure())?;
            if !endpoint(&url, self.allow_test_http) {
                return Err(failure());
            }
            let mut response = self
                .client
                .request(parts.method, url)
                .headers(parts.headers)
                .body(body)
                .send()
                .await
                .map_err(|_| failure())?;
            let mut output = openidconnect::http::Response::builder().status(response.status());
            *output.headers_mut().ok_or_else(failure)? = response.headers().clone();
            let mut bytes = Vec::new();
            while let Some(part) = response.chunk().await.map_err(|_| failure())? {
                if part.len() > RESPONSE_BYTES - bytes.len() {
                    return Err(failure());
                }
                bytes.extend_from_slice(&part);
            }
            output.body(bytes).map_err(|_| failure())
        })
    }
}

#[cfg(test)]
pub(crate) mod tests;
