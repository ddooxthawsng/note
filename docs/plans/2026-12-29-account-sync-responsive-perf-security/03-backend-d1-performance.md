---
status: done
module: backend-perf
tags: [performance, rust, d1, cloudflare, caching]
updated: 2026-12-29
---

# Slice 03 — Backend Rust Worker & D1 Performance

- [x] Thread `&Context` through `dispatch` and move post-commit DO broadcasts & retention sweeps to `ctx.wait_until(...)`.
- [x] `GET /api/bootstrap` early `can_notes` check + `ETag`/`304`.
- [x] Disjoint `UNION ALL` in `notes.rs` & `folders.rs`.
- [x] Remove heavy `SELECT *` reads (`notes/reorder`, `build/bootstrap`, `notes/:id` history, `ai/search.rs`, `ai/mod.rs` batch).
- [x] Batch N+1 ownership/delete/chat ACL checks, fix `events.rs` `LOWER(email)` & `chat.rs` `qd-{uid}` PK lookup, parallelize GitHub fetches (`skills.rs`, `trending.rs`).
- [x] Increase `USER_CACHE_TTL_MS`, cache secrets/derived subkeys, use `load_shared_env_cached`, add `ETag`/`304` on `/users/approved`, `/tasks`, `/skills`, optimize `Cargo.toml` release profile.
