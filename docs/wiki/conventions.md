---
status: active
tags: [conventions, security, skills]
updated: 2026-12-14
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
- **Password hashing:** PBKDF2-SHA256 with random 16-byte salt and `100000` iterations (Cloudflare Workers Web Crypto maximum).
- **Auth & ACL:** Stateless HMAC-SHA256 JWT (`Authorization: Bearer <jwt>`). Every D1/R2/DO handler must enforce ownership, collaborator (`view` vs `edit` + immutable fields), public `isShared`, or `admin` checks server-side matching legacy [[adr-log]] rules.
- **Path sanitization (Skills export):** Reject `..`, backslashes, drive letters, and leading `/` via `sanitizeRelativePathPure` when naming flat `.agents/skills/<slug>/` files or writing via `showDirectoryPicker()`.
- **Testing:** Add 1 focused test for each risky logic path (PBKDF2/JWT & ACL checks, skill tree/path sanitizer, routing conflict enforcement).

## Skills Vault Structure & Update Rules
- **Source of truth:** Edit `scripts/sync-static-skills.mjs` (catalog + `HEAVY_SKILL_CORES`), `scripts/route-skill.mjs`, and `src/tools/skills/vaultGenerator.ts`; never hand-edit `public/skills/` or `src/tools/skills/staticSkillsManifest.generated.ts`.
- **Unified Flat `agentskills.io` + 2-Tier Branch Tree:** Everything lives inside `.agents/skills/` (and `public/skills/`): Root `manifest.json` (`<= 2.5 KB`, `always_on` + 3 branches: `core-baseline`, `superpowers`, `security`, plus `custom`) -> `branches/<scope>.json` (`<= 3 KB`) -> flat `<slug>/SKILL.md` (`<= 12 KB`; split core `<= 6 KB` with Selective Deep Reference map + verbatim `<slug>/references/upstream-full.md`) + verbatim `<slug>/scripts/*` + co-located `_scripts/` (`route-skill.mjs`, `scaffold-skill.mjs`, `ensure-global-stack.*`).
- **Vault CLI:** Route via `node public/skills/_scripts/route-skill.mjs --query "<task>" --json`; scaffold new flat custom skills with `node public/skills/_scripts/scaffold-skill.mjs --slug <slug> --scope custom --with-script node`.
- **Project Rules & Docs:** General rules go into `docs/wiki/conventions.md`; dedicated domain rules go into `docs/wiki/rules-<topic>.md` and must be registered as `[[rules-<topic>]]` in `docs/00-Index.md`.
- **Profiles & Conflicts:** Classify every skill as `core`, `stack-specific` (with `stack` tag), or `optional-style`, keep `summary <= 100` chars, globally unique `triggers`, and reciprocal `conflictsWith` arrays.
- **Verify:** Run `node scripts/sync-static-skills.mjs`, `node --test scripts/skills-vault.test.mjs`, `node public/skills/_scripts/route-skill.mjs --list-scripts`, and `npm.cmd run build` after any update.
