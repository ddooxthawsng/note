import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'

const ROOT = path.resolve(import.meta.dirname, '..')

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8')
}

function walkFiles(dirRel, extensions) {
  const out = []
  const start = path.join(ROOT, dirRel)
  if (!fs.existsSync(start)) return out
  const stack = [start]
  while (stack.length > 0) {
    const cur = stack.pop()
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name)
      if (ent.isDirectory()) {
        if (ent.name === 'node_modules' || ent.name === 'target' || ent.name === 'dist') continue
        stack.push(full)
      } else if (extensions.some((ext) => ent.name.endsWith(ext))) {
        out.push(path.relative(ROOT, full).replace(/\\/g, '/'))
      }
    }
  }
  return out.sort()
}

function stripRustTestModule(src) {
  const idx = src.indexOf('#[cfg(test)]')
  return idx >= 0 ? src.slice(0, idx) : src
}

test('Guard 1: zero production .unwrap()/.expect() in Rust Worker & WASM core', () => {
  const files = [
    ...walkFiles('cloudflare/src', ['.rs']),
    ...walkFiles('rust-core/src', ['.rs']),
  ]
  const offenders = []
  for (const rel of files) {
    const prod = stripRustTestModule(read(rel))
    const lines = prod.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (line.trimStart().startsWith('//')) continue
      if (/\.(unwrap|expect)\s*\(/.test(line)) {
        offenders.push(`${rel}:${i + 1}: ${line.trim()}`)
      }
    }
  }
  assert.deepEqual(offenders, [], `Production Rust .unwrap()/.expect() found:\n${offenders.join('\n')}`)
})

test('Guard 2: zero explicit any types in src/shared/ (excluding generated wasm)', () => {
  const files = walkFiles('src/shared', ['.ts', '.tsx']).filter(
    (f) => !f.startsWith('src/shared/wasm/'),
  )
  const offenders = []
  for (const rel of files) {
    const lines = read(rel).split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (line.trimStart().startsWith('//')) continue
      if (/(:\s*any\b|\bas\s+any\b|<any>)/.test(line)) {
        offenders.push(`${rel}:${i + 1}: ${line.trim()}`)
      }
    }
  }
  assert.deepEqual(offenders, [], `Explicit any in src/shared/:\n${offenders.join('\n')}`)
})

test('Guard 3: every target="_blank" includes rel="noopener"', () => {
  const files = walkFiles('src', ['.ts', '.tsx'])
  const offenders = []
  for (const rel of files) {
    const src = read(rel)
    const regex = /<a\b[^>]*target\s*=\s*["']_blank["'][^>]*>/gs
    let m
    while ((m = regex.exec(src)) !== null) {
      if (!/noopener/i.test(m[0])) {
        const line = src.slice(0, m.index).split(/\r?\n/).length
        offenders.push(`${rel}:${line}: ${m[0].replace(/\s+/g, ' ').slice(0, 120)}`)
      }
    }
  }
  assert.deepEqual(offenders, [], `target="_blank" missing noopener:\n${offenders.join('\n')}`)
})

test('Guard 4: zero bare empty catch {} blocks in src/', () => {
  const files = walkFiles('src', ['.ts', '.tsx'])
  const offenders = []
  for (const rel of files) {
    const src = read(rel)
    const regex = /catch\s*(\([^)]*\))?\s*\{\s*\}/g
    let m
    while ((m = regex.exec(src)) !== null) {
      const line = src.slice(0, m.index).split(/\r?\n/).length
      offenders.push(`${rel}:${line}`)
    }
  }
  assert.deepEqual(offenders, [], `Bare empty catch {} found:\n${offenders.join('\n')}`)
})

test('Guard 5: /api/files/:key is header-only and getFileDownloadUrl defaults without ?token=', () => {
  const storage = read('cloudflare/src/storage/mod.rs')
  const filesIdx = storage.indexOf('"/api/files/"')
  assert.ok(filesIdx >= 0, 'storage/mod.rs must handle /api/files/')
  const snippet = storage.slice(filesIdx, filesIdx + 400)
  assert.ok(
    snippet.includes('authenticate(req, env, false, true, false)'),
    'GET /api/files/:key must require Authorization header (allow_query_token = false)',
  )

  const apiClient = read('src/shared/lib/apiClient.ts')
  assert.ok(
    apiClient.includes('includeTokenQuery'),
    'getFileDownloadUrl must opt-in explicitly via includeTokenQuery',
  )
  assert.ok(
    apiClient.includes('options?.includeTokenQuery !== true'),
    'getFileDownloadUrl must default to NOT appending ?token=',
  )
})

test('Guard 6: WS ticket endpoint, purpose rejection in verify_jwt_at, and resolveWsUrl on FE clients', () => {
  const authRs = read('cloudflare/src/auth.rs')
  assert.ok(authRs.includes('"/api/auth/ws-ticket"'), 'auth.rs must expose /api/auth/ws-ticket')
  assert.ok(authRs.includes('pub async fn authenticate_ws'), 'auth.rs must define authenticate_ws')

  const cryptoRs = read('cloudflare/src/crypto.rs')
  assert.ok(
    cryptoRs.includes('if claims.purpose.is_some()'),
    'verify_jwt_at must reject purpose-scoped WS tickets',
  )

  for (const rel of [
    'src/shared/lib/realtimeEvents.ts',
    'src/tools/build/buildHubSocket.ts',
    'src/tools/chat/chatService.ts',
    'src/tools/notes/services/noteLiveRoom.ts',
  ]) {
    const src = read(rel)
    assert.ok(src.includes('resolveWsUrl('), `${rel} must use resolveWsUrl()`)
  }
})

test('Guard 7: USER_CACHE_TTL_MS <= 5s, privileged cache bypass, and private no-cache on ETag responses', () => {
  const authRs = read('cloudflare/src/auth.rs')
  const ttlMatch = authRs.match(/USER_CACHE_TTL_MS\s*:\s*i64\s*=\s*([0-9_]+)/)
  assert.ok(ttlMatch, 'auth.rs must declare USER_CACHE_TTL_MS')
  const ttlVal = Number(ttlMatch[1].replace(/_/g, ''))
  assert.ok(ttlVal > 0 && ttlVal <= 5000, `USER_CACHE_TTL_MS (${ttlVal}) must be <= 5000ms`)
  assert.ok(authRs.includes('should_bypass_user_cache'), 'auth.rs must define should_bypass_user_cache')

  const httpRs = read('cloudflare/src/http.rs')
  assert.ok(
    httpRs.includes('private, no-cache'),
    'etag_json_response must send Cache-Control: private, no-cache',
  )
})

test('Guard 8: v2 HKDF+AAD encryption and distributed ChatRoomDO /rate-limit', () => {
  const cryptoRs = read('cloudflare/src/crypto.rs')
  for (const fn of ['hkdf_sha256', 'encrypt_secret_with_aad', 'decrypt_secret_with_aad', 'is_encrypted_secret']) {
    assert.ok(cryptoRs.includes(`pub fn ${fn}`), `crypto.rs must export ${fn}`)
  }

  for (const rel of ['cloudflare/src/analytics.rs', 'cloudflare/src/telegram.rs']) {
    const src = read(rel)
    assert.ok(src.includes('is_encrypted_secret('), `${rel} must use is_encrypted_secret()`)
    assert.ok(!src.includes('.starts_with("v1:")'), `${rel} must not hardcode .starts_with("v1:")`)
  }

  const doRs = read('cloudflare/src/chat_room_do.rs')
  assert.ok(doRs.includes('path == "/rate-limit"'), 'chat_room_do.rs must handle POST /rate-limit')
  assert.ok(doRs.includes('evaluate_sliding_window_rate_limit'), 'chat_room_do.rs must expose pure rate-limit evaluator')

  const authRs = read('cloudflare/src/auth.rs')
  assert.ok(authRs.includes('check_rate_limit_distributed'), 'auth.rs must call check_rate_limit_distributed')
})

test('Guard 9: async MotionProvider (no static domMax) and bounded memory caches', () => {
  const provider = read('src/shared/motion/MotionProvider.tsx')
  assert.ok(
    !/import\s*\{[^}]*domMax[^}]*\}\s*from/.test(provider),
    'MotionProvider must not statically import domMax',
  )
  assert.ok(
    provider.includes("import('./motionFeatures')"),
    'MotionProvider must lazy-load ./motionFeatures',
  )
  assert.ok(read('src/shared/lib/apiClient.ts').includes('MAX_CACHE_ENTRIES'))
  assert.ok(read('src/shared/lib/localCache.ts').includes('MAX_MEMORY_SNAPSHOTS'))
})

test('Guard 10: zero build -> logs or pod-api -> logs imports & shared helpers promoted', () => {
  const checkedFiles = [
    ...walkFiles('src/tools/build', ['.ts', '.tsx']),
    ...walkFiles('src/tools/pod-api', ['.ts', '.tsx']),
  ]
  const offenders = []
  for (const rel of checkedFiles) {
    const src = read(rel)
    if (/from\s+['"](@\/tools\/logs\/|\.\.\/logs\/)/.test(src)) {
      offenders.push(rel)
    }
  }
  assert.deepEqual(offenders, [], `Disallowed -> logs imports:\n${offenders.join('\n')}`)
  assert.ok(fs.existsSync(path.join(ROOT, 'src/shared/agent/agentTransport.ts')))
  assert.ok(fs.existsSync(path.join(ROOT, 'src/shared/utils/clipboard.ts')))
  assert.ok(!fs.existsSync(path.join(ROOT, 'src/tools/build/agentHttp.ts')))
  assert.ok(!fs.existsSync(path.join(ROOT, 'src/tools/pod-api/clipboardCopy.ts')))
})

test('Guard 11: repo, TS, and Local Build Agent hygiene', () => {
  const tsconfigNode = JSON.parse(read('tsconfig.node.json'))
  assert.equal(tsconfigNode.compilerOptions?.noEmit, true, 'tsconfig.node.json must set noEmit: true')

  const pkg = JSON.parse(read('package.json'))
  assert.ok(!pkg.scripts?.lint?.includes('eslint'), 'package.json must not define broken eslint script')

  const tracked = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean)
  const badTracked = tracked.filter(
    (f) =>
      /^src-tauri\/gen\/schemas\/.*\.json$/.test(f) ||
      /^extensions\/.*\/\.vscode\//.test(f),
  )
  assert.deepEqual(badTracked, [], `Forbidden tracked IDE/generated files:\n${badTracked.join('\n')}`)

  const agent = read('public/tool-build-agent.mjs')
  assert.ok(agent.includes('5173') && agent.includes('4173'), 'agent must pin localhost update ports to 5173/4173')
  assert.ok(agent.includes('--allow-dev-update'), 'agent must gate localhost updates behind --allow-dev-update')
})

test('Guard 12: idempotent D1 migration 0016_note_shares_and_perf.sql exists', () => {
  const mig = read('cloudflare/migrations/0016_note_shares_and_perf.sql')
  assert.ok(mig.includes('CREATE TABLE IF NOT EXISTS note_shares'))
  assert.ok(mig.includes('CREATE TABLE IF NOT EXISTS folder_shares'))
  assert.ok(mig.includes('CREATE INDEX IF NOT EXISTS idx_note_shares_email_note'))
  assert.ok(mig.includes('CREATE INDEX IF NOT EXISTS idx_folder_shares_email_folder'))
  assert.ok(mig.includes('INSERT OR IGNORE INTO note_shares'))
  assert.ok(mig.includes('INSERT OR IGNORE INTO folder_shares'))
})
