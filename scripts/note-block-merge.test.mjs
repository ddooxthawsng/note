import assert from 'node:assert/strict'
import test from 'node:test'
import {
  mergeHtmlThreeWay,
  mergeTitleThreeWay,
  splitHtmlBlocks,
} from '../src/tools/notes/utils/noteBlockMerge.ts'

test('splitHtmlBlocks splits paragraphs, headings, nested lists, custom nodes, and void tags', () => {
  const html = [
    '<h1>Title</h1>',
    '<p>Intro paragraph</p>',
    '<ul><li>One</li><li>Two</li></ul>',
    '<div data-type="check-item" data-checked="false"><label class="check-item-label"><input type="checkbox"><span>Buy milk</span></label></div>',
    '<div data-type="copy-block" data-label="a>b"><pre><code>echo hi</code></pre></div>',
    '<div data-type="telegram-media" data-file-name="doc.pdf"></div>',
    '<hr>',
  ].join('')

  const blocks = splitHtmlBlocks(html)
  assert.equal(blocks.length, 7)
  assert.equal(blocks[0], '<h1>Title</h1>')
  assert.equal(blocks[1], '<p>Intro paragraph</p>')
  assert.equal(blocks[2], '<ul><li>One</li><li>Two</li></ul>')
  assert.ok(blocks[3].startsWith('<div data-type="check-item"'))
  assert.ok(blocks[4].includes('data-label="a>b"'))
  assert.ok(blocks[5].startsWith('<div data-type="telegram-media"'))
  assert.equal(blocks[6], '<hr>')
})

test('mergeHtmlThreeWay auto-merges non-overlapping paragraph edits cleanly', () => {
  const base = '<p>A</p><p>B</p><p>C</p>'
  const local = '<p>A-local</p><p>B</p><p>C</p>'
  const remote = '<p>A</p><p>B</p><p>C-remote</p>'

  const res = mergeHtmlThreeWay(base, local, remote)
  assert.equal(res.hadConflict, false)
  assert.equal(res.changed, true)
  assert.equal(res.conflictCount, 0)
  assert.equal(res.mergedHtml, '<p>A-local</p><p>B</p><p>C-remote</p>')
})

test('mergeHtmlThreeWay auto-merges simultaneous appends at the same boundary', () => {
  const base = '<p>Start</p>'
  const local = '<p>Start</p><p>Local line</p>'
  const remote = '<p>Start</p><p>Remote line</p>'

  const res = mergeHtmlThreeWay(base, local, remote)
  assert.equal(res.hadConflict, false)
  assert.equal(res.changed, true)
  assert.equal(res.mergedHtml, '<p>Start</p><p>Remote line</p><p>Local line</p>')
})

test('mergeHtmlThreeWay handles simultaneous identical edits and deletes', () => {
  const base = '<p>A</p><p>B</p><p>C</p>'
  assert.equal(
    mergeHtmlThreeWay(base, '<p>A</p><p>B2</p><p>C</p>', '<p>A</p><p>B2</p><p>C</p>').hadConflict,
    false,
  )
  const delMerge = mergeHtmlThreeWay(base, '<p>A</p><p>C</p>', '<p>A</p><p>B</p>')
  assert.equal(delMerge.hadConflict, false)
  assert.equal(delMerge.mergedHtml, '<p>A</p>')
})

test('mergeHtmlThreeWay flags same-block conflict and preserves both versions in keepBothHtml', () => {
  const base = '<p>Header</p><p>Original</p><p>Footer</p>'
  const local = '<p>Header</p><p>Mine</p><p>Footer</p>'
  const remote = '<p>Header</p><p>Theirs</p><p>Footer</p>'

  const res = mergeHtmlThreeWay(base, local, remote)
  assert.equal(res.hadConflict, true)
  assert.equal(res.conflictCount, 1)
  assert.equal(res.mergedHtml, '<p>Header</p><p>Mine</p><p>Footer</p>')
  assert.equal(res.keepBothHtml, '<p>Header</p><p>Theirs</p><p>Mine</p><p>Footer</p>')
})

test('mergeTitleThreeWay handles local-only, remote-only, identical, and conflict', () => {
  assert.deepEqual(mergeTitleThreeWay('Old', 'Old', 'New'), {
    mergedTitle: 'New',
    hadConflict: false,
    changed: true,
  })
  assert.deepEqual(mergeTitleThreeWay('Old', 'Mine', 'Old'), {
    mergedTitle: 'Mine',
    hadConflict: false,
    changed: false,
  })
  assert.deepEqual(mergeTitleThreeWay('Old', 'Same', 'Same'), {
    mergedTitle: 'Same',
    hadConflict: false,
    changed: false,
  })
  assert.deepEqual(mergeTitleThreeWay('Old', 'Mine', 'Theirs'), {
    mergedTitle: 'Mine',
    hadConflict: true,
    changed: false,
  })
})
