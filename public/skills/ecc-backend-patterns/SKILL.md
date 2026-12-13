---
name: ecc-backend-patterns
profile: stack-specific
stack: nodejs
description: Server-side layering (handler -> service -> repository), N+1 query prevention, transactions, cache-aside, and structured error handling for Node/TS APIs.
references:
  - references/upstream-full.md
---

# Backend Architecture Patterns (Core Checklist)

## Layering & Data Access
1. **Strict Layer Responsibilities:** Route handlers parse/validate input and map HTTP responses; services own business transactions; repositories encapsulate SQL/ORM queries.
2. **Database Hygiene:** Eliminate N+1 queries via batch loaders/`WHERE id IN (...)` or explicit joins; select only required columns; wrap multi-write invariants in transactions.
3. **Caching & Resilience:** Use cache-aside with explicit TTL + write invalidation; add timeouts and bounded exponential backoff with jitter on external HTTP calls.
4. **Centralized Error Boundary:** Map typed domain errors to HTTP status codes in one boundary; log structured context (requestId, userId, latency) without secrets.

> **Deep Reference:** Complete Node.js/Next.js code templates and caching layers are in [references/upstream-full.md](references/upstream-full.md).
