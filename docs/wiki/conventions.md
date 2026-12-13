---
status: active
tags: [conventions, ponytail, security]
updated: 2026-12-07
---

# Conventions & Ponytail Guardrails

## Naming & Placement
- **Tool modules:** `src/tools/<tool-name>/` (e.g., `src/tools/notes/`, `src/tools/telegram/`, `src/tools/skills/`, `src/tools/chat/`).
- **Components & Pages:** `PascalCase.tsx` (`SkillsToolPage.tsx`, `ChatToolPage.tsx`).
- **Services, Stores, Utils:** `camelCase.ts` (`apiClient.ts`, `noteService.ts`, `authStore.ts`).
- **Cloudflare Worker handlers:** Flat domain files under `cloudflare/src/` (`auth.ts`, `notes.ts`, `folders.ts`, `tasks.ts`, `skills.ts`, `r2.ts`, `chat.ts`, `chatRoomDO.ts`).
- **Tests & scripts:** Focused verification scripts/tests under `scripts/` or colocated `*.test.ts` matching source modules.

## Layering & Ponytail Limits
- **Layer order:** `UI Page/Component -> Zustand Store / Service -> apiClient (+ localCache) -> Worker Route Handler -> D1 / R2 / Durable Object`.
- **Allowed:** Direct concrete functions/modules, shared utilities reused in 2+ places (`confirmDialog`, `toast`, `rustSha256Hex`, `telegramDriveService`), explicit TypeScript interfaces for API/DB payloads.
- **Forbidden unless explicitly required:** Single-implementation `IXxx` interfaces, abstract base classes, factories/builders for simple payloads, speculative multi-tenant hooks, or unused config flags.

## Security & Testing Guardrails
- **Password hashing:** PBKDF2-SHA256 with random 16-byte salt and `100000` iterations (Cloudflare Workers Web Crypto maximum).
- **Auth & ACL:** Stateless HMAC-SHA256 JWT (`Authorization: Bearer <jwt>`). Every D1/R2/DO handler must enforce ownership, collaborator (`view` vs `edit` + immutable fields), public `isShared`, or `admin` checks server-side matching legacy [[adr-log]] rules.
- **Path sanitization (Skills export):** Reject `..`, backslashes, drive letters, and leading `/` when naming `.agents/skills/<scope>/<slug>/` or writing via `showDirectoryPicker()`.
- **Testing:** Add 1 focused test for each risky logic path (PBKDF2/JWT & ACL checks, Firestore→D1 data conversion, skill tree/path sanitizer, R2-vs-Telegram size router).

## Skills Vault Structure & Update Rules
- **Source of truth:** Edit `scripts/sync-static-skills.mjs` (catalog + `HEAVY_SKILL_CORES`) and `src/tools/skills/vaultGenerator.ts`; never hand-edit `public/skills/` or `src/tools/skills/staticSkillsManifest.generated.ts`.
- **Unified Flat `agentskills.io` + 2-Tier Branch Tree:** Everything lives inside `.agents/skills/` (and `public/skills/`): Root `manifest.json` (`<= 2.5 KB`, 10 branches) -> `branches/<scope>.json` (`<= 3 KB`) -> flat `<slug>/SKILL.md` (`<= 12 KB`) + verbatim `<slug>/references/upstream-full.md` (when `> 12 KB`) + verbatim `<slug>/scripts/*` (when bundled) + co-located `_scripts/` Vault CLIs (`route-skill.mjs`, `scaffold-skill.mjs`, `ensure-global-stack.*`).
- **Vault CLI:** Route via `node public/skills/_scripts/route-skill.mjs --query "<task>" --json`; scaffold new flat skills with `node public/skills/_scripts/scaffold-skill.mjs --slug <slug> --scope <scope> --with-script node`.
- **Profiles & Conflicts:** Classify every skill as `core`, `stack-specific` (with `stack` tag), or `optional-style`, keep `summary <= 100` chars, and maintain reciprocal `conflictsWith` arrays.
- **Verify:** Run `node scripts/sync-static-skills.mjs`, `node --test scripts/skills-vault.test.mjs`, and `npm.cmd run build` after any update.
