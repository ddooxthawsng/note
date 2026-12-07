use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::io::{Cursor, Write};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ParsedGithubSkill {
    pub owner: String,
    pub repo: String,
    pub branch: String,
    pub subpath: String,
    pub slug: String,
    pub raw_skill_md_url: String,
    pub repo_url: String,
}

#[derive(Debug, Clone, Serialize)]
struct ParseError {
    error: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StackSkillInput {
    pub slug: String,
    pub name: String,
    pub repo_url: String,
    #[serde(default)]
    pub skill_md_url: Option<String>,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub cached_skill_md: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateStackOptions {
    #[serde(default = "default_project_name")]
    pub project_name: String,
    #[serde(default = "default_true")]
    pub include_system_prompt: bool,
    #[serde(default = "default_true")]
    pub include_docs: bool,
    #[serde(default = "default_true")]
    pub include_scripts: bool,
    #[serde(default)]
    pub embed_skill_files: bool,
    #[serde(default)]
    pub skills: Vec<StackSkillInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GeneratedFile {
    pub path: String,
    pub content: String,
}

fn default_project_name() -> String {
    "project-template".to_string()
}

fn default_true() -> bool {
    true
}

fn error_json(msg: &str) -> String {
    serde_json::to_string(&ParseError {
        error: msg.to_string(),
    })
    .unwrap_or_else(|_| r#"{"error":"Serialization failed"}"#.to_string())
}

fn sanitize_slug(raw: &str, fallback: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut prev_dash = false;
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if (ch == '-' || ch == ' ' || ch == '.') && !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        let fb = fallback
            .trim()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect::<String>()
            .to_ascii_lowercase();
        if fb.is_empty() {
            "skill".to_string()
        } else {
            fb
        }
    } else {
        out
    }
}

fn is_valid_github_segment(seg: &str) -> bool {
    !seg.is_empty()
        && seg != "."
        && seg != ".."
        && !seg.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// Parses a GitHub repository/tree/blob URL into normalized skill metadata JSON.
pub fn parse_github_skill_url(url: &str) -> String {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return error_json("GitHub URL is required");
    }

    let without_scheme = if let Some(rest) = trimmed.strip_prefix("https://") {
        rest
    } else if let Some(rest) = trimmed.strip_prefix("http://") {
        rest
    } else {
        return error_json("URL must start with https:// or http://");
    };

    let without_frag = without_scheme.split('#').next().unwrap_or("");
    let without_query = without_frag.split('?').next().unwrap_or("");
    let mut parts = without_query.split('/');
    let host = parts.next().unwrap_or("").to_ascii_lowercase();
    if host != "github.com" && host != "www.github.com" {
        return error_json("URL host must be github.com");
    }

    let segments: Vec<&str> = parts.filter(|s| !s.is_empty()).collect();
    if segments.len() < 2 {
        return error_json("GitHub URL must include owner and repository");
    }

    let owner = segments[0];
    let raw_repo = segments[1].strip_suffix(".git").unwrap_or(segments[1]);
    if !is_valid_github_segment(owner) || !is_valid_github_segment(raw_repo) {
        return error_json("Invalid GitHub owner or repository name");
    }

    let mut branch = "main".to_string();
    let mut subpath_segments: Vec<&str> = Vec::new();
    let mut explicit_md_file: Option<&str> = None;

    if segments.len() > 2 {
        let kind = segments[2];
        if kind != "tree" && kind != "blob" {
            return error_json("Unsupported GitHub URL path; expected repository root, /tree/, or /blob/");
        }
        if segments.len() < 4 || !is_valid_github_segment(segments[3]) {
            return error_json("GitHub /tree/ or /blob/ URL must specify a branch");
        }
        branch = segments[3].to_string();

        let rest = &segments[4..];
        for seg in rest {
            if !is_valid_github_segment(seg) {
                return error_json("Invalid path segment in GitHub URL");
            }
        }

        if kind == "blob" && !rest.is_empty() {
            let last = rest[rest.len() - 1];
            if last.eq_ignore_ascii_case("SKILL.md") {
                subpath_segments.extend_from_slice(&rest[..rest.len() - 1]);
            } else if last.to_ascii_lowercase().ends_with(".md") {
                subpath_segments.extend_from_slice(&rest[..rest.len() - 1]);
                explicit_md_file = Some(last);
            } else {
                subpath_segments.extend_from_slice(rest);
            }
        } else {
            subpath_segments.extend_from_slice(rest);
        }
    }

    let subpath = subpath_segments.join("/");
    let slug_source = subpath_segments.last().copied().unwrap_or(raw_repo);
    let slug = sanitize_slug(slug_source, raw_repo);
    let repo_url = format!("https://github.com/{}/{}", owner, raw_repo);

    let md_file = explicit_md_file.unwrap_or("SKILL.md");
    let raw_skill_md_url = if subpath.is_empty() {
        format!(
            "https://raw.githubusercontent.com/{}/{}/{}/{}",
            owner, raw_repo, branch, md_file
        )
    } else {
        format!(
            "https://raw.githubusercontent.com/{}/{}/{}/{}/{}",
            owner, raw_repo, branch, subpath, md_file
        )
    };

    let parsed = ParsedGithubSkill {
        owner: owner.to_string(),
        repo: raw_repo.to_string(),
        branch,
        subpath,
        slug,
        raw_skill_md_url,
        repo_url,
    };

    serde_json::to_string(&parsed).unwrap_or_else(|e| error_json(&e.to_string()))
}

/// Validates and normalizes a ZIP/archive relative path.
pub fn sanitize_relative_path(path: &str) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Path cannot be empty".to_string());
    }
    if trimmed.contains('\0') || trimmed.chars().any(char::is_control) {
        return Err("Path contains invalid control characters".to_string());
    }
    if trimmed.contains('\\') {
        return Err("Path must use forward slashes only".to_string());
    }
    if trimmed.starts_with('/') {
        return Err("Leading slash is not allowed".to_string());
    }
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err("Windows drive prefixes are not allowed".to_string());
    }
    if trimmed.contains("//") {
        return Err("Duplicate slashes are not allowed".to_string());
    }

    let mut clean_segments = Vec::new();
    for seg in trimmed.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err("Path contains invalid segment".to_string());
        }
        clean_segments.push(seg);
    }

    Ok(clean_segments.join("/"))
}

fn sanitize_single_line_text(input: &str) -> String {
    input
        .replace(['\r', '\n'], " ")
        .trim()
        .to_string()
}

fn escape_ps_single_quoted(input: &str) -> String {
    input.replace('\'', "''")
}

fn escape_sh_double_quoted(input: &str) -> String {
    input
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('$', "\\$")
        .replace('`', "\\`")
}

fn render_system_prompt(opts: &GenerateStackOptions) -> String {
    let mut out = String::from(
        "# GLOBAL AGENT DEFAULTS (AUTO-ACTIVE)

## 1. Communication & Code Discipline (Caveman Full + Ponytail Full)
- **Caveman Mode = FULL (Always Active):** Ultra-terse, direct prose in user's language. Drop filler, greetings, pleasantries, and obvious explanations. Keep code, file paths, commands, error logs, API names, and numbers 100% verbatim. Never drop negations (`not`, `never`, `no`, `only`, `except`). Auto-switch to normal clarity for destructive commands (`rm -rf`, `DROP TABLE`), security warnings, complex steps where fragment order risks ambiguity, or when user says `\"normal mode\"`, `\"stop caveman\"`, or `\"giải thích rõ\"`.
- **Ponytail Mode = FULL (Always Active):** Minimalist senior engineer inside agreed conventions. Trace affected call paths before editing. Reuse existing utilities, helpers, and dependencies instead of adding new dependencies or unrequested abstractions (no single-implementation interfaces, unused scaffolding, or speculative wrappers). Never cut trust-boundary validation, error handling, security, accessibility, or explicit user requirements. Add 1 focused test for risky logic (branches, loops, parsers, security, money). End code replies with a 1-line note on skipped checks or residual risks.
- **CLI Proxy (Always Default Global):** Prefix verbose CLI commands (`git`, `mvn`, `docker`, `pnpm`, test runners) with `rtk` when `rtk` is available.

## 2. Auto-Ensure Global Stack & Document Reading (Zero-Prompt Default)
- Treat `rtk`, `Caveman Full`, `Ponytail Full`, and `markitdown` as **always-on global defaults**—no activation phrase or manual toggle required.
- **Document Ingestion (`markitdown` First):** Whenever reading non-plain-text documents (`.pdf`, `.docx`, `.pptx`, `.xlsx`, `.html`, `.epub`, images/audio with OCR/transcript), convert them to clean Markdown using `markitdown` (`markitdown <file>`) first instead of dumping raw binary/XML or heavy multi-step parsing.
- **Missing Tool Bootstrap:** When entering a workspace or running a tool if any required tool/skill (`rtk`, `markitdown`, `caveman`, `ponytail`, `codegraph`, `obsidian-skills`) is missing or uninitialized, consult `[[tooling-and-setup]]` (`docs/wiki/tooling-and-setup.md`) and run/propose the exact installation command from its repository source.

## 3. Self-Tooling Rule (Automate Repeated Tasks — 3-Strike Rule)
- **Detect Repetition:** When the same deterministic multi-step operation, parser, formatter, check, or project workflow is performed **2+ times** (or clearly recurring), STOP repeating manual LLM steps.
- **Promote to Reusable Tool/Skill:** Extract the deterministic part into a lightweight script under `scripts/` (`.ps1` / `.sh` / `.py`) OR a reusable skill (`SKILL.md` in `.agents/skills/<name>/` or global skills), register it in `docs/wiki/runbook.md` (or `docs/00-Index.md`), and invoke that script/skill in future turns to save tokens and prevent drift.

## 4. Code Exploration (CodeGraph First)
- If `.codegraph/` exists in the workspace, query CodeGraph MCP tools first to trace symbols, call paths, and blast radius before crawling files with `grep`/`glob`. If missing and a `codegraph` CLI/binary is installed, initialize it only when needed for non-trivial multi-file tracing.

## 5. Planning & Knowledge Base (`docs/` Obsidian Vault)
- **Anti Re-Init:** If `docs/00-Index.md` exists, read it first and follow existing conventions and `[[wikilinks]]`. Never re-initialize or overwrite an existing `docs/00-Index.md` or `docs/wiki/` unless explicitly asked or adding a newly agreed module rule.
- **Convention Gate:** If `docs/00-Index.md` does not exist yet, propose and confirm the agreed folder structure, layering, naming, and Ponytail boundaries first, then initialize `docs/00-Index.md` and `docs/wiki/` before writing code.
- **Plan Output:** Never dump long plans in chat. Write directly to `docs/plans/YYYY-MM-DD-<slug>.md` with valid YAML frontmatter (`status: draft`, `module`, `tags`) and `[[wikilinks]]` to related docs.
- **Auto-use obsidian-skills:**
  - `obsidian-markdown`: Use for notes, callouts, properties, and `[[wikilinks]]`.
  - `json-canvas`: Update `docs/architecture/*.canvas` only on architectural, major API, or container topology changes (skip on minor bugfixes).
  - `obsidian-bases`: Update `docs/Task-Board.base` when creating/completing plan tasks.
  - `defuddle`: Strip HTML clutter before ingesting external web docs.",
    );

    if !opts.skills.is_empty() {
        out.push_str("\n\n## 6. Selected Project Skills\n");
        for skill in &opts.skills {
            let slug = sanitize_slug(&skill.slug, &skill.name);
            let name = sanitize_single_line_text(&skill.name);
            let category = if skill.category.trim().is_empty() {
                "general".to_string()
            } else {
                sanitize_single_line_text(&skill.category)
            };
            let desc = if skill.description.trim().is_empty() {
                "Configured project skill.".to_string()
            } else {
                sanitize_single_line_text(&skill.description)
            };
            out.push_str(&format!(
                "- **{}** (`{}` · {}): {} — Repo: {}",
                name, slug, category, desc, skill.repo_url
            ));
            if opts.embed_skill_files {
                out.push_str(&format!(" (`SKILL.md`: `.agents/skills/{}/SKILL.md`)", slug));
            } else if let Some(md_url) = &skill.skill_md_url {
                if !md_url.trim().is_empty() {
                    out.push_str(&format!(" (`SKILL.md`: {})", md_url.trim()));
                }
            }
            out.push('\n');
        }
    }

    out
}

fn render_index_md(opts: &GenerateStackOptions, project_name: &str) -> String {
    let mut out = format!(
        "---
status: active
project: {project_name}
updated: 2026-12-05
---

# Project Index & Agent Rules

## 1. Session Bootstrap Rule (Anti Re-Init)
- **Do NOT re-initialize or re-scaffold** project structure, conventions, or wiki files that already exist here.
- Read `docs/00-Index.md` first. Open only the specific `[[wikilinks]]` below that match the current task.
- If a rule or convention is missing for a new module, append it to `[[conventions]]` and update the relevant `[[wikilinks]]` before writing code—never overwrite existing agreements silently.

## 2. Ponytail & Self-Tooling Rules
- **Respect structure, skip boilerplate:** Follow folder placement and naming rules below, but **do not** generate empty folders, unused interfaces/wrappers, speculative abstractions, or extra dependencies unless needed right now.
- **Reuse before creating:** Check existing helpers, scripts in `scripts/`, DTOs, configs, and test utilities before adding new ones.
- **Document reading:** Convert `.pdf`, `.docx`, `.xlsx`, `.pptx`, `.html` via `markitdown` before ingesting into context.
- **Automate repeated tasks:** If a deterministic task repeats 2+ times, extract it into `scripts/` or a `SKILL.md` and log it in `[[runbook]]`.
- **No silent shortcut on risk:** Keep validation at trust boundaries, error handling, security, and 1 focused test for risky logic (branches, loops, parsers, security, money).

## 3. Repository Structure (Agreed Skeleton)
- `<src-root>/` — Source code (keep modules flat/pragmatic; avoid deep empty package trees).
- `<test-root>/` — Unit & integration tests matching source paths.
- `scripts/` — Reusable local automation scripts (zero-token deterministic execution).
- `docs/wiki/` — Persistent project knowledge base (no raw code dumps).
- `docs/plans/` — Task plans (`YYYY-MM-DD-<slug>.md`).
- `docs/architecture/` — System/topology diagrams (`*.canvas`) when architecture changes.

## 4. Wiki Map
- [[conventions]] — Naming, layering, code style, testing, and Ponytail boundaries.
- [[architecture]] — Core modules, data flows, external integrations, and boundaries.
- [[adr-log]] — Architectural decisions and *why* behind non-obvious choices.
- [[runbook]] — Build, test, run, deployment commands, reusable scripts, and known gotchas.
- [[tooling-and-setup]] — RTK, MarkItDown, Caveman Full, Ponytail Full, CodeGraph, Obsidian Skills & selected project skills."
    );

    if !opts.skills.is_empty() {
        out.push_str("\n\n## 5. Selected Skills\n");
        for skill in &opts.skills {
            let slug = sanitize_slug(&skill.slug, &skill.name);
            let name = sanitize_single_line_text(&skill.name);
            let desc = sanitize_single_line_text(&skill.description);
            if opts.embed_skill_files {
                out.push_str(&format!(
                    "- **{}** (`{}`) — {} ([SKILL.md](../.agents/skills/{}/SKILL.md) · [Repo]({}))\n",
                    name, slug, desc, slug, skill.repo_url
                ));
            } else {
                out.push_str(&format!(
                    "- **{}** (`{}`) — {} ([Repo]({}))\n",
                    name, slug, desc, skill.repo_url
                ));
            }
        }
    }

    out
}

fn render_adr_log() -> String {
    "---
status: active
tags: [adr, decisions]
---

# Architecture Decision Log

## ADR-001: Always-On Global Stack (RTK + MarkItDown + Caveman Full + Ponytail Full) & Docs Wiki
- **Status:** Accepted
- **Context:** Repeated re-initialization across sessions, raw document/log dumps, and repetitive manual agent steps waste tokens and cause convention drift.
- **Decision:** Keep `rtk`, `markitdown`, `Caveman Full`, and `Ponytail Full` active globally by default; query CodeGraph when `.codegraph/` exists; promote repeated deterministic tasks into `scripts/` or `SKILL.md`; store persistent rules in `docs/00-Index.md` + `docs/wiki/`.
- **Consequences:** Lower token burn and deterministic execution; requires `[[tooling-and-setup]]` auto-check on fresh environments."
        .to_string()
}

fn render_architecture() -> String {
    "---
status: active
tags: [architecture]
---

# Architecture Overview

- **System type:** `<ví dụ: REST API / CLI / Web App / Worker>`
- **Core modules:**
  - `<module-a>`: `<trách nhiệm chính>`
  - `<module-b>`: `<trách nhiệm chính>`
- **Key data flow:** `<entry point> -> <processing> -> <storage/external>`
- **External dependencies:** `<DB, message broker, third-party APIs>`"
        .to_string()
}

fn render_conventions() -> String {
    "---
status: active
tags: [conventions, ponytail]
---

# Conventions & Ponytail Guardrails

## Naming & Placement
- Files/classes/modules: `<kebab-case|PascalCase>` — `<ví dụ thực tế của dự án>`.
- Tests: `<tên-file-test>` đặt tại `<đường-dẫn-test>`.

## Layering & Ponytail Limits
- Layer order: `<ví dụ: Controller/Handler -> Service -> Repository/Client>`.
- **Allowed:** Direct concrete classes/functions, shared utilities when reused in 2+ places, explicit domain/API types.
- **Forbidden unless explicitly required:** Single-implementation `IXxx` interfaces, abstract base classes, factories/builders for simple objects, unused config flags, or speculative multi-tenant/plugin hooks."
        .to_string()
}

fn render_runbook(opts: &GenerateStackOptions) -> String {
    let mut out = String::from(
        "---
status: active
tags: [runbook, ops]
---

# Runbook, Reusable Scripts & Gotchas

- **Install / Build:** `<lệnh build>`
- **Run tests:** `<lệnh test>`
- **Run local / container:** `<lệnh chạy>`
- **Reusable Scripts (`scripts/`):**
  - `scripts/ensure-global-stack.ps1` / `.sh` — Verify/install global CLI tools (`rtk`, `codegraph`, `markitdown`, `obsidian-skills`) and configured project skills.
- **Known gotchas:** `<ghi nhanh các lỗi môi trường/build đã gặp để các phiên sau không mò lại>`",
    );

    if !opts.skills.is_empty() {
        out.push_str("\n\n## Sync Selected Skills\n");
        for skill in &opts.skills {
            let slug = sanitize_slug(&skill.slug, &skill.name);
            out.push_str(&format!(
                "- `{}`: `npx skills add {} --yes`\n",
                slug, skill.repo_url
            ));
        }
    }

    out
}

fn render_tooling_and_setup(opts: &GenerateStackOptions) -> String {
    let mut out = String::from(
        "---
status: active
tags: [tooling, rtk, markitdown, caveman, ponytail, codegraph, obsidian]
---

# Tooling & Auto-Setup Guide (Global Defaults)

This page documents the upstream repositories, default global behavior (`rtk`, `markitdown`, `Caveman Full`, `Ponytail Full`), and commands to check/install missing tools automatically when entering a new machine or environment.

## Upstream Repositories
- **RTK (Rust Token Killer):** https://github.com/rtk-ai/rtk
- **MarkItDown (Microsoft):** https://github.com/microsoft/markitdown
- **Caveman:** https://github.com/JuliusBrussee/caveman
- **Ponytail:** https://github.com/DietrichGebert/ponytail
- **CodeGraph:** https://github.com/colbymchenry/codegraph
- **Obsidian Skills:** https://github.com/obsidianmd/obsidian-skills

---

## 1. RTK (Rust Token Killer) — CLI Output Compressor
- **Role:** Filters and compresses verbose terminal output (`git`, `mvn`, `docker`, test runners, build logs) before it enters the agent context.
- **Global Default:** Always prefix verbose CLI commands with `rtk` when installed; check savings via `rtk gain`.
- **Check & Install if missing:**
  ```bash
  command -v rtk >/dev/null 2>&1 || cargo install --git https://github.com/rtk-ai/rtk
  ```
  *(Windows: `where rtk || cargo install --git https://github.com/rtk-ai/rtk`)*

---

## 2. MarkItDown — Universal Document-to-Markdown Reader
- **Source Repo:** https://github.com/microsoft/markitdown
- **Role:** Converts `.pdf`, `.docx`, `.pptx`, `.xlsx`, `.html`, `.epub`, and supported media into clean Markdown for low-token, structured reading.
- **Global Default:** Use `markitdown <path-to-file>` (or `markitdown <path> -o <out.md>`) whenever reading binary/office/PDF documents instead of ad-hoc scripts.
- **Check & Install if missing:**
  ```bash
  command -v markitdown >/dev/null 2>&1 || pip install \"markitdown[all]\"
  ```
  *(Windows: `where markitdown || pip install \"markitdown[all]\"`; use `pip install markitdown` for minimal core without optional audio/OCR extras.)*

---

## 3. Caveman Mode (FULL) — Terse Communication Default
- **Source Repo:** https://github.com/JuliusBrussee/caveman
- **Global Default:** Always active (`Caveman Full`) across sessions without needing a manual trigger; preserves code, paths, commands, errors, numbers, and negations verbatim, with automatic clarity fallback on destructive/security/clarification cases or explicit override (`\"normal mode\"`, `\"giải thích rõ\"`).
- **Auto-ensure if missing:** Ensure the global system prompt / agent rule file contains the `Caveman Mode = FULL` block and/or clone skill assets from `https://github.com/JuliusBrussee/caveman`:
  ```bash
  git clone https://github.com/JuliusBrussee/caveman.git /tmp/caveman
  ```

---

## 4. Ponytail Mode (FULL) — Minimalist Senior Engineer Default
- **Source Repo:** https://github.com/DietrichGebert/ponytail
- **Global Default:** Always active (`Ponytail Full`) within agreed project conventions; reuses existing helpers/dependencies, avoids unrequested abstractions, keeps security/validation/error-handling intact, adds 1 focused test on risky logic, and ends code replies with a 1-line skipped/risk note.
- **Auto-ensure if missing:** Ensure the global system prompt / agent rule file contains the `Ponytail Mode = FULL` block and/or fetch skill files from `https://github.com/DietrichGebert/ponytail`:
  ```bash
  git clone https://github.com/DietrichGebert/ponytail.git /tmp/ponytail
  ```

---

## 5. CodeGraph — Structural Call-Graph & Blast-Radius Tracing
- **Source Repo:** https://github.com/colbymchenry/codegraph
- **Usage Rule:** Query CodeGraph MCP tools first when `.codegraph/` exists in the workspace before broad `grep`/`glob` scans.
- **Check & Install if missing:**
  ```bash
  command -v codegraph >/dev/null 2>&1 || cargo install --git https://github.com/colbymchenry/codegraph
  ```

---

## 6. Obsidian Skills — Vault Markdown, Bases & Canvas
- **Source Repo:** https://github.com/obsidianmd/obsidian-skills
- **Usage Rule:** Use for `docs/` (`obsidian-markdown`, `json-canvas`, `obsidian-bases`, `defuddle`) without re-initializing existing docs.
- **Check & Install if missing:**
  ```bash
  npx skills add https://github.com/obsidianmd/obsidian-skills || git clone https://github.com/obsidianmd/obsidian-skills.git /tmp/obsidian-skills
  ```",
    );

    if !opts.skills.is_empty() {
        out.push_str("\n\n---\n\n## Selected Project Skills\n");
        for skill in &opts.skills {
            let slug = sanitize_slug(&skill.slug, &skill.name);
            let name = sanitize_single_line_text(&skill.name);
            let category = if skill.category.trim().is_empty() {
                "general".to_string()
            } else {
                sanitize_single_line_text(&skill.category)
            };
            let desc = sanitize_single_line_text(&skill.description);
            out.push_str(&format!("\n### {} (`{}`)\n", name, slug));
            out.push_str(&format!("- **Category:** {}\n", category));
            out.push_str(&format!("- **Source Repo:** {}\n", skill.repo_url));
            if !desc.is_empty() {
                out.push_str(&format!("- **Description:** {}\n", desc));
            }
            if let Some(md_url) = &skill.skill_md_url {
                if !md_url.trim().is_empty() {
                    out.push_str(&format!("- **SKILL.md URL:** {}\n", md_url.trim()));
                }
            }
            out.push_str("- **Install / Sync:**\n  ```bash\n");
            out.push_str(&format!(
                "  npx skills add {} --yes || git clone {}.git /tmp/{}\n",
                skill.repo_url,
                skill.repo_url.trim_end_matches(".git"),
                slug
            ));
            if let Some(md_url) = &skill.skill_md_url {
                if !md_url.trim().is_empty() {
                    out.push_str(&format!(
                        "  # Direct SKILL.md sync:\n  mkdir -p .agents/skills/{slug} && curl -fsSL \"{}\" -o .agents/skills/{slug}/SKILL.md\n",
                        md_url.trim()
                    ));
                }
            }
            out.push_str("  ```\n");
        }
    }

    out
}

fn render_ps1_script(opts: &GenerateStackOptions) -> String {
    let mut out = String::from(
        "#Requires -Version 5.1
$ErrorActionPreference = \"Stop\"

# Auto-ensure global defaults & upstream repos if missing on Windows.
# Sources:
#   RTK:            https://github.com/rtk-ai/rtk
#   MarkItDown:     https://github.com/microsoft/markitdown
#   Caveman:        https://github.com/JuliusBrussee/caveman
#   Ponytail:       https://github.com/DietrichGebert/ponytail
#   CodeGraph:      https://github.com/colbymchenry/codegraph
#   ObsidianSkills: https://github.com/obsidianmd/obsidian-skills

function Ensure-CargoRepo {
    param(
        [string]$BinName,
        [string]$RepoUrl
    )
    if (Get-Command $BinName -ErrorAction SilentlyContinue) {
        Write-Host \"[ok] $BinName already installed\"
    } elseif (Get-Command cargo -ErrorAction SilentlyContinue) {
        Write-Host \"[install] Installing $BinName from $RepoUrl ...\"
        cargo install --git $RepoUrl
    } else {
        Write-Warning \"$BinName not found and cargo is not installed. Repo: $RepoUrl\"
    }
}

Ensure-CargoRepo -BinName \"rtk\" -RepoUrl \"https://github.com/rtk-ai/rtk\"
Ensure-CargoRepo -BinName \"codegraph\" -RepoUrl \"https://github.com/colbymchenry/codegraph\"

if (Get-Command markitdown -ErrorAction SilentlyContinue) {
    Write-Host \"[ok] markitdown already installed\"
} elseif (Get-Command pip -ErrorAction SilentlyContinue) {
    Write-Host \"[install] Installing markitdown[all] ...\"
    pip install \"markitdown[all]\"
} else {
    Write-Warning \"markitdown not found and pip is not installed. Repo: https://github.com/microsoft/markitdown\"
}

if (Get-Command npx -ErrorAction SilentlyContinue) {
    Write-Host \"[check] Ensuring obsidian-skills via npx skills...\"
    npx skills add https://github.com/obsidianmd/obsidian-skills --yes
} else {
    Write-Host \"[info] npx not available; reference repo: https://github.com/obsidianmd/obsidian-skills\"
}

Write-Host \"[info] Reference repos for default-on global modes:\"
Write-Host \"  - Caveman:  https://github.com/JuliusBrussee/caveman\"
Write-Host \"  - Ponytail: https://github.com/DietrichGebert/ponytail\"",
    );

    if !opts.skills.is_empty() {
        out.push_str("\n\nWrite-Host \"[info] Ensuring selected project skills...\"\n");
        for skill in &opts.skills {
            let slug = sanitize_slug(&skill.slug, &skill.name);
            let repo = escape_ps_single_quoted(skill.repo_url.trim());
            out.push_str(&format!(
                "if (Get-Command npx -ErrorAction SilentlyContinue) {{\n    Write-Host '[skill] Syncing {slug} from {repo}'\n    npx skills add '{repo}' --yes\n}} else {{\n    Write-Host '[info] Skill {slug} repo: {repo}'\n}}\n"
            ));
        }
    }

    out
}

fn render_sh_script(opts: &GenerateStackOptions) -> String {
    let mut out = String::from(
        "#!/usr/bin/env bash
set -euo pipefail

# Auto-ensure global defaults & upstream repos if missing.
# Sources:
#   RTK:            https://github.com/rtk-ai/rtk
#   MarkItDown:     https://github.com/microsoft/markitdown
#   Caveman:        https://github.com/JuliusBrussee/caveman
#   Ponytail:       https://github.com/DietrichGebert/ponytail
#   CodeGraph:      https://github.com/colbymchenry/codegraph
#   ObsidianSkills: https://github.com/obsidianmd/obsidian-skills

ensure_cargo_repo() {
  local bin_name=\"$1\"
  local repo_url=\"$2\"
  if command -v \"$bin_name\" >/dev/null 2>&1; then
    echo \"[ok] $bin_name already installed\"
  elif command -v cargo >/dev/null 2>&1; then
    echo \"[install] Installing $bin_name from $repo_url ...\"
    cargo install --git \"$repo_url\"
  else
    echo \"[skip] $bin_name not found and cargo is not installed. Repo: $repo_url\"
  fi
}

ensure_cargo_repo \"rtk\" \"https://github.com/rtk-ai/rtk\"
ensure_cargo_repo \"codegraph\" \"https://github.com/colbymchenry/codegraph\"

if command -v markitdown >/dev/null 2>&1; then
  echo \"[ok] markitdown already installed\"
elif command -v pip >/dev/null 2>&1; then
  echo \"[install] Installing markitdown[all] ...\"
  pip install \"markitdown[all]\"
elif command -v pip3 >/dev/null 2>&1; then
  echo \"[install] Installing markitdown[all] via pip3 ...\"
  pip3 install \"markitdown[all]\"
else
  echo \"[skip] markitdown not found and pip is not installed. Repo: https://github.com/microsoft/markitdown\"
fi

if command -v npx >/dev/null 2>&1; then
  echo \"[check] Ensuring obsidian-skills via npx skills...\"
  npx skills add https://github.com/obsidianmd/obsidian-skills --yes || true
else
  echo \"[info] npx not available; reference repo: https://github.com/obsidianmd/obsidian-skills\"
fi

echo \"[info] Reference repos for default-on global modes:\"
echo \"  - Caveman:  https://github.com/JuliusBrussee/caveman\"
echo \"  - Ponytail: https://github.com/DietrichGebert/ponytail\"",
    );

    if !opts.skills.is_empty() {
        out.push_str("\n\necho \"[info] Ensuring selected project skills...\"\n");
        for skill in &opts.skills {
            let slug = sanitize_slug(&skill.slug, &skill.name);
            let repo = escape_sh_double_quoted(skill.repo_url.trim());
            out.push_str(&format!(
                "if command -v npx >/dev/null 2>&1; then\n  echo \"[skill] Syncing {slug} from {repo}\"\n  npx skills add \"{repo}\" --yes || true\nelse\n  echo \"[info] Skill {slug} repo: {repo}\"\nfi\n"
            ));
        }
    }

    out
}

fn render_skill_md(skill: &StackSkillInput, slug: &str) -> String {
    if let Some(cached) = &skill.cached_skill_md {
        if !cached.trim().is_empty() {
            return cached.clone();
        }
    }
    let name = sanitize_single_line_text(&skill.name);
    let desc = if skill.description.trim().is_empty() {
        format!("Skill imported from {}", skill.repo_url)
    } else {
        sanitize_single_line_text(&skill.description)
    };
    let category = if skill.category.trim().is_empty() {
        "general".to_string()
    } else {
        sanitize_single_line_text(&skill.category)
    };

    format!(
        "---
name: {slug}
description: {desc}
source: {}
---

# {name}

{desc}

- **Repository:** {}
- **Category:** {category}
",
        skill.repo_url, skill.repo_url
    )
}

/// Generates the full Agent Stack + Docs Wiki + Scripts + Skill files bundle as JSON.
pub fn generate_agent_stack(options_json: &str) -> Result<String, String> {
    let opts: GenerateStackOptions =
        serde_json::from_str(options_json).map_err(|e| format!("Invalid stack options JSON: {}", e))?;

    let project_name = {
        let cleaned = sanitize_single_line_text(&opts.project_name);
        if cleaned.is_empty() {
            default_project_name()
        } else {
            cleaned
        }
    };

    let mut files: Vec<GeneratedFile> = Vec::new();

    if opts.include_system_prompt {
        files.push(GeneratedFile {
            path: "SYSTEM_PROMPT.md".to_string(),
            content: render_system_prompt(&opts),
        });
    }

    if opts.include_docs {
        files.push(GeneratedFile {
            path: "docs/00-Index.md".to_string(),
            content: render_index_md(&opts, &project_name),
        });
        files.push(GeneratedFile {
            path: "docs/wiki/adr-log.md".to_string(),
            content: render_adr_log(),
        });
        files.push(GeneratedFile {
            path: "docs/wiki/architecture.md".to_string(),
            content: render_architecture(),
        });
        files.push(GeneratedFile {
            path: "docs/wiki/conventions.md".to_string(),
            content: render_conventions(),
        });
        files.push(GeneratedFile {
            path: "docs/wiki/runbook.md".to_string(),
            content: render_runbook(&opts),
        });
        files.push(GeneratedFile {
            path: "docs/wiki/tooling-and-setup.md".to_string(),
            content: render_tooling_and_setup(&opts),
        });
    }

    if opts.include_scripts {
        files.push(GeneratedFile {
            path: "scripts/ensure-global-stack.ps1".to_string(),
            content: render_ps1_script(&opts),
        });
        files.push(GeneratedFile {
            path: "scripts/ensure-global-stack.sh".to_string(),
            content: render_sh_script(&opts),
        });
    }

    if opts.embed_skill_files {
        let mut seen_slugs = HashSet::new();
        for skill in &opts.skills {
            let base_slug = sanitize_slug(&skill.slug, &skill.name);
            let mut unique_slug = base_slug.clone();
            let mut idx = 2usize;
            while !seen_slugs.insert(unique_slug.clone()) {
                unique_slug = format!("{}-{}", base_slug, idx);
                idx += 1;
            }
            let raw_path = format!(".agents/skills/{}/SKILL.md", unique_slug);
            let safe_path = sanitize_relative_path(&raw_path)?;
            files.push(GeneratedFile {
                path: safe_path,
                content: render_skill_md(skill, &unique_slug),
            });
        }
    }

    serde_json::to_string(&files).map_err(|e| format!("Failed to serialize generated files: {}", e))
}

/// Builds a compressed in-memory ZIP archive from `[{ "path", "content" }]` JSON.
pub fn build_zip_bytes(files_json: &str) -> Result<Vec<u8>, String> {
    let files: Vec<GeneratedFile> =
        serde_json::from_str(files_json).map_err(|e| format!("Invalid files JSON: {}", e))?;

    let mut seen_paths = HashSet::new();
    let cursor = Cursor::new(Vec::new());
    let mut writer = ZipWriter::new(cursor);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    for file in files {
        let safe_path = sanitize_relative_path(&file.path)?;
        if !seen_paths.insert(safe_path.clone()) {
            return Err(format!("Duplicate file path in archive: {}", safe_path));
        }
        writer
            .start_file(&safe_path, options)
            .map_err(|e| format!("ZIP start_file failed for {}: {}", safe_path, e))?;
        writer
            .write_all(file.content.as_bytes())
            .map_err(|e| format!("ZIP write failed for {}: {}", safe_path, e))?;
    }

    let finished = writer
        .finish()
        .map_err(|e| format!("ZIP finalize failed: {}", e))?;
    Ok(finished.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use zip::ZipArchive;

    #[test]
    fn parse_github_url_variants() {
        let root: serde_json::Value =
            serde_json::from_str(&parse_github_skill_url("https://github.com/rtk-ai/rtk.git/"))
                .unwrap();
        assert_eq!(root["owner"], "rtk-ai");
        assert_eq!(root["repo"], "rtk");
        assert_eq!(root["branch"], "main");
        assert_eq!(root["subpath"], "");
        assert_eq!(root["slug"], "rtk");
        assert_eq!(
            root["rawSkillMdUrl"],
            "https://raw.githubusercontent.com/rtk-ai/rtk/main/SKILL.md"
        );
        assert_eq!(root["repoUrl"], "https://github.com/rtk-ai/rtk");

        let tree: serde_json::Value = serde_json::from_str(&parse_github_skill_url(
            "https://github.com/obsidianmd/obsidian-skills/tree/dev/skills/obsidian-markdown",
        ))
        .unwrap();
        assert_eq!(tree["branch"], "dev");
        assert_eq!(tree["subpath"], "skills/obsidian-markdown");
        assert_eq!(tree["slug"], "obsidian-markdown");
        assert_eq!(
            tree["rawSkillMdUrl"],
            "https://raw.githubusercontent.com/obsidianmd/obsidian-skills/dev/skills/obsidian-markdown/SKILL.md"
        );

        let blob: serde_json::Value = serde_json::from_str(&parse_github_skill_url(
            "https://github.com/owner/repo/blob/v2/my/skill/SKILL.md?raw=1#top",
        ))
        .unwrap();
        assert_eq!(blob["branch"], "v2");
        assert_eq!(blob["subpath"], "my/skill");
        assert_eq!(blob["slug"], "skill");
        assert_eq!(
            blob["rawSkillMdUrl"],
            "https://raw.githubusercontent.com/owner/repo/v2/my/skill/SKILL.md"
        );

        let root_blob: serde_json::Value = serde_json::from_str(&parse_github_skill_url(
            "https://github.com/owner/my-repo/blob/main/SKILL.md",
        ))
        .unwrap();
        assert_eq!(root_blob["subpath"], "");
        assert_eq!(root_blob["slug"], "my-repo");
    }

    #[test]
    fn parse_github_url_rejects_invalid() {
        for bad in [
            "",
            "not-a-url",
            "https://gitlab.com/a/b",
            "https://github.com/only-owner",
            "https://github.com/owner/repo/tree",
            "https://github.com/owner/repo/issues/12",
            "https://github.com/../repo",
        ] {
            let v: serde_json::Value = serde_json::from_str(&parse_github_skill_url(bad)).unwrap();
            assert!(v.get("error").is_some(), "Expected error for {bad}");
        }
    }

    #[test]
    fn sanitize_relative_path_rules() {
        assert_eq!(
            sanitize_relative_path("docs/wiki/adr-log.md").unwrap(),
            "docs/wiki/adr-log.md"
        );
        assert_eq!(
            sanitize_relative_path(".agents/skills/caveman/SKILL.md").unwrap(),
            ".agents/skills/caveman/SKILL.md"
        );

        for bad in [
            "",
            "   ",
            "../secret.txt",
            "a/../b.txt",
            "a\\b.txt",
            "C:foo.txt",
            "D:/foo.txt",
            "/etc/passwd",
            "a//b.txt",
            "a/./b.txt",
            "a\0b.txt",
            "docs/",
        ] {
            assert!(sanitize_relative_path(bad).is_err(), "Should reject {bad}");
        }
    }

    #[test]
    fn generate_agent_stack_and_zip_roundtrip() {
        let opts = r#"{
            "projectName": "note-app",
            "includeSystemPrompt": true,
            "includeDocs": true,
            "includeScripts": true,
            "embedSkillFiles": true,
            "skills": [
                {
                    "slug": "caveman",
                    "name": "Caveman",
                    "repoUrl": "https://github.com/JuliusBrussee/caveman",
                    "skillMdUrl": "https://raw.githubusercontent.com/JuliusBrussee/caveman/main/SKILL.md",
                    "description": "Terse agent responses",
                    "category": "productivity",
                    "cachedSkillMd": null
                },
                {
                    "slug": "custom",
                    "name": "Custom",
                    "repoUrl": "https://github.com/acme/custom",
                    "description": "Cached skill",
                    "category": "dev",
                    "cachedSkillMd": "---\nname: custom\n---\n# Custom Body\n"
                }
            ]
        }"#;

        let files_json = generate_agent_stack(opts).unwrap();
        let files: Vec<GeneratedFile> = serde_json::from_str(&files_json).unwrap();
        assert_eq!(files.len(), 11);

        let index = files.iter().find(|f| f.path == "docs/00-Index.md").unwrap();
        assert!(index.content.contains("project: note-app"));
        assert!(index.content.contains("[[tooling-and-setup]]"));

        let tooling = files
            .iter()
            .find(|f| f.path == "docs/wiki/tooling-and-setup.md")
            .unwrap();
        assert!(tooling
            .content
            .contains("https://github.com/JuliusBrussee/caveman"));

        let ps1 = files
            .iter()
            .find(|f| f.path == "scripts/ensure-global-stack.ps1")
            .unwrap();
        assert!(ps1
            .content
            .contains("https://github.com/JuliusBrussee/caveman"));

        let stub = files
            .iter()
            .find(|f| f.path == ".agents/skills/caveman/SKILL.md")
            .unwrap();
        assert!(stub.content.contains("name: caveman"));

        let cached = files
            .iter()
            .find(|f| f.path == ".agents/skills/custom/SKILL.md")
            .unwrap();
        assert!(cached.content.contains("# Custom Body"));

        let zip_bytes = build_zip_bytes(&files_json).unwrap();
        assert!(zip_bytes.starts_with(b"PK"));
        let mut archive = ZipArchive::new(Cursor::new(zip_bytes)).unwrap();
        assert_eq!(archive.len(), 11);
        let mut sys = String::new();
        archive
            .by_name("SYSTEM_PROMPT.md")
            .unwrap()
            .read_to_string(&mut sys)
            .unwrap();
        assert!(sys.contains("Caveman"));
    }

    #[test]
    fn build_zip_rejects_bad_paths_and_duplicates() {
        let bad_json = r#"[{"path":"../evil.txt","content":"boom"}]"#;
        assert!(build_zip_bytes(bad_json).is_err());

        let dup_json = r#"[{"path":"a.txt","content":"1"},{"path":"a.txt","content":"2"}]"#;
        assert!(build_zip_bytes(dup_json).is_err());
    }
}
