import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildTagKeys,
  countActiveBuildsForTarget,
  createPlaceholderObserverRun,
  findConflictingBuildTag,
  hasActiveAccountBuilds,
  resolveBuildTransport,
  shouldWarnOnBuildUnload,
} from '../src/tools/build/buildRuntimeHelpers.ts'

test('shouldWarnOnBuildUnload follows Q2=B owner/sole-tab semantics for multi-session builds', () => {
  // No active build -> never warn
  assert.equal(
    shouldWarnOnBuildUnload({
      hasActiveBuild: false,
      hasActiveLocalRun: false,
      ownsAnyActiveSession: true,
      webClientCount: 1,
    }),
    false,
  )

  // Local HTTP run -> always warn
  assert.equal(
    shouldWarnOnBuildUnload({
      hasActiveBuild: true,
      hasActiveLocalRun: true,
      ownsAnyActiveSession: false,
      webClientCount: 3,
    }),
    true,
  )

  // Owner of at least one active/queued session with multiple open tabs -> warn & stop on pagehide
  assert.equal(
    shouldWarnOnBuildUnload({
      hasActiveBuild: true,
      hasActiveLocalRun: false,
      ownsAnyActiveSession: true,
      webClientCount: 2,
    }),
    true,
  )

  // Secondary observer tab while owner tab is still open -> close silently
  assert.equal(
    shouldWarnOnBuildUnload({
      hasActiveBuild: true,
      hasActiveLocalRun: false,
      ownsAnyActiveSession: false,
      webClientCount: 2,
    }),
    false,
  )

  // Observer tab that became the SOLE remaining web tab -> warn & stop on pagehide
  assert.equal(
    shouldWarnOnBuildUnload({
      hasActiveBuild: true,
      hasActiveLocalRun: false,
      ownsAnyActiveSession: false,
      webClientCount: 1,
    }),
    true,
  )
})

test('resolveBuildTransport routes through Cloud Hub whenever matching agent is online', () => {
  // Desktop with selectedRemoteProfileId = null, local profile is online on Cloud Hub -> MUST use cloud
  assert.deepEqual(
    resolveBuildTransport({
      selectedRemoteProfileId: null,
      activeProfileId: 'prof-pc1',
      agentCloudProfileId: 'prof-pc1',
      onlineAgentIds: ['prof-pc1'],
      hubConnected: true,
      hasLocalAgentHealth: true,
    }),
    { mode: 'cloud', profileId: 'prof-pc1' },
  )

  // Explicit remote profile takes precedence
  assert.deepEqual(
    resolveBuildTransport({
      selectedRemoteProfileId: 'prof-pc2',
      activeProfileId: 'prof-pc1',
      agentCloudProfileId: 'prof-pc1',
      onlineAgentIds: ['prof-pc1', 'prof-pc2'],
      hubConnected: true,
      hasLocalAgentHealth: true,
    }),
    { mode: 'cloud', profileId: 'prof-pc2' },
  )

  // Offline / unpaired -> fall back to local HTTP
  assert.deepEqual(
    resolveBuildTransport({
      selectedRemoteProfileId: null,
      activeProfileId: 'prof-pc1',
      agentCloudProfileId: null,
      onlineAgentIds: [],
      hubConnected: false,
      hasLocalAgentHealth: true,
    }),
    { mode: 'local' },
  )

  // Nothing available
  assert.deepEqual(
    resolveBuildTransport({
      selectedRemoteProfileId: null,
      activeProfileId: 'prof-pc1',
      agentCloudProfileId: null,
      onlineAgentIds: [],
      hubConnected: true,
      hasLocalAgentHealth: false,
    }),
    { mode: 'none' },
  )
})

test('hasActiveAccountBuilds ignores quick exec and tracks running/queued builds & multi-sessions', () => {
  // Quick exec alone does NOT mark an active build
  assert.equal(
    hasActiveAccountBuilds({
      accountSessions: [],
      activeLocalRunCount: 0,
      runs: [{ status: 'running', isExec: true }],
      now: 1000,
    }),
    false,
  )

  // Active non-exec run or queued run counts
  assert.equal(
    hasActiveAccountBuilds({
      accountSessions: [],
      activeLocalRunCount: 0,
      runs: [{ status: 'running', isExec: false }],
      now: 1000,
    }),
    true,
  )
  assert.equal(
    hasActiveAccountBuilds({
      accountSessions: [],
      activeLocalRunCount: 0,
      runs: [{ status: 'queued', isExec: false }],
      now: 1000,
    }),
    true,
  )

  // Multiple accountSessions with at least one unexpired counts
  assert.equal(
    hasActiveAccountBuilds({
      accountSessions: [
        { runId: 'r1', profileId: 'p1', startedAt: 100, expiresAt: 999 },
        { runId: 'r2', profileId: 'p2', startedAt: 200, expiresAt: 2000 },
      ],
      activeLocalRunCount: 0,
      runs: [],
      now: 1000,
    }),
    true,
  )

  // All expired accountSessions -> false
  assert.equal(
    hasActiveAccountBuilds({
      accountSessions: [
        { runId: 'r1', profileId: 'p1', startedAt: 100, expiresAt: 999 },
        { runId: 'r2', profileId: 'p1', startedAt: 200, expiresAt: 500 },
      ],
      activeLocalRunCount: 0,
      runs: [],
      now: 1000,
    }),
    false,
  )
})

test('countActiveBuildsForTarget deduplicates per profile and isolates targets', () => {
  const remoteMap = new Map([
    ['r1', 'pc-1'],
    ['r2', 'pc-1'],
    ['r3', 'pc-2'],
    ['exec-1', 'pc-1'],
  ])
  const accountSessions = [
    { runId: 'r1', profileId: 'pc-1', startedAt: 100, expiresAt: 5000 },
    { runId: 'r-expired', profileId: 'pc-1', startedAt: 100, expiresAt: 500 },
    { runId: 'r3', profileId: 'pc-2', startedAt: 100, expiresAt: 5000 },
  ]
  const runs = [
    { id: 'r1', agentRunId: 'r1', status: 'running', isExec: false },
    { id: 'r2', agentRunId: 'r2', status: 'running', isExec: false },
    { id: 'exec-1', agentRunId: 'exec-1', status: 'running', isExec: true },
    { id: 'q1', agentRunId: null, status: 'queued', isExec: false },
  ]

  // pc-1 has r1 (deduped across session + run) + r2 = 2 (ignores expired, exec, queued, pc-2)
  assert.equal(
    countActiveBuildsForTarget({
      targetKey: 'pc-1',
      accountSessions,
      activeLocalRunCount: 3,
      runs,
      remoteRunProfileByRunId: remoteMap,
      now: 1000,
    }),
    2,
  )

  // pc-2 has r3 = 1
  assert.equal(
    countActiveBuildsForTarget({
      targetKey: 'pc-2',
      accountSessions,
      activeLocalRunCount: 3,
      runs,
      remoteRunProfileByRunId: remoteMap,
      now: 1000,
    }),
    1,
  )

  // __local__ uses activeLocalRunCount
  assert.equal(
    countActiveBuildsForTarget({
      targetKey: '__local__',
      accountSessions,
      activeLocalRunCount: 3,
      runs,
      remoteRunProfileByRunId: remoteMap,
      now: 1000,
    }),
    3,
  )
})

test('createPlaceholderObserverRun produces valid mid-build observer session', () => {
  const run = createPlaceholderObserverRun({
    runId: 'mid-run-1',
    machineName: 'PC-Office',
    title: 'Portal · SIT',
  })
  assert.equal(run.id, 'mid-run-1')
  assert.equal(run.agentRunId, 'mid-run-1')
  assert.equal(run.status, 'running')
  assert.equal(run.isObserver, true)
  assert.equal(run.remoteLabel, 'PC-Office')
  assert.equal(run.title, 'Portal · SIT')
  assert.deepEqual(run.lines, [])
  assert.deepEqual(run.steps, [])
})

test('buildTagKeys normalizes single env, combos, dedupe, and empty/untagged inputs', () => {
  assert.deepEqual(buildTagKeys('n1', 'fe-dmtc', ' SIT '), ['n1::fe-dmtc::sit'])
  assert.deepEqual(buildTagKeys('n1', 'fe-dmtc', 'UAT + sit + UAT'), [
    'n1::fe-dmtc::sit',
    'n1::fe-dmtc::uat',
  ])
  assert.deepEqual(buildTagKeys(null, 'fe-dmtc', 'sit'), ['fe-dmtc::sit'])
  assert.deepEqual(buildTagKeys('n1', '', 'sit'), [])
  assert.deepEqual(buildTagKeys('n1', 'fe-dmtc', '  '), [])
})

test('findConflictingBuildTag blocks overlapping tags across sessions/local/runs and allows parallel distinct tags', () => {
  const accountSessions = [
    {
      runId: 's-1',
      profileId: 'pc-1',
      machineName: 'PC-A',
      title: 'FE DMTC · SIT',
      noteId: 'n1',
      projectId: 'fe-dmtc',
      envId: 'sit',
      tagKeys: ['n1::fe-dmtc::sit'],
      startedAt: 100,
      expiresAt: 5000,
    },
    {
      runId: 's-expired',
      profileId: 'pc-1',
      machineName: 'PC-A',
      title: 'Expired UAT',
      noteId: 'n1',
      projectId: 'fe-dmtc',
      envId: 'uat',
      tagKeys: ['n1::fe-dmtc::uat'],
      startedAt: 100,
      expiresAt: 500,
    },
  ]

  // Same tag blocked
  const sameTag = findConflictingBuildTag({
    incomingTagKeys: buildTagKeys('n1', 'fe-dmtc', 'sit'),
    accountSessions,
    activeLocalRuns: [],
    runs: [],
    now: 1000,
  })
  assert.equal(sameTag?.runId, 's-1')

  // Combo sit+uat overlaps with running sit -> blocked
  const comboOverlap = findConflictingBuildTag({
    incomingTagKeys: buildTagKeys('n1', 'fe-dmtc', 'sit+uat'),
    accountSessions,
    activeLocalRuns: [],
    runs: [],
    now: 1000,
  })
  assert.equal(comboOverlap?.runId, 's-1')

  // Retry of same runId (excludeRunId) -> allowed
  assert.equal(
    findConflictingBuildTag({
      incomingTagKeys: buildTagKeys('n1', 'fe-dmtc', 'sit'),
      excludeRunId: 's-1',
      accountSessions,
      activeLocalRuns: [],
      runs: [],
      now: 1000,
    }),
    null,
  )

  // Different env on same service (uat vs sit, expired uat ignored) -> allowed in parallel
  assert.equal(
    findConflictingBuildTag({
      incomingTagKeys: buildTagKeys('n1', 'fe-dmtc', 'uat'),
      accountSessions,
      activeLocalRuns: [],
      runs: [],
      now: 1000,
    }),
    null,
  )

  // Different service on same env -> allowed in parallel
  assert.equal(
    findConflictingBuildTag({
      incomingTagKeys: buildTagKeys('n1', 'be-dmtc', 'sit'),
      accountSessions,
      activeLocalRuns: [],
      runs: [],
      now: 1000,
    }),
    null,
  )

  // Different template noteId -> allowed in parallel
  assert.equal(
    findConflictingBuildTag({
      incomingTagKeys: buildTagKeys('n2', 'fe-dmtc', 'sit'),
      accountSessions,
      activeLocalRuns: [],
      runs: [],
      now: 1000,
    }),
    null,
  )

  // Queued run blocks duplicate click for same tag
  const queuedConflict = findConflictingBuildTag({
    incomingTagKeys: buildTagKeys('n1', 'be-dmtc', 'uat'),
    accountSessions: [],
    activeLocalRuns: [],
    runs: [
      {
        id: 'q-1',
        agentRunId: null,
        title: 'BE DMTC · UAT',
        status: 'queued',
        isExec: false,
        noteId: 'n1',
        projectId: 'be-dmtc',
        envId: 'uat',
      },
    ],
    now: 1000,
  })
  assert.equal(queuedConflict?.runId, 'q-1')
})
