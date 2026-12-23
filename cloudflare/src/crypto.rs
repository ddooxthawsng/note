use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use hmac::{Hmac, Mac};
use pbkdf2::pbkdf2_hmac;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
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

pub fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

pub fn constant_time_eq_hex(a: &str, b: &str) -> bool {
    let al = a.trim().to_ascii_lowercase();
    let bl = b.trim().to_ascii_lowercase();
    if al.is_empty() || al.len() != bl.len() {
        return false;
    }
    al.as_bytes().ct_eq(bl.as_bytes()).into()
}

pub fn derive_k8s_enc_key(secret_material: &str) -> [u8; 32] {
    derive_domain_key("tool-note:build-k8s:v1:enc:", secret_material)
}

fn derive_domain_key(prefix: &str, secret_material: &str) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(prefix.as_bytes());
    hasher.update(secret_material.as_bytes());
    let digest = hasher.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

fn apply_hmac_ctr_keystream(enc_key: &[u8; 32], nonce: &[u8; 16], data: &[u8]) -> Result<Vec<u8>, AppError> {
    let mut out = Vec::with_capacity(data.len());
    let mut block_idx: u32 = 0;
    for chunk in data.chunks(32) {
        let mut mac = HmacSha256::new_from_slice(enc_key)
            .map_err(|_| AppError::Internal("Invalid encryption key".to_string()))?;
        mac.update(nonce);
        mac.update(&block_idx.to_be_bytes());
        let ks = mac.finalize().into_bytes();
        for (b, k) in chunk.iter().zip(ks.iter()) {
            out.push(b ^ k);
        }
        block_idx = block_idx
            .checked_add(1)
            .ok_or_else(|| AppError::Internal("Payload too large".to_string()))?;
    }
    Ok(out)
}

fn compute_etm_tag(mac_key: &[u8; 32], nonce: &[u8; 16], ciphertext: &[u8]) -> Result<[u8; 32], AppError> {
    let mut mac = HmacSha256::new_from_slice(mac_key)
        .map_err(|_| AppError::Internal("Invalid MAC key".to_string()))?;
    mac.update(b"v1:");
    mac.update(nonce);
    mac.update(ciphertext);
    let digest = mac.finalize().into_bytes();
    let mut tag = [0u8; 32];
    tag.copy_from_slice(&digest);
    Ok(tag)
}

/// Encrypt-then-MAC authenticated encryption (HMAC-SHA256-CTR + HMAC-SHA256 tag)
/// using independent domain-separated subkeys. Format: `v1:<nonce_b64>:<ct_and_tag_b64>`.
pub fn encrypt_secret(plaintext: &str, key_material: &str) -> Result<String, AppError> {
    if key_material.trim().is_empty() {
        return Err(AppError::Internal("Missing encryption key material".to_string()));
    }
    let mut nonce = [0u8; 16];
    getrandom::getrandom(&mut nonce)
        .map_err(|e| AppError::Internal(format!("RNG failure: {e}")))?;
    let enc_key = derive_k8s_enc_key(key_material);
    let mac_key = derive_domain_key("tool-note:build-k8s:v1:mac:", key_material);
    let ciphertext = apply_hmac_ctr_keystream(&enc_key, &nonce, plaintext.as_bytes())?;
    let tag = compute_etm_tag(&mac_key, &nonce, &ciphertext)?;

    let mut payload = Vec::with_capacity(ciphertext.len() + 32);
    payload.extend_from_slice(&ciphertext);
    payload.extend_from_slice(&tag);
    Ok(format!(
        "v1:{}:{}",
        URL_SAFE_NO_PAD.encode(nonce),
        URL_SAFE_NO_PAD.encode(payload)
    ))
}

pub fn decrypt_secret(encoded: &str, key_material: &str) -> Result<String, AppError> {
    if key_material.trim().is_empty() {
        return Err(AppError::Internal("Missing encryption key material".to_string()));
    }
    let mut parts = encoded.split(':');
    let version = parts.next().unwrap_or("");
    let nonce_b64 = parts.next().unwrap_or("");
    let payload_b64 = parts.next().unwrap_or("");
    if version != "v1" || parts.next().is_some() || nonce_b64.is_empty() || payload_b64.is_empty() {
        return Err(AppError::Internal("Invalid ciphertext format".to_string()));
    }
    let nonce_vec = URL_SAFE_NO_PAD
        .decode(nonce_b64)
        .map_err(|_| AppError::Internal("Invalid ciphertext nonce".to_string()))?;
    if nonce_vec.len() != 16 {
        return Err(AppError::Internal("Invalid ciphertext nonce length".to_string()));
    }
    let mut nonce = [0u8; 16];
    nonce.copy_from_slice(&nonce_vec);

    let payload = URL_SAFE_NO_PAD
        .decode(payload_b64)
        .map_err(|_| AppError::Internal("Invalid ciphertext payload".to_string()))?;
    if payload.len() < 32 {
        return Err(AppError::Internal("Truncated ciphertext".to_string()));
    }
    let (ciphertext, tag) = payload.split_at(payload.len() - 32);
    let mac_key = derive_domain_key("tool-note:build-k8s:v1:mac:", key_material);
    let expected_tag = compute_etm_tag(&mac_key, &nonce, ciphertext)?;
    if !bool::from(expected_tag.ct_eq(tag)) {
        return Err(AppError::Internal("Ciphertext authentication failed".to_string()));
    }
    let enc_key = derive_k8s_enc_key(key_material);
    let plaintext_bytes = apply_hmac_ctr_keystream(&enc_key, &nonce, ciphertext)?;
    String::from_utf8(plaintext_bytes)
        .map_err(|_| AppError::Internal("Decrypted secret is not valid UTF-8".to_string()))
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

    #[test]
    fn test_sha256_and_constant_time_eq_hex() {
        let digest = sha256_hex("hello");
        assert_eq!(
            digest,
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        );
        assert!(constant_time_eq_hex(&digest, &digest.to_uppercase()));
        assert!(!constant_time_eq_hex(&digest, "0000"));
        assert!(!constant_time_eq_hex(
            &digest,
            "3cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        ));
    }

    #[test]
    fn test_encrypt_decrypt_secret_roundtrip_and_tamper() {
        let key = "test-build-k8s-master-secret";
        let plaintext = "apiVersion: v1\nclusters:\n- name: sit\n  cluster:\n    server: https://10.0.0.1:6443\n";
        let c1 = encrypt_secret(plaintext, key).unwrap();
        let c2 = encrypt_secret(plaintext, key).unwrap();
        assert!(c1.starts_with("v1:"));
        assert!(c2.starts_with("v1:"));
        assert_ne!(c1, c2, "random 16-byte nonce must produce distinct ciphertexts");
        assert_eq!(decrypt_secret(&c1, key).unwrap(), plaintext);
        assert_eq!(decrypt_secret(&c2, key).unwrap(), plaintext);

        // Wrong key fails
        assert!(decrypt_secret(&c1, "wrong-key").is_err());

        // Missing prefix fails
        assert!(decrypt_secret("v0:abc:def", key).is_err());

        // Tamper 1 byte in ciphertext payload fails AES-GCM auth tag verification
        let mut chars: Vec<char> = c1.chars().collect();
        let last = chars.len() - 2;
        chars[last] = if chars[last] == 'A' { 'B' } else { 'A' };
        let tampered: String = chars.into_iter().collect();
        assert!(decrypt_secret(&tampered, key).is_err());
    }
}
