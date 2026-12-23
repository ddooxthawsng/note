import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyOptimisticK8sImageUpdate,
  buildKubectlSetImageCommand,
  buildPreOverwriteLogEntry,
  buildRollbackPatchFromLog,
  compareSchemaWithK8sImages,
  compareVersions,
  extractVersionFromTag,
  isLikelyKubeconfigContent,
  parseYamlImagesFromText,
} from '../src/tools/build/k8sVersionCheck.ts'
import {
  isVisibleOnHome,
  parseStructuredTemplateJson,
  resolveProjectConfigType,
  resolveProjectTabId,
  resolveSchemaTabs,
  serializeBuildTemplateSchema,
} from '../src/tools/build/buildTemplateSchema.ts'
import {
  createProfile,
  exportProfilesJson,
  getActiveProfile,
  importProfilesJson,
  normalizeBuildStoreState,
  updateProfile,
} from '../src/tools/build/buildProfiles.ts'

test('extractVersionFromTag and compareVersions handle prefixes, digests, and dotted numbers', () => {
  assert.equal(extractVersionFromTag('1.0.82', '1.0.'), '82')
  assert.equal(extractVersionFromTag('v1.0.82', '1.0.'), '82')
  assert.equal(extractVersionFromTag('1.0.82@sha256:abcdef', '1.0.'), '82')
  assert.equal(extractVersionFromTag('2.3.4', ''), '2.3.4')

  assert.equal(compareVersions('82', '80'), 1)
  assert.equal(compareVersions('79', '80'), -1)
  assert.equal(compareVersions('80', '80'), 0)
  assert.equal(compareVersions('1.2.10', '1.2.2'), 1)
  assert.equal(compareVersions('1.0', '1.0.0'), 0)
  assert.equal(compareVersions('latest', '1.0.0'), null)
})

test('isLikelyKubeconfigContent distinguishes kubeconfig from manifests', () => {
  assert.equal(
    isLikelyKubeconfigContent('apiVersion: v1\nkind: Config\nclusters:\n- name: sit\n'),
    true,
  )
  assert.equal(
    isLikelyKubeconfigContent('apiVersion: v1\ncurrent-context: sit-ctx\n'),
    true,
  )
  assert.equal(
    isLikelyKubeconfigContent('apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n'),
    false,
  )
  assert.equal(isLikelyKubeconfigContent('image:\n  repository: app\n  tag: 1.0.1\n'), false)
})

test('compareSchemaWithK8sImages classifies match, k8s-ahead, template-ahead (revert risk), diff, and not-found', () => {
  const schema = {
    schemaVersion: 1,
    environments: [
      { id: 'sit', label: 'SIT', color: 'amber' },
      { id: 'uat', label: 'UAT', color: 'teal' },
    ],
    variables: [
      { key: 'FE_MATCH_SIT', value: '80', isNumeric: true, prefix: '1.0.', projectId: 'fe-match', envId: 'sit' },
      { key: 'FE_AHEAD_SIT', value: '10', isNumeric: true, prefix: '1.0.', projectId: 'fe-ahead', envId: 'sit' },
      { key: 'BE_REVERT_SIT', value: '63', isNumeric: true, prefix: '1.0.', projectId: 'be-revert', envId: 'sit' },
      { key: 'FE_DIFF_SIT', value: '5', isNumeric: true, prefix: '1.0.', projectId: 'fe-diff', envId: 'sit' },
      { key: 'FE_MISS_SIT', value: '1', isNumeric: true, prefix: '1.0.', projectId: 'fe-miss', envId: 'sit' },
      { key: 'FE_MATCH_UAT', value: '9', isNumeric: true, prefix: '1.0.', projectId: 'fe-match', envId: 'uat' },
    ],
    setupItems: [],
    projects: [
      {
        id: 'fe-match',
        name: 'FE Match',
        group: 'KSG',
        kind: 'fe',
        relativePath: 'qlksgtc-fe',
        envs: [
          {
            envId: 'sit',
            versionVarKey: 'FE_MATCH_SIT',
            commands: ['docker build -t cr1.example.com/sit/qlksgtc-fe:1.0.{{FE_MATCH_SIT}} .'],
          },
          {
            envId: 'uat',
            versionVarKey: 'FE_MATCH_UAT',
            commands: ['docker build -t cr1.example.com/uat/qlksgtc-fe:1.0.{{FE_MATCH_UAT}} .'],
          },
        ],
        combos: [],
      },
      {
        id: 'fe-ahead',
        name: 'FE Ahead',
        group: 'KSG',
        kind: 'fe',
        relativePath: 'ahead-fe',
        envs: [
          {
            envId: 'sit',
            versionVarKey: 'FE_AHEAD_SIT',
            commands: ['docker build -t cr1.example.com/sit/ahead-fe:1.0.{{FE_AHEAD_SIT}} .'],
          },
        ],
        combos: [],
      },
      {
        id: 'be-revert',
        name: 'BE Revert',
        group: 'KSG',
        kind: 'be',
        relativePath: 'BE/revert-mod',
        envs: [
          {
            envId: 'sit',
            versionVarKey: 'BE_REVERT_SIT',
            commands: ['echo "custom build without docker -t"'],
          },
        ],
        combos: [],
      },
      {
        id: 'fe-diff',
        name: 'FE Diff',
        group: 'KSG',
        kind: 'fe',
        relativePath: 'diff-fe',
        envs: [
          {
            envId: 'sit',
            versionVarKey: 'FE_DIFF_SIT',
            commands: ['docker build -t cr1.example.com/sit/diff-fe:1.0.{{FE_DIFF_SIT}} .'],
          },
        ],
        combos: [],
      },
      {
        id: 'fe-miss',
        name: 'FE Missing',
        group: 'KSG',
        kind: 'fe',
        relativePath: 'missing-fe',
        envs: [
          {
            envId: 'sit',
            versionVarKey: 'FE_MISS_SIT',
            commands: ['docker build -t cr1.example.com/sit/missing-fe:1.0.{{FE_MISS_SIT}} .'],
          },
        ],
        combos: [],
      },
    ],
  }

  const resolvedVars = {
    FE_MATCH_SIT: '80',
    FE_AHEAD_SIT: '10',
    BE_REVERT_SIT: '63',
    FE_DIFF_SIT: '5',
    FE_MISS_SIT: '1',
    FE_MATCH_UAT: '9',
  }

  const items = compareSchemaWithK8sImages(schema, resolvedVars, {
    sit: [
      { image: 'cr1.example.com/sit/qlksgtc-fe:1.0.80', repo: 'cr1.example.com/sit/qlksgtc-fe', tag: '1.0.80', workload: 'Deployment/qlksgtc-fe', container: 'web' },
      { image: 'cr1.example.com/sit/ahead-fe:1.0.15', repo: 'cr1.example.com/sit/ahead-fe', tag: '1.0.15', sourceFile: 'ahead.yml' },
      // Matches via `${relBase}-service` fallback
      { image: 'other.registry/ns/revert-mod-service:1.0.60', repo: 'other.registry/ns/revert-mod-service', tag: '1.0.60', workload: 'Deployment/revert-mod', container: 'api' },
      { image: 'cr1.example.com/sit/diff-fe:hotfix-abc', repo: 'cr1.example.com/sit/diff-fe', tag: 'hotfix-abc' },
    ],
  })

  // Only `sit` was provided in imagesByEnv, so `uat` is not included
  assert.equal(items.length, 5)
  const byKey = new Map(items.map((i) => [i.varKey, i]))

  assert.equal(byKey.get('FE_MATCH_SIT')?.status, 'match')
  assert.equal(byKey.get('FE_MATCH_SIT')?.isRevertRisk, false)
  assert.equal(byKey.get('FE_MATCH_SIT')?.container, 'web')
  assert.equal(byKey.get('FE_MATCH_SIT')?.targetImage, 'cr1.example.com/sit/qlksgtc-fe:1.0.80')

  assert.equal(byKey.get('FE_AHEAD_SIT')?.status, 'k8s-ahead')
  assert.equal(byKey.get('FE_AHEAD_SIT')?.k8sExtractedValue, '15')
  assert.equal(byKey.get('FE_AHEAD_SIT')?.isRevertRisk, false)

  assert.equal(byKey.get('BE_REVERT_SIT')?.status, 'template-ahead')
  assert.equal(byKey.get('BE_REVERT_SIT')?.isRevertRisk, true)
  assert.equal(byKey.get('BE_REVERT_SIT')?.matchedBy, 'relative-path')
  assert.equal(byKey.get('BE_REVERT_SIT')?.k8sExtractedValue, '60')
  assert.equal(byKey.get('BE_REVERT_SIT')?.container, 'api')
  assert.equal(byKey.get('BE_REVERT_SIT')?.targetImage, 'other.registry/ns/revert-mod-service:1.0.63')

  const cmd = buildKubectlSetImageCommand({
    workload: 'Deployment/revert-mod',
    container: 'api',
    image: 'other.registry/ns/revert-mod-service:1.0.63',
    namespace: 'dtnn-sit',
    kubeconfigPath: '"C:\\kube\\sit.kubeconfig"',
    context: 'sit-ctx',
  })
  assert.equal(
    cmd,
    'kubectl --kubeconfig "C:\\kube\\sit.kubeconfig" --context sit-ctx -n dtnn-sit set image Deployment/revert-mod api=other.registry/ns/revert-mod-service:1.0.63',
  )

  assert.equal(byKey.get('FE_DIFF_SIT')?.status, 'diff')
  assert.equal(byKey.get('FE_DIFF_SIT')?.isRevertRisk, false)

  assert.equal(byKey.get('FE_MISS_SIT')?.status, 'not-found')
  assert.equal(byKey.get('FE_MISS_SIT')?.isRevertRisk, false)
})

test('compareSchemaWithK8sImages treats recently built versions as pending-deploy instead of revert risk', () => {
  const schema = {
    schemaVersion: 1,
    environments: [{ id: 'sit', label: 'SIT', color: 'amber' }],
    variables: [
      { key: 'FE_KSG_SIT', value: '81', isNumeric: true, prefix: '1.0.', projectId: 'fe-ksg', envId: 'sit' },
    ],
    setupItems: [],
    projects: [
      {
        id: 'fe-ksg',
        name: 'FE KSG',
        group: 'KSG',
        kind: 'fe',
        relativePath: 'qlksgtc-fe',
        envs: [
          {
            envId: 'sit',
            versionVarKey: 'FE_KSG_SIT',
            commands: ['docker build -t cr1.example.com/sit/qlksgtc-fe:1.0.{{FE_KSG_SIT}} .'],
          },
        ],
        combos: [],
      },
    ],
  }

  // Case 1: bump-then-build (80 -> built 81 -> saved 81), K8s still at 80 => pending-deploy (NOT revert risk)
  const bumpThenBuild = compareSchemaWithK8sImages(
    schema,
    { FE_KSG_SIT: '81' },
    {
      sit: [{ image: 'cr1.example.com/sit/qlksgtc-fe:1.0.80', repo: 'cr1.example.com/sit/qlksgtc-fe', tag: '1.0.80', workload: 'Deployment/qlksgtc-fe', container: 'web' }],
    },
    {
      recentBuilds: {
        FE_KSG_SIT: {
          noteId: 'n1',
          projectId: 'fe-ksg',
          envId: 'sit',
          varKey: 'FE_KSG_SIT',
          previousValue: '80',
          builtValue: '81',
          savedValue: '81',
          builtAt: Date.now(),
        },
      },
    },
  )
  assert.equal(bumpThenBuild[0].status, 'pending-deploy')
  assert.equal(bumpThenBuild[0].isRevertRisk, false)
  assert.equal(bumpThenBuild[0].pendingDeployTag, '1.0.81')
  assert.equal(bumpThenBuild[0].targetImage, 'cr1.example.com/sit/qlksgtc-fe:1.0.81')

  // Case 2: same recent build, but K8s rolled back BELOW previousValue (79 < 80) => real revert risk!
  const realRevert = compareSchemaWithK8sImages(
    schema,
    { FE_KSG_SIT: '81' },
    {
      sit: [{ image: 'cr1.example.com/sit/qlksgtc-fe:1.0.79', repo: 'cr1.example.com/sit/qlksgtc-fe', tag: '1.0.79' }],
    },
    {
      recentBuilds: {
        FE_KSG_SIT: {
          noteId: 'n1',
          projectId: 'fe-ksg',
          envId: 'sit',
          varKey: 'FE_KSG_SIT',
          previousValue: '80',
          builtValue: '81',
          savedValue: '81',
          builtAt: Date.now(),
        },
      },
    },
  )
  assert.equal(realRevert[0].status, 'template-ahead')
  assert.equal(realRevert[0].isRevertRisk, true)

  // Case 3: build-then-bump (prev 80, built 80, saved 81):
  // - K8s at 80 => match
  const btbMatch = compareSchemaWithK8sImages(
    schema,
    { FE_KSG_SIT: '81' },
    {
      sit: [{ image: 'cr1.example.com/sit/qlksgtc-fe:1.0.80', repo: 'cr1.example.com/sit/qlksgtc-fe', tag: '1.0.80' }],
    },
    {
      recentBuilds: {
        FE_KSG_SIT: {
          noteId: 'n1',
          projectId: 'fe-ksg',
          envId: 'sit',
          varKey: 'FE_KSG_SIT',
          previousValue: '80',
          builtValue: '80',
          savedValue: '81',
          builtAt: Date.now(),
        },
      },
    },
  )
  assert.equal(btbMatch[0].status, 'match')
  assert.equal(btbMatch[0].isRevertRisk, false)

  // - K8s at 79 (prev 79, built 80, saved 81) => pending-deploy pointing at builtValue (80), NOT 81
  const btbPending = compareSchemaWithK8sImages(
    schema,
    { FE_KSG_SIT: '81' },
    {
      sit: [{ image: 'cr1.example.com/sit/qlksgtc-fe:1.0.79', repo: 'cr1.example.com/sit/qlksgtc-fe', tag: '1.0.79' }],
    },
    {
      recentBuilds: {
        FE_KSG_SIT: {
          noteId: 'n1',
          projectId: 'fe-ksg',
          envId: 'sit',
          varKey: 'FE_KSG_SIT',
          previousValue: '79',
          builtValue: '80',
          savedValue: '81',
          builtAt: Date.now(),
        },
      },
    },
  )
  assert.equal(btbPending[0].status, 'pending-deploy')
  assert.equal(btbPending[0].isRevertRisk, false)
  assert.equal(btbPending[0].targetImage, 'cr1.example.com/sit/qlksgtc-fe:1.0.80')
})

test('buildPreOverwriteLogEntry and buildRollbackPatchFromLog preserve previous values accurately', () => {
  const entry = buildPreOverwriteLogEntry({
    profileId: 'prof_1',
    profileName: 'Máy công ty',
    noteId: 'note_abc',
    sources: ['C:\\kube\\sit.yml', 'C:\\kube\\sit.yml'],
    items: [
      {
        projectId: 'fe-a',
        projectName: 'FE A',
        envId: 'sit',
        envLabel: 'SIT',
        varKey: 'FE_A_SIT',
        prefix: '1.0.',
        templateValue: '10',
        templateFullTag: '1.0.10',
        k8sTag: '1.0.15',
        k8sExtractedValue: '15',
        status: 'k8s-ahead',
        isRevertRisk: false,
      },
      {
        projectId: 'be-b',
        projectName: 'BE B',
        envId: 'sit',
        envLabel: 'SIT',
        varKey: 'BE_B_SIT',
        prefix: '1.0.',
        templateValue: '63',
        templateFullTag: '1.0.63',
        k8sTag: '1.0.60',
        k8sExtractedValue: '60',
        status: 'template-ahead',
        isRevertRisk: true,
      },
    ],
    createdAt: 1700000000000,
  })

  assert.equal(entry.action, 'k8s-overwrite')
  assert.equal(entry.sources.length, 1)
  assert.equal(entry.changes.length, 2)
  assert.equal(entry.changes[0].wasRevertRisk, false)
  assert.equal(entry.changes[1].wasRevertRisk, true)

  const rollbackPatch = buildRollbackPatchFromLog(entry)
  assert.deepEqual(rollbackPatch, {
    FE_A_SIT: '10',
    BE_B_SIT: '63',
  })
})

test('buildProfiles persists, clones, exports, and imports k8sConfigs per machine profile', () => {
  let state = normalizeBuildStoreState({
    workspaceRoot: 'C:\\Work\\a1',
    k8sConfigs: {
      sit: { path: 'C:\\kube\\sit.yml', sourceType: 'kubeconfig', namespace: 'dtnn-sit', context: 'sit-ctx' },
      uat: { path: '  C:\\manifests\\uat  ', sourceType: 'manifest' },
      empty: { path: '   ', sourceType: 'auto' },
    },
  })

  const first = getActiveProfile(state)
  assert.deepEqual(first.k8sConfigs, {
    sit: { path: 'C:\\kube\\sit.yml', sourceType: 'kubeconfig', namespace: 'dtnn-sit', context: 'sit-ctx' },
    uat: { path: 'C:\\manifests\\uat', sourceType: 'manifest' },
  })

  state = createProfile(state, { name: 'Home PC', cloneFromId: first.id, includeToken: false })
  const cloned = getActiveProfile(state)
  assert.deepEqual(cloned.k8sConfigs, first.k8sConfigs)

  state = updateProfile(state, cloned.id, {
    k8sConfigs: {
      sit: { path: '/home/me/.kube/sit.yaml', sourceType: 'auto' },
    },
  })
  assert.deepEqual(getActiveProfile(state).k8sConfigs, {
    sit: { path: '/home/me/.kube/sit.yaml', sourceType: 'auto' },
  })
  // Original untouched
  assert.equal(state.profiles.find((p) => p.id === first.id)?.k8sConfigs.sit.path, 'C:\\kube\\sit.yml')

  const exported = exportProfilesJson(state)
  const { state: importedState, importedCount } = importProfilesJson(state, exported)
  assert.equal(importedCount, 2)
  assert.deepEqual(getActiveProfile(importedState).k8sConfigs, first.k8sConfigs)

  // Windows Explorer "Copy as path" surrounding quotes are stripped cleanly
  const quotedState = normalizeBuildStoreState({
    workspaceRoot: '"C:\\Work\\a1"',
    pathOverrides: { fe: '"D:\\fe\\app"' },
    k8sConfigs: {
      sit: { path: '"C:\\Users\\NEO\\CDT-K8s\\cdtnn-cluster.kubeconfig"', sourceType: 'auto' },
    },
  })
  const quotedActive = getActiveProfile(quotedState)
  assert.equal(quotedActive.workspaceRoot, 'C:\\Work\\a1')
  assert.equal(quotedActive.pathOverrides.fe, 'D:\\fe\\app')
  assert.equal(quotedActive.k8sConfigs.sit.path, 'C:\\Users\\NEO\\CDT-K8s\\cdtnn-cluster.kubeconfig')

  // defaultTemplateId persists & web-api token is stripped when includeTokens=false
  const bound = updateProfile(quotedState, quotedActive.id, {
    defaultTemplateId: 'tpl-viettel-cdt',
    k8sConfigs: {
      prod: {
        path: 'https://k8s-api.example.com:6443',
        sourceType: 'web-api',
        token: 'k8s-secret-bearer',
      },
    },
  })
  assert.equal(getActiveProfile(bound).defaultTemplateId, 'tpl-viettel-cdt')
  const expNoTok = exportProfilesJson(bound, false)
  assert.doesNotMatch(expNoTok, /k8s-secret-bearer/)
  const expWithTok = exportProfilesJson(bound, true)
  assert.match(expWithTok, /k8s-secret-bearer/)
})

test('parseYamlImagesFromText parses K8s image and Helm repository/tag while skipping templates', () => {
  const yaml = `
apiVersion: apps/v1
kind: Deployment
metadata:
  name: qlksgtc-fe
  namespace: dtnn-sit
spec:
  template:
    spec:
      containers:
        - name: web
          image: "cr1.example.com/sit/qlksgtc-fe:1.0.80" # inline comment
        - name: templated
          image: "{{ .Values.image }}"
---
image:
  repository: cr1.example.com/sit/qlksgtc-service
  tag: "1.0.63"
`
  const images = parseYamlImagesFromText(yaml, 'values.yml')
  assert.equal(images.length, 2)
  assert.equal(images[0].repo, 'cr1.example.com/sit/qlksgtc-fe')
  assert.equal(images[0].tag, '1.0.80')
  assert.equal(images[0].workload, 'Deployment/qlksgtc-fe')
  assert.equal(images[0].namespace, 'dtnn-sit')
  assert.equal(images[1].repo, 'cr1.example.com/sit/qlksgtc-service')
  assert.equal(images[1].tag, '1.0.63')
})

test('Schema v2 dynamic tabs and configType round-trip cleanly with v1 fallback', () => {
  const v2 = {
    schemaVersion: 2,
    tabs: [
      { id: 'frontend', label: 'Frontend', configType: 'docker-build', color: 'sky' },
      { id: 'ops', label: 'K8s Ops', configType: 'k8s-ops', color: 'purple' },
      { id: 'scripts', label: 'Scripts', configType: 'script-runner', color: 'emerald' },
    ],
    environments: [{ id: 'sit', label: 'SIT', color: 'amber' }],
    variables: [],
    setupItems: [],
    projects: [
      { id: 'p1', name: 'FE App', group: 'KSG', kind: 'fe', tabId: 'frontend', configType: 'docker-build', relativePath: 'fe', envs: [], combos: [] },
      { id: 'p2', name: 'Sync Script', group: 'KSG', kind: 'custom', tabId: 'scripts', relativePath: '.', envs: [], combos: [] },
    ],
  }
  const parsed = parseStructuredTemplateJson(serializeBuildTemplateSchema(v2))
  assert.ok(parsed)
  assert.equal(parsed.schemaVersion, 2)
  const tabs = resolveSchemaTabs(parsed)
  assert.equal(tabs.length, 3)
  assert.equal(resolveProjectTabId(parsed.projects[0], tabs), 'frontend')
  assert.equal(resolveProjectConfigType(parsed.projects[0], tabs), 'docker-build')
  assert.equal(resolveProjectTabId(parsed.projects[1], tabs), 'scripts')
  assert.equal(resolveProjectConfigType(parsed.projects[1], tabs), 'script-runner')

  // v1 fallback derives tabs from kind automatically
  const v1 = parseStructuredTemplateJson(JSON.stringify({
    schemaVersion: 1,
    environments: [{ id: 'sit', label: 'SIT', color: 'amber' }],
    variables: [],
    setupItems: [],
    projects: [
      { id: 'be-1', name: 'BE 1', group: 'KSG', kind: 'be', relativePath: 'BE/1', envs: [], combos: [] },
    ],
  }))
  assert.ok(v1)
  const derived = resolveSchemaTabs(v1)
  assert.equal(derived.length, 1)
  assert.equal(derived[0].id, 'be')
  assert.equal(derived[0].configType, 'docker-build')
})

test('showOnHome visibility flag round-trips on tabs, projects, and setupItems', () => {
  const schema = {
    schemaVersion: 2,
    tabs: [
      { id: 'frontend', label: 'Frontend', configType: 'docker-build', color: 'sky' },
      { id: 'hidden-tab', label: 'Hidden', configType: 'script-runner', color: 'emerald', showOnHome: false },
    ],
    environments: [{ id: 'sit', label: 'SIT', color: 'amber' }],
    variables: [],
    setupItems: [
      { id: 's1', name: 'Shown setup', cwdMode: 'root', commands: ['echo 1'], maskSecrets: false },
      { id: 's2', name: 'Hidden setup', cwdMode: 'root', commands: ['echo 2'], maskSecrets: false, showOnHome: false },
    ],
    projects: [
      { id: 'p1', name: 'Visible', group: 'KSG', kind: 'fe', tabId: 'frontend', relativePath: 'fe', envs: [], combos: [] },
      { id: 'p2', name: 'Hidden', group: 'KSG', kind: 'be', tabId: 'frontend', showOnHome: false, relativePath: 'be', envs: [], combos: [] },
    ],
  }
  const parsed = parseStructuredTemplateJson(serializeBuildTemplateSchema(schema))
  assert.ok(parsed)
  assert.equal(isVisibleOnHome(parsed.tabs[0]), true)
  assert.equal(isVisibleOnHome(parsed.tabs[1]), false)
  assert.equal(isVisibleOnHome(parsed.setupItems[0]), true)
  assert.equal(isVisibleOnHome(parsed.setupItems[1]), false)
  assert.equal(isVisibleOnHome(parsed.projects[0]), true)
  assert.equal(isVisibleOnHome(parsed.projects[1]), false)
})

test('applyOptimisticK8sImageUpdate updates matching workload/container tag immediately and leaves others intact', () => {
  const images = [
    {
      image: 'cr1.example.com/sit/fe:1.0.80',
      repo: 'cr1.example.com/sit/fe',
      tag: '1.0.80',
      workload: 'Deployment/fe',
      namespace: 'sit',
      container: 'web',
    },
    {
      image: 'cr1.example.com/sit/be:1.0.50',
      repo: 'cr1.example.com/sit/be',
      tag: '1.0.50',
      workload: 'Deployment/be',
      namespace: 'sit',
      container: 'api',
    },
  ]

  const updated = applyOptimisticK8sImageUpdate(images, {
    workload: 'Deployment/fe',
    namespace: 'sit',
    container: 'web',
    image: 'cr1.example.com/sit/fe:1.0.81',
  })
  assert.equal(updated.length, 2)
  assert.equal(updated[0].tag, '1.0.81')
  assert.equal(updated[0].image, 'cr1.example.com/sit/fe:1.0.81')
  assert.equal(updated[1].tag, '1.0.50')

  const appended = applyOptimisticK8sImageUpdate(updated, {
    workload: 'Deployment/worker',
    namespace: 'sit',
    container: 'worker',
    image: 'cr1.example.com/sit/worker:1.0.12',
  })
  assert.equal(appended.length, 3)
  assert.equal(appended[2].tag, '1.0.12')
  assert.equal(appended[2].workload, 'Deployment/worker')
})
