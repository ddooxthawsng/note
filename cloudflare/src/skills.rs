use serde::Deserialize;
use serde_json::{Map, Value};
use url::Url;
use worker::{Env, Fetch, Headers, Method, Request, RequestInit, Response};

use crate::auth::authenticate;
use crate::domain::{
    generate_id, map_skill_row, require_feature_permission, safe_json_parse, FeaturePermission,
    SkillDto, SkillRow,
};
use crate::error::AppError;
use crate::http::{
    d1_bool, d1_i64, d1_opt_str, d1_str, decode_uri_component, json_response, now_ms,
    read_json_body,
};

pub fn slugify(input: &str) -> String {
    let lower = input.trim().to_lowercase();
    let mut out = String::with_capacity(lower.len());
    let mut prev_dash = false;
    for ch in lower.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "custom-skill".to_string()
    } else {
        trimmed
    }
}

#[derive(Default)]
struct Frontmatter {
    name: Option<String>,
    description: Option<String>,
    category: Option<String>,
    tags: Option<Vec<String>>,
}

fn is_valid_https_skill_url(url: &str) -> bool {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return true;
    }
    let Ok(parsed) = url::Url::parse(trimmed) else {
        return false;
    };
    parsed.scheme() == "https" && parsed.host_str().is_some()
}

fn build_skills_etag_seed(skills: &[SkillDto], uid: &str) -> String {
    let mut seed = format!("u:{uid}|");
    for s in skills {
        use std::fmt::Write;
        let _ = write!(seed, "{}:{}|", s.id, s.updated_at);
    }
    seed
}

fn parse_skill_frontmatter(md: &str) -> Frontmatter {
    let mut fm = Frontmatter::default();
    let rest = if let Some(r) = md.strip_prefix("---\r\n") {
        r
    } else if let Some(r) = md.strip_prefix("---\n") {
        r
    } else {
        return fm;
    };

    let end_idx = rest
        .find("\r\n---")
        .or_else(|| rest.find("\n---"));
    let Some(idx) = end_idx else {
        return fm;
    };
    let yaml = &rest[..idx];

    for line in yaml.lines() {
        let Some((k, v)) = line.split_once(':') else {
            continue;
        };
        let key = k.trim();
        if key.is_empty()
            || !key
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        {
            continue;
        }
        let raw_val = v
            .trim()
            .trim_matches(|c| c == '\'' || c == '"')
            .to_string();
        if raw_val.is_empty() {
            continue;
        }
        match key {
            "name" => fm.name = Some(raw_val),
            "description" => fm.description = Some(raw_val),
            "category" => fm.category = Some(raw_val),
            "tags" => {
                let cleaned = raw_val.trim_start_matches('[').trim_end_matches(']');
                let tags: Vec<String> = cleaned
                    .split(',')
                    .map(|t| t.trim().trim_matches(|c| c == '\'' || c == '"').to_string())
                    .filter(|t| !t.is_empty())
                    .collect();
                fm.tags = Some(tags);
            }
            _ => {}
        }
    }
    fm
}

pub struct GithubCandidates {
    pub owner: String,
    pub repo: String,
    pub repo_url: String,
    pub skill_name_hint: String,
    pub candidates: Vec<String>,
}

pub fn build_github_candidate_urls(input_url: &str) -> Option<GithubCandidates> {
    let parsed = Url::parse(input_url.trim()).ok()?;
    if parsed.scheme() != "https" || parsed.port().is_some() {
        return None;
    }
    let host = parsed.host_str()?;
    let parts: Vec<&str> = parsed
        .path()
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();
    if parts.iter().any(|s| *s == "." || *s == "..") {
        return None;
    }

    if host == "raw.githubusercontent.com" {
        if parts.len() < 4 {
            return None;
        }
        let owner = parts[0].to_string();
        let repo = parts[1].to_string();
        let leaf = parts[parts.len() - 1];
        let skill_name_hint = if leaf == "SKILL.md" && parts.len() >= 2 {
            parts[parts.len() - 2].to_string()
        } else {
            repo.clone()
        };
        return Some(GithubCandidates {
            repo_url: format!("https://github.com/{owner}/{repo}"),
            owner,
            repo,
            skill_name_hint,
            candidates: vec![parsed.to_string()],
        });
    }

    if host != "github.com" && host != "www.github.com" {
        return None;
    }
    if parts.len() < 2 {
        return None;
    }

    let owner = parts[0].to_string();
    let repo = parts[1].trim_end_matches(".git").to_string();
    let repo_url = format!("https://github.com/{owner}/{repo}");
    let mut candidates = Vec::new();
    let mut skill_name_hint = repo.clone();

    if parts.len() >= 4 && (parts[2] == "blob" || parts[2] == "tree") {
        let branch = parts[3];
        let sub_parts = &parts[4..];
        if !sub_parts.is_empty() {
            let last = sub_parts[sub_parts.len() - 1];
            if last.eq_ignore_ascii_case("skill.md") {
                skill_name_hint = if sub_parts.len() >= 2 {
                    sub_parts[sub_parts.len() - 2].to_string()
                } else {
                    repo.clone()
                };
                candidates.push(format!(
                    "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/{}",
                    sub_parts.join("/")
                ));
            } else {
                skill_name_hint = last.to_string();
                candidates.push(format!(
                    "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/{}/SKILL.md",
                    sub_parts.join("/")
                ));
            }
        } else {
            candidates.push(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/SKILL.md"
            ));
            candidates.push(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/skills/{repo}/SKILL.md"
            ));
            candidates.push(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/.claude/skills/{repo}/SKILL.md"
            ));
            candidates.push(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/CLAUDE.md"
            ));
            candidates.push(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/AGENTS.md"
            ));
            candidates.push(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/README.md"
            ));
        }
    } else {
        for branch in ["main", "master"] {
            candidates.push(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/SKILL.md"
            ));
            candidates.push(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/skills/{repo}/SKILL.md"
            ));
            candidates.push(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/.claude/skills/{repo}/SKILL.md"
            ));
            candidates.push(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/CLAUDE.md"
            ));
            candidates.push(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/AGENTS.md"
            ));
            candidates.push(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{branch}/README.md"
            ));
        }
    }

    Some(GithubCandidates {
        owner,
        repo,
        repo_url,
        skill_name_hint,
        candidates,
    })
}

pub fn truncate_utf8(input: &str, max_bytes: usize) -> String {
    if input.len() <= max_bytes {
        return input.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    input[..end].to_string()
}

pub fn infer_skill_category(name: &str, description: &str, tags: &[String]) -> &'static str {
    let mut haystack = String::with_capacity(name.len() + description.len() + 64);
    haystack.push_str(&name.to_lowercase());
    haystack.push(' ');
    haystack.push_str(&description.to_lowercase());
    for tag in tags {
        haystack.push(' ');
        haystack.push_str(&tag.to_lowercase());
    }

    let tokens: Vec<&str> = haystack
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .collect();

    let has_exact = |kws: &[&str]| tokens.iter().any(|t| kws.contains(t));
    let has_prefix = |prefixes: &[&str]| {
        tokens
            .iter()
            .any(|t| prefixes.iter().any(|p| t.starts_with(p)))
    };

    if has_prefix(&["superpower"]) {
        "Superpowers"
    } else if has_exact(&["ui", "ux", "css", "figma"])
        || has_prefix(&["design", "tailwind", "frontend"])
    {
        "Design"
    } else if has_exact(&["vue", "react", "nextjs", "astro", "svelte"])
        || has_prefix(&[
            "cloudflare",
            "worker",
            "vercel",
            "next",
            "docker",
            "kubernetes",
            "supabase",
        ])
    {
        "Cloud & Framework"
    } else if has_exact(&["seo", "cro", "ads"])
        || has_prefix(&["marketing", "growth", "copywrit"])
    {
        "Marketing"
    } else if has_exact(&["mcp", "llm", "ai"])
        || has_prefix(&["agent", "codex", "claude", "openai", "prompt"])
    {
        "AI & Agents"
    } else if has_exact(&["docs", "note", "notes"])
        || has_prefix(&["obsidian", "caveman", "ponytail", "markdown", "knowledge"])
    {
        "Global Stack"
    } else if has_exact(&["tdd", "go", "cli", "rust", "python"])
        || has_prefix(&[
            "test",
            "debug",
            "refactor",
            "engineer",
            "typescript",
            "compil",
            "browser",
            "scrap",
        ])
    {
        "Engineering"
    } else {
        "Custom"
    }
}

async fn fetch_text_with_headers(url: &str, accept: Option<&str>) -> Option<(u16, String)> {
    let headers = Headers::new();
    let _ = headers.set("User-Agent", "tool-note-api");
    if let Some(a) = accept {
        let _ = headers.set("Accept", a);
    }
    let mut init = RequestInit::new();
    init.with_method(Method::Get);
    init.with_headers(headers);
    let req = Request::new_with_init(url, &init).ok()?;
    let mut res = Fetch::Request(req).send().await.ok()?;
    let status = res.status_code();
    if !(200..300).contains(&status) {
        return None;
    }
    let text = res.text().await.ok()?;
    Some((status, text))
}

#[derive(Deserialize)]
struct IdOnlyRow {
    #[allow(dead_code)]
    id: String,
}

#[derive(Deserialize)]
struct GithubRepoMeta {
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    topics: Option<Vec<String>>,
}

pub async fn handle_skills_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let method = req.method();

    if pathname == "/api/skills" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Skills)?;
        let db = env.d1("DB")?;
        let res = if user.role == "admin" {
            db.prepare("SELECT * FROM skills ORDER BY default_selected DESC, category ASC, name ASC")
                .all()
                .await?
        } else {
            db.prepare(
                "SELECT * FROM skills
                 WHERE created_by IS NULL OR created_by = '' OR created_by = ?
                    OR EXISTS (SELECT 1 FROM users u WHERE u.uid = skills.created_by AND u.role = 'admin')
                 ORDER BY default_selected DESC, category ASC, name ASC",
            )
            .bind(&[d1_str(&user.uid)])?
            .all()
            .await?
        };
        let skills: Vec<SkillDto> = res
            .results::<SkillRow>()?
            .into_iter()
            .map(map_skill_row)
            .collect();
        let seed = build_skills_etag_seed(&skills, &user.uid);
        return Ok(Some(crate::http::etag_json_response(
            req,
            &serde_json::json!({ "skills": skills }),
            &seed,
            200,
        )?));
    }

    if pathname == "/api/skills/fetch-github" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Skills)?;
        let body: Map<String, Value> = read_json_body(req).await.unwrap_or_default();
        let target_url = body
            .get("url")
            .and_then(|v| v.as_str())
            .or_else(|| body.get("repoUrl").and_then(|v| v.as_str()))
            .unwrap_or("")
            .trim()
            .to_string();
        if target_url.is_empty() {
            return Err(AppError::BadRequest("GitHub URL is required".to_string()));
        }

        let parsed = build_github_candidate_urls(&target_url)
            .ok_or_else(|| AppError::BadRequest("Invalid GitHub URL".to_string()))?;

        let mut fetched_md = String::new();
        let mut matched_url: Option<String> = None;
        let api_url = format!(
            "https://api.github.com/repos/{}/{}",
            parsed.owner, parsed.repo
        );
        let (candidate_results, repo_meta_res) = futures_util::join!(
            futures_util::future::join_all(
                parsed
                    .candidates
                    .iter()
                    .take(6)
                    .map(|c| fetch_text_with_headers(c, None))
            ),
            fetch_text_with_headers(&api_url, Some("application/vnd.github+json"))
        );
        for (candidate, res) in parsed.candidates.iter().take(6).zip(candidate_results.into_iter()) {
            if let Some((_, text)) = res {
                if !text.trim().is_empty() {
                    fetched_md = truncate_utf8(&text, 32_768);
                    matched_url = Some(candidate.clone());
                    break;
                }
            }
        }
        if matched_url.is_none() && parsed.candidates.len() > 6 {
            let tail_results = futures_util::future::join_all(
                parsed
                    .candidates
                    .iter()
                    .skip(6)
                    .map(|c| fetch_text_with_headers(c, None)),
            )
            .await;
            for (candidate, res) in parsed.candidates.iter().skip(6).zip(tail_results.into_iter()) {
                if let Some((_, text)) = res {
                    if !text.trim().is_empty() {
                        fetched_md = truncate_utf8(&text, 32_768);
                        matched_url = Some(candidate.clone());
                        break;
                    }
                }
            }
        }
        let repo_meta = repo_meta_res
            .and_then(|(_, text)| serde_json::from_str::<GithubRepoMeta>(&text).ok())
            .unwrap_or(GithubRepoMeta {
                description: None,
                topics: None,
            });

        let fm = if !fetched_md.is_empty() {
            parse_skill_frontmatter(&fetched_md)
        } else {
            Frontmatter::default()
        };

        let name = fm.name.unwrap_or(parsed.skill_name_hint);
        let slug = slugify(&name);
        let description = fm
            .description
            .or(repo_meta.description)
            .unwrap_or_default();
        let tags = match fm.tags {
            Some(t) if !t.is_empty() => t,
            _ => repo_meta.topics.unwrap_or_default(),
        };
        let category = fm
            .category
            .unwrap_or_else(|| infer_skill_category(&name, &description, &tags).to_string());

        return Ok(Some(json_response(
            &serde_json::json!({
                "skill": {
                    "slug": slug,
                    "name": name,
                    "repoUrl": parsed.repo_url,
                    "skillMdUrl": matched_url,
                    "description": description,
                    "category": category,
                    "tags": tags,
                    "cachedSkillMd": fetched_md,
                }
            }),
            200,
        )?));
    }

    if pathname == "/api/skills" && method == Method::Post {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::Skills)?;
        let body: Map<String, Value> = read_json_body(req).await?;

        let name = body
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        let repo_url = body
            .get("repoUrl")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");
        if name.is_empty() {
            return Err(AppError::BadRequest(
                "name is required".to_string(),
            ));
        }
        if !is_valid_https_skill_url(repo_url) {
            return Err(AppError::BadRequest(
                "repoUrl must use https://".to_string(),
            ));
        }

        let id = body
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(generate_id);
        let raw_slug = body
            .get("slug")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(name);
        let slug = slugify(raw_slug);

        let db = env.d1("DB")?;
        let existing_slug = db
            .prepare("SELECT id FROM skills WHERE slug = ?")
            .bind(&[d1_str(&slug)])?
            .first::<IdOnlyRow>(None)
            .await?;
        let final_slug = if existing_slug.is_some() {
            let prefix: String = id.chars().take(6).collect();
            format!("{slug}-{prefix}")
        } else {
            slug
        };

        let now = now_ms();
        let tags: Vec<String> = body
            .get("tags")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|t| t.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        let default_selected = user.role == "admin"
            && body
                .get("defaultSelected")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
        let skill_md_url = body.get("skillMdUrl").and_then(|v| v.as_str());
        if let Some(u) = skill_md_url {
            if !is_valid_https_skill_url(u) {
                return Err(AppError::BadRequest(
                    "skillMdUrl must use https://".to_string(),
                ));
            }
        }
        let description = body
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let category = body
            .get("category")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("general");
        let cached_skill_md = body
            .get("cachedSkillMd")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let tags_json = serde_json::to_string(&tags)?;

        db.prepare(
            "INSERT INTO skills (
                id, slug, name, repo_url, skill_md_url, description, category, tags_json,
                cached_skill_md, default_selected, created_by, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&[
            d1_str(&id),
            d1_str(&final_slug),
            d1_str(name),
            d1_str(repo_url),
            d1_opt_str(skill_md_url),
            d1_str(description),
            d1_str(category),
            d1_str(&tags_json),
            d1_str(cached_skill_md),
            d1_bool(default_selected),
            d1_str(&user.uid),
            d1_i64(now),
            d1_i64(now),
        ])?
        .run()
        .await?;

        let created = db
            .prepare("SELECT * FROM skills WHERE id = ?")
            .bind(&[d1_str(&id)])?
            .first::<SkillRow>(None)
            .await?
            .map(map_skill_row);
        return Ok(Some(json_response(
            &serde_json::json!({ "skill": created }),
            201,
        )?));
    }

    if let Some(raw_id) = pathname.strip_prefix("/api/skills/") {
        if raw_id.is_empty() || raw_id.contains('/') {
            return Ok(None);
        }
        let skill_id = decode_uri_component(raw_id);
        let db = env.d1("DB")?;

        let existing = db
            .prepare("SELECT * FROM skills WHERE id = ?")
            .bind(&[d1_str(&skill_id)])?
            .first::<SkillRow>(None)
            .await?
            .ok_or_else(|| AppError::NotFound("Skill not found".to_string()))?;

        if method == Method::Patch {
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::Skills)?;
            if user.role != "admin" && existing.created_by.as_deref() != Some(user.uid.as_str()) {
                return Err(AppError::Forbidden("Forbidden".to_string()));
            }
            let body: Map<String, Value> = read_json_body(req).await?;

            let next_name = body
                .get("name")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&existing.name)
                .to_string();
            let next_repo_url = body
                .get("repoUrl")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&existing.repo_url)
                .to_string();
            if !is_valid_https_skill_url(&next_repo_url) {
                return Err(AppError::BadRequest(
                    "repoUrl must use https://".to_string(),
                ));
            }
            let next_skill_md_url = if body.contains_key("skillMdUrl") {
                let raw = body
                    .get("skillMdUrl")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
                if let Some(ref u) = raw {
                    if !is_valid_https_skill_url(u) {
                        return Err(AppError::BadRequest(
                            "skillMdUrl must use https://".to_string(),
                        ));
                    }
                }
                raw
            } else {
                existing.skill_md_url.clone()
            };
            let next_desc = body
                .get("description")
                .and_then(|v| v.as_str())
                .unwrap_or(existing.description.as_deref().unwrap_or(""))
                .to_string();
            let next_category = body
                .get("category")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(existing.category.as_deref().unwrap_or("general"))
                .to_string();
            let next_tags: Vec<String> = body
                .get("tags")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|t| t.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_else(|| safe_json_parse(existing.tags_json.as_deref(), Vec::new()));
            let next_md = body
                .get("cachedSkillMd")
                .and_then(|v| v.as_str())
                .unwrap_or(existing.cached_skill_md.as_deref().unwrap_or(""))
                .to_string();
            let next_default = if user.role == "admin" && body.contains_key("defaultSelected") {
                body.get("defaultSelected")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false)
            } else {
                existing.default_selected.unwrap_or(0) != 0
            };
            let now = now_ms();
            let tags_json = serde_json::to_string(&next_tags)?;

            db.prepare(
                "UPDATE skills
                 SET name = ?, repo_url = ?, skill_md_url = ?, description = ?, category = ?, tags_json = ?, cached_skill_md = ?, default_selected = ?, updated_at = ?
                 WHERE id = ?",
            )
            .bind(&[
                d1_str(&next_name),
                d1_str(&next_repo_url),
                d1_opt_str(next_skill_md_url.as_deref()),
                d1_str(&next_desc),
                d1_str(&next_category),
                d1_str(&tags_json),
                d1_str(&next_md),
                d1_bool(next_default),
                d1_i64(now),
                d1_str(&skill_id),
            ])?
            .run()
            .await?;

            let updated = db
                .prepare("SELECT * FROM skills WHERE id = ?")
                .bind(&[d1_str(&skill_id)])?
                .first::<SkillRow>(None)
                .await?
                .map(map_skill_row);
            return Ok(Some(json_response(
                &serde_json::json!({ "skill": updated }),
                200,
            )?));
        }

        if method == Method::Delete {
            let user = authenticate(req, env, false, true, false).await?;
            require_feature_permission(&user, FeaturePermission::Skills)?;
            if user.role != "admin" && existing.created_by.as_deref() != Some(user.uid.as_str()) {
                return Err(AppError::Forbidden("Forbidden".to_string()));
            }
            db.prepare("DELETE FROM skills WHERE id = ?")
                .bind(&[d1_str(&skill_id)])?
                .run()
                .await?;
            return Ok(Some(json_response(
                &serde_json::json!({ "ok": true, "id": skill_id }),
                200,
            )?));
        }
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_github_candidate_urls_includes_fallbacks_for_root_repo() {
        let parsed = build_github_candidate_urls("https://github.com/obra/superpowers").unwrap();
        assert_eq!(parsed.owner, "obra");
        assert_eq!(parsed.repo, "superpowers");
        assert_eq!(parsed.repo_url, "https://github.com/obra/superpowers");
        assert!(parsed.candidates.iter().any(|u| u.ends_with("/main/SKILL.md")));
        assert!(parsed
            .candidates
            .iter()
            .any(|u| u.ends_with("/main/.claude/skills/superpowers/SKILL.md")));
        assert!(parsed.candidates.iter().any(|u| u.ends_with("/main/CLAUDE.md")));
        assert!(parsed.candidates.iter().any(|u| u.ends_with("/main/AGENTS.md")));
        assert!(parsed.candidates.iter().any(|u| u.ends_with("/main/README.md")));
        assert!(parsed.candidates.iter().any(|u| u.ends_with("/master/README.md")));
        assert!(build_github_candidate_urls("http://github.com/obra/superpowers").is_none());
        assert!(build_github_candidate_urls("https://github.com:8443/obra/superpowers").is_none());
        assert!(build_github_candidate_urls("https://github.com/obra/../secret").is_none());
    }

    #[test]
    fn infer_skill_category_maps_expected_domains() {
        assert_eq!(
            infer_skill_category("Using Superpowers", "Workflow rules", &[]),
            "Superpowers"
        );
        assert_eq!(
            infer_skill_category("Frontend Design", "UI polish", &["tailwind".to_string()]),
            "Design"
        );
        assert_eq!(
            infer_skill_category("Workers Best Practices", "Edge runtime", &["cloudflare".to_string()]),
            "Cloud & Framework"
        );
        assert_eq!(
            infer_skill_category("Technical SEO Audit", "Growth & CRO", &[]),
            "Marketing"
        );
        assert_eq!(
            infer_skill_category("MCP Server Builder", "Build agent tools", &[]),
            "AI & Agents"
        );
        assert_eq!(
            infer_skill_category("Obsidian Notes", "Knowledge base", &[]),
            "Global Stack"
        );
        assert_eq!(
            infer_skill_category("Real-World TDD", "Test driven rust", &[]),
            "Engineering"
        );
        assert_eq!(
            infer_skill_category("Random Utility", "Helper tool", &[]),
            "Custom"
        );
    }

    #[test]
    fn truncate_utf8_respects_multibyte_boundaries() {
        let text = "Xin chào thế giới 🚀 kiểm tra cắt chuỗi tiếng Việt";
        for max_bytes in [0, 1, 5, 6, 7, 19, 20, 21, 22, 100] {
            let truncated = truncate_utf8(text, max_bytes);
            assert!(truncated.len() <= max_bytes);
            assert!(std::str::from_utf8(truncated.as_bytes()).is_ok());
        }
    }
}
