---
name: typescript-patterns
profile: stack-specific
stack: typescript
description: Strict TypeScript types, narrowing, discriminated unions, Result/error context, bounded async concurrency, and clean module boundaries.
references:
  - references/upstream-full.md
---

# TypeScript Development Patterns (Core Checklist)

## 1. Strict Mode & Type Design
- Keep `strict: true`, `noUncheckedIndexedAccess`, and `exactOptionalPropertyTypes` where feasible; **ban `any`** (use `unknown` + narrowing).
- Give public APIs, exported functions, and component props explicit types; let local variables infer.
- Model state machines with **discriminated unions** (`type State = { status: 'loading' } | { status: 'error'; error: Error } | { status: 'ready'; data: T }`) rather than bags of optional booleans.

## 2. Boundary Validation, Narrowing & Error Discipline
- **Validate at the boundary, trust inside:** Parse external JSON/params/API payloads at edges via type guards or schemas; use `readonly` by default for DTOs and state snapshots.
- **Explicit errors:** Never swallow exceptions silently; preserve `cause` and return typed `Result` / explicit errors for expected domain failures.
- **Null/Undefined hygiene:** Handle `undefined` from indexed access explicitly instead of non-null assertions (`!`).

## 3. Async & Module Boundaries
- Prefer `Promise.allSettled` for independent fan-out, bound concurrency on batch loops, and pass `AbortSignal` / timeouts for network I/O.
- Keep modules small with named exports; avoid barrel file (`index.ts`) bloat and circular imports; verify incremental `tsc --noEmit`.

## Selective Deep Reference (`references/upstream-full.md` — ~20 KB, DO NOT bulk-read)
Open only the section you need (grep `^## ` or read a narrow line range):
- **Generics, brand types & type-level testing:** `## Type Design` / `## Type-Level Testing`
- **Async cancellation & module split patterns:** `## Async Patterns` / `## Module Boundaries`
> Reference file: [references/upstream-full.md](references/upstream-full.md)
