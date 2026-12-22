import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildProfilePathEnvEntries,
  buildProfilePathEnvMap,
  buildProjectPathEnvKey,
  clampMaxConcurrentRuns,
  createProfile,
  deleteProfile,
  exportProfilesJson,
  getActiveProfile,
  getEffectiveProfileForConfig,
  importProfilesJson,
  normalizeBuildStoreState,
  renameProfile,
  resolveTargetCwd,
  updateProfile,
  updateProfileConfigBinding,
} from '../src/tools/build/buildProfiles.ts'

test('normalizeBuildStoreState migrates legacy flat config cleanly', () => {
  const legacy = {
    noteId: 'custom-note-123',
    agentUrl: 'http://127.0.0.1:17420/',
    token: 'secret-token-abc',
    workspaceRoot: 'C:\\Work\\a1-factory',
    shell: 'git-bash',
    versionStrategy: 'build-then-bump',
    pathOverrides: { 'fe-ksg-2': 'D:\\fe\\qlksgtc-fe' },
    buildkitPlain: false,
  }
  const state = normalizeBuildStoreState(legacy)
  assert.equal(state.noteId, 'custom-note-123')
  assert.equal(state.versionStrategy, 'build-then-bump')
  assert.equal(state.profiles.length, 1)
  assert.equal(state.activeProfileId, state.profiles[0].id)

  const active = getActiveProfile(state)
  assert.equal(active.name, 'Mặc định')
  assert.equal(active.agentUrl, 'http://127.0.0.1:17420')
  assert.equal(active.token, 'secret-token-abc')
  assert.equal(active.workspaceRoot, 'C:\\Work\\a1-factory')
  assert.equal(active.shell, 'git-bash')
  assert.equal(active.buildkitPlain, false)
  assert.deepEqual(active.pathOverrides, { 'fe-ksg-2': 'D:\\fe\\qlksgtc-fe' })
})

test('create, clone, rename, update, and delete profiles respect guards', () => {
  let state = normalizeBuildStoreState({
    workspaceRoot: 'C:\\Work\\office',
    token: 'tok-office',
    pathOverrides: { 'fe-ksg-2': 'C:\\Work\\office\\qlksgtc-fe' },
  })
  const firstId = state.activeProfileId

  // Cannot delete the only profile
  assert.equal(deleteProfile(state, firstId).profiles.length, 1)

  // Clone without token
  state = createProfile(state, { name: 'Laptop Mac', cloneFromId: firstId, includeToken: false })
  assert.equal(state.profiles.length, 2)
  const macProfile = getActiveProfile(state)
  assert.notEqual(macProfile.id, firstId)
  assert.equal(macProfile.name, 'Laptop Mac')
  assert.equal(macProfile.token, '')
  assert.equal(macProfile.workspaceRoot, 'C:\\Work\\office')
  assert.deepEqual(macProfile.pathOverrides, { 'fe-ksg-2': 'C:\\Work\\office\\qlksgtc-fe' })

  // Update & rename
  state = updateProfile(state, macProfile.id, { workspaceRoot: '~/dev/a1-factory', shell: 'zsh' })
  state = renameProfile(state, macProfile.id, 'MacBook Pro')
  assert.equal(getActiveProfile(state).workspaceRoot, '~/dev/a1-factory')
  assert.equal(getActiveProfile(state).shell, 'zsh')
  assert.equal(getActiveProfile(state).name, 'MacBook Pro')

  // Original profile untouched
  const office = state.profiles.find((p) => p.id === firstId)
  assert.equal(office?.workspaceRoot, 'C:\\Work\\office')
  assert.equal(office?.token, 'tok-office')

  // Delete active falls back to remaining profile
  state = deleteProfile(state, macProfile.id)
  assert.equal(state.profiles.length, 1)
  assert.equal(state.activeProfileId, firstId)
})

test('exportProfilesJson strips tokens by default and importProfilesJson merges safely', () => {
  let state = normalizeBuildStoreState({
    workspaceRoot: 'C:\\Work\\a1',
    token: 'super-secret-token',
    pathOverrides: { a: 'D:\\a' },
  })
  const exportedNoToken = exportProfilesJson(state)
  assert.doesNotMatch(exportedNoToken, /super-secret-token/)

  const exportedWithToken = exportProfilesJson(state, true)
  assert.match(exportedWithToken, /super-secret-token/)

  const { state: merged, importedCount } = importProfilesJson(state, exportedNoToken)
  assert.equal(importedCount, 1)
  assert.equal(merged.profiles.length, 2)
  assert.notEqual(merged.profiles[0].id, merged.profiles[1].id)
  assert.equal(getActiveProfile(merged).workspaceRoot, 'C:\\Work\\a1')
  assert.equal(getActiveProfile(merged).token, '')
  assert.equal(merged.profiles[0].token, 'super-secret-token')

  // Single profile JSON import works too
  const singleImport = importProfilesJson(
    merged,
    JSON.stringify({ name: 'Server Linux', workspaceRoot: '/opt/a1', shell: 'bash' }),
  )
  assert.equal(singleImport.importedCount, 1)
  assert.equal(singleImport.state.profiles.length, 3)
  assert.equal(getActiveProfile(singleImport.state).name, 'Server Linux')
  assert.equal(getActiveProfile(singleImport.state).workspaceRoot, '/opt/a1')
})

test('envVars persist, clone, and strip secret keys on default export', () => {
  let state = normalizeBuildStoreState({
    workspaceRoot: 'C:\\Work\\a1',
    envVars: {
      FE_ROOT: 'C:\\Work\\a1\\fe',
      API_TOKEN: 'secret-api-tok',
      DB_PASSWORD: 'secret-password',
      'invalid-key': 'ignored',
    },
  })
  const active = getActiveProfile(state)
  assert.deepEqual(active.envVars, {
    FE_ROOT: 'C:\\Work\\a1\\fe',
    API_TOKEN: 'secret-api-tok',
    DB_PASSWORD: 'secret-password',
  })

  state = createProfile(state, { name: 'Clone', cloneFromId: active.id, includeToken: false })
  assert.deepEqual(getActiveProfile(state).envVars, active.envVars)

  const exportedClean = exportProfilesJson(state, false)
  assert.match(exportedClean, /FE_ROOT/)
  assert.doesNotMatch(exportedClean, /secret-api-tok/)
  assert.doesNotMatch(exportedClean, /secret-password/)

  const exportedFull = exportProfilesJson(state, true)
  assert.match(exportedFull, /secret-api-tok/)
  assert.match(exportedFull, /secret-password/)
})

test('configBindings isolates paths, k8sConfigs, and envVars per (profile, configId)', () => {
  let state = normalizeBuildStoreState({
    workspaceRoot: 'C:\\Work\\legacy-a1',
    pathOverrides: { 'fe-ksg': 'C:\\Work\\legacy-a1\\fe-ksg' },
    envVars: { REGISTRY_USER: 'legacy-user', API_TOKEN: 'legacy-tok' },
    defaultTemplateId: 'cfg-a',
  })
  const profId = state.activeProfileId

  // Legacy fallback works for defaultTemplateId (cfg-a)
  const effAInit = getEffectiveProfileForConfig(getActiveProfile(state), 'cfg-a')
  assert.equal(effAInit.workspaceRoot, 'C:\\Work\\legacy-a1')
  assert.deepEqual(effAInit.pathOverrides, { 'fe-ksg': 'C:\\Work\\legacy-a1\\fe-ksg' })

  // A 2nd config (cfg-b) does NOT leak cfg-a paths or envVars
  const effBInit = getEffectiveProfileForConfig(getActiveProfile(state), 'cfg-b')
  assert.equal(effBInit.workspaceRoot, '')
  assert.deepEqual(effBInit.pathOverrides, {})
  assert.deepEqual(effBInit.k8sConfigs, {})
  assert.deepEqual(effBInit.envVars, {})

  // Update cfg-b independently; cfg-a remains intact and preserved in configBindings
  state = updateProfileConfigBinding(state, profId, 'cfg-b', {
    workspaceRoot: '"D:\\Projects\\xyz"',
    pathOverrides: { api: 'D:\\Projects\\xyz\\api' },
    k8sConfigs: {
      prod: {
        path: 'https://k8s.xyz.local',
        sourceType: 'web-api',
        namespace: 'prod',
        token: 'k8s-secret-b',
        fileName: 'prod.kubeconfig',
        fileContent: 'apiVersion: v1\nclusters:\n- name: prod\n',
      },
    },
    envVars: {
      DEPLOY_ENV: 'xyz-prod',
      DEPLOY_SECRET: 'env-secret-b',
    },
  })

  const profAfterB = getActiveProfile(state)
  const effA = getEffectiveProfileForConfig(profAfterB, 'cfg-a')
  const effB = getEffectiveProfileForConfig(profAfterB, 'cfg-b')

  assert.equal(effA.workspaceRoot, 'C:\\Work\\legacy-a1')
  assert.deepEqual(effA.pathOverrides, { 'fe-ksg': 'C:\\Work\\legacy-a1\\fe-ksg' })
  assert.equal(effB.workspaceRoot, 'D:\\Projects\\xyz')
  assert.deepEqual(effB.pathOverrides, { api: 'D:\\Projects\\xyz\\api' })
  assert.equal(effB.k8sConfigs.prod.token, 'k8s-secret-b')
  assert.equal(effB.k8sConfigs.prod.fileName, 'prod.kubeconfig')
  assert.match(effB.k8sConfigs.prod.fileContent, /apiVersion: v1/)
  assert.equal(effB.envVars.DEPLOY_SECRET, 'env-secret-b')

  // Default export strips tokens, fileContent, & secret envVars inside configBindings (keeps fileName)
  const exportedClean = exportProfilesJson(state, false)
  assert.match(exportedClean, /DEPLOY_ENV/)
  assert.match(exportedClean, /prod\.kubeconfig/)
  assert.match(exportedClean, /D:\\\\Projects\\\\xyz/)
  assert.doesNotMatch(exportedClean, /k8s-secret-b/)
  assert.doesNotMatch(exportedClean, /apiVersion: v1/)
  assert.doesNotMatch(exportedClean, /env-secret-b/)
  assert.doesNotMatch(exportedClean, /legacy-tok/)

  // Full export preserves secrets & fileContent inside configBindings
  const exportedFull = exportProfilesJson(state, true)
  assert.match(exportedFull, /k8s-secret-b/)
  assert.match(exportedFull, /apiVersion: v1/)
  assert.match(exportedFull, /env-secret-b/)

  // Clone copies configBindings deeply
  state = createProfile(state, { name: 'Laptop', cloneFromId: profId, includeToken: false })
  const cloned = getActiveProfile(state)
  assert.equal(getEffectiveProfileForConfig(cloned, 'cfg-b').workspaceRoot, 'D:\\Projects\\xyz')
})

test('buildProfilePathEnvEntries generates WORKSPACE_ROOT and unique PATH_* env vars with interpolation', () => {
  const used = new Set(['WORKSPACE_ROOT'])
  assert.equal(buildProjectPathEnvKey({ id: 'p1', name: 'Đơn vị KSG' }, used), 'PATH_DON_VI_KSG')
  assert.equal(buildProjectPathEnvKey({ id: 'p2', name: 'Đơn vị KSG' }, used), 'PATH_DON_VI_KSG_2')
  assert.equal(buildProjectPathEnvKey({ id: 'p3', name: 'PATH_API' }, used), 'PATH_API')

  const entries = buildProfilePathEnvEntries(
    {
      workspaceRoot: 'C:\\Work\\a1-factory',
      pathOverrides: {
        'be-ksg': '{{WORKSPACE_ROOT}}\\custom\\be-ksg',
        'abs-svc': 'D:\\External\\svc',
      },
      envVars: { EXTRA_DIR: 'sub' },
    },
    [
      { id: 'fe-ksg', name: 'FE KSG', group: 'KSG', kind: 'fe', relativePath: 'qlksgtc-fe' },
      { id: 'be-ksg', name: 'BE KSG', group: 'KSG', kind: 'be', relativePath: 'BE/qlksgtc' },
      { id: 'abs-svc', name: 'Abs Svc', relativePath: 'ignored' },
    ],
  )

  assert.equal(entries.length, 4)
  assert.equal(entries[0].key, 'WORKSPACE_ROOT')
  assert.equal(entries[0].resolvedPath, 'C:\\Work\\a1-factory')

  assert.equal(entries[1].key, 'PATH_FE_KSG')
  assert.equal(entries[1].resolvedPath, 'C:\\Work\\a1-factory\\qlksgtc-fe')

  assert.equal(entries[2].key, 'PATH_BE_KSG')
  assert.equal(entries[2].resolvedPath, 'C:\\Work\\a1-factory\\custom\\be-ksg')

  assert.equal(entries[3].key, 'PATH_ABS_SVC')
  assert.equal(entries[3].resolvedPath, 'D:\\External\\svc')

  const envMap = buildProfilePathEnvMap(entries)
  assert.deepEqual(envMap, {
    WORKSPACE_ROOT: 'C:\\Work\\a1-factory',
    PATH_FE_KSG: 'C:\\Work\\a1-factory\\qlksgtc-fe',
    PATH_BE_KSG: 'C:\\Work\\a1-factory\\custom\\be-ksg',
    PATH_ABS_SVC: 'D:\\External\\svc',
  })

  assert.equal(
    resolveTargetCwd('/opt/work', '{{EXTRA_DIR}}/app', undefined, { EXTRA_DIR: 'services' }),
    '/opt/work/services/app',
  )
})

test('maxConcurrentRuns defaults to 2, clamps to 1..8, persists across clone/export/import', () => {
  assert.equal(clampMaxConcurrentRuns(undefined), 2)
  assert.equal(clampMaxConcurrentRuns(0), 1)
  assert.equal(clampMaxConcurrentRuns(-5), 1)
  assert.equal(clampMaxConcurrentRuns(99), 8)
  assert.equal(clampMaxConcurrentRuns('4'), 4)
  assert.equal(clampMaxConcurrentRuns('bad'), 2)

  let state = normalizeBuildStoreState({ workspaceRoot: 'C:\\Work\\a1' })
  assert.equal(getActiveProfile(state).maxConcurrentRuns, 2)

  state = updateProfile(state, state.activeProfileId, { maxConcurrentRuns: 4 })
  assert.equal(getActiveProfile(state).maxConcurrentRuns, 4)

  state = createProfile(state, { name: 'Clone', cloneFromId: state.activeProfileId })
  assert.equal(getActiveProfile(state).maxConcurrentRuns, 4)

  const exported = exportProfilesJson(state, false)
  assert.match(exported, /"maxConcurrentRuns": 4/)
  const { state: imported } = importProfilesJson(normalizeBuildStoreState(null), exported)
  assert.equal(getActiveProfile(imported).maxConcurrentRuns, 4)
})
