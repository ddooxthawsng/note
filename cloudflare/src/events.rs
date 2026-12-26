use std::collections::BTreeSet;

use futures_util::future::join_all;
use serde::Deserialize;
use serde_json::Value;
use worker::{D1Database, Env, Method, Request, RequestInit, Response};

use crate::auth::authenticate;
use crate::domain::normalize_email;
use crate::error::AppError;
use crate::http::d1_str;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CollaboratorEmailDiff {
    pub added: Vec<String>,
    pub removed: Vec<String>,
    pub kept: Vec<String>,
}

#[derive(Deserialize)]
struct UidOnlyRow {
    uid: String,
}

fn normalize_email_set(emails: &[String], exclude_email: Option<&str>) -> BTreeSet<String> {
    let excluded = normalize_email(exclude_email);
    let mut set = BTreeSet::new();
    for email in emails {
        let norm = normalize_email(Some(email));
        if !norm.is_empty() && (excluded.is_empty() || norm != excluded) {
            set.insert(norm);
        }
    }
    set
}

pub fn collect_affected_emails(
    prev: &[String],
    next: &[String],
    exclude_email: Option<&str>,
) -> Vec<String> {
    let mut combined = normalize_email_set(prev, exclude_email);
    combined.extend(normalize_email_set(next, exclude_email));
    combined.into_iter().collect()
}

pub fn diff_collaborator_emails(
    prev: &[String],
    next: &[String],
    actor_email: Option<&str>,
) -> CollaboratorEmailDiff {
    let prev_set = normalize_email_set(prev, actor_email);
    let next_set = normalize_email_set(next, actor_email);

    CollaboratorEmailDiff {
        added: next_set.difference(&prev_set).cloned().collect(),
        removed: prev_set.difference(&next_set).cloned().collect(),
        kept: prev_set.intersection(&next_set).cloned().collect(),
    }
}

pub async fn notify_users_by_uids(env: &Env, uids: &[String], event: &Value) {
    let unique_uids: BTreeSet<&str> = uids
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if unique_uids.is_empty() {
        return;
    }

    let Ok(ns) = env.durable_object("CHAT_ROOM") else {
        return;
    };
    let payload = event.to_string();

    let futures = unique_uids.into_iter().map(|uid| {
        let room_key = format!("user-events:{uid}");
        let ns = &ns;
        let payload = &payload;
        async move {
            let Ok(stub) = ns.get_by_name(&room_key) else {
                return;
            };
            let mut init = RequestInit::new();
            init.with_method(Method::Post);
            init.with_body(Some(wasm_bindgen::JsValue::from_str(payload)));
            if let Ok(do_req) = Request::new_with_init("https://do/broadcast", &init) {
                let _ = stub.fetch_with_request(do_req).await;
            }
        }
    });

    join_all(futures).await;
}

pub async fn notify_users_by_emails(
    env: &Env,
    db: &D1Database,
    emails: &[String],
    extra_uids: &[String],
    exclude_uid: Option<&str>,
    event: &Value,
) {
    let normalized: Vec<String> = normalize_email_set(emails, None).into_iter().collect();
    let mut target_uids: BTreeSet<String> = BTreeSet::new();

    for chunk in normalized.chunks(80) {
        let placeholders = vec!["?"; chunk.len()].join(",");
        let binds: Vec<_> = chunk.iter().map(|e| d1_str(e)).collect();
        let sql = format!(
            "SELECT uid FROM users WHERE status = 'approved' AND LOWER(email) IN ({placeholders})"
        );
        if let Ok(stmt) = db.prepare(sql).bind(&binds) {
            if let Ok(res) = stmt.all().await {
                if let Ok(rows) = res.results::<UidOnlyRow>() {
                    for row in rows {
                        let trimmed = row.uid.trim();
                        if !trimmed.is_empty() {
                            target_uids.insert(trimmed.to_string());
                        }
                    }
                }
            }
        }
    }

    for uid in extra_uids {
        let trimmed = uid.trim();
        if !trimmed.is_empty() {
            target_uids.insert(trimmed.to_string());
        }
    }

    if let Some(ex) = exclude_uid.map(str::trim).filter(|s| !s.is_empty()) {
        target_uids.remove(ex);
    }

    if !target_uids.is_empty() {
        let uids: Vec<String> = target_uids.into_iter().collect();
        notify_users_by_uids(env, &uids, event).await;
    }
}

pub async fn handle_events_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    if pathname == "/api/events/ws" && req.method() == Method::Get {
        let user = authenticate(req, env, true, true, false).await?;

        let is_ws = req
            .headers()
            .get("Upgrade")?
            .map(|v| v.eq_ignore_ascii_case("websocket"))
            .unwrap_or(false);
        if !is_ws {
            return Err(AppError::UpgradeRequired(
                "Expected WebSocket Upgrade header".to_string(),
            ));
        }

        let ns = env.durable_object("CHAT_ROOM")?;
        let room_key = format!("user-events:{}", user.uid);
        let stub = ns.get_by_name(&room_key)?;
        let user_name = user
            .display_name
            .clone()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                user.email
                    .split('@')
                    .next()
                    .filter(|s| !s.is_empty())
                    .unwrap_or("User")
                    .to_string()
            });
        let headers = crate::http::build_internal_ws_headers(
            req,
            &[
                ("X-Room-Kind", "user-events"),
                ("X-User-Id", &user.uid),
                ("X-User-Name", &user_name),
            ],
        )?;

        let mut init = RequestInit::new();
        init.with_method(Method::Get);
        init.with_headers(headers);
        let do_req = Request::new_with_init("https://do/ws", &init)?;
        let resp = stub.fetch_with_request(do_req).await?;
        return Ok(Some(resp));
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collect_affected_emails_diffs_added_removed_and_kept_collaborators() {
        let prev = vec![
            " Alice@Example.com ".to_string(),
            "bob@example.com".to_string(),
            "actor@example.com".to_string(),
        ];
        let next = vec![
            "BOB@example.com".to_string(),
            "carol@example.com".to_string(),
            "carol@example.com".to_string(),
            "Actor@Example.com".to_string(),
        ];

        let diff = diff_collaborator_emails(&prev, &next, Some("ACTOR@example.com"));
        assert_eq!(diff.added, vec!["carol@example.com".to_string()]);
        assert_eq!(diff.removed, vec!["alice@example.com".to_string()]);
        assert_eq!(diff.kept, vec!["bob@example.com".to_string()]);

        let affected = collect_affected_emails(&prev, &next, Some("actor@example.com"));
        assert_eq!(
            affected,
            vec![
                "alice@example.com".to_string(),
                "bob@example.com".to_string(),
                "carol@example.com".to_string(),
            ]
        );
    }

    #[test]
    fn diff_collaborator_emails_handles_empty_blank_and_no_actor() {
        let prev = vec!["  ".to_string(), "A@Example.com".to_string()];
        let next = vec!["".to_string(), "a@example.com".to_string(), "b@example.com".to_string()];

        let diff = diff_collaborator_emails(&prev, &next, None);
        assert_eq!(diff.added, vec!["b@example.com".to_string()]);
        assert!(diff.removed.is_empty());
        assert_eq!(diff.kept, vec!["a@example.com".to_string()]);

        let all_removed = diff_collaborator_emails(&next, &[], Some("b@example.com"));
        assert!(all_removed.added.is_empty());
        assert_eq!(all_removed.removed, vec!["a@example.com".to_string()]);
        assert!(all_removed.kept.is_empty());
    }
}
