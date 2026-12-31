use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use worker::{D1Database, Env, Fetch, Headers, Method, Request, RequestInit, Response};

use crate::auth::authenticate;
use crate::crypto::{
    decrypt_if_encrypted_with_aad, encrypt_if_plaintext_with_aad, get_app_enc_keys,
    is_encrypted_secret,
};
use crate::domain::{safe_json_parse, AppConfigRow, AI_DAILY_NEURONS_LIMIT};
use crate::error::AppError;
use crate::http::{d1_i64, d1_str, json_response, now_ms, read_json_body};
use crate::telegram::{is_telegram_configured, mask_secret};

const DEFAULT_SCRIPT_NAME: &str = "tool-note-api";
const DEFAULT_DATABASE_ID: &str = "6abb30b3-3b88-46e1-8ff7-11a1da7bcdb3";
const CF_GRAPHQL_ENDPOINT: &str = "https://api.cloudflare.com/client/v4/graphql";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfAnalyticsDbConfig {
    #[serde(default)]
    account_id: String,
    #[serde(default)]
    api_token: String,
    #[serde(default)]
    script_name: String,
    #[serde(default)]
    database_id: String,
    #[serde(default)]
    zone_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveCfAnalyticsConfigBody {
    #[serde(default)]
    account_id: Option<String>,
    #[serde(default)]
    api_token: Option<String>,
    #[serde(default)]
    script_name: Option<String>,
    #[serde(default)]
    database_id: Option<String>,
    #[serde(default)]
    zone_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkersSeriesPoint {
    pub bucket: String,
    pub requests: i64,
    pub errors: i64,
    pub cpu_p90_ms: f64,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct D1SeriesPoint {
    pub bucket: String,
    pub rows_read: i64,
    pub rows_written: i64,
}

#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkersAnalyticsSummary {
    pub total_requests: i64,
    pub total_errors: i64,
    pub total_subrequests: i64,
    pub error_rate_pct: f64,
    pub cpu_p50_ms: f64,
    pub cpu_p90_ms: f64,
    pub cpu_p99_ms: f64,
    pub series: Vec<WorkersSeriesPoint>,
}

#[derive(Debug, Clone, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct D1AnalyticsSummary {
    pub read_queries: i64,
    pub write_queries: i64,
    pub rows_read: i64,
    pub rows_written: i64,
    pub avg_batch_ms: f64,
    pub series: Vec<D1SeriesPoint>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct ZoneCacheSummary {
    zone_configured: bool,
    total_requests: i64,
    cached_requests: i64,
    total_bytes: i64,
    cached_bytes: i64,
    hit_rate_pct: f64,
}

#[derive(Debug, Deserialize)]
struct DailyQuotaRow {
    ai_neurons: Option<i64>,
    ai_requests: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct TelegramSummaryRow {
    cnt: Option<i64>,
    bytes: Option<i64>,
}

pub fn format_utc_iso_from_ms(ms: i64) -> String {
    let secs = (ms.max(0) / 1000) as i64;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;

    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}Z")
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn us_to_ms(us: f64) -> f64 {
    round2(us / 1000.0)
}

pub fn parse_account_graphql_analytics(
    val: &Value,
) -> (WorkersAnalyticsSummary, D1AnalyticsSummary, Option<String>) {
    if let Some(errs) = val.get("errors").and_then(|v| v.as_array()) {
        if let Some(first_msg) = errs
            .iter()
            .filter_map(|e| e.get("message").and_then(|m| m.as_str()))
            .next()
        {
            return (
                WorkersAnalyticsSummary::default(),
                D1AnalyticsSummary::default(),
                Some(first_msg.to_string()),
            );
        }
    }

    let account = val
        .pointer("/data/viewer/accounts/0")
        .unwrap_or(&Value::Null);

    let mut w_summary = WorkersAnalyticsSummary::default();
    let mut w_buckets: BTreeMap<String, (i64, i64, f64)> = BTreeMap::new();
    let mut p50_acc = 0.0_f64;
    let mut p90_acc = 0.0_f64;
    let mut p99_acc = 0.0_f64;
    let mut w_weight = 0.0_f64;

    if let Some(arr) = account
        .get("workersInvocationsAdaptive")
        .and_then(|v| v.as_array())
    {
        for item in arr {
            let reqs = item.pointer("/sum/requests").and_then(|v| v.as_i64()).unwrap_or(0);
            let errs = item.pointer("/sum/errors").and_then(|v| v.as_i64()).unwrap_or(0);
            let subs = item.pointer("/sum/subrequests").and_then(|v| v.as_i64()).unwrap_or(0);
            let p50_ms = us_to_ms(item.pointer("/quantiles/cpuTimeP50").and_then(|v| v.as_f64()).unwrap_or(0.0));
            let p90_ms = us_to_ms(item.pointer("/quantiles/cpuTimeP90").and_then(|v| v.as_f64()).unwrap_or(0.0));
            let p99_ms = us_to_ms(item.pointer("/quantiles/cpuTimeP99").and_then(|v| v.as_f64()).unwrap_or(0.0));

            w_summary.total_requests += reqs;
            w_summary.total_errors += errs;
            w_summary.total_subrequests += subs;

            let weight = (reqs.max(1)) as f64;
            p50_acc += p50_ms * weight;
            p90_acc += p90_ms * weight;
            p99_acc += p99_ms * weight;
            w_weight += weight;

            let bucket = item
                .pointer("/dimensions/datetimeHour")
                .or_else(|| item.pointer("/dimensions/date"))
                .and_then(|v| v.as_str())
                .unwrap_or("unknown")
                .to_string();
            let entry = w_buckets.entry(bucket).or_insert((0, 0, 0.0));
            entry.0 += reqs;
            entry.1 += errs;
            if p90_ms > entry.2 {
                entry.2 = p90_ms;
            }
        }
    }

    if w_summary.total_requests > 0 {
        w_summary.error_rate_pct =
            round2((w_summary.total_errors as f64 / w_summary.total_requests as f64) * 100.0);
    }
    if w_weight > 0.0 {
        w_summary.cpu_p50_ms = round2(p50_acc / w_weight);
        w_summary.cpu_p90_ms = round2(p90_acc / w_weight);
        w_summary.cpu_p99_ms = round2(p99_acc / w_weight);
    }
    w_summary.series = w_buckets
        .into_iter()
        .map(|(bucket, (requests, errors, cpu_p90_ms))| WorkersSeriesPoint {
            bucket,
            requests,
            errors,
            cpu_p90_ms,
        })
        .collect();

    let mut d1_summary = D1AnalyticsSummary::default();
    let mut d1_buckets: BTreeMap<String, (i64, i64)> = BTreeMap::new();

    if let Some(arr) = account
        .get("d1AnalyticsAdaptiveGroups")
        .and_then(|v| v.as_array())
    {
        for item in arr {
            let rq = item.pointer("/sum/readQueries").and_then(|v| v.as_i64()).unwrap_or(0);
            let wq = item.pointer("/sum/writeQueries").and_then(|v| v.as_i64()).unwrap_or(0);
            let rr = item.pointer("/sum/rowsRead").and_then(|v| v.as_i64()).unwrap_or(0);
            let rw = item.pointer("/sum/rowsWritten").and_then(|v| v.as_i64()).unwrap_or(0);

            d1_summary.read_queries += rq;
            d1_summary.write_queries += wq;
            d1_summary.rows_read += rr;
            d1_summary.rows_written += rw;

            let bucket = item
                .pointer("/dimensions/datetimeHour")
                .or_else(|| item.pointer("/dimensions/date"))
                .and_then(|v| v.as_str())
                .unwrap_or("unknown")
                .to_string();
            let entry = d1_buckets.entry(bucket).or_insert((0, 0));
            entry.0 += rr;
            entry.1 += rw;
        }
    }

    d1_summary.avg_batch_ms = 0.0;
    d1_summary.series = d1_buckets
        .into_iter()
        .map(|(bucket, (rows_read, rows_written))| D1SeriesPoint {
            bucket,
            rows_read,
            rows_written,
        })
        .collect();

    (w_summary, d1_summary, None)
}

async fn load_cf_config(env: &Env, db: &D1Database) -> (CfAnalyticsDbConfig, &'static str) {
    let row = db
        .prepare("SELECT * FROM app_config WHERE doc_id = 'cloudflare_analytics' LIMIT 1")
        .first::<AppConfigRow>(None)
        .await
        .ok()
        .flatten();
    let mut cfg = row
        .and_then(|r| r.data_json)
        .map(|raw| safe_json_parse::<CfAnalyticsDbConfig>(Some(&raw), CfAnalyticsDbConfig::default()))
        .unwrap_or_default();
    if is_encrypted_secret(&cfg.api_token) {
        if let Ok(enc_keys) = get_app_enc_keys(env) {
            cfg.api_token = decrypt_if_encrypted_with_aad(
                &cfg.api_token,
                &enc_keys.current,
                enc_keys.prev.as_deref(),
                "app_config:cloudflare_analytics:api_token",
            )
            .unwrap_or_default();
        }
    }

    if cfg.script_name.trim().is_empty() {
        cfg.script_name = DEFAULT_SCRIPT_NAME.to_string();
    }
    if cfg.database_id.trim().is_empty() {
        cfg.database_id = DEFAULT_DATABASE_ID.to_string();
    }

    let env_acc = env
        .secret("CF_ACCOUNT_ID")
        .or_else(|_| env.var("CF_ACCOUNT_ID"))
        .ok()
        .map(|v| v.to_string().trim().to_string())
        .filter(|s| !s.is_empty());
    let env_tok = env
        .secret("CF_API_TOKEN")
        .or_else(|_| env.var("CF_API_TOKEN"))
        .ok()
        .map(|v| v.to_string().trim().to_string())
        .filter(|s| !s.is_empty());

    if let (Some(acc), Some(tok)) = (env_acc, env_tok) {
        cfg.account_id = acc;
        cfg.api_token = tok;
        return (cfg, "secret");
    }

    let src = if !cfg.account_id.trim().is_empty() && !cfg.api_token.trim().is_empty() {
        "db"
    } else {
        "none"
    };
    (cfg, src)
}

async fn run_graphql_post(api_token: &str, payload: &Value) -> Result<Value, AppError> {
    let headers = Headers::new();
    headers.set("Authorization", &format!("Bearer {}", api_token.trim()))?;
    headers.set("Content-Type", "application/json")?;

    let mut init = RequestInit::new();
    init.with_method(Method::Post);
    init.with_headers(headers);
    init.with_body(Some(wasm_bindgen::JsValue::from_str(&payload.to_string())));

    let req = Request::new_with_init(CF_GRAPHQL_ENDPOINT, &init)?;
    let mut res = Fetch::Request(req).send().await?;
    let status = res.status_code();
    let text = res.text().await.unwrap_or_default();
    if !(200..300).contains(&status) {
        let snippet: String = text.chars().take(240).collect();
        return Err(AppError::BadRequest(format!(
            "Cloudflare GraphQL HTTP {status}: {snippet}"
        )));
    }
    serde_json::from_str::<Value>(&text)
        .map_err(|_| AppError::Internal("Phản hồi JSON từ Cloudflare GraphQL không hợp lệ".to_string()))
}

pub async fn handle_analytics_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let method = req.method();

    if pathname == "/api/admin/cloudflare/config" && method == Method::Get {
        let _admin = authenticate(req, env, false, true, true).await?;
        let db = env.d1("DB")?;
        let (cfg, source) = load_cf_config(env, &db).await;
        return Ok(Some(json_response(
            &serde_json::json!({
                "configured": source != "none",
                "source": source,
                "accountId": cfg.account_id,
                "scriptName": cfg.script_name,
                "databaseId": cfg.database_id,
                "zoneId": cfg.zone_id,
                "hasApiToken": !cfg.api_token.trim().is_empty(),
                "maskedToken": mask_secret(&cfg.api_token),
            }),
            200,
        )?));
    }

    if pathname == "/api/admin/cloudflare/config" && method == Method::Put {
        let admin = authenticate(req, env, false, true, true).await?;
        let body: SaveCfAnalyticsConfigBody = read_json_body(req).await?;
        let db = env.d1("DB")?;
        let (existing, _) = load_cf_config(env, &db).await;

        let next_cfg = CfAnalyticsDbConfig {
            account_id: body
                .account_id
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or(existing.account_id),
            api_token: match body.api_token {
                Some(ref s) if !s.trim().is_empty() => s.trim().to_string(),
                _ => existing.api_token,
            },
            script_name: body
                .script_name
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| DEFAULT_SCRIPT_NAME.to_string()),
            database_id: body
                .database_id
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| DEFAULT_DATABASE_ID.to_string()),
            zone_id: body
                .zone_id
                .map(|s| s.trim().to_string())
                .unwrap_or(existing.zone_id),
        };

        let enc_keys = get_app_enc_keys(env)?;
        let stored_cfg = CfAnalyticsDbConfig {
            api_token: if next_cfg.api_token.trim().is_empty() {
                String::new()
            } else {
                encrypt_if_plaintext_with_aad(
                    &next_cfg.api_token,
                    &enc_keys.current,
                    &enc_keys.kid,
                    "app_config:cloudflare_analytics:api_token",
                )?
            },
            ..next_cfg.clone()
        };
        let data_json = serde_json::to_string(&stored_cfg)?;
        let now = now_ms();
        let updated_by = if !admin.email.is_empty() {
            admin.email.clone()
        } else {
            admin.uid.clone()
        };

        db.prepare(
            "INSERT INTO app_config (doc_id, data_json, updated_by, updated_at)
             VALUES ('cloudflare_analytics', ?, ?, ?)
             ON CONFLICT(doc_id) DO UPDATE SET data_json = excluded.data_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at",
        )
        .bind(&[d1_str(&data_json), d1_str(&updated_by), d1_i64(now)])?
        .run()
        .await?;

        let (_, source) = load_cf_config(env, &db).await;
        return Ok(Some(json_response(
            &serde_json::json!({
                "configured": source != "none",
                "source": source,
                "accountId": next_cfg.account_id,
                "scriptName": next_cfg.script_name,
                "databaseId": next_cfg.database_id,
                "zoneId": next_cfg.zone_id,
                "hasApiToken": !next_cfg.api_token.trim().is_empty(),
                "maskedToken": mask_secret(&next_cfg.api_token),
            }),
            200,
        )?));
    }

    if pathname == "/api/admin/cloudflare/analytics" && method == Method::Get {
        let _admin = authenticate(req, env, false, true, true).await?;
        let db = env.d1("DB")?;
        let url = req.url()?;
        let range = url
            .query_pairs()
            .find(|(k, _)| k == "range")
            .map(|(_, v)| v.into_owned())
            .filter(|v| v == "7d")
            .unwrap_or_else(|| "24h".to_string());

        let (cfg, source) = load_cf_config(env, &db).await;
        let now = now_ms();
        let day_key = crate::ai::utc_day_key_from_ms(now);

        // Local D1 live telemetry (always available without API token)
        let ai_row = db
            .prepare("SELECT ai_neurons, ai_requests FROM daily_quota_usage WHERE day_key = ? LIMIT 1")
            .bind(&[d1_str(&day_key)])?
            .first::<DailyQuotaRow>(None)
            .await
            .ok()
            .flatten();
        let tg_row = db
            .prepare("SELECT COUNT(*) AS cnt, COALESCE(SUM(chunk_size), 0) AS bytes FROM file_chunks")
            .first::<TelegramSummaryRow>(None)
            .await
            .ok()
            .flatten();
        let tg_configured = is_telegram_configured(env).await;

        let mut workers = WorkersAnalyticsSummary::default();
        let mut d1_analytics = D1AnalyticsSummary::default();
        let mut zone_cache = ZoneCacheSummary {
            zone_configured: !cfg.zone_id.trim().is_empty(),
            ..Default::default()
        };
        let mut graphql_error: Option<String> = None;

        if source != "none" {
            let window_ms = if range == "7d" {
                7 * 86_400_000
            } else {
                86_400_000
            };
            let start_iso = format_utc_iso_from_ms(now - window_ms);
            let end_iso = format_utc_iso_from_ms(now);
            let bucket_field = if range == "7d" { "date" } else { "datetimeHour" };

            let query_str = format!(
                "query AdminAnalytics($accountTag: String!, $start: String!, $end: String!, $scriptName: String!, $dbId: String!) {{
                  viewer {{
                    accounts(filter: {{ accountTag: $accountTag }}) {{
                      workersInvocationsAdaptive(
                        limit: 200,
                        filter: {{ scriptName: $scriptName, datetime_geq: $start, datetime_leq: $end }}
                      ) {{
                        sum {{ requests errors subrequests }}
                        quantiles {{ cpuTimeP50 cpuTimeP90 cpuTimeP99 }}
                        dimensions {{ {bucket_field} }}
                      }}
                      d1AnalyticsAdaptiveGroups(
                        limit: 200,
                        filter: {{ databaseId: $dbId, datetime_geq: $start, datetime_leq: $end }}
                      ) {{
                        sum {{ readQueries writeQueries rowsRead rowsWritten }}
                        dimensions {{ {bucket_field} }}
                      }}
                    }}
                  }}
                }}"
            );
            let gql_payload = serde_json::json!({
                "query": query_str,
                "variables": {
                    "accountTag": cfg.account_id.trim(),
                    "start": start_iso,
                    "end": end_iso,
                    "scriptName": cfg.script_name.trim(),
                    "dbId": cfg.database_id.trim(),
                }
            });

            match run_graphql_post(&cfg.api_token, &gql_payload).await {
                Ok(res_val) => {
                    let (w, d1, err_msg) = parse_account_graphql_analytics(&res_val);
                    workers = w;
                    d1_analytics = d1;
                    graphql_error = err_msg;
                }
                Err(err) => {
                    graphql_error = Some(err.to_string());
                }
            }

            if graphql_error.is_none() && !cfg.zone_id.trim().is_empty() {
                let zone_query = "query ZoneCache($zoneTag: String!, $start: String!, $end: String!) {
                  viewer {
                    zones(filter: { zoneTag: $zoneTag }) {
                      httpRequests1hGroups(limit: 200, filter: { datetime_geq: $start, datetime_leq: $end }) {
                        sum { requests cachedRequests bytes cachedBytes }
                      }
                    }
                  }
                }";
                let z_payload = serde_json::json!({
                    "query": zone_query,
                    "variables": {
                        "zoneTag": cfg.zone_id.trim(),
                        "start": start_iso,
                        "end": end_iso,
                    }
                });
                if let Ok(z_val) = run_graphql_post(&cfg.api_token, &z_payload).await {
                    if let Some(groups) = z_val.pointer("/data/viewer/zones/0/httpRequests1hGroups").and_then(|v| v.as_array()) {
                        for g in groups {
                            zone_cache.total_requests += g.pointer("/sum/requests").and_then(|v| v.as_i64()).unwrap_or(0);
                            zone_cache.cached_requests += g.pointer("/sum/cachedRequests").and_then(|v| v.as_i64()).unwrap_or(0);
                            zone_cache.total_bytes += g.pointer("/sum/bytes").and_then(|v| v.as_i64()).unwrap_or(0);
                            zone_cache.cached_bytes += g.pointer("/sum/cachedBytes").and_then(|v| v.as_i64()).unwrap_or(0);
                        }
                        if zone_cache.total_requests > 0 {
                            zone_cache.hit_rate_pct = round2(
                                (zone_cache.cached_requests as f64 / zone_cache.total_requests as f64) * 100.0,
                            );
                        }
                    }
                }
            }
        }

        return Ok(Some(json_response(
            &serde_json::json!({
                "range": range,
                "configured": source != "none",
                "source": source,
                "graphqlError": graphql_error,
                "scriptName": cfg.script_name,
                "databaseId": cfg.database_id,
                "workers": workers,
                "d1Analytics": d1_analytics,
                "cache": zone_cache,
                "freeTier": {
                    "workersDailyLimit": 100_000,
                    "cpuFreeLimitMs": 10,
                    "d1RowsReadDailyLimit": 5_000_000,
                    "d1RowsWrittenDailyLimit": 100_000,
                    "aiNeuronsDailyLimit": AI_DAILY_NEURONS_LIMIT,
                    "aiNeuronsToday": ai_row.as_ref().and_then(|r| r.ai_neurons).unwrap_or(0),
                    "aiRequestsToday": ai_row.as_ref().and_then(|r| r.ai_requests).unwrap_or(0),
                },
                "extras": {
                    "telegramConfigured": tg_configured,
                    "telegramChunks": tg_row.as_ref().and_then(|r| r.cnt).unwrap_or(0),
                    "telegramBytes": tg_row.as_ref().and_then(|r| r.bytes).unwrap_or(0),
                }
            }),
            200,
        )?));
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_utc_iso_from_ms_formats_known_timestamp() {
        // 2026-12-07T00:00:00Z = 1796601600_000 ms? Verify exact epoch calculation!
        assert_eq!(format_utc_iso_from_ms(0), "1970-01-01T00:00:00Z");
        assert_eq!(format_utc_iso_from_ms(1_700_000_000_000), "2023-11-14T22:13:20Z");
    }

    #[test]
    fn parse_graphql_workers_and_d1_aggregates_correctly() {
        let sample = serde_json::json!({
            "data": {
                "viewer": {
                    "accounts": [{
                        "workersInvocationsAdaptive": [
                            {
                                "sum": { "requests": 1000, "errors": 2, "subrequests": 150 },
                                "quantiles": { "cpuTimeP50": 4500.0, "cpuTimeP90": 19000.0, "cpuTimeP99": 32000.0 },
                                "dimensions": { "datetimeHour": "2026-12-07T15:00:00Z" }
                            },
                            {
                                "sum": { "requests": 3000, "errors": 0, "subrequests": 200 },
                                "quantiles": { "cpuTimeP50": 2500.0, "cpuTimeP90": 7000.0, "cpuTimeP99": 12000.0 },
                                "dimensions": { "datetimeHour": "2026-12-07T16:00:00Z" }
                            }
                        ],
                        "d1AnalyticsAdaptiveGroups": [
                            {
                                "sum": { "readQueries": 250, "writeQueries": 50, "rowsRead": 8400, "rowsWritten": 120 },
                                "dimensions": { "datetimeHour": "2026-12-07T15:00:00Z" }
                            }
                        ]
                    }]
                }
            }
        });

        let (w, d1, err) = parse_account_graphql_analytics(&sample);
        assert!(err.is_none());
        assert_eq!(w.total_requests, 4000);
        assert_eq!(w.total_errors, 2);
        assert_eq!(w.total_subrequests, 350);
        assert_eq!(w.error_rate_pct, 0.05);
        assert_eq!(w.cpu_p50_ms, 3.0);
        assert_eq!(w.cpu_p90_ms, 10.0);
        assert_eq!(w.series.len(), 2);

        assert_eq!(d1.read_queries, 250);
        assert_eq!(d1.write_queries, 50);
        assert_eq!(d1.rows_read, 8400);
        assert_eq!(d1.rows_written, 120);
        assert_eq!(d1.series.len(), 1);
    }
}
