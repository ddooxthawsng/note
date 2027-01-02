const DAY_MS = 86_400_000

export function resolveRoomDisplayName(
  room: {
    type: string
    name?: string | null
    members?: Array<{ uid: string; displayName?: string; email?: string }>
  },
  currentUid?: string | null,
  options?: { shortQuickDrop?: boolean },
): string {
  if (room.type === 'quick_drop') {
    return options?.shortQuickDrop ? 'Quick Drop' : 'Quick Drop (Saved Messages)'
  }

  if (room.type === 'dm') {
    const peer = room.members?.find((m) => m.uid && m.uid !== currentUid)
    if (peer) {
      return peer.displayName || peer.email || room.name || 'Direct Message'
    }
    return room.name || 'Direct Message'
  }

  return room.name || 'Chat Room'
}

export function canEditOrDeleteChatMessage(
  msg: { senderId: string },
  roomType: string | undefined,
  currentUser: { uid: string; role?: string } | null | undefined,
): boolean {
  if (!currentUser) return false
  if (currentUser.role === 'admin' || currentUser.role === 'sub_admin') return true
  return (roomType === 'dm' || roomType === 'quick_drop') && msg.senderId === currentUser.uid
}

export function formatRetentionRemaining(
  createdAtMs: number,
  nowMs: number,
  retentionDays = 7,
): string {
  const remainingMs = createdAtMs + retentionDays * DAY_MS - nowMs
  if (remainingMs <= 0) return 'Sắp hết hạn'
  if (remainingMs < DAY_MS) return 'Hết hạn trong hôm nay'
  const days = Math.ceil(remainingMs / DAY_MS)
  return `Còn ${days} ngày`
}
