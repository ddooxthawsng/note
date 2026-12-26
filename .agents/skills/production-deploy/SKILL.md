---
name: production-deploy
description: >-
  Use this skill when deploying tool-note to Cloudflare Production, verifying
  release readiness, applying remote D1 schema migrations, auditing Worker
  secrets, or running the zero-downtime Worker + Pages rollout sequence.
---

# Tool Note — Zero-Downtime Production Deploy

Canonical script: [`scripts/deploy-production.mjs`](../../../scripts/deploy-production.mjs)

## Strict Rollout Order

1. **verify** — Run `cargo test --lib --quiet`, `cargo check --target wasm32-unknown-unknown --quiet`, all `node --test scripts/*.test.mjs`, and `npm.cmd run build`.
2. **d1** — Probe remote `tool-note-db` schema (`sqlite_master` + `PRAGMA table_info`) and apply pending DDL migrations **before** deploying the new Worker. Strictly skips `0003_*` (historical local dump) and seed-only SQL (`0002_*`, `0006_*`).
3. **secrets** — Run `wrangler secret list --format json` (names only). Hard-fails if `JWT_SECRET` is missing; warns if `BUILD_K8S_ENC_KEY` is unset.
4. **worker** — Deploy Pure Rust Cloudflare Worker (`tool-note-api`).
5. **pages** — Verify `dist/index.html` and `dist/_headers`, then deploy Cloudflare Pages (`thangdo-note`, branch `main`).
6. **health** — Poll `GET https://tool-note-api.thangdo-note.workers.dev/api/health` (`ok === true && service === 'tool-note-api'`) and print post-deploy reminders (`AGENT_VERSION`, Super Admin password rotation, optional R2 `FILES_BUCKET`).

## Standard Commands

- **Preview plan safely (no remote mutations):**
  ```powershell
  node scripts/deploy-production.mjs --dry-run
  ```
- **Run local verification gate only:**
  ```powershell
  node scripts/deploy-production.mjs --verify-only
  ```
- **Full interactive production deploy (only when user explicitly confirms):**
  ```powershell
  node scripts/deploy-production.mjs
  ```
- **Deploy with explicit migration(s) after verifying:**
  ```powershell
  node scripts/deploy-production.mjs --skip-verify --migrations 0013 --yes
  ```

## Safety Stop-Conditions

- **NEVER** run live remote deploys or remote D1 SQL unless the user explicitly asked to deploy to production.
- **NEVER** run `wrangler d1 migrations apply --remote` blindly on `tool-note-db` (historical migrations were applied via `wrangler d1 execute --file` without populating `d1_migrations`).
- **NEVER** apply `cloudflare/migrations/0003_*.sql`.
- **NEVER** rotate `JWT_SECRET` while `BUILD_K8S_ENC_KEY` is unset if `v1:` encrypted secrets exist in D1.
- If the script aborts with `partial` migration status, stop and report the exact `alreadyPresent` / `missing` objects; apply only the missing SQL statements manually.

## Verification

After any edit to the deploy workflow, script, rule, or `.bat` files:

```powershell
node scripts/deploy-production.mjs --dry-run
node scripts/deploy-production.mjs --verify-only
```
