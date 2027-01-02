import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createPlaceholderObserverRun,
  isBuildBusyState,
  resolveBuildTransport,
  shouldWarnOnBuildUnload,
} from '../src/tools/build/buildRuntimeHelpers.ts'

test('shouldWarnOnBuildUnload follows Q2=B owner/sole-tab semantics', () => {
  // No active build -> never warn
  assert.equal(
    shouldWarnOnBuildUnload({
      hasActiveBuild: false,
      hasActiveLocalRun: false,
      sessionOriginClientId: 'tab-1',
      currentClientTabId: 'tab-1',
      webClientCount: 1,
    }),
    false,
  )

  // Local HTTP run -> always warn
  assert.equal(
    shouldWarnOnBuildUnload({
      hasActiveBuild: true,
      hasActiveLocalRun: true,
      sessionOriginClientId: null,
      currentClientTabId: 'tab-1',
      webClientCount: 3,
    }),
    true,
  )

  // Owner tab with multiple open tabs -> warn & stop on pagehide
  assert.equal(
    shouldWarnOnBuildUnload({
      hasActiveBuild: true,
      hasActiveLocalRun: false,
      sessionOriginClientId: 'tab-1',
      currentClientTabId: 'tab-1',
      webClientCount: 2,
    }),
    true,
  )

  // Secondary observer tab while owner tab is still open -> close silently
  assert.equal(
    shouldWarnOnBuildUnload({
      hasActiveBuild: true,
      hasActiveLocalRun: false,
      sessionOriginClientId: 'tab-1',
      currentClientTabId: 'tab-2',
      webClientCount: 2,
    }),
    false,
  )

  // Observer tab that became the SOLE remaining web tab -> warn & stop on pagehide
  assert.equal(
    shouldWarnOnBuildUnload({
      hasActiveBuild: true,
      hasActiveLocalRun: false,
      sessionOriginClientId: 'tab-1',
      currentClientTabId: 'tab-2',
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

test('isBuildBusyState enforces Q1=A single build while Q3=A allows quick exec', () => {
  // Quick exec alone does NOT block new builds
  assert.equal(
    isBuildBusyState({
      accountSession: null,
      hasActiveLocalRun: false,
      runs: [{ status: 'running', isExec: true }],
      now: 1000,
    }),
    false,
  )

  // Active non-exec run blocks
  assert.equal(
    isBuildBusyState({
      accountSession: null,
      hasActiveLocalRun: false,
      runs: [{ status: 'running', isExec: false }],
      now: 1000,
    }),
    true,
  )

  // Active non-expired accountSession blocks
  assert.equal(
    isBuildBusyState({
      accountSession: {
        runId: 'r1',
        profileId: 'p1',
        startedAt: 100,
        expiresAt: 2000,
      },
      hasActiveLocalRun: false,
      runs: [],
      now: 1000,
    }),
    true,
  )

  // Expired accountSession does NOT block
  assert.equal(
    isBuildBusyState({
      accountSession: {
        runId: 'r1',
        profileId: 'p1',
        startedAt: 100,
        expiresAt: 999,
      },
      hasActiveLocalRun: false,
      runs: [],
      now: 1000,
    }),
    false,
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
