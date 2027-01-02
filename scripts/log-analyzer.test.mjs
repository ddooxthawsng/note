import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AGENT_VERSION,
  MAX_CONCURRENT_LOG_STREAMS,
  MAX_LOG_TAIL_LINES,
  clampTailLines,
  isValidK8sDnsName,
  normalizePodEvent,
  normalizePodSummary,
} from '../public/tool-build-agent.mjs'
import {
  clusterLogErrors,
  filterLogEntries,
  isFrameworkStackLine,
  parseRawLogText,
} from '../src/tools/logs/logParser.ts'
import { redactSensitiveLogText } from '../src/tools/logs/logRedactor.ts'
import {
  MAX_AI_LOG_CONTEXT_CHARS,
  buildAiLogContextPayload,
  formatDiagnosisToJiraMarkdown,
  formatDiagnosisToNoteHtml,
  parseAiDiagnosisResponse,
} from '../src/tools/logs/logPromptBuilder.ts'
import {
  DEFAULT_PINNED_POD_WORKLOADS,
  MAX_RECENT_TARGETS,
  addPinnedWorkload,
  clearRecentK8sTargets,
  doesPodMatchPin,
  extractPodPinKey,
  findPinRank,
  formatPodAge,
  formatRelativeTimeVi,
  isUnhealthyPod,
  loadK8sPickerHistory,
  makeEnvHistoryKey,
  matchPodsForPin,
  recordRecentK8sTarget,
  removePinnedWorkload,
  removeRecentK8sTarget,
  resetPinnedWorkloadsToDefault,
  resolvePreferredPod,
  saveLastK8sPickerState,
  setShowOnlyPinnedPods,
  togglePinnedWorkload,
} from '../src/tools/logs/k8sPickerHistory.ts'

test('Agent v2.6.0 K8s DNS validation and tail clamping', () => {
  assert.equal(AGENT_VERSION, '2.6.0')
  assert.equal(MAX_CONCURRENT_LOG_STREAMS, 4)

  assert.equal(isValidK8sDnsName('order-service-7b6f9d8c4d-xk2lm'), true)
  assert.equal(isValidK8sDnsName('sit.app-ns'), true)
  assert.equal(isValidK8sDnsName('-rf'), false)
  assert.equal(isValidK8sDnsName('../secrets'), false)
  assert.equal(isValidK8sDnsName('BAD_NAME'), false)
  assert.equal(isValidK8sDnsName('has space'), false)
  assert.equal(isValidK8sDnsName('a'.repeat(254)), false)

  assert.equal(clampTailLines(0, 500), 500)
  assert.equal(clampTailLines(-10, 500), 500)
  assert.equal(clampTailLines('abc', 500), 500)
  assert.equal(clampTailLines(250, 500), 250)
  assert.equal(clampTailLines(999999, 500), MAX_LOG_TAIL_LINES)
})

test('Agent normalizePodSummary detects CrashLoopBackOff, OOMKilled, ImagePullBackOff, and Deployment owner', () => {
  const crashPod = normalizePodSummary({
    metadata: {
      name: 'order-service-7b6f9d8c4d-abcde',
      namespace: 'sit',
      creationTimestamp: new Date(Date.now() - 60_000).toISOString(),
      ownerReferences: [{ kind: 'ReplicaSet', name: 'order-service-7b6f9d8c4d' }],
    },
    spec: {
      nodeName: 'worker-01',
      containers: [{ name: 'order-service', image: 'registry.local/order:1.2.3' }],
    },
    status: {
      phase: 'Running',
      podIP: '10.244.1.12',
      containerStatuses: [
        {
          name: 'order-service',
          image: 'registry.local/order:1.2.3',
          ready: false,
          restartCount: 7,
          state: { waiting: { reason: 'CrashLoopBackOff' } },
          lastState: { terminated: { reason: 'OOMKilled', exitCode: 137 } },
        },
      ],
    },
  })
  assert.equal(crashPod.ownerWorkload, 'Deployment/order-service')
  assert.equal(crashPod.statusReason, 'CrashLoopBackOff')
  assert.equal(crashPod.restarts, 7)
  assert.equal(crashPod.readyCount, 0)
  assert.equal(crashPod.containers[0].lastTerminationReason, 'OOMKilled')
  assert.equal(crashPod.containers[0].lastExitCode, 137)

  const imgPullPod = normalizePodSummary({
    metadata: { name: 'billing-0', namespace: 'uat' },
    spec: { containers: [{ name: 'billing', image: 'registry.local/billing:bad' }] },
    status: {
      phase: 'Pending',
      containerStatuses: [
        {
          name: 'billing',
          ready: false,
          restartCount: 0,
          state: { waiting: { reason: 'ImagePullBackOff' } },
        },
      ],
    },
  })
  assert.equal(imgPullPod.statusReason, 'ImagePullBackOff')

  const ev = normalizePodEvent({
    type: 'Warning',
    reason: 'BackOff',
    message: 'Back-off restarting failed container',
    count: 14,
    lastTimestamp: '2026-12-26T09:00:00Z',
    source: { component: 'kubelet' },
  })
  assert.equal(ev.type, 'Warning')
  assert.equal(ev.reason, 'BackOff')
  assert.equal(ev.count, 14)
  assert.equal(ev.sourceComponent, 'kubelet')
})

test('logParser groups Spring Boot + Oracle multi-line stack traces and isolates deepest root cause & app frames', () => {
  const sample = [
    '2026-12-26T03:12:01.445123456Z 2026-12-26 10:12:01.445  INFO 1 --- [http-nio-8080-exec-2] c.v.health : GET /actuator/health 200 OK',
    '2026-12-26T03:12:02.100000000Z 2026-12-26 10:12:02.100 ERROR 1 --- [http-nio-8080-exec-5] c.v.o.OrderService : Failed to persist order id=991823',
    'org.springframework.web.util.NestedServletException: Request processing failed',
    '\tat org.springframework.web.servlet.FrameworkServlet.service(FrameworkServlet.java:897)',
    '\tat com.viettel.order.OrderService.saveOrder(OrderService.java:142)',
    'Caused by: java.sql.SQLException: ORA-00060: deadlock detected while waiting for resource',
    '\tat oracle.jdbc.driver.T4CTTIoer11.processError(T4CTTIoer11.java:509)',
    '\tat com.viettel.order.OrderRepo.updateStock(OrderRepo.java:88)',
    '2026-12-26T03:12:03.000Z {"level":"error","msg":"downstream timeout","statusCode":504,"stack_trace":"Error: socket hang up\\n\\tat callGateway (src/gw.ts:44:12)"}',
  ].join('\n')

  const entries = parseRawLogText(sample, { appPackagePrefixes: ['com.viettel.'] })
  assert.equal(entries.length, 3)

  // Health probe marked noise
  assert.equal(entries[0].isNoise, true)
  assert.equal(entries[0].k8sTimestamp, '2026-12-26T03:12:01.445123456Z')

  // Multi-line Java/Oracle stack trace stays in 1 entry
  const javaErr = entries[1]
  assert.equal(javaErr.level, 'ERROR')
  assert.equal(javaErr.isNoise, false)
  assert.equal(javaErr.stackLines.length, 6)
  assert.deepEqual(javaErr.oraCodes, ['ORA-00060'])
  assert.match(javaErr.rootException, /ORA-00060/)
  assert.equal(isFrameworkStackLine('\tat org.springframework.web.servlet.FrameworkServlet.service(FrameworkServlet.java:897)', ['com.viettel.']), true)
  assert.equal(isFrameworkStackLine('\tat com.viettel.order.OrderService.saveOrder(OrderService.java:142)', ['com.viettel.']), false)
  assert.equal(javaErr.appFrames.length >= 2, true)

  // JSON structured line parsed cleanly
  const jsonErr = entries[2]
  assert.equal(jsonErr.level, 'ERROR')
  assert.equal(jsonErr.message, 'downstream timeout')
  assert.deepEqual(jsonErr.httpStatuses, [504])
})

test('clusterLogErrors merges 50 similar errors with dynamic UUIDs/IDs/timestamps', () => {
  const lines = []
  for (let i = 0; i < 50; i += 1) {
    lines.push(
      `2026-12-26 10:00:${String(i % 60).padStart(2, '0')}.100 ERROR c.v.Pay : Timeout calling bank req=550e8400-e29b-41d4-a716-4466554400${String(i).padStart(2, '0')} orderId=${10000 + i}`,
    )
  }
  const entries = parseRawLogText(lines.join('\n'))
  const clusters = clusterLogErrors(entries)
  assert.equal(clusters.length, 1)
  assert.equal(clusters[0].count, 50)
  assert.equal(clusters[0].level, 'ERROR')
})

test('filterLogEntries handles invalid regex safely without throwing', () => {
  const entries = parseRawLogText('2026-12-26 10:00:00.000 ERROR App : boom')
  const res = filterLogEntries(entries, {
    levels: new Set(['FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE', 'UNKNOWN']),
    search: '[unclosed',
    useRegex: true,
    hideNoise: false,
  })
  assert.ok(res.regexError)
  assert.equal(res.entries.length, 1)
})

test('redactSensitiveLogText strips JWT, Bearer, Oracle JDBC, Postgres URL, Cookie, secret kv, machine token, and PEM key', () => {
  const raw = [
    'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
    'jdbc:oracle:thin:app_user/SuperSecret99@db-prod:1521/ORCL',
    'postgres://admin:PgPass123@10.0.0.2:5432/orders',
    'Cookie: JSESSIONID=ABC123DEF456; token=xyz',
    'api_key=sk_live_verysecretvalue999',
    'machineToken=tnm_0123456789abcdef0123456789abcdef',
    '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----',
  ].join('\n')

  const result = redactSensitiveLogText(raw)
  assert.ok(result.redactedCount >= 7)
  assert.equal(result.redactedText.includes('SuperSecret99'), false)
  assert.equal(result.redactedText.includes('PgPass123'), false)
  assert.equal(result.redactedText.includes('sk_live_verysecretvalue999'), false)
  assert.equal(result.redactedText.includes('JSESSIONID'), false)
  assert.equal(result.redactedText.includes('dozjgNryP4J3jVmNHl0w5N'), false)
  assert.equal(result.redactedText.includes('MIIEowIBAAKCAQEA'), false)
  assert.equal(result.redactedText.includes('tnm_0123456789abcdef0123456789abcdef'), false)
  assert.ok(result.countsByType.private_key === 1)
  assert.ok(result.countsByType.oracle_jdbc === 1)
})

test('buildAiLogContextPayload respects char cap, redacts secrets, and formatters escape HTML safely', () => {
  const hugeLines = Array.from({ length: 400 }, (_, i) =>
    `2026-12-26 10:00:00.${String(i % 1000).padStart(3, '0')} ERROR c.v.Worker : Crash #${i} password=LeakMe${i} ${'x'.repeat(80)}`,
  ).join('\n')
  const entries = parseRawLogText(hugeLines)
  const clusters = clusterLogErrors(entries)
  const ctx = buildAiLogContextPayload({
    entries,
    clusters,
    sourceMeta: {
      mode: 'k8s',
      label: 'sit/order-pod',
      namespace: 'sit',
      pod: 'order-pod',
      lastTerminationReason: 'OOMKilled',
      events: [{ type: 'Warning', reason: 'OOMKilled', message: 'Container killed', count: 3, firstTimestamp: '', lastTimestamp: '', sourceComponent: 'kubelet' }],
    },
  })
  assert.ok(ctx.promptText.length <= MAX_AI_LOG_CONTEXT_CHARS)
  assert.equal(ctx.promptText.includes('LeakMe'), false)
  assert.ok(ctx.redaction.redactedCount > 0)
  assert.match(ctx.promptText, /OOMKilled/)

  // Valid fenced JSON
  const parsedJson = parseAiDiagnosisResponse(
    '```json\n{"severity":"high","category":"Database/Oracle","title":"Oracle Deadlock","rootCause":"Lock cycle","evidence":["ORA-00060"],"fixSteps":["Sort row locks"],"verifyCommands":["kubectl logs pod"]}\n```',
    { model: 'm', provider: 'cloudflare', sourceLabel: 'test', redactedCount: 2 },
  )
  assert.equal(parsedJson.severity, 'high')
  assert.equal(parsedJson.title, 'Oracle Deadlock')
  assert.deepEqual(parsedJson.evidence, ['ORA-00060'])

  // Plain Markdown fallback
  const fallback = parseAiDiagnosisResponse('### Root Cause\nOOMKilled due to heap', {
    model: 'm',
    provider: 'cloudflare',
    sourceLabel: 'test',
    redactedCount: 0,
  })
  assert.ok(fallback.rawMarkdown)

  // HTML escaping (XSS safety)
  const xssDiag = {
    ...parsedJson,
    title: '<script>alert(1)</script>',
    rootCause: '<img src=x onerror=alert(2)>',
  }
  const html = formatDiagnosisToNoteHtml(xssDiag)
  assert.equal(html.includes('<script>'), false)
  assert.equal(html.includes('&lt;script&gt;'), true)
  const md = formatDiagnosisToJiraMarkdown(parsedJson, { mode: 'k8s', label: 'sit', namespace: 'sit', pod: 'p1' })
  assert.match(md, /### \[HIGH\] Oracle Deadlock/)
})

test('k8sPickerHistory persists lastState, deduplicates restarted pods by workload, caps at 8, handles remove/clear & corrupt JSON', () => {
  const mem = new Map()
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => {
      mem.set(k, String(v))
    },
  }

  // Corrupt JSON fallback
  mem.set('tool_logs_k8s_history_v1:u1', '{not valid json')
  const empty = loadK8sPickerHistory('u1', storage)
  assert.equal(empty.lastState, null)
  assert.deepEqual(empty.recentTargets, [])

  // Persist lastState
  saveLastK8sPickerState(
    'u1',
    { sourceMode: 'k8s', configId: 'cfg-1', envId: 'sit', namespace: 'ns-a', tailLines: 1000 },
    storage,
  )
  const afterLast = loadK8sPickerHistory('u1', storage)
  assert.equal(afterLast.lastState.sourceMode, 'k8s')
  assert.equal(afterLast.lastState.tailLines, 1000)
  assert.deepEqual(afterLast.recentConfigIds, ['cfg-1'])
  assert.deepEqual(afterLast.recentNamespacesByKey[makeEnvHistoryKey('cfg-1', 'sit')], ['ns-a'])

  // Deduplicate across pod restarts of the same workload
  recordRecentK8sTarget(
    'u1',
    {
      configId: 'cfg-1',
      configLabel: 'Orders',
      envId: 'sit',
      namespace: 'ns-a',
      podName: 'order-svc-aaa-111',
      workload: 'Deployment/order-svc',
      container: 'app',
      usedAt: 100,
    },
    storage,
  )
  recordRecentK8sTarget(
    'u1',
    {
      configId: 'cfg-1',
      configLabel: 'Orders',
      envId: 'sit',
      namespace: 'ns-a',
      podName: 'order-svc-bbb-222',
      workload: 'Deployment/order-svc',
      container: 'app',
      usedAt: 200,
    },
    storage,
  )
  let store = loadK8sPickerHistory('u1', storage)
  assert.equal(store.recentTargets.length, 1)
  assert.equal(store.recentTargets[0].podName, 'order-svc-bbb-222')

  // Cap at MAX_RECENT_TARGETS (8)
  for (let i = 0; i < 12; i += 1) {
    recordRecentK8sTarget(
      'u1',
      {
        configId: 'cfg-1',
        configLabel: 'Orders',
        envId: 'sit',
        namespace: 'ns-a',
        podName: `svc-${i}-pod`,
        workload: `Deployment/svc-${i}`,
        container: 'app',
        usedAt: 300 + i,
      },
      storage,
    )
  }
  store = loadK8sPickerHistory('u1', storage)
  assert.equal(store.recentTargets.length, MAX_RECENT_TARGETS)
  assert.equal(store.recentTargets[0].workload, 'Deployment/svc-11')

  // Remove one & clear all
  const targetId = store.recentTargets[0].id
  store = removeRecentK8sTarget('u1', targetId, storage)
  assert.equal(store.recentTargets.length, MAX_RECENT_TARGETS - 1)
  assert.equal(store.recentTargets.some((t) => t.id === targetId), false)

  store = clearRecentK8sTargets('u1', storage)
  assert.equal(store.recentTargets.length, 0)
  assert.ok(store.lastState)
})

test('resolvePreferredPod prioritizes exact pod -> workload rollout match -> recent target -> first pod, and formats age/unhealthy status', () => {
  const mkPod = (name, ownerWorkload, statusReason = 'Running', opts = {}) => ({
    name,
    namespace: 'sit',
    phase: statusReason === 'Running' ? 'Running' : 'Pending',
    podIP: '10.0.0.1',
    nodeName: 'node-1',
    createdAt: '',
    ageSec: opts.ageSec ?? 120,
    ownerWorkload,
    readyCount: opts.readyCount ?? 1,
    totalContainers: opts.totalContainers ?? 1,
    restarts: opts.restarts ?? 0,
    statusReason,
    containers: opts.containers ?? [{ name: 'app', image: 'img:1', ready: true, restartCount: 0, state: 'running', reason: '', exitCode: null, lastTerminationReason: '', lastExitCode: null }],
    initContainers: [],
  })

  const pods = [
    mkPod('alpha-111', 'Deployment/alpha', 'Running'),
    mkPod('order-new-222', 'Deployment/order-service', 'CrashLoopBackOff', { restarts: 3, readyCount: 0 }),
    mkPod('billing-333', 'Deployment/billing', 'Running', {
      containers: [{ name: 'app', image: 'img:1', ready: true, restartCount: 0, state: 'running', reason: '', exitCode: null, lastTerminationReason: 'OOMKilled', lastExitCode: 137 }],
    }),
  ]

  assert.equal(resolvePreferredPod([], { podName: 'x' }).matchedBy, 'none')
  assert.deepEqual(resolvePreferredPod(pods, { podName: 'billing-333', workload: 'Deployment/alpha' }).matchedBy, 'exact')
  assert.equal(resolvePreferredPod(pods, { podName: 'billing-333', workload: 'Deployment/alpha' }).pod.name, 'billing-333')

  const wlHit = resolvePreferredPod(pods, { podName: 'order-old-999', workload: 'Deployment/order-service' })
  assert.equal(wlHit.matchedBy, 'workload')
  assert.equal(wlHit.pod.name, 'order-new-222')

  const recentHit = resolvePreferredPod(pods, { podName: 'gone', recentWorkloads: ['Deployment/billing'] })
  assert.equal(recentHit.matchedBy, 'recent')
  assert.equal(recentHit.pod.name, 'billing-333')

  const firstHit = resolvePreferredPod(pods, { podName: 'gone' })
  assert.equal(firstHit.matchedBy, 'first')
  assert.equal(firstHit.pod.name, 'alpha-111')

  // Unhealthy detection
  assert.equal(isUnhealthyPod(pods[0]), false)
  assert.equal(isUnhealthyPod(pods[1]), true)
  assert.equal(isUnhealthyPod(pods[2]), true)

  // Age & relative time formatting
  assert.equal(formatPodAge(-1), '—')
  assert.equal(formatPodAge(45), '45s')
  assert.equal(formatPodAge(300), '5m')
  assert.equal(formatPodAge(7200), '2h')
  assert.equal(formatPodAge(172800), '2d')
  assert.equal(formatRelativeTimeVi(1000, 10_000), 'vừa xong')
  assert.equal(formatRelativeTimeVi(0, 180_000), '3p trước')
  assert.equal(formatRelativeTimeVi(0, 7_200_000), '2g trước')
  assert.equal(formatRelativeTimeVi(0, 172_800_000), '2 ngày trước')
})

test('k8sPickerHistory seeds 8 default pinned workloads, preserves explicit empty array, and survives recordRecentK8sTarget', () => {
  const mem = new Map()
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => {
      mem.set(k, String(v))
    },
  }

  // Exact 8 defaults on empty storage
  assert.deepEqual(DEFAULT_PINNED_POD_WORKLOADS, [
    'qldmtc',
    'qldmtc-fe',
    'qldtxdcb',
    'qldtxdcb-fe',
    'qlksgtc',
    'qlksgtc-fe',
    'qlnvkhsk',
    'qlnvkhsk-fe',
  ])
  const empty = loadK8sPickerHistory('u-pin', storage)
  assert.deepEqual(empty.pinnedWorkloads, DEFAULT_PINNED_POD_WORKLOADS)
  assert.equal(empty.showOnlyPinnedPods, true)

  // Legacy JSON without pinnedWorkloads falls back to 8 defaults
  mem.set(
    'tool_logs_k8s_history_v1:u-legacy',
    JSON.stringify({ lastState: null, recentTargets: [], recentConfigIds: [], recentNamespacesByKey: {} }),
  )
  const legacy = loadK8sPickerHistory('u-legacy', storage)
  assert.deepEqual(legacy.pinnedWorkloads, DEFAULT_PINNED_POD_WORKLOADS)
  assert.equal(legacy.showOnlyPinnedPods, true)

  // Explicit empty array preserved (user unpinned everything)
  mem.set(
    'tool_logs_k8s_history_v1:u-cleared',
    JSON.stringify({ pinnedWorkloads: [], showOnlyPinnedPods: false }),
  )
  const cleared = loadK8sPickerHistory('u-cleared', storage)
  assert.deepEqual(cleared.pinnedWorkloads, [])
  assert.equal(cleared.showOnlyPinnedPods, false)

  // CRUD operations
  let st = togglePinnedWorkload('u-pin', 'Deployment/custom-svc', storage)
  assert.equal(st.pinnedWorkloads.includes('custom-svc'), true)
  st = addPinnedWorkload('u-pin', 'CUSTOM-SVC', storage)
  assert.equal(st.pinnedWorkloads.filter((w) => w === 'custom-svc').length, 1)
  st = togglePinnedWorkload('u-pin', 'qldmtc', storage)
  assert.equal(st.pinnedWorkloads.includes('qldmtc'), false)
  st = removePinnedWorkload('u-pin', 'qldmtc-fe', storage)
  assert.equal(st.pinnedWorkloads.includes('qldmtc-fe'), false)
  st = setShowOnlyPinnedPods('u-pin', false, storage)
  assert.equal(st.showOnlyPinnedPods, false)

  // recordRecentK8sTarget preserves pinnedWorkloads and showOnlyPinnedPods
  const beforeRec = st.pinnedWorkloads.slice()
  st = recordRecentK8sTarget(
    'u-pin',
    {
      configId: 'cfg-1',
      configLabel: 'SIT',
      envId: 'sit',
      namespace: 'spec-finance-asset',
      podName: 'custom-svc-abcde-12345',
      workload: 'Deployment/custom-svc',
      container: 'app',
      usedAt: 500,
    },
    storage,
  )
  assert.deepEqual(st.pinnedWorkloads, beforeRec)
  assert.equal(st.showOnlyPinnedPods, false)

  // Reset restores 8 defaults
  st = resetPinnedWorkloadsToDefault('u-pin', storage)
  assert.deepEqual(st.pinnedWorkloads, DEFAULT_PINNED_POD_WORKLOADS)
})

test('pinned workload matching prevents prefix collisions and resolves preferred pinned pod in order', () => {
  const mkPod = (name, ownerWorkload) => ({
    name,
    namespace: 'spec-finance-asset',
    phase: 'Running',
    podIP: '10.0.0.1',
    nodeName: 'node-1',
    createdAt: '',
    ageSec: 60,
    ownerWorkload,
    readyCount: 1,
    totalContainers: 1,
    restarts: 0,
    statusReason: 'Running',
    containers: [],
    initContainers: [],
  })

  const bePod = mkPod('qldmtc-7d8f9a1b2c-x1y2z', 'Deployment/qldmtc')
  const fePod = mkPod('qldmtc-fe-58847fbbc6-4d44c', 'Deployment/qldmtc-fe')
  const orphanRsPod = mkPod('qlksgtc-58847fbbc6-abcde', '')
  const stsPod = mkPod('qlnvkhsk-0', '')
  const depPrefixPod = mkPod('deployment-qldtxdcb-12345678-abcde', 'Deployment/deployment-qldtxdcb')
  const otherPod = mkPod('ckncs-fe-58847fbbc6-4d44c', 'Deployment/ckncs-fe')

  assert.equal(extractPodPinKey(bePod), 'qldmtc')
  assert.equal(extractPodPinKey(fePod), 'qldmtc-fe')
  assert.equal(extractPodPinKey(orphanRsPod), 'qlksgtc')
  assert.equal(extractPodPinKey(stsPod), 'qlnvkhsk')

  // No prefix collision between qldmtc and qldmtc-fe
  assert.equal(doesPodMatchPin(bePod, 'qldmtc'), true)
  assert.equal(doesPodMatchPin(fePod, 'qldmtc'), false)
  assert.equal(doesPodMatchPin(fePod, 'qldmtc-fe'), true)
  assert.equal(doesPodMatchPin(bePod, 'qldmtc-fe'), false)

  // Handles deployment- prefix
  assert.equal(doesPodMatchPin(depPrefixPod, 'qldtxdcb'), true)
  assert.equal(doesPodMatchPin(depPrefixPod, 'qldtxdcb-fe'), false)

  assert.deepEqual(
    matchPodsForPin([bePod, fePod, otherPod], 'qldmtc').map((p) => p.name),
    [bePod.name],
  )
  assert.equal(findPinRank(otherPod, DEFAULT_PINNED_POD_WORKLOADS), -1)
  assert.equal(findPinRank(fePod, DEFAULT_PINNED_POD_WORKLOADS), 1)
  assert.equal(findPinRank(orphanRsPod, DEFAULT_PINNED_POD_WORKLOADS), 4)

  // resolvePreferredPod selects pinned pod in pin order when no exact/workload/recent match
  const res = resolvePreferredPod([otherPod, stsPod, fePod, bePod], {
    pinnedWorkloads: DEFAULT_PINNED_POD_WORKLOADS,
  })
  assert.equal(res.matchedBy, 'pinned')
  assert.equal(res.pod.name, bePod.name)

  // Exact/recent still wins over pinned
  const recentWin = resolvePreferredPod([otherPod, bePod], {
    recentPodNames: [otherPod.name],
    pinnedWorkloads: DEFAULT_PINNED_POD_WORKLOADS,
  })
  assert.equal(recentWin.matchedBy, 'recent')
  assert.equal(recentWin.pod.name, otherPod.name)
})
