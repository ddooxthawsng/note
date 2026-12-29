import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildInheritedFolderShare,
  computeFolderInsertOrder,
  countWords,
  extractHtmlPreview,
  filterAndSortNotes,
  normalizeSharePayload,
  resolveAccessRole,
  sortFoldersList,
} from '../src/tools/notes/utils/noteCore.ts'

test('resolveAccessRole covers owner, case-insensitive collaborator, default view, and none', () => {
  const cases = [
    {
      name: 'owner by userId',
      ownerId: 'u-owner',
      sharedWith: ['alice@example.com'],
      sharedPermissions: { 'alice@example.com': 'view' },
      userId: 'u-owner',
      userEmail: '',
      expected: 'owner',
    },
    {
      name: 'empty ownerId and userId',
      ownerId: '',
      sharedWith: ['alice@example.com'],
      sharedPermissions: { 'alice@example.com': 'edit' },
      userId: '',
      userEmail: 'nobody@example.com',
      expected: 'none',
    },
    {
      name: 'collaborator edit case-insensitive email',
      ownerId: 'u-owner',
      sharedWith: ['  Alice@Example.COM  ', 'bob@example.com'],
      sharedPermissions: { 'alice@example.com': 'edit', 'bob@example.com': 'view' },
      userId: 'u-alice',
      userEmail: 'ALICE@example.com ',
      expected: 'edit',
    },
    {
      name: 'collaborator edit with mixed-case permission key',
      ownerId: 'u-owner',
      sharedWith: ['carol@example.com'],
      sharedPermissions: { '  CAROL@Example.com ': 'edit' },
      userId: 'u-carol',
      userEmail: 'carol@example.com',
      expected: 'edit',
    },
    {
      name: 'collaborator defaults to view when missing permission entry',
      ownerId: 'u-owner',
      sharedWith: ['dave@example.com'],
      sharedPermissions: {},
      userId: 'u-dave',
      userEmail: 'dave@example.com',
      expected: 'view',
    },
    {
      name: 'non-collaborator returns none even if permission map contains email',
      ownerId: 'u-owner',
      sharedWith: ['dave@example.com'],
      sharedPermissions: { 'eve@example.com': 'edit' },
      userId: 'u-eve',
      userEmail: 'eve@example.com',
      expected: 'none',
    },
    {
      name: 'empty sharedWith returns none',
      ownerId: 'u-owner',
      sharedWith: [],
      sharedPermissions: undefined,
      userId: 'u-eve',
      userEmail: 'eve@example.com',
      expected: 'none',
    },
  ]

  for (const tc of cases) {
    assert.equal(
      resolveAccessRole(tc.ownerId, tc.sharedWith, tc.sharedPermissions, tc.userId, tc.userEmail),
      tc.expected,
      `Mismatch for case: ${tc.name}`,
    )
  }
})

test('normalizeSharePayload, buildInheritedFolderShare, countWords, and computeFolderInsertOrder', () => {
  assert.deepEqual(
    normalizeSharePayload(
      ['owner@example.com', 'Alice@example.com', 'alice@example.com', 'bob@example.com'],
      { 'alice@example.com': 'edit' },
      'OWNER@example.com',
    ),
    {
      sharedWith: ['alice@example.com', 'bob@example.com'],
      sharedPermissions: { 'alice@example.com': 'edit', 'bob@example.com': 'view' },
    },
  )

  assert.deepEqual(
    buildInheritedFolderShare(
      'owner@example.com',
      ['alice@example.com', 'bob@example.com'],
      { 'alice@example.com': 'edit', 'bob@example.com': 'view' },
      'bob@example.com',
    ),
    {
      sharedWith: ['owner@example.com', 'alice@example.com'],
      sharedPermissions: { 'owner@example.com': 'edit', 'alice@example.com': 'edit' },
    },
  )

  assert.equal(countWords(''), 0)
  assert.equal(countWords('<p>Hello&nbsp;world</p><div>from TS</div>'), 4)
  assert.equal(computeFolderInsertOrder([100, 200, 300], 1, true, 999), 250)
  assert.equal(computeFolderInsertOrder([100, 200], 0, false, 999), 99)
  assert.equal(computeFolderInsertOrder([100, 200], 1, true, 999), 201)
  assert.equal(computeFolderInsertOrder([100, 200], 5, true, 999), 999)
})

test('filterAndSortNotes handles search, pinned, sort keys, and stable ties', () => {
  const nowMs = 1_700_000_000_000
  const notes = [
    { id: 'n1', title: 'beta', content: '<p>Deploy alpha</p>', tags: ['Ops'], isPinned: false, order: 2, updatedAt: 100, createdAt: 300 },
    { id: 'n2', title: 'Alpha', content: '<p>Other</p>', tags: ['work'], isPinned: false, order: 3, updatedAt: 200, createdAt: 100 },
    { id: 'n3', title: 'alpha', content: '<p>Pinned</p>', tags: ['ALPHA'], isPinned: true, order: 1, updatedAt: 50, createdAt: 50 },
    { id: 'n4', title: 'gamma', content: '<p>No match here</p>', tags: ['misc'], isPinned: false, order: 2, updatedAt: 100, createdAt: 300 },
    { id: 'n5', title: 'Delta', content: '<p>alpha tag test</p>', tags: ['x'], isPinned: false, order: 2, updatedAt: null, createdAt: null },
  ]

  assert.deepEqual(filterAndSortNotes(notes, '', 'updatedAt', nowMs).map((n) => n.id), ['n3', 'n5', 'n2', 'n1', 'n4'])
  assert.deepEqual(filterAndSortNotes(notes, 'ALPHA', 'title', nowMs).map((n) => n.id), ['n3', 'n2', 'n1', 'n5'])
  assert.deepEqual(filterAndSortNotes(notes, '', 'custom', nowMs).map((n) => n.id), ['n3', 'n2', 'n1', 'n4', 'n5'])
  assert.deepEqual(filterAndSortNotes(notes, '', 'createdAt', nowMs).map((n) => n.id), ['n3', 'n5', 'n1', 'n4', 'n2'])
})

test('sortFoldersList handles order, createdAt, name, and index ties', () => {
  const folders = [
    { id: 'f1', name: 'beta', order: 10, createdAt: 100 },
    { id: 'f2', name: 'Alpha', order: 10, createdAt: 200 },
    { id: 'f3', name: 'alpha', order: 10, createdAt: 300 },
    { id: 'f4', name: 'First', order: null, createdAt: 5 },
    { id: 'f5', name: 'beta', order: 10, createdAt: 400 },
  ]
  assert.deepEqual(sortFoldersList(folders).map((f) => f.id), ['f4', 'f2', 'f3', 'f1', 'f5'])
})

test('extractHtmlPreview handles normal HTML and 250KB input under 15ms without broken tags', () => {
  assert.equal(extractHtmlPreview(''), '')
  assert.equal(extractHtmlPreview('<p>Hello&nbsp;world</p><div>a < b</div>'), 'Hello world a')
  assert.equal(extractHtmlPreview('<p>Hello</p>a < b'), 'Hello a < b')
  assert.equal(extractHtmlPreview('<p>a &amp;&amp; b &quot;ok&quot; &#39;hi&#39; &lt;tag&gt;</p>'), 'a && b "ok" \'hi\' <tag>')

  const chunk = '<p>Lorem ipsum dolor sit amet, <strong>consectetur</strong> adipiscing elit.&nbsp;</p>'
  const hugeHtml = chunk.repeat(Math.ceil(250_000 / chunk.length))
  assert.ok(hugeHtml.length >= 250_000)

  const start = performance.now()
  const preview = extractHtmlPreview(hugeHtml)
  const elapsedMs = performance.now() - start

  assert.ok(preview.startsWith('Lorem ipsum dolor sit amet, consectetur adipiscing elit.'))
  assert.ok(!preview.includes('<p'), `Preview should not contain broken <p tag fragment: ${preview.slice(-60)}`)
  assert.ok(!preview.includes('<strong'), `Preview should not contain broken <strong tag fragment: ${preview.slice(-60)}`)
  assert.ok(elapsedMs < 15, `Expected extractHtmlPreview on 250KB HTML to take < 15ms, got ${elapsedMs.toFixed(2)}ms`)
})
