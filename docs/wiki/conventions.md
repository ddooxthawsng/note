---
status: active
tags: [conventions, security, skills]
updated: 2026-12-29
---

# Conventions & Engineering Guardrails

## Naming & Placement
- **Tool modules:** `src/tools/<tool-name>/` (e.g., `src/tools/notes/`, `src/tools/telegram/`, `src/tools/skills/`, `src/tools/chat/`).
- **Components & Pages:** `PascalCase.tsx` (`SkillsToolPage.tsx`, `ChatToolPage.tsx`).
- **Services, Stores, Utils:** `camelCase.ts` (`apiClient.ts`, `noteService.ts`, `authStore.ts`).
- **Cloudflare Worker handlers:** Flat Rust domain modules under `cloudflare/src/` (`lib.rs`, `auth.rs`, `bootstrap.rs`, `notes.rs`, `folders.rs`, `tasks.rs`, `config.rs`, `skills.rs`, `storage.rs`, `compress.rs`, `ai.rs`, `trending.rs`, `chat.rs`, `chat_room_do.rs`).
- **Tests & scripts:** Focused verification scripts/tests under `scripts/` or colocated `*.test.ts` matching source modules.

## Layering & Minimalist Discipline (Karpathy + Caveman)
- **Layer order:** `UI Page/Component -> Zustand Store / Service -> apiClient (+ localCache) -> Rust Worker Route Handler -> D1 / R2 / Durable Object`.
- **Allowed:** Direct concrete functions/modules, shared utilities reused in 2+ places (`confirmDialog`, `toast`, `rustSha256Hex`), explicit TypeScript interfaces for API/DB payloads.
- **Forbidden unless explicitly required:** Single-implementation `IXxx` interfaces, abstract base classes, factories/builders for simple payloads, speculative multi-tenant hooks, or unused config flags.
- **Communication:** Terse status/chat prose (`caveman`), but clear, complete Markdown in `docs/`, ADRs, and design questions.

## Security & Testing Guardrails
- **Password hashing & JWT revocation:** PBKDF2-SHA256 (`100000` iterations, WebCrypto `SubtleCrypto.deriveBits` preferred on Workers with Rust fallback, 8–256 char password policy). Stateless HMAC-SHA256 JWT carries `tv` (`users.token_version`) checked against `USER_CACHE` (`10s` TTL); logout, password change/reset, and non-approved status changes bump `token_version` and kick open DO sockets via `/kick-all`.
- **HTML/File/Header safety:** Every `dangerouslySetInnerHTML` sink must pass through `src/shared/utils/sanitizeHtml.ts` (`DOMPurify` allowlist). `/api/files/*` serves only safe raster images & PDF inline (`image/svg+xml` forced `attachment`), sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `sandbox` CSP. Pages (`public/_headers`) and Tauri (`src-tauri/tauri.conf.json`) enforce CSP without `'unsafe-inline'` scripts.
- **CORS, Body Caps & Error Redaction:** Worker uses an explicit origin allowlist (`ALLOWED_ORIGINS` env extends defaults), caps JSON bodies at `2 MB`, enforces `Cache-Control: no-store` on sensitive routes, and logs raw HTTP 500 errors internally while returning generic messages to clients.
- **Auth & ACL:** Every D1/R2/DO handler must enforce ownership, collaborator (`view` vs `edit` + immutable fields), public `isShared` (with PII/history stripped via `strip_note_for_public_share`), or `admin` checks server-side. Cross-tenant file keys in `chat.rs`/`notes.rs` must pass `verify_file_key_ownership()`. All WebSocket upgrades must build clean internal headers via `build_internal_ws_headers()`.
- **Account Preferences Sync:** Account-portable UI and tool preferences (`ui`, `workspaceNav`, `notes`, `storage`, `build`, `podApi`, `logs`, `ai`, `skills`, `trending`) must sync through `useUserPrefsStore.getState().patchPrefs(section, partial)` **only inside explicit user action handlers** (never inside passive mount `useEffect`s). Hardware/auth/machine-local capabilities (`tool_auth_token`, `FileSystemDirectoryHandle`, machine identity, loopback pairing tokens, offline IDB queues) stay browser/machine-local.
- **Local Build Agent (`public/tool-build-agent.mjs` v2.5.0):** Enforce `Host` loopback check, pinned allowed origins (no retired Firebase, wildcard preview `*.pages.dev`, or wildcard localhost ports), `verifyPairCloudIdentity` via `X-Tool-Note-User-Jwt` on `/pair`, strict `isValidCloudApiBase()`, `DANGEROUS_ENV_KEYS` filtering, duplicate `runId` rejection, and reject cloud kubeconfigs with `exec`/`auth-provider`/`tokenFile` plugins. Pod API calls (`k8s_pod_http`, `/api/k8s/pod-http`) must remain strictly HTTP-only (`http://`/`https://`, separate argv without `sh -c`, `--data-raw` only, `--proto =http,https` / redirect guards, block shell operators/file flags/SSRF metadata including `::1`, `::`, `0.0.0.0`, `[::ffff:169.254.*]`, and `kubernetes.default*`/CRLF headers, `<= 30s` timeout, `<= 1 MB` output, max 4 concurrent). API Token preset secrets (`build_api_token_presets.secret_enc`) must never be stored in IndexedDB SWR caches; session bearer tokens live in RAM only.
- **Path sanitization (Skills export):** Reject `..`, backslashes, drive letters, and leading `/` via `sanitizeRelativePathPure` when naming flat `.agents/skills/<slug>/` files or writing via `showDirectoryPicker()`.
- **Testing:** Add 1 focused test for each risky logic path (PBKDF2/JWT & ACL checks, sanitizer/CSP/header guards, build-agent origin/env guards, skill tree/path sanitizer, routing conflict enforcement).

## Skills Vault Structure & Update Rules
- **Source of truth:** Edit `scripts/sync-static-skills.mjs` (catalog + `HEAVY_SKILL_CORES`), `scripts/route-skill.mjs`, and `src/tools/skills/vaultGenerator.ts`; never hand-edit `public/skills/` or `src/tools/skills/staticSkillsManifest.generated.ts`.
- **Unified Flat `agentskills.io` + 2-Tier Branch Tree:** Everything lives inside `.agents/skills/` (and `public/skills/`): Root `manifest.json` (`<= 2.5 KB`, `always_on` + 3 branches: `core-baseline`, `superpowers`, `security`, plus `custom`) -> `branches/<scope>.json` (`<= 3 KB`) -> flat `<slug>/SKILL.md` (`<= 12 KB`; split core `<= 6 KB` with Selective Deep Reference map + verbatim `<slug>/references/upstream-full.md`) + verbatim `<slug>/scripts/*` + co-located `_scripts/` (`route-skill.mjs`, `scaffold-skill.mjs`, `ensure-global-stack.*`).
- **Vault CLI:** Route via `node public/skills/_scripts/route-skill.mjs --query "<task>" --json`; scaffold new flat custom skills with `node public/skills/_scripts/scaffold-skill.mjs --slug <slug> --scope custom --with-script node`.
- **Project Rules & Docs:** General rules go into `docs/wiki/conventions.md`; dedicated domain rules go into `docs/wiki/rules-<topic>.md` and must be registered as `[[rules-<topic>]]` in `docs/00-Index.md`.
- **Profiles & Conflicts:** Classify every skill as `core`, `stack-specific` (with `stack` tag), or `optional-style`, keep `summary <= 100` chars, globally unique `triggers`, and reciprocal `conflictsWith` arrays.
- **Verify:** Run `node scripts/sync-static-skills.mjs`, `node --test scripts/skills-vault.test.mjs`, `node public/skills/_scripts/route-skill.mjs --list-scripts`, and `npm.cmd run build` after any update.

## Frontend Design System (`src/shared/ui/` + `src/shared/motion/`)
- Follow **Swiss Precision** (`PRODUCT.md`, `DESIGN.md`, [[design-system]]): OKLCH semantic tokens (`ground`, `rail`, `panel`, `subtle`, `line`, `ink`, `accent`, `status`), `Plus Jakarta Sans` + `JetBrains Mono`, flat 1px borders, no seasonal themes, no `ThreeBackground`, no `glass-card-pro`, no decorative blur/loops.
- All overlays, modals, drawers, dropdowns, popovers, context menus, selects, switches, tabs, and tooltips **must** use `@/shared/ui` (Radix UI + `class-variance-authority`) and follow the z-index layer ladder (`z-20` toolbars < `z-30` Shell Rail/TopBar < `z-40` FAB < `z-[60]` Dialog/Sheet/CommandPalette < `z-[70]` Dropdown/Popover/Select < `z-[80]` Tooltip < `z-[90]` AlertDialog).
- Motion uses `@/shared/motion` (`MotionProvider`, `RouteStage`, `PresencePanel`, `SharedIndicator`, `StateCrossfade`) with `prefers-reduced-motion` preserved.
- Guardrail test: `node --test scripts/design-system-guard.test.mjs`.
