---
status: done
module: core
tags: [goal, security, performance, architecture, refactor, p0, p1, p2]
updated: 2026-12-31
---

# Hardening, Performance & Architecture Refactor (`2026-12-31`)

> [!IMPORTANT] Resume Here
> - **Status:** ALL slices (1–4) and discovered items complete. Final verification gate running/verified.
> - **Safety rule:** NEVER run live remote deploys or remote D1 mutations (`--remote`).

## Slice Checklist
| Slice | File | Scope | Status |
| --- | --- | --- | --- |
| 1 | `01-p0-security-and-rust-hygiene.md` | Query-token removal on files, `Cache-Control: private, no-cache`, `USER_CACHE_TTL_MS = 5s` + uncached privileged routes, `POST /api/auth/ws-ticket`, 0 `.unwrap()`, 0 Rust warnings, minor FE hygiene | done |
| 2 | `02-p1-perf-bundle-and-shared-agent.md` | Async `MotionProvider` (`motionFeatures.ts`, `-51.7%` entry bundle) + lazy shell modals + LRU cache caps, `src/shared/utils/clipboard.ts`, `src/shared/agent/agentTransport.ts` (0 `build -> logs` circular imports), Local Build Agent hardening | done |
| 3 | `03-p2-god-component-and-backend-scale.md` | `v2:` HKDF+AAD+`kid` encryption, `ChatRoomDO` distributed `/rate-limit`, D1 migration `0016_note_shares_and_perf.sql`, decompose 4 God components | done |
| 4 | `04-conventions-guards-and-docs-sync.md` | Update `docs/wiki/{conventions,architecture,runbook}.md` + `AGENTS.md`, create `scripts/architecture-security-guard.test.mjs`, create change shard `docs/changes/2026-12-31-core-security-perf-architecture.md` | done |

## Decision Gates
- Zero-downtime WS rollout: Worker `/ws` routes keep temporary `?token=` fallback while all 5 frontend clients migrate to `POST /api/auth/ws-ticket` (`?ticket=`). HTTP routes NEVER accept WS tickets (`purpose == "ws"`).
- Encryption compatibility: `v2:` decrypt falls back to `prev_key` and transparently decrypts legacy `v1:` rows so existing D1 secrets never break.
- Pre-migration D1 safety: `notes.rs`/`folders.rs`/`bootstrap.rs` fall back cleanly to legacy `LIKE` SQL if `note_shares`/`folder_shares` table does not exist yet.

## Discovered During Execution
- [x] Fixed open socket/server handles in `scripts/build-tool-v2-agent.test.mjs` via `trackServerSockets()` helper so `node --test scripts/*.test.mjs` exits cleanly with status 0 (`23/23` passing in ~5.9s).
