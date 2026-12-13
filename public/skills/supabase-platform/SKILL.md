---
name: supabase-platform
profile: stack-specific
stack: postgres
description: PostgreSQL performance (indexes, EXPLAIN ANALYZE, pooling, locking, RLS) and end-to-end Supabase development (@supabase/ssr, CLI migrations, Edge Functions, Storage).
references:
  - references/upstream-full.md
---

# PostgreSQL & Supabase Platform Guide (Core Checklist)

## PostgreSQL Performance & Schema Rules (Any Postgres)
1. **Indexing & Query Plans:** Verify hot queries with `EXPLAIN (ANALYZE, BUFFERS)`; index foreign keys, `WHERE`/`ORDER BY` composite columns (equality first, range last), and use partial/GIN indexes for filtered subsets or JSONB/arrays.
2. **Connection & Lock Hygiene:** Use transaction-mode pooling (Supavisor/PgBouncer) for serverless/Workers; keep transactions short (never hold DB transactions across external HTTP calls); add indexes `CONCURRENTLY` on live tables.
3. **RLS Performance & Security:** Enable RLS on every exposed table, **always index columns referenced in `USING` / `WITH CHECK`**, and wrap functions like `(select auth.uid())` so Postgres caches initPlans per statement instead of per row.

## Supabase Platform Rules
1. **SSR & Auth Safety:** Use `@supabase/ssr` (never deprecated auth-helpers); verify server-side auth with `supabase.auth.getUser()` / verified JWT claims — **never** trust unverified `getSession()` on the server.
2. **Migrations, Edge Functions & Storage:** Manage schema changes via `supabase/migrations/` or declarative `supabase/schemas/` + `supabase db diff`; keep service-role keys strictly server-side; scope Storage policies to authenticated owner paths.

> **Deep Reference:** Full Supabase CLI workflows, declarative schema commands, and troubleshooting guides are in [references/upstream-full.md](references/upstream-full.md).
