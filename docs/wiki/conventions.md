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
- **Path sanitization (Skills export):** Reject `..`, backslashes, drive letters, and leading `/` when naming `.agents/skills/<slug>/` or writing via `showDirectoryPicker()`.
- **Testing:** Add 1 focused test for each risky logic path (PBKDF2/JWT & ACL checks, Firestore→D1 data conversion, skill tree/path sanitizer, R2-vs-Telegram size router).
