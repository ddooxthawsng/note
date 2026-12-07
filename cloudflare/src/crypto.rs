use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use hmac::{Hmac, Mac};
use pbkdf2::pbkdf2_hmac;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use subtle::ConstantTimeEq;

use crate::error::AppError;
use crate::http::now_secs;

pub const PRIMARY_ADMIN_EMAIL: &str = "ddooxthawsng@gmail.com";
pub const PBKDF2_ITERATIONS: u32 = 100_000;
pub const JWT_TTL_SECONDS: i64 = 60 * 60 * 24 * 7;

type HmacSha256 = Hmac<Sha256>;

pub fn hash_password(password: &str, salt_hex: Option<&str>) -> Result<(String, String), AppError> {
    let salt: Vec<u8> = match salt_hex {
        Some(s) => hex::decode(s.trim())
            .map_err(|_| AppError::Internal("Invalid password salt hex".to_string()))?,
        None => {
            let mut buf = [0u8; 16];
            getrandom::getrandom(&mut buf)
                .map_err(|e| AppError::Internal(format!("RNG failure: {e}")))?;
            buf.to_vec()
        }
    };

    let mut dk = [0u8; 32];
    pbkdf2_hmac::<Sha256>(password.as_bytes(), &salt, PBKDF2_ITERATIONS, &mut dk);
    Ok((hex::encode(&salt), hex::encode(dk)))
}

pub fn verify_password(password: &str, salt_hex: &str, expected_hash_hex: &str) -> bool {
    if password.is_empty() || salt_hex.is_empty() || expected_hash_hex.is_empty() {
        return false;
    }
    let Ok(salt) = hex::decode(salt_hex.trim()) else {
        return false;
    };
    let Ok(expected) = hex::decode(expected_hash_hex.trim()) else {
        return false;
    };
    if expected.len() != 32 {
        return false;
    }

    let mut dk = [0u8; 32];
    pbkdf2_hmac::<Sha256>(password.as_bytes(), &salt, PBKDF2_ITERATIONS, &mut dk);
    dk.ct_eq(expected.as_slice()).into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JwtClaims {
    pub uid: String,
    pub email: String,
    pub role: String,
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub can_upload: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display_name: Option<String>,
    pub iat: i64,
    pub exp: i64,
}

#[derive(Debug, Serialize, Deserialize)]
struct JwtHeader<'a> {
    alg: &'a str,
    typ: &'a str,
}

#[derive(Debug, Deserialize)]
struct JwtHeaderOwned {
    #[serde(default)]
    alg: Option<String>,
}

pub fn sign_jwt(
    uid: &str,
    email: &str,
    role: &str,
    status: &str,
    can_upload: Option<bool>,
    display_name: Option<String>,
    secret: &str,
    ttl_seconds: Option<i64>,
) -> Result<String, AppError> {
    sign_jwt_at(
        uid,
        email,
        role,
        status,
        can_upload,
        display_name,
        secret,
        now_secs(),
        ttl_seconds.unwrap_or(JWT_TTL_SECONDS),
    )
}

#[allow(clippy::too_many_arguments)]
pub fn sign_jwt_at(
    uid: &str,
    email: &str,
    role: &str,
    status: &str,
    can_upload: Option<bool>,
    display_name: Option<String>,
    secret: &str,
    now: i64,
    ttl_seconds: i64,
) -> Result<String, AppError> {
    let claims = JwtClaims {
        uid: uid.to_string(),
        email: email.to_string(),
        role: role.to_string(),
        status: status.to_string(),
        can_upload,
        display_name,
        iat: now,
        exp: now + ttl_seconds,
    };

    let header_json = serde_json::to_vec(&JwtHeader {
        alg: "HS256",
        typ: "JWT",
    })?;
    let payload_json = serde_json::to_vec(&claims)?;

    let header_b64 = URL_SAFE_NO_PAD.encode(header_json);
    let payload_b64 = URL_SAFE_NO_PAD.encode(payload_json);
    let signing_input = format!("{header_b64}.{payload_b64}");

    let mut mac = HmacSha256::new_from_slice(secret.as_bytes())
        .map_err(|_| AppError::Internal("Invalid HMAC secret".to_string()))?;
    mac.update(signing_input.as_bytes());
    let sig = mac.finalize().into_bytes();

    Ok(format!(
        "{signing_input}.{}",
        URL_SAFE_NO_PAD.encode(sig.as_slice())
    ))
}

pub fn verify_jwt(token: &str, secret: &str) -> Option<JwtClaims> {
    verify_jwt_at(token, secret, now_secs())
}

pub fn verify_jwt_at(token: &str, secret: &str, now: i64) -> Option<JwtClaims> {
    let mut parts = token.split('.');
    let header_b64 = parts.next()?;
    let payload_b64 = parts.next()?;
    let sig_b64 = parts.next()?;
    if parts.next().is_some() {
        return None;
    }

    let header_bytes = URL_SAFE_NO_PAD.decode(header_b64).ok()?;
    let header: JwtHeaderOwned = serde_json::from_slice(&header_bytes).ok()?;
    if header.alg.as_deref() != Some("HS256") {
        return None;
    }

    let sig_bytes = URL_SAFE_NO_PAD.decode(sig_b64).ok()?;
    let signing_input = format!("{header_b64}.{payload_b64}");
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).ok()?;
    mac.update(signing_input.as_bytes());
    mac.verify_slice(&sig_bytes).ok()?;

    let payload_bytes = URL_SAFE_NO_PAD.decode(payload_b64).ok()?;
    let claims: JwtClaims = serde_json::from_slice(&payload_bytes).ok()?;
    if claims.uid.is_empty() || claims.email.is_empty() {
        return None;
    }
    if claims.exp <= now {
        return None;
    }
    Some(claims)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verify_password_matches_live_d1_super_admin_hash() {
        assert!(verify_password(
            "12345678",
            "e9a44ac5819c17d4369b58b5b1aa47ca",
            "8a519dd84793b10c2b7ebfbcd06caae2e330c43aeeaa4a904f4bdc570fe480ca",
        ));
        assert!(!verify_password(
            "wrong-password",
            "e9a44ac5819c17d4369b58b5b1aa47ca",
            "8a519dd84793b10c2b7ebfbcd06caae2e330c43aeeaa4a904f4bdc570fe480ca",
        ));
        assert!(!verify_password(
            "",
            "e9a44ac5819c17d4369b58b5b1aa47ca",
            "8a519dd84793b10c2b7ebfbcd06caae2e330c43aeeaa4a904f4bdc570fe480ca",
        ));
    }

    #[test]
    fn hash_password_roundtrip() {
        let (salt_hex, hash_hex) = hash_password("secret-pw", None).unwrap();
        assert_eq!(salt_hex.len(), 32);
        assert_eq!(hash_hex.len(), 64);
        assert!(verify_password("secret-pw", &salt_hex, &hash_hex));
        assert!(!verify_password("other-pw", &salt_hex, &hash_hex));
    }

    #[test]
    fn jwt_sign_verify_rejects_wrong_secret_tampered_and_expired() {
        let secret = "test-super-secret-jwt-key";
        let now = 1_700_000_000;
        let token = sign_jwt_at(
            "u-1",
            "alice@example.com",
            "user",
            "approved",
            Some(false),
            Some("Alice".to_string()),
            secret,
            now,
            3600,
        )
        .unwrap();

        let claims = verify_jwt_at(&token, secret, now + 100).unwrap();
        assert_eq!(claims.uid, "u-1");
        assert_eq!(claims.email, "alice@example.com");
        assert_eq!(claims.can_upload, Some(false));
        assert_eq!(claims.display_name.as_deref(), Some("Alice"));

        // Wrong secret
        assert!(verify_jwt_at(&token, "wrong-secret", now + 100).is_none());

        // Tampered payload
        let parts: Vec<&str> = token.split('.').collect();
        let tampered_payload = URL_SAFE_NO_PAD.encode(
            br#"{"uid":"admin","email":"alice@example.com","role":"admin","status":"approved","iat":1700000000,"exp":1700003600}"#,
        );
        let tampered = format!("{}.{tampered_payload}.{}", parts[0], parts[2]);
        assert!(verify_jwt_at(&tampered, secret, now + 100).is_none());

        // Expired token
        let expired = sign_jwt_at(
            "u-1",
            "alice@example.com",
            "user",
            "approved",
            None,
            None,
            secret,
            now,
            -10,
        )
        .unwrap();
        assert!(verify_jwt_at(&expired, secret, now).is_none());
    }
}
