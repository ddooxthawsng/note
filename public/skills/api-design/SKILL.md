---
name: api-design
profile: stack-specific
stack: architecture
description: Production REST API design: plural kebab-case resources, semantic HTTP status codes, pagination, filtering, error envelopes, versioning, and rate limiting.
references:
  - references/upstream-full.md
---

# REST API Design Patterns (Core Checklist)

## 1. Resources, Methods & Semantic Status Codes
- Use plural, lowercase, kebab-case resource nouns (`/api/v1/purchase-orders/{id}/items`); avoid verbs in CRUD URLs.
- Use exact HTTP semantics: `GET` (safe/idempotent), `POST` (`201 Created` + `Location`), `PUT` (full replace), `PATCH` (partial update), `DELETE` (`204 No Content`).
- Return `400`/`422` with structured field-level validation errors (never `200` or `500` for bad client input), `401` vs `403`, `404`, `409` conflict.

## 2. Pagination, Filtering & Error Contracts
- **Never return unbounded collections:** Always paginate list endpoints. Prefer **cursor-based pagination** for large/real-time feeds and **offset-based** (`page`, `size`, `totalElements`) with deterministic `id` tie-breakers for admin tables.
- Standardize response and error envelopes across endpoints (consistent `code`, `message`, `details[]`, `traceId`).
- Document explicit sorting/filtering allowlists (reject unknown sort columns with `400`) and version breaking contract changes (`/v1`, `/v2`).

## Selective Deep Reference (`references/upstream-full.md` — ~13 KB, DO NOT bulk-read)
Open only the section you need (grep `^## ` or read a narrow line range):
- **Response envelope & pagination examples:** `## Response Format` / `## Pagination`
- **Filtering, versioning & rate-limit headers:** `## Filtering, Sorting, and Search`
> Reference file: [references/upstream-full.md](references/upstream-full.md)
