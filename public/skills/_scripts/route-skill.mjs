#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'can', 'will', 'use', 'using', 'make', 'need',
  'add', 'create', 'update', 'write', 'run', 'get', 'set', 'new', 'all', 'app', 'code',
  'file', 'files', 'before', 'after', 'when', 'how', 'what', 'via', 'per', 'out',
  'va', 'bi', 'la', 'co', 'cho', 'cua', 'voi', 'tren', 'trong', 'khi', 'de', 'tu',
  'cac', 'mot', 'nhung', 'hoac', 'hay', 'tao', 'viet', 'bang', 'theo', 'nay', 'do',
])

const VENDOR_PREFIX_TOKENS = new Set([
  'anthropic', 'openai', 'vercel', 'cloudflare', 'supabase', 'mattpocock', 'addy', 'ecc', 'karpathy',
])

const VI_PHRASES = [
  ['ke hoach', ['plan', 'roadmap', 'tasks', 'deslop']],
  ['lo trinh', ['roadmap', 'plan', 'deslop']],
  ['chia nho', ['slices', 'tasks', 'plan']],
  [' tung buoc', ['plan', 'tasks', 'exec-plan', 'inline']],
  ['tuan tu', ['exec-plan', 'inline', 'milestones']],
  ['phu thuoc', ['exec-plan', 'inline']],
  ['1 phien', ['exec-plan', 'inline']],
  ['doc lap', ['subagents', 'parallel', 'multi-task']],
  ['song song', ['subagents', 'parallel', 'multi-task']],
  ['tach biet', ['subagents', 'parallel']],
  ['thiet ke', ['design', 'spec']],
  ['kien truc', ['hexagonal', 'ports-adapters', 'architecture', 'rest-api']],
  ['so do', ['diagram', 'canvas', 'archify']],
  ['bao mat', ['owasp', 'appsec', 'spring-security', 'security']],
  ['lo hong', ['owasp', 'appsec', 'sqli-idor', 'xss-csrf']],
  ['loi build', ['build-error', 'compile-error', 'mvn-verify']],
  ['loi bien dich', ['compile-error', 'build-error', 'tsc']],
  ['phan trang', ['pagination', 'rest-api']],
  ['toi uu', ['perf', 'latency', 'bottleneck']],
  ['hieu nang', ['perf', 'latency', 'bottleneck', 'cwv']],
  ['cham', ['latency', 'bottleneck', 'perf']],
  ['giao dien', ['ui', 'frontend', 'new-ui']],
  ['ban phim', ['keyboard-nav', 'a11y', 'wcag']],
  ['man hinh doc', ['aria', 'a11y', 'wcag']],
  ['tuong phan', ['wcag', 'a11y']],
  ['mau sac', ['palettes', 'design-tokens', 'ui-ux']],
  ['kiem thu', ['tdd', 'unit-test', 'e2e']],
  ['kiem tra loi', ['verify', 'build-check', 'typecheck']],
  ['sua loi', ['bug', 'debug', 'root-cause']],
  ['chan doan', ['debug', 'root-cause', 'repro']],
  ['gop nhanh', ['merge', 'branch', 'pr-ready']],
  ['co so du lieu', ['postgres', 'sql-index', 'database']],
  ['xac thuc', ['auth', 'jwt', 'oauth', 'spring-security']],
  ['phan quyen', ['rbac', 'auth', 'preauthorize']],
  ['dang nhap', ['auth', 'jwt', 'oauth']],
  ['tai lieu', ['obsidian-md', 'wiki', 'wikilinks']],
  ['ghi chu', ['obsidian-md', 'wiki', 'wikilinks']],
  ['bang cong viec', ['bases', 'kanban', 'base-yaml']],
  ['bat dong bo', ['outbox', 'spring-boot', 'spring-async']],
  ['lich su thao tac', ['outbox', 'spring-boot']],
  ['vong lap module', ['deslop', 'module-cycle']],
  ['phat hien slop', ['deslop', 'shallow-module', 'field-leak']],
  ['module sau', ['deslop', 'shallow-module']],
  ['dac ta', ['spec-kit', 'sdd', 'spec-driven']],
  ['phat trien theo dac ta', ['spec-kit', 'sdd', 'spec-driven']],
]

const EN_PHRASES = [
  ['root cause', ['root-cause', 'debug']],
  ['review comment', ['pr-feedback', 'review-reply']],
  ['review feedback', ['pr-feedback', 'review-reply']],
  ['pull request', ['diff', 'code-review', 'pr']],
  ['code review', ['code-review', 'diff', 'pre-merge', 'review']],
  ['independent tasks', ['subagents', 'parallel', 'multi-task']],
  ['disjoint files', ['subagents', 'parallel', 'multi-task']],
  ['sequential tasks', ['exec-plan', 'inline', 'milestones']],
  ['tightly coupled', ['exec-plan', 'inline']],
  ['spring boot', ['spring-boot', 'java21', 'jakarta-valid', 'spring-rest', 'spring-service']],
  ['spring security', ['spring-security', 'preauthorize', 'jwt-filter', 'security']],
  ['security review', ['owasp', 'appsec', 'security']],
  ['api design', ['rest-api', 'http-status', 'pagination']],
  ['ports and adapters', ['ports-adapters', 'hexagonal']],
  ['build failed', ['build-error', 'compile-error']],
  ['compile error', ['compile-error', 'build-error']],
  ['type error', ['type-error', 'build-error', 'tsc']],
  ['ng build', ['ng-build', 'build-error', 'angular']],
  ['react testing', ['rtl', 'msw', 'react-test']],
  ['virtual thread', ['virtual-threads', 'spring-boot']],
  ['transactional outbox', ['outbox', 'spring-boot']],
  ['n+1', ['n-plus-one', 'hibernate', 'jpa']],
  ['entity graph', ['entity-graph', 'hibernate', 'jpa']],
  ['react performance', ['react', 'bundle']],
  ['re render', ['react', 'bundle']],
  ['compound component', ['compound', 'react-props', 'components']],
  ['angular signals', ['angular', 'signals', 'ng-standalone']],
  ['standalone component', ['angular', 'ng-standalone']],
  ['wiki map', ['wiki', 'obsidian-md', 'wikilinks']],
  ['knowledge base', ['wiki', 'obsidian-md', 'wikilinks']],
  ['deep module', ['deslop', 'shallow-module']],
  ['narrow interface', ['deslop', 'shallow-module', 'field-leak']],
  ['module cycle', ['deslop', 'module-cycle']],
  ['circular dependency', ['deslop', 'module-cycle']],
  ['field leak', ['deslop', 'field-leak']],
  ['shallow module', ['deslop', 'shallow-module']],
  ['time in test', ['deslop']],
  ['wide directory', ['deslop']],
  ['long file', ['deslop']],
  ['implementation plan', ['plan', 'tasks', 'deslop', 'shallow-module']],
  ['write a plan', ['plan', 'tasks', 'deslop', 'shallow-module']],
  ['writing plans', ['plan', 'tasks', 'deslop', 'shallow-module']],
  ['spec kit', ['spec-kit', 'sdd', 'spec-driven']],
  ['spec driven', ['spec-kit', 'sdd', 'spec-driven']],
  ['specification driven', ['spec-kit', 'sdd', 'spec-driven']],
]

const QUERY_SYNONYMS = {
  obsidian: ['obsidian-md', 'wiki', 'wikilinks'],
  markdown: ['obsidian-md', 'wikilinks'],
  wiki: ['wiki', 'obsidian-md', 'wikilinks'],
  wikilink: ['wikilinks', 'obsidian-md', 'wiki'],
  wikilinks: ['wikilinks', 'obsidian-md', 'wiki'],
  callout: ['callouts', 'obsidian-md'],
  frontmatter: ['obsidian-md', 'wikilinks'],
  docs: ['obsidian-md', 'wiki', 'wikilinks'],
  flaky: ['root-cause', 'debug'],
  vitest: ['tdd', 'unit-test', 'vitest-ui'],
  jest: ['tdd', 'unit-test', 'react-test'],
  pytest: ['tdd', 'unit-test'],
  java: ['spring-boot', 'virtual-threads', 'jpa', 'spring-rest'],
  spring: ['spring-boot', 'virtual-threads', 'problemdetail', 'spring-rest', 'spring-service', 'spring-security'],
  lombok: ['spring-boot', 'hibernate'],
  archunit: ['hexagonal', 'spring-boot'],
  hibernate: ['hibernate', 'jpa', 'n-plus-one', 'entity-graph'],
  jpa: ['jpa', 'hibernate', 'n-plus-one', 'oracle'],
  oracle: ['oracle', 'ojdbc', 'oracle-ddl', 'liquibase'],
  liquibase: ['liquibase', 'oracle-ddl', 'oracle', 'jpa'],
  kafka: ['outbox', 'spring-boot', 'spring-async'],
  outbox: ['outbox', 'spring-boot'],
  junit: ['junit5', 'mockito', 'mockmvc', 'testcontainers'],
  junit5: ['junit5', 'mockito', 'mockmvc', 'testcontainers'],
  mockito: ['junit5', 'mockito', 'mockmvc'],
  mockmvc: ['junit5', 'mockmvc'],
  testcontainers: ['testcontainers', 'junit5'],
  maven: ['mvn-verify', 'jacoco', 'maven', 'java-build'],
  mvn: ['mvn-verify', 'jacoco', 'maven', 'java-build'],
  gradle: ['mvn-verify', 'gradle', 'java-build'],
  spotbugs: ['spotbugs', 'mvn-verify'],
  jacoco: ['jacoco', 'mvn-verify'],
  owasp: ['owasp', 'appsec', 'security', 'xss-csrf', 'sqli-idor'],
  security: ['owasp', 'appsec', 'spring-security', 'security', 'xss-csrf', 'sqli-idor'],
  xss: ['xss-csrf', 'owasp', 'xss', 'security'],
  csrf: ['xss-csrf', 'owasp', 'csrf', 'security'],
  sqli: ['sqli-idor', 'owasp', 'sqli', 'security'],
  idor: ['sqli-idor', 'owasp', 'security'],
  jwt: ['jwt-filter', 'spring-security', 'jwt', 'auth'],
  auth: ['spring-security', 'jwt-filter', 'preauthorize', 'auth', 'security'],
  preauthorize: ['preauthorize', 'spring-security', 'rbac'],
  cors: ['spring-cors', 'spring-security'],
  openapi: ['openapi', 'api-contract', 'rest-api'],
  swagger: ['openapi', 'api-contract', 'rest-api'],
  hexagonal: ['hexagonal', 'ports-adapters', 'clean-domain'],
  architecture: ['architecture', 'hexagonal', 'rest-api', 'system-design'],
  pagination: ['pagination', 'rest-api'],
  rest: ['rest-api', 'http-status', 'spring-rest'],
  angular: ['angular', 'signals', 'ng-standalone', 'rxjs'],
  ng: ['angular', 'ng-standalone', 'ng-build'],
  signals: ['signals', 'angular'],
  rxjs: ['rxjs', 'angular'],
  onpush: ['angular', 'ng-standalone'],
  react: ['react', 'bundle', 'react-props', 'react-test', 'react-build'],
  nextjs: ['nextjs', 'react', 'bundle'],
  vite: ['vite-error', 'react-build', 'react'],
  jsx: ['react', 'components', 'jsx-error'],
  tsx: ['react', 'components', 'react-build'],
  rtl: ['rtl', 'msw', 'react-test'],
  msw: ['msw', 'rtl', 'react-test'],
  typescript: ['typescript', 'type-safety', 'narrowing', 'generics'],
  ts: ['typescript', 'type-safety', 'tsc'],
  tsc: ['tsc', 'type-error', 'build-error'],
  waterfall: ['react', 'bundle'],
  rerender: ['react', 'bundle', 'rerender'],
  compound: ['compound', 'react-props', 'components'],
  review: ['review', 'code-review', 'pr'],
  deslop: ['deslop', 'module-cycle', 'field-leak', 'shallow-module'],
  slop: ['deslop', 'shallow-module', 'field-leak'],
  tangle: ['deslop', 'module-cycle'],
  ousterhout: ['deslop', 'shallow-module'],
  plan: ['plan', 'deslop', 'shallow-module'],
  planning: ['plan', 'tasks', 'deslop', 'shallow-module'],
  roadmap: ['roadmap', 'plan', 'deslop', 'shallow-module'],
  speckit: ['spec-kit', 'sdd', 'spec-driven'],
  sdd: ['sdd', 'spec-kit', 'spec-driven'],
  constitution: ['constitution', 'spec-kit', 'sdd'],
}

const MIN_MATCH_SCORE = 3.5

const DEFAULT_ALWAYS_ON = ['karpathy-guidelines', 'caveman']

function printHelp() {
  console.log(`Usage: node .agents/skills/_scripts/route-skill.mjs [options]

Deterministic 2-Tier Tree Router for flat .agents/skills/ (or public/skills/).
Architecture: Core Baseline + Superpowers + Frontend (Angular/React/TS) + Backend Java + Architecture & Security.
Default always-on baseline: karpathy-guidelines + caveman.

Options:
  --query <text>         Task prompt/description to match (EN or VI)
  --stack <csv>          Comma-separated active repo stacks (e.g. angular,react,typescript,java,oracle,architecture,security)
  --style <name>         Optional style override (off to disable caveman from always_on)
  --root <dir>           Skills root directory (auto-detects parent vault, .agents/skills, public/skills)
  --max-branches <n>     Max branches reported/inspected when explicitly capped
  --max-skills <n>       Optional cap on non-conflicting skills to return (default: unlimited)
  --list-scripts         List all skills that ship executable scripts/
  --json                 Output machine-readable JSON
  -h, --help             Show this help message
`)
}

function normalizeAscii(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

function stemToken(w) {
  if (w.length <= 4) return w
  if (w.endsWith('ies') && w.length > 5) return `${w.slice(0, -3)}y`
  if (w.endsWith('ing') && w.length > 6) return w.slice(0, -3)
  if (w.endsWith('tions') && w.length > 6) return w.slice(0, -1)
  if (
    w.endsWith('es') &&
    (w.endsWith('ches') || w.endsWith('shes') || w.endsWith('xes') || w.endsWith('zes'))
  ) {
    return w.slice(0, -2)
  }
  if (
    w.endsWith('s') &&
    !w.endsWith('ss') &&
    !w.endsWith('us') &&
    !w.endsWith('is') &&
    !['nextjs', 'postgres', 'bases', 'canvas', 'workers', 'skills', 'tokens', 'slices'].includes(w)
  ) {
    return w.slice(0, -1)
  }
  return w
}

function tokenize(text, dropStopwords = false) {
  const norm = normalizeAscii(text)
  const raw = norm.split(/[^a-z0-9]+/).filter((t) => t.length >= 2)
  const out = []
  for (const t of raw) {
    if (dropStopwords && STOPWORDS.has(t)) continue
    out.push(t)
    const st = stemToken(t)
    if (st !== t && st.length >= 3 && (!dropStopwords || !STOPWORDS.has(st))) {
      out.push(st)
    }
  }
  return out
}

function extractQuerySignals(queryText) {
  const norm = ` ${normalizeAscii(queryText)} `
  const spaceNorm = ` ${norm.replace(/[^a-z0-9]+/g, ' ').trim()} `
  const rawSet = new Set(tokenize(queryText, true))

  // Preserve explicit hyphenated terms like re-render, zero-downtime, gh-actions, ui-ux
  for (const m of norm.matchAll(/\b[a-z0-9]+(?:-[a-z0-9]+)+\b/g)) {
    rawSet.add(m[0])
  }

  const expandedSet = new Set(rawSet)
  for (const [phrase, extras] of VI_PHRASES) {
    if (spaceNorm.includes(` ${phrase.trim()} `)) {
      for (const e of extras) {
        expandedSet.add(e)
        rawSet.add(e)
      }
    }
  }
  for (const [phrase, extras] of EN_PHRASES) {
    if (spaceNorm.includes(` ${phrase} `)) {
      for (const e of extras) expandedSet.add(e)
    }
  }
  for (const t of [...rawSet]) {
    const syn = QUERY_SYNONYMS[t]
    if (syn) {
      for (const e of syn) expandedSet.add(e)
    }
  }

  return { rawSet, expandedSet, spaceNorm }
}

function resolveVaultRoot(explicitRoot) {
  if (explicitRoot) {
    const abs = path.resolve(explicitRoot)
    if (!fs.existsSync(path.join(abs, 'manifest.json'))) {
      throw new Error(`manifest.json not found in --root "${abs}"`)
    }
    return abs
  }
  const candidates = [
    path.resolve(__dirname, '..'),
    path.resolve('.agents', 'skills'),
    path.resolve('public', 'skills'),
  ]
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'manifest.json'))) {
      return dir
    }
  }
  throw new Error('Could not find manifest.json. Pass --root <dir>.')
}

function listScriptsInDir(vaultRoot, scriptsDirRel) {
  if (!scriptsDirRel) return []
  const abs = path.join(vaultRoot, ...scriptsDirRel.split('/'))
  if (!fs.existsSync(abs)) return []
  const files = []
  function walk(curr, base) {
    for (const entry of fs.readdirSync(curr, { withFileTypes: true })) {
      const full = path.join(curr, entry.name)
      if (entry.isDirectory()) walk(full, base)
      else if (entry.isFile()) {
        files.push(path.relative(base, full).replace(/\\/g, '/'))
      }
    }
  }
  walk(abs, abs)
  return files.sort()
}

function parseArgs(argv) {
  const args = {
    query: '',
    track: 'auto',
    stack: '',
    style: '',
    root: '',
    maxBranches: 0,
    maxSkills: 0,
    listScripts: false,
    json: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '-h' || flag === '--help') args.help = true
    else if (flag === '--json') args.json = true
    else if (flag === '--list-scripts') args.listScripts = true
    else if (flag === '--query') args.query = argv[++i] ?? ''
    else if (flag === '--track') args.track = argv[++i] ?? 'auto'
    else if (flag === '--stack') args.stack = argv[++i] ?? ''
    else if (flag === '--style') args.style = argv[++i] ?? ''
    else if (flag === '--root') args.root = argv[++i] ?? ''
    else if (flag === '--max-branches') args.maxBranches = Math.max(1, Number(argv[++i] ?? 2) || 2)
    else if (flag === '--max-skills') args.maxSkills = Math.max(1, Number(argv[++i] ?? 0) || 0)
    else throw new Error(`Unknown option: ${flag}`)
  }
  return args
}

function main() {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error(`Error: ${err.message}\nRun with --help for usage.`)
    process.exit(1)
  }

  if (args.help) {
    printHelp()
    process.exit(0)
  }

  if (!args.listScripts && !args.query.trim()) {
    console.error('Error: --query "<task>" or --list-scripts is required.\nRun with --help for usage.')
    process.exit(1)
  }

  const vaultRoot = resolveVaultRoot(args.root)
  const manifest = JSON.parse(fs.readFileSync(path.join(vaultRoot, 'manifest.json'), 'utf8'))
  const branchesMeta = Array.isArray(manifest.branches) ? manifest.branches : []

  if (args.listScripts) {
    const withScripts = []
    for (const b of branchesMeta) {
      const bFile = path.join(vaultRoot, ...String(b.path).split('/'))
      if (!fs.existsSync(bFile)) continue
      const bData = JSON.parse(fs.readFileSync(bFile, 'utf8'))
      for (const s of bData.skills ?? []) {
        if (!s.scripts_dir) continue
        const files = listScriptsInDir(vaultRoot, s.scripts_dir)
        withScripts.push({
          branch: b.id,
          id: s.id,
          name: s.name,
          scripts_dir: s.scripts_dir,
          scripts: files,
        })
      }
    }
    if (args.json) {
      console.log(JSON.stringify({ root: vaultRoot, count: withScripts.length, skills: withScripts }, null, 2))
    } else {
      console.log(`Skills with bundled scripts/ (${withScripts.length}):`)
      for (const item of withScripts) {
        console.log(`- [${item.branch}] ${item.id} -> ${item.scripts_dir}/ (${item.scripts.length} files: ${item.scripts.join(', ')})`)
      }
    }
    process.exit(0)
  }

  const { rawSet, expandedSet, spaceNorm } = extractQuerySignals(args.query)
  const stackTokens = new Set(
    args.stack
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  )
  const styleOptIn = args.style.trim().toLowerCase()
  const manifestAlwaysOn = Array.isArray(manifest.always_on)
    ? manifest.always_on
    : DEFAULT_ALWAYS_ON
  const alwaysOnIds =
    styleOptIn === 'off'
      ? manifestAlwaysOn.filter((id) => id !== 'caveman')
      : manifestAlwaysOn
  const alwaysOnIdSet = new Set(alwaysOnIds)
  const manifestMaxSkills =
    typeof manifest.routing?.max_active_skills === 'number' &&
    manifest.routing.max_active_skills > 0
      ? manifest.routing.max_active_skills
      : Infinity
  const maxSkills =
    args.maxSkills > 0 ? Math.min(args.maxSkills, manifestMaxSkills) : manifestMaxSkills

  // Local CLI scans all local branch JSON files (<1.5ms, 0 LLM tokens) to eliminate Tier-1 blind spots
  const loadedBranches = []
  for (const bMeta of branchesMeta) {
    const bPath = path.join(vaultRoot, ...String(bMeta.path).split('/'))
    if (!fs.existsSync(bPath)) continue
    const bData = JSON.parse(fs.readFileSync(bPath, 'utf8'))
    loadedBranches.push({ meta: bMeta, skills: bData.skills ?? [] })
  }

  const candidates = []

  for (const { meta: bMeta, skills } of loadedBranches) {
    for (const skill of skills) {
      if (alwaysOnIdSet.has(skill.id)) continue
      if (skill.profile === 'optional-style') {
        if (!styleOptIn || styleOptIn === 'off') continue
        const styleMatches =
          skill.id.includes(styleOptIn) ||
          (skill.triggers ?? []).some((tr) => tr.toLowerCase().includes(styleOptIn))
        if (!styleMatches) continue
      }

      const rawTriggers = (skill.triggers ?? []).map((tr) => normalizeAscii(tr))
      const singleWordTriggers = rawTriggers.filter((tr) => !tr.includes('-'))
      const trigTokenSet = new Set(singleWordTriggers.flatMap((tr) => tokenize(tr, false)))
      const stackName = String(skill.stack ?? '').toLowerCase()

      const idTokenSet = new Set(
        [...tokenize(skill.id, true), ...tokenize(skill.name, true)].filter(
          (tok) => tok !== stackName && (!VENDOR_PREFIX_TOKENS.has(tok) || stackName === 'anthropic'),
        ),
      )
      const sumTokenSet = new Set(tokenize(skill.summary, true))

      let matchScore = 0
      let directTriggerHits = 0

      // 1. Exact compound trigger hits (e.g. "gh-actions", "design-tokens", "root-cause")
      for (const tr of rawTriggers) {
        if (rawSet.has(tr) || (tr.includes('-') && spaceNorm.includes(` ${tr.replace(/-/g, ' ')} `))) {
          matchScore += 7
          directTriggerHits += 1
        } else if (expandedSet.has(tr)) {
          matchScore += 4.5
        }
      }

      // 2. Individual token hits across triggers, ID/name, and summary
      for (const t of expandedSet) {
        const isRaw = rawSet.has(t)
        if (trigTokenSet.has(t) && !rawTriggers.includes(t)) {
          matchScore += isRaw ? 4.5 : 2.5
          if (isRaw) directTriggerHits += 1
        }
        if (idTokenSet.has(t)) {
          matchScore += isRaw ? 3.5 : 1.5
          if (isRaw) directTriggerHits += 1
        }
        if (sumTokenSet.has(t)) {
          matchScore += isRaw ? 1.5 : 0.5
        }
      }

      // 3. Stack match scored once (no triple-counting vendor prefixes)
      if (stackName) {
        if (rawSet.has(stackName) || expandedSet.has(stackName)) {
          matchScore += 3
        }
        if (stackTokens.has(stackName)) {
          matchScore += 2.5
        }
      }

      // If --stack filter is passed, skip unrelated stack-specific skills that have no direct query hit
      if (
        skill.profile === 'stack-specific' &&
        stackName &&
        stackTokens.size > 0 &&
        !stackTokens.has(stackName) &&
        !expandedSet.has(stackName) &&
        directTriggerHits === 0
      ) {
        continue
      }

      if (styleOptIn && styleOptIn !== 'off' && skill.profile === 'optional-style') {
        matchScore += 12
      }

      if (matchScore < MIN_MATCH_SCORE) {
        continue
      }

      const finalScore = Number(
        (matchScore + (skill.profile === 'core' ? 0.5 : 0)).toFixed(2),
      )
      candidates.push({
        branch: bMeta.id,
        score: finalScore,
        directTriggerHits,
        skill,
      })
    }
  }

  candidates.sort((a, b) => b.score - a.score || b.directTriggerHits - a.directTriggerHits)

  // If --max-branches was explicitly requested on CLI, restrict to top-scoring branches
  let filteredCandidates = candidates
  if (args.maxBranches > 0) {
    const branchBest = new Map()
    for (const c of candidates) {
      branchBest.set(c.branch, Math.max(branchBest.get(c.branch) ?? 0, c.score))
    }
    const allowedBranches = new Set(
      [...branchBest.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, args.maxBranches)
        .map(([b]) => b),
    )
    filteredCandidates = candidates.filter((c) => allowedBranches.has(c.branch))
  }

  const chosen = []
  const chosenIds = new Set()
  const stackCounts = new Map()
  const skippedConflicts = []

  const topScore = filteredCandidates[0]?.score ?? 0
  const relativeFloor = Math.max(MIN_MATCH_SCORE, topScore * 0.25)

  for (const item of filteredCandidates) {
    if (chosen.length >= maxSkills) break
    if (item.score < relativeFloor) continue
    const s = item.skill
    const conflicts = Array.isArray(s.conflicts_with) ? s.conflicts_with : []
    const blockedBy =
      conflicts.find((c) => chosenIds.has(c)) ||
      chosen.find((c) => (c.skill.conflicts_with ?? []).includes(s.id))?.skill.id

    if (blockedBy) {
      skippedConflicts.push({ id: s.id, blocked_by: blockedBy })
      continue
    }

    // Stack diversity guard: max 2 skills from same stack unless 3rd has an explicit direct trigger hit
    if (s.stack) {
      const usedForStack = stackCounts.get(s.stack) ?? 0
      if (usedForStack >= 2 && item.directTriggerHits === 0) {
        continue
      }
      stackCounts.set(s.stack, usedForStack + 1)
    }

    chosenIds.add(s.id)
    chosen.push(item)
  }

  const selectedBranches = [...new Set(chosen.map((c) => c.branch))]

  const skillIndexById = new Map()
  for (const { meta: bMeta, skills } of loadedBranches) {
    for (const s of skills) {
      skillIndexById.set(s.id, { branch: bMeta.id, skill: s })
    }
  }
  const alwaysOnSkills = alwaysOnIds
    .map((id) => skillIndexById.get(id))
    .filter(Boolean)
    .map(({ branch, skill }) => ({
      branch,
      id: skill.id,
      name: skill.name,
      path: skill.path,
      summary: skill.summary,
    }))

  const output = {
    root: vaultRoot,
    query: args.query,
    always_on: alwaysOnSkills,
    selected_branches: selectedBranches,
    selected_skills: chosen.map(({ branch, score, skill }) => ({
      branch,
      id: skill.id,
      name: skill.name,
      profile: skill.profile,
      ...(skill.stack ? { stack: skill.stack } : {}),
      score,
      path: skill.path,
      ...(skill.reference ? { reference: skill.reference } : {}),
      ...(skill.scripts_dir
        ? {
            scripts_dir: skill.scripts_dir,
            scripts: listScriptsInDir(vaultRoot, skill.scripts_dir),
          }
        : {}),
      summary: skill.summary,
    })),
    skipped_conflicts: skippedConflicts,
  }

  if (args.json) {
    console.log(JSON.stringify(output, null, 2))
  } else if (output.selected_skills.length === 0) {
    console.log(
      `Always-on: ${alwaysOnSkills.map((s) => s.id).join(', ')}\nNo extra matching skills above threshold (use AGENTS.md + docs/wiki/conventions.md).`,
    )
  } else {
    console.log(
      `Always-on: ${alwaysOnSkills.map((s) => s.id).join(', ')} | Branches (${output.selected_branches.join(', ')}):`,
    )
    for (const s of output.selected_skills) {
      const sc = s.scripts?.length ? ` | scripts: ${s.scripts_dir}/ (${s.scripts.join(', ')})` : ''
      console.log(`- [${s.branch}] ${s.id} (${s.path})${sc} — ${s.summary}`)
    }
    if (skippedConflicts.length > 0) {
      console.log(
        `Skipped conflicts: ${skippedConflicts.map((c) => `${c.id} (vs ${c.blocked_by})`).join(', ')}`,
      )
    }
  }
}

main()
