import type * as Y from 'yjs'

export const MSG_SYNC_UPDATE = 1
export const MSG_SYNC_COMPLETE = 2
export const MSG_AWARENESS = 3
export const MSG_COMPACT = 4
export const MSG_SEED_UPDATE = 5
export const MSG_UPDATE_ACK = 6
export const MSG_COMPACT_NEEDED = 7

export const FLAG_NEEDS_SEED = 0x01
export const FLAG_IS_EMPTY = 0x02
export const FLAG_CAN_EDIT = 0x04

const COLLAB_PALETTE = [
  '#cc785c',
  '#2563eb',
  '#059669',
  '#d97706',
  '#9333ea',
  '#db2777',
  '#0891b2',
  '#dc2626',
] as const

export type ServerBinaryFrame =
  | { type: typeof MSG_SYNC_UPDATE; seq: number; payload: Uint8Array }
  | {
      type: typeof MSG_SYNC_COMPLETE
      maxSeq: number
      needsSeed: boolean
      isEmpty: boolean
      canEdit: boolean
    }
  | { type: typeof MSG_AWARENESS; payload: Uint8Array }
  | { type: typeof MSG_UPDATE_ACK; seq: number }
  | { type: typeof MSG_COMPACT_NEEDED; seq: number }

export function pickCollaboratorColor(seed: string): string {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return COLLAB_PALETTE[Math.abs(hash) % COLLAB_PALETTE.length]
}

function readInt64BE(bytes: Uint8Array, offset: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8)
  const high = view.getInt32(0, false)
  const low = view.getUint32(4, false)
  return high * 4294967296 + low
}

function writeInt64BE(bytes: Uint8Array, offset: number, value: number): void {
  const safe = Math.max(0, Math.floor(value))
  const high = Math.floor(safe / 4294967296)
  const low = safe >>> 0
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8)
  view.setInt32(0, high, false)
  view.setUint32(4, low, false)
}

function buildPrefixedFrame(msgType: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + payload.byteLength)
  out[0] = msgType
  out.set(payload, 1)
  return out
}

export function encodeClientUpdate(update: Uint8Array): Uint8Array {
  return buildPrefixedFrame(MSG_SYNC_UPDATE, update)
}

export function encodeClientSeed(update: Uint8Array): Uint8Array {
  return buildPrefixedFrame(MSG_SEED_UPDATE, update)
}

export function encodeClientAwareness(payload: Uint8Array): Uint8Array {
  return buildPrefixedFrame(MSG_AWARENESS, payload)
}

export function encodeClientCompact(baseSeq: number, merged: Uint8Array): Uint8Array {
  const out = new Uint8Array(9 + merged.byteLength)
  out[0] = MSG_COMPACT
  writeInt64BE(out, 1, baseSeq)
  out.set(merged, 9)
  return out
}

export function decodeServerFrame(buf: ArrayBuffer | Uint8Array): ServerBinaryFrame | null {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  if (bytes.byteLength < 1) return null
  const msgType = bytes[0]
  switch (msgType) {
    case MSG_SYNC_UPDATE: {
      if (bytes.byteLength < 10) return null
      return {
        type: MSG_SYNC_UPDATE,
        seq: readInt64BE(bytes, 1),
        payload: bytes.subarray(9),
      }
    }
    case MSG_SYNC_COMPLETE: {
      if (bytes.byteLength < 10) return null
      const flags = bytes[9]
      return {
        type: MSG_SYNC_COMPLETE,
        maxSeq: readInt64BE(bytes, 1),
        needsSeed: (flags & FLAG_NEEDS_SEED) !== 0,
        isEmpty: (flags & FLAG_IS_EMPTY) !== 0,
        canEdit: (flags & FLAG_CAN_EDIT) !== 0,
      }
    }
    case MSG_AWARENESS: {
      if (bytes.byteLength < 2) return null
      return {
        type: MSG_AWARENESS,
        payload: bytes.subarray(1),
      }
    }
    case MSG_UPDATE_ACK:
    case MSG_COMPACT_NEEDED: {
      if (bytes.byteLength < 9) return null
      return {
        type: msgType,
        seq: readInt64BE(bytes, 1),
      }
    }
    default:
      return null
  }
}

export function applyStringDiffToYText(
  yText: Y.Text,
  nextValue: string,
  origin: string,
): boolean {
  const prevValue = yText.toString()
  if (prevValue === nextValue) return false

  let prefix = 0
  const minLen = Math.min(prevValue.length, nextValue.length)
  while (prefix < minLen && prevValue.charCodeAt(prefix) === nextValue.charCodeAt(prefix)) {
    prefix += 1
  }

  let prevSuffix = prevValue.length
  let nextSuffix = nextValue.length
  while (
    prevSuffix > prefix &&
    nextSuffix > prefix &&
    prevValue.charCodeAt(prevSuffix - 1) === nextValue.charCodeAt(nextSuffix - 1)
  ) {
    prevSuffix -= 1
    nextSuffix -= 1
  }

  const deleteCount = prevSuffix - prefix
  const insertText = nextValue.slice(prefix, nextSuffix)
  const apply = () => {
    if (deleteCount > 0) yText.delete(prefix, deleteCount)
    if (insertText.length > 0) yText.insert(prefix, insertText)
  }

  if (yText.doc) {
    yText.doc.transact(apply, origin)
  } else {
    apply()
  }
  return true
}

export function computeAdjustedCursor(
  prevValue: string,
  nextValue: string,
  start: number,
  end: number,
): { start: number; end: number } {
  let prefix = 0
  const minLen = Math.min(prevValue.length, nextValue.length)
  while (prefix < minLen && prevValue.charCodeAt(prefix) === nextValue.charCodeAt(prefix)) {
    prefix += 1
  }

  let prevSuffix = prevValue.length
  let nextSuffix = nextValue.length
  while (
    prevSuffix > prefix &&
    nextSuffix > prefix &&
    prevValue.charCodeAt(prevSuffix - 1) === nextValue.charCodeAt(nextSuffix - 1)
  ) {
    prevSuffix -= 1
    nextSuffix -= 1
  }

  const delta = nextSuffix - prevSuffix
  const adjust = (pos: number) => {
    if (pos <= prefix) return pos
    if (pos >= prevSuffix) return Math.max(prefix, pos + delta)
    return Math.min(nextSuffix, pos)
  }

  return {
    start: Math.max(0, Math.min(nextValue.length, adjust(start))),
    end: Math.max(0, Math.min(nextValue.length, adjust(end))),
  }
}
