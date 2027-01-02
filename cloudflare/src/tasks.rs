use std::collections::HashSet;

use serde_json::{Map, Value};
use worker::{Env, Method, Request, Response};

use crate::auth::authenticate;
use crate::domain::{
    generate_id, js_truthy, map_task_row, require_feature_permission, safe_json_parse,
    FeaturePermission, TaskDto, TaskRow, TaskSubtask,
};
use crate::error::AppError;
use crate::http::{
    build_in_placeholders, d1_bool, d1_i64, d1_opt_f64, d1_opt_i64, d1_opt_str, d1_str,
    decode_uri_component, etag_json_response, is_missing_column_error, json_response, now_ms,
    read_json_body,
};

const MAX_SUBTASKS: usize = 50;
const MAX_SUBTASK_TITLE_CHARS: usize = 300;
const MAX_TASK_TAGS: usize = 20;
const MAX_TASK_TAG_CHARS: usize = 40;
const MAX_BATCH_IDS: usize = 200;
const MAX_REORDER_ITEMS: usize = 200;
const D1_IN_CHUNK_SIZE: usize = 50;

pub fn normalize_task_status(
    raw_status: Option<&str>,
    raw_completed: Option<bool>,
    fallback_status: &str,
) -> (&'static str, bool) {
    if let Some(s) = raw_status {
        match s.trim().to_ascii_lowercase().as_str() {
            "done" | "completed" => return ("done", true),
            "in_progress" | "in-progress" | "doing" => return ("in_progress", false),
            "todo" | "open" => return ("todo", false),
            _ => {}
        }
    }
    if let Some(done) = raw_completed {
        if done {
            return ("done", true);
        }
        return if fallback_status == "in_progress" {
            ("in_progress", false)
        } else {
            ("todo", false)
        };
    }
    match fallback_status {
        "done" => ("done", true),
        "in_progress" => ("in_progress", false),
        _ => ("todo", false),
    }
}

pub fn sanitize_subtasks(val: &Value) -> Vec<TaskSubtask> {
    let Some(arr) = val.as_array() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in arr {
        if out.len() >= MAX_SUBTASKS {
            break;
        }
        let Some(obj) = item.as_object() else {
            continue;
        };
        let title: String = obj
            .get("title")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .unwrap_or("")
            .chars()
            .take(MAX_SUBTASK_TITLE_CHARS)
            .collect();
        if title.is_empty() {
            continue;
        }
        let id = obj
            .get("id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(generate_id);
        let done = obj.get("done").map(js_truthy).unwrap_or(false);
        out.push(TaskSubtask { id, title, done });
    }
    out
}

pub fn sanitize_task_tags(val: &Value) -> Vec<String> {
    let Some(arr) = val.as_array() else {
        return Vec::new();
    };
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in arr {
        if out.len() >= MAX_TASK_TAGS {
            break;
        }
        let Some(raw) = item.as_str() else {
            continue;
        };
        let tag: String = raw
            .trim()
            .to_lowercase()
            .chars()
            .take(MAX_TASK_TAG_CHARS)
            .collect();
        if tag.is_empty() || !seen.insert(tag.clone()) {
            continue;
        }
        out.push(tag);
    }
    out
}

pub fn normalize_recurrence(val: Option<&str>) -> Option<String> {
    let s = val?.trim().to_ascii_lowercase();
    match s.as_str() {
        "daily" | "weekly" | "monthly" => Some(s),
        _ => None,
    }
}

fn is_leap_year(year: i64) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_in_month(year: i64, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap_year(year) {
                29
            } else {
                28
            }
        }
        _ => 30,
    }
}

/// Howard Hinnant's Gregorian calendar conversion: (year, month 1..=12, day 1..=31) -> days since 1970-01-01.
fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400; // [0, 399]
    let m = month as i64;
    let d = day as i64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1; // [0, 365]
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy; // [0, 146096]
    era * 146_097 + doe - 719_468
}

/// Howard Hinnant's inverse conversion: days since 1970-01-01 -> (year, month 1..=12, day 1..=31).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097; // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365; // [0, 399]
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32; // [1, 31]
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32; // [1, 12]
    let year = if m <= 2 { y + 1 } else { y };
    (year, m, d)
}

fn parse_due_date_parts(raw: &str) -> Option<(i64, u32, u32, String)> {
    let s = raw.trim();
    if s.len() < 10 {
        return None;
    }
    let bytes = s.as_bytes();
    if bytes.get(4) != Some(&b'-') || bytes.get(7) != Some(&b'-') {
        return None;
    }
    let year = s.get(0..4)?.parse::<i64>().ok()?;
    let month = s.get(5..7)?.parse::<u32>().ok()?;
    let day = s.get(8..10)?.parse::<u32>().ok()?;
    if !(1..=12).contains(&month) || day < 1 || day > days_in_month(year, month) {
        return None;
    }
    let time_suffix = if let Some(rest) = s.get(10..16) {
        let rb = rest.as_bytes();
        if rb.first() == Some(&b'T')
            && rb.get(3) == Some(&b':')
            && rb.get(1).is_some_and(|b| b.is_ascii_digit())
            && rb.get(2).is_some_and(|b| b.is_ascii_digit())
            && rb.get(4).is_some_and(|b| b.is_ascii_digit())
            && rb.get(5).is_some_and(|b| b.is_ascii_digit())
        {
            rest.to_string()
        } else {
            String::new()
        }
    } else {
        String::new()
    };
    Some((year, month, day, time_suffix))
}

pub fn compute_next_due_date(
    due_date: Option<&str>,
    recurrence: &str,
    now_ms_val: i64,
) -> Option<String> {
    let rec = normalize_recurrence(Some(recurrence))?;
    let (year, month, day, time_suffix) = due_date
        .and_then(parse_due_date_parts)
        .unwrap_or_else(|| {
            let days = now_ms_val.div_euclid(86_400_000);
            let (y, m, d) = civil_from_days(days);
            (y, m, d, String::new())
        });

    let (next_y, next_m, next_d) = match rec.as_str() {
        "daily" => civil_from_days(days_from_civil(year, month, day) + 1),
        "weekly" => civil_from_days(days_from_civil(year, month, day) + 7),
        "monthly" => {
            let (ny, nm) = if month == 12 {
                (year + 1, 1)
            } else {
                (year, month + 1)
            };
            let nd = day.min(days_in_month(ny, nm));
            (ny, nm, nd)
        }
        _ => return None,
    };

    Some(format!("{next_y:04}-{next_m:02}-{next_d:02}{time_suffix}"))
}

fn normalize_priority(raw: Option<&str>, fallback: &str) -> &'static str {
    match raw.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
        Some("low") => "low",
        Some("medium") => "medium",
        Some("high") => "high",
        _ => match fallback {
            "low" => "low",
            "high" => "high",
            _ => "medium",
        },
    }
}

fn normalize_linked_note_id(val: Option<&Value>) -> Option<String> {
    let s = val?.as_str()?.trim();
    if s.is_empty() {
        None
    } else {
        Some(s.chars().take(128).collect())
    }
}

fn extract_unique_ids(val: Option<&Value>, max_ids: usize) -> Result<Vec<String>, AppError> {
    let Some(arr) = val.and_then(|v| v.as_array()) else {
        return Err(AppError::BadRequest("ids array is required".to_string()));
    };
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in arr {
        let Some(raw) = item.as_str() else {
            continue;
        };
        let id = raw.trim();
        if id.is_empty() || !seen.insert(id.to_string()) {
            continue;
        }
        out.push(id.to_string());
    }
    if out.is_empty() {
        return Err(AppError::BadRequest("At least one task id is required".to_string()));
    }
    if out.len() > max_ids {
        return Err(AppError::BadRequest(format!(
            "Too many task ids (max {max_ids})"
        )));
    }
    Ok(out)
}

fn normalize_opt_due_date(val: Option<&Value>) -> Option<String> {
    let s = val?.as_str()?.trim();
    if s.is_empty() {
        None
    } else {
        Some(s.to_string())
    }
}

fn parse_sort_order(val: Option<&Value>) -> Option<f64> {
    val.and_then(|v| v.as_f64()).filter(|n| n.is_finite())
}

fn map_batch_d1_err(err: worker::Error) -> AppError {
    let msg = err.to_string();
    if is_missing_column_error(&msg, None) {
        AppError::BadRequest(
            "Tasks Pro migration (0020_tasks_pro.sql) is required for this batch action"
                .to_string(),
        )
    } else {
        AppError::from(err)
    }
}

async fn handle_batch(
    req: &mut Request,
    env: &Env,
) -> Result<Response, AppError> {
    let user = authenticate(req, env, false, true, false).await?;
    require_feature_permission(&user, FeaturePermission::Notes)?;
    let body: Map<String, Value> = read_json_body(req).await?;

    let action = body
        .get("action")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_ascii_lowercase())
        .unwrap_or_default();
    let ids = extract_unique_ids(body.get("ids"), MAX_BATCH_IDS)?;
    let now = now_ms();
    let db = env.d1("DB")?;

    match action.as_str() {
        "complete" => {
            let mut stmts = Vec::new();
            for chunk in ids.chunks(D1_IN_CHUNK_SIZE) {
                let sql = format!(
                    "UPDATE tasks SET status = 'done', is_completed = 1, completed_at = COALESCE(completed_at, ?), updated_at = ? WHERE user_id = ? AND id IN ({})",
                    build_in_placeholders(chunk.len())
                );
                let mut params = Vec::with_capacity(3 + chunk.len());
                params.push(d1_i64(now));
                params.push(d1_i64(now));
                params.push(d1_str(&user.uid));
                for id in chunk {
                    params.push(d1_str(id));
                }
                stmts.push(db.prepare(&sql).bind(&params)?);
            }
            db.batch(stmts).await.map_err(map_batch_d1_err)?;
        }
        "reopen" => {
            let mut stmts = Vec::new();
            for chunk in ids.chunks(D1_IN_CHUNK_SIZE) {
                let sql = format!(
                    "UPDATE tasks SET status = 'todo', is_completed = 0, completed_at = NULL, updated_at = ? WHERE user_id = ? AND id IN ({})",
                    build_in_placeholders(chunk.len())
                );
                let mut params = Vec::with_capacity(2 + chunk.len());
                params.push(d1_i64(now));
                params.push(d1_str(&user.uid));
                for id in chunk {
                    params.push(d1_str(id));
                }
                stmts.push(db.prepare(&sql).bind(&params)?);
            }
            db.batch(stmts).await.map_err(map_batch_d1_err)?;
        }
        "set_status" => {
            let raw_status = body.get("status").and_then(|v| v.as_str());
            let (status, is_done) = match raw_status.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
                Some("todo") => ("todo", false),
                Some("in_progress") => ("in_progress", false),
                Some("done") => ("done", true),
                _ => {
                    return Err(AppError::BadRequest(
                        "status must be todo, in_progress, or done".to_string(),
                    ))
                }
            };
            let mut stmts = Vec::new();
            for chunk in ids.chunks(D1_IN_CHUNK_SIZE) {
                let sql = if is_done {
                    format!(
                        "UPDATE tasks SET status = ?, is_completed = 1, completed_at = COALESCE(completed_at, ?), updated_at = ? WHERE user_id = ? AND id IN ({})",
                        build_in_placeholders(chunk.len())
                    )
                } else {
                    format!(
                        "UPDATE tasks SET status = ?, is_completed = 0, completed_at = NULL, updated_at = ? WHERE user_id = ? AND id IN ({})",
                        build_in_placeholders(chunk.len())
                    )
                };
                let mut params = Vec::with_capacity(4 + chunk.len());
                params.push(d1_str(status));
                if is_done {
                    params.push(d1_i64(now));
                }
                params.push(d1_i64(now));
                params.push(d1_str(&user.uid));
                for id in chunk {
                    params.push(d1_str(id));
                }
                stmts.push(db.prepare(&sql).bind(&params)?);
            }
            db.batch(stmts).await.map_err(map_batch_d1_err)?;
        }
        "set_priority" => {
            let raw_priority = body.get("priority").and_then(|v| v.as_str());
            let priority = match raw_priority.map(|s| s.trim().to_ascii_lowercase()).as_deref() {
                Some("low") => "low",
                Some("medium") => "medium",
                Some("high") => "high",
                _ => {
                    return Err(AppError::BadRequest(
                        "priority must be low, medium, or high".to_string(),
                    ))
                }
            };
            let mut stmts = Vec::new();
            for chunk in ids.chunks(D1_IN_CHUNK_SIZE) {
                let sql = format!(
                    "UPDATE tasks SET priority = ?, updated_at = ? WHERE user_id = ? AND id IN ({})",
                    build_in_placeholders(chunk.len())
                );
                let mut params = Vec::with_capacity(3 + chunk.len());
                params.push(d1_str(priority));
                params.push(d1_i64(now));
                params.push(d1_str(&user.uid));
                for id in chunk {
                    params.push(d1_str(id));
                }
                stmts.push(db.prepare(&sql).bind(&params)?);
            }
            db.batch(stmts).await.map_err(map_batch_d1_err)?;
        }
        "set_due_date" => {
            let due_date = normalize_opt_due_date(body.get("dueDate"));
            let mut stmts = Vec::new();
            for chunk in ids.chunks(D1_IN_CHUNK_SIZE) {
                let sql = format!(
                    "UPDATE tasks SET due_date = ?, updated_at = ? WHERE user_id = ? AND id IN ({})",
                    build_in_placeholders(chunk.len())
                );
                let mut params = Vec::with_capacity(3 + chunk.len());
                params.push(d1_opt_str(due_date.as_deref()));
                params.push(d1_i64(now));
                params.push(d1_str(&user.uid));
                for id in chunk {
                    params.push(d1_str(id));
                }
                stmts.push(db.prepare(&sql).bind(&params)?);
            }
            db.batch(stmts).await.map_err(map_batch_d1_err)?;
        }
        "add_tag" => {
            let tag: String = body
                .get("tag")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_lowercase())
                .unwrap_or_default()
                .chars()
                .take(MAX_TASK_TAG_CHARS)
                .collect();
            if tag.is_empty() {
                return Err(AppError::BadRequest("tag is required for add_tag".to_string()));
            }
            let mut update_stmts = Vec::new();
            for chunk in ids.chunks(D1_IN_CHUNK_SIZE) {
                let sql = format!(
                    "SELECT id, user_id, tags_json FROM tasks WHERE user_id = ? AND id IN ({})",
                    build_in_placeholders(chunk.len())
                );
                let mut params = Vec::with_capacity(1 + chunk.len());
                params.push(d1_str(&user.uid));
                for id in chunk {
                    params.push(d1_str(id));
                }
                let rows = db
                    .prepare(&sql)
                    .bind(&params)?
                    .all()
                    .await
                    .map_err(map_batch_d1_err)?
                    .results::<TaskRow>()?;
                for row in rows {
                    let mut tags: Vec<String> =
                        safe_json_parse(row.tags_json.as_deref(), Vec::new());
                    if tags.iter().any(|t| t == &tag) || tags.len() >= MAX_TASK_TAGS {
                        continue;
                    }
                    tags.push(tag.clone());
                    let tags_json = serde_json::to_string(&tags)?;
                    update_stmts.push(
                        db.prepare(
                            "UPDATE tasks SET tags_json = ?, updated_at = ? WHERE user_id = ? AND id = ?",
                        )
                        .bind(&[
                            d1_str(&tags_json),
                            d1_i64(now),
                            d1_str(&user.uid),
                            d1_str(&row.id),
                        ])?,
                    );
                }
            }
            if !update_stmts.is_empty() {
                db.batch(update_stmts).await.map_err(map_batch_d1_err)?;
            }
        }
        "delete" => {
            let mut stmts = Vec::new();
            for chunk in ids.chunks(D1_IN_CHUNK_SIZE) {
                let sql = format!(
                    "DELETE FROM tasks WHERE user_id = ? AND id IN ({})",
                    build_in_placeholders(chunk.len())
                );
                let mut params = Vec::with_capacity(1 + chunk.len());
                params.push(d1_str(&user.uid));
                for id in chunk {
                    params.push(d1_str(id));
                }
                stmts.push(db.prepare(&sql).bind(&params)?);
            }
            db.batch(stmts).await.map_err(map_batch_d1_err)?;
        }
        _ => {
            return Err(AppError::BadRequest(format!(
                "Unsupported batch action: {action}"
            )));
        }
    }

    json_response(
        &serde_json::json!({
            "ok": true,
            "action": action,
            "count": ids.len(),
            "ids": ids,
        }),
        200,
    )
}

async fn handle_reorder(
    req: &mut Request,
    env: &Env,
) -> Result<Response, AppError> {
    let user = authenticate(req, env, false, true, false).await?;
    require_feature_permission(&user, FeaturePermission::Notes)?;
    let body: Map<String, Value> = read_json_body(req).await?;

    let Some(items) = body.get("items").and_then(|v| v.as_array()) else {
        return Err(AppError::BadRequest("items array is required".to_string()));
    };
    if items.len() > MAX_REORDER_ITEMS {
        return Err(AppError::BadRequest(format!(
            "Too many reorder items (max {MAX_REORDER_ITEMS})"
        )));
    }

    let now = now_ms();
    let db = env.d1("DB")?;
    let mut stmts = Vec::with_capacity(items.len());

    for item in items {
        let Some(obj) = item.as_object() else {
            return Err(AppError::BadRequest("Invalid reorder item".to_string()));
        };
        let id = obj
            .get("id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .unwrap_or("");
        if id.is_empty() {
            return Err(AppError::BadRequest("Reorder item id is required".to_string()));
        }
        let sort_order = obj
            .get("sortOrder")
            .and_then(|v| v.as_f64())
            .filter(|n| n.is_finite())
            .ok_or_else(|| AppError::BadRequest("Reorder item sortOrder must be a finite number".to_string()))?;

        if let Some(raw_status) = obj.get("status").and_then(|v| v.as_str()) {
            let (status, is_done) = normalize_task_status(Some(raw_status), None, "todo");
            let sql = if is_done {
                "UPDATE tasks SET status = ?, is_completed = 1, completed_at = COALESCE(completed_at, ?), sort_order = ?, updated_at = ? WHERE user_id = ? AND id = ?"
            } else {
                "UPDATE tasks SET status = ?, is_completed = 0, completed_at = NULL, sort_order = ?, updated_at = ? WHERE user_id = ? AND id = ?"
            };
            let mut params = Vec::with_capacity(6);
            params.push(d1_str(status));
            if is_done {
                params.push(d1_i64(now));
            }
            params.push(d1_opt_f64(Some(sort_order)));
            params.push(d1_i64(now));
            params.push(d1_str(&user.uid));
            params.push(d1_str(id));
            stmts.push(db.prepare(sql).bind(&params)?);
        } else {
            stmts.push(
                db.prepare(
                    "UPDATE tasks SET sort_order = ?, updated_at = ? WHERE user_id = ? AND id = ?",
                )
                .bind(&[
                    d1_opt_f64(Some(sort_order)),
                    d1_i64(now),
                    d1_str(&user.uid),
                    d1_str(id),
                ])?,
            );
        }
    }

    if !stmts.is_empty() {
        db.batch(stmts).await.map_err(|err| {
            let msg = err.to_string();
            if is_missing_column_error(&msg, None) {
                AppError::BadRequest(
                    "Tasks Pro migration (0020_tasks_pro.sql) is required for reorder".to_string(),
                )
            } else {
                AppError::from(err)
            }
        })?;
    }

    json_response(
        &serde_json::json!({
            "ok": true,
            "count": items.len(),
        }),
        200,
    )
}

pub async fn handle_tasks_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let method = req.method();

    if pathname == "/api/tasks" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Notes)?;
        let db = env.d1("DB")?;
        let res = match db
            .prepare(
                "SELECT * FROM tasks WHERE user_id = ? ORDER BY CASE WHEN sort_order IS NULL THEN 1 ELSE 0 END, sort_order ASC, created_at DESC",
            )
            .bind(&[d1_str(&user.uid)])?
            .all()
            .await
        {
            Ok(r) => r,
            Err(err) if is_missing_column_error(&err.to_string(), None) => {
                db.prepare("SELECT * FROM tasks WHERE user_id = ? ORDER BY created_at DESC")
                    .bind(&[d1_str(&user.uid)])?
                    .all()
                    .await?
            }
            Err(err) => return Err(err.into()),
        };
        let tasks: Vec<TaskDto> = res
            .results::<TaskRow>()?
            .into_iter()
            .map(map_task_row)
            .collect();
        let seed: String = tasks
            .iter()
            .map(|t| format!("{}:{}", t.id, t.updated_at.unwrap_or(0)))
            .collect::<Vec<_>>()
            .join(",");
        return Ok(Some(etag_json_response(
            req,
            &serde_json::json!({ "tasks": tasks }),
            &seed,
            200,
        )?));
    }

    if pathname == "/api/tasks" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Notes)?;
        let body: Map<String, Value> = read_json_body(req).await?;

        let title = body
            .get("title")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .unwrap_or("");
        if title.is_empty() {
            return Err(AppError::BadRequest("Task title is required".to_string()));
        }

        let id = body
            .get("id")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(generate_id);
        let priority = normalize_priority(body.get("priority").and_then(|v| v.as_str()), "medium");
        let due_date = normalize_opt_due_date(body.get("dueDate"));
        let (status, is_completed) = normalize_task_status(
            body.get("status").and_then(|v| v.as_str()),
            body.get("isCompleted").map(js_truthy),
            "todo",
        );
        let description = body
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let subtasks = body
            .get("subtasks")
            .map(sanitize_subtasks)
            .unwrap_or_default();
        let subtasks_json = serde_json::to_string(&subtasks)?;
        let tags = body.get("tags").map(sanitize_task_tags).unwrap_or_default();
        let tags_json = serde_json::to_string(&tags)?;
        let recurrence = normalize_recurrence(body.get("recurrence").and_then(|v| v.as_str()));
        let linked_note_id = normalize_linked_note_id(body.get("linkedNoteId"));
        let sort_order = parse_sort_order(body.get("sortOrder"));
        let now = now_ms();
        let completed_at = if is_completed { Some(now) } else { None };

        let db = env.d1("DB")?;
        let insert_res = db
            .prepare(
                "INSERT INTO tasks (
                    id, user_id, title, is_completed, status, description, subtasks_json, tags_json,
                    due_date, priority, recurrence, linked_note_id, sort_order, completed_at,
                    created_at, updated_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(&[
                d1_str(&id),
                d1_str(&user.uid),
                d1_str(title),
                d1_bool(is_completed),
                d1_str(status),
                d1_str(&description),
                d1_str(&subtasks_json),
                d1_str(&tags_json),
                d1_opt_str(due_date.as_deref()),
                d1_str(priority),
                d1_opt_str(recurrence.as_deref()),
                d1_opt_str(linked_note_id.as_deref()),
                d1_opt_f64(sort_order),
                d1_opt_i64(completed_at),
                d1_i64(now),
                d1_i64(now),
            ])?
            .run()
            .await;

        if let Err(err) = insert_res {
            if is_missing_column_error(&err.to_string(), None) {
                db.prepare(
                    "INSERT INTO tasks (id, user_id, title, is_completed, due_date, priority, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                )
                .bind(&[
                    d1_str(&id),
                    d1_str(&user.uid),
                    d1_str(title),
                    d1_bool(is_completed),
                    d1_opt_str(due_date.as_deref()),
                    d1_str(priority),
                    d1_i64(now),
                    d1_i64(now),
                ])?
                .run()
                .await?;
            } else {
                return Err(err.into());
            }
        }

        let created = db
            .prepare("SELECT * FROM tasks WHERE id = ?")
            .bind(&[d1_str(&id)])?
            .first::<TaskRow>(None)
            .await?
            .map(map_task_row);
        return Ok(Some(json_response(
            &serde_json::json!({ "task": created }),
            201,
        )?));
    }

    if pathname == "/api/tasks/batch" && method == Method::Post {
        return Ok(Some(handle_batch(req, env).await?));
    }

    if pathname == "/api/tasks/reorder" && method == Method::Post {
        return Ok(Some(handle_reorder(req, env).await?));
    }

    if let Some(raw_id) = pathname.strip_prefix("/api/tasks/") {
        if raw_id.is_empty() || raw_id.contains('/') {
            return Ok(None);
        }
        let task_id = decode_uri_component(raw_id);
        let db = env.d1("DB")?;

        if method == Method::Patch {
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::Notes)?;
            let body: Map<String, Value> = read_json_body(req).await?;

            let existing = db
                .prepare("SELECT * FROM tasks WHERE id = ?")
                .bind(&[d1_str(&task_id)])?
                .first::<TaskRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Task not found".to_string()))?;
            if existing.user_id != user.uid {
                return Err(AppError::Forbidden("Forbidden".to_string()));
            }

            let was_done = existing.is_completed.unwrap_or(0) != 0;
            let fallback_status = if was_done {
                "done"
            } else if existing.status.as_deref() == Some("in_progress") {
                "in_progress"
            } else {
                "todo"
            };

            let next_title = body
                .get("title")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or(existing.title.as_deref().unwrap_or(""))
                .to_string();
            let (next_status, next_completed) = normalize_task_status(
                body.get("status").and_then(|v| v.as_str()),
                body.get("isCompleted").map(js_truthy),
                fallback_status,
            );
            let next_due_date = if let Some(v) = body.get("dueDate") {
                normalize_opt_due_date(Some(v))
            } else {
                existing.due_date.clone()
            };
            let next_priority = normalize_priority(
                body.get("priority").and_then(|v| v.as_str()),
                existing.priority.as_deref().unwrap_or("medium"),
            )
            .to_string();
            let next_description = if let Some(v) = body.get("description") {
                v.as_str().unwrap_or("").to_string()
            } else {
                existing.description.clone().unwrap_or_default()
            };
            let next_subtasks: Vec<TaskSubtask> = if let Some(v) = body.get("subtasks") {
                sanitize_subtasks(v)
            } else {
                safe_json_parse(existing.subtasks_json.as_deref(), Vec::new())
            };
            let next_subtasks_json = serde_json::to_string(&next_subtasks)?;
            let next_tags: Vec<String> = if let Some(v) = body.get("tags") {
                sanitize_task_tags(v)
            } else {
                safe_json_parse(existing.tags_json.as_deref(), Vec::new())
            };
            let next_tags_json = serde_json::to_string(&next_tags)?;
            let next_recurrence = if let Some(v) = body.get("recurrence") {
                normalize_recurrence(v.as_str())
            } else {
                normalize_recurrence(existing.recurrence.as_deref())
            };
            let next_linked_note_id = if let Some(v) = body.get("linkedNoteId") {
                normalize_linked_note_id(Some(v))
            } else {
                existing
                    .linked_note_id
                    .clone()
                    .filter(|s| !s.trim().is_empty())
            };
            let next_sort_order = if let Some(v) = body.get("sortOrder") {
                parse_sort_order(Some(v))
            } else {
                existing.sort_order
            };
            let now = now_ms();
            let next_completed_at = if next_completed {
                if was_done {
                    existing.completed_at.or(Some(now))
                } else {
                    Some(now)
                }
            } else {
                None
            };

            let mut used_pro_schema = true;
            let update_res = db
                .prepare(
                    "UPDATE tasks SET
                        title = ?, is_completed = ?, status = ?, description = ?,
                        subtasks_json = ?, tags_json = ?, due_date = ?, priority = ?,
                        recurrence = ?, linked_note_id = ?, sort_order = ?, completed_at = ?,
                        updated_at = ?
                     WHERE id = ? AND user_id = ?",
                )
                .bind(&[
                    d1_str(&next_title),
                    d1_bool(next_completed),
                    d1_str(next_status),
                    d1_str(&next_description),
                    d1_str(&next_subtasks_json),
                    d1_str(&next_tags_json),
                    d1_opt_str(next_due_date.as_deref()),
                    d1_str(&next_priority),
                    d1_opt_str(next_recurrence.as_deref()),
                    d1_opt_str(next_linked_note_id.as_deref()),
                    d1_opt_f64(next_sort_order),
                    d1_opt_i64(next_completed_at),
                    d1_i64(now),
                    d1_str(&task_id),
                    d1_str(&user.uid),
                ])?
                .run()
                .await;

            if let Err(err) = update_res {
                if is_missing_column_error(&err.to_string(), None) {
                    used_pro_schema = false;
                    db.prepare(
                        "UPDATE tasks SET title = ?, is_completed = ?, due_date = ?, priority = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                    )
                    .bind(&[
                        d1_str(&next_title),
                        d1_bool(next_completed),
                        d1_opt_str(next_due_date.as_deref()),
                        d1_str(&next_priority),
                        d1_i64(now),
                        d1_str(&task_id),
                        d1_str(&user.uid),
                    ])?
                    .run()
                    .await?;
                } else {
                    return Err(err.into());
                }
            }

            let mut spawned: Option<TaskDto> = None;
            if used_pro_schema && !was_done && next_completed {
                if let Some(ref rec) = next_recurrence {
                    let next_spawn_due = compute_next_due_date(next_due_date.as_deref(), rec, now);
                    let reset_subtasks: Vec<TaskSubtask> = next_subtasks
                        .iter()
                        .map(|st| TaskSubtask {
                            id: generate_id(),
                            title: st.title.clone(),
                            done: false,
                        })
                        .collect();
                    let reset_subtasks_json = serde_json::to_string(&reset_subtasks)?;
                    let spawn_id = generate_id();
                    db.prepare(
                        "INSERT INTO tasks (
                            id, user_id, title, is_completed, status, description, subtasks_json, tags_json,
                            due_date, priority, recurrence, linked_note_id, sort_order, completed_at,
                            created_at, updated_at
                         ) VALUES (?, ?, ?, 0, 'todo', ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)",
                    )
                    .bind(&[
                        d1_str(&spawn_id),
                        d1_str(&user.uid),
                        d1_str(&next_title),
                        d1_str(&next_description),
                        d1_str(&reset_subtasks_json),
                        d1_str(&next_tags_json),
                        d1_opt_str(next_spawn_due.as_deref()),
                        d1_str(&next_priority),
                        d1_str(rec),
                        d1_opt_str(next_linked_note_id.as_deref()),
                        d1_i64(now),
                        d1_i64(now),
                    ])?
                    .run()
                    .await?;

                    spawned = db
                        .prepare("SELECT * FROM tasks WHERE id = ?")
                        .bind(&[d1_str(&spawn_id)])?
                        .first::<TaskRow>(None)
                        .await?
                        .map(map_task_row);
                }
            }

            let updated = db
                .prepare("SELECT * FROM tasks WHERE id = ?")
                .bind(&[d1_str(&task_id)])?
                .first::<TaskRow>(None)
                .await?
                .map(map_task_row);
            return Ok(Some(json_response(
                &serde_json::json!({ "task": updated, "nextTask": spawned }),
                200,
            )?));
        }

        if method == Method::Delete {
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::Notes)?;
            let existing = db
                .prepare("SELECT * FROM tasks WHERE id = ?")
                .bind(&[d1_str(&task_id)])?
                .first::<TaskRow>(None)
                .await?
                .ok_or_else(|| AppError::NotFound("Task not found".to_string()))?;
            if existing.user_id != user.uid {
                return Err(AppError::Forbidden("Forbidden".to_string()));
            }

            db.prepare("DELETE FROM tasks WHERE id = ? AND user_id = ?")
                .bind(&[d1_str(&task_id), d1_str(&user.uid)])?
                .run()
                .await?;
            return Ok(Some(json_response(
                &serde_json::json!({ "ok": true, "id": task_id }),
                200,
            )?));
        }
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn normalize_task_status_syncs_status_and_completed() {
        assert_eq!(normalize_task_status(Some("done"), Some(false), "todo"), ("done", true));
        assert_eq!(
            normalize_task_status(Some("in_progress"), None, "todo"),
            ("in_progress", false)
        );
        assert_eq!(normalize_task_status(Some("todo"), Some(true), "done"), ("todo", false));
        assert_eq!(normalize_task_status(None, Some(true), "todo"), ("done", true));
        assert_eq!(
            normalize_task_status(None, Some(false), "in_progress"),
            ("in_progress", false)
        );
        assert_eq!(normalize_task_status(None, Some(false), "done"), ("todo", false));
        assert_eq!(normalize_task_status(None, None, "in_progress"), ("in_progress", false));
        assert_eq!(normalize_task_status(Some("unknown"), None, "todo"), ("todo", false));
    }

    #[test]
    fn sanitize_subtasks_trims_drops_empty_generates_ids_and_caps() {
        let mut items = Vec::new();
        items.push(json!({ "id": "  ", "title": "  Step 1  ", "done": true }));
        items.push(json!({ "id": "s-2", "title": "   ", "done": false }));
        items.push(json!({ "title": "x".repeat(350), "done": 1 }));
        for i in 0..60 {
            items.push(json!({ "id": format!("id-{i}"), "title": format!("Item {i}"), "done": false }));
        }
        let result = sanitize_subtasks(&Value::Array(items));
        assert_eq!(result.len(), 50);
        assert_eq!(result[0].title, "Step 1");
        assert!(!result[0].id.is_empty());
        assert!(result[0].done);
        assert_eq!(result[1].title.chars().count(), 300);
        assert!(result[1].done);
        assert_eq!(result[2].title, "Item 0");
    }

    #[test]
    fn sanitize_task_tags_lowercases_dedups_and_caps() {
        let mut raw = vec![
            json!("  Work "),
            json!("work"),
            json!(""),
            json!("   "),
            json!("a".repeat(60)),
        ];
        for i in 0..25 {
            raw.push(json!(format!("Tag-{i}")));
        }
        let result = sanitize_task_tags(&Value::Array(raw));
        assert_eq!(result.len(), 20);
        assert_eq!(result[0], "work");
        assert_eq!(result[1].chars().count(), 40);
        assert_eq!(result[2], "tag-0");
    }

    #[test]
    fn compute_next_due_date_handles_daily_weekly_monthly_leap_and_time() {
        // Daily crossing year boundary
        assert_eq!(
            compute_next_due_date(Some("2024-12-31"), "daily", 0).as_deref(),
            Some("2025-01-01")
        );
        // Daily preserving THH:mm
        assert_eq!(
            compute_next_due_date(Some("2024-02-28T09:30"), "daily", 0).as_deref(),
            Some("2024-02-29T09:30")
        );
        assert_eq!(
            compute_next_due_date(Some("2025-02-28T09:30"), "daily", 0).as_deref(),
            Some("2025-03-01T09:30")
        );
        // Weekly
        assert_eq!(
            compute_next_due_date(Some("2025-01-27T14:00"), "weekly", 0).as_deref(),
            Some("2025-02-03T14:00")
        );
        // Monthly clamping on leap and non-leap years
        assert_eq!(
            compute_next_due_date(Some("2024-01-31T08:15"), "monthly", 0).as_deref(),
            Some("2024-02-29T08:15")
        );
        assert_eq!(
            compute_next_due_date(Some("2025-01-31"), "monthly", 0).as_deref(),
            Some("2025-02-28")
        );
        assert_eq!(
            compute_next_due_date(Some("2025-12-15T18:45"), "monthly", 0).as_deref(),
            Some("2026-01-15T18:45")
        );
        // Fallback to now_ms when due_date is None (2024-02-28T00:00:00Z = 1709078400000)
        assert_eq!(
            compute_next_due_date(None, "daily", 1_709_078_400_000).as_deref(),
            Some("2024-02-29")
        );
        // Invalid recurrence returns None
        assert!(compute_next_due_date(Some("2025-01-01"), "yearly", 0).is_none());
    }

    #[test]
    fn missing_column_error_detection() {
        assert!(is_missing_column_error("D1_ERROR: no such column: sort_order", None));
        assert!(is_missing_column_error("table tasks has no column named status", None));
        assert!(!is_missing_column_error("UNIQUE constraint failed", None));
    }
}
