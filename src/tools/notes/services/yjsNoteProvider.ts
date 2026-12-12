import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness'
import { getWsUrl } from '@/shared/lib/apiClient'
import { deleteSnapshot, getSnapshot, setSnapshot } from '@/shared/lib/localCache'
import {
  MSG_SYNC_UPDATE,
  MSG_SYNC_COMPLETE,
  MSG_AWARENESS,
  MSG_UPDATE_ACK,
  MSG_COMPACT_NEEDED,
  pickCollaboratorColor,
  encodeClientUpdate,
  encodeClientSeed,
  encodeClientAwareness,
  encodeClientCompact,
  decodeServerFrame,
} from '@/tools/notes/services/yjsProtocol'

export {
  MSG_SYNC_UPDATE,
  MSG_SYNC_COMPLETE,
  MSG_AWARENESS,
  MSG_COMPACT,
  MSG_SEED_UPDATE,
  MSG_UPDATE_ACK,
  MSG_COMPACT_NEEDED,
  FLAG_NEEDS_SEED,
  FLAG_IS_EMPTY,
  FLAG_CAN_EDIT,
  pickCollaboratorColor,
  encodeClientUpdate,
  encodeClientSeed,
  encodeClientAwareness,
  encodeClientCompact,
  decodeServerFrame,
  applyStringDiffToYText,
  computeAdjustedCursor,
  type ServerBinaryFrame,
} from '@/tools/notes/services/yjsProtocol'

const UPDATE_BATCH_MS = 40
const AWARENESS_THROTTLE_MS = 80
const SNAPSHOT_DEBOUNCE_MS = 1500
const HEARTBEAT_MS = 45_000
const OFFLINE_FALLBACK_MS = 2_500

export type CollabConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'closed'

export interface CollabPeer {
  userId: string
  displayName: string
  email?: string
  role: string
  canEdit: boolean
  color: string
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(bin)
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i)
  }
  return out
}

export interface YjsNoteProviderOptions {
  noteId: string
  user: {
    uid: string
    name: string
    color: string
    role: string
  }
  onStatusChange?: (status: CollabConnectionStatus) => void
  onSynced?: (info: { maxSeq: number; needsSeed: boolean; isEmpty: boolean; canEdit: boolean }) => void
  onRemoteUpdate?: () => void
  onLocalEdit?: () => void
  onPresence?: (peers: CollabPeer[]) => void
  onMetaUpdated?: (patch: Record<string, unknown>) => void
  onAclChanged?: (info: { revoked: boolean; role?: string; canEdit?: boolean }) => void
  onNoteDeleted?: () => void
  onError?: (message: string) => void
}

export class YjsNoteProvider {
  readonly instanceId = crypto.randomUUID()
  readonly doc = new Y.Doc()
  readonly awareness = new Awareness(this.doc)

  private readonly noteId: string
  private readonly opts: YjsNoteProviderOptions
  private readonly cacheKey: string
  private readonly unsentKey: string
  private readonly bc: BroadcastChannel | null

  private ws: WebSocket | null = null
  private destroyed = false
  private synced = false
  private seeding = false
  private latestServerSeq = 0
  private attempt = 0
  private pendingOutgoing: Uint8Array[] = []
  private unsentCacheLoaded = false
  private pendingAwarenessClients = new Set<number>()

  private batchTimer: ReturnType<typeof setTimeout> | null = null
  private awarenessTimer: ReturnType<typeof setTimeout> | null = null
  private snapshotTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private offlineTimer: ReturnType<typeof setTimeout> | null = null

  constructor(opts: YjsNoteProviderOptions) {
    this.noteId = opts.noteId
    this.opts = opts
    this.cacheKey = `yjs:${opts.noteId}`
    this.unsentKey = `yjs-unsent:${opts.noteId}`
    this.bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(`yjs-note:${opts.noteId}`) : null

    this.awareness.setLocalStateField('user', {
      uid: opts.user.uid,
      name: opts.user.name,
      color: opts.user.color,
      role: opts.user.role,
    })

    this.doc.on('update', this.handleDocUpdate)
    this.awareness.on('update', this.handleAwarenessUpdate)
    if (this.bc) {
      this.bc.onmessage = (event) => {
        if (this.destroyed || this.isWsOpen()) return
        const payload = event.data
        if (payload instanceof Uint8Array || payload instanceof ArrayBuffer) {
          const bytes = payload instanceof Uint8Array ? payload : new Uint8Array(payload)
          Y.applyUpdate(this.doc, bytes, 'remote')
          this.opts.onRemoteUpdate?.()
        }
      }
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline)
      window.addEventListener('offline', this.handleOffline)
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      void this.hydrateOfflineFallback()
    } else {
      this.offlineTimer = setTimeout(() => {
        if (!this.destroyed && !this.synced) {
          void this.hydrateOfflineFallback()
        }
      }, OFFLINE_FALLBACK_MS)
      this.connect()
    }
  }

  getLatestServerSeq(): number {
    return this.latestServerSeq
  }

  updateLocalUser(user: { uid: string; name: string; color: string; role: string }): void {
    this.awareness.setLocalStateField('user', user)
  }

  runSeed(populate: () => void): void {
    if (this.destroyed) return
    this.seeding = true
    try {
      populate()
    } finally {
      this.seeding = false
    }
    this.sendSeedUpdate(Y.encodeStateAsUpdate(this.doc))
  }

  sendSeedUpdate(bytes?: Uint8Array): void {
    if (this.destroyed) return
    const update = bytes ?? Y.encodeStateAsUpdate(this.doc)
    if (update.byteLength === 0) return
    if (this.isWsOpen()) {
      this.ws!.send(encodeClientSeed(update))
    }
    this.scheduleSnapshotSave()
  }

  flushPendingUpdates(): void {
    if (this.batchTimer) {
      clearTimeout(this.batchTimer)
      this.batchTimer = null
    }
    this.flushBatch()
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.flushPendingUpdates()
    this.saveSnapshotNow()

    if (this.awarenessTimer) clearTimeout(this.awarenessTimer)
    if (this.snapshotTimer) clearTimeout(this.snapshotTimer)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.offlineTimer) clearTimeout(this.offlineTimer)
    if (this.pingTimer) clearInterval(this.pingTimer)

    this.doc.off('update', this.handleDocUpdate)
    this.awareness.off('update', this.handleAwarenessUpdate)

    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline)
      window.removeEventListener('offline', this.handleOffline)
    }

    try {
      this.bc?.close()
    } catch {
      // Ignore
    }
    try {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.close(1000, 'Editor closed')
      } else {
        this.ws?.close()
      }
    } catch {
      // Ignore
    }
    this.ws = null
    this.awareness.destroy()
    this.doc.destroy()
    this.opts.onStatusChange?.('closed')
  }

  private isWsOpen(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN)
  }

  private handleOnline = () => {
    if (this.destroyed) return
    this.attempt = 0
    if (!this.ws || this.ws.readyState === WebSocket.CLOSED) {
      this.connect()
    }
  }

  private handleOffline = () => {
    if (this.destroyed) return
    this.opts.onStatusChange?.('offline')
  }

  private handleDocUpdate = (update: Uint8Array, origin: unknown) => {
    if (this.destroyed || this.seeding) return
    if (origin === 'remote' || origin === 'seed' || origin === 'cache') return

    this.opts.onLocalEdit?.()
    this.pendingOutgoing.push(update)
    this.scheduleSnapshotSave()

    if (!this.isWsOpen()) {
      void this.persistUnsentUpdate(update)
      try {
        this.bc?.postMessage(update)
      } catch {
        // Ignore
      }
      return
    }

    if (!this.batchTimer) {
      this.batchTimer = setTimeout(() => {
        this.batchTimer = null
        this.flushBatch()
      }, UPDATE_BATCH_MS)
    }
  }

  private flushBatch(): void {
    if (this.pendingOutgoing.length === 0 || !this.isWsOpen()) return
    const merged =
      this.pendingOutgoing.length === 1
        ? this.pendingOutgoing[0]
        : Y.mergeUpdates(this.pendingOutgoing)
    this.pendingOutgoing = []
    try {
      this.ws!.send(encodeClientUpdate(merged))
    } catch {
      this.pendingOutgoing.unshift(merged)
      void this.persistUnsentUpdate(merged)
    }
  }

  private handleAwarenessUpdate = ({
    added,
    updated,
    removed,
  }: {
    added: number[]
    updated: number[]
    removed: number[]
  }, origin: unknown) => {
    if (this.destroyed || origin === 'remote') return
    for (const id of added) this.pendingAwarenessClients.add(id)
    for (const id of updated) this.pendingAwarenessClients.add(id)
    for (const id of removed) this.pendingAwarenessClients.add(id)

    if (!this.awarenessTimer) {
      this.awarenessTimer = setTimeout(() => {
        this.awarenessTimer = null
        if (this.destroyed || !this.isWsOpen() || this.pendingAwarenessClients.size === 0) return
        const clients = Array.from(this.pendingAwarenessClients)
        this.pendingAwarenessClients.clear()
        const encoded = encodeAwarenessUpdate(this.awareness, clients)
        this.ws!.send(encodeClientAwareness(encoded))
      }, AWARENESS_THROTTLE_MS)
    }
  }

  private scheduleSnapshotSave(): void {
    if (this.snapshotTimer) clearTimeout(this.snapshotTimer)
    this.snapshotTimer = setTimeout(() => {
      this.snapshotTimer = null
      this.saveSnapshotNow()
    }, SNAPSHOT_DEBOUNCE_MS)
  }

  private saveSnapshotNow(): void {
    try {
      const state = Y.encodeStateAsUpdate(this.doc)
      void setSnapshot(this.cacheKey, uint8ToBase64(state))
    } catch {
      // Ignore snapshot encoding errors on destroyed docs
    }
  }

  private async persistUnsentUpdate(update: Uint8Array): Promise<void> {
    try {
      const existingB64 = await getSnapshot<string>(this.unsentKey)
      let merged = update
      if (existingB64) {
        merged = Y.mergeUpdates([base64ToUint8(existingB64), update])
      }
      await setSnapshot(this.unsentKey, uint8ToBase64(merged))
    } catch {
      // Ignore IDB failures
    }
  }

  private async replayUnsentUpdates(): Promise<void> {
    if (this.unsentCacheLoaded) return
    this.unsentCacheLoaded = true
    try {
      const existingB64 = await getSnapshot<string>(this.unsentKey)
      if (!existingB64 || this.destroyed) return
      const bytes = base64ToUint8(existingB64)
      if (bytes.byteLength > 0) {
        Y.applyUpdate(this.doc, bytes, 'cache')
        this.pendingOutgoing.push(bytes)
        this.flushBatch()
      }
    } catch {
      // Ignore corrupt local cache
    }
  }

  private async hydrateOfflineFallback(): Promise<void> {
    if (this.destroyed || this.synced) return
    try {
      const cachedB64 = await getSnapshot<string>(this.cacheKey)
      if (cachedB64 && !this.destroyed && !this.synced) {
        Y.applyUpdate(this.doc, base64ToUint8(cachedB64), 'cache')
      }
      const unsentB64 = await getSnapshot<string>(this.unsentKey)
      if (unsentB64 && !this.destroyed && !this.synced) {
        Y.applyUpdate(this.doc, base64ToUint8(unsentB64), 'cache')
      }
    } catch {
      // Ignore
    }
    if (!this.destroyed && !this.synced) {
      this.synced = true
      this.opts.onStatusChange?.(
        typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting',
      )
      this.opts.onSynced?.({
        maxSeq: this.latestServerSeq,
        needsSeed: false,
        isEmpty: false,
        canEdit: true,
      })
    }
  }

  private clearConnTimers(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer)
      this.pingTimer = null
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private connect(): void {
    if (this.destroyed) return
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.opts.onStatusChange?.('offline')
      return
    }
    this.opts.onStatusChange?.(this.attempt === 0 ? 'connecting' : 'reconnecting')

    const url = getWsUrl(`/api/notes/${encodeURIComponent(this.noteId)}/ws`)
    const socket = new WebSocket(url)
    socket.binaryType = 'arraybuffer'
    this.ws = socket

    socket.onopen = () => {
      if (this.destroyed || this.ws !== socket) {
        socket.close()
        return
      }
      this.attempt = 0
      if (this.offlineTimer) {
        clearTimeout(this.offlineTimer)
        this.offlineTimer = null
      }
      this.opts.onStatusChange?.('connected')
      socket.send(JSON.stringify({ type: 'hello', clientId: this.doc.clientID }))
      const ownAwareness = encodeAwarenessUpdate(this.awareness, [this.doc.clientID])
      socket.send(encodeClientAwareness(ownAwareness))

      this.pingTimer = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'ping' }))
        }
      }, HEARTBEAT_MS)
    }

    socket.onmessage = (event) => {
      if (this.destroyed || this.ws !== socket) return
      if (typeof event.data === 'string') {
        this.handleTextFrame(event.data)
        return
      }
      if (event.data instanceof ArrayBuffer) {
        this.handleBinaryFrame(event.data, socket)
      } else if (event.data instanceof Blob) {
        void event.data.arrayBuffer().then((buf) => {
          if (!this.destroyed && this.ws === socket) {
            this.handleBinaryFrame(buf, socket)
          }
        })
      }
    }

    socket.onerror = () => {
      // Handled by onclose
    }

    socket.onclose = () => {
      this.clearConnTimers()
      if (this.destroyed || this.ws !== socket) return
      this.ws = null

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        this.opts.onStatusChange?.('offline')
        return
      }
      this.opts.onStatusChange?.('reconnecting')
      const delay = Math.min(15_000, 1_000 * Math.pow(2, this.attempt))
      this.attempt += 1
      this.reconnectTimer = setTimeout(() => this.connect(), delay)
    }
  }

  private handleTextFrame(raw: string): void {
    try {
      const frame = JSON.parse(raw) as Record<string, unknown>
      const type = String(frame.type ?? '')
      if (type === 'presence' && Array.isArray(frame.collaborators)) {
        const peers: CollabPeer[] = frame.collaborators.map((item) => {
          const obj = (item ?? {}) as Record<string, unknown>
          const userId = String(obj.userId ?? '')
          return {
            userId,
            displayName: String(obj.displayName ?? 'User'),
            email: typeof obj.email === 'string' ? obj.email : undefined,
            role: String(obj.role ?? 'view'),
            canEdit: Boolean(obj.canEdit),
            color: pickCollaboratorColor(userId || String(obj.displayName ?? '')),
          }
        })
        this.opts.onPresence?.(peers)
      } else if (type === 'awareness_request') {
        if (this.isWsOpen()) {
          const ownAwareness = encodeAwarenessUpdate(this.awareness, [this.doc.clientID])
          this.ws!.send(encodeClientAwareness(ownAwareness))
        }
      } else if (type === 'peer_left' && typeof frame.clientId === 'number') {
        removeAwarenessStates(this.awareness, [frame.clientId], 'remote')
      } else if (type === 'meta_updated' && frame.patch && typeof frame.patch === 'object') {
        this.opts.onMetaUpdated?.(frame.patch as Record<string, unknown>)
      } else if (type === 'acl_changed') {
        this.opts.onAclChanged?.({
          revoked: Boolean(frame.revoked),
          role: typeof frame.role === 'string' ? frame.role : undefined,
          canEdit: typeof frame.canEdit === 'boolean' ? frame.canEdit : undefined,
        })
      } else if (type === 'note_deleted') {
        this.opts.onNoteDeleted?.()
      } else if (type === 'error' && typeof frame.message === 'string') {
        this.opts.onError?.(frame.message)
      }
    } catch {
      // Ignore malformed JSON control frame
    }
  }

  private handleBinaryFrame(buf: ArrayBuffer, socket: WebSocket): void {
    const frame = decodeServerFrame(buf)
    if (!frame) return

    switch (frame.type) {
      case MSG_SYNC_UPDATE: {
        if (frame.seq > this.latestServerSeq) {
          this.latestServerSeq = frame.seq
        }
        Y.applyUpdate(this.doc, frame.payload, 'remote')
        this.scheduleSnapshotSave()
        this.opts.onRemoteUpdate?.()
        break
      }
      case MSG_SYNC_COMPLETE: {
        if (frame.maxSeq > this.latestServerSeq) {
          this.latestServerSeq = frame.maxSeq
        }
        this.synced = true
        void this.replayUnsentUpdates()
        this.flushBatch()
        this.scheduleSnapshotSave()
        this.opts.onSynced?.({
          maxSeq: frame.maxSeq,
          needsSeed: frame.needsSeed,
          isEmpty: frame.isEmpty,
          canEdit: frame.canEdit,
        })
        break
      }
      case MSG_AWARENESS: {
        applyAwarenessUpdate(this.awareness, frame.payload, 'remote')
        break
      }
      case MSG_UPDATE_ACK: {
        if (frame.seq > this.latestServerSeq) {
          this.latestServerSeq = frame.seq
        }
        if (this.pendingOutgoing.length === 0) {
          void deleteSnapshot(this.unsentKey)
        }
        break
      }
      case MSG_COMPACT_NEEDED: {
        const baseSeq = Math.max(frame.seq, this.latestServerSeq)
        if (baseSeq > 0 && socket.readyState === WebSocket.OPEN) {
          const merged = Y.encodeStateAsUpdate(this.doc)
          socket.send(encodeClientCompact(baseSeq, merged))
        }
        break
      }
    }
  }
}
