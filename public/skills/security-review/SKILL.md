---
name: security-review
profile: stack-specific
stack: security
description: Web and API AppSec checklist covering secrets, input validation, SQLi, AuthN/AuthZ, XSS, CSRF, rate limiting, sensitive data, and dependencies.
references:
  - references/upstream-full.md
---

# Security Review (Web & API Core Checklist)

> Note: Focus exclusively on Web, Spring Boot / Java, Angular / React, and REST API AppSec controls below. Skip any unrelated blockchain/Solana sections in the full upstream file.

## 1. Secrets, Data Exposure & Dependencies
- **Zero hardcoded secrets:** Read API keys, JWT signing secrets, and DB passwords from environment/vault; fail startup if required secrets are missing.
- **Minimize sensitive exposure:** Never log tokens/passwords/PII; return explicit response DTOs (never leak entity fields, stack traces, or internal IDs in error payloads).
- **Dependencies:** Keep lockfiles committed and run `npm audit` / OWASP dependency-check on lockfiles before release.

## 2. Input Validation, SQLi & XSS/CSRF
- **Boundary validation:** Validate types, lengths, ranges, enum allowlists, and file upload MIME/size/path traversal at every controller/API edge.
- **SQL Injection:** Use parameterized queries / named bindings exclusively; resolve dynamic `ORDER BY` / filter columns via hardcoded allowlists only.
- **XSS & CSRF:** Never inject raw HTML (`dangerouslySetInnerHTML` / `bypassSecurityTrustHtml`) without strict sanitization; enforce `httpOnly`, `Secure`, `SameSite` cookies + CSRF tokens for cookie-based auth and strict CORS origins.

## 3. Authentication, Authorization & Rate Limiting
- **Object-level AuthZ (IDOR/BOLA):** Verify resource ownership/tenant/role on **every** endpoint (`@PreAuthorize` + service-layer ownership check), not just UI hiding.
- **Rate limiting & brute force:** Rate-limit login, password reset, OTP, upload, and expensive search endpoints; use constant-time comparisons for tokens/signatures.

## Selective Deep Reference (`references/upstream-full.md` — ~20 KB, DO NOT bulk-read)
Open only the Web/API checklist sections you need (grep `^### ` or read a narrow line range):
- **Checklists 1–8 & 10 (Secrets, Validation, SQLi, Auth, XSS, CSRF, Rate Limit, Deps):** `### 1. Secrets` .. `### 8. Sensitive` & `### 10. Dependency`
> Reference file: [references/upstream-full.md](references/upstream-full.md)
