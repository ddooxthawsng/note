import assert from 'node:assert/strict'
import test from 'node:test'
import {
  parseRealtimeEvent,
  shouldNotifyShareToast,
} from '../src/shared/lib/realtimeEventParser.ts'

test('parseRealtimeEvent parses notes_changed with shared, unshared, and updated reasons', () => {
  const shared = parseRealtimeEvent(
    JSON.stringify({
      type: 'notes_changed',
      reason: 'shared',
      noteId: 'n-1',
      noteTitle: 'Sprint Plan',
      actorEmail: 'alice@example.com',
    }),
  )
  assert.deepEqual(shared, {
    type: 'notes_changed',
    reason: 'shared',
    noteId: 'n-1',
    noteTitle: 'Sprint Plan',
    actorEmail: 'alice@example.com',
  })

  const unshared = parseRealtimeEvent(
    JSON.stringify({
      type: 'notes_changed',
      reason: 'unshared',
      noteId: 'n-2',
      noteTitle: 'Private Draft',
      actorEmail: 'bob@example.com',
    }),
  )
  assert.deepEqual(unshared, {
    type: 'notes_changed',
    reason: 'unshared',
    noteId: 'n-2',
    noteTitle: 'Private Draft',
    actorEmail: 'bob@example.com',
  })

  const updated = parseRealtimeEvent(
    JSON.stringify({
      type: 'notes_changed',
      reason: 'updated',
      noteId: 'n-3',
    }),
  )
  assert.deepEqual(updated, {
    type: 'notes_changed',
    reason: 'updated',
    noteId: 'n-3',
    noteTitle: undefined,
    actorEmail: undefined,
  })
})

test('parseRealtimeEvent parses folders_changed including includesNotes flag', () => {
  const evt = parseRealtimeEvent(
    JSON.stringify({
      type: 'folders_changed',
      reason: 'shared',
      folderId: 'f-1',
      folderName: 'Team Docs',
      actorEmail: 'lead@example.com',
      includesNotes: true,
    }),
  )
  assert.deepEqual(evt, {
    type: 'folders_changed',
    reason: 'shared',
    folderId: 'f-1',
    folderName: 'Team Docs',
    actorEmail: 'lead@example.com',
    includesNotes: true,
  })

  const noNotes = parseRealtimeEvent(
    JSON.stringify({
      type: 'folders_changed',
      reason: 'updated',
      folderId: 'f-2',
    }),
  )
  assert.deepEqual(noNotes, {
    type: 'folders_changed',
    reason: 'updated',
    folderId: 'f-2',
    folderName: undefined,
    actorEmail: undefined,
    includesNotes: false,
  })
})

test('parseRealtimeEvent parses chat_rooms_changed and pong, ignores presence and malformed JSON', () => {
  assert.deepEqual(
    parseRealtimeEvent(
      JSON.stringify({
        type: 'chat_rooms_changed',
        reason: 'member_added',
        roomId: 'r-9',
        actorId: 'u-1',
      }),
    ),
    {
      type: 'chat_rooms_changed',
      reason: 'member_added',
      roomId: 'r-9',
      actorId: 'u-1',
    },
  )

  assert.deepEqual(parseRealtimeEvent(JSON.stringify({ type: 'pong', ts: 12345 })), {
    type: 'pong',
    ts: 12345,
  })

  assert.equal(
    parseRealtimeEvent(JSON.stringify({ type: 'presence', onlineUserIds: ['u-1'], count: 1 })),
    null,
  )
  assert.equal(parseRealtimeEvent('not valid json {'), null)
  assert.equal(parseRealtimeEvent('null'), null)
  assert.equal(parseRealtimeEvent(JSON.stringify({ hello: 'world' })), null)

  assert.deepEqual(parseRealtimeEvent(JSON.stringify({ type: 'custom_ping' })), {
    type: 'unknown',
    rawType: 'custom_ping',
  })
})

test('shouldNotifyShareToast returns user-facing toast only for shared and unshared events', () => {
  const noteShared = shouldNotifyShareToast({
    type: 'notes_changed',
    reason: 'shared',
    noteId: 'n-1',
    noteTitle: 'Roadmap',
    actorEmail: 'alice@example.com',
  })
  assert.equal(noteShared?.kind, 'success')
  assert.match(noteShared?.message ?? '', /Roadmap/)
  assert.match(noteShared?.message ?? '', /alice@example\.com/)

  const noteUnshared = shouldNotifyShareToast({
    type: 'notes_changed',
    reason: 'unshared',
    noteId: 'n-1',
    noteTitle: 'Roadmap',
    actorEmail: 'alice@example.com',
  })
  assert.equal(noteUnshared?.kind, 'info')
  assert.match(noteUnshared?.message ?? '', /Roadmap/)

  assert.equal(
    shouldNotifyShareToast({
      type: 'notes_changed',
      reason: 'updated',
      noteId: 'n-1',
    }),
    null,
  )

  const folderShared = shouldNotifyShareToast({
    type: 'folders_changed',
    reason: 'shared',
    folderId: 'f-1',
    folderName: 'Design',
    actorEmail: 'bob@example.com',
    includesNotes: true,
  })
  assert.equal(folderShared?.kind, 'success')
  assert.match(folderShared?.message ?? '', /Design/)
  assert.match(folderShared?.message ?? '', /bob@example\.com/)

  const folderUnshared = shouldNotifyShareToast({
    type: 'folders_changed',
    reason: 'unshared',
    folderId: 'f-1',
    folderName: 'Design',
    includesNotes: true,
  })
  assert.equal(folderUnshared?.kind, 'info')
  assert.match(folderUnshared?.message ?? '', /Design/)

  assert.equal(
    shouldNotifyShareToast({
      type: 'folders_changed',
      reason: 'deleted',
      folderId: 'f-1',
      includesNotes: true,
    }),
    null,
  )
  assert.equal(shouldNotifyShareToast({ type: 'pong' }), null)
  assert.equal(
    shouldNotifyShareToast({ type: 'chat_rooms_changed', reason: 'created' }),
    null,
  )
})

test('parseRealtimeEvent preserves optional actorClientId and updatedAt on notes_changed', () => {
  const evt = parseRealtimeEvent(
    JSON.stringify({
      type: 'notes_changed',
      reason: 'updated',
      noteId: 'n-9',
      noteTitle: 'Daily',
      actorEmail: 'me@example.com',
      actorClientId: 'tab-abc-123',
      updatedAt: 1700000000123,
    }),
  )
  assert.deepEqual(evt, {
    type: 'notes_changed',
    reason: 'updated',
    noteId: 'n-9',
    noteTitle: 'Daily',
    actorEmail: 'me@example.com',
    actorClientId: 'tab-abc-123',
    updatedAt: 1700000000123,
  })
})
