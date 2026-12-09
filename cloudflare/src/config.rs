use serde_json::{Map, Value};
use worker::{Env, Method, Request, Response};

use crate::auth::authenticate;
use crate::domain::{safe_json_parse, AppConfigRow};
use crate::error::AppError;
use crate::http::{d1_i64, d1_str, decode_uri_component, json_response, now_ms, read_json_body};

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
        if (doc_id == "telegram" || doc_id == "cloudflare_analytics") && user.role != "admin" {
            return Err(AppError::Forbidden("Forbidden".to_string()));
        }
        let row = db
            .prepare("SELECT * FROM app_config WHERE doc_id = ?")
            .bind(&[d1_str(&doc_id)])?
            .first::<AppConfigRow>(None)
            .await?;

        let Some(row) = row else {
            return Ok(Some(json_response(
                &serde_json::json!({
                    "docId": doc_id,
                    "data": null,
                    "updatedBy": null,
                    "updatedAt": null,
                }),
                200,
            )?));
        };

        let mut data: Map<String, Value> = safe_json_parse(row.data_json.as_deref(), Map::new());
        if doc_id == "ai" && user.role != "admin" {
            let has_key_in_map = data
                .get("providerKeys")
                .and_then(|v| v.as_object())
                .map(|m| m.values().any(|val| val.as_str().map(|s| !s.trim().is_empty()).unwrap_or(false)))
                .unwrap_or(false);
            let has_external_key = has_key_in_map
                || data
                    .get("apiKey")
                    .and_then(|v| v.as_str())
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
            data.remove("apiKey");
            data.remove("providerKeys");
            data.insert("hasExternalKey".to_string(), Value::Bool(has_external_key));
        }
        return Ok(Some(json_response(
            &serde_json::json!({
                "docId": row.doc_id,
                "data": data,
                "updatedBy": row.updated_by,
                "updatedAt": row.updated_at,
            }),
            200,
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

        let merged_data = if method == Method::Patch {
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

        return Ok(Some(json_response(
            &serde_json::json!({
                "docId": doc_id,
                "data": merged_data,
                "updatedBy": updated_by,
                "updatedAt": now,
            }),
            200,
        )?));
    }

    Ok(None)
}
