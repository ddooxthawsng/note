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
    pub topics: Vec<String>,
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
    topics: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct GithubOwnerApi {
    login: String,
}

#[derive(Debug, Deserialize)]
struct GithubSearchApi {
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

struct CachedSearch {
    repos: Vec<TrendingRepoDto>,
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
        pinned: true,
        custom_note: custom_note.or_else(|| Some(DEFAULT_PIN_NOTE.to_string())),
    }
}

fn map_github_repo(api: GithubRepoApi, pinned: bool, custom_note: Option<String>) -> TrendingRepoDto {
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
        topics: api.topics.unwrap_or_default(),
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
        topics: Vec::new(),
        pinned: true,
        custom_note,
    }
}

async fn fetch_trending_search(
    language: &str,
    since: &str,
    token: Option<&str>,
) -> Vec<TrendingRepoDto> {
    let cache_key = format!("{}:{}", language.to_lowercase(), since);
    let now = now_ms();
    let cached = TRENDING_CACHE.with(|c| {
        c.borrow()
            .searches
            .get(&cache_key)
            .filter(|entry| entry.exp > now)
            .map(|entry| entry.repos.clone())
    });
    if let Some(repos) = cached {
        return repos;
    }

    let days = match since {
        "weekly" => 7,
        "monthly" => 30,
        _ => 1,
    };
    let since_date = days_ago_ymd(now_secs(), days);
    let mut query = format!("created:>{since_date}");
    if !language.is_empty() {
        query.push_str(&format!(" language:{language}"));
    }
    let encoded_q: String = url::form_urlencoded::byte_serialize(query.as_bytes()).collect();
    let url = format!(
        "https://api.github.com/search/repositories?q={encoded_q}&sort=stars&order=desc&per_page=25"
    );

    let items = github_get_json::<GithubSearchApi>(&url, token)
        .await
        .map(|s| s.items)
        .unwrap_or_default();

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
                    exp: now + CACHE_TTL_MS,
                },
            );
        });
    }

    repos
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
        let language = url
            .query_pairs()
            .find(|(k, _)| k == "language")
            .map(|(_, v)| v.trim().to_string())
            .unwrap_or_default();
        let since = match url
            .query_pairs()
            .find(|(k, _)| k == "since")
            .map(|(_, v)| v.trim().to_lowercase())
            .as_deref()
        {
            Some("weekly") => "weekly",
            Some("monthly") => "monthly",
            _ => "daily",
        };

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

        let token = github_token(env);
        let mut pinned_dtos = Vec::with_capacity(pin_entries.len());
        for (full_name, note) in pin_entries {
            pinned_dtos.push(fetch_pinned_repo(&full_name, note, token.as_deref()).await);
        }

        let search_dtos = fetch_trending_search(&language, since, token.as_deref()).await;
        let repos = merge_and_rank_trending(pinned_dtos, search_dtos);

        return Ok(Some(json_response(
            &serde_json::json!({
                "repos": repos,
                "since": since,
                "language": language,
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
            topics: vec![],
            pinned,
            custom_note: None,
        }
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
