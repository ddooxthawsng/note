pub mod ai;
pub mod analytics;
pub mod auth;
pub mod bootstrap;
pub mod build;
pub mod chat;
pub mod chat_room_do;
pub mod compress;
pub mod config;
pub mod crypto;
pub mod domain;
pub mod error;
pub mod events;
pub mod folders;
pub mod http;
pub mod markdown;
pub mod notes;
pub mod skills;
pub mod storage;
pub mod tasks;
pub mod telegram;
pub mod trending;

pub use chat_room_do::ChatRoomDO;

use worker::{event, Context, Env, Method, Request, Response, Result};

use crate::error::AppError;
use crate::http::{cors_preflight, json_response, now_ms};

#[event(fetch)]
async fn fetch(mut req: Request, env: Env, _ctx: Context) -> Result<Response> {
    if req.method() == Method::Options {
        return cors_preflight();
    }

    let pathname = req.path();
    if pathname == "/api/health" && req.method() == Method::Get {
        return match json_response(
            &serde_json::json!({
                "ok": true,
                "service": "tool-note-api",
                "runtime": "rust-workers-rs",
                "ts": now_ms(),
            }),
            200,
        ) {
            Ok(res) => Ok(res),
            Err(err) => err.into_response(),
        };
    }

    match dispatch(&mut req, &env, &pathname).await {
        Ok(Some(res)) => Ok(res),
        Ok(None) => AppError::NotFound("Not found".to_string()).into_response(),
        Err(err) => err.into_response(),
    }
}

async fn dispatch(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> std::result::Result<Option<Response>, AppError> {
    if let Some(res) = bootstrap::handle_bootstrap_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = build::handle_build_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = auth::handle_auth_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = notes::handle_notes_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = folders::handle_folders_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = tasks::handle_tasks_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = config::handle_config_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = skills::handle_skills_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = storage::handle_storage_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = chat::handle_chat_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = events::handle_events_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = ai::handle_ai_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = telegram::handle_telegram_admin_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = analytics::handle_analytics_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = markdown::handle_markdown_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = compress::handle_compress_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    if let Some(res) = trending::handle_trending_routes(req, env, pathname).await? {
        return Ok(Some(res));
    }
    Ok(None)
}
