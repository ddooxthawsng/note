---
status: done
module: security
tags: [security, attt, owasp, build-agent, worker]
updated: 2026-12-29
---

# Slice 01 — Security & ATTT Hardening

- [x] D1 migration `0015_user_preferences_and_perf_indexes.sql`
- [x] Local Build Agent `v2.5.0`: SEC-01 (`isAllowedOrigin`, `/api/pair` cloud JWT verification + rate limit), SEC-03 (`hasDangerousKubeconfigPlugin`, `direct-api` only for inline/cloud `fileContent`), SEC-11 (Pod HTTP SSRF IPv6/redirect hardening), SEC-14.5 (`DANGEROUS_ENV_KEYS`).
- [x] Worker Build & Notes: SEC-02 (`redact_shared_env_for_user`, `check_config_material_access`), SEC-04 (admin-only `shared` shell/token presets, `is_variables_only_build_content_change`).
- [x] FE Blob Preview XSS: SEC-05 (`ensureSafePdfBlob`, `ensureSafeRasterImageBlob`).
- [x] Worker AI: SEC-06 (`enabled_models` enforcement, remove `@cf/` bypass, `sessionId` IDOR check).
- [x] Worker Auth, DO, Chat, Skills, Storage, Headers, Tauri: SEC-07 (`must_change_password`, rate limit eviction + `chgpw`, dummy PBKDF2, strict email/profile validation), SEC-08 (`isTrustedApiUrl`, remove `?token=` from fetch downloads), SEC-09 (`/kick-user` on DO + demotion/password-change kicks), SEC-10 (skills visibility + `https://` validation), SEC-12 (unconditional `WindowsSync` perm), SEC-13 (strip `gemini_api_key` + mask `/api/config/ai` keys), SEC-14 (`LIKE` escaping, `file_blobs.uploaded_by`, WS `Origin` check, `withGlobalTauri: false`).
