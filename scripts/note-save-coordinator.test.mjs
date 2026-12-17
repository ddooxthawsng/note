import assert from 'node:assert/strict'
import test from 'node:test'
import { NoteSaveCoordinator } from '../src/tools/notes/utils/noteSaveCoordinator.ts'

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('fast typing right after note creation syncs server updatedAt while dirty -> zero 409', async () => {
  // Optimistic create sets initialUpdatedAt = null
  const coord = new NoteSaveCoordinator(null)
  assert.equal(coord.baseUpdatedAt, null)
  assert.equal(coord.dirty, false)

  // User types immediately before POST /api/notes finishes
  const seq = coord.markDirty()
  assert.equal(coord.dirty, true)
  assert.equal(coord.editSeq, 1)

  // Background POST /api/notes resolves with server timestamp 1000
  coord.syncServerMeta(1000, { isBrandNewUntouched: true })
  assert.equal(coord.baseUpdatedAt, 1000)

  const requests = []
  const outcome = await coord.save(
    async (req) => {
      requests.push(req)
      return { kind: 'saved', note: { updatedAt: 1500 } }
    },
    { expectedSeq: seq },
  )

  assert.equal(outcome.status, 'saved')
  assert.deepEqual(requests, [{ expectedUpdatedAt: 1000, forceOverwrite: false }])
  assert.equal(coord.baseUpdatedAt, 1500)
  assert.equal(coord.dirty, false)
})

test('clicking Save while autosave is in-flight with no new edits awaits in-flight save without duplicate PATCH', async () => {
  const coord = new NoteSaveCoordinator(1000)
  const seq = coord.markDirty()

  const gate = deferred()
  let patchCount = 0
  const runSave = async (req) => {
    patchCount += 1
    await gate.promise
    return { kind: 'saved', note: { updatedAt: 2000, ...req } }
  }

  const autosavePromise = coord.save(runSave, { expectedSeq: seq, showToast: false })
  assert.equal(coord.saving, true)

  const manualSavePromise = coord.save(runSave, { showToast: true })
  assert.equal(patchCount, 1)

  gate.resolve()
  const [autoOutcome, manualOutcome] = await Promise.all([autosavePromise, manualSavePromise])

  assert.equal(patchCount, 1)
  assert.equal(autoOutcome.status, 'saved')
  assert.equal(autoOutcome.showToast, false)
  assert.equal(manualOutcome.status, 'saved')
  assert.equal(manualOutcome.showToast, true)
  assert.equal(coord.baseUpdatedAt, 2000)
  assert.equal(coord.dirty, false)
  assert.equal(coord.saving, false)
})

test('typing more / clicking Save while autosave is in-flight serializes second PATCH with updated baseUpdatedAt', async () => {
  const coord = new NoteSaveCoordinator(1000)
  const seq1 = coord.markDirty()

  const gate1 = deferred()
  const gate2 = deferred()
  const requests = []

  const runSave = async (req) => {
    requests.push(req)
    if (requests.length === 1) {
      await gate1.promise
      return { kind: 'saved', note: { updatedAt: 2000 } }
    }
    await gate2.promise
    return { kind: 'saved', note: { updatedAt: 3000 } }
  }

  const p1 = coord.save(runSave, { expectedSeq: seq1, showToast: false })
  assert.equal(requests.length, 1)
  assert.deepEqual(requests[0], { expectedUpdatedAt: 1000, forceOverwrite: false })

  // User types edit #2 while p1 is in-flight, and clicks Save
  coord.markDirty()
  const p2 = coord.save(runSave, { showToast: true })
  assert.equal(requests.length, 1)

  gate1.resolve()
  const o1 = await p1
  assert.equal(o1.status, 'saved')
  // Dirty must remain true because edit #2 happened during p1
  assert.equal(coord.dirty, true)

  // Wait a microtask for queued save to invoke runSave
  await Promise.resolve()
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[1], { expectedUpdatedAt: 2000, forceOverwrite: false })

  gate2.resolve()
  const o2 = await p2
  assert.equal(o2.status, 'saved')
  assert.equal(o2.showToast, true)
  assert.equal(coord.baseUpdatedAt, 3000)
  assert.equal(coord.dirty, false)
})

test('closing modal while autosave is in-flight awaits in-flight save and flushes remaining edits with updated baseUpdatedAt', async () => {
  const coord = new NoteSaveCoordinator(1000)
  const seq1 = coord.markDirty()

  const gate1 = deferred()
  const requests = []
  const runSave = async (req) => {
    requests.push(req)
    if (requests.length === 1) {
      await gate1.promise
      return { kind: 'saved', note: { updatedAt: 2000 } }
    }
    return { kind: 'saved', note: { updatedAt: 3000 } }
  }

  const p1 = coord.save(runSave, { expectedSeq: seq1, showToast: false })
  // Edit #2 happens while p1 is in-flight, then user clicks Close immediately
  coord.markDirty()
  const closePromise = coord.flushBeforeClose(runSave)

  // Must not fire a concurrent 2nd PATCH while p1 is active
  assert.equal(requests.length, 1)

  gate1.resolve()
  const [, closeResult] = await Promise.all([p1, closePromise])

  assert.deepEqual(closeResult, { canClose: true })
  assert.equal(requests.length, 2)
  assert.deepEqual(requests, [
    { expectedUpdatedAt: 1000, forceOverwrite: false },
    { expectedUpdatedAt: 2000, forceOverwrite: false },
  ])
  assert.equal(coord.baseUpdatedAt, 3000)
  assert.equal(coord.dirty, false)
})

test('external metadata mutation updates baseUpdatedAt while dirty without clearing dirty', async () => {
  const coord = new NoteSaveCoordinator(1000)
  coord.markDirty()
  assert.equal(coord.dirty, true)

  coord.recordExternalMutation(2500)
  assert.equal(coord.baseUpdatedAt, 2500)
  assert.equal(coord.dirty, true)

  const requests = []
  const outcome = await coord.save(async (req) => {
    requests.push(req)
    return { kind: 'saved', note: { updatedAt: 3000 } }
  })

  assert.equal(outcome.status, 'saved')
  assert.deepEqual(requests, [{ expectedUpdatedAt: 2500, forceOverwrite: false }])
  assert.equal(coord.baseUpdatedAt, 3000)
  assert.equal(coord.dirty, false)
})

test('genuine external edit (409) enters conflict state, pauses autosave, and supports resolveKeepMine & resolveLoadServer', async () => {
  const coord = new NoteSaveCoordinator(1000)
  coord.markDirty()

  const serverNote = { updatedAt: 5000, title: 'Remote' }
  const conflictOutcome = await coord.save(async () => ({
    kind: 'conflict',
    serverNote,
  }))

  assert.equal(conflictOutcome.status, 'conflict')
  assert.equal(coord.conflictNote, serverNote)
  assert.equal(coord.dirty, true)

  // Subsequent autosave is paused while in conflict state
  let calledDuringConflict = false
  const skippedOutcome = await coord.save(async () => {
    calledDuringConflict = true
    return { kind: 'saved', note: { updatedAt: 6000 } }
  })
  assert.equal(skippedOutcome.status, 'skipped')
  assert.equal(calledDuringConflict, false)

  // flushBeforeClose blocks closing while conflicted
  const closeBlocked = await coord.flushBeforeClose(async () => {
    calledDuringConflict = true
    return { kind: 'saved', note: { updatedAt: 6000 } }
  })
  assert.deepEqual(closeBlocked, { canClose: false, conflictNote: serverNote })
  assert.equal(calledDuringConflict, false)

  // Option A: resolveKeepMine forces overwrite
  const forceRequests = []
  const keepMineOutcome = await coord.resolveKeepMine(async (req) => {
    forceRequests.push(req)
    return { kind: 'saved', note: { updatedAt: 6000 } }
  })
  assert.equal(keepMineOutcome.status, 'saved')
  assert.equal(keepMineOutcome.showToast, true)
  assert.deepEqual(forceRequests, [{ expectedUpdatedAt: 1000, forceOverwrite: true }])
  assert.equal(coord.conflictNote, null)
  assert.equal(coord.dirty, false)
  assert.equal(coord.baseUpdatedAt, 6000)

  // Trigger another conflict to test Option B: resolveLoadServer
  coord.markDirty()
  const serverNote2 = { updatedAt: 7000, title: 'Remote 2' }
  await coord.save(async () => ({ kind: 'conflict', serverNote: serverNote2 }))
  assert.equal(coord.conflictNote, serverNote2)

  coord.resolveLoadServer(serverNote2.updatedAt)
  assert.equal(coord.conflictNote, null)
  assert.equal(coord.dirty, false)
  assert.equal(coord.baseUpdatedAt, 7000)
})

test('runSerializedMutation serializes against in-flight autosave and advances baseUpdatedAt', async () => {
  const coord = new NoteSaveCoordinator(1000)
  const seq1 = coord.markDirty()

  const gate1 = deferred()
  const gateMut = deferred()
  const events = []

  const autosavePromise = coord.save(
    async (req) => {
      events.push({ type: 'autosave', expectedUpdatedAt: req.expectedUpdatedAt })
      await gate1.promise
      return { kind: 'saved', note: { updatedAt: 2000 } }
    },
    { expectedSeq: seq1, showToast: false },
  )

  // Start external metadata mutation while autosave is in-flight
  const mutPromise = coord.runSerializedMutation(async (baseUpdatedAt) => {
    events.push({ type: 'mutation-start', baseUpdatedAt })
    await gateMut.promise
    return { result: 'ok', updatedAt: 3500 }
  })

  // Mutation must NOT start while autosave is in-flight
  await Promise.resolve()
  assert.equal(events.length, 1)
  assert.deepEqual(events[0], { type: 'autosave', expectedUpdatedAt: 1000 })

  gate1.resolve()
  await autosavePromise
  await Promise.resolve()

  assert.equal(events.length, 2)
  assert.deepEqual(events[1], { type: 'mutation-start', baseUpdatedAt: 2000 })

  // User types and triggers save while mutation is in-flight; must wait for mutation
  const seq2 = coord.markDirty()
  const postMutSave = coord.save(
    async (req) => {
      events.push({ type: 'post-mut-save', expectedUpdatedAt: req.expectedUpdatedAt })
      return { kind: 'saved', note: { updatedAt: 4000 } }
    },
    { expectedSeq: seq2 },
  )
  await Promise.resolve()
  assert.equal(events.length, 2)

  gateMut.resolve()
  const mutResult = await mutPromise
  assert.equal(mutResult, 'ok')
  await postMutSave

  assert.equal(events.length, 3)
  assert.deepEqual(events[2], { type: 'post-mut-save', expectedUpdatedAt: 3500 })
  assert.equal(coord.baseUpdatedAt, 4000)
})

test('syncServerMeta rejects stale serverUpdatedAt < baseUpdatedAt', () => {
  const coord = new NoteSaveCoordinator(5000)
  const acceptedStale = coord.syncServerMeta(3000)
  assert.equal(acceptedStale, false)
  assert.equal(coord.baseUpdatedAt, 5000)

  const acceptedNewer = coord.syncServerMeta(6000)
  assert.equal(acceptedNewer, true)
  assert.equal(coord.baseUpdatedAt, 6000)
})

test('no duplicate showToast: true when multiple callers coalesce onto an in-flight or queued save', async () => {
  // Case 1: Multiple manual Save clicks coalescing onto same in-flight save
  const coord1 = new NoteSaveCoordinator(1000)
  const seq1 = coord1.markDirty()
  const gate1 = deferred()
  const pAuto = coord1.save(
    async () => {
      await gate1.promise
      return { kind: 'saved', note: { updatedAt: 2000 } }
    },
    { expectedSeq: seq1, showToast: false },
  )
  const pClickA = coord1.save(async () => ({ kind: 'saved', note: { updatedAt: 2000 } }), { showToast: true })
  const pClickB = coord1.save(async () => ({ kind: 'saved', note: { updatedAt: 2000 } }), { showToast: true })
  gate1.resolve()
  const [oAuto, oClickA, oClickB] = await Promise.all([pAuto, pClickA, pClickB])
  const toastCount1 = [oAuto, oClickA, oClickB].filter((o) => o.showToast).length
  assert.equal(toastCount1, 1)

  // Case 2: Multiple callers queueing behind in-flight save with new edits
  const coord2 = new NoteSaveCoordinator(1000)
  const seqA = coord2.markDirty()
  const gate2 = deferred()
  const gateQueued = deferred()
  let callIndex = 0
  const runSave = async () => {
    callIndex += 1
    if (callIndex === 1) {
      await gate2.promise
      return { kind: 'saved', note: { updatedAt: 2000 } }
    }
    await gateQueued.promise
    return { kind: 'saved', note: { updatedAt: 3000 } }
  }

  const p1 = coord2.save(runSave, { expectedSeq: seqA, showToast: false })
  coord2.markDirty()
  const q1 = coord2.save(runSave, { showToast: true })
  const q2 = coord2.save(runSave, { showToast: true })

  gate2.resolve()
  await p1
  gateQueued.resolve()
  const [oq1, oq2] = await Promise.all([q1, q2])
  const toastCount2 = [oq1, oq2].filter((o) => o.showToast).length
  assert.equal(toastCount2, 1)
})
