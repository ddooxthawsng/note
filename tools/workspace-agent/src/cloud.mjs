import { readState } from './state.mjs'
import { join } from 'node:path'
import { tick } from './runs.mjs'
import { client, connectSocket } from './client.mjs'
import { AGENT_VERSION } from './config.mjs'
import { flushLocalOutbox, getLocalOfflineQueueStatus, markCapabilitiesDirty } from './outbox.mjs'
import { rmSync } from 'node:fs'


export function createCloudController(dir, { exitOnRevoke = false } = {}) {
  let identity = readState(join(dir, 'identity.json'))
  let timer = null
  let socket = null
  let reconnectTimer = null
  let heartbeat = null
  let busy = false
  let again = false
  let stopped = true
  let connected = false
  let revoked = false
  let retry = 1000
  let reconnect = 1000
  let api = null
  let activeAbort = null
  let stopCheckInFlight = false

  function clearTimers() {
    clearTimeout(timer)
    clearTimeout(reconnectTimer)
    clearInterval(heartbeat)
    timer = null
    reconnectTimer = null
    heartbeat = null
  }

  function schedule(delay) {
    clearTimeout(timer)
    if (!stopped && api) timer = setTimeout(poll, delay)
  }

  async function poll() {
    if (stopped || !api) return
    if (busy) { again = true; return }
    busy = true
    const ac = new AbortController()
    activeAbort = ac
    let wait = 60000
    try {
      await flushLocalOutbox(dir, api)
      const phase = await tick(dir, api, { signal: ac.signal })
      if (phase) {
        console.log('Workspace ·', phase)
        wait = ['failed', 'succeeded', 'cancelled', 'blocked'].includes(phase) ? 300 : 1200
      } else if (getLocalOfflineQueueStatus(dir).pendingCount > 0) {
        wait = 3000
      }
      retry = 1000
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        console.error('Quyền kết nối đã bị thu hồi.')
        revoked = true
        stopCloud()
        if (exitOnRevoke) process.exitCode = 1
        return
      }
      console.error('Chờ đồng bộ lại', error.status || error.code || '')
      const hasPending = getLocalOfflineQueueStatus(dir).pendingCount > 0
      wait = hasPending ? Math.min(retry, 15000) : retry
      retry = Math.min(retry * 2, hasPending ? 15000 : 60000)
    } finally {
      activeAbort = null
      busy = false
      schedule(again ? 0 : wait)
      again = false
    }
  }

  function connect() {
    if (stopped || !identity) return
    const currentIdentity = identity
    socket = connectSocket(currentIdentity.origin + '/api/workspace/machine/ws', currentIdentity.token)
    let lastPong = Date.now()
    clearInterval(heartbeat)
    heartbeat = setInterval(() => {
      if (Date.now() - lastPong > 75000) socket?.close()
      else socket?.send('{"type":"ping"}')
    }, 25000)
    socket.on('open', () => {
      if (stopped || identity !== currentIdentity) return
      connected = true
      revoked = false
      console.log('Workspace · online · M1–M6.2 Multi-CLI engine (' + AGENT_VERSION + ')')
      reconnect = 1000
      retry = 1000
      markCapabilitiesDirty(dir)
      schedule(0)
    })
    socket.on('message', data => {
      if (data === '{"type":"inbox"}') {
        if (busy && activeAbort && !stopCheckInFlight && api) {
          stopCheckInFlight = true
          api('inbox').then(res => {
            if (!res?.run || res.run.stop || res.run.phase === 'cancelled') {
              activeAbort?.abort()
            }
          }).catch(() => { /* ignore transient check error */ }).finally(() => {
            stopCheckInFlight = false
          })
        }
        schedule(0)
      } else if (typeof data === 'string' && data.includes('"pong"')) lastPong = Date.now()
    })
    socket.on('close', code => {
      connected = false
      clearInterval(heartbeat)
      heartbeat = null
      if (stopped || identity !== currentIdentity) return
      if (code === 4001 || code === 4002) {
        revoked = code === 4001
        stopCloud()
        if (exitOnRevoke) process.exitCode = 1
        return
      }
      const hasPending = getLocalOfflineQueueStatus(dir).pendingCount > 0
      const cap = hasPending ? 15000 : 60000
      reconnectTimer = setTimeout(connect, Math.min(reconnect, cap))
      reconnect = Math.min(cap, reconnect * 2)
    })
  }

  function stopCloud() {
    stopped = true
    connected = false
    activeAbort?.abort()
    clearTimers()
    const oldSocket = socket
    socket = null
    oldSocket?.close()
  }

  function startCloud(nextIdentity) {
    stopCloud()
    identity = nextIdentity ?? readState(join(dir, 'identity.json'))
    if (!identity) return
    api = client(identity.origin, identity.token)
    stopped = false
    revoked = false
    retry = 1000
    reconnect = 1000
    schedule(15000)
    connect()
  }

  async function syncNow() {
    if (stopped || !identity || !api) return getStatus()
    retry = 1000
    reconnect = 1000
    if (!connected) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
      connect()
    }
    try {
      await flushLocalOutbox(dir, api)
    } catch (error) {
      if (error?.status === 401 || error?.status === 403) {
        revoked = true
        stopCloud()
        return getStatus()
      }
    }
    schedule(0)
    return getStatus()
  }

  function getIdentity() {
    return identity
  }

  function clearIdentity() {
    stopCloud()
    identity = null
    api = null
    revoked = false
    rmSync(join(dir, 'identity.json'), { force: true })
  }

  function getStatus() {
    return {
      paired: Boolean(identity),
      connected,
      revoked,
      origin: identity?.origin || null,
      machineId: identity?.machineId || null,
      uid: identity?.uid || null,
    }
  }

  return { startCloud, stopCloud, syncNow, getIdentity, clearIdentity, getStatus }
}

export async function syncCapabilitiesBestEffort(dir, identity) {
  markCapabilitiesDirty(dir)
  if (!identity) return
  try {
    await flushLocalOutbox(dir, client(identity.origin, identity.token))
  } catch { /* offline or not paired yet; will sync on next reconnect */ }
}
