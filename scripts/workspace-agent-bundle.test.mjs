import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import * as source from '../tools/workspace-agent/src/cli.mjs'
import * as bundle from '../tools/workspace-agent/workspace-agent.mjs'

test('Workspace Agent distribution matches source and exports', () => {
  execFileSync(process.execPath, [fileURLToPath(new URL('./build-workspace-agent.mjs', import.meta.url)), '--check'])
  assert.deepEqual(Object.keys(bundle), Object.keys(source))
})
