#!/usr/bin/env node
/**
 * Tool Note — Zero-Downtime Production Deployment CLI
 *
 * Enforces strict rollout order:
 *   1. verify   — Rust unit tests, Rust WASM check, Node tests, frontend build
 *   2. d1       — Probe remote D1 schema & apply pending SQL migrations first (never 0003_*)
 *   3. secrets  — Audit required Worker secret names (JWT_SECRET, advisory BUILD_K8S_ENC_KEY)
 *   4. worker   — Deploy Pure Rust Cloudflare Worker API
 *   5. pages    — Deploy Cloudflare Pages (dist/ with _headers)
 *   6. health   — Poll GET /api/health & print post-deploy checklist
 *
 * Zero external dependencies (Node stdlib only).
 */

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..')

export const DEFAULT_API_BASE = 'https://tool-note-api.thangdo-note.workers.dev'
export const DEFAULT_PAGES_PROJECT = 'thangdo-note'
export const DEFAULT_PAGES_BRANCH = 'main'
export const D1_DATABASE_NAME = 'tool-note-db'

const VALID_SQL_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/
const STEP_ORDER = ['verify', 'd1', 'secrets', 'worker', 'pages', 'health']

const USAGE = `Usage: node scripts/deploy-production.mjs [options]

Zero-downtime deployment order:
  1. verify   (cargo test --lib, cargo check wasm32, node --test scripts/*.test.mjs, npm run build)
  2. d1       (remote D1 schema probe & explicit --file migrations; skips 0003_* & seed-only SQL)
  3. secrets  (wrangler secret list name audit; requires JWT_SECRET, warns on BUILD_K8S_ENC_KEY)
  4. worker   (wrangler deploy)
  5. pages    (wrangler pages deploy dist)
  6. health   (GET <api>/api/health + post-deploy checklist)

Options:
  --dry-run              Show deployment plan without remote mutations or heavy commands
  --verify-only          Run only Step 1 (tests + WASM check + build)
  --skip-verify          Skip Step 1 (use when already verified in the same workflow)
  --skip-tests           Skip Rust/Node tests inside Step 1 (still runs npm run build)
  --skip-d1              Skip Step 2 (D1 migration check/apply)
  --skip-secrets         Skip Step 3 (Worker secret name audit)
  --skip-worker          Skip Step 4 (Worker deploy)
  --skip-pages           Skip Step 5 (Pages deploy)
  --skip-health          Skip Step 6 (/api/health check)
  --migrations <csv>     Explicit migration filenames or numeric prefixes (e.g. 0013)
  --health-url <url>     Override API base URL or full /api/health URL
  --project-name <name>  Cloudflare Pages project name (default: ${DEFAULT_PAGES_PROJECT})
  --branch <name>        Cloudflare Pages branch name (default: ${DEFAULT_PAGES_BRANCH})
  --yes, -y              Apply pending D1 migrations without interactive prompt
  --help, -h             Show this help message
`

export function parseArgs(argv = []) {
  const opts = {
    dryRun: false,
    verifyOnly: false,
    skipVerify: false,
    skipTests: false,
    skipD1: false,
    skipSecrets: false,
    skipWorker: false,
    skipPages: false,
    skipHealth: false,
    migrations: [],
    healthUrl: '',
    projectName: DEFAULT_PAGES_PROJECT,
    branch: DEFAULT_PAGES_BRANCH,
    yes: false,
    help: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const nextValue = () => {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
        throw new Error(`Missing value for flag: ${arg}`)
      }
      i += 1
      return argv[i]
    }

    switch (arg) {
      case '--dry-run':
        opts.dryRun = true
        break
      case '--verify-only':
        opts.verifyOnly = true
        break
      case '--skip-verify':
        opts.skipVerify = true
        break
      case '--skip-tests':
        opts.skipTests = true
        break
      case '--skip-d1':
        opts.skipD1 = true
        break
      case '--skip-secrets':
        opts.skipSecrets = true
        break
      case '--skip-worker':
        opts.skipWorker = true
        break
      case '--skip-pages':
        opts.skipPages = true
        break
      case '--skip-health':
        opts.skipHealth = true
        break
      case '--migrations': {
        const raw = nextValue()
        const items = raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
        opts.migrations.push(...items)
        break
      }
      case '--health-url':
        opts.healthUrl = nextValue().trim()
        break
      case '--project-name':
        opts.projectName = nextValue().trim()
        break
      case '--branch':
        opts.branch = nextValue().trim()
        break
      case '--yes':
      case '-y':
        opts.yes = true
        break
      case '--help':
      case '-h':
        opts.help = true
        break
      default:
        throw new Error(`Unknown flag: ${arg}. Run with --help to see supported options.`)
    }
  }

  if (opts.verifyOnly && opts.skipVerify) {
    throw new Error('Cannot combine --verify-only with --skip-verify.')
  }

  return opts
}

export function buildStepPlan(options = {}) {
  if (options.verifyOnly) return ['verify']
  return STEP_ORDER.filter((step) => {
    if (step === 'verify' && options.skipVerify) return false
    if (step === 'd1' && options.skipD1) return false
    if (step === 'secrets' && options.skipSecrets) return false
    if (step === 'worker' && options.skipWorker) return false
    if (step === 'pages' && options.skipPages) return false
    if (step === 'health' && options.skipHealth) return false
    return true
  })
}

export function isForbiddenMigration(name = '') {
  const raw = String(name).trim()
  if (!raw) return true
  if (raw.includes('..') || raw.includes('/') || raw.includes('\\')) return true
  if (/^0003(?:_|\.|$)/i.test(raw)) return true
  return false
}

export function stripSqlComments(sql = '') {
  let out = ''
  let i = 0
  const len = sql.length
  while (i < len) {
    const ch = sql[i]
    const next = sql[i + 1]

    // Preserve single-quoted SQL string literals (including escaped '')
    if (ch === "'") {
      out += ch
      i += 1
      while (i < len) {
        out += sql[i]
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            out += sql[i + 1]
            i += 2
            continue
          }
          i += 1
          break
        }
        i += 1
      }
      continue
    }

    // Line comment -- ...
    if (ch === '-' && next === '-') {
      i += 2
      while (i < len && sql[i] !== '\n') i += 1
      if (i < len) {
        out += '\n'
        i += 1
      }
      continue
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      i += 2
      while (i < len && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1
      i = Math.min(len, i + 2)
      out += ' '
      continue
    }

    out += ch
    i += 1
  }
  return out
}

export function inspectMigrationSql(sql = '') {
  const stripped = stripSqlComments(sql)
  const addColumns = []
  const seenCols = new Set()
  const createTables = []
  const seenTables = new Set()
  const createIndexes = []
  const seenIndexes = new Set()

  const addColRe =
    /\bALTER\s+TABLE\s+[`"\[]?([A-Za-z_][A-Za-z0-9_]*)[`"\]]?\s+ADD\s+(?:COLUMN\s+)?[`"\[]?([A-Za-z_][A-Za-z0-9_]*)[`"\]]?/gi
  for (const m of stripped.matchAll(addColRe)) {
    const table = m[1]
    const column = m[2]
    const key = `${table.toLowerCase()}.${column.toLowerCase()}`
    if (!seenCols.has(key)) {
      seenCols.add(key)
      addColumns.push({ table, column })
    }
  }

  const createTableRe =
    /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"\[]?([A-Za-z_][A-Za-z0-9_]*)[`"\]]?/gi
  for (const m of stripped.matchAll(createTableRe)) {
    const table = m[1]
    const key = table.toLowerCase()
    if (!seenTables.has(key)) {
      seenTables.add(key)
      createTables.push(table)
    }
  }

  const createIndexRe =
    /\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"\[]?([A-Za-z_][A-Za-z0-9_]*)[`"\]]?/gi
  for (const m of stripped.matchAll(createIndexRe)) {
    const index = m[1]
    const key = index.toLowerCase()
    if (!seenIndexes.has(key)) {
      seenIndexes.add(key)
      createIndexes.push(index)
    }
  }

  const hasDml = /\b(?:INSERT|UPDATE|DELETE)\b/i.test(stripped)
  const isSeedOnly =
    addColumns.length === 0 && createTables.length === 0 && createIndexes.length === 0 && hasDml

  return {
    addColumns,
    createTables,
    createIndexes,
    hasDml,
    isSeedOnly,
  }
}

export function discoverMigrations(migrationsDir) {
  if (!fs.existsSync(migrationsDir)) return []
  const files = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.sql'))
    .map((entry) => entry.name)
    .filter((name) => !isForbiddenMigration(name))
    .sort((a, b) => a.localeCompare(b, 'en'))

  return files.map((name) => {
    const fullPath = path.join(migrationsDir, name)
    const sql = fs.readFileSync(fullPath, 'utf8')
    const meta = inspectMigrationSql(sql)
    return {
      name,
      relPath: `migrations/${name}`,
      fullPath,
      ...meta,
    }
  })
}

function normalizeRemoteSchema(remoteSchema) {
  if (!remoteSchema) return null
  const tables = new Set([...(remoteSchema.tables ?? [])].map((t) => String(t).toLowerCase()))
  const indexes = new Set([...(remoteSchema.indexes ?? [])].map((i) => String(i).toLowerCase()))
  const columnsByTable = new Map()
  const rawCols = remoteSchema.columnsByTable ?? new Map()
  const entries = rawCols instanceof Map ? rawCols.entries() : Object.entries(rawCols)
  for (const [table, cols] of entries) {
    columnsByTable.set(
      String(table).toLowerCase(),
      new Set([...(cols ?? [])].map((c) => String(c).toLowerCase())),
    )
  }
  return { tables, indexes, columnsByTable }
}

function evaluateMigrationAgainstSchema(mig, schema) {
  const hasDdl =
    mig.addColumns.length > 0 || mig.createTables.length > 0 || mig.createIndexes.length > 0

  if (mig.isSeedOnly) {
    return { ...mig, status: 'seed_skip', missing: [], alreadyPresent: [] }
  }
  if (!hasDdl) {
    return { ...mig, status: 'manual_review', missing: [], alreadyPresent: [] }
  }
  if (!schema) {
    return { ...mig, status: 'pending', missing: [], alreadyPresent: [] }
  }

  const missing = []
  const alreadyPresent = []
  let existingAddCols = 0

  for (const { table, column } of mig.addColumns) {
    const cols = schema.columnsByTable.get(table.toLowerCase())
    const label = `column:${table}.${column}`
    if (cols && cols.has(column.toLowerCase())) {
      alreadyPresent.push(label)
      existingAddCols += 1
    } else {
      missing.push(label)
    }
  }

  for (const table of mig.createTables) {
    const label = `table:${table}`
    if (schema.tables.has(table.toLowerCase())) {
      alreadyPresent.push(label)
    } else {
      missing.push(label)
    }
  }

  for (const index of mig.createIndexes) {
    const label = `index:${index}`
    if (schema.indexes.has(index.toLowerCase())) {
      alreadyPresent.push(label)
    } else {
      missing.push(label)
    }
  }

  if (missing.length === 0) {
    return { ...mig, status: 'applied', missing, alreadyPresent }
  }

  // Re-running a SQL file that contains an already-existing ALTER TABLE ADD COLUMN fails in SQLite.
  if (mig.addColumns.length > 0 && existingAddCols > 0) {
    return { ...mig, status: 'partial', missing, alreadyPresent }
  }

  return { ...mig, status: 'pending', missing, alreadyPresent }
}

export function computePendingMigrations(migrations, remoteSchema, explicitList = []) {
  const schema = normalizeRemoteSchema(remoteSchema)

  if (explicitList.length > 0) {
    const selected = []
    const seen = new Set()
    for (const rawItem of explicitList) {
      const token = String(rawItem).trim()
      if (!token) continue
      if (isForbiddenMigration(token)) {
        throw new Error(`Forbidden migration rejected: ${token} (0003_* and path traversal are blocked).`)
      }
      const lower = token.toLowerCase()
      const match = migrations.find((m) => {
        const nameLower = m.name.toLowerCase()
        if (nameLower === lower) return true
        if (/^\d+$/.test(token)) {
          return nameLower.startsWith(`${token}_`) || nameLower.startsWith(`${token}.`)
        }
        return false
      })
      if (!match) {
        throw new Error(`Migration not found: ${token}`)
      }
      if (!seen.has(match.name)) {
        seen.add(match.name)
        if (!schema) {
          selected.push({ ...match, status: 'pending', missing: [], alreadyPresent: [] })
        } else {
          selected.push(evaluateMigrationAgainstSchema(match, schema))
        }
      }
    }
    return selected
  }

  return migrations.map((mig) => evaluateMigrationAgainstSchema(mig, schema))
}

export function parseWranglerJson(stdout = '') {
  const text = String(stdout ?? '').trim()
  if (!text) {
    throw new Error('Empty JSON output from Wrangler.')
  }
  try {
    return JSON.parse(text)
  } catch {
    const startIdx = text.search(/[\[{]/)
    if (startIdx < 0) {
      throw new Error(`Could not locate JSON payload in Wrangler output: ${text.slice(0, 200)}`)
    }
    const candidate = text.slice(startIdx)
    const endIdx = Math.max(candidate.lastIndexOf(']'), candidate.lastIndexOf('}'))
    if (endIdx < 0) {
      throw new Error(`Malformed JSON payload in Wrangler output: ${text.slice(0, 200)}`)
    }
    return JSON.parse(candidate.slice(0, endIdx + 1))
  }
}

export function auditSecretNames(secretNames = []) {
  const names = new Set(secretNames.map((n) => String(n).trim()).filter(Boolean))
  const missingRequired = []
  const warnings = []

  if (!names.has('JWT_SECRET')) {
    missingRequired.push('JWT_SECRET')
  }
  if (!names.has('BUILD_K8S_ENC_KEY')) {
    warnings.push(
      'BUILD_K8S_ENC_KEY is not set; Worker falls back to JWT_SECRET for at-rest encryption. ' +
        'Do NOT rotate JWT_SECRET until existing v1: encrypted rows are migrated/re-saved.',
    )
  }

  return {
    ok: missingRequired.length === 0,
    missingRequired,
    warnings,
  }
}

export function readAgentVersion(rootDir = DEFAULT_ROOT_DIR) {
  const agentPath = path.join(rootDir, 'public', 'tool-build-agent.mjs')
  if (!fs.existsSync(agentPath)) return 'unknown'
  const text = fs.readFileSync(agentPath, 'utf8')
  const match = text.match(/export\s+const\s+AGENT_VERSION\s*=\s*['"]([^'"]+)['"]/)
  return match ? match[1] : 'unknown'
}

function isLocalHostname(urlStr) {
  try {
    const u = new URL(urlStr)
    const host = u.hostname.toLowerCase()
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')
  } catch {
    return true
  }
}

export function resolveHealthBaseUrl({ healthUrl = '', rootDir = DEFAULT_ROOT_DIR } = {}) {
  const override = String(healthUrl ?? '').trim()
  if (override) {
    return override.replace(/\/api\/health\/?$/i, '').replace(/\/+$/, '')
  }

  const envLocalPath = path.join(rootDir, '.env.local')
  if (fs.existsSync(envLocalPath)) {
    const content = fs.readFileSync(envLocalPath, 'utf8')
    const line = content
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => /^VITE_API_BASE_URL\s*=/.test(l))
    if (line) {
      const rawVal = line
        .replace(/^VITE_API_BASE_URL\s*=\s*/, '')
        .replace(/^['"]|['"]$/g, '')
        .trim()
      if (/^https:\/\//i.test(rawVal) && !isLocalHostname(rawVal)) {
        return rawVal.replace(/\/+$/, '')
      }
    }
  }

  return DEFAULT_API_BASE
}

function buildRuntimeEnv({ needWindowsDlltool = false } = {}) {
  const env = { ...process.env }
  const cargoBin = path.join(os.homedir(), '.cargo', 'bin')
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  const currentPath = env[pathKey] ?? ''
  if (fs.existsSync(cargoBin) && !currentPath.toLowerCase().includes(cargoBin.toLowerCase())) {
    env[pathKey] = `${cargoBin}${path.delimiter}${currentPath}`
  }

  if (needWindowsDlltool && process.platform === 'win32') {
    const existingFlags = env.RUSTFLAGS ?? ''
    if (!existingFlags.includes('dlltool')) {
      const localAppData = env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local')
      const dlltoolPath = path.join(localAppData, 'w64devkit', 'bin', 'dlltool.exe')
      if (fs.existsSync(dlltoolPath)) {
        env.RUSTFLAGS = `${existingFlags} -C dlltool=${dlltoolPath}`.trim()
      }
    }
  }

  return env
}

function resolveWranglerJs(rootDir) {
  const wranglerJs = path.join(rootDir, 'cloudflare', 'node_modules', 'wrangler', 'bin', 'wrangler.js')
  if (!fs.existsSync(wranglerJs)) {
    throw new Error(
      `Wrangler CLI not found at ${wranglerJs}. Run npm install inside cloudflare/ first.`,
    )
  }
  return wranglerJs
}

function runWrangler(wranglerJs, args, { cwd, capture = false, env }) {
  if (capture) {
    return execFileSync(process.execPath, [wranglerJs, ...args], {
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  }
  execFileSync(process.execPath, [wranglerJs, ...args], {
    cwd,
    env,
    stdio: 'inherit',
  })
  return ''
}

function runVerifyStep(rootDir, options, env) {
  const cfDir = path.join(rootDir, 'cloudflare')
  console.log('\n[Step 1/6] VERIFY — Tests, WASM Check & Frontend Build')

  if (!options.skipTests) {
    const cargoEnv = buildRuntimeEnv({ needWindowsDlltool: true })
    console.log('  -> cargo test --lib --quiet (cloudflare/)')
    execFileSync('cargo', ['test', '--lib', '--quiet'], {
      cwd: cfDir,
      env: cargoEnv,
      stdio: 'inherit',
    })

    console.log('  -> cargo check --target wasm32-unknown-unknown --quiet (cloudflare/)')
    execFileSync('cargo', ['check', '--target', 'wasm32-unknown-unknown', '--quiet'], {
      cwd: cfDir,
      env,
      stdio: 'inherit',
    })

    const scriptsDir = path.join(rootDir, 'scripts')
    const testFiles = fs
      .readdirSync(scriptsDir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.test.mjs'))
      .map((e) => path.join('scripts', e.name))
      .sort((a, b) => a.localeCompare(b, 'en'))

    console.log(`  -> node --test (${testFiles.length} test files)`)
    execFileSync(process.execPath, ['--test', ...testFiles], {
      cwd: rootDir,
      env,
      stdio: 'inherit',
    })
  } else {
    console.log('  -> Skipping unit tests (--skip-tests); running build only.')
  }

  console.log('  -> npm run build')
  if (process.platform === 'win32') {
    execFileSync('cmd.exe', ['/d', '/c', 'npm.cmd', 'run', 'build'], {
      cwd: rootDir,
      env,
      stdio: 'inherit',
    })
  } else {
    execFileSync('npm', ['run', 'build'], {
      cwd: rootDir,
      env,
      stdio: 'inherit',
    })
  }
}

function probeRemoteD1Schema(wranglerJs, cfDir, migrations, env) {
  const rawMaster = runWrangler(
    wranglerJs,
    [
      'd1',
      'execute',
      D1_DATABASE_NAME,
      '--remote',
      '--json',
      '--command',
      "SELECT type, name FROM sqlite_master WHERE type IN ('table','index') AND name NOT LIKE 'sqlite_%';",
    ],
    { cwd: cfDir, capture: true, env },
  )
  const parsedMaster = parseWranglerJson(rawMaster)
  const rows = Array.isArray(parsedMaster)
    ? (parsedMaster[0]?.results ?? [])
    : (parsedMaster?.results ?? [])

  const tables = new Set()
  const indexes = new Set()
  for (const row of rows) {
    const type = String(row?.type ?? '').toLowerCase()
    const name = String(row?.name ?? '').toLowerCase()
    if (!name) continue
    if (type === 'table') tables.add(name)
    if (type === 'index') indexes.add(name)
  }

  const tablesToInspect = new Set()
  for (const mig of migrations) {
    if (mig.isSeedOnly) continue
    for (const { table } of mig.addColumns) {
      if (VALID_SQL_IDENT.test(table) && tables.has(table.toLowerCase())) {
        tablesToInspect.add(table)
      }
    }
  }

  const columnsByTable = new Map()
  for (const table of [...tablesToInspect].sort()) {
    const rawPragma = runWrangler(
      wranglerJs,
      [
        'd1',
        'execute',
        D1_DATABASE_NAME,
        '--remote',
        '--json',
        '--command',
        `PRAGMA table_info(${table});`,
      ],
      { cwd: cfDir, capture: true, env },
    )
    const parsedPragma = parseWranglerJson(rawPragma)
    const colRows = Array.isArray(parsedPragma)
      ? (parsedPragma[0]?.results ?? [])
      : (parsedPragma?.results ?? [])
    const colSet = new Set(colRows.map((r) => String(r?.name ?? '').toLowerCase()).filter(Boolean))
    columnsByTable.set(table.toLowerCase(), colSet)
  }

  return { tables, indexes, columnsByTable }
}

async function promptConfirm(question) {
  if (!process.stdin.isTTY) {
    throw new Error('Non-interactive shell requires --yes to apply pending remote D1 migrations.')
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    const ans = (await rl.question(question)).trim().toLowerCase()
    return ans === 'y' || ans === 'yes'
  } finally {
    rl.close()
  }
}

async function runD1Step(rootDir, options, env) {
  const cfDir = path.join(rootDir, 'cloudflare')
  const migrationsDir = path.join(cfDir, 'migrations')
  const migrations = discoverMigrations(migrationsDir)

  console.log('\n[Step 2/6] D1 REMOTE MIGRATIONS (before Worker deploy)')

  if (options.dryRun) {
    console.log(`  -> Discovered ${migrations.length} local migration(s) (0003_* strictly excluded):`)
    const ddlMigs = migrations.filter((m) => !m.isSeedOnly)
    const preview = options.migrations.length > 0
      ? computePendingMigrations(migrations, null, options.migrations)
      : ddlMigs.slice(-3)
    for (const mig of preview) {
      console.log(
        `     - ${mig.name} (tables=${mig.createTables.length}, cols=${mig.addColumns.length}, indexes=${mig.createIndexes.length})`,
      )
    }
    console.log(
      `  -> Command pattern: wrangler d1 execute ${D1_DATABASE_NAME} --remote --yes --file=migrations/<file>.sql`,
    )
    console.log('  -> Never uses `wrangler d1 migrations apply --remote` (legacy DBs lack d1_migrations ledger).')
    return
  }

  const wranglerJs = resolveWranglerJs(rootDir)
  console.log(`  -> Probing remote schema on ${D1_DATABASE_NAME}...`)
  const remoteSchema = probeRemoteD1Schema(wranglerJs, cfDir, migrations, env)
  const evaluated = computePendingMigrations(migrations, remoteSchema, options.migrations)

  const partials = evaluated.filter((m) => m.status === 'partial')
  if (partials.length > 0) {
    console.error('\n[ABORT] Detected partially-applied D1 migration(s):')
    for (const p of partials) {
      console.error(`  - ${p.name}`)
      console.error(`    alreadyPresent: ${p.alreadyPresent.join(', ') || '(none)'}`)
      console.error(`    missing:        ${p.missing.join(', ') || '(none)'}`)
    }
    throw new Error(
      'Cannot safely re-run partially-applied SQL file with ALTER TABLE ADD COLUMN. Apply missing statements manually.',
    )
  }

  const manual = evaluated.filter((m) => m.status === 'manual_review')
  if (manual.length > 0) {
    console.log(`  [WARN] Skipping ${manual.length} non-DDL migration(s) requiring manual review: ${manual.map((m) => m.name).join(', ')}`)
  }

  const pending = evaluated.filter((m) => m.status === 'pending')
  if (pending.length === 0) {
    console.log('  -> Remote D1 schema is up to date (0 pending schema migrations).')
    return
  }

  console.log(`  -> Pending remote D1 migration(s): ${pending.length}`)
  for (const mig of pending) {
    const detail = mig.missing.length > 0 ? ` [${mig.missing.join(', ')}]` : ''
    console.log(`     * ${mig.name}${detail}`)
    if (!options.yes) {
      const ok = await promptConfirm(`     Apply ${mig.name} to remote ${D1_DATABASE_NAME}? [y/N]: `)
      if (!ok) {
        throw new Error(`Aborted before applying ${mig.name}.`)
      }
    }
    runWrangler(
      wranglerJs,
      ['d1', 'execute', D1_DATABASE_NAME, '--remote', '--yes', `--file=${mig.relPath}`],
      { cwd: cfDir, env },
    )
    console.log(`     [OK] Applied ${mig.name}`)
  }
}

function runSecretsStep(rootDir, options, env) {
  console.log('\n[Step 3/6] WORKER SECRET AUDIT (names only, never values)')
  if (options.dryRun) {
    console.log('  -> Would run: wrangler secret list --format json (in cloudflare/)')
    console.log('  -> Required: JWT_SECRET | Advisory: BUILD_K8S_ENC_KEY (fallback to JWT_SECRET if unset)')
    return
  }

  const wranglerJs = resolveWranglerJs(rootDir)
  const cfDir = path.join(rootDir, 'cloudflare')
  const raw = runWrangler(wranglerJs, ['secret', 'list', '--format', 'json'], {
    cwd: cfDir,
    capture: true,
    env,
  })
  const parsed = parseWranglerJson(raw)
  const names = Array.isArray(parsed)
    ? parsed.map((item) => (typeof item === 'string' ? item : item?.name)).filter(Boolean)
    : []

  const audit = auditSecretNames(names)
  console.log(`  -> Found ${names.length} secret name(s): ${names.join(', ') || '(none)'}`)
  for (const warning of audit.warnings) {
    console.log(`  [WARN] ${warning}`)
  }
  if (!audit.ok) {
    throw new Error(`Missing required Worker secret(s): ${audit.missingRequired.join(', ')}`)
  }
}

function runWorkerStep(rootDir, options, env) {
  console.log('\n[Step 4/6] DEPLOY WORKER API (tool-note-api)')
  if (options.dryRun) {
    console.log('  -> Would run: wrangler deploy (in cloudflare/)')
    return
  }
  const wranglerJs = resolveWranglerJs(rootDir)
  runWrangler(wranglerJs, ['deploy'], {
    cwd: path.join(rootDir, 'cloudflare'),
    env,
  })
}

function runPagesStep(rootDir, options, env) {
  console.log(`\n[Step 5/6] DEPLOY CLOUDFLARE PAGES (${options.projectName} / ${options.branch})`)
  if (options.dryRun) {
    console.log(
      `  -> Would verify dist/index.html & dist/_headers, then run: wrangler pages deploy dist --project-name ${options.projectName} --branch ${options.branch}`,
    )
    return
  }

  const distIndex = path.join(rootDir, 'dist', 'index.html')
  const distHeaders = path.join(rootDir, 'dist', '_headers')
  if (!fs.existsSync(distIndex)) {
    throw new Error('dist/index.html not found. Run npm run build (remove --skip-verify) first.')
  }
  if (!fs.existsSync(distHeaders)) {
    throw new Error('dist/_headers not found. Security headers must be bundled in public/_headers.')
  }

  const wranglerJs = resolveWranglerJs(rootDir)
  runWrangler(
    wranglerJs,
    [
      'pages',
      'deploy',
      'dist',
      '--project-name',
      options.projectName,
      '--branch',
      options.branch,
    ],
    { cwd: rootDir, env },
  )
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function runHealthStep(rootDir, options) {
  const baseUrl = resolveHealthBaseUrl({ healthUrl: options.healthUrl, rootDir })
  const endpoint = `${baseUrl}/api/health`
  const agentVersion = readAgentVersion(rootDir)

  console.log('\n[Step 6/6] HEALTH CHECK & POST-DEPLOY CHECKLIST')
  if (options.dryRun) {
    console.log(`  -> Would GET ${endpoint} (up to 3 attempts, expecting ok=true & service=tool-note-api)`)
  } else {
    let lastError = null
    let ok = false
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const res = await fetch(endpoint, { signal: AbortSignal.timeout(10_000) })
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`)
        }
        const body = await res.json()
        if (body?.ok !== true || body?.service !== 'tool-note-api') {
          throw new Error(`Unexpected payload: ${JSON.stringify(body)}`)
        }
        console.log(`  -> [OK] ${endpoint} (attempt ${attempt}/3): service=${body.service}`)
        ok = true
        break
      } catch (err) {
        lastError = err
        console.log(`  -> [RETRY ${attempt}/3] ${endpoint}: ${err.message}`)
        if (attempt < 3) await sleep(2_000)
      }
    }
    if (!ok) {
      throw new Error(`Health check failed after 3 attempts (${endpoint}): ${lastError?.message}`)
    }
  }

  console.log('\nPost-Deploy Checklist:')
  console.log(`  - [ ] Update Local Build Agent to v${agentVersion} (1-click installer)`)
  console.log('  - [ ] Rotate Super Admin password if default credentials were ever used')
  console.log('  - [ ] Optional: enable R2 binding FILES_BUCKET in cloudflare/wrangler.toml if needed')
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(USAGE)
    return
  }

  const rootDir = DEFAULT_ROOT_DIR
  const steps = buildStepPlan(options)
  const env = buildRuntimeEnv()

  console.log(
    `=== Tool Note Production Deploy (${options.dryRun ? 'DRY RUN' : 'LIVE'}) ===`,
  )
  console.log(`Steps: ${steps.join(' -> ')}`)

  for (const step of steps) {
    if (step === 'verify') {
      if (options.dryRun) {
        console.log('\n[Step 1/6] VERIFY (dry-run)')
        console.log('  -> Would run: cargo test --lib --quiet (cloudflare/)')
        console.log('  -> Would run: cargo check --target wasm32-unknown-unknown --quiet (cloudflare/)')
        console.log('  -> Would run: node --test scripts/*.test.mjs')
        console.log('  -> Would run: npm run build')
      } else {
        runVerifyStep(rootDir, options, env)
      }
    } else if (step === 'd1') {
      await runD1Step(rootDir, options, env)
    } else if (step === 'secrets') {
      runSecretsStep(rootDir, options, env)
    } else if (step === 'worker') {
      runWorkerStep(rootDir, options, env)
    } else if (step === 'pages') {
      runPagesStep(rootDir, options, env)
    } else if (step === 'health') {
      await runHealthStep(rootDir, options)
    }
  }

  console.log(`\n=== DONE (${options.dryRun ? 'DRY RUN — no remote mutations made' : 'SUCCESS'}) ===`)
}

const isDirectRun = process.argv[1]
  ? path.resolve(process.argv[1]) === __filename
  : false

if (isDirectRun) {
  main().catch((err) => {
    console.error(`\n[ERROR] ${err.message}`)
    process.exit(1)
  })
}
