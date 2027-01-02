import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, sep } from 'node:path'
import test from 'node:test'

const limits = JSON.parse(readFileSync(new URL('./src-line-limits.json', import.meta.url), 'utf8'))

function violations(sizes, caps) {
  const errors = []
  for (const [file, lines] of Object.entries(sizes)) {
    const limit = caps[file] ?? 800
    if (lines > limit) errors.push(`${file} has ${lines} lines, limit ${limit}. Extract a cohesive module.`)
  }
  for (const [file, limit] of Object.entries(caps)) {
    const lines = sizes[file] ?? 0
    if (lines <= 800) errors.push(`Remove ${file} from src-line-limits.json`)
    else if (lines < limit) errors.push(`Lower ${file} to ${lines} in src-line-limits.json`)
  }
  return errors
}

test('source limits reject growth and stale exceptions', () => {
  assert.deepEqual(violations({ a: 800, b: 820 }, { b: 820 }), [])
  assert.equal(violations({ a: 801 }, {}).length, 1)
  assert.equal(violations({ a: 821 }, { a: 820 }).length, 1)
  assert.equal(violations({ a: 819 }, { a: 820 }).length, 1)
  assert.equal(violations({ a: 800 }, { a: 820 }).length, 1)
  assert.equal(violations({}, { a: 820 }).length, 1)
})

test('handwritten src files stay within their line limits', () => {
  assert.deepEqual(limits, {}, 'All legacy files are below the limit. Do not add exceptions.')
  const sizes = {}
  for (const path of readdirSync('src', { recursive: true })) {
    const file = path.split(sep).join('/')
    if (!/\.tsx?$/.test(file) || file === 'tools/skills/staticSkillsManifest.generated.ts'
      || file.startsWith('shared/wasm/tool_core/')) continue
    const text = readFileSync(join('src', file), 'utf8').trimEnd()
    sizes[file] = text ? text.split(/\r?\n/).length : 0
  }
  assert.deepEqual(violations(sizes, limits), [])
})
