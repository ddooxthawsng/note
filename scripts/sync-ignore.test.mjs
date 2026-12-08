import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compileSyncIgnoreMatcher,
  formatIgnorePatterns,
  parseIgnorePatterns,
} from '../src/tools/storage/syncIgnore.ts'

test('parseIgnorePatterns strips comments, blanks, backslashes, and duplicates', () => {
  const parsed = parseIgnorePatterns(`
    # comment line
    
    ./node_modules
    NODE_MODULES
    docs\\private\\
    /build/
    //temp//logs
    *.tmp
  `)
  assert.deepEqual(parsed, [
    'node_modules',
    'docs/private/',
    'build/',
    'temp/logs',
    '*.tmp',
  ])
  assert.equal(formatIgnorePatterns(['a', 'b/']), 'a\nb/')
})

test('compileSyncIgnoreMatcher matches basenames, wildcards, dir-only, and path rules', () => {
  const isIgnored = compileSyncIgnoreMatcher([
    'node_modules',
    'desktop.ini',
    '*.tmp',
    '~$*',
    '.*',
    'temp?',
    'cache/',
    'docs/private',
  ])

  // Basename & ancestor matching
  assert.equal(isIgnored('node_modules', true), true)
  assert.equal(isIgnored('pkg/node_modules/foo.js', false), true)
  assert.equal(isIgnored('sub/Desktop.INI', false), true)

  // Wildcards
  assert.equal(isIgnored('notes/draft.TMP', false), true)
  assert.equal(isIgnored('~$report.docx', false), true)
  assert.equal(isIgnored('.gitignore', false), true)
  assert.equal(isIgnored('.git/config', false), true)
  assert.equal(isIgnored('temp1', false), true)
  assert.equal(isIgnored('temp12', false), false)

  // Directory-only rule
  assert.equal(isIgnored('cache', true), true)
  assert.equal(isIgnored('cache/a.txt', false), true)
  assert.equal(isIgnored('sub/cache/a.txt', false), true)
  assert.equal(isIgnored('cache', false), false)

  // Path rule with slash
  assert.equal(isIgnored('docs/private', true), true)
  assert.equal(isIgnored('docs/private/a.md', false), true)
  assert.equal(isIgnored('other/docs/private', true), false)
  assert.equal(isIgnored('other/docs/private/a.md', false), false)

  // Normal files pass through
  assert.equal(isIgnored('docs/public/readme.md', false), false)
})

test('compileSyncIgnoreMatcher with empty rules ignores nothing', () => {
  const isIgnored = compileSyncIgnoreMatcher([])
  assert.equal(isIgnored('node_modules', true), false)
  assert.equal(isIgnored('.git/HEAD', false), false)
  assert.equal(isIgnored('desktop.ini', false), false)
})
