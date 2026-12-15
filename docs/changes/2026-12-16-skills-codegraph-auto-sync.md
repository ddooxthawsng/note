---
status: active
module: skills
kind: cli
updated: 2026-12-16
---

# CodeGraph Auto-Index, Incremental Re-Index & Git Hooks in Exported Vault

## Summary
Updated `src/tools/skills/vaultGenerator.ts` and `docs/wiki/tooling-and-setup.md` so exported `AGENTS.md`, `docs/INIT.md`, `docs/wiki/runbook.md`, `.agents/local-tools.json`, and `ensure-global-stack.{ps1,sh}` automate CodeGraph usage, initial indexing, and incremental re-indexing:
- **`AGENTS.md` CodeGraph lifecycle rules:**
  - Auto-bootstrap `codegraph init` once when `.agents/local-tools.json` reports `codegraph.installed: true` and `indexed: false` (`.codegraph/` missing), then refresh via `validate`.
  - Prefer CodeGraph MCP (`codegraph_explore`, `codegraph_node`) or CLI (`codegraph explore`, `codegraph node`, `codegraph callers`, `codegraph impact`, `codegraph affected`) before refactoring or changing signatures.
  - Incremental re-index with `codegraph sync --quiet` (before impact queries after commits/pulls and in the Done Gate after source changes); use `codegraph index --force` only for full rebuilds (replacing the invalid `Re-run codegraph init` advice).
- **`ensure-global-stack.ps1` & `ensure-global-stack.sh`:**
  - Replaced legacy `cargo install` with `npm install -g @colbymchenry/codegraph`.
  - In `init` and `update` modes (opt-out via `-SkipCodegraphIndex` / `--skip-codegraph`; skipped in `validate` / `-ValidateOnly`), automatically run `codegraph init` (if `.codegraph/` is missing) or `codegraph sync --quiet` (if `.codegraph/` exists), then install idempotent non-blocking LF UTF-8 no-BOM Git hooks (`post-commit`, `post-merge`, `post-checkout`).
  - Added `codegraph.auto_sync_hooks` boolean to `.agents/local-tools.json`.

## Verification
- `node --test scripts/skills-vault.test.mjs`
- `node public/skills/_scripts/route-skill.mjs --list-scripts`
- `npm.cmd run build`
