---
status: done
module: agent-workspace
tags: [faro, agent-workspace, m6, live-log, diff, git, skills]
updated: 2027-01-02
---

# FARO Agent Workspace — M6 Plan (Live Log, Diff Viewer, Git Actions & Real Context)

## Slices
- [x] **M6.1** — Live Streaming Log (bounded ring buffer, cursor `POST /local/runs/live`) & Unified Diff Viewer (`POST /local/runs/diff`, `LocalDiffPanel.tsx`, 3-tab `LocalRunReportDialog.tsx`).
- [x] **M6.2** — Safe 1-Click Local Git Actions (`POST /local/runs/git-action`: `rollback-c0`, `apply-patch`, `merge-worktree`, `commit-scoped` with `dryRun` preview; zero `git push`, zero blind `git add -A`).
- [x] **M6.3** — Real `SKILL.md` Injection (3-layer repo → `skills-cache` → `POST /local/skills/sync` with SHA-256 verification) & FARO Notes/Tasks Pro Context (`CreateRunBody.noteId`, D1 HTML-to-plain-text excerpt in `machine_inbox` V2 while preserving exact 8-key `mock-review-v1`).
- [x] **M6.4** — Unit tests, E2E Miniflare smoke tests, security/design-system audit, change shard, and full verification suite.

## Verification Checklist
- [x] `cargo test --manifest-path cloudflare/Cargo.toml --lib --quiet` (`124 passed; 0 failed`)
- [x] `cargo check --manifest-path cloudflare/Cargo.toml --target wasm32-unknown-unknown --quiet` (`exit 0`)
- [x] `worker-build --release` (`exit 0`, `index.js 35.5kb`)
- [x] `node --test "scripts/*.test.mjs"` (`298 passed; 0 failed`)
- [x] `node scripts/workspace-smoke.mjs` (`exit 0`)
- [x] `npm.cmd run build` (`exit 0`, `✓ built in 5.02s`)
