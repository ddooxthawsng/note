use serde_json::{Map, Value};
use worker::{Env, Method, Request, Response};

use crate::auth::authenticate;
use crate::crypto::{encrypt_if_plaintext_with_aad, get_app_enc_keys};
use crate::domain::{safe_json_parse, AppConfigRow};
use crate::error::AppError;
use crate::http::{d1_i64, d1_str, decode_uri_component, json_response_with_headers, now_ms, read_json_body};

const NON_ADMIN_ALLOWED_CONFIG_DOCS: &[&str] = &["storage", "ai", "ai_retention"];

pub fn is_config_doc_allowed_for_non_admin(doc_id: &str) -> bool {
    NON_ADMIN_ALLOWED_CONFIG_DOCS.contains(&doc_id)
}

pub async fn handle_config_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let Some(raw_doc_id) = pathname.strip_prefix("/api/config/") else {
        return Ok(None);
    };
    if raw_doc_id.is_empty() || raw_doc_id.contains('/') {
        return Ok(None);
    }

    let doc_id = decode_uri_component(raw_doc_id);
    let method = req.method();
    let db = env.d1("DB")?;

    if method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        if user.role != "admin" && !is_config_doc_allowed_for_non_admin(&doc_id) {
            return Err(AppError::Forbidden("Forbidden".to_string()));
        }
        let row = db
            .prepare("SELECT * FROM app_config WHERE doc_id = ?")
            .bind(&[d1_str(&doc_id)])?
            .first::<AppConfigRow>(None)
            .await?;

        let Some(row) = row else {
            return Ok(Some(json_response_with_headers(
                &serde_json::json!({
                    "docId": doc_id,
                    "data": null,
                    "updatedBy": null,
                    "updatedAt": null,
                }),
                200,
                &[("Cache-Control", "no-store")],
            )?));
        };

        let mut data: Map<String, Value> = safe_json_parse(row.data_json.as_deref(), Map::new());
        if doc_id == "ai" {
            let mut has_key_by_provider = Map::new();
            let mut has_external_key = false;
            let pk_map = data.get("providerKeys").and_then(|v| v.as_object()).cloned().unwrap_or_default();
            for p in ["gemini", "groq", "openrouter", "cerebras", "mistral", "nvidia"] {
                let present = pk_map
                    .get(p)
                    .and_then(|v| v.as_str())
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
                if present {
                    has_external_key = true;
                }
                has_key_by_provider.insert(p.to_string(), Value::Bool(present));
            }
            if data
                .get("apiKey")
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
            {
                has_external_key = true;
                if let Some(p) = data.get("provider").and_then(|v| v.as_str()) {
                    if p != "cloudflare" {
                        has_key_by_provider.insert(p.to_string(), Value::Bool(true));
                    }
                }
            }
            // Never return raw or encrypted AI API keys to browsers (even admin)
            data.remove("apiKey");
            data.remove("providerKeys");
            data.insert("hasExternalKey".to_string(), Value::Bool(has_external_key));
            data.insert("hasKeyByProvider".to_string(), Value::Object(has_key_by_provider));
        }
        return Ok(Some(json_response_with_headers(
            &serde_json::json!({
                "docId": row.doc_id,
                "data": data,
                "updatedBy": row.updated_by,
                "updatedAt": row.updated_at,
            }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    if method == Method::Put || method == Method::Patch {
        let admin = authenticate(req, env, false, true, true).await?;
        let body: Map<String, Value> = read_json_body(req).await?;

        let payload_data: Map<String, Value> = match body.get("data").and_then(|v| v.as_object()) {
            Some(obj) => obj.clone(),
            None => body,
        };

        let existing = db
            .prepare("SELECT * FROM app_config WHERE doc_id = ?")
            .bind(&[d1_str(&doc_id)])?
            .first::<AppConfigRow>(None)
            .await?;

        let mut merged_data = if method == Method::Patch {
            if let Some(ref ex) = existing {
                let mut base: Map<String, Value> =
                    safe_json_parse(ex.data_json.as_deref(), Map::new());
                for (k, v) in payload_data {
                    base.insert(k, v);
                }
                base
            } else {
                payload_data
            }
        } else {
            payload_data
        };

        let mut response_data = merged_data.clone();
        if doc_id == "ai" {
            let enc_keys = get_app_enc_keys(env)?;
            let existing_data: Map<String, Value> = existing
                .as_ref()
                .map(|ex| safe_json_parse(ex.data_json.as_deref(), Map::new()))
                .unwrap_or_default();
            let existing_pk: Map<String, Value> = existing_data
                .get("providerKeys")
                .and_then(|v| v.as_object())
                .cloned()
                .unwrap_or_default();

            let clear_providers: std::collections::HashSet<String> = merged_data
                .remove("clearProviders")
                .and_then(|v| v.as_array().cloned())
                .unwrap_or_default()
                .into_iter()
                .filter_map(|v| v.as_str().map(|s| s.trim().to_ascii_lowercase()))
                .collect();

            if let Some(Value::String(raw_k)) = merged_data.get("apiKey").cloned() {
                if !raw_k.trim().is_empty() && !raw_k.contains("••••") {
                    let enc = encrypt_if_plaintext_with_aad(
                        &raw_k,
                        &enc_keys.current,
                        &enc_keys.kid,
                        "app_config:ai:apiKey",
                    )?;
                    merged_data.insert("apiKey".to_string(), Value::String(enc));
                } else if let Some(prev) = existing_data.get("apiKey").cloned() {
                    merged_data.insert("apiKey".to_string(), prev);
                } else {
                    merged_data.remove("apiKey");
                }
            } else if let Some(prev) = existing_data.get("apiKey").cloned() {
                merged_data.insert("apiKey".to_string(), prev);
            }

            let mut next_pk = existing_pk;
            for p in &clear_providers {
                next_pk.remove(p);
            }
            if let Some(Value::Object(incoming_pk)) = merged_data.get("providerKeys").cloned() {
                for (k, v) in incoming_pk {
                    if clear_providers.contains(&k.to_ascii_lowercase()) {
                        continue;
                    }
                    if let Value::String(raw_k) = v {
                        if !raw_k.trim().is_empty() && !raw_k.contains("••••") {
                            let aad = format!("app_config:ai:providerKeys:{k}");
                            let enc = encrypt_if_plaintext_with_aad(
                                &raw_k,
                                &enc_keys.current,
                                &enc_keys.kid,
                                &aad,
                            )?;
                            next_pk.insert(k, Value::String(enc));
                        }
                    }
                }
            }
            merged_data.insert("providerKeys".to_string(), Value::Object(next_pk.clone()));

            let mut has_key_by_provider = Map::new();
            let mut has_external_key = false;
            for p in ["gemini", "groq", "openrouter", "cerebras", "mistral", "nvidia"] {
                let present = next_pk
                    .get(p)
                    .and_then(|v| v.as_str())
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
                if present {
                    has_external_key = true;
                }
                has_key_by_provider.insert(p.to_string(), Value::Bool(present));
            }
            response_data.remove("apiKey");
            response_data.remove("providerKeys");
            response_data.remove("clearProviders");
            response_data.insert("hasExternalKey".to_string(), Value::Bool(has_external_key));
            response_data.insert("hasKeyByProvider".to_string(), Value::Object(has_key_by_provider));
        }

        let now = now_ms();
        let updated_by = if !admin.email.is_empty() {
            admin.email.clone()
        } else {
            admin.uid.clone()
        };
        let data_json = serde_json::to_string(&merged_data)?;

        db.prepare(
            "INSERT INTO app_config (doc_id, data_json, updated_by, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(doc_id) DO UPDATE SET data_json = excluded.data_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
        )
        .bind(&[
            d1_str(&doc_id),
            d1_str(&data_json),
            d1_str(&updated_by),
            d1_i64(now),
        ])?
        .run()
        .await?;

        if doc_id == "storage" || doc_id == "telegram" {
            crate::telegram::invalidate_telegram_config_cache();
            crate::storage::invalidate_quota_cache(None);
        }

        return Ok(Some(json_response_with_headers(
            &serde_json::json!({
                "docId": doc_id,
                "data": response_data,
                "updatedBy": updated_by,
                "updatedAt": now,
            }),
            200,
            &[("Cache-Control", "no-store")],
        )?));
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn non_admin_config_allowlist_blocks_sensitive_docs() {
        assert!(is_config_doc_allowed_for_non_admin("storage"));
        assert!(is_config_doc_allowed_for_non_admin("ai"));
        assert!(is_config_doc_allowed_for_non_admin("ai_retention"));
        assert!(!is_config_doc_allowed_for_non_admin("gemini"));
        assert!(!is_config_doc_allowed_for_non_admin("telegram"));
        assert!(!is_config_doc_allowed_for_non_admin("cloudflare_analytics"));
        assert!(!is_config_doc_allowed_for_non_admin("quota_cache_u123"));
    }
}
