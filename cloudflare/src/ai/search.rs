use serde::{Deserialize, Serialize};
use serde_json::Value;
use worker::D1Database;

use crate::domain::{
    map_note_row, normalize_email, require_feature_permission, resolve_access_role, safe_json_parse,
    AccessRole, AuthUser, FeaturePermission, NoteRow, SkillRow, StorageFileRow,
};
use crate::error::AppError;
use crate::http::{d1_opt_i64, d1_opt_str, d1_str};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceItemRef {
    pub kind: String,
    pub id: String,
    pub title: String,
    pub snippet: String,
    pub reason: String,
    pub folder_id: Option<String>,
    pub updated_at: i64,
    #[serde(skip)]
    pub(super) score: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedAiSearchOutput {
    pub answer: String,
    pub matches: Vec<(String, String, String)>, // (kind, id, reason)
}


pub fn strip_html_to_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    let mut last_space = true;
    for ch in html.chars() {
        match ch {
            '<' => {
                in_tag = true;
                if !last_space {
                    out.push(' ');
                    last_space = true;
                }
            }
            '>' => {
                in_tag = false;
            }
            _ if !in_tag => {
                if ch.is_whitespace() {
                    if !last_space {
                        out.push(' ');
                        last_space = true;
                    }
                } else {
                    out.push(ch);
                    last_space = false;
                }
            }
            _ => {}
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .trim()
        .to_string()
}

pub(super) fn char_snippet(text: &str, max_chars: usize) -> String {
    let mut iter = text.chars();
    let collected: String = iter.by_ref().take(max_chars).collect();
    if iter.next().is_some() {
        format!("{collected}...")
    } else {
        collected
    }
}

pub(super) fn tokenize_query(query: &str) -> Vec<String> {
    query
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| s.chars().count() >= 2)
        .map(|s| s.to_string())
        .collect()
}

pub(super) fn score_text(haystack: &str, query_lower: &str, tokens: &[String]) -> usize {
    if haystack.is_empty() {
        return 0;
    }
    let lower = haystack.to_lowercase();
    let mut score = 0;
    if !query_lower.is_empty() && lower.contains(query_lower) {
        score += 10;
    }
    for tok in tokens {
        if lower.contains(tok.as_str()) {
            score += 3;
        }
    }
    score
}

pub(super) async fn collect_workspace_candidates(
    db: &D1Database,
    user: &AuthUser,
    query: &str,
    include_skills_and_files: bool,
    folder_id: Option<&str>,
    limit: usize,
) -> Result<Vec<WorkspaceItemRef>, AppError> {
    let query_lower = query.trim().to_lowercase();
    let tokens = tokenize_query(query);
    let email_like = format!(
        "%{}%",
        crate::domain::escape_sql_like(&normalize_email(Some(&user.email)))
    );

    let note_sql = crate::notes::notes_accessible_sql(Some(120));
    let note_rows = db
        .prepare(note_sql)
        .bind(&[d1_str(&user.uid), d1_str(&user.uid), d1_str(&email_like)])?
        .all()
        .await?
        .results::<NoteRow>()?;

    let mut candidates: Vec<WorkspaceItemRef> = Vec::new();
    for row in note_rows {
        let dto = map_note_row(row);
        if resolve_access_role(
            &dto.user_id,
            &dto.shared_with,
            &dto.shared_permissions,
            Some(&user.uid),
            Some(&user.email),
        ) == AccessRole::None
        {
            continue;
        }
        if let Some(fid) = folder_id {
            if dto.folder_id.as_deref() != Some(fid) {
                continue;
            }
        }
        let plain = strip_html_to_text(&dto.content);
        let tags_joined = dto.tags.join(" ");
        let score = score_text(&dto.title, &query_lower, &tokens) * 3
            + score_text(&tags_joined, &query_lower, &tokens) * 2
            + score_text(&plain, &query_lower, &tokens);
        let snippet = char_snippet(&plain, 220);
        candidates.push(WorkspaceItemRef {
            kind: "note".to_string(),
            id: dto.id,
            title: if dto.title.trim().is_empty() {
                "Untitled Note".to_string()
            } else {
                dto.title
            },
            snippet,
            reason: String::new(),
            folder_id: dto.folder_id,
            updated_at: dto.updated_at.unwrap_or(0),
            score,
        });
    }

    if include_skills_and_files {
        let can_skills = require_feature_permission(user, FeaturePermission::Skills).is_ok();
        let can_storage = require_feature_permission(user, FeaturePermission::Storage).is_ok();
        if can_skills {
        if let Ok(skill_res) = db
            .prepare("SELECT id, slug, name, repo_url, skill_md_url, description, category, tags_json, '' AS cached_skill_md, default_selected, created_by, created_at, updated_at FROM skills ORDER BY updated_at DESC LIMIT 80")
            .all()
            .await
        {
            if let Ok(skill_rows) = skill_res.results::<SkillRow>() {
                for s in skill_rows {
                    let desc = s.description.unwrap_or_default();
                    let cat = s.category.unwrap_or_default();
                    let score = score_text(&s.name, &query_lower, &tokens) * 3
                        + score_text(&s.slug, &query_lower, &tokens) * 2
                        + score_text(&cat, &query_lower, &tokens) * 2
                        + score_text(&desc, &query_lower, &tokens);
                    candidates.push(WorkspaceItemRef {
                        kind: "skill".to_string(),
                        id: s.id,
                        title: format!("{} ({})", s.name, cat),
                        snippet: char_snippet(&desc, 180),
                        reason: String::new(),
                        folder_id: None,
                        updated_at: s.updated_at.unwrap_or(0),
                        score,
                    });
                }
            }
        }
        }

        if can_storage {
        if let Ok(file_res) = db
            .prepare(
                "SELECT * FROM storage_files WHERE user_id = ? AND COALESCE(is_deleted, 0) = 0 ORDER BY updated_at DESC LIMIT 80",
            )
            .bind(&[d1_str(&user.uid)])?
            .all()
            .await
        {
            if let Ok(file_rows) = file_res.results::<StorageFileRow>() {
                for f in file_rows {
                    let score = score_text(&f.file_name, &query_lower, &tokens) * 3
                        + score_text(&f.mime_type, &query_lower, &tokens);
                    let size_kb = (f.size_bytes.unwrap_or(0) as f64 / 1024.0).round() as i64;
                    candidates.push(WorkspaceItemRef {
                        kind: "file".to_string(),
                        id: f.id,
                        title: f.file_name,
                        snippet: format!("{} · {} KB", f.mime_type, size_kb.max(1)),
                        reason: String::new(),
                        folder_id: f.folder_id,
                        updated_at: f.updated_at.unwrap_or(0),
                        score,
                    });
                }
            }
        }
        }
    }

    candidates.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
    });
    candidates.truncate(limit);
    Ok(candidates)
}

pub fn parse_ai_search_json(raw: &str) -> ParsedAiSearchOutput {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```JSON"))
        .or_else(|| trimmed.strip_prefix("```"))
        .unwrap_or(trimmed)
        .trim();
    let stripped = stripped.strip_suffix("```").unwrap_or(stripped).trim();

    let json_slice = if let (Some(start), Some(end)) = (stripped.find('{'), stripped.rfind('}')) {
        if end >= start {
            &stripped[start..=end]
        } else {
            stripped
        }
    } else {
        stripped
    };

    if let Ok(val) = serde_json::from_str::<Value>(json_slice) {
        let answer = val
            .get("answer")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        let mut matches = Vec::new();
        if let Some(arr) = val.get("matches").and_then(|v| v.as_array()) {
            for item in arr {
                let id = item
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .unwrap_or("");
                if id.is_empty() {
                    continue;
                }
                let kind = item
                    .get("kind")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("note")
                    .to_string();
                let reason = item
                    .get("reason")
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .unwrap_or("")
                    .to_string();
                matches.push((kind, id.to_string(), reason));
            }
        }
        return ParsedAiSearchOutput {
            answer: if answer.is_empty() {
                trimmed.to_string()
            } else {
                answer
            },
            matches,
        };
    }

    ParsedAiSearchOutput {
        answer: trimmed.to_string(),
        matches: Vec::new(),
    }
}
