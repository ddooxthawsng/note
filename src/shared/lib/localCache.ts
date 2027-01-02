import { ApiError, apiRequest } from '@/shared/lib/apiClient'

const DB_NAME = 'tool-note-cache'
const DB_VERSION = 1
const SNAPSHOTS_STORE = 'snapshots'
const PENDING_OPS_STORE = 'pendingOps'

export const CLIENT_TAB_ID: string =
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`

export interface PendingOp {
  id?: number
  channel: string
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  path: string
  body?: unknown
  tempId?: string
  createdAt: number
}

interface SnapshotRecord {
  key: string
  data: unknown
  updatedAt: number
}

const MAX_MEMORY_SNAPSHOTS = 100
const memorySnapshots = new Map<string, SnapshotRecord>()
let memoryOps: PendingOp[] = []
let memoryNextId = 1

let dbPromise: Promise<IDBDatabase | null> | null = null

function setMemorySnapshot(key: string, rec: SnapshotRecord): void {
  if (memorySnapshots.has(key)) memorySnapshots.delete(key)
  memorySnapshots.set(key, rec)
  if (memorySnapshots.size > MAX_MEMORY_SNAPSHOTS) {
    const oldestKey = memorySnapshots.keys().next().value
    if (oldestKey !== undefined) memorySnapshots.delete(oldestKey)
  }
}

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(SNAPSHOTS_STORE)) {
          db.createObjectStore(SNAPSHOTS_STORE, { keyPath: 'key' })
        }
        if (!db.objectStoreNames.contains(PENDING_OPS_STORE)) {
          db.createObjectStore(PENDING_OPS_STORE, { keyPath: 'id', autoIncrement: true })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

function idbReq<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function getSnapshot<T>(key: string): Promise<T | null> {
  getBroadcastChannel()
  if (memorySnapshots.has(key)) {
    return memorySnapshots.get(key)!.data as T
  }
  const db = await openCacheDb()
  if (!db) {
    return null
  }
  try {
    const tx = db.transaction(SNAPSHOTS_STORE, 'readonly')
    const rec = (await idbReq(tx.objectStore(SNAPSHOTS_STORE).get(key))) as SnapshotRecord | undefined
    if (rec) {
      setMemorySnapshot(key, rec)
      return rec.data as T
    }
    return null
  } catch {
    return null
  }
}

export async function setSnapshot<T>(key: string, data: T): Promise<void> {
  const rec: SnapshotRecord = { key, data, updatedAt: Date.now() }
  setMemorySnapshot(key, rec)
  const db = await openCacheDb()
  if (db) {
    try {
      const tx = db.transaction(SNAPSHOTS_STORE, 'readwrite')
      await idbReq(tx.objectStore(SNAPSHOTS_STORE).put(rec))
    } catch {
      // Ignore IDB write failures; memory cache still holds latest
    }
  }
  broadcastSnapshotInvalidate(key)
}

export async function deleteSnapshot(key: string): Promise<void> {
  memorySnapshots.delete(key)
  const db = await openCacheDb()
  if (db) {
    try {
      const tx = db.transaction(SNAPSHOTS_STORE, 'readwrite')
      await idbReq(tx.objectStore(SNAPSHOTS_STORE).delete(key))
    } catch {
      // Ignore
    }
  }
  broadcastSnapshotInvalidate(key)
}

type PendingListener = (count: number) => void
const pendingListeners = new Set<PendingListener>()

export function subscribePendingOpsCount(cb: PendingListener): () => void {
  pendingListeners.add(cb)
  void getPendingOpsCount().then(cb).catch(() => undefined)
  return () => {
    pendingListeners.delete(cb)
  }
}

async function emitPendingCount(): Promise<number> {
  const count = await getPendingOpsCount()
  for (const cb of pendingListeners) {
    try {
      cb(count)
    } catch {
      // Ignore subscriber errors
    }
  }
  return count
}

async function getPendingOps(): Promise<PendingOp[]> {
  const db = await openCacheDb()
  if (!db) return [...memoryOps]
  try {
    const tx = db.transaction(PENDING_OPS_STORE, 'readonly')
    const items = (await idbReq(tx.objectStore(PENDING_OPS_STORE).getAll())) as PendingOp[]
    return items.sort((a, b) => (a.id ?? 0) - (b.id ?? 0))
  } catch {
    return [...memoryOps]
  }
}

async function getPendingOpsCount(): Promise<number> {
  const db = await openCacheDb()
  if (!db) return memoryOps.length
  try {
    const tx = db.transaction(PENDING_OPS_STORE, 'readonly')
    return await idbReq(tx.objectStore(PENDING_OPS_STORE).count())
  } catch {
    return memoryOps.length
  }
}

export async function enqueueOp(op: Omit<PendingOp, 'id' | 'createdAt'>): Promise<number> {
  const entry: Omit<PendingOp, 'id'> = { ...op, createdAt: Date.now() }
  const db = await openCacheDb()
  let assignedId: number
  if (!db) {
    assignedId = memoryNextId++
    memoryOps.push({ ...entry, id: assignedId })
  } else {
    try {
      const tx = db.transaction(PENDING_OPS_STORE, 'readwrite')
      assignedId = Number(await idbReq(tx.objectStore(PENDING_OPS_STORE).add(entry)))
    } catch {
      assignedId = memoryNextId++
      memoryOps.push({ ...entry, id: assignedId })
    }
  }
  await emitPendingCount()
  return assignedId
}

async function removeOp(id: number): Promise<void> {
  memoryOps = memoryOps.filter((item) => item.id !== id)
  const db = await openCacheDb()
  if (!db) return
  try {
    const tx = db.transaction(PENDING_OPS_STORE, 'readwrite')
    await idbReq(tx.objectStore(PENDING_OPS_STORE).delete(id))
  } catch {
    // Ignore
  }
}

export async function listPendingOps(channel?: string): Promise<PendingOp[]> {
  const ops = await getPendingOps()
  return channel ? ops.filter((op) => op.channel === channel) : ops
}

export async function cancelPendingOp(id: number, channel?: string): Promise<void> {
  await removeOp(id)
  await emitPendingCount()
  if (channel) notifyDataChanged(channel)
}

export function isOfflineLikeError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true
  if (err instanceof ApiError) return false
  if (err instanceof TypeError) return true
  if (err instanceof Error) {
    const msg = err.message.toLowerCase()
    return msg.includes('failed to fetch') || msg.includes('network') || msg.includes('offline')
  }
  return false
}

function replaceMappedIds(value: unknown, idMap: Map<string, string>): unknown {
  if (idMap.size === 0) return value
  if (typeof value === 'string') {
    return idMap.get(value) ?? value
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceMappedIds(item, idMap))
  }
  if (value && typeof value === 'object') {
    const next: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      next[k] = replaceMappedIds(v, idMap)
    }
    return next
  }
  return value
}

function extractCreatedId(res: unknown): string | null {
  if (!res || typeof res !== 'object') return null
  const r = res as Record<string, unknown>
  if (typeof r.id === 'string') return r.id
  for (const key of ['note', 'folder', 'task']) {
    const nested = r[key]
    if (nested && typeof nested === 'object' && typeof (nested as { id?: unknown }).id === 'string') {
      return (nested as { id: string }).id
    }
  }
  return null
}

let flushInFlight: Promise<{ flushed: number; remaining: number }> | null = null

export async function flushPendingOps(): Promise<{ flushed: number; remaining: number }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { flushed: 0, remaining: await getPendingOpsCount() }
  }
  if (flushInFlight) return flushInFlight

  flushInFlight = (async () => {
    const ops = await getPendingOps()
    if (ops.length === 0) return { flushed: 0, remaining: 0 }

    let flushed = 0
    const touchedChannels = new Set<string>()
    const idMap = new Map<string, string>()

    for (const op of ops) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) break

      let resolvedPath = op.path
      for (const [tempId, serverId] of idMap.entries()) {
        resolvedPath = resolvedPath.replace(tempId, serverId)
      }
      const resolvedBody = op.body !== undefined ? replaceMappedIds(op.body, idMap) : undefined

      try {
        const res = await apiRequest<unknown>(resolvedPath, {
          method: op.method,
          body: resolvedBody !== undefined ? JSON.stringify(resolvedBody) : undefined,
        })
        if (op.tempId) {
          const createdId = extractCreatedId(res)
          if (createdId && createdId !== op.tempId) {
            idMap.set(op.tempId, createdId)
          }
        }
        if (op.id !== undefined) await removeOp(op.id)
        flushed += 1
        touchedChannels.add(op.channel)
      } catch (err) {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
          // Drop permanently invalid client op so queue does not wedge
          if (op.id !== undefined) await removeOp(op.id)
          touchedChannels.add(op.channel)
          continue
        }
        break
      }
    }

    const remaining = await emitPendingCount()
    for (const ch of touchedChannels) {
      notifyDataChanged(ch)
    }
    return { flushed, remaining }
  })().finally(() => {
    flushInFlight = null
  })

  return flushInFlight
}

// Lightweight event-bus + cross-tab BroadcastChannel for immediate live UI refresh
const channelListeners = new Map<string, Set<() => void>>()
const otherTabListeners = new Map<string, Set<(payload: unknown) => void>>()
let broadcast: BroadcastChannel | null = null

function getBroadcastChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  if (broadcast) return broadcast
  try {
    broadcast = new BroadcastChannel('tool-note-sync')
    broadcast.onmessage = (event) => {
      const payload = event.data
      if (
        payload &&
        typeof payload === 'object' &&
        (payload as { type?: unknown }).type === 'tab-message' &&
        typeof (payload as { channel?: unknown }).channel === 'string' &&
        typeof (payload as { senderTabId?: unknown }).senderTabId === 'string'
      ) {
        const msg = payload as { channel: string; senderTabId: string; payload?: unknown }
        if (msg.senderTabId === CLIENT_TAB_ID) return
        const listeners = otherTabListeners.get(msg.channel)
        if (!listeners) return
        for (const cb of listeners) {
          try {
            cb(msg.payload)
          } catch {
            // Ignore subscriber errors
          }
        }
        return
      }
      if (
        payload &&
        typeof payload === 'object' &&
        (payload as { type?: unknown }).type === 'snapshot-invalidate' &&
        typeof (payload as { key?: unknown }).key === 'string'
      ) {
        memorySnapshots.delete((payload as { key: string }).key)
        return
      }
      if (typeof payload === 'string') {
        dispatchLocalChannel(payload)
      }
    }
  } catch {
    broadcast = null
  }
  return broadcast
}

export function broadcastToOtherTabs(channel: string, payload?: unknown): void {
  try {
    getBroadcastChannel()?.postMessage({
      type: 'tab-message',
      channel,
      senderTabId: CLIENT_TAB_ID,
      payload,
    })
  } catch {
    // Ignore
  }
}

export function onOtherTabMessage<T = unknown>(
  channel: string,
  cb: (payload: T) => void,
): () => void {
  getBroadcastChannel()
  const wrapped = cb as (payload: unknown) => void
  let set = otherTabListeners.get(channel)
  if (!set) {
    set = new Set()
    otherTabListeners.set(channel, set)
  }
  set.add(wrapped)
  return () => {
    set?.delete(wrapped)
    if (set && set.size === 0) otherTabListeners.delete(channel)
  }
}

function broadcastSnapshotInvalidate(key: string): void {
  try {
    getBroadcastChannel()?.postMessage({ type: 'snapshot-invalidate', key })
  } catch {
    // Ignore
  }
}

function dispatchLocalChannel(channel: string): void {
  const listeners = channelListeners.get(channel)
  if (!listeners) return
  for (const cb of listeners) {
    try {
      cb()
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function notifyDataChanged(channel: string): void {
  dispatchLocalChannel(channel)
  try {
    getBroadcastChannel()?.postMessage(channel)
  } catch {
    // Ignore
  }
}

export function onDataChanged(channel: string, cb: () => void): () => void {
  getBroadcastChannel()
  let set = channelListeners.get(channel)
  if (!set) {
    set = new Set()
    channelListeners.set(channel, set)
  }
  set.add(cb)
  return () => {
    set?.delete(cb)
    if (set && set.size === 0) channelListeners.delete(channel)
  }
}

export async function getFreshSnapshot<T>(key: string, maxAgeMs: number): Promise<T | null> {
  getBroadcastChannel()
  const mem = memorySnapshots.get(key)
  if (mem && Date.now() - mem.updatedAt <= maxAgeMs) {
    return mem.data as T
  }
  const db = await openCacheDb()
  if (!db) return null
  try {
    const tx = db.transaction(SNAPSHOTS_STORE, 'readonly')
    const rec = (await idbReq(tx.objectStore(SNAPSHOTS_STORE).get(key))) as SnapshotRecord | undefined
    if (rec && Date.now() - rec.updatedAt <= maxAgeMs) {
      setMemorySnapshot(key, rec)
      return rec.data as T
    }
    return null
  } catch {
    return null
  }
}

const FILE_BLOB_CACHE_NAME = 'tool-note-files-v1'
const MAX_CACHED_BLOBS = 60

export async function getCachedFileBlob(cacheKey: string): Promise<Blob | null> {
  if (typeof caches === 'undefined') return null
  try {
    const cache = await caches.open(FILE_BLOB_CACHE_NAME)
    const res = await cache.match(new Request(`https://cache.local/${encodeURIComponent(cacheKey)}`))
    if (!res) return null
    return await res.blob()
  } catch {
    return null
  }
}

export async function putCachedFileBlob(cacheKey: string, blob: Blob): Promise<void> {
  if (typeof caches === 'undefined') return
  try {
    const cache = await caches.open(FILE_BLOB_CACHE_NAME)
    const keys = await cache.keys()
    if (keys.length >= MAX_CACHED_BLOBS) {
      const toDelete = keys.slice(0, keys.length - MAX_CACHED_BLOBS + 1)
      await Promise.all(toDelete.map((req) => cache.delete(req)))
    }
    await cache.put(
      new Request(`https://cache.local/${encodeURIComponent(cacheKey)}`),
      new Response(blob, {
        headers: {
          'Content-Type': blob.type || 'application/octet-stream',
        },
      }),
    )
  } catch {
    // Ignore cache quota or private mode issues
  }
}

export async function clearAllLocalCache(): Promise<void> {
  memorySnapshots.clear()
  memoryOps = []
  const db = await openCacheDb()
  if (db) {
    try {
      const tx = db.transaction([SNAPSHOTS_STORE, PENDING_OPS_STORE], 'readwrite')
      await Promise.all([
        idbReq(tx.objectStore(SNAPSHOTS_STORE).clear()),
        idbReq(tx.objectStore(PENDING_OPS_STORE).clear()),
      ])
    } catch {
      // Ignore IDB clear errors
    }
  }
  if (typeof caches !== 'undefined') {
    try {
      await caches.delete(FILE_BLOB_CACHE_NAME)
    } catch {
      // Ignore cache delete errors
    }
  }
}
