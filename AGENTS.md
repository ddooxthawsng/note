# AGENTS.md — `tool-note`

## 1. Session Bootstrap
- Read `docs/00-Index.md` first (Anti Re-Init: never overwrite existing `docs/wiki/` files).
- Follow `docs/wiki/conventions.md` for layering, security, and Ponytail limits.
- **Required before every src change** Read the mandatory source modularity section in `docs/wiki/conventions.md`. For decompositions also read `docs/src-audit-2027-01-02.md` and its next steps. Apply one cohesive change at a time, preserve unrelated work and verify before continuing.
- On Windows PowerShell 5.1, use `npm.cmd` and `;` (never `&&`).

## 2. Skills Vault Structure & Update Rules (`public/skills/` & `src/tools/skills/`)
When adding, editing, or reorganizing skills in this codebase, strictly follow the **2-Tier Tree Menu (Root -> Branch -> Skill)** architecture:

### Sources of Truth (Do NOT hand-edit generated files)
- **Curated catalog & Option A core checklists:** `scripts/sync-static-skills.mjs`
- **Exported bundle templates & validator:** `src/tools/skills/vaultGenerator.ts`
- **Generated outputs (re-generated automatically):** `public/skills/*`, `src/tools/skills/staticSkillsManifest.generated.ts`

### Required Directory Layout (`public/skills/` & exported `.agents/skills/`)
```text
manifest.json                         # Tier 1 Root Index (<= 2.5 KB): always_on + core_skills + 5 branches
branches/<scope>.json                 # Tier 2 Branch Indexes (<= 3 KB each)
_scripts/*                            # Co-located Vault CLIs (route-skill.mjs, scaffold-skill.mjs, ensure-global-stack.*)
<slug>/SKILL.md                       # Flat agentskills.io folder (<= 12 KB; split core <= 6 KB)
<slug>/references/upstream-full.md    # Verbatim upstream file (only when SKILL.md > 12 KB)
<slug>/scripts/*                      # Verbatim upstream executable scripts (when present)
```
- **Logical `<scope>` branches (5 + `custom`):** `core-baseline` (`karpathy-guidelines` + `caveman` + `deslop-please` + `spec-kit` + `obsidian-markdown`), `superpowers` (on-demand deep workflow), `frontend` (`angular-developer` OR Vercel React + ECC `react-testing` + `typescript-patterns`), `backend-java` (`java-springboot`, `java-hibernate-jpa`, `oracle-jpa-liquibase` + ECC Spring Boot Patterns/Security/TDD/Verify), `arch-security` (ECC `api-design`, `hexagonal-architecture`, `contract-first`, `security-review`), plus `custom` (reserved for user-added project skills; `0` pre-seeded). Every skill has a globally unique `<slug>` placed directly under `public/skills/<slug>/` (and `.agents/skills/<slug>/`).
- **Required metadata on every skill entry in `scripts/sync-static-skills.mjs`:**
  - `profile`: `'core' | 'stack-specific' | 'optional-style'` (if `'stack-specific'`, set `stack`: `'angular' | 'react' | 'typescript' | 'java' | 'oracle' | 'architecture' | 'security'`).
  - `triggers`: 3–4 short lowercase keyword/context tokens.
  - `conflictsWith`: reciprocal array of mutually exclusive skill slugs (e.g. `subagent-driven-development` <-> `executing-plans`).
  - `summary`: 1 concise sentence `<= 100` chars.
- **Size & Split Rule:** If upstream `SKILL.md > 12 KB`, keep its verbatim raw bytes in `references/upstream-full.md` and write a concise `<= 6 KB` Core Checklist in `HEAVY_SKILL_CORES[slug]`.

### Mandatory Verification After Any Skills Vault Change
```powershell
node scripts/sync-static-skills.mjs
node --test scripts/skills-vault.test.mjs
node public/skills/_scripts/route-skill.mjs --list-scripts
npm.cmd run build
```

## 3. Production Zero-Downtime Deployment Rule
- **Canonical entrypoint:** `node scripts/deploy-production.mjs` (skill: `.agents/skills/production-deploy/SKILL.md`, Windows wrapper: `build-commit-push.bat`).
- **Mandatory 6-step order (never reorder):**
  1. `verify` — `cargo test --lib --quiet`, `cargo check --target wasm32-unknown-unknown --quiet`, `node --test scripts/*.test.mjs`, `npm.cmd run build`.
  2. `d1` — Probe remote `tool-note-db` and apply pending DDL migrations via explicit `wrangler d1 execute --remote --file=migrations/<file>.sql` **before** deploying Worker.
  3. `secrets` — Check `wrangler secret list --format json` (names only): `JWT_SECRET` required; `BUILD_K8S_ENC_KEY` advisory warning.
  4. `worker` — Deploy Pure Rust Cloudflare Worker (`tool-note-api`).
  5. `pages` — Verify `dist/index.html` + `dist/_headers` and deploy Cloudflare Pages (`thangdo-note`, branch `main`).
  6. `health` — Verify `GET https://tool-note-api.thangdo-note.workers.dev/api/health` (`ok: true`, `service: "tool-note-api"`) and complete the post-deploy checklist (update Local Build Agent to current `AGENT_VERSION`, rotate default Super Admin password, optional R2 `FILES_BUCKET`).
- **Hard guardrails:**
  - **NEVER** deploy the Worker before pending D1 schema migrations are applied.
  - **NEVER** run `wrangler d1 migrations apply --remote` blindly on `tool-note-db` (legacy DB has no full `d1_migrations` ledger).
  - **NEVER** apply `cloudflare/migrations/0003_*.sql` (gitignored historical Firestore dump).
  - **NEVER** rotate `JWT_SECRET` while `BUILD_K8S_ENC_KEY` is unset if `v1:` encrypted secrets exist in D1.
  - **NEVER** execute a live remote production deploy without explicit user confirmation; default to `--dry-run` or `--verify-only` when validating changes.

## 4. Frontend Design System — FARO / Castagneto Nocturne (`DESIGN.md`, `src/shared/ui/`, `src/shared/motion/`)
- **Authoritative spec:** `PRODUCT.md`, `DESIGN.md`, and `docs/wiki/design-system.md` (grounded in `impeccable` v4.13.22 Operate Mode + `taste-skill` v2.6).
- **Brand:** **FARO** (`public/faro.svg` lighthouse mark, `<FaroMark />` / `<FaroWordmark />` in `src/shared/components/FaroLogo.tsx`).
- **Visual world:** *Daylight Coastal Villa* (Warm Limestone Light) / *Midnight Sea* (Deep Midnight Navy Dark) OKLCH semantic tokens, single **Burnt Vermilion** accent (`bg-accent`, `text-accent-text`), **Antique Brass** micro-accent (`text-brass`, `bg-brass`), `Oswald` (`font-display`, main `h1` hero & Auth titles only, Title Case) + `Plus Jakarta Sans` + `JetBrains Mono` (`tabular-nums` for code/data only), pill `Button variant="primary"` text CTAs (`rounded-full`), flat `1px` borders (`border-line`).
- **Motion tokens:** Centralized `--motion-duration-*` & `--motion-ease-*` in `src/index.css` (GPU `transform`/`opacity` only, LCP-safe `skipInitialAnimation` on first paint, full `prefers-reduced-motion: reduce` overrides).
- **Headless primitives (`@/shared/ui`, backed by `radix-ui` + `cva`):**
  - Modals -> `Dialog` (`@/shared/ui`)
  - Drawers / Mobile sheets -> `Sheet` (`@/shared/ui`)
  - Confirm / Prompt dialogs -> `confirmDialog` / `promptDialog` (`@/shared/utils/dialog`, backed by `GlobalDialogHost`)
  - Dropdown menus -> `DropdownMenu` (`@/shared/ui`)
  - Popovers / Floating / Cursor context menus -> `Popover` / `FloatingPopover` (`@/shared/ui`)
  - Select inputs -> `Select` (`@/shared/ui`) or `CustomSelect` (`@/shared/components/CustomSelect`) — **NEVER** native `<select>`
  - Toggle switches -> `Switch` (`@/shared/ui`)
  - Tabs / Tooltips / Buttons / Inputs / Badges / Skeleton / EmptyState / Portal -> `@/shared/ui`
- **Motion primitives (`@/shared/motion`, backed by `motion/react`):**
  - `MotionProvider` (`LazyMotion strict` + `MotionConfig reducedMotion="user"`), `RouteStage`, `PresencePanel`, `SharedIndicator` (`layoutId`), `StateCrossfade`.
- **Forbidden patterns:**
  - Deleted legacy systems: `ThreeBackground` / `three`, seasonal themes/decor/effects, `glass-card-pro`, `Cormorant Garamond`, decorative loops (`animate-badge-pulse`, `animate-shimmer-glow`, `animate-float-slow`, `animate-bounce-soft`, `animate-stagger-*`).
  - Outside `src/shared/ui/`: native `<select>`, `fixed inset-0 ... bg-black/`, non-portaled `absolute top-full/bottom-full z-*`, `document.createElement('dialog')`, raw `createPortal(...)`, manual `role="dialog"` or `role="switch"`.
- **Standardized Z-Index Layer Ladder:**
  - `z-10`: App shell wrapper (`AppLayout`)
  - `z-20`: Sticky/relative in-page toolbars & bulk action bars
  - `z-30`: `AppSidebarRail` & `TopCommandBar`
  - `z-40`: Floating in-page widgets (`NotesQuickChat` FAB, `MobileLiveRunBar`)
  - `z-[60]`: Portaled `Dialog`, `Sheet`, `CommandPalette`
  - `z-[70]`: Portaled `DropdownMenu`, `Popover`, `FloatingPopover`, `Select`, `CustomSelect`
  - `z-[80]`: Portaled `Tooltip`
  - `z-[90]`: Global imperative `AlertDialog` / `promptDialog` (`GlobalDialogHost`)
  - `9999`: `react-hot-toast` (`<Toaster>`)
- **Mandatory Verification After Any UI Component Change:**
```powershell
node --test scripts/design-system-guard.test.mjs
npm.cmd run build
```

## 5. Architecture, Security & Code-Hygiene Guardrails
- **Authoritative rules:** `docs/wiki/conventions.md` (enforced by `scripts/architecture-security-guard.test.mjs`).
- **Hard invariants:**
  - **Auth & WS:** `/api/files/:key` is header-only (`allow_query_token = false`); browser WS routes use 30s path-scoped tickets from `POST /api/auth/ws-ticket` (`resolveWsUrl`), and `verify_jwt_at` rejects `purpose.is_some()`. `USER_CACHE_TTL_MS <= 5_000` with uncached bypass on privileged/auth-mutation routes. ETag responses set `Cache-Control: private, no-cache`.
  - **Crypto & Rate Limit:** D1 secrets use `v2:<kid>:<nonce>:<ct+tag>` (HKDF-SHA256 + row AAD) with `prev_key` rotation & `v1:` fallback; always check via `is_encrypted_secret()`. Auth endpoints use distributed `ChatRoomDO` `POST /rate-limit`.
  - **Rust & TS Hygiene:** Zero production `.unwrap()`/`.expect()` and zero compiler warnings in `cloudflare/src/` & `rust-core/src/`. Zero explicit `any` in `src/shared/`, zero bare `catch {}`, mandatory `rel="noopener noreferrer"` on `target="_blank"`.
  - **Performance & Modularity:** Keep `MotionProvider` async (`./motionFeatures`), bound in-memory caches (`MAX_CACHE_ENTRIES`, `MAX_MEMORY_SNAPSHOTS`), keep shared helpers in `src/shared/agent/` & `src/shared/utils/`, zero circular `build -> logs` imports. Enforce at most 800 lines per handwritten TS/TSX file under `src/`. Keep `scripts/src-line-limits.json` empty (`{}`). Run `node --test scripts/src-line-limits.test.mjs scripts/src-imports.test.mjs` before handing off.
- **Mandatory Verification After Any Arch/Security/Shared Change:**
```powershell
node --test scripts/architecture-security-guard.test.mjs
npm.cmd run build
```
