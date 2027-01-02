import test from 'node:test'
import assert from 'node:assert/strict'
import { mockModules } from './test-typescript.mjs'
import { resolveShellTarget } from '../src/tools/build/shellTarget.ts'
import { activateProfile } from '../src/tools/build/buildProfiles.ts'
import { dragIds, workspaceMoveIds } from '../src/tools/storage/selectionUtils.ts'

test('saved command defaults to PC while draft retains its target', () => {
  const draft = { namespace: 'dev' }
  assert.equal(resolveShellTarget(undefined, 'pod', draft).mode, 'pod')
  assert.equal(resolveShellTarget({}, 'pod', draft).mode, 'pc')
  const saved = { meta: { targetMode: 'pod', podTarget: { namespace: 'prod' } } }
  assert.deepEqual(resolveShellTarget(saved, 'pc', draft).pod, { selectionMode: 'workload', namespace: 'prod' })
  assert.deepEqual(draft, { namespace: 'dev' })
})

test('profile switch retains note unless a default template is set', () => {
  const state = { noteId: 'current', activeProfileId: 'a' }
  assert.deepEqual(activateProfile(state, { id: 'b' }), { noteId: 'current', activeProfileId: 'b' })
  assert.equal(activateProfile(state, { id: 'b', defaultTemplateId: 'other' }).noteId, 'other')
  assert.equal(state.activeProfileId, 'a')
})

test('file drag respects selection and skips missing and unchanged destinations', () => {
  const selected = new Set(['file:a', 'file:b'])
  assert.deepEqual(dragIds('a', selected, ['a','b']), ['a','b'])
  assert.deepEqual(dragIds('c', selected, ['a','b']), ['c'])
  assert.deepEqual(workspaceMoveIds(['a','b','missing'], [{ id: 'a' }, { id: 'b', folderId: 'x' }], null), ['b'])
})

test('build output flushes once per run and disconnect cancels pending work', async (t) => {
  const build = (name) => new URL(`../src/tools/build/${name}.ts`, import.meta.url).href
  const mocks = mockModules({
    '@/shared/lib/localCache': 'data:text/javascript,export const CLIENT_TAB_ID="test"',
    './buildHubSocket': 'data:text/javascript,' + encodeURIComponent(`
      export const setBuildHubKeepAliveInBackground = () => {}
      export const isBuildHubConnected = () => false
      export const sendRunAttach = null, sendListRuns = null, sendTemplateLiveMessage = null
    `),
    './buildRunHelpers': build('buildRunHelpers'),
    './buildRuntimeHelpers': build('buildRuntimeHelpers'),
    './buildSyncEngine': build('buildSyncEngine'),
    './components/AnsiTerminalPanel': 'data:text/javascript,export const MAX_TERMINAL_LINES=100',
  })
  t.after(() => mocks.deregister())
  const { createBuildRunEvents } = await import('../src/tools/build/buildRunEvents.ts')
  const frames = new Map()
  let seq = 0
  globalThis.window = {
    requestAnimationFrame(fn) { frames.set(++seq, fn); return seq },
    cancelAnimationFrame(id) { frames.delete(id) },
  }
  t.after(() => { delete globalThis.window })
  const state = {
    accountSessions: [],
    activeLocalRuns: [],
    runs: ['a', 'b'].map(id => ({ id, lines: [], status: 'running' })),
  }
  const events = createBuildRunEvents({
    getState: () => state,
    setState: update => Object.assign(state, update(state)),
  })
  const output = (id, data) => events.applyStreamEvent(id, { type: 'output', stream: 'stdout', data })
  output('a', 'first')
  output('b', 'other')
  output('a', 'last')
  assert.equal(frames.size, 1)
  events.applyStreamEvent('a', { type: 'run_end', ok: true, durationMs: 12 })
  assert.equal(state.runs[0].status, 'success')
  assert.deepEqual(state.runs[0].lines.map(line => line.text), ['first', 'last'])
  assert.deepEqual(state.runs[1].lines, [])
  frames.get(1)()
  assert.equal(state.runs[0].lines.length, 2)
  assert.equal(state.runs[1].lines[0].text, 'other')
  output('b', 'discard')
  events.clearPendingOutput()
  assert.equal(frames.size, 0)
  output('b', 'resumed')
  frames.get(3)()
  assert.deepEqual(state.runs[1].lines.map(line => line.text), ['other', 'resumed'])
})
