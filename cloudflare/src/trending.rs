use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use worker::{Env, Fetch, Headers, Method, Request, RequestInit, Response};

use crate::auth::authenticate;
use crate::domain::{require_feature_permission, FeaturePermission};
use crate::error::AppError;
use crate::http::{d1_i64, d1_opt_str, d1_str, decode_uri_component, json_response, now_ms, now_secs, read_json_body};

pub const PINNED_DEFAULT_REPO: &str = "h4ckf0r0day/obscura";
const DEFAULT_PIN_NOTE: &str =
    "Featured #1 — The headless browser for AI agents and web scraping (Rust)";
const CACHE_TTL_MS: i64 = 15 * 60 * 1000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrendingRepoDto {
    pub rank: usize,
    pub full_name: String,
    pub name: String,
    pub owner: String,
    pub html_url: String,
    pub description: String,
    pub language: Option<String>,
    pub stars: u64,
    pub forks: u64,
    #[serde(default)]
    pub open_issues: u64,
    pub topics: Vec<String>,
    #[serde(default)]
    pub license: Option<String>,
    #[serde(default)]
    pub updated_at: Option<String>,
    #[serde(default)]
    pub pushed_at: Option<String>,
    pub pinned: bool,
    pub custom_note: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct TrendingPinRow {
    repo_full_name: String,
    #[serde(default)]
    custom_note: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    sort_order: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct GithubLicenseApi {
    #[serde(default)]
    spdx_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubRepoApi {
    full_name: String,
    name: String,
    owner: GithubOwnerApi,
    html_url: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    language: Option<String>,
    #[serde(default)]
    stargazers_count: u64,
    #[serde(default)]
    forks_count: u64,
    #[serde(default)]
    open_issues_count: u64,
    #[serde(default)]
    topics: Option<Vec<String>>,
    #[serde(default)]
    license: Option<GithubLicenseApi>,
    #[serde(default)]
    updated_at: Option<String>,
    #[serde(default)]
    pushed_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubOwnerApi {
    login: String,
}

#[derive(Debug, Deserialize)]
struct GithubSearchApi {
    #[serde(default)]
    total_count: u64,
    #[serde(default)]
    items: Vec<GithubRepoApi>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PinBody {
    #[serde(default)]
    repo_full_name: Option<String>,
    #[serde(default)]
    custom_note: Option<String>,
}

#[derive(Clone)]
struct CachedSearch {
    repos: Vec<TrendingRepoDto>,
    total_count: u64,
    exp: i64,
}

struct CachedRepo {
    repo: TrendingRepoDto,
    exp: i64,
}

#[derive(Default)]
struct TrendingCache {
    searches: HashMap<String, CachedSearch>,
    pins: HashMap<String, CachedRepo>,
}

thread_local! {
    static TRENDING_CACHE: RefCell<TrendingCache> = RefCell::new(TrendingCache::default());
}

fn clear_trending_cache() {
    TRENDING_CACHE.with(|c| {
        let mut cache = c.borrow_mut();
        cache.searches.clear();
        cache.pins.clear();
    });
}

fn fallback_obscura(custom_note: Option<String>) -> TrendingRepoDto {
    TrendingRepoDto {
        rank: 1,
        full_name: PINNED_DEFAULT_REPO.to_string(),
        name: "obscura".to_string(),
        owner: "h4ckf0r0day".to_string(),
        html_url: "https://github.com/h4ckf0r0day/obscura".to_string(),
        description: "The headless browser for AI agents and web scraping".to_string(),
        language: Some("Rust".to_string()),
        stars: 39191,
        forks: 3160,
        open_issues: 0,
        topics: vec![
            "antidetect".to_string(),
            "antidetect-browser".to_string(),
            "browser".to_string(),
            "browser-automation".to_string(),
            "cdp".to_string(),
            "headless".to_string(),
            "playwright".to_string(),
            "puppeteer".to_string(),
            "rust".to_string(),
        ],
        license: None,
        updated_at: None,
        pushed_at: None,
        pinned: true,
        custom_note: custom_note.or_else(|| Some(DEFAULT_PIN_NOTE.to_string())),
    }
}

fn map_github_repo(api: GithubRepoApi, pinned: bool, custom_note: Option<String>) -> TrendingRepoDto {
    let license = api
        .license
        .and_then(|l| l.spdx_id)
        .filter(|id| !id.is_empty() && id != "NOASSERTION");
    TrendingRepoDto {
        rank: 0,
        full_name: api.full_name,
        name: api.name,
        owner: api.owner.login,
        html_url: api.html_url,
        description: api.description.unwrap_or_default(),
        language: api.language,
        stars: api.stargazers_count,
        forks: api.forks_count,
        open_issues: api.open_issues_count,
        topics: api.topics.unwrap_or_default(),
        license,
        updated_at: api.updated_at,
        pushed_at: api.pushed_at,
        pinned,
        custom_note,
    }
}

pub fn validate_repo_full_name(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim().trim_matches('/');
    let mut parts = trimmed.split('/');
    let owner = parts.next().unwrap_or("");
    let repo = parts.next().unwrap_or("");
    if owner.is_empty() || repo.is_empty() || parts.next().is_some() {
        return Err(AppError::BadRequest(
            "repoFullName must be in 'owner/repo' format".to_string(),
        ));
    }
    let is_valid_seg = |s: &str| {
        s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    if !is_valid_seg(owner) || !is_valid_seg(repo) {
        return Err(AppError::BadRequest(
            "Invalid characters in owner/repo".to_string(),
        ));
    }
    Ok(format!("{owner}/{repo}"))
}

pub fn days_ago_ymd(now_unix_secs: i64, days: i64) -> String {
    let target_secs = now_unix_secs - days * 86_400;
    let z = target_secs.div_euclid(86_400) + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    format!("{year:04}-{m:02}-{d:02}")
}

pub fn merge_and_rank_trending(
    pinned: Vec<TrendingRepoDto>,
    search_results: Vec<TrendingRepoDto>,
) -> Vec<TrendingRepoDto> {
    let mut out: Vec<TrendingRepoDto> = Vec::with_capacity(pinned.len() + search_results.len());
    let mut seen: HashSet<String> = HashSet::new();

    // Ensure h4ckf0r0day/obscura is always rank #1
    if let Some(obscura) = pinned
        .iter()
        .find(|r| r.full_name.eq_ignore_ascii_case(PINNED_DEFAULT_REPO))
        .cloned()
    {
        seen.insert(obscura.full_name.to_lowercase());
        out.push(obscura);
    } else {
        let obs = fallback_obscura(None);
        seen.insert(obs.full_name.to_lowercase());
        out.push(obs);
    }

    for mut repo in pinned {
        let key = repo.full_name.to_lowercase();
        if seen.insert(key) {
            repo.pinned = true;
            out.push(repo);
        }
    }

    for mut repo in search_results {
        let key = repo.full_name.to_lowercase();
        if seen.insert(key) {
            repo.pinned = false;
            repo.custom_note = None;
            out.push(repo);
        }
    }

    for (idx, repo) in out.iter_mut().enumerate() {
        repo.rank = idx + 1;
    }

    out
}

fn github_token(env: &Env) -> Option<String> {
    env.secret("GITHUB_TOKEN")
        .or_else(|_| env.var("GITHUB_TOKEN"))
        .ok()
        .map(|s| s.to_string().trim().to_string())
        .filter(|s| !s.is_empty())
}

async fn github_get_json<T: serde::de::DeserializeOwned>(
    url: &str,
    token: Option<&str>,
) -> Option<T> {
    let headers = Headers::new();
    let _ = headers.set("User-Agent", "tool-note-cloudflare-worker");
    let _ = headers.set("Accept", "application/vnd.github+json");
    if let Some(tok) = token {
        let _ = headers.set("Authorization", &format!("Bearer {tok}"));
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
    serde_json::from_str::<T>(&text).ok()
}

async fn fetch_pinned_repo(
    full_name: &str,
    custom_note: Option<String>,
    token: Option<&str>,
) -> TrendingRepoDto {
    let key = full_name.to_lowercase();
    let now = now_ms();
    let cached = TRENDING_CACHE.with(|c| {
        c.borrow()
            .pins
            .get(&key)
            .filter(|entry| entry.exp > now)
            .map(|entry| entry.repo.clone())
    });
    if let Some(mut dto) = cached {
        dto.pinned = true;
        dto.custom_note = custom_note.or(dto.custom_note);
        return dto;
    }

    let url = format!("https://api.github.com/repos/{full_name}");
    if let Some(api) = github_get_json::<GithubRepoApi>(&url, token).await {
        let dto = map_github_repo(api, true, custom_note);
        TRENDING_CACHE.with(|c| {
            c.borrow_mut().pins.insert(
                key,
                CachedRepo {
                    repo: dto.clone(),
                    exp: now + CACHE_TTL_MS,
                },
            );
        });
        return dto;
    }

    if full_name.eq_ignore_ascii_case(PINNED_DEFAULT_REPO) {
        return fallback_obscura(custom_note);
    }

    let (owner, name) = full_name.split_once('/').unwrap_or(("", full_name));
    TrendingRepoDto {
        rank: 0,
        full_name: full_name.to_string(),
        name: name.to_string(),
        owner: owner.to_string(),
        html_url: format!("https://github.com/{full_name}"),
        description: custom_note.clone().unwrap_or_default(),
        language: None,
        stars: 0,
        forks: 0,
        open_issues: 0,
        topics: Vec::new(),
        license: None,
        updated_at: None,
        pushed_at: None,
        pinned: true,
        custom_note,
    }
}

#[derive(Debug, Clone)]
pub struct TrendingSearchParams {
    pub language: String,
    pub since: String,
    pub mode: String,
    pub sort: String,
    pub topic: String,
    pub query_text: String,
    pub min_stars: u64,
    pub exclude_forks: bool,
    pub limit: usize,
    pub page: usize,
    pub refresh: bool,
}

fn sanitize_language_qualifier(raw: &str) -> String {
    raw.trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '#' | '-' | '.'))
        .take(32)
        .collect()
}

fn sanitize_topic_qualifier(raw: &str) -> String {
    raw.trim()
        .trim_start_matches('#')
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(48)
        .collect()
}

fn sanitize_free_query(raw: &str) -> String {
    raw.trim()
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .filter(|c| *c != '"' && *c != '\\')
        .take(80)
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn build_trending_github_query(params: &TrendingSearchParams, now_unix_secs: i64) -> String {
    let mut parts: Vec<String> = Vec::new();

    let clean_q = sanitize_free_query(&params.query_text);
    let has_clean_q = !clean_q.is_empty();
    if has_clean_q {
        parts.push(clean_q);
    }

    let days_opt = match params.since.as_str() {
        "daily" => Some(1),
        "weekly" => Some(7),
        "monthly" => Some(30),
        "quarterly" => Some(90),
        "yearly" => Some(365),
        "all" => None,
        _ => Some(1),
    };

    if let Some(days) = days_opt {
        let since_date = days_ago_ymd(now_unix_secs, days);
        if params.mode == "pushed" {
            parts.push(format!("pushed:>{since_date}"));
        } else {
            parts.push(format!("created:>{since_date}"));
        }
    }

    let lang = sanitize_language_qualifier(&params.language);
    if !lang.is_empty() {
        parts.push(format!("language:{lang}"));
    }

    let topic = sanitize_topic_qualifier(&params.topic);
    let has_topic = !topic.is_empty();
    if has_topic {
        parts.push(format!("topic:{topic}"));
    }

    let effective_min_stars = if params.min_stars > 0 {
        params.min_stars
    } else if days_opt.is_none() && !has_clean_q && !has_topic {
        500
    } else if params.mode == "pushed" && params.min_stars == 0 {
        20
    } else {
        0
    };
    if effective_min_stars > 0 {
        parts.push(format!("stars:>={effective_min_stars}"));
    }

    if params.exclude_forks {
        parts.push("fork:false".to_string());
        parts.push("archived:false".to_string());
    }

    if parts.is_empty() {
        parts.push("stars:>=500".to_string());
    }

    parts.join(" ")
}

async fn fetch_trending_search(
    params: &TrendingSearchParams,
    token: Option<&str>,
) -> (Vec<TrendingRepoDto>, u64, bool) {
    let query = build_trending_github_query(params, now_secs());
    let cache_key = format!(
        "q={}|sort={}|limit={}|page={}",
        query.to_lowercase(),
        params.sort,
        params.limit,
        params.page
    );
    let now = now_ms();
    if !params.refresh {
        let cached = TRENDING_CACHE.with(|c| {
            c.borrow()
                .searches
                .get(&cache_key)
                .filter(|entry| entry.exp > now)
                .cloned()
        });
        if let Some(hit) = cached {
            return (hit.repos, hit.total_count, true);
        }
    }

    let encoded_q: String = url::form_urlencoded::byte_serialize(query.as_bytes()).collect();
    let url = format!(
        "https://api.github.com/search/repositories?q={encoded_q}&sort={}&order=desc&per_page={}&page={}",
        params.sort, params.limit, params.page
    );

    let parsed = github_get_json::<GithubSearchApi>(&url, token).await;
    let total_count = parsed.as_ref().map(|s| s.total_count).unwrap_or(0);
    let items = parsed.map(|s| s.items).unwrap_or_default();

    let repos: Vec<TrendingRepoDto> = items
        .into_iter()
        .map(|item| map_github_repo(item, false, None))
        .collect();

    if !repos.is_empty() {
        TRENDING_CACHE.with(|c| {
            c.borrow_mut().searches.insert(
                cache_key,
                CachedSearch {
                    repos: repos.clone(),
                    total_count,
                    exp: now + CACHE_TTL_MS,
                },
            );
        });
    }

    (repos, total_count, false)
}

pub async fn handle_trending_routes(
    req: &mut Request,
    env: &Env,
    pathname: &str,
) -> Result<Option<Response>, AppError> {
    let method = req.method();
    let db = env.d1("DB")?;

    if pathname == "/api/github/trending" && method == Method::Get {
        let user = authenticate(req, env, false, true, false).await?;
        require_feature_permission(&user, FeaturePermission::GithubTrending)?;

        let url = req.url()?;
        let mut language = String::new();
        let mut since = "daily".to_string();
        let mut mode = "created".to_string();
        let mut sort = "stars".to_string();
        let mut topic = String::new();
        let mut query_text = String::new();
        let mut min_stars: u64 = 0;
        let mut exclude_forks = true;
        let mut limit: usize = 60;
        let mut page: usize = 1;
        let mut refresh = false;

        for (k, v) in url.query_pairs() {
            match k.as_ref() {
                "language" => language = v.trim().to_string(),
                "since" => {
                    since = match v.trim().to_lowercase().as_str() {
                        "weekly" => "weekly",
                        "monthly" => "monthly",
                        "quarterly" => "quarterly",
                        "yearly" => "yearly",
                        "all" => "all",
                        _ => "daily",
                    }
                    .to_string();
                }
                "mode" => {
                    mode = if v.trim().eq_ignore_ascii_case("pushed") {
                        "pushed".to_string()
                    } else {
                        "created".to_string()
                    };
                }
                "sort" => {
                    sort = match v.trim().to_lowercase().as_str() {
                        "forks" => "forks",
                        "updated" => "updated",
                        "help-wanted-issues" => "help-wanted-issues",
                        _ => "stars",
                    }
                    .to_string();
                }
                "topic" => topic = v.trim().to_string(),
                "q" => query_text = v.trim().to_string(),
                "minStars" | "min_stars" => {
                    min_stars = v.trim().parse::<u64>().unwrap_or(0).min(500_000);
                }
                "excludeForks" => {
                    exclude_forks = !matches!(v.trim(), "0" | "false");
                }
                "limit" | "per_page" => {
                    limit = v.trim().parse::<usize>().unwrap_or(60).clamp(10, 100);
                }
                "page" => {
                    page = v.trim().parse::<usize>().unwrap_or(1).clamp(1, 10);
                }
                "refresh" => {
                    refresh = matches!(v.trim(), "1" | "true");
                }
                _ => {}
            }
        }

        let search_params = TrendingSearchParams {
            language: language.clone(),
            since: since.clone(),
            mode: mode.clone(),
            sort: sort.clone(),
            topic: topic.clone(),
            query_text: query_text.clone(),
            min_stars,
            exclude_forks,
            limit,
            page,
            refresh,
        };

        let token = github_token(env);
        let (mut search_dtos, total_count, was_cached) =
            fetch_trending_search(&search_params, token.as_deref()).await;

        let repos = if page == 1 {
            let pin_rows = db
                .prepare(
                    "SELECT repo_full_name, custom_note, sort_order
                     FROM trending_pins
                     ORDER BY CASE WHEN LOWER(repo_full_name) = 'h4ckf0r0day/obscura' THEN -1 ELSE sort_order END ASC, created_at ASC",
                )
                .all()
                .await?
                .results::<TrendingPinRow>()?;

            let mut pin_entries: Vec<(String, Option<String>)> = pin_rows
                .into_iter()
                .map(|r| (r.repo_full_name, r.custom_note))
                .collect();

            if !pin_entries
                .iter()
                .any(|(name, _)| name.eq_ignore_ascii_case(PINNED_DEFAULT_REPO))
            {
                pin_entries.insert(
                    0,
                    (
                        PINNED_DEFAULT_REPO.to_string(),
                        Some(DEFAULT_PIN_NOTE.to_string()),
                    ),
                );
            }

            let pinned_dtos = futures_util::future::join_all(
                pin_entries
                    .iter()
                    .map(|(full_name, note)| fetch_pinned_repo(full_name, note.clone(), token.as_deref())),
            )
            .await;
            merge_and_rank_trending(pinned_dtos, search_dtos)
        } else {
            let rank_offset = (page - 1) * limit;
            for (idx, repo) in search_dtos.iter_mut().enumerate() {
                repo.rank = rank_offset + idx + 1;
            }
            search_dtos
        };

        let max_accessible = total_count.min(1000) as usize;
        let has_more = page < 10 && (page * limit) < max_accessible;

        return Ok(Some(json_response(
            &serde_json::json!({
                "repos": repos,
                "since": since,
                "mode": mode,
                "sort": sort,
                "language": language,
                "topic": topic,
                "q": query_text,
                "minStars": min_stars,
                "page": page,
                "limit": limit,
                "totalCount": total_count,
                "hasMore": has_more,
                "cached": was_cached,
                "updatedAt": now_ms(),
            }),
            200,
        )?));
    }

    if pathname == "/api/github/trending/pins" && method == Method::Post {
        let admin = authenticate(req, env, false, true, true).await?;
        let body: PinBody = read_json_body(req).await?;
        let raw_name = body.repo_full_name.unwrap_or_default();
        let full_name = validate_repo_full_name(&raw_name)?;
        let custom_note = body
            .custom_note
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let now = now_ms();
        let sort_order: i64 = if full_name.eq_ignore_ascii_case(PINNED_DEFAULT_REPO) {
            0
        } else {
            10
        };

        db.prepare(
            "INSERT INTO trending_pins (repo_full_name, custom_note, sort_order, created_by, created_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(repo_full_name) DO UPDATE SET custom_note = excluded.custom_note",
        )
        .bind(&[
            d1_str(&full_name),
            d1_opt_str(custom_note.as_deref()),
            d1_i64(sort_order),
            d1_str(&admin.uid),
            d1_i64(now),
        ])?
        .run()
        .await?;

        clear_trending_cache();
        return Ok(Some(json_response(
            &serde_json::json!({
                "ok": true,
                "pin": {
                    "repoFullName": full_name,
                    "customNote": custom_note,
                    "sortOrder": sort_order,
                    "createdBy": admin.uid,
                    "createdAt": now,
                }
            }),
            201,
        )?));
    }

    if let Some(rest) = pathname.strip_prefix("/api/github/trending/pins/") {
        if method == Method::Delete {
            authenticate(req, env, false, true, true).await?;
            let parts: Vec<&str> = rest.split('/').collect();
            if parts.len() != 2 || parts[0].is_empty() || parts[1].is_empty() {
                return Err(AppError::BadRequest(
                    "Expected /api/github/trending/pins/:owner/:repo".to_string(),
                ));
            }
            let owner = decode_uri_component(parts[0]);
            let repo = decode_uri_component(parts[1]);
            let full_name = validate_repo_full_name(&format!("{owner}/{repo}"))?;

            if full_name.eq_ignore_ascii_case(PINNED_DEFAULT_REPO) {
                return Err(AppError::BadRequest(
                    "Cannot remove default featured repository h4ckf0r0day/obscura".to_string(),
                ));
            }

            db.prepare("DELETE FROM trending_pins WHERE LOWER(repo_full_name) = LOWER(?)")
                .bind(&[d1_str(&full_name)])?
                .run()
                .await?;

            clear_trending_cache();
            return Ok(Some(json_response(
                &serde_json::json!({
                    "ok": true,
                    "repoFullName": full_name,
                }),
                200,
            )?));
        }
    }

    let _ = Value::Null;
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_repo(full_name: &str, stars: u64, pinned: bool) -> TrendingRepoDto {
        let (owner, name) = full_name.split_once('/').unwrap();
        TrendingRepoDto {
            rank: 0,
            full_name: full_name.to_string(),
            name: name.to_string(),
            owner: owner.to_string(),
            html_url: format!("https://github.com/{full_name}"),
            description: String::new(),
            language: Some("Rust".to_string()),
            stars,
            forks: 10,
            open_issues: 0,
            topics: vec![],
            license: None,
            updated_at: None,
            pushed_at: None,
            pinned,
            custom_note: None,
        }
    }

    #[test]
    fn build_trending_github_query_sanitizes_and_supports_all_filters() {
        let p = TrendingSearchParams {
            language: "Java; DROP".to_string(),
            since: "monthly".to_string(),
            mode: "pushed".to_string(),
            sort: "stars".to_string(),
            topic: "#Spring-Boot!".to_string(),
            query_text: "outbox \"injection\"\n\rtest".to_string(),
            min_stars: 250,
            exclude_forks: true,
            limit: 60,
            page: 1,
            refresh: false,
        };
        let q = build_trending_github_query(&p, 1_709_294_400);
        assert_eq!(
            q,
            "outbox injection test pushed:>2024-01-31 language:JavaDROP topic:spring-boot stars:>=250 fork:false archived:false"
        );

        let all_time = TrendingSearchParams {
            language: String::new(),
            since: "all".to_string(),
            mode: "created".to_string(),
            sort: "stars".to_string(),
            topic: String::new(),
            query_text: String::new(),
            min_stars: 0,
            exclude_forks: true,
            limit: 100,
            page: 2,
            refresh: false,
        };
        assert_eq!(
            build_trending_github_query(&all_time, 1_709_294_400),
            "stars:>=500 fork:false archived:false"
        );
    }

    #[test]
    fn trending_pin_dedup_and_ordering_keeps_obscura_first() {
        let pinned = vec![
            mk_repo("someuser/custom-pin", 500, true),
            mk_repo("h4ckf0r0day/obscura", 39191, true),
        ];
        let search = vec![
            mk_repo("H4CKF0R0DAY/OBSCURA", 39191, false),
            mk_repo("astral-sh/uv", 50000, false),
            mk_repo("someuser/custom-pin", 500, false),
            mk_repo("rust-lang/rust", 100000, false),
        ];

        let ranked = merge_and_rank_trending(pinned, search);
        let names: Vec<&str> = ranked.iter().map(|r| r.full_name.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "h4ckf0r0day/obscura",
                "someuser/custom-pin",
                "astral-sh/uv",
                "rust-lang/rust",
            ]
        );
        assert_eq!(ranked[0].rank, 1);
        assert!(ranked[0].pinned);
        assert_eq!(ranked[1].rank, 2);
        assert!(ranked[1].pinned);
        assert_eq!(ranked[2].rank, 3);
        assert!(!ranked[2].pinned);
        assert_eq!(ranked[3].rank, 4);
        assert!(!ranked[3].pinned);
    }

    #[test]
    fn trending_injects_obscura_even_when_pins_empty() {
        let ranked = merge_and_rank_trending(vec![], vec![mk_repo("foo/bar", 100, false)]);
        assert_eq!(ranked.len(), 2);
        assert_eq!(ranked[0].full_name, "h4ckf0r0day/obscura");
        assert_eq!(ranked[0].rank, 1);
        assert!(ranked[0].pinned);
        assert_eq!(ranked[1].full_name, "foo/bar");
        assert_eq!(ranked[1].rank, 2);
    }

    #[test]
    fn validate_repo_full_name_accepts_valid_and_rejects_bad() {
        assert_eq!(
            validate_repo_full_name(" h4ckf0r0day/obscura ").unwrap(),
            "h4ckf0r0day/obscura"
        );
        assert!(validate_repo_full_name("onlyone").is_err());
        assert!(validate_repo_full_name("a/b/c").is_err());
        assert!(validate_repo_full_name("a /b").is_err());
    }

    #[test]
    fn days_ago_ymd_formats_correctly() {
        // 2024-03-01 12:00:00 UTC = 1709294400
        assert_eq!(days_ago_ymd(1_709_294_400, 1), "2024-02-29");
        assert_eq!(days_ago_ymd(1_709_294_400, 7), "2024-02-23");
    }
}
