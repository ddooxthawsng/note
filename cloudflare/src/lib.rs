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
mod workspace;

pub use chat_room_do::ChatRoomDO;

use worker::{event, Context, Env, Method, Request, Response, Result};

use crate::error::AppError;
use crate::http::{apply_cors_for_origin, cors_preflight, json_response, now_ms};

fn should_force_no_store(pathname: &str) -> bool {
    pathname.starts_with("/api/auth/")
        || pathname.starts_with("/api/workspace/")
        || pathname == "/api/preferences"
        || pathname.starts_with("/api/admin/")
        || pathname.starts_with("/api/config/")
        || pathname == "/api/build/bootstrap"
        || pathname.starts_with("/api/build/k8s-configs/")
        || pathname.starts_with("/api/build/agent/k8s-material/")
}

fn finalize_response(
    mut res: Response,
    origin: Option<&str>,
    extra_origins: Option<&str>,
    pathname: &str,
) -> Result<Response> {
    if res.status_code() == 101 {
        return Ok(res);
    }
    let headers = res.headers_mut();
    let _ = apply_cors_for_origin(headers, origin, extra_origins);
    if should_force_no_store(pathname) {
        let _ = headers.set("Cache-Control", "no-store");
    }
    Ok(res)
}

#[event(fetch)]
async fn fetch(mut req: Request, env: Env, _ctx: Context) -> Result<Response> {
    if req.method() == Method::Options {
        return cors_preflight(&req, &env);
    }

    let origin = req.headers().get("Origin").ok().flatten();
    let extra_origins = env.var("ALLOWED_ORIGINS").ok().map(|v| v.to_string());
    let pathname = req.path();
    if pathname == "/api/health" && req.method() == Method::Get {
        let res = match json_response(
            &serde_json::json!({
                "ok": true,
                "service": "tool-note-api",
                "runtime": "rust-workers-rs",
                "ts": now_ms(),
            }),
            200,
        ) {
            Ok(res) => res,
            Err(err) => err.into_response()?,
        };
        return finalize_response(res, origin.as_deref(), extra_origins.as_deref(), &pathname);
    }

    let is_browser_ws = pathname.ends_with("/ws") && pathname != "/api/build/agent/ws"
        && pathname != "/api/workspace/machine/ws";
    if is_browser_ws {
        if let Some(orig) = origin.as_deref() {
            if crate::http::resolve_allowed_cors_origin(Some(orig), extra_origins.as_deref())
                .is_none()
            {
                let res = AppError::Forbidden("WebSocket origin not allowed".to_string())
                    .into_response()?;
                return finalize_response(
                    res,
                    origin.as_deref(),
                    extra_origins.as_deref(),
                    &pathname,
                );
            }
        }
    }

    let res = match dispatch(&mut req, &env, &_ctx, &pathname).await {
        Ok(Some(res)) => res,
        Ok(None) => AppError::NotFound("Not found".to_string()).into_response()?,
        Err(err) => err.into_response()?,
    };
    finalize_response(res, origin.as_deref(), extra_origins.as_deref(), &pathname)
}

async fn dispatch(
    req: &mut Request,
    env: &Env,
    _ctx: &Context,
    pathname: &str,
) -> std::result::Result<Option<Response>, AppError> {
    if let Some(route) = pathname.strip_prefix("/api/workspace/") {
        return workspace::handle(req, env, route).await.map(Some);
    }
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
    Ok(None)
}
