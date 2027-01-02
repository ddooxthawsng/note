import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildZipBytes,
  extractZipEntryBytes,
  parseZipArchiveEntries,
} from '../src/shared/utils/zipArchive.ts'
import {
  analyzeStorageInsights,
  computeBatchRenames,
  computeFolderTreeStats,
  groupPhotosByMonth,
  matchesArkeQuery,
  parseArkeSearchQuery,
} from '../src/tools/storage/utils/arkeQuery.ts'

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0)
const DAY = 24 * 60 * 60 * 1000
const MB = 1024 * 1024
const KB = 1024

const SAMPLE_FILES = [
  {
    id: 'f1',
    fileName: 'Report_2026.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 6 * MB,
    folderId: 'child-1',
    tags: ['Work', 'Q4'],
    isStarred: true,
    updatedAt: NOW - 2 * 60 * 60 * 1000,
  },
  {
    id: 'f2',
    fileName: 'photo_alpha.png',
    mimeType: 'image/png',
    sizeBytes: 300 * KB,
    folderId: 'grand-1',
    tags: ['design'],
    isStarred: false,
    updatedAt: NOW - 3 * DAY,
  },
  {
    id: 'f3',
    fileName: 'photo_beta.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 2 * MB,
    folderId: 'root-a',
    tags: [],
    isStarred: false,
    updatedAt: NOW - 40 * DAY,
  },
  {
    id: 'f4',
    fileName: 'report_2026.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 6 * MB,
    folderId: 'root-a',
    tags: ['archive'],
    isStarred: false,
    updatedAt: NOW - 15 * DAY,
  },
  {
    id: 'f5',
    fileName: 'app.ts',
    mimeType: 'application/typescript',
    sizeBytes: 12 * KB,
    folderId: 'empty-sub',
    tags: ['Work'],
    isStarred: true,
    updatedAt: NOW - 5 * DAY,
  },
  {
    id: 'f6',
    fileName: 'alt_copy.bin',
    mimeType: 'application/pdf',
    sizeBytes: 6 * MB,
    folderId: null,
    tags: [],
    isStarred: false,
    updatedAt: NOW - 10 * DAY,
  },
]

test('parseArkeSearchQuery and matchesArkeQuery handle ext, type, size, dm, tag, is:starred, and combinations', () => {
  assert.deepEqual(
    SAMPLE_FILES.filter((f) => matchesArkeQuery(f, parseArkeSearchQuery('ext:pdf,png'), NOW)).map(
      (f) => f.id,
    ),
    ['f1', 'f2', 'f4'],
  )

  assert.deepEqual(
    SAMPLE_FILES.filter((f) => matchesArkeQuery(f, parseArkeSearchQuery('type:image'), NOW)).map(
      (f) => f.id,
    ),
    ['f2', 'f3'],
  )

  assert.deepEqual(
    SAMPLE_FILES.filter((f) => matchesArkeQuery(f, parseArkeSearchQuery('size:>5mb'), NOW)).map(
      (f) => f.id,
    ),
    ['f1', 'f4', 'f6'],
  )

  assert.deepEqual(
    SAMPLE_FILES.filter((f) => matchesArkeQuery(f, parseArkeSearchQuery('size:<500kb'), NOW)).map(
      (f) => f.id,
    ),
    ['f2', 'f5'],
  )

  assert.deepEqual(
    SAMPLE_FILES.filter((f) => matchesArkeQuery(f, parseArkeSearchQuery('dm:today'), NOW)).map(
      (f) => f.id,
    ),
    ['f1'],
  )

  assert.deepEqual(
    SAMPLE_FILES.filter((f) => matchesArkeQuery(f, parseArkeSearchQuery('dm:7d'), NOW)).map(
      (f) => f.id,
    ),
    ['f1', 'f2', 'f5'],
  )

  assert.deepEqual(
    SAMPLE_FILES.filter((f) => matchesArkeQuery(f, parseArkeSearchQuery('tag:work'), NOW)).map(
      (f) => f.id,
    ),
    ['f1', 'f5'],
  )

  assert.deepEqual(
    SAMPLE_FILES.filter((f) =>
      matchesArkeQuery(f, parseArkeSearchQuery('tag:work is:starred size:>5mb'), NOW),
    ).map((f) => f.id),
    ['f1'],
  )

  assert.deepEqual(
    SAMPLE_FILES.filter((f) =>
      matchesArkeQuery(f, parseArkeSearchQuery('"report_2026" ext:pdf'), NOW),
    ).map((f) => f.id),
    ['f1', 'f4'],
  )
})

test('computeFolderTreeStats aggregates recursively, handles empty folders and cycles', () => {
  const folders = [
    { id: 'root-a', parentId: null },
    { id: 'child-1', parentId: 'root-a' },
    { id: 'grand-1', parentId: 'child-1' },
    { id: 'empty-dir', parentId: null },
    { id: 'cyc-a', parentId: 'cyc-b' },
    { id: 'cyc-b', parentId: 'cyc-a' },
  ]
  const stats = computeFolderTreeStats(folders, SAMPLE_FILES)

  assert.deepEqual(stats.get('grand-1'), {
    totalBytes: 300 * KB,
    fileCount: 1,
    directFileCount: 1,
    subfolderCount: 0,
  })
  assert.deepEqual(stats.get('child-1'), {
    totalBytes: 6 * MB + 300 * KB,
    fileCount: 2,
    directFileCount: 1,
    subfolderCount: 1,
  })
  assert.deepEqual(stats.get('root-a'), {
    totalBytes: 14 * MB + 300 * KB,
    fileCount: 4,
    directFileCount: 2,
    subfolderCount: 2,
  })
  assert.deepEqual(stats.get('empty-dir'), {
    totalBytes: 0,
    fileCount: 0,
    directFileCount: 0,
    subfolderCount: 0,
  })
  assert.equal(stats.get('cyc-a')?.fileCount, 0)
  assert.equal(stats.get('cyc-b')?.fileCount, 0)
})

test('computeBatchRenames supports replace, regex, invalid regex, affix, template, collision detection, and undoPayload', () => {
  const subset = [
    { id: 'a', fileName: 'draft_one.pdf', mimeType: 'application/pdf', sizeBytes: 100, updatedAt: NOW },
    { id: 'b', fileName: 'draft_two.pdf', mimeType: 'application/pdf', sizeBytes: 200, updatedAt: NOW },
  ]

  // Plain replace keeping extension
  const rep = computeBatchRenames(subset, {
    mode: 'replace',
    find: 'DRAFT',
    replace: 'final',
    caseSensitive: false,
    keepExtension: true,
  })
  assert.equal(rep.hasCollisions, false)
  assert.deepEqual(
    rep.items.map((i) => i.newName),
    ['final_one.pdf', 'final_two.pdf'],
  )
  assert.deepEqual(rep.undoPayload, [
    { id: 'a', fileName: 'draft_one.pdf' },
    { id: 'b', fileName: 'draft_two.pdf' },
  ])

  // Regex replace
  const rx = computeBatchRenames(subset, {
    mode: 'replace',
    find: '_(one|two)',
    replace: '-v2',
    useRegex: true,
    keepExtension: true,
  })
  assert.equal(rx.hasCollisions, true) // both become draft-v2.pdf
  assert.equal(rx.items[0].collision, true)
  assert.equal(rx.items[1].collision, true)

  // Invalid regex handled safely
  const badRx = computeBatchRenames(subset, {
    mode: 'replace',
    find: '[unclosed',
    replace: 'x',
    useRegex: true,
  })
  assert.ok(badRx.regexError)

  // ReDoS nested quantifier and long regex guards
  const redosRx = computeBatchRenames(subset, {
    mode: 'replace',
    find: '(.+)+$',
    replace: 'x',
    useRegex: true,
  })
  assert.ok(redosRx.regexError)

  const longRx = computeBatchRenames(subset, {
    mode: 'replace',
    find: 'a'.repeat(121),
    replace: 'x',
    useRegex: true,
  })
  assert.ok(longRx.regexError)

  // Affix
  const aff = computeBatchRenames(subset, {
    mode: 'affix',
    prefix: '2026_',
    suffix: '_ok',
    keepExtension: true,
  })
  assert.deepEqual(
    aff.items.map((i) => i.newName),
    ['2026_draft_one_ok.pdf', '2026_draft_two_ok.pdf'],
  )

  // Template {name}_{n:03}
  const tpl = computeBatchRenames(subset, {
    mode: 'template',
    template: '{name}_{n:03}',
    startIndex: 7,
    keepExtension: true,
  })
  assert.deepEqual(
    tpl.items.map((i) => i.newName),
    ['draft_one_007.pdf', 'draft_two_008.pdf'],
  )
})

test('analyzeStorageInsights detects duplicates, category breakdown, and largest files', () => {
  const insights = analyzeStorageInsights(SAMPLE_FILES)
  assert.equal(insights.totalFiles, 6)
  assert.equal(insights.potentialDuplicateBytes, 6 * MB)
  assert.ok(insights.duplicateGroups.some((g) => g.matchType === 'exact_name_size' && g.files.length === 2))
  assert.ok(insights.duplicateGroups.some((g) => g.matchType === 'same_size_mime' && g.files.length === 3))
  assert.equal(insights.categories[0].category, 'doc')
  assert.equal(insights.largestFiles[0].sizeBytes, 6 * MB)
  assert.ok(insights.largestFiles.length <= 15)
})

test('groupPhotosByMonth filters images, sorts newest-first, and formats Vietnamese month labels', () => {
  const groups = groupPhotosByMonth(SAMPLE_FILES)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].monthKey, '2026-12')
  assert.equal(groups[0].label, 'Tháng 12, 2026')
  assert.equal(groups[0].files[0].id, 'f2')
  assert.equal(groups[1].monthKey, '2026-11')
  assert.equal(groups[1].label, 'Tháng 11, 2026')
  assert.equal(groups[1].files[0].id, 'f3')
})

test('parseZipArchiveEntries and extractZipEntryBytes round-trip buildZipBytes and enforce 50MB zip-bomb cap', async () => {
  const bin = new Uint8Array([1, 2, 3, 250, 251, 252])
  const text = new TextEncoder().encode('Xin chào Arke Storage!')
  const archive = buildZipBytes([
    { path: 'docs/hello.txt', bytes: text, modifiedAt: Date.UTC(2026, 11, 10, 8, 15, 0) },
    { path: 'img/raw.bin', bytes: bin, modifiedAt: Date.UTC(2026, 11, 10, 8, 15, 0) },
  ])

  const entries = parseZipArchiveEntries(archive)
  assert.equal(entries.length, 2)
  assert.equal(entries[0].path, 'docs/hello.txt')
  assert.equal(entries[0].isDir, false)
  assert.equal(entries[1].path, 'img/raw.bin')

  const extractedTxt = await extractZipEntryBytes(archive, entries[0])
  assert.equal(new TextDecoder().decode(extractedTxt), 'Xin chào Arke Storage!')

  const extractedBin = await extractZipEntryBytes(archive, entries[1])
  assert.deepEqual(extractedBin, bin)

  // Zip-bomb pre-check cap (50 MB)
  await assert.rejects(
    () =>
      extractZipEntryBytes(archive, {
        ...entries[0],
        uncompressedSize: 60 * 1024 * 1024,
      }),
    /50 MB/,
  )
})
