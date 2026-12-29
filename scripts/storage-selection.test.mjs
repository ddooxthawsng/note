import assert from 'node:assert/strict'
import test from 'node:test'
import {
  STORAGE_BATCH_CHUNK_SIZE,
  chunkUniqueIds,
  collectDescendantFolderIds,
  computeRangeSelection,
  normalizeSelectionRect,
  rectsIntersect,
} from '../src/tools/storage/selectionUtils.ts'

test('collectDescendantFolderIds gathers nested folders, handles cycles and overlapping roots', () => {
  const folders = [
    { id: 'root-a', parentId: null },
    { id: 'child-1', parentId: 'root-a' },
    { id: 'child-2', parentId: 'root-a' },
    { id: 'grand-1', parentId: 'child-1' },
    { id: 'sibling', parentId: null },
    { id: 'sibling-child', parentId: 'sibling' },
    { id: 'cyc-a', parentId: 'cyc-b' },
    { id: 'cyc-b', parentId: 'cyc-a' },
  ]

  assert.deepEqual(
    Array.from(collectDescendantFolderIds(['root-a'], folders)).sort(),
    ['child-1', 'child-2', 'grand-1', 'root-a'],
  )

  // Overlapping roots & unknown IDs
  assert.deepEqual(
    Array.from(collectDescendantFolderIds(['root-a', 'child-1', 'unknown'], folders)).sort(),
    ['child-1', 'child-2', 'grand-1', 'root-a'],
  )

  // Cycle safety
  assert.deepEqual(
    Array.from(collectDescendantFolderIds(['cyc-a'], folders)).sort(),
    ['cyc-a', 'cyc-b'],
  )
})

test('computeRangeSelection handles forward, reverse, additive, and missing anchor', () => {
  const order = ['folder:1', 'folder:2', 'file:a', 'file:b', 'file:c']

  // Forward range
  assert.deepEqual(
    Array.from(
      computeRangeSelection(order, 'folder:2', 'file:b', new Set(['folder:2']), true),
    ),
    ['folder:2', 'file:a', 'file:b'],
  )

  // Reverse range preserving existing additive selection
  assert.deepEqual(
    Array.from(
      computeRangeSelection(order, 'file:b', 'folder:1', new Set(['file:c']), true),
    ).sort(),
    ['file:a', 'file:b', 'file:c', 'folder:1', 'folder:2'],
  )

  // Non-additive replaces prior selection
  assert.deepEqual(
    Array.from(
      computeRangeSelection(order, 'file:a', 'file:b', new Set(['folder:1']), false),
    ),
    ['file:a', 'file:b'],
  )

  // Missing anchor selects target only
  assert.deepEqual(
    Array.from(computeRangeSelection(order, null, 'file:a', new Set(['folder:1']), true)),
    ['folder:1', 'file:a'],
  )
})

test('normalizeSelectionRect and rectsIntersect handle all drag directions', () => {
  const rect = normalizeSelectionRect(300, 220, 120, 80)
  assert.deepEqual(rect, {
    left: 120,
    top: 80,
    right: 300,
    bottom: 220,
    width: 180,
    height: 140,
  })

  assert.equal(rectsIntersect(rect, { left: 250, top: 200, right: 360, bottom: 260 }), true)
  assert.equal(rectsIntersect(rect, { left: 301, top: 80, right: 400, bottom: 220 }), false)
  assert.equal(rectsIntersect(rect, { left: 100, top: 221, right: 200, bottom: 300 }), false)
})

test('chunkUniqueIds trims, deduplicates, handles exact boundaries, and splits 1249 items', () => {
  assert.deepEqual(chunkUniqueIds([]), [])
  assert.deepEqual(chunkUniqueIds(['  ', '', ' a ', 'b', 'a', 'c']), [['a', 'b', 'c']])

  const exact200 = Array.from({ length: STORAGE_BATCH_CHUNK_SIZE }, (_, i) => `id-${i}`)
  const exactChunks = chunkUniqueIds(exact200)
  assert.equal(exactChunks.length, 1)
  assert.equal(exactChunks[0].length, 200)

  const boundary201 = Array.from({ length: STORAGE_BATCH_CHUNK_SIZE + 1 }, (_, i) => `id-${i}`)
  assert.deepEqual(
    chunkUniqueIds(boundary201).map((c) => c.length),
    [200, 1],
  )

  const bulk1249 = Array.from({ length: 1249 }, (_, i) => `file-${i}`)
  const bulkChunks = chunkUniqueIds(bulk1249)
  assert.deepEqual(
    bulkChunks.map((c) => c.length),
    [200, 200, 200, 200, 200, 200, 49],
  )
})
