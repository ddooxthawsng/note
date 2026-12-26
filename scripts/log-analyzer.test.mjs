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

test('Agent v2.2.0 K8s DNS validation and tail clamping', () => {
  assert.equal(AGENT_VERSION, '2.2.0')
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
