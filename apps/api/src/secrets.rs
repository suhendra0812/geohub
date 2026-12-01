//! Encryption at rest for data source credentials (AES-256-GCM).
//!
//! One JSON object per data source is sealed with a random 96-bit nonce.
//! The key comes from `GEOHUB_SECRETS_KEY` (32 bytes, base64); development
//! builds without it derive a key from `JWT_SECRET`.

use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Key, Nonce,
};
use base64::Engine;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{config::Config, error::AppError};

pub struct SecretBox {
    cipher: Aes256Gcm,
}

impl SecretBox {
    pub fn new(key: [u8; 32]) -> Self {
        Self { cipher: Aes256Gcm::new(&Key::<Aes256Gcm>::from(key)) }
    }

    /// Returns `(nonce, ciphertext)`.
    pub fn seal(&self, v: &Value) -> Result<(Vec<u8>, Vec<u8>), AppError> {
        let mut nonce = [0u8; 12];
        getrandom::fill(&mut nonce).map_err(AppError::internal)?;
        let plain = serde_json::to_vec(v).map_err(AppError::internal)?;
        let ct = self.cipher.encrypt(&Nonce::from(nonce), plain.as_slice()).map_err(|_| AppError::internal("seal failed"))?;
        Ok((nonce.to_vec(), ct))
    }

    pub fn open(&self, nonce: &[u8], ct: &[u8]) -> Result<Value, AppError> {
        let nonce: [u8; 12] = nonce.try_into().map_err(|_| AppError::internal("bad nonce"))?;
        let plain = self.cipher.decrypt(&Nonce::from(nonce), ct).map_err(|_| AppError::internal("stored secrets cannot be decrypted"))?;
        serde_json::from_slice(&plain).map_err(AppError::internal)
    }
}

/// Development-only key derived from the JWT secret.
pub fn dev_key(jwt_secret: &str) -> [u8; 32] {
    Sha256::digest(format!("geohub-secrets:{jwt_secret}").as_bytes()).into()
}

/// The configured key; in development falls back to [`dev_key`]. `None` means
/// data sources are disabled (production without `GEOHUB_SECRETS_KEY`).
pub fn key_from_config(cfg: &Config) -> Result<Option<[u8; 32]>, String> {
    match &cfg.secrets_key {
        Some(b64) => {
            let raw = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| format!("GEOHUB_SECRETS_KEY: {e}"))?;
            let key: [u8; 32] = raw.try_into().map_err(|_| "GEOHUB_SECRETS_KEY must decode to 32 bytes".to_string())?;
            Ok(Some(key))
        }
        None if cfg.production => {
            tracing::warn!("GEOHUB_SECRETS_KEY not set — data sources are disabled");
            Ok(None)
        }
        None => {
            tracing::warn!("GEOHUB_SECRETS_KEY not set — deriving a development key from JWT_SECRET");
            Ok(Some(dev_key(&cfg.jwt_secret)))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn boxed(b: u8) -> SecretBox {
        SecretBox::new([b; 32])
    }

    #[test]
    fn seal_then_open_roundtrips() {
        let b = boxed(1);
        let v = json!({ "password": "p@ss" });
        let (nonce, ct) = b.seal(&v).unwrap();
        assert_eq!(b.open(&nonce, &ct).unwrap(), v);
    }

    #[test]
    fn open_with_other_key_fails() {
        let (nonce, ct) = boxed(1).seal(&json!({ "a": 1 })).unwrap();
        assert!(boxed(2).open(&nonce, &ct).is_err());
    }

    #[test]
    fn tampered_ciphertext_fails() {
        let b = boxed(1);
        let (nonce, mut ct) = b.seal(&json!({ "a": 1 })).unwrap();
        ct[0] ^= 0xff;
        assert!(b.open(&nonce, &ct).is_err());
    }

    #[test]
    fn nonces_differ() {
        let b = boxed(1);
        let v = json!({ "a": 1 });
        assert_ne!(b.seal(&v).unwrap().0, b.seal(&v).unwrap().0);
    }

    #[test]
    fn dev_key_is_stable_for_same_jwt_secret() {
        assert_eq!(dev_key("jwt-secret-one"), dev_key("jwt-secret-one"));
        assert_ne!(dev_key("jwt-secret-one"), dev_key("jwt-secret-two"));
    }
}
