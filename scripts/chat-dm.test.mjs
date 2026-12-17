import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canEditOrDeleteChatMessage,
  formatRetentionRemaining,
  resolveRoomDisplayName,
} from '../src/tools/chat/chatHelpers.ts'
import { parseRealtimeEvent } from '../src/shared/lib/realtimeEventParser.ts'

test('resolveRoomDisplayName resolves quick_drop, dm peer over room.name, and group names', () => {
  assert.equal(
    resolveRoomDisplayName({ type: 'quick_drop', name: 'Quick Drop (Saved)' }, 'u1'),
    'Quick Drop (Saved Messages)',
  )
  assert.equal(
    resolveRoomDisplayName(
      { type: 'quick_drop', name: 'Quick Drop (Saved)' },
      'u1',
      { shortQuickDrop: true },
    ),
    'Quick Drop',
  )

  // Recipient of DM must see the OTHER member's name, not room.name (which was saved as recipient's own name)
  const dmRoom = {
    type: 'dm',
    name: 'Bob Nguyen',
    members: [
      { uid: 'u-alice', displayName: 'Alice Tran', email: 'alice@example.com' },
      { uid: 'u-bob', displayName: 'Bob Nguyen', email: 'bob@example.com' },
    ],
  }
  assert.equal(resolveRoomDisplayName(dmRoom, 'u-bob'), 'Alice Tran')
  assert.equal(resolveRoomDisplayName(dmRoom, 'u-alice'), 'Bob Nguyen')

  // Peer with only email
  assert.equal(
    resolveRoomDisplayName(
      {
        type: 'dm',
        name: 'Fallback Name',
        members: [
          { uid: 'u-me', displayName: 'Me', email: 'me@example.com' },
          { uid: 'u-peer', email: 'peer@example.com' },
        ],
      },
      'u-me',
    ),
    'peer@example.com',
  )

  // DM with no peer in members falls back to room.name then Direct Message
  assert.equal(
    resolveRoomDisplayName({ type: 'dm', name: 'Saved DM', members: [{ uid: 'u1' }] }, 'u1'),
    'Saved DM',
  )
  assert.equal(
    resolveRoomDisplayName({ type: 'dm', name: '', members: [] }, 'u1'),
    'Direct Message',
  )

  // Group rooms use room.name or Chat Room
  assert.equal(resolveRoomDisplayName({ type: 'group', name: 'Design Team' }, 'u1'), 'Design Team')
  assert.equal(resolveRoomDisplayName({ type: 'group', name: '' }, 'u1'), 'Chat Room')
})

test('canEditOrDeleteChatMessage enforces admin and own dm/quick_drop rules', () => {
  assert.equal(canEditOrDeleteChatMessage({ senderId: 'u1' }, 'dm', null), false)
  assert.equal(canEditOrDeleteChatMessage({ senderId: 'u1' }, 'dm', undefined), false)

  // Admin can edit/delete any message in any room
  assert.equal(
    canEditOrDeleteChatMessage({ senderId: 'u2' }, 'group', { uid: 'admin-1', role: 'admin' }),
    true,
  )
  assert.equal(
    canEditOrDeleteChatMessage({ senderId: 'u2' }, 'dm', { uid: 'admin-1', role: 'admin' }),
    true,
  )

  // Regular user can edit/delete own message in dm and quick_drop
  assert.equal(
    canEditOrDeleteChatMessage({ senderId: 'u1' }, 'dm', { uid: 'u1', role: 'user' }),
    true,
  )
  assert.equal(
    canEditOrDeleteChatMessage({ senderId: 'u1' }, 'quick_drop', { uid: 'u1', role: 'user' }),
    true,
  )

  // Regular user cannot edit/delete peer messages or group messages
  assert.equal(
    canEditOrDeleteChatMessage({ senderId: 'u2' }, 'dm', { uid: 'u1', role: 'user' }),
    false,
  )
  assert.equal(
    canEditOrDeleteChatMessage({ senderId: 'u2' }, 'quick_drop', { uid: 'u1', role: 'user' }),
    false,
  )
  assert.equal(
    canEditOrDeleteChatMessage({ senderId: 'u1' }, 'group', { uid: 'u1', role: 'user' }),
    false,
  )
})

test('formatRetentionRemaining formats expired, same-day, and multi-day remaining strings', () => {
  const dayMs = 86_400_000
  const created = 1_700_000_000_000

  assert.equal(formatRetentionRemaining(created, created + 7 * dayMs), 'Sắp hết hạn')
  assert.equal(formatRetentionRemaining(created, created + 8 * dayMs), 'Sắp hết hạn')
  assert.equal(formatRetentionRemaining(created, created + 6 * dayMs + 1_000), 'Hết hạn trong hôm nay')
  assert.equal(formatRetentionRemaining(created, created + 6 * dayMs), 'Còn 1 ngày')
  assert.equal(formatRetentionRemaining(created, created + 2 * dayMs + 10_000), 'Còn 5 ngày')
  assert.equal(formatRetentionRemaining(created, created), 'Còn 7 ngày')
  assert.equal(formatRetentionRemaining(created, created + dayMs, 3), 'Còn 2 ngày')
})

test('parseRealtimeEvent preserves senderId, senderName, and preview on chat_rooms_changed', () => {
  const evt = parseRealtimeEvent(
    JSON.stringify({
      type: 'chat_rooms_changed',
      reason: 'message',
      roomId: 'dm-1',
      senderId: 'u-alice',
      senderName: 'Alice',
      preview: 'Hello there!',
    }),
  )
  assert.deepEqual(evt, {
    type: 'chat_rooms_changed',
    reason: 'message',
    roomId: 'dm-1',
    actorId: undefined,
    senderId: 'u-alice',
    senderName: 'Alice',
    preview: 'Hello there!',
  })
})
