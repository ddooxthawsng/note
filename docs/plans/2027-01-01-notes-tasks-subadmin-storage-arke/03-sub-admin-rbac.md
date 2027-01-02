---
status: done
module: auth-rbac
tags: [rbac, sub_admin, security, rust]
updated: 2027-01-01
---

# Slice 3 — Role `sub_admin` (Sub Admin) RBAC

## Checklist
- [x] Update `cloudflare/src/domain.rs` (`AuthUser::is_admin`, `is_sub_admin`, `is_staff`, `map_user_row`, `require_feature_permission`, `build_storage_quota_dto`)
- [x] Update `cloudflare/src/auth.rs` (`authenticate_staff`, cache bypass, `validate_staff_user_mutation`, `/api/admin/users` staff-scoped, keep `/api/admin/metrics` admin-only, unit tests)
- [x] Update staff checks in `bootstrap.rs`, `notes.rs`, `build/mod.rs`, `build/helpers.rs`, `chat_room_do.rs`, `chat.rs`, `skills.rs`, `storage/mod.rs`, `storage/helpers.rs`, `ai/mod.rs` (model allowlist only; private AI chat sessions locked to owner/`admin`!)
- [x] Keep strictly admin-only: `analytics.rs`, `telegram.rs`, `config.rs` (PUT + non-allowlisted GET), `ai/mod.rs` (`POST /api/ai/test-model`, `PUT/PATCH /api/ai/retention`), `auth.rs` (`/api/admin/metrics`)
- [x] Update TS helpers: `src/shared/types/user.ts`, `src/shared/utils/permissions.ts`, `src/shared/services/authService.ts`
- [x] Update UI: `SettingsPage.tsx`, `App.tsx`, `CommandPalette.tsx`, `UserManagementPage.tsx`, `PermissionsSettingsTab.tsx`, `BuildToolPage.tsx`, `PodApiToolPage.tsx`, `ChatToolPage.tsx`, `chatHelpers.ts`, `NotesQuickChat.tsx`, `EditorModal.tsx`, `CollaboratorPicker.tsx`
- [x] Keep strictly `isSuperAdmin` on `AiSettingsTab.tsx`, `StorageTelegramSettingsTab.tsx`, `StorageSettingsTab.tsx`, and Cloudflare Monitor tab/route/palette
- [x] Create `scripts/sub-admin-rbac.test.mjs`
- [x] Verify: `cargo check --target wasm32-unknown-unknown` 0 warnings, `31/31` Node tests pass (`sub-admin-rbac` 4/4, `design-system-guard` 15/15, `architecture-security-guard` 12/12), `npm.cmd run build` exit 0; Reviewer Verdict: **Spec ✅ PASS, Quality ✅ APPROVED**.
