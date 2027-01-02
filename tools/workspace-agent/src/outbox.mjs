import { existsSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { localPath, readState, writeState } from './state.mjs'
import { inspectRepoState } from './repository.mjs'
import { probeMachineCapabilities } from './providers.mjs'

const OUTBOX_FILE = 'outbox.json'
const activeFlushes = new Map()

function outboxPath(dir) {
  return join(dir, OUTBOX_FILE)
}

function emptyOutbox() {
  return {
    items: [],
    capabilitiesDirty: false,
    lastSyncedAt: null,
    lastSyncError: null,
  }
}

export function loadOutbox(dir) {
  const raw = readState(outboxPath(dir))
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyOutbox()
  return {
    items: Array.isArray(raw.items) ? raw.items : [],
    capabilitiesDirty: Boolean(raw.capabilitiesDirty),
    lastSyncedAt: typeof raw.lastSyncedAt === 'number' ? raw.lastSyncedAt : null,
    lastSyncError: typeof raw.lastSyncError === 'string' ? raw.lastSyncError : null,
  }
}

function saveOutbox(dir, state) {
  writeState(outboxPath(dir), {
    items: Array.isArray(state.items) ? state.items : [],
    capabilitiesDirty: Boolean(state.capabilitiesDirty),
    lastSyncedAt: typeof state.lastSyncedAt === 'number' ? state.lastSyncedAt : null,
    lastSyncError: typeof state.lastSyncError === 'string' ? state.lastSyncError : null,
  })
}

export function isTransientCloudError(err) {
  if (!err) return true
  const status = typeof err.status === 'number' ? err.status : 0
  if (status === 401 || status === 403) return false
  if (status === 408 || status === 429 || status >= 500) return true
  if (status >= 400 && status < 500) return false
  return true
}

export function enqueueOutboxBind(dir, { localBindingId, alias }) {
  const state = loadOutbox(dir)
  const normAlias = String(alias || '').trim().toLowerCase()
  const filtered = state.items.filter(item => {
    if (item.kind !== 'bind') return true
    if (item.localBindingId === localBindingId) return false
    if (normAlias && String(item.alias || '').trim().toLowerCase() === normAlias) return false
    return true
  })
  filtered.push({
    kind: 'bind',
    localBindingId,
    alias: String(alias || '').trim(),
    createdAt: Date.now(),
  })
  state.items = filtered
  state.capabilitiesDirty = true
  saveOutbox(dir, state)
  return state
}

export function removeOutboxBind(dir, bindingIdOrAlias) {
  const state = loadOutbox(dir)
  const needle = String(bindingIdOrAlias || '').trim()
  const needleLower = needle.toLowerCase()
  const next = state.items.filter(item => {
    if (item.kind !== 'bind') return true
    if (item.localBindingId === needle) return false
    if (needleLower && String(item.alias || '').trim().toLowerCase() === needleLower) return false
    return true
  })
  state.items = next
  state.capabilitiesDirty = true
  saveOutbox(dir, state)
  return state
}

export function enqueueOutboxCheckpointState(dir, checkpointId, body) {
  if (!checkpointId || typeof checkpointId !== 'string') return loadOutbox(dir)
  const state = loadOutbox(dir)
  const idx = state.items.findIndex(item => item.kind === 'checkpoint_state' && item.checkpointId === checkpointId)
  if (idx >= 0) {
    state.items[idx] = {
      ...state.items[idx],
      body: { ...(state.items[idx].body || {}), ...(body || {}) },
      createdAt: Date.now(),
    }
  } else {
    state.items.push({
      kind: 'checkpoint_state',
      checkpointId,
      body: { ...(body || {}) },
      createdAt: Date.now(),
    })
  }
  saveOutbox(dir, state)
  return state
}

export function markCapabilitiesDirty(dir) {
  const state = loadOutbox(dir)
  state.capabilitiesDirty = true
  saveOutbox(dir, state)
  return state
}

export function countPendingRunRpcs(dir) {
  if (!existsSync(dir)) return 0
  let total = 0
  for (const name of readdirSync(dir)) {
    if (!name.startsWith('run-') || !name.endsWith('.json')) continue
    try {
      const saved = readState(join(dir, name))
      if (!saved || typeof saved !== 'object') continue
      if (Array.isArray(saved.v2RpcQueue) && saved.v2RpcQueue.length > 0) {
        total += saved.v2RpcQueue.length
      } else if (saved.pending) {
        total += 1
      }
    } catch {
      /* ignore corrupt or racing temp read */
    }
  }
  return total
}

export function getLocalOfflineQueueStatus(dir) {
  const state = loadOutbox(dir)
  const pendingOutbox = state.items.length + (state.capabilitiesDirty ? 1 : 0)
  const pendingRunRpcs = countPendingRunRpcs(dir)
  return {
    pendingOutbox,
    pendingRunRpcs,
    pendingCount: pendingOutbox + pendingRunRpcs,
    capabilitiesDirty: state.capabilitiesDirty,
    lastSyncedAt: state.lastSyncedAt,
    lastSyncError: state.lastSyncError,
  }
}

export function flushLocalOutbox(dir, api) {
  if (!api) return Promise.resolve({ ok: false, synced: 0 })
  const existing = activeFlushes.get(dir)
  if (existing) return existing

  const promise = (async () => {
    const state = loadOutbox(dir)
    if (state.items.length === 0 && !state.capabilitiesDirty) {
      return { ok: true, synced: 0 }
    }
    let synced = 0
    let syncedAnyBind = false
    const remaining = []
    let failedTransient = false

    for (let i = 0; i < state.items.length; i++) {
      const item = state.items[i]
      if (failedTransient) {
        remaining.push(item)
        continue
      }
      try {
        if (item.kind === 'bind') {
          const localBindingFile = localPath(dir, 'binding', item.localBindingId)
          const saved = readState(localBindingFile)
          if (!saved || typeof saved !== 'object') {
            synced += 1
            continue
          }
          let dirtyCount = 0
          let branch = saved.branch || ''
          if (saved.root && existsSync(saved.root)) {
            try {
              const info = inspectRepoState(realpathSync(saved.root))
              dirtyCount = info.dirtyCount
              branch = info.branch || branch
            } catch {
              /* fallback to stored metadata */
            }
          }
          const resp = await api('bindings', {
            alias: saved.alias,
            revisionId: saved.revision,
            dirtyCount,
            cliReady: true,
            presets: Array.isArray(saved.presets) ? saved.presets : ['unit'],
            workspaceMode: saved.workspaceMode || 'isolated-clone',
            branch,
          })
          const cloudId = resp?.id
          if (typeof cloudId === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(cloudId)) {
            writeState(localPath(dir, 'binding', cloudId), {
              ...saved,
              branch,
              pendingSync: false,
            })
            if (cloudId !== item.localBindingId) {
              rmSync(localBindingFile, { force: true })
            }
          } else {
            writeState(localBindingFile, { ...saved, branch, pendingSync: false })
          }
          syncedAnyBind = true
          synced += 1
        } else if (item.kind === 'checkpoint_state') {
          await api('checkpoints/' + item.checkpointId + '/state', item.body || {})
          synced += 1
        }
      } catch (err) {
        if (err?.status === 401 || err?.status === 403) {
          remaining.push(...state.items.slice(i))
          state.items = remaining
          state.lastSyncError = err?.message || 'HTTP ' + err.status
          saveOutbox(dir, state)
          throw err
        }
        if (isTransientCloudError(err)) {
          failedTransient = true
          state.lastSyncError = err?.message || err?.code || 'offline'
          remaining.push(item)
        } else {
          state.lastSyncError = err?.message || 'HTTP ' + err?.status
        }
      }
    }

    state.items = remaining
    if (failedTransient) {
      saveOutbox(dir, state)
      return { ok: false, synced }
    }

    if (state.capabilitiesDirty || syncedAnyBind) {
      try {
        await api('capabilities', probeMachineCapabilities(dir))
        state.capabilitiesDirty = false
        synced += 1
      } catch (err) {
        if (err?.status === 401 || err?.status === 403) {
          saveOutbox(dir, state)
          throw err
        }
        if (isTransientCloudError(err)) {
          state.capabilitiesDirty = true
          state.lastSyncError = err?.message || err?.code || 'offline'
          saveOutbox(dir, state)
          return { ok: false, synced }
        }
        state.capabilitiesDirty = false
        state.lastSyncError = err?.message || 'HTTP ' + err?.status
      }
    }

    state.lastSyncedAt = Date.now()
    state.lastSyncError = null
    saveOutbox(dir, state)
    return { ok: true, synced }
  })().finally(() => {
    activeFlushes.delete(dir)
  })

  activeFlushes.set(dir, promise)
  return promise
}
