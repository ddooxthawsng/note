import assert from 'node:assert/strict'
import test from 'node:test'
import {
  NOTE_HISTORY_MERGE_WINDOW_MS,
  appendCoalescedNoteHistory,
  shouldPushNoteHistory,
} from '../src/tools/notes/utils/noteHistory.ts'

function entry(title, savedAt, editedBy = 'alice@example.com') {
  return { title, savedAt, editedBy }
}

test('shouldPushNoteHistory pushes when history is empty or forceSnapshot is true', () => {
  assert.equal(shouldPushNoteHistory([], 'a@x.com', 'a@x.com', 1000, false), true)
  const existing = [entry('v1', 1000, 'a@x.com')]
  assert.equal(shouldPushNoteHistory(existing, 'a@x.com', 'a@x.com', 2000, true), true)
})

test('shouldPushNoteHistory coalesces edits by same editor within 5 minutes and splits at >= 5 minutes', () => {
  const start = 1_000_000
  const existing = [entry('v1', start, 'Alice@Example.com')]

  assert.equal(
    shouldPushNoteHistory(
      existing,
      'Alice@Example.com',
      'alice@example.com',
      start + NOTE_HISTORY_MERGE_WINDOW_MS - 1,
      false,
    ),
    false,
  )
  assert.equal(
    shouldPushNoteHistory(
      existing,
      'alice@example.com',
      'alice@example.com',
      start + NOTE_HISTORY_MERGE_WINDOW_MS,
      false,
    ),
    true,
  )
})

test('shouldPushNoteHistory splits checkpoint when a different collaborator edits within 5 minutes', () => {
  const start = 1_000_000
  const existing = [entry('v1', start, 'alice@example.com')]
  assert.equal(
    shouldPushNoteHistory(existing, 'alice@example.com', 'bob@example.com', start + 30_000, false),
    true,
  )
  // Missing editor identity falls back to time-window coalescing
  assert.equal(
    shouldPushNoteHistory(existing, null, 'bob@example.com', start + 30_000, false),
    false,
  )
})

test('appendCoalescedNoteHistory preserves pre-edit checkpoint and caps at maxEntries', () => {
  const start = 1_000_000
  let history = appendCoalescedNoteHistory([], entry('Before', start), {
    previousEditor: 'a@x.com',
    currentEditor: 'a@x.com',
    nowMs: start,
    maxEntries: 30,
  })
  assert.equal(history.length, 1)
  assert.equal(history[0].title, 'Before')

  // 2 minutes later same editor -> coalesced, keeps original "Before" checkpoint
  history = appendCoalescedNoteHistory(history, entry('Mid', start + 120_000), {
    previousEditor: 'a@x.com',
    currentEditor: 'a@x.com',
    nowMs: start + 120_000,
    maxEntries: 30,
  })
  assert.equal(history.length, 1)
  assert.equal(history[0].title, 'Before')

  // 6 minutes later -> new checkpoint
  history = appendCoalescedNoteHistory(history, entry('Later', start + 360_000), {
    previousEditor: 'a@x.com',
    currentEditor: 'a@x.com',
    nowMs: start + 360_000,
    maxEntries: 30,
  })
  assert.equal(history.length, 2)
  assert.equal(history[0].title, 'Later')

  // Cap at maxEntries (30)
  let big = []
  for (let i = 0; i < 35; i += 1) {
    big = appendCoalescedNoteHistory(big, entry(`v${i}`, i * NOTE_HISTORY_MERGE_WINDOW_MS), {
      previousEditor: 'a@x.com',
      currentEditor: 'a@x.com',
      nowMs: i * NOTE_HISTORY_MERGE_WINDOW_MS,
      maxEntries: 30,
    })
  }
  assert.equal(big.length, 30)
  assert.equal(big[0].title, 'v34')
})
