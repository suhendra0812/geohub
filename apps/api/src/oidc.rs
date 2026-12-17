//! OpenID Connect sign-in against one provider: authorization code flow with PKCE.
//!
//! The API is the relying party. The browser only carries the authorization
//! request and the redirect back; the code is exchanged server to server, and
//! the ID token is verified against the provider's keys (`jwks_uri`) before
//! anything is trusted.

use std::{sync::Arc, time::Duration, time::Instant};

use jsonwebtoken::{decode, decode_header, jwk::JwkSet, Algorithm, DecodingKey, Validation};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::config::OidcConfig;
use crate::error::{AppError, Result};
use crate::state::AppState;

const META_TTL: Duration = Duration::from_secs(600);
pub const STATE_ISSUER: &str = "geohub-oidc";
pub const STATE_COOKIE: &str = "geohub_oidc";
const STATE_TTL_SECS: i64 = 600;
/// Algorithms an ID token may use. `none` and shared-secret algorithms never qualify.
const ALGS: [Algorithm; 3] = [Algorithm::RS256, Algorithm::PS256, Algorithm::ES256];

/// What the provider's discovery document and key set say.
pub struct Meta {
    pub issuer: String,
    pub authorization_endpoint: String,
    pub token_endpoint: String,
    pub jwks: JwkSet,
}

#[derive(Default)]
pub struct Cache(tokio::sync::Mutex<Option<(Instant, Arc<Meta>)>>);

#[derive(Deserialize)]
struct Discovery {
    issuer: String,
    authorization_endpoint: String,
    token_endpoint: String,
    jwks_uri: String,
}

async fn get_json(state: &AppState, url: &str) -> Result<Vec<u8>> {
    let res = state.http.get(url).send().await.map_err(|e| AppError::BadGateway(format!("identity provider: {e}")))?;
    if !res.status().is_success() {
        return Err(AppError::BadGateway(format!("identity provider answered {}", res.status())));
    }
    res.bytes().await.map(|b| b.to_vec()).map_err(|e| AppError::BadGateway(e.to_string()))
}

/// The provider's endpoints and keys, cached for ten minutes. `refresh` forces a fetch (a key we do not know yet).
pub async fn meta(state: &AppState, cfg: &OidcConfig, refresh: bool) -> Result<Arc<Meta>> {
    let mut slot = state.oidc_cache.0.lock().await;
    if let Some((at, m)) = slot.as_ref() {
        // A forced refresh is still limited to one fetch a minute, so unknown key ids cannot make us hammer the provider.
        let max_age = if refresh { Duration::from_secs(60) } else { META_TTL };
        if at.elapsed() < max_age {
            return Ok(m.clone());
        }
    }
    let d: Discovery = serde_json::from_slice(&get_json(state, &format!("{}/.well-known/openid-configuration", cfg.issuer)).await?)
        .map_err(|_| AppError::BadGateway("identity provider: bad discovery document".into()))?;
    if d.issuer.trim_end_matches('/') != cfg.issuer {
        return Err(AppError::BadGateway("identity provider: issuer does not match GEOHUB_OIDC_ISSUER".into()));
    }
    let jwks: JwkSet = serde_json::from_slice(&get_json(state, &d.jwks_uri).await?)
        .map_err(|_| AppError::BadGateway("identity provider: bad key set".into()))?;
    let m = Arc::new(Meta { issuer: d.issuer, authorization_endpoint: d.authorization_endpoint, token_endpoint: d.token_endpoint, jwks });
    *slot = Some((Instant::now(), m.clone()));
    Ok(m)
}

/// Kept in a signed, HttpOnly cookie between the redirect out and the callback.
#[derive(Serialize, Deserialize)]
pub struct FlowState {
    pub state: String,
    pub nonce: String,
    pub verifier: String,
    pub next: String,
    pub iss: String,
    pub exp: i64,
}

impl FlowState {
    pub fn new(next: &str) -> Self {
        Self {
            state: crate::auth::random_token(),
            nonce: crate::auth::random_token(),
            verifier: crate::auth::random_token(),
            next: next.to_string(),
            iss: STATE_ISSUER.into(),
            exp: chrono::Utc::now().timestamp() + STATE_TTL_SECS,
        }
    }
    pub fn seal(&self, secret: &str) -> Result<String> {
        jsonwebtoken::encode(&jsonwebtoken::Header::default(), self, &jsonwebtoken::EncodingKey::from_secret(secret.as_bytes()))
            .map_err(AppError::internal)
    }
    pub fn open(secret: &str, token: &str) -> Option<Self> {
        let mut v = Validation::new(Algorithm::HS256);
        v.set_issuer(&[STATE_ISSUER]);
        v.validate_aud = false;
        decode::<Self>(token, &DecodingKey::from_secret(secret.as_bytes()), &v).ok().map(|d| d.claims)
    }
}

pub fn challenge(verifier: &str) -> String {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    use sha2::{Digest, Sha256};
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

pub fn authorize_url(meta: &Meta, cfg: &OidcConfig, redirect_uri: &str, flow: &FlowState) -> Result<String> {
    let mut u = url::Url::parse(&meta.authorization_endpoint).map_err(|_| AppError::BadGateway("bad authorization endpoint".into()))?;
    u.query_pairs_mut()
        .append_pair("response_type", "code")
        .append_pair("client_id", &cfg.client_id)
        .append_pair("redirect_uri", redirect_uri)
        .append_pair("scope", &cfg.scopes)
        .append_pair("state", &flow.state)
        .append_pair("nonce", &flow.nonce)
        .append_pair("code_challenge", &challenge(&flow.verifier))
        .append_pair("code_challenge_method", "S256");
    Ok(u.to_string())
}

/// Trade the authorization code for the ID token.
pub async fn exchange(state: &AppState, meta: &Meta, cfg: &OidcConfig, redirect_uri: &str, code: &str, verifier: &str) -> Result<String> {
    #[derive(Deserialize)]
    struct Tokens {
        id_token: Option<String>,
    }
    let res = state
        .http
        .post(&meta.token_endpoint)
        .form(&[
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", redirect_uri),
            ("client_id", cfg.client_id.as_str()),
            ("client_secret", cfg.client_secret.as_str()),
            ("code_verifier", verifier),
        ])
        .send()
        .await
        .map_err(|e| AppError::BadGateway(format!("identity provider: {e}")))?;
    if !res.status().is_success() {
        return Err(AppError::BadGateway(format!("identity provider refused the code ({})", res.status())));
    }
    let body = res.bytes().await.map_err(|e| AppError::BadGateway(e.to_string()))?;
    serde_json::from_slice::<Tokens>(&body)
        .ok()
        .and_then(|t| t.id_token)
        .ok_or_else(|| AppError::BadGateway("no id_token in the answer".into()))
}

#[derive(Debug, Deserialize)]
pub struct IdClaims {
    pub sub: String,
    pub nonce: Option<String>,
    pub email: Option<String>,
    pub email_verified: Option<Value>,
    pub name: Option<String>,
    pub preferred_username: Option<String>,
}

impl IdClaims {
    /// Only an explicit `false` (or `"false"`) counts as unverified: some providers omit the claim.
    pub fn email_unverified(&self) -> bool {
        matches!(&self.email_verified, Some(Value::Bool(false))) || matches!(&self.email_verified, Some(Value::String(s)) if s == "false")
    }
}

/// Signature already chosen; checks issuer, audience, expiry and nonce.
fn check(
    token: &str,
    key: &DecodingKey,
    alg: Algorithm,
    issuer: &str,
    client_id: &str,
    nonce: &str,
) -> std::result::Result<IdClaims, &'static str> {
    let mut v = Validation::new(alg);
    v.set_issuer(&[issuer]);
    v.set_audience(&[client_id]);
    v.set_required_spec_claims(&["exp", "iss", "aud", "sub"]);
    v.leeway = 30;
    let claims = decode::<IdClaims>(token, key, &v).map_err(|_| "token")?.claims;
    // `nonce` ties the token to the browser that started the flow.
    match &claims.nonce {
        Some(n) if subtle::ConstantTimeEq::ct_eq(n.as_bytes(), nonce.as_bytes()).into() => Ok(claims),
        _ => Err("token"),
    }
}

/// `Err(true)` means the key id is unknown, so a refreshed key set may help.
pub fn verify_id_token(token: &str, meta: &Meta, cfg: &OidcConfig, nonce: &str) -> std::result::Result<IdClaims, bool> {
    let header = decode_header(token).map_err(|_| false)?;
    if !ALGS.contains(&header.alg) {
        return Err(false);
    }
    let jwk = match &header.kid {
        Some(kid) => meta.jwks.find(kid),
        None if meta.jwks.keys.len() == 1 => meta.jwks.keys.first(),
        None => None,
    };
    let Some(jwk) = jwk else { return Err(true) };
    let key = DecodingKey::from_jwk(jwk).map_err(|_| false)?;
    check(token, &key, header.alg, &meta.issuer, &cfg.client_id, nonce).map_err(|_| false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use jsonwebtoken::{encode, EncodingKey, Header};
    use serde_json::json;

    const ISS: &str = "https://idp.example/realms/jb";
    const AUD: &str = "geohub";

    fn token(claims: Value) -> (String, DecodingKey) {
        let secret = b"a-test-only-shared-secret-of-32-bytes!";
        (encode(&Header::default(), &claims, &EncodingKey::from_secret(secret)).unwrap(), DecodingKey::from_secret(secret))
    }
    fn base(exp_in: i64) -> Value {
        json!({ "iss": ISS, "aud": AUD, "sub": "u1", "exp": chrono::Utc::now().timestamp() + exp_in, "nonce": "n1", "email": "a@b.id" })
    }

    #[test]
    fn accepts_a_good_token_and_rejects_each_flaw() {
        let (t, k) = token(base(300));
        let c = check(&t, &k, Algorithm::HS256, ISS, AUD, "n1").unwrap();
        assert_eq!((c.sub.as_str(), c.email.as_deref()), ("u1", Some("a@b.id")));
        assert!(check(&t, &k, Algorithm::HS256, "https://other", AUD, "n1").is_err(), "issuer");
        assert!(check(&t, &k, Algorithm::HS256, ISS, "other-client", "n1").is_err(), "audience");
        assert!(check(&t, &k, Algorithm::HS256, ISS, AUD, "n2").is_err(), "nonce");
        let (old, k) = token(base(-300));
        assert!(check(&old, &k, Algorithm::HS256, ISS, AUD, "n1").is_err(), "expired");
        let mut no_nonce = base(300);
        no_nonce.as_object_mut().unwrap().remove("nonce");
        let (t, k) = token(no_nonce);
        assert!(check(&t, &k, Algorithm::HS256, ISS, AUD, "n1").is_err(), "missing nonce");
    }

    #[test]
    fn a_shared_secret_algorithm_is_never_accepted_from_a_provider() {
        let (t, _) = token(base(300));
        let meta = Meta {
            issuer: ISS.into(),
            authorization_endpoint: String::new(),
            token_endpoint: String::new(),
            jwks: JwkSet { keys: vec![] },
        };
        let cfg = OidcConfig {
            issuer: ISS.into(),
            client_id: AUD.into(),
            client_secret: String::new(),
            scopes: String::new(),
            label: String::new(),
            provision_org: None,
            link_by_email: true,
        };
        assert!(!verify_id_token(&t, &meta, &cfg, "n1").unwrap_err());
    }

    #[test]
    fn flow_state_roundtrip_and_pkce() {
        let secret = "x".repeat(32);
        let f = FlowState::new("/workspace");
        let back = FlowState::open(&secret, &f.seal(&secret).unwrap()).unwrap();
        assert_eq!((back.state, back.next), (f.state.clone(), "/workspace".to_string()));
        assert!(FlowState::open(&"y".repeat(32), &f.seal(&secret).unwrap()).is_none());
        // RFC 7636 appendix B.
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }
}
