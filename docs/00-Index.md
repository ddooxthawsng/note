---
status: active
project: tool-note
updated: 2026-12-07
---

# Project Index & Agent Rules (`tool-note`)

## 1. Session Bootstrap Rule (Anti Re-Init)
- **Do NOT re-initialize or re-scaffold** project structure, conventions, or wiki files that already exist here.
- Read `AGENTS.md` and `docs/00-Index.md` first. Open only the specific `[[wikilinks]]` below that match the current task.
- If a rule or convention is missing for a new module, append it to `[[conventions]]` and update the relevant `[[wikilinks]]` before writing code — never overwrite existing agreements silently.

## 2. Ponytail & Self-Tooling Rules
- Before changing `src/`, follow [[conventions#Mandatory source modularity]]. For further extractions, read the [source audit and remaining verification work](src-audit-2027-01-02.md#kết-quả-cuối-đợt).
- **Respect structure, skip boilerplate:** Follow folder placement and naming rules below, but **do not** generate empty folders, unused interfaces/wrappers, speculative abstractions, or extra dependencies unless needed right now.
- **Reuse before creating:** Check existing helpers in `src/shared/` (`confirmDialog`, `toast`, `rustSha256Hex`, `telegramDriveService`), `scripts/`, configs, and test utilities before adding new ones.
- **Document reading:** Convert `.pdf`, `.docx`, `.xlsx`, `.pptx`, `.html` via `markitdown` locally when ingesting docs into agent context.
- **Automate repeated tasks:** If a deterministic task repeats 2+ times, extract it into `scripts/` and log it in `[[runbook]]`.
- **No silent shortcut on risk:** Keep validation at trust boundaries (auth, ACL, path sanitization, file size limits), error handling, security, and 1 focused test for risky logic (branches, loops, parsers, security, money).

## 3. Repository Structure (Agreed Skeleton)
- `src/app/` — App shell, router, layout, dashboard, settings (including admin `UserManagementPage` & `CloudflareMonitorPage` tabs).
- `src/features/auth/` — Email/password login, signup, password reset & change-password flows.
- `src/shared/` — `apiClient`, `localCache` (IndexedDB offline cache & queue), Zustand stores, hooks, shared UI, Rust WASM core (`tool_core`).
- `src/tools/notes/` — Notes, folders, tasks, sharing, 30-version history.
- `src/tools/storage/` — Cloudflare Drive UI, Squoosh image compression, Windows Folder Sync, and Telegram large-file fallback.
- `src/tools/skills/` — 2-Tier Tree Menu Static Skills Vault & Exporter (`public/skills/`, pure-TS `.zip` & local directory).
- `src/tools/chat/` — Realtime Chat & Quick File Drop (R2 primary + D1/Telegram fallback over `ChatRoomDO` WebSockets).
- `src/tools/build/` — Standalone Build Tool v2 (multi-machine profiles, K8s configs, Shell/API `curl`, remote agent relay).
- `src/tools/logs/` — K8s Pod Log & Stack Trace Analyzer AI (live pod explorer/tail, error clustering, secret redactor).
- `cloudflare/` — Pure Rust Cloudflare Worker (`tool-note-api`), D1 SQLite migrations, R2/D1 file handlers, Durable Objects WebSocket (`ChatRoomDO`).
- `scripts/` — Deterministic local scripts & Node tests (`sync-static-skills.mjs`, `deploy-production.mjs`, `build-jira-extensions.mjs`, `*.test.mjs`).
- `docs/` — Obsidian knowledge base (`wiki/`, `plans/`, `plans/archive/`, `changes/`, `architecture/`, `Task-Board.base`).

## 4. Wiki Map
- [[conventions]] — Naming, layering, code style, security & testing guardrails, and Ponytail boundaries.
- [[design-system]] — Swiss Precision design system (`PRODUCT.md`, `DESIGN.md`), OKLCH tokens, `radix-ui` + `cva` (`src/shared/ui/`), `motion/react` (`src/shared/motion/`), z-index ladder & guardrails.
- [[architecture]] — Current & target 100% Cloudflare topology, core modules, and data flows.
- [[adr-log]] — Architectural decisions (`ADR-001`..`ADR-004`) and rationale.
- [[runbook]] — Build, Wrangler deploy, migration commands, reusable scripts, and known gotchas.
- [[tooling-and-setup]] — Global agent tooling (`rtk`, `markitdown`, `caveman`, `ponytail`, `codegraph`, `obsidian-skills`, `wrangler`).
- [[Task-Board.base]] — Obsidian Base tracking active and draft plan docs in `docs/plans/`.
- [[plans/2027-01-02-agent-workspace/00-master|Agent Workspace]] — Local simulation, machine pairing and Run lifecycle. See [[plans/2027-01-02-agent-workspace/01-foundation|runtime contracts]].
- [[2026-12-07-cloudflare-migration-skills-chat]] — Master migration & feature plan (100% Cloudflare + Skills Builder + Realtime Chat).
