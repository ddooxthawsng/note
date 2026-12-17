import assert from 'node:assert/strict'
import test from 'node:test'
import {
  extractHtmlPreview,
  filterAndSortNoteIdsJson,
  resolveAccessRoleJson,
  sortFolderIdsJson,
} from '../src/tools/notes/utils/noteCorePure.ts'
import {
  extractHtmlPreviewFast,
  filterAndSortNotesFast,
  resolveAccessRoleFast,
  sortFoldersListFast,
} from '../src/tools/notes/utils/noteCoreFast.ts'

test('resolveAccessRoleFast matches resolveAccessRoleJson across all role scenarios', () => {
  const cases = [
    // Owner match (even when email empty or not in sharedWith)
    {
      name: 'owner by userId',
      ownerId: 'u-owner',
      sharedWith: ['alice@example.com'],
      sharedPermissions: { 'alice@example.com': 'view' },
      userId: 'u-owner',
      userEmail: '',
      expected: 'owner',
    },
    // Empty userId and empty ownerId must NOT match owner
    {
      name: 'empty ownerId and userId',
      ownerId: '',
      sharedWith: ['alice@example.com'],
      sharedPermissions: { 'alice@example.com': 'edit' },
      userId: '',
      userEmail: 'nobody@example.com',
      expected: 'none',
    },
    // Case-insensitive collaborator with direct lowercase permission
    {
      name: 'collaborator edit case-insensitive email',
      ownerId: 'u-owner',
      sharedWith: ['  Alice@Example.COM  ', 'bob@example.com'],
      sharedPermissions: { 'alice@example.com': 'edit', 'bob@example.com': 'view' },
      userId: 'u-alice',
      userEmail: 'ALICE@example.com ',
      expected: 'edit',
    },
    // Case-insensitive permission key in sharedPermissions
    {
      name: 'collaborator edit with mixed-case permission key',
      ownerId: 'u-owner',
      sharedWith: ['carol@example.com'],
      sharedPermissions: { '  CAROL@Example.com ': 'edit' },
      userId: 'u-carol',
      userEmail: 'carol@example.com',
      expected: 'edit',
    },
    // Collaborator missing from sharedPermissions defaults to view
    {
      name: 'collaborator defaults to view when missing permission entry',
      ownerId: 'u-owner',
      sharedWith: ['dave@example.com'],
      sharedPermissions: {},
      userId: 'u-dave',
      userEmail: 'Dave@Example.com',
      expected: 'view',
    },
    // Collaborator with undefined sharedPermissions defaults to view
    {
      name: 'collaborator defaults to view when sharedPermissions undefined',
      ownerId: 'u-owner',
      sharedWith: ['eve@example.com'],
      sharedPermissions: undefined,
      userId: 'u-eve',
      userEmail: 'eve@example.com',
      expected: 'view',
    },
    // Non-member
    {
      name: 'non-member returns none',
      ownerId: 'u-owner',
      sharedWith: ['alice@example.com'],
      sharedPermissions: { 'alice@example.com': 'edit' },
      userId: 'u-stranger',
      userEmail: 'stranger@example.com',
      expected: 'none',
    },
    // Empty email
    {
      name: 'empty email returns none',
      ownerId: 'u-owner',
      sharedWith: ['alice@example.com'],
      sharedPermissions: { 'alice@example.com': 'edit' },
      userId: 'u-other',
      userEmail: '   ',
      expected: 'none',
    },
    // Undefined/empty sharedWith
    {
      name: 'undefined sharedWith returns none',
      ownerId: 'u-owner',
      sharedWith: undefined,
      sharedPermissions: undefined,
      userId: 'u-other',
      userEmail: 'alice@example.com',
      expected: 'none',
    },
  ]

  for (const tc of cases) {
    const fast = resolveAccessRoleFast(
      tc.ownerId,
      tc.sharedWith,
      tc.sharedPermissions,
      tc.userId,
      tc.userEmail,
    )
    const pure = resolveAccessRoleJson(
      tc.ownerId,
      JSON.stringify(tc.sharedWith ?? []),
      JSON.stringify(tc.sharedPermissions ?? {}),
      tc.userId ?? '',
      tc.userEmail ?? '',
    )
    assert.equal(fast, tc.expected, `${tc.name}: expected ${tc.expected}, got ${fast}`)
    assert.equal(fast, pure, `${tc.name}: fast (${fast}) !== pure (${pure})`)
  }
})

test('filterAndSortNotesFast matches filterAndSortNoteIdsJson across search, pinned, sort keys, and ties', () => {
  const nowMs = 1_700_000_000_000
  const notes = [
    {
      id: 'n1',
      title: 'Beta Plan',
      content: '<p>Architecture roadmap</p>',
      tags: ['work', 'planning'],
      isPinned: false,
      order: 10,
      updatedAt: 5000,
      createdAt: 1000,
    },
    {
      id: 'n2',
      title: 'alpha notes',
      content: '<p>Quick meeting sync</p>',
      tags: ['meeting'],
      isPinned: true,
      order: 5,
      updatedAt: 4000,
      createdAt: 3000,
    },
    {
      id: 'n3',
      title: 'Alpha Notes',
      content: '<p>Contains keyword: zebra</p>',
      tags: ['misc'],
      isPinned: false,
      order: null,
      updatedAt: 5000,
      createdAt: 2000,
    },
    {
      id: 'n4',
      title: 'Gamma',
      content: '<p>No special text</p>',
      tags: ['ZebraTag'],
      isPinned: true,
      order: 20,
      updatedAt: null,
      createdAt: null,
    },
    {
      id: 'n5',
      title: 'Beta Plan',
      content: '<p>Duplicate title tie-breaker</p>',
      tags: ['work'],
      isPinned: false,
      order: 10,
      updatedAt: 5000,
      createdAt: 1000,
    },
    {
      id: 'n6',
      title: 'Delta',
      content: '<p>Fallback order check</p>',
      tags: [],
      isPinned: false,
      order: undefined,
      updatedAt: undefined,
      createdAt: 2500,
    },
  ]

  const originalIds = notes.map((n) => n.id)
  const sortKeys = ['updatedAt', 'createdAt', 'title', 'custom']
  const queries = ['', '   ', 'alpha', 'ZEBRA', 'PLAN', 'meeting', 'no-match-xyz']

  for (const sortBy of sortKeys) {
    for (const search of queries) {
      const fastResult = filterAndSortNotesFast(notes, search, sortBy, nowMs)
      const pureIds = JSON.parse(
        filterAndSortNoteIdsJson(JSON.stringify(notes), search, sortBy, nowMs),
      )
      assert.deepEqual(
        fastResult.map((n) => n.id),
        pureIds,
        `parity failed for sortBy=${sortBy} search=${JSON.stringify(search)}`,
      )
    }
  }

  // Original array must remain untouched
  assert.deepEqual(
    notes.map((n) => n.id),
    originalIds,
  )

  // Empty list check
  assert.deepEqual(filterAndSortNotesFast([], 'abc', 'updatedAt', nowMs), [])
})

test('sortFoldersListFast matches sortFolderIdsJson including order, createdAt, name, and index ties', () => {
  const folders = [
    { id: 'f1', name: 'beta', order: 2, createdAt: 100 },
    { id: 'f2', name: 'Alpha', order: 2, createdAt: 200 },
    { id: 'f3', name: 'alpha', order: 2, createdAt: 300 },
    { id: 'f4', name: 'First', order: 1, createdAt: 500 },
    { id: 'f5', name: 'CreatedFallback', order: null, createdAt: 1.5 },
    { id: 'f6', name: 'ZeroFallback', order: undefined, createdAt: undefined },
    { id: 'f7', name: 'alpha', order: 2, createdAt: 400 },
  ]
  const originalIds = folders.map((f) => f.id)

  const fastSorted = sortFoldersListFast(folders)
  const pureIds = JSON.parse(sortFolderIdsJson(JSON.stringify(folders)))

  assert.deepEqual(
    fastSorted.map((f) => f.id),
    pureIds,
  )
  // Original array must not be mutated
  assert.deepEqual(
    folders.map((f) => f.id),
    originalIds,
  )
  // Empty list check
  assert.deepEqual(sortFoldersListFast([]), [])
})

test('extractHtmlPreviewFast matches extractHtmlPreview on normal HTML', () => {
  const samples = [
    '',
    '   ',
    'Plain text without tags',
    '<p>Hello&nbsp;world</p><div>  Second   line </div>',
    '<h1>Title</h1><ul><li>Item 1</li><li>Item&nbsp;&nbsp;2</li></ul>',
    '<p><span class="a" data-x="1">Nested</span><br/>Break</p>',
  ]

  for (const html of samples) {
    assert.equal(extractHtmlPreviewFast(html), extractHtmlPreview(html))
  }
})

test('extractHtmlPreviewFast handles 250KB HTML note in < 15ms without broken trailing tags', () => {
  const prefix = '<p>Leading summary paragraph with useful preview text.</p>'
  const hugeImg = `<img src="data:image/png;base64,${'A'.repeat(250_000)}" alt="big" />`
  const suffix = '<p>Trailing paragraph</p>'
  const hugeHtml = `${prefix}${hugeImg}${suffix}`

  const start = performance.now()
  const preview = extractHtmlPreviewFast(hugeHtml)
  const elapsedMs = performance.now() - start

  assert.equal(preview, 'Leading summary paragraph with useful preview text.')
  assert.ok(!preview.includes('<img'), 'must not leak unclosed tag fragment')
  assert.ok(!preview.includes('data:image'), 'must not leak unclosed attribute fragment')
  assert.ok(elapsedMs < 15, `expected < 15ms, took ${elapsedMs.toFixed(2)}ms`)

  // Also test slicing right inside an opening tag with custom maxInputChars
  const midTagHtml = '<p>Clean start</p><div class="very-long-attribute-value">Rest</div>'
  const clipped = extractHtmlPreviewFast(midTagHtml, 28)
  assert.equal(clipped, 'Clean start')
  assert.ok(!clipped.includes('<div'))
})
