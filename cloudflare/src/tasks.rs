use serde_json::{Map, Value};
use worker::{Env, Method, Request, Response};

use crate::auth::authenticate;
use crate::domain::{
    generate_id, js_truthy, map_task_row, require_feature_permission, FeaturePermission, TaskDto,
    TaskRow,
};
use crate::error::AppError;
use crate::http::{
    d1_bool, d1_i64, d1_opt_str, d1_str, decode_uri_component, etag_json_response, json_response,
    now_ms, read_json_body,
};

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
        let res = db
            .prepare("SELECT * FROM tasks WHERE user_id = ? ORDER BY created_at DESC")
            .bind(&[d1_str(&user.uid)])?
            .all()
            .await?;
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
        let priority = match body.get("priority").and_then(|v| v.as_str()) {
            Some("low") => "low",
            Some("high") => "high",
            _ => "medium",
        };
        let due_date = body.get("dueDate").and_then(|v| v.as_str());
        let is_completed = body.get("isCompleted").map(js_truthy).unwrap_or(false);
        let now = now_ms();

        let db = env.d1("DB")?;
        db.prepare(
            "INSERT INTO tasks (id, user_id, title, is_completed, due_date, priority, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&[
            d1_str(&id),
            d1_str(&user.uid),
            d1_str(title),
            d1_bool(is_completed),
            d1_opt_str(due_date),
            d1_str(priority),
            d1_i64(now),
            d1_i64(now),
        ])?
        .run()
        .await?;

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

            let next_title = body
                .get("title")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or(existing.title.as_deref().unwrap_or(""))
                .to_string();
            let next_completed = body
                .get("isCompleted")
                .map(js_truthy)
                .unwrap_or_else(|| existing.is_completed.unwrap_or(0) != 0);
            let next_due_date = if let Some(v) = body.get("dueDate") {
                v.as_str().map(|s| s.to_string())
            } else {
                existing.due_date.clone()
            };
            let next_priority = match body.get("priority").and_then(|v| v.as_str()) {
                Some("low") => "low",
                Some("medium") => "medium",
                Some("high") => "high",
                _ => existing.priority.as_deref().unwrap_or("medium"),
            }
            .to_string();
            let now = now_ms();

            db.prepare(
                "UPDATE tasks SET title = ?, is_completed = ?, due_date = ?, priority = ?, updated_at = ? WHERE id = ?",
            )
            .bind(&[
                d1_str(&next_title),
                d1_bool(next_completed),
                d1_opt_str(next_due_date.as_deref()),
                d1_str(&next_priority),
                d1_i64(now),
                d1_str(&task_id),
            ])?
            .run()
            .await?;

            let updated = db
                .prepare("SELECT * FROM tasks WHERE id = ?")
                .bind(&[d1_str(&task_id)])?
                .first::<TaskRow>(None)
                .await?
                .map(map_task_row);
            return Ok(Some(json_response(
                &serde_json::json!({ "task": updated }),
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

            db.prepare("DELETE FROM tasks WHERE id = ?")
                .bind(&[d1_str(&task_id)])?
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
