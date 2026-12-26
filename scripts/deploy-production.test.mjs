import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  auditSecretNames,
  buildStepPlan,
  computePendingMigrations,
  DEFAULT_API_BASE,
  discoverMigrations,
  inspectMigrationSql,
  isForbiddenMigration,
  parseArgs,
  parseWranglerJson,
  readAgentVersion,
  resolveHealthBaseUrl,
  stripSqlComments,
} from './deploy-production.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const SCRIPT_PATH = path.join(ROOT_DIR, 'scripts', 'deploy-production.mjs')

test('parseArgs parses flags cleanly and rejects invalid combinations or unknown flags', () => {
  const opts = parseArgs([
    '--dry-run',
    '--skip-d1',
    '--migrations',
    '0012,0013',
    '--health-url',
    'https://api.example.com',
    '--project-name',
    'custom-proj',
    '--branch',
    'staging',
    '-y',
  ])
  assert.equal(opts.dryRun, true)
  assert.equal(opts.skipD1, true)
  assert.deepEqual(opts.migrations, ['0012', '0013'])
  assert.equal(opts.healthUrl, 'https://api.example.com')
  assert.equal(opts.projectName, 'custom-proj')
  assert.equal(opts.branch, 'staging')
  assert.equal(opts.yes, true)

  assert.throws(() => parseArgs(['--unknown-flag']), /Unknown flag/)
  assert.throws(() => parseArgs(['--verify-only', '--skip-verify']), /Cannot combine/)
  assert.throws(() => parseArgs(['--migrations']), /Missing value/)
})

test('buildStepPlan enforces strict zero-downtime order', () => {
  assert.deepEqual(buildStepPlan({}), [
    'verify',
    'd1',
    'secrets',
    'worker',
    'pages',
    'health',
  ])
  assert.deepEqual(buildStepPlan({ verifyOnly: true }), ['verify'])
  assert.deepEqual(buildStepPlan({ skipVerify: true, skipHealth: true }), [
    'd1',
    'secrets',
    'worker',
    'pages',
  ])
})

test('stripSqlComments preserves string literals while removing line and block comments', () => {
  const sql = `
    -- ALTER TABLE fake ADD COLUMN nope;
    /* CREATE TABLE ignored (id TEXT); */
    INSERT INTO notes (body) VALUES ('keep -- literal /* still here */');
    ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;
  `
  const stripped = stripSqlComments(sql)
  assert.ok(!stripped.includes('ALTER TABLE fake'))
  assert.ok(!stripped.includes('CREATE TABLE ignored'))
  assert.ok(stripped.includes("'keep -- literal /* still here */'"))
  assert.ok(stripped.includes('ALTER TABLE users ADD COLUMN token_version'))
})

test('inspectMigrationSql extracts DDL objects and distinguishes seed-only SQL', () => {
  const ddl = inspectMigrationSql(`
    -- comment
    CREATE TABLE IF NOT EXISTS demo_items (id TEXT PRIMARY KEY);
    ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_demo_items_id ON demo_items(id);
  `)
  assert.deepEqual(ddl.createTables, ['demo_items'])
  assert.deepEqual(ddl.addColumns, [{ table: 'users', column: 'token_version' }])
  assert.deepEqual(ddl.createIndexes, ['idx_demo_items_id'])
  assert.equal(ddl.isSeedOnly, false)

  const seed = inspectMigrationSql(`
    INSERT INTO notes (id, title) VALUES ('1', 'hello');
    UPDATE notes SET title = 'world' WHERE id = '1';
  `)
  assert.equal(seed.addColumns.length, 0)
  assert.equal(seed.createTables.length, 0)
  assert.equal(seed.createIndexes.length, 0)
  assert.equal(seed.hasDml, true)
  assert.equal(seed.isSeedOnly, true)
})

test('isForbiddenMigration and discoverMigrations strictly block 0003_* and path traversal', () => {
  assert.equal(isForbiddenMigration('0003_seed_from_firestore.sql'), true)
  assert.equal(isForbiddenMigration('0003'), true)
  assert.equal(isForbiddenMigration('../0013_test.sql'), true)
  assert.equal(isForbiddenMigration('migrations/0013_test.sql'), true)
  assert.equal(isForbiddenMigration('0013_security_token_version_and_indexes.sql'), false)

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-migs-'))
  try {
    fs.writeFileSync(path.join(tmpDir, '0001_init.sql'), 'CREATE TABLE users (id TEXT);')
    fs.writeFileSync(path.join(tmpDir, '0003_seed_from_firestore.sql'), 'INSERT INTO users VALUES (1);')
    fs.writeFileSync(path.join(tmpDir, '0013_sec.sql'), 'ALTER TABLE users ADD COLUMN token_version INTEGER;')
    const discovered = discoverMigrations(tmpDir)
    assert.deepEqual(
      discovered.map((m) => m.name),
      ['0001_init.sql', '0013_sec.sql'],
    )
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('computePendingMigrations handles pending, applied, partial, seed_skip, explicit, and 0003 rejection', () => {
  const migrations = [
    {
      name: '0002_seed.sql',
      relPath: 'migrations/0002_seed.sql',
      addColumns: [],
      createTables: [],
      createIndexes: [],
      hasDml: true,
      isSeedOnly: true,
    },
    {
      name: '0012_build.sql',
      relPath: 'migrations/0012_build.sql',
      addColumns: [],
      createTables: ['build_profiles'],
      createIndexes: ['idx_build_profiles_user'],
      hasDml: false,
      isSeedOnly: false,
    },
    {
      name: '0013_sec.sql',
      relPath: 'migrations/0013_sec.sql',
      addColumns: [{ table: 'users', column: 'token_version' }],
      createTables: [],
      createIndexes: ['idx_storage_files_file_key'],
      hasDml: false,
      isSeedOnly: false,
    },
  ]

  // Neither 0013 column nor index present -> 0013 pending, 0012 applied, 0002 seed_skip
  const pendingRes = computePendingMigrations(migrations, {
    tables: new Set(['users', 'build_profiles']),
    indexes: new Set(['idx_build_profiles_user']),
    columnsByTable: new Map([['users', new Set(['id', 'email'])]]),
  })
  assert.equal(pendingRes[0].status, 'seed_skip')
  assert.equal(pendingRes[1].status, 'applied')
  assert.equal(pendingRes[2].status, 'pending')

  // Both 0013 column and index present -> applied (case-insensitive)
  const appliedRes = computePendingMigrations(migrations, {
    tables: new Set(['USERS', 'BUILD_PROFILES']),
    indexes: new Set(['IDX_BUILD_PROFILES_USER', 'IDX_STORAGE_FILES_FILE_KEY']),
    columnsByTable: new Map([['USERS', new Set(['ID', 'TOKEN_VERSION'])]]),
  })
  assert.equal(appliedRes[2].status, 'applied')

  // Column exists but index missing -> partial (must abort instead of failing ADD COLUMN)
  const partialRes = computePendingMigrations(migrations, {
    tables: new Set(['users', 'build_profiles']),
    indexes: new Set(['idx_build_profiles_user']),
    columnsByTable: new Map([['users', new Set(['id', 'token_version'])]]),
  })
  assert.equal(partialRes[2].status, 'partial')
  assert.ok(partialRes[2].alreadyPresent.includes('column:users.token_version'))
  assert.ok(partialRes[2].missing.includes('index:idx_storage_files_file_key'))

  // Explicit resolution by numeric prefix & 0003 rejection
  const explicit = computePendingMigrations(migrations, null, ['0013'])
  assert.deepEqual(
    explicit.map((m) => m.name),
    ['0013_sec.sql'],
  )
  assert.throws(() => computePendingMigrations(migrations, null, ['0003']), /Forbidden migration/)
  assert.throws(() => computePendingMigrations(migrations, null, ['9999']), /Migration not found/)
})

test('parseWranglerJson strips leading banner text safely', () => {
  const out = ' ⛅️ wrangler 4.171.0\n-------------------\n[{"results":[{"name":"users"}]}]\n'
  const parsed = parseWranglerJson(out)
  assert.equal(parsed[0].results[0].name, 'users')
  assert.throws(() => parseWranglerJson('no json here'), /Could not locate JSON/)
})

test('auditSecretNames requires JWT_SECRET and warns when BUILD_K8S_ENC_KEY is unset', () => {
  const missingJwt = auditSecretNames(['TELEGRAM_BOT_TOKEN'])
  assert.equal(missingJwt.ok, false)
  assert.deepEqual(missingJwt.missingRequired, ['JWT_SECRET'])

  const fallbackEnc = auditSecretNames(['JWT_SECRET'])
  assert.equal(fallbackEnc.ok, true)
  assert.equal(fallbackEnc.warnings.length, 1)
  assert.ok(fallbackEnc.warnings[0].includes('BUILD_K8S_ENC_KEY'))

  const full = auditSecretNames(['JWT_SECRET', 'BUILD_K8S_ENC_KEY'])
  assert.equal(full.ok, true)
  assert.equal(full.warnings.length, 0)
})

test('readAgentVersion and resolveHealthBaseUrl handle production vs localhost URLs', () => {
  const version = readAgentVersion(ROOT_DIR)
  assert.match(version, /^\d+\.\d+\.\d+/)

  assert.equal(
    resolveHealthBaseUrl({ healthUrl: 'https://custom.workers.dev/api/health/', rootDir: ROOT_DIR }),
    'https://custom.workers.dev',
  )

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-env-'))
  try {
    fs.writeFileSync(path.join(tmpRoot, '.env.local'), 'VITE_API_BASE_URL=http://127.0.0.1:8787\n')
    assert.equal(resolveHealthBaseUrl({ rootDir: tmpRoot }), DEFAULT_API_BASE)

    fs.writeFileSync(
      path.join(tmpRoot, '.env.local'),
      'VITE_API_BASE_URL=https://prod-api.example.workers.dev/\n',
    )
    assert.equal(resolveHealthBaseUrl({ rootDir: tmpRoot }), 'https://prod-api.example.workers.dev')
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('CLI --help and --dry-run succeed without remote mutations or 0003_* execution', () => {
  const helpOut = execFileSync(process.execPath, [SCRIPT_PATH, '--help'], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
  })
  assert.ok(helpOut.includes('Zero-downtime deployment order'))

  const dryOut = execFileSync(process.execPath, [SCRIPT_PATH, '--dry-run'], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
  })
  assert.ok(dryOut.includes('verify -> d1 -> secrets -> worker -> pages -> health'))
  assert.ok(dryOut.includes('0003_* strictly excluded'))
  assert.ok(!dryOut.includes('0003_seed_from_firestore.sql'))
  assert.ok(dryOut.includes(`Local Build Agent to v${readAgentVersion(ROOT_DIR)}`))
  assert.ok(dryOut.includes('no remote mutations made'))
})

test('AGENTS.md, production-deploy skill, and .bat scripts stay synced on zero-downtime rollout', () => {
  const agents = fs.readFileSync(path.join(ROOT_DIR, 'AGENTS.md'), 'utf8')
  assert.ok(agents.includes('Production Zero-Downtime Deployment Rule'))
  assert.ok(agents.includes('scripts/deploy-production.mjs'))
  assert.ok(agents.includes('.agents/skills/production-deploy/SKILL.md'))
  assert.ok(agents.includes('0003_*.sql'))

  const skillPath = path.join(ROOT_DIR, '.agents', 'skills', 'production-deploy', 'SKILL.md')
  assert.ok(fs.existsSync(skillPath), 'Workspace skill production-deploy/SKILL.md must exist')
  const skill = fs.readFileSync(skillPath, 'utf8')
  assert.ok(skill.startsWith('---\nname: production-deploy\n'))
  assert.ok(skill.includes('scripts/deploy-production.mjs'))
  assert.ok(Buffer.byteLength(skill, 'utf8') <= 6_144)

  const bat = fs.readFileSync(path.join(ROOT_DIR, 'build-commit-push.bat'), 'utf8')
  assert.ok(bat.includes('node scripts\\deploy-production.mjs --verify-only'))
  assert.ok(bat.includes('node scripts\\deploy-production.mjs --skip-verify --yes'))
  assert.ok(bat.includes('[1/5]'))
  assert.ok(bat.includes('[5/5]'))

  const devBat = fs.readFileSync(path.join(ROOT_DIR, 'run-dev.bat'), 'utf8')
  assert.ok(devBat.includes('.cargo\\bin'))
  assert.ok(devBat.includes('/api/health'))
})
