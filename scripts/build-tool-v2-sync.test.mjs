import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildCloudProfileBindings,
  computeMonotonicVersionPatch,
  evaluatePendingDeployGuard,
  findRetryStartIndex,
  isAgentVersionAtLeast,
  mapLegacyLocalStoreToCloudPayload,
  mergeCloudProfilesIntoStore,
  planPostBuildK8sActions,
  reconcilePreBuildVersions,
  resolveAutoCloudPairProfileId,
  resolveTargetedK8sFastPath,
  shouldOwnRunSideEffects,
  sliceStepsForRetry,
} from '../src/tools/build/buildSyncEngine.ts'
import {
  detectWorkspacePathsWithAi,
  matchWorkspacePathsHeuristic,
  parseAiPathMatchResponse,
} from '../src/tools/build/workspacePathAi.ts'
import {
  buildCurlFromStructured,
  detectCommandKind,
  extractCurlMethod,
  extractCurlUrl,
  extractTemplateVarKeys,
  maskSecretsInText,
  normalizeMultilineForExec,
  parseCurlOutput,
  parseCurlToStructured,
  prepareCurlForMetadataCapture,
  resolveCommandVariables,
} from '../src/tools/build/curlParser.ts'

test('TC-CONC-01/02/08/09: reconcilePreBuildVersions handles fresh server updates, manual overrides, and non-numeric tags', () => {
  // Stale WS (1.0.4) vs fresh server (1.0.5) -> auto-updates and computes next 1.0.6
  const r1 = reconcilePreBuildVersions({
    templateVars: { FE_SIT: '4', BE_TAG: 'sha-abc' },
    freshServerVars: { FE_SIT: '5', BE_TAG: 'sha-def' },
    varOverrides: {},
    versionStrategy: 'bump-then-build',
  })
  assert.deepEqual(r1.updatedKeys, ['FE_SIT', 'BE_TAG'])
  assert.equal(r1.effectiveVars.FE_SIT, '5')
  assert.equal(r1.effectiveVars.BE_TAG, 'sha-def')
  assert.equal(r1.overrideConflicts.length, 0)

  // Manual override wins even when server moved, emitting conflict warning
  const r2 = reconcilePreBuildVersions({
    templateVars: { FE_SIT: '4' },
    freshServerVars: { FE_SIT: '5' },
    varOverrides: { FE_SIT: '9' },
    versionStrategy: 'bump-then-build',
  })
  assert.equal(r2.overrideConflicts.length, 1)
  assert.equal(r2.overrideConflicts[0].key, 'FE_SIT')
  assert.equal(r2.overrideConflicts[0].overrideValue, '9')
  assert.equal(r2.overrideConflicts[0].serverValue, '5')
})

test('TC-CONC-03/05/06/07 & TC-CANCEL-04/07: computeMonotonicVersionPatch prevents double-bump, preserves peer keys, and supports forceRevert', () => {
  // 2 machines both finished 1.0.5 -> server already has 5 -> skip (no double-bump)
  const rSame = computeMonotonicVersionPatch({
    serverVars: { FE_SIT: '5' },
    plannedUpdates: { FE_SIT: '5' },
  })
  assert.deepEqual(rSame.patch, {})
  assert.deepEqual(rSame.skippedAlreadyAtOrAhead, ['FE_SIT'])

  // Server ahead (6) vs slow machine (5) -> skip (no downgrade)
  const rAhead = computeMonotonicVersionPatch({
    serverVars: { FE_SIT: '6' },
    plannedUpdates: { FE_SIT: '5' },
  })
  assert.deepEqual(rAhead.patch, {})
  assert.deepEqual(rAhead.skippedAlreadyAtOrAhead, ['FE_SIT'])

  // Different service keys merge cleanly without dropping peer updates
  const rPeer = computeMonotonicVersionPatch({
    serverVars: { FE_SIT: '5', BE_SIT: '2' },
    plannedUpdates: { BE_SIT: '3' },
  })
  assert.deepEqual(rPeer.patch, { BE_SIT: '3' })
  assert.deepEqual(rPeer.skippedAlreadyAtOrAhead, [])

  // Intentional Cancel/Revert (forceRevert: true) allows 5 -> 4
  const rRevert = computeMonotonicVersionPatch({
    serverVars: { FE_SIT: '5' },
    plannedUpdates: { FE_SIT: '4' },
    forceRevert: true,
  })
  assert.deepEqual(rRevert.patch, { FE_SIT: '4' })
  assert.deepEqual(rRevert.skippedAlreadyAtOrAhead, [])

  // Non-numeric tag only updates if string differs (no NaN / numeric comparison)
  const rNonNum = computeMonotonicVersionPatch({
    serverVars: { TAG: 'sha-old' },
    plannedUpdates: { TAG: 'sha-new' },
  })
  assert.deepEqual(rNonNum.patch, { TAG: 'sha-new' })
})

test('TC-CANCEL-05/06: evaluatePendingDeployGuard prompts when un-deployed version exists', () => {
  const g1 = evaluatePendingDeployGuard({
    projectId: 'fe',
    envId: 'sit',
    varKey: 'FE_SIT',
    recentBuild: {
      noteId: 'n1',
      projectId: 'fe',
      envId: 'sit',
      varKey: 'FE_SIT',
      previousValue: '4',
      builtValue: '5',
      savedValue: '5',
      builtAt: Date.now(),
    },
    drift: {
      projectId: 'fe',
      projectName: 'FE',
      envId: 'sit',
      envLabel: 'SIT',
      varKey: 'FE_SIT',
      prefix: '1.0.',
      templateValue: '5',
      templateFullTag: '1.0.5',
      k8sTag: '1.0.4',
      status: 'pending-deploy',
      isRevertRisk: false,
    },
  })
  assert.equal(g1.shouldPrompt, true)
  assert.equal(g1.previousValue, '4')
  assert.equal(g1.builtValue, '5')
  assert.equal(g1.k8sTag, '1.0.4')

  const gMatch = evaluatePendingDeployGuard({
    projectId: 'fe',
    envId: 'sit',
    varKey: 'FE_SIT',
    drift: {
      projectId: 'fe',
      projectName: 'FE',
      envId: 'sit',
      envLabel: 'SIT',
      varKey: 'FE_SIT',
      prefix: '1.0.',
      templateValue: '5',
      templateFullTag: '1.0.5',
      k8sTag: '1.0.5',
      status: 'match',
      isRevertRisk: false,
    },
  })
  assert.equal(gMatch.shouldPrompt, false)
})

test('TC-CONC-10: shouldOwnRunSideEffects enforces single originClientId owner', () => {
  assert.equal(shouldOwnRunSideEffects('tab-android', 'tab-android'), true)
  assert.equal(shouldOwnRunSideEffects('tab-android', 'tab-pc'), false)
  assert.equal(shouldOwnRunSideEffects(undefined, 'tab-pc'), false)
})

test('TC-PERF-04: resolveTargetedK8sFastPath skips cluster scan when workload is known', () => {
  const fast = resolveTargetedK8sFastPath({
    projectId: 'fe',
    projectName: 'FE',
    envId: 'sit',
    envLabel: 'SIT',
    varKey: 'FE_SIT',
    prefix: '1.0.',
    templateValue: '5',
    templateFullTag: '1.0.5',
    workload: 'Deployment/fe-app',
    namespace: 'sit',
    container: 'fe-app',
    status: 'pending-deploy',
    isRevertRisk: false,
  })
  assert.equal(fast.canSkipScan, true)
  assert.equal(fast.workload, 'Deployment/fe-app')
  assert.equal(fast.namespace, 'sit')
  assert.equal(fast.container, 'fe-app')

  const slow = resolveTargetedK8sFastPath(undefined)
  assert.equal(slow.canSkipScan, false)
})

test('mapLegacyLocalStoreToCloudPayload strips loopback tokens and separates legacy envVars', () => {
  const mapped = mapLegacyLocalStoreToCloudPayload({
    noteId: 'n1',
    versionStrategy: 'bump-then-build',
    activeProfileId: 'p1',
    profiles: [
      {
        id: 'p1',
        name: 'Máy Cty',
        agentUrl: 'http://127.0.0.1:17420',
        token: 'SECRET_LOOPBACK_TOKEN',
        workspaceRoot: 'C:\\Work',
        shell: 'git-bash',
        buildkitPlain: true,
        maxConcurrentRuns: 3,
        pathOverrides: { fe: 'apps/fe' },
        envVars: { REGISTRY: 'cr.example.com', API_TOKEN: 'tok_xyz' },
        k8sConfigs: {},
        configBindings: {
          n1: {
            workspaceRoot: 'C:\\Work',
            pathOverrides: { fe: 'apps/fe' },
            envVars: { EXTRA_FLAG: '1' },
          },
        },
        updatedAt: 1,
      },
    ],
  })
  assert.equal(mapped.profiles.length, 1)
  assert.equal('token' in mapped.profiles[0], false)
  assert.equal(mapped.legacyEnvVars.REGISTRY, 'cr.example.com')
  assert.equal(mapped.legacyEnvVars.API_TOKEN, 'tok_xyz')
  assert.equal(mapped.legacyEnvVars.EXTRA_FLAG, '1')
  assert.equal(mapped.hasSecretEnvKeys, true)
})

test('TC-PERF-05 & TC-SEC-09: curlParser detects method, normalizes multiline, captures headers, pretty-prints JSON, and masks secrets', () => {
  assert.equal(detectCommandKind('curl -X POST https://api.local/test'), 'curl')
  assert.equal(detectCommandKind('docker ps'), 'shell')
  assert.equal(extractCurlMethod('curl https://api.local/items'), 'GET')
  assert.equal(extractCurlMethod('curl -X PUT https://api.local/items/1'), 'PUT')
  assert.equal(extractCurlMethod('curl -d \'{"a":1}\' https://api.local/items'), 'POST')
  assert.equal(
    normalizeMultilineForExec('curl \\\n  -H "A: B" \\\n  https://x.y'),
    'curl -H "A: B" https://x.y',
  )
  assert.equal(
    normalizeMultilineForExec('curl ^\r\n  -X DELETE ^\r\n  https://x.y'),
    'curl -X DELETE https://x.y',
  )
  assert.equal(prepareCurlForMetadataCapture('curl https://x.y'), 'curl -sS -i https://x.y')
  assert.equal(prepareCurlForMetadataCapture('curl -i https://x.y'), 'curl -i https://x.y')

  const raw = 'HTTP/1.1 100 Continue\r\n\r\nHTTP/2 200 OK\r\ncontent-type: application/json\r\n\r\n{"ok":true}'
  const parsed = parseCurlOutput(raw, 42)
  assert.equal(parsed.statusCode, 200)
  assert.equal(parsed.isJson, true)
  assert.equal(parsed.prettyBody, '{\n  "ok": true\n}')
  assert.equal(parsed.durationMs, 42)
  assert.equal(maskSecretsInText('token=my_secret_123', ['my_secret_123']), 'token=••••••')
})

test('curlParser resolves variables, extracts URL, detects shell operators/flags, and round-trips structured curl', () => {
  assert.deepEqual(
    extractTemplateVarKeys('curl "{{API_URL}}/users/{{USER_ID}}?r={{API_URL}}" -H "Authorization: Bearer {{TOKEN}}"'),
    ['API_URL', 'USER_ID', 'TOKEN'],
  )

  const resolved = resolveCommandVariables(
    'curl "{{API_URL}}/me" -H "Authorization: Bearer {{API_TOKEN}}" -H "X-Miss: {{MISSING_VAR}}"',
    { API_URL: 'https://sit.internal', API_TOKEN: 'super_secret_tok' },
    ['API_TOKEN'],
    ['super_secret_tok'],
  )
  assert.equal(
    resolved.execCommand,
    'curl "https://sit.internal/me" -H "Authorization: Bearer super_secret_tok" -H "X-Miss: {{MISSING_VAR}}"',
  )
  assert.equal(
    resolved.previewCommand,
    'curl "https://sit.internal/me" -H "Authorization: Bearer ••••••" -H "X-Miss: {{MISSING_VAR}}"',
  )
  assert.deepEqual(resolved.missingVars, ['MISSING_VAR'])

  assert.equal(
    extractCurlUrl('curl -X POST -H "Content-Type: application/json" -d \'{"a":1}\' "{{API_URL}}/login"'),
    '{{API_URL}}/login',
  )
  assert.equal(
    extractCurlUrl('curl --url "https://api.example.com/health" -sS'),
    'https://api.example.com/health',
  )
  assert.equal(extractCurlUrl('docker ps'), null)

  // Round-trip structured curl with quotes, headers, flags, and apostrophe in body
  const built = buildCurlFromStructured({
    method: 'POST',
    url: '{{API_URL}}/items',
    headers: [
      { key: 'Content-Type', value: 'application/json' },
      { key: 'Authorization', value: 'Bearer {{API_TOKEN}}' },
    ],
    body: '{"note":"O\'Brien"}',
    insecure: true,
    followRedirects: true,
  })
  const parsed = parseCurlToStructured(built)
  assert.equal(parsed.hasUnsupportedFlags, false)
  assert.equal(parsed.method, 'POST')
  assert.equal(parsed.url, '{{API_URL}}/items')
  assert.equal(parsed.insecure, true)
  assert.equal(parsed.followRedirects, true)
  assert.deepEqual(parsed.headers, [
    { key: 'Content-Type', value: 'application/json' },
    { key: 'Authorization', value: 'Bearer {{API_TOKEN}}' },
  ])
  assert.equal(parsed.body, '{"note":"O\'Brien"}')

  // --json implies POST and adds Content-Type: application/json
  const jsonParsed = parseCurlToStructured('curl --json \'{"ok":true}\' https://api.local/ping')
  assert.equal(jsonParsed.hasUnsupportedFlags, false)
  assert.equal(jsonParsed.method, 'POST')
  assert.equal(jsonParsed.url, 'https://api.local/ping')
  assert.deepEqual(jsonParsed.headers, [{ key: 'Content-Type', value: 'application/json' }])
  assert.equal(jsonParsed.body, '{"ok":true}')

  // Pipe / shell operator detection
  const piped = parseCurlToStructured('curl https://api.local/items | jq .data')
  assert.equal(piped.hasUnsupportedFlags, true)
  assert.ok(piped.unsupportedFlags.includes('shell-operator'))

  // Unsupported flag detection (-F multipart upload)
  const multipart = parseCurlToStructured('curl -F "file=@a.png" https://api.local/upload')
  assert.equal(multipart.hasUnsupportedFlags, true)
  assert.ok(multipart.unsupportedFlags.includes('-F'))
})

test('TC-LEAK-07: buildHubSocket ref-counts grace disconnect, rejects pending RPCs on close/timeout, and cleans up template socket listeners', async () => {
  const { registerHooks } = await import('node:module')
  const createdSockets = []
  const winListeners = new Map()
  const docListeners = new Map()

  class MockWebSocket {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSING = 2
    static CLOSED = 3
    constructor(url) {
      this.url = url
      this.readyState = MockWebSocket.CONNECTING
      this.sent = []
      this.onopen = null
      this.onmessage = null
      this.onclose = null
      this.onerror = null
      createdSockets.push(this)
    }
    send(data) {
      this.sent.push(data)
    }
    close(code, reason) {
      this.readyState = MockWebSocket.CLOSED
      this.closeCode = code
      this.closeReason = reason
      this.onclose?.({ code, reason })
    }
    open() {
      this.readyState = MockWebSocket.OPEN
      this.onopen?.()
    }
  }

  const prevWS = globalThis.WebSocket
  const prevWin = globalThis.window
  const prevDoc = globalThis.document
  const prevNav = globalThis.navigator

  globalThis.WebSocket = MockWebSocket
  globalThis.window = {
    addEventListener(evt, fn) {
      winListeners.set(evt, (winListeners.get(evt) || 0) + 1)
    },
    removeEventListener(evt) {
      winListeners.set(evt, Math.max(0, (winListeners.get(evt) || 0) - 1))
    },
  }
  globalThis.document = {
    hidden: false,
    addEventListener(evt, fn) {
      docListeners.set(evt, (docListeners.get(evt) || 0) + 1)
    },
    removeEventListener(evt) {
      docListeners.set(evt, Math.max(0, (docListeners.get(evt) || 0) - 1))
    },
  }
  try {
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true })
  } catch {
    // ignore if read-only in some environments
  }

  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === '@/shared/lib/apiClient') {
        return { shortCircuit: true, url: 'data:text/javascript,export const AUTH_EXPIRED_EVENT="auth-expired";export const getAuthToken=()=>"tok";export const getWsUrl=(p)=>"wss://example.test"+p;' }
      }
      if (specifier === '@/shared/lib/localCache') {
        return { shortCircuit: true, url: 'data:text/javascript,export const CLIENT_TAB_ID="tab-test-1";' }
      }
      return nextResolve(specifier, context)
    },
  })

  try {
    const hub = await import('../src/tools/build/buildHubSocket.ts')

    // Rapid unmount/remount (StrictMode) keeps a single socket within 250ms grace window
    const u1 = hub.connectBuildHub('u1', {})
    assert.equal(createdSockets.length, 1)
    const ws = createdSockets[0]
    ws.open()
    u1()
    const u2 = hub.connectBuildHub('u1', {})
    await new Promise((r) => setTimeout(r, 300))
    assert.equal(createdSockets.length, 1)
    assert.equal(ws.readyState, MockWebSocket.OPEN)

    // RPC timeout rejects cleanly
    await assert.rejects(
      () => hub.sendBuildRpc('prof-1', { type: 'check_paths' }, 30),
      /quá thời gian/i,
    )

    // Pending RPC rejects immediately when socket closes
    const rpcPromise = hub.sendBuildRpc('prof-1', { type: 'check_paths' }, 5000)
    ws.close(1006, 'drop')
    await assert.rejects(() => rpcPromise, /Mất kết nối Build Hub/i)

    // Unsubscribe all + template live -> listeners detached after grace timer
    const ut = hub.connectBuildTemplateLive('note-1', {})
    assert.equal(createdSockets.length >= 2, true)
    u2()
    ut()
    await new Promise((r) => setTimeout(r, 320))
    assert.equal(winListeners.get('online') || 0, 0)
    assert.equal(winListeners.get('auth-expired') || 0, 0)
    assert.equal(docListeners.get('visibilitychange') || 0, 0)
  } finally {
    hooks.deregister?.()
    globalThis.WebSocket = prevWS
    globalThis.window = prevWin
    globalThis.document = prevDoc
    try {
      Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true })
    } catch {
      // ignore
    }
  }
})

test('findRetryStartIndex & sliceStepsForRetry support combo retry from failed/aborted step and single step', () => {
  // 4-step combo failed at step 3 (Build UAT)
  const fourSteps = [
    { id: 's1', label: 'Build SIT', command: 'docker build sit', completesEnv: undefined },
    { id: 's2', label: 'Push SIT', command: 'docker push sit', completesEnv: 'sit' },
    { id: 's3', label: 'Build UAT', command: 'docker build uat', completesEnv: undefined },
    { id: 's4', label: 'Push UAT', command: 'docker push uat', completesEnv: 'uat' },
  ]
  const failedAt3 = [
    { status: 'success' },
    { status: 'success' },
    { status: 'error' },
    { status: 'pending' },
  ]
  const idx = findRetryStartIndex(failedAt3)
  assert.equal(idx, 2)
  assert.deepEqual(
    sliceStepsForRetry(fourSteps, idx, 'from-step').map((s) => s.label),
    ['Build UAT', 'Push UAT'],
  )
  assert.deepEqual(
    sliceStepsForRetry(fourSteps, idx, 'single-step').map((s) => s.label),
    ['Build UAT'],
  )

  // Multi-tag 3-step combo failed at Push UAT -> preserves completesEnv: 'uat'
  const multiTagSteps = [
    { id: 'm1', label: 'Build Multi-tag', command: 'docker build -t sit -t uat' },
    { id: 'm2', label: 'Push SIT', command: 'docker push sit', completesEnv: 'sit' },
    { id: 'm3', label: 'Push UAT', command: 'docker push uat', completesEnv: 'uat' },
  ]
  const multiIdx = findRetryStartIndex([
    { status: 'success' },
    { status: 'success' },
    { status: 'error' },
  ])
  assert.equal(multiIdx, 2)
  const retryMulti = sliceStepsForRetry(multiTagSteps, multiIdx, 'from-step')
  assert.equal(retryMulti.length, 1)
  assert.equal(retryMulti[0].completesEnv, 'uat')

  // Aborted combo stopped at step 2
  assert.equal(
    findRetryStartIndex([{ status: 'success' }, { status: 'running' }, { status: 'pending' }]),
    1,
  )

  // All steps succeeded -> -1
  assert.equal(findRetryStartIndex([{ status: 'success' }, { status: 'success' }]), -1)
  assert.equal(findRetryStartIndex([]), -1)

  // Out-of-bounds slice -> []
  assert.deepEqual(sliceStepsForRetry(fourSteps, -1, 'from-step'), [])
  assert.deepEqual(sliceStepsForRetry(fourSteps, 4, 'single-step'), [])
})

test('workspacePathAi parses fenced JSON, rejects hallucinated paths, scores heuristics, and falls back gracefully', async () => {
  const scannedDirs = [
    { relPath: 'apps/web-admin', markers: ['package.json', 'vite.config.ts', 'Dockerfile'], hintName: '@acme/fe-portal' },
    { relPath: 'backend/order-svc', markers: ['pom.xml', 'Dockerfile'], hintName: 'order-service' },
    { relPath: 'docs', markers: [] },
  ]
  const projects = [
    { id: 'proj-fe', name: 'FE Portal', kind: 'fe', group: 'APP', defaultRelativePath: 'old/fe' },
    { id: 'proj-be', name: 'Order Service', kind: 'be', group: 'API', defaultRelativePath: 'old/be' },
  ]

  // 1. parseAiPathMatchResponse strips markdown fence, normalizes slashes, rejects hallucinated path
  const raw = '```json\n' + JSON.stringify({
    matches: [
      { projectId: 'proj-fe', relPath: '.\\apps\\web-admin\\', confidence: 'high', reason: 'Khớp package.json @acme/fe-portal' },
      { projectId: 'proj-be', relPath: 'fake/does-not-exist', confidence: 'high', reason: 'Hallucinated' },
      { projectId: 'unknown-proj', relPath: 'docs', confidence: 'low', reason: 'Bad id' },
    ],
  }) + '\n```'
  const parsed = parseAiPathMatchResponse(raw, new Set(['proj-fe', 'proj-be']), scannedDirs)
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].projectId, 'proj-fe')
  assert.equal(parsed[0].relPath, 'apps/web-admin')
  assert.equal(parsed[0].source, 'ai')

  // 2. matchWorkspacePathsHeuristic maps FE & BE accurately
  const heur = matchWorkspacePathsHeuristic(projects, scannedDirs)
  assert.equal(heur.find((s) => s.projectId === 'proj-fe')?.relPath, 'apps/web-admin')
  assert.equal(heur.find((s) => s.projectId === 'proj-be')?.relPath, 'backend/order-svc')

  // 3. detectWorkspacePathsWithAi merges valid AI + heuristic fallback for unmatched project
  const merged = await detectWorkspacePathsWithAi(projects, scannedDirs, async () => raw)
  assert.equal(merged.usedAi, true)
  assert.equal(merged.suggestions.find((s) => s.projectId === 'proj-fe')?.source, 'ai')
  assert.equal(merged.suggestions.find((s) => s.projectId === 'proj-be')?.source, 'heuristic')
  assert.equal(merged.suggestions.find((s) => s.projectId === 'proj-be')?.relPath, 'backend/order-svc')

  // 4. detectWorkspacePathsWithAi falls back completely to heuristic when AI throws
  const fallback = await detectWorkspacePathsWithAi(projects, scannedDirs, async () => {
    throw new Error('403 AI disabled')
  })
  assert.equal(fallback.usedAi, false)
  assert.equal(fallback.aiError, '403 AI disabled')
  assert.equal(fallback.suggestions.length, 2)
  assert.equal(fallback.suggestions.find((s) => s.projectId === 'proj-fe')?.relPath, 'apps/web-admin')
})

test('planPostBuildK8sActions schedules automatic K8s rescan without duplicates or unconfigured envs', () => {
  // autoDeployK8s = false: scan all unique configured completed envs, never auto-deploy
  assert.deepEqual(
    planPostBuildK8sActions({
      completedEnvIds: ['sit', 'uat', 'sit', 'prod'],
      autoDeployK8s: false,
      autoDeployQueue: [
        { envId: 'sit', fullTag: '1.0.10' },
        { envId: 'prod', fullTag: '1.0.2' },
      ],
      configuredEnvIds: ['sit', 'uat'],
    }),
    {
      envsToScan: ['sit', 'uat'],
      autoDeployItems: [],
    },
  )

  // autoDeployK8s = true: auto-deploy configured queued items (deduped), scan remaining configured envs only
  assert.deepEqual(
    planPostBuildK8sActions({
      completedEnvIds: ['sit', 'uat', 'default', 'prod'],
      autoDeployK8s: true,
      autoDeployQueue: [
        { envId: 'sit', fullTag: '1.0.10' },
        { envId: 'sit', fullTag: '1.0.11' },
        { envId: 'prod', fullTag: '1.0.2' },
      ],
      configuredEnvIds: ['sit', 'uat'],
    }),
    {
      envsToScan: ['uat'],
      autoDeployItems: [{ envId: 'sit', fullTag: '1.0.10' }],
    },
  )

  // Empty completed or configured sets produce empty plans
  assert.deepEqual(
    planPostBuildK8sActions({
      completedEnvIds: [],
      autoDeployK8s: true,
      autoDeployQueue: [{ envId: 'sit', fullTag: '1.0.10' }],
      configuredEnvIds: ['sit'],
    }),
    { envsToScan: [], autoDeployItems: [] },
  )
  assert.deepEqual(
    planPostBuildK8sActions({
      completedEnvIds: ['sit'],
      autoDeployK8s: false,
      autoDeployQueue: [],
      configuredEnvIds: [],
    }),
    { envsToScan: [], autoDeployItems: [] },
  )
})

test('buildCloudProfileBindings strips secrets, fileContent, and envVars', () => {
  const bindings = buildCloudProfileBindings(
    {
      id: 'prof_pc1',
      name: 'PC Cty',
      agentUrl: 'http://127.0.0.1:17420',
      token: 'local-loopback-secret',
      workspaceRoot: 'C:\\Work',
      shell: 'git-bash',
      buildkitPlain: true,
      maxConcurrentRuns: 2,
      pathOverrides: { fe: 'apps/fe' },
      envVars: { SECRET_KEY: 'must-not-sync' },
      k8sConfigs: {
        sit: {
          path: 'C:\\kube\\sit.conf',
          sourceType: 'kubeconfig',
          namespace: 'app-sit',
          context: 'ctx-sit',
          token: 'k8s-bearer-secret',
          fileName: 'sit.conf',
          fileContent: 'apiVersion: v1\nclusters: []',
        },
      },
      configBindings: {},
      defaultTemplateId: 'tpl_1',
      updatedAt: 1000,
    },
    'tpl_1',
  )
  assert.equal(bindings.tpl_1.workspaceRoot, 'C:\\Work')
  assert.deepEqual(bindings.tpl_1.pathOverrides, { fe: 'apps/fe' })
  assert.deepEqual(bindings.tpl_1.localK8sOverrides, {
    sit: {
      path: 'C:\\kube\\sit.conf',
      sourceType: 'kubeconfig',
      namespace: 'app-sit',
      context: 'ctx-sit',
    },
  })
  const serialized = JSON.stringify(bindings)
  assert.ok(!serialized.includes('k8s-bearer-secret'))
  assert.ok(!serialized.includes('apiVersion: v1'))
  assert.ok(!serialized.includes('must-not-sync'))
  assert.ok(!serialized.includes('local-loopback-secret'))
})

test('mergeCloudProfilesIntoStore discards blank default on mobile and preserves local secrets on desktop', () => {
  const cloud = [
    {
      id: 'prof_work',
      name: 'PC Cty',
      agentUrl: 'http://127.0.0.1:17420',
      shell: 'git-bash',
      buildkitPlain: true,
      maxConcurrentRuns: 3,
      defaultTemplateId: 'tpl_1',
      hostname: 'DESKTOP-ABC',
      platform: 'win32',
      isDefault: true,
      configBindings: {
        tpl_1: {
          workspaceRoot: 'C:\\Work\\a1',
          pathOverrides: { be: 'services/be' },
          localK8sOverrides: { sit: { path: 'C:\\kube\\sit.conf', namespace: 'sit' } },
        },
      },
      updatedAt: 2000,
    },
  ]

  // Fresh mobile state with blank 'default' placeholder
  const mobileMerged = mergeCloudProfilesIntoStore(
    {
      noteId: 'default-note',
      versionStrategy: 'bump-then-build',
      activeProfileId: 'default',
      profiles: [
        {
          id: 'default',
          name: 'Mặc định',
          agentUrl: 'http://127.0.0.1:17420',
          token: '',
          workspaceRoot: '',
          shell: 'auto',
          buildkitPlain: true,
          maxConcurrentRuns: 2,
          pathOverrides: {},
          envVars: {},
          k8sConfigs: {},
          configBindings: {},
          updatedAt: 1,
        },
      ],
    },
    cloud,
    { isMobileMode: true },
  )
  assert.equal(mobileMerged.profiles.length, 1)
  assert.equal(mobileMerged.activeProfileId, 'prof_work')
  assert.equal(mobileMerged.profiles[0].workspaceRoot, 'C:\\Work\\a1')
  assert.deepEqual(mobileMerged.profiles[0].pathOverrides, { be: 'services/be' })

  // Desktop preserves local token, envVars, and fileContent
  const desktopMerged = mergeCloudProfilesIntoStore(
    {
      noteId: 'tpl_1',
      versionStrategy: 'bump-then-build',
      activeProfileId: 'prof_work',
      profiles: [
        {
          id: 'prof_work',
          name: 'Old Name',
          agentUrl: 'http://127.0.0.1:17420',
          token: 'loopback-tok',
          workspaceRoot: 'C:\\Old',
          shell: 'auto',
          buildkitPlain: true,
          maxConcurrentRuns: 2,
          pathOverrides: {},
          envVars: { LOCAL_ONLY: '123' },
          k8sConfigs: {
            sit: {
              path: 'C:\\Old\\sit.conf',
              sourceType: 'kubeconfig',
              token: 'local-k8s-tok',
              fileName: 'sit.conf',
              fileContent: 'secret-yaml',
            },
          },
          configBindings: {
            tpl_1: {
              workspaceRoot: 'C:\\Old',
              pathOverrides: {},
              k8sConfigs: {
                sit: {
                  path: 'C:\\Old\\sit.conf',
                  sourceType: 'kubeconfig',
                  token: 'local-k8s-tok',
                  fileName: 'sit.conf',
                  fileContent: 'secret-yaml',
                },
              },
            },
          },
          updatedAt: 1000,
        },
      ],
    },
    cloud,
    { isMobileMode: false },
  )
  assert.equal(desktopMerged.profiles[0].token, 'loopback-tok')
  assert.deepEqual(desktopMerged.profiles[0].envVars, { LOCAL_ONLY: '123' })
  assert.equal(desktopMerged.profiles[0].k8sConfigs.sit.path, 'C:\\kube\\sit.conf')
  assert.equal(desktopMerged.profiles[0].k8sConfigs.sit.fileContent, 'secret-yaml')
  assert.equal(desktopMerged.profiles[0].k8sConfigs.sit.token, 'local-k8s-tok')
  assert.equal(desktopMerged.profiles[0].configBindings.tpl_1.k8sConfigs.sit.fileContent, 'secret-yaml')
})

test('resolveAutoCloudPairProfileId prevents default ID collisions across PCs', () => {
  const baseProfile = {
    id: 'default',
    name: 'Mặc định',
    agentUrl: 'http://127.0.0.1:17420',
    token: '',
    workspaceRoot: '',
    shell: 'auto',
    buildkitPlain: true,
    maxConcurrentRuns: 2,
    pathOverrides: {},
    envVars: {},
    k8sConfigs: {},
    configBindings: {},
    updatedAt: 1,
  }
  const cloud = [{ id: 'prof_pcA', hostname: 'PC-A', platform: 'win32' }]

  // Same hostname+platform reuses existing cloud profile
  assert.deepEqual(
    resolveAutoCloudPairProfileId({
      activeProfile: baseProfile,
      cloudProfiles: cloud,
      health: { hostname: 'pc-a', platform: 'win32' },
    }),
    { targetProfileId: 'prof_pcA', needsCreate: false, shouldAdoptId: true },
  )

  // Different PC on 'default' generates unique prof_* ID
  const rNew = resolveAutoCloudPairProfileId({
    activeProfile: baseProfile,
    cloudProfiles: cloud,
    health: { hostname: 'PC-B', platform: 'win32' },
    generateId: () => 'prof_pcB',
  })
  assert.deepEqual(rNew, { targetProfileId: 'prof_pcB', needsCreate: true, shouldAdoptId: true })

  // Existing cloudProfileId wins directly
  assert.deepEqual(
    resolveAutoCloudPairProfileId({
      activeProfile: baseProfile,
      cloudProfiles: cloud,
      health: { hostname: 'PC-X', platform: 'linux', cloudProfileId: 'prof_pcA' },
    }),
    { targetProfileId: 'prof_pcA', needsCreate: false, shouldAdoptId: true },
  )
})

test('isAgentVersionAtLeast compares semver accurately', () => {
  assert.equal(isAgentVersionAtLeast('2.1.0', '2.0.0'), true)
  assert.equal(isAgentVersionAtLeast('2.0.0', '2.0.0'), true)
  assert.equal(isAgentVersionAtLeast('v2.1.0', '2.0.0'), true)
  assert.equal(isAgentVersionAtLeast('1.9.9', '2.0.0'), false)
  assert.equal(isAgentVersionAtLeast(undefined, '2.0.0'), false)
})
