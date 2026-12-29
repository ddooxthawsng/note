---
status: active
tags: [adr, decisions, cloudflare]
updated: 2026-12-14
---

# Architecture Decision Log

## ADR-001: Always-On Global Stack & Docs Wiki
- **Status:** Superseded in part by ADR-006 (Skills/Ponytail/Desktop-Obsidian parts)
- **Context:** Repeated re-initialization across sessions, raw document/log dumps, and repetitive manual steps waste tokens and cause convention drift.
- **Decision:** Keep `rtk`, `markitdown`, `Caveman Full`, and `Ponytail Full` active globally by default; query CodeGraph when `.codegraph/` exists; store persistent project knowledge in `docs/00-Index.md` + `docs/wiki/` + `docs/Task-Board.base`.
- **Consequences:** Consistent conventions and lower token burn; requires [[tooling-and-setup]] check on fresh machines.

## ADR-002: 100% Cloudflare Migration & Custom Email/Password Auth
- **Status:** Accepted
- **Context:** Moving away from Firebase to avoid bandwidth/egress limits and unify hosting, database, storage, and realtime chat on Cloudflare Free Tier. Python `markitdown` backend (`backend/`) is no longer needed on the server, eliminating the Workers runtime blocker.
- **Decision:**
  - Migrate hosting to **Cloudflare Pages** (`*.pages.dev`), API to **Workers** (`*.workers.dev`), database to **D1 (SQLite)**, file storage to **R2**, and realtime chat to **Durable Objects (WebSockets)**.
  - Replace Firebase Auth with custom Email/Password auth (`PBKDF2-SHA256` 100k iterations + `HMAC-SHA256` JWT) and **drop Google OAuth**.
  - Migrate all existing Firestore accounts to D1 with default password `12345678` (`must_change_password = 1`) and preserve `ddooxthawsng@gmail.com` as `admin`.
  - Preserve **100%** of existing notes (including `history`, `attachments`, `sharedWith`, `sharedPermissions`, `tags`, `folderId`, `isDeleted`, `order`), folders, tasks, `appConfig`, and `telegramFiles`.
- **Consequences:** Full Cloudflare independence with zero Firebase runtime dependency; requires one-time Firestore→D1 migration script (`scripts/export-firestore-to-d1.mjs`) and IndexedDB `localCache` for offline notes support.

## ADR-003: Hybrid File Storage for Realtime Chat (R2 Primary + Telegram Fallback)
- **Status:** Accepted
- **Context:** Realtime chat requires fast drag-and-drop / `Ctrl+V` uploads and direct inline preview for images/PDFs, while Telegram Drive is already built for large split files.
- **Decision:** Route chat attachments `<= 25 MB` to **Cloudflare R2** via Worker (`/api/files/upload`) for fast direct streaming and 0 egress; route attachments `> 25 MB` to **Telegram Drive** (`uploadTelegramFile`) as fallback.
- **Consequences:** Fast UX and zero R2 egress fees while keeping large-file capability without blowing the 10 GB R2 free tier.

## ADR-004: Dual-Mode Agent Stack & Skills Exporter
- **Status:** Superseded in part by ADR-006 (replaced `SYSTEM_PROMPT.md` & root `scripts/` with unified `AGENTS.md` + `.agents/skills/_scripts/`)
- **Context:** User wants a dedicated screen to store GitHub skill links, pick matching skills, and export a ready-to-use directory matching `agent-global-stack-and-wiki-v2`.
- **Decision:** Build `/tools/skills` backed by D1 `skills` table + GitHub fetch proxy; export both a universal `.zip` (pure-Rust WASM `zip` builder) and direct local folder output via `window.showDirectoryPicker()`, embedding `SKILL.md` under `.agents/skills/<slug>/` alongside generated `SYSTEM_PROMPT.md`, `docs/`, and `scripts/ensure-global-stack.{ps1,sh}`.
- **Consequences:** Works on all browsers/Android via `.zip` and offers zero-extract folder generation on Desktop Chromium.

## ADR-005: Pure Rust Cloudflare Worker (`worker 0.9.0`), Drop Telegram & Upload Permissions
- **Status:** Accepted
- **Context:** TypeScript Worker incurred higher latency across multi-request bootstrap flows and Telegram Drive added CORS friction, 20 MB splitting overhead, and external bot token reliance.
- **Decision:**
  - Rewrite the entire Cloudflare Worker (`cloudflare/src/*.rs`) in **Pure Rust** (`worker 0.9.0` + `worker-build 0.9.0`) with Smart Placement, 60s isolate `USER_CACHE`, weak `ETag` + `304 Not Modified`, `GET /api/bootstrap` single `DB.batch`, and stripped `history_json` on note list queries.
  - Remove all Telegram dependencies from frontend and Worker; unify file storage under **Kho lưu trữ (`/tools/storage`)** backed 100% by Cloudflare (R2 when enabled, D1 chunked blobs fallback `<= 10 MB`).
  - Enforce server-side upload permission (`users.can_upload` / `admin`) on `/api/storage/upload` and `/api/files/upload` (`403` when unauthorized), and add Windows local folder sync (`showDirectoryPicker` + `.ps1` generator).
- **Consequences:** 2 ms Worker startup, single-request workspace hydration, strict upload ACL, and zero third-party Telegram dependency.

## ADR-006: Agent-Native 3-Branch Skills Vault, GitHub Security Suite & Runtime Auto-Decide
- **Status:** Accepted (2026-12-14)
- **Context:** A 75-skill / 10-branch catalog inflated routing noise, maintenance burden, and conflict overhead, while Obsidian Desktop files (`.base`, `.canvas`) and `prune-plans.mjs` added zero value for 100% Agent-only workflows.
- **Decision:**
  - Consolidate to **20 static skills across 3 branches** (`core-baseline`: `karpathy-guidelines` + `caveman` + `obsidian-markdown`; `superpowers`: 11 on-demand deep workflow skills; `security`: 6 top-rated GitHub audits from Cloudflare, Trail of Bits, and OpenAI) plus `custom` project skills self-orchestrated via `docs/00-Index.md`.
  - Drop `ponytail`, Desktop-only `.base`/`.canvas` exports, and `prune-plans.mjs`; enforce pure Markdown `docs/` + `AGENTS.md` rule-indexing protocol (`docs/wiki/rules-<topic>.md` → `docs/00-Index.md`).
  - Keep both `subagent-driven-development` and `executing-plans` active on disk (`allowConflictForkIds: ['fork-plan-exec']`) so the Agent auto-selects 1 at runtime based on task independence.
  - Exclude `always_on` skills from `route-skill.mjs` `selected_skills` and add Selective Deep Reference section maps (`DO NOT bulk-read`) to all 6 split heavy skills.
- **Consequences:** Root `manifest.json` stays under `1 KB` (`846 B`), startup context is minimal, zero Desktop app lock-in, and project-specific rules remain authoritative inside `docs/wiki/`.

## ADR-007: Standardize Frontend UI Core on Radix UI + CVA (`src/shared/ui/`)
- **Status:** Accepted (2026-12-29)
- **Context:** Raw hand-rolled HTML overlays (`fixed inset-0`, non-portaled `absolute top-full` dropdowns inside `z-30` + `backdrop-blur-xl` headers, native `<select>`, `document.createElement('dialog')`, manual `role="switch"`) caused stacking-context clipping (Navbar dropdown hidden behind `NotesToolLayout` toolbar), inconsistent focus/Escape handling, and duplicated positioning code.
- **Decision:** Adopt **`radix-ui` + `class-variance-authority`** wrapped in `src/shared/ui/` styled with existing `tool-note` Tailwind tokens. Enforce strict portaling + standardized z-index ladder (`z-20` -> `z-30` -> `z-40` -> `z-[60]` -> `z-[70]` -> `z-[80]` -> `z-[90]`), migrate all existing overlays/modals/drawers/menus/selects/switches, codify rules in `AGENTS.md` §4 & `[[rules-ui-core]]`, and block regressions via `scripts/ui-core-convention.test.mjs`.
- **Consequences:** Eliminates stacking-context bugs system-wide, provides accessible keyboard/focus behavior for free, and guarantees future agent/developer edits never revert to raw HTML overlays.
