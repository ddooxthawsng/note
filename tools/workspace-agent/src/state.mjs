import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { RENAME_WAIT } from './config.mjs'
import { dirname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'


export function apiOrigin(input) {
  const u = new URL(input)
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
  if ((u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback))
      || u.username || u.password || u.pathname !== '/' || u.search || u.hash) {
    throw new Error('Chỉ dùng HTTPS hoặc HTTP loopback, không kèm đường dẫn và token.')
  }
  return u.origin
}

export function nextEvent(run) {
  const next = new Map([['preflight', 'planning'], ['planning', 'reviewing'], ['reviewing', 'succeeded']])
  if (!next.has(run.phase)) return null
  return run.stop ? 'cancelled' : next.get(run.phase)
}

export function renameWithRetry(tmp, target, renameFn = renameSync) {
  for (let attempt = 0; ; attempt++) {
    try {
      renameFn(tmp, target)
      return
    } catch (error) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error?.code) || attempt >= 4) throw error
      Atomics.wait(RENAME_WAIT, 0, 0, 15 * (attempt + 1))
    }
  }
}

export function readState(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return null
  }
}

export function writeRawAtomic(path, data) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const tmp = path + '.' + randomUUID() + '.tmp'
  const fd = openSync(tmp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, data)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameWithRetry(tmp, path)
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}

export function writeState(path, value) {
  writeRawAtomic(path, JSON.stringify(value))
}

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex')
}

export function codedError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

// Serialize stale-lock recovery too: two simultaneous restarts must not unlink the winner.
export function lockRunner(dir, name = 'runner.lock') {
  const path = join(dir, name)
  const busy = () => new Error('Workspace Agent đã chạy. Dừng bằng Ctrl+C trước khi ghép lại.')
  const acquire = () => writeFileSync(path, String(process.pid), { flag: 'wx', mode: 0o600 })
  try {
    acquire()
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const pid = Number(readFileSync(path, 'utf8'))
    if (Number.isInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0)
        throw busy()
      } catch (probe) {
        if (probe.code !== 'ESRCH') throw busy()
      }
    } else if (Date.now() - statSync(path).mtimeMs < 30000) {
      throw busy()
    }
    const release = lockRunner(dir, name + '.recovery')
    try {
      if (Number(readFileSync(path, 'utf8')) !== pid) throw busy()
      unlinkSync(path)
      acquire()
    } finally {
      release()
    }
  }
  let held = true
  return () => {
    if (!held) return
    held = false
    if (existsSync(path) && readFileSync(path, 'utf8') === String(process.pid)) unlinkSync(path)
  }
}

export function localPath(dir, kind, id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(id)) throw new Error('ID không hợp lệ.')
  return join(dir, kind + '-' + id + '.json')
}

export function openJournal(dir) {
  const path = id => localPath(dir, 'run', id)
  const stopPath = id => localPath(dir, 'stop', id)
  function claim(id) {
    const saved = readState(path(id))
    if (saved) return saved.claimId
    const claimId = randomUUID()
    writeState(path(id), { claimId, seq: 0, pending: null })
    return claimId
  }
  function get(id) {
    return readState(path(id))
  }
  function save(id, data) {
    writeState(path(id), data)
  }
  function pending(run, phase) {
    const claimId = claim(run.id)
    const seq = run.seq + 1
    const saved = readState(path(run.id))
    if (saved.seq > seq || (saved.seq === seq && !saved.pending)) throw new Error('Run chưa đồng bộ.')
    if (run.stop || existsSync(stopPath(run.id))) phase = 'cancelled'
    else if (phase !== 'failed' && saved.seq === seq) phase = saved.pending
    writeState(path(run.id), { ...saved, claimId, seq, pending: phase })
    return { seq, phase, claimId }
  }
  function ack(id, seq) {
    const saved = readState(path(id))
    if (saved?.seq !== seq) throw new Error('Phản hồi không khớp.')
    writeState(path(id), { ...saved, pending: null })
    if (saved.pending === 'cancelled') rmSync(stopPath(id), { force: true })
  }
  return {
    claim, get, save, pending, ack,
    isStopped: id => existsSync(stopPath(id)),
    stop: id => writeState(stopPath(id), true),
    clearStop: id => rmSync(stopPath(id), { force: true }),
  }
}
