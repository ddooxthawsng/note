---
name: ecc-api-design
profile: stack-specific
stack: rest-api
description: Production REST API design rules covering plural noun resources, HTTP semantics, status codes, cursor pagination, error envelopes, versioning, and rate limits.
references:
  - references/upstream-full.md
---

# REST API Design Patterns (Core Checklist)

## Core Endpoint & Payload Rules
1. **Resource URLs:** Use plural lowercase kebab-case nouns (`/api/v1/team-members`), max 2 nesting levels; reserve verb sub-routes (`POST /orders/:id/cancel`) only for non-CRUD state transitions.
2. **HTTP Semantics & Status Codes:** Never return `200 OK` with `{ success: false }`. Use `201 Created` (+ `Location`), `204 No Content`, `400` (malformed), `401` (unauthenticated), `403` (forbidden), `404`, `409` (conflict), `422` (validation details), `429` (+ `Retry-After`).
3. **Pagination & Filtering:** Prefer cursor pagination for large/realtime feeds; bound `limit` with server-side maximums; whitelist sort/filter fields.
4. **Error Envelope:** Return consistent machine-readable error codes, human messages, request ID, and per-field validation errors without leaking stack traces.

> **Deep Reference:** Full REST examples, rate-limit headers, and versioning patterns are in [references/upstream-full.md](references/upstream-full.md).
