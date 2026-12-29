import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canDropNoteInFolder,
  clampDragTilt,
  computeDropPosition,
  computeReorderedNotes,
} from '../src/tools/notes/utils/noteDragHelpers.ts'

test('computeReorderedNotes reorders inside the same section (before and after)', () => {
  const initial = [
    { id: 'a', isPinned: true },
    { id: 'b', isPinned: true },
    { id: 'c', isPinned: false },
    { id: 'd', isPinned: false },
  ]

  const movedAfter = computeReorderedNotes(initial, 'a', 'b', 'after', true)
  assert.deepEqual(movedAfter, [
    { id: 'b', isPinned: true },
    { id: 'a', isPinned: true },
    { id: 'c', isPinned: false },
    { id: 'd', isPinned: false },
  ])

  const movedBefore = computeReorderedNotes(initial, 'd', 'c', 'before', false)
  assert.deepEqual(movedBefore, [
    { id: 'a', isPinned: true },
    { id: 'b', isPinned: true },
    { id: 'd', isPinned: false },
    { id: 'c', isPinned: false },
  ])
})

test('computeReorderedNotes supports cross-section pin/unpin and empty section drops', () => {
  const initial = [
    { id: 'a', isPinned: true },
    { id: 'b', isPinned: false },
    { id: 'c', isPinned: false },
  ]

  const pinned = computeReorderedNotes(initial, 'c', null, 'after', true)
  assert.deepEqual(pinned, [
    { id: 'a', isPinned: true },
    { id: 'c', isPinned: true },
    { id: 'b', isPinned: false },
  ])

  const unpinned = computeReorderedNotes(initial, 'a', null, 'after', false)
  assert.deepEqual(unpinned, [
    { id: 'b', isPinned: false },
    { id: 'c', isPinned: false },
    { id: 'a', isPinned: false },
  ])

  const onlyUnpinned = [{ id: 'x', isPinned: false }]
  const pinnedEmpty = computeReorderedNotes(onlyUnpinned, 'x', null, 'after', true)
  assert.deepEqual(pinnedEmpty, [{ id: 'x', isPinned: true }])
})

test('computeReorderedNotes returns original reference on no-op or missing ids', () => {
  const initial = [
    { id: 'a', isPinned: true },
    { id: 'b', isPinned: false },
  ]

  assert.equal(computeReorderedNotes(initial, 'a', 'a', 'before', true), initial)
  assert.equal(computeReorderedNotes(initial, 'missing', 'b', 'after', false), initial)
  assert.equal(computeReorderedNotes(initial, 'a', 'b', 'before', true), initial)
})

test('computeDropPosition checks horizontal and vertical midpoints', () => {
  const rect = { left: 100, top: 200, width: 200, height: 100 }

  assert.equal(computeDropPosition({ x: 199, y: 250 }, rect, 'horizontal'), 'before')
  assert.equal(computeDropPosition({ x: 200, y: 250 }, rect, 'horizontal'), 'after')
  assert.equal(computeDropPosition({ x: 200, y: 249 }, rect, 'vertical'), 'before')
  assert.equal(computeDropPosition({ x: 200, y: 250 }, rect, 'vertical'), 'after')
})

test('clampDragTilt clamps velocity and respects reduced motion', () => {
  assert.equal(clampDragTilt(100), 5.5)
  assert.equal(clampDragTilt(-100), -5.5)
  assert.equal(clampDragTilt(10, 5.5, false), 3.2)
  assert.equal(clampDragTilt(100, 5.5, true), 0)
  assert.equal(clampDragTilt(Number.NaN), 0)
})

test('canDropNoteInFolder requires matching owner for both note and folder', () => {
  assert.equal(canDropNoteInFolder('u1', 'u1', 'u1'), true)
  assert.equal(canDropNoteInFolder('u1', 'u2', 'u1'), false)
  assert.equal(canDropNoteInFolder('u2', 'u1', 'u1'), false)
  assert.equal(canDropNoteInFolder('u1', 'u1', undefined), false)
  assert.equal(canDropNoteInFolder(undefined, 'u1', 'u1'), false)
})
