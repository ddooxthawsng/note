import test from 'node:test'
import './test-typescript.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8')
}

async function loadPermissions() {
  return import('../src/shared/utils/permissions.ts')
}

async function loadChatHelpers() {
  return import('../src/tools/chat/chatHelpers.ts')
}

test('permissions helpers handle admin, sub_admin, user, null, undefined', async () => {
  const {
    ALL_PERMISSIONS_TRUE,
    isSuperAdmin,
    isSubAdmin,
    isStaffAdmin,
    canAssignRoles,
    canManageTargetUser,
    resolveUserPermissions,
  } = await loadPermissions()

  const admin = { role: 'admin', canUpload: false, permissions: { notes: false, buildTool: false } }
  const subAdmin = { role: 'sub_admin', canUpload: false, permissions: { notes: false, buildTool: false } }
  const user = { role: 'user', canUpload: false, permissions: { notes: true, buildTool: false } }

  // isSuperAdmin
  assert.equal(isSuperAdmin(admin), true)
  assert.equal(isSuperAdmin(subAdmin), false)
  assert.equal(isSuperAdmin(user), false)
  assert.equal(isSuperAdmin(null), false)
  assert.equal(isSuperAdmin(undefined), false)

  // isSubAdmin
  assert.equal(isSubAdmin(admin), false)
  assert.equal(isSubAdmin(subAdmin), true)
  assert.equal(isSubAdmin(user), false)
  assert.equal(isSubAdmin(null), false)
  assert.equal(isSubAdmin(undefined), false)

  // isStaffAdmin
  assert.equal(isStaffAdmin(admin), true)
  assert.equal(isStaffAdmin(subAdmin), true)
  assert.equal(isStaffAdmin(user), false)
  assert.equal(isStaffAdmin(null), false)
  assert.equal(isStaffAdmin(undefined), false)

  // canAssignRoles (strictly super admin only)
  assert.equal(canAssignRoles(admin), true)
  assert.equal(canAssignRoles(subAdmin), false)
  assert.equal(canAssignRoles(user), false)
  assert.equal(canAssignRoles(null), false)
  assert.equal(canAssignRoles(undefined), false)

  // canManageTargetUser matrix
  assert.equal(canManageTargetUser(admin, admin), true)
  assert.equal(canManageTargetUser(admin, subAdmin), true)
  assert.equal(canManageTargetUser(admin, user), true)
  assert.equal(canManageTargetUser(admin, { role: undefined }), true)

  assert.equal(canManageTargetUser(subAdmin, admin), false)
  assert.equal(canManageTargetUser(subAdmin, subAdmin), false)
  assert.equal(canManageTargetUser(subAdmin, user), true)
  assert.equal(canManageTargetUser(subAdmin, { role: undefined }), true)
  assert.equal(canManageTargetUser(subAdmin, null), true)

  assert.equal(canManageTargetUser(user, user), false)
  assert.equal(canManageTargetUser(null, user), false)
  assert.equal(canManageTargetUser(undefined, user), false)

  // resolveUserPermissions
  assert.deepEqual(resolveUserPermissions(admin), ALL_PERMISSIONS_TRUE)
  assert.deepEqual(resolveUserPermissions(subAdmin), { ...ALL_PERMISSIONS_TRUE, agentWorkspace: false })
  assert.equal(resolveUserPermissions(user).notes, true)
  assert.equal(resolveUserPermissions(user).buildTool, false)
  assert.equal(resolveUserPermissions(null).notes, false)
  assert.equal(resolveUserPermissions(undefined).notes, false)
})

test('Agent Workspace requires an explicit grant for non-admins and only admin can change it', async () => {
  const { resolveUserPermissions, canEditPermission, permissionPatch, ALL_PERMISSIONS_TRUE } = await loadPermissions()
  const admin = { role: 'admin' }
  const sub = { role: 'sub_admin', permissions: { agentWorkspace: true } }
  for (const role of ['sub_admin', 'user']) {
    const target = { role }
    for (const value of [undefined, false, 1, 'true', true]) {
      assert.equal(resolveUserPermissions({ role, permissions: { agentWorkspace: value } }).agentWorkspace, value === true)
    }
    assert.equal(canEditPermission(sub, target, 'agentWorkspace'), false)
    assert.equal(canEditPermission(admin, target, 'agentWorkspace'), true)
    assert.equal(canEditPermission(admin, target, 'notes'), role === 'user')
    assert.equal('agentWorkspace' in permissionPatch(sub, target, ALL_PERMISSIONS_TRUE), false)
  }
  assert.equal(canEditPermission(admin, admin, 'agentWorkspace'), false)
  assert.deepEqual(permissionPatch(admin, sub, ALL_PERMISSIONS_TRUE), { agentWorkspace: true })
})

test('chatHelpers.canEditOrDeleteChatMessage grants staff moderation', async () => {
  const { canEditOrDeleteChatMessage } = await loadChatHelpers()
  assert.equal(canEditOrDeleteChatMessage({ senderId: 'other' }, 'group', { uid: 'a1', role: 'admin' }), true)
  assert.equal(canEditOrDeleteChatMessage({ senderId: 'other' }, 'group', { uid: 's1', role: 'sub_admin' }), true)
  assert.equal(canEditOrDeleteChatMessage({ senderId: 'other' }, 'dm', { uid: 's1', role: 'sub_admin' }), true)
  assert.equal(canEditOrDeleteChatMessage({ senderId: 'other' }, 'group', { uid: 'u1', role: 'user' }), false)
  assert.equal(canEditOrDeleteChatMessage({ senderId: 'u1' }, 'dm', { uid: 'u1', role: 'user' }), true)
})

test('Static guard: admin-only backend routes remain strictly admin (never staff)', () => {
  for (const rel of ['cloudflare/src/analytics.rs', 'cloudflare/src/telegram.rs']) {
    const src = read(rel)
    assert.ok(!src.includes('authenticate_staff'), `${rel} must NEVER use authenticate_staff`)
    assert.ok(!src.includes('.is_staff('), `${rel} must NEVER use is_staff()`)
    assert.ok(src.includes('authenticate(req, env, false, true, true)'), `${rel} must keep require_admin = true`)
  }

  const configRs = read('cloudflare/src/config.rs')
  assert.ok(!configRs.includes('authenticate_staff'), 'config.rs must NEVER use authenticate_staff')
  assert.ok(!configRs.includes('.is_staff('), 'config.rs must NEVER use is_staff()')
  assert.ok(configRs.includes('user.role != "admin"'), 'config.rs GET must stay strictly admin for sensitive docs')
  assert.ok(configRs.includes('authenticate(req, env, false, true, true)'), 'config.rs PUT must stay require_admin = true')

  const authRs = read('cloudflare/src/auth.rs')
  assert.ok(authRs.includes('pub async fn authenticate_staff'), 'auth.rs must expose authenticate_staff')
  assert.ok(authRs.includes('pub fn validate_staff_user_mutation'), 'auth.rs must expose validate_staff_user_mutation')
  assert.ok(authRs.includes('validate_staff_user_mutation('), 'auth.rs must call validate_staff_user_mutation')
  const metricsIdx = authRs.indexOf('"/api/admin/metrics"')
  assert.ok(metricsIdx >= 0, 'auth.rs must define /api/admin/metrics')
  const metricsSnippet = authRs.slice(metricsIdx, metricsIdx + 220)
  assert.ok(
    metricsSnippet.includes('authenticate(req, env, false, true, true)'),
    '/api/admin/metrics must stay strictly admin-only',
  )
  assert.ok(
    !metricsSnippet.includes('authenticate_staff'),
    '/api/admin/metrics must NEVER use authenticate_staff',
  )

  const aiRs = read('cloudflare/src/ai/mod.rs')
  assert.ok(!aiRs.includes('authenticate_staff'), 'ai/mod.rs must NEVER use authenticate_staff')
  const testModelIdx = aiRs.indexOf('"/api/ai/test-model"')
  assert.ok(testModelIdx >= 0)
  assert.ok(
    aiRs.slice(testModelIdx, testModelIdx + 200).includes('authenticate(req, env, false, true, true)'),
    '/api/ai/test-model must stay strictly admin-only',
  )
  const retentionIdx = aiRs.indexOf('if pathname == "/api/ai/retention" && (method == Method::Put')
  assert.ok(retentionIdx >= 0)
  assert.ok(
    aiRs.slice(retentionIdx, retentionIdx + 200).includes('authenticate(req, env, false, true, true)'),
    'PUT/PATCH /api/ai/retention must stay strictly admin-only',
  )
})

test('Static guard: admin-only frontend surfaces stay strictly isSuperAdmin', () => {
  for (const rel of [
    'src/app/pages/settings/AiSettingsTab.tsx',
    'src/app/pages/settings/StorageTelegramSettingsTab.tsx',
    'src/tools/storage/components/StorageSettingsTab.tsx',
  ]) {
    const src = read(rel)
    assert.ok(src.includes('isSuperAdmin(user)'), `${rel} must gate admin controls with isSuperAdmin(user)`)
    assert.ok(!src.includes('isStaffAdmin('), `${rel} must NOT use isStaffAdmin()`)
  }

  const settings = read('src/app/pages/SettingsPage.tsx')
  assert.ok(
    /id:\s*'cloudflare'[^\n]*visible:\s*isSuper/.test(settings),
    'SettingsPage cloudflare tab must be visible only when isSuper',
  )
  assert.ok(
    settings.includes("activeTab === 'cloudflare' && isSuper"),
    'SettingsPage cloudflare tab panel must render only when isSuper',
  )

  const app = read('src/app/App.tsx')
  const cfRouteIdx = app.indexOf('path="/admin/cloudflare"')
  assert.ok(cfRouteIdx >= 0)
  assert.ok(
    app.slice(cfRouteIdx, cfRouteIdx + 200).includes('isSuperAdmin(user)'),
    'App.tsx /admin/cloudflare redirect must check isSuperAdmin(user)',
  )

  const usersPage = read('src/app/pages/UserManagementPage.tsx')
  assert.ok(usersPage.includes('canAssignRoles('), 'UserManagementPage must gate role changes on canAssignRoles')
  assert.ok(usersPage.includes('canManageTargetUser('), 'UserManagementPage must gate target actions on canManageTargetUser')
  assert.ok(usersPage.includes('CustomSelect'), 'UserManagementPage must use CustomSelect for role dropdown')
  assert.ok(usersPage.includes('bg-brass-soft') && usersPage.includes('text-brass'), 'UserManagementPage must render distinct brass Sub Admin badge')
})
