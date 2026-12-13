import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { SEEDED_CUSTOM_SKILLS } from '../src/tools/skills/customSeedSkills.ts'
import { STATIC_SKILLS_MANIFEST } from '../src/tools/skills/staticSkillsManifest.generated.ts'
import {
  analyzeConflictTree,
  buildBranchManifestFiles,
  buildRootManifestJson,
  buildSkillsIndexMarkdown,
  EXPORT_STACK_PRESETS,
  filterCoarseCandidateSkills,
  filterSkillsForExport,
  generateStackFiles,
  listConflictEdges,
  sanitizeRelativePathPure,
  STACK_GROUPS,
} from '../src/tools/skills/vaultGenerator.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const PUBLIC_SKILLS_DIR = path.join(ROOT_DIR, 'public', 'skills')

const SYSTEM_TOP_DIRS = new Set(['branches', '_scripts'])
const ALLOWED_PROFILES = new Set(['core', 'stack-specific', 'optional-style'])

const EXPECTED_SPLIT_SLUGS = [
  'rust-review',
  'emil-design-eng',
  'subagent-driven-development',
  'brainstorming',
  'obsidian-bases',
  'static-analysis-semgrep',
  'executing-plans',
  'anthropic-skill-creator',
  'anthropic-claude-api',
  'vercel-optimize',
  'static-analysis-codeql',
  'ecc-api-design',
  'ecc-backend-patterns',
  'ui-ux-pro-max',
  'graphify',
  'taste-skill',
  'addy-constraint-driven-dev',
  'addy-performance-optimization',
  'addy-observability',
  'addy-deprecation-migration',
  'addy-context-engineering',
  'archify',
  'supabase-platform',
  'cloudflare-agents-sdk',
  'angular-developer',
]

function collectDiskSkillMds(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      collectDiskSkillMds(full, base, out)
    } else if (entry.isFile() && entry.name === 'SKILL.md') {
      out.push(path.relative(base, full).replace(/\\/g, '/'))
    }
  }
  return out
}

test('public/skills flat agentskills.io + 2-tier tree: Root <=2.5KB, 10 Branches <=3KB, _scripts co-located, 0 orphans', () => {
  const rootPath = path.join(PUBLIC_SKILLS_DIR, 'manifest.json')
  assert.ok(fs.existsSync(rootPath), 'Root manifest.json must exist')

  const rootBytes = fs.statSync(rootPath).size
  assert.ok(rootBytes <= 2_560, `Root manifest.json must be <= 2560B, got ${rootBytes}`)

  const root = JSON.parse(fs.readFileSync(rootPath, 'utf8'))
  assert.ok(Array.isArray(root.core_skills) && root.core_skills.length >= 4)
  assert.equal(root.branches.length, 10, 'Expected 10 canonical branches')

  assert.ok(
    fs.existsSync(path.join(PUBLIC_SKILLS_DIR, '_scripts', 'route-skill.mjs')),
    'Missing co-located _scripts/route-skill.mjs',
  )
  assert.ok(
    fs.existsSync(path.join(PUBLIC_SKILLS_DIR, '_scripts', 'scaffold-skill.mjs')),
    'Missing co-located _scripts/scaffold-skill.mjs',
  )

  const allSkills = []
  const expectedPaths = new Set()

  for (const branchMeta of root.branches) {
    const branchFile = path.join(PUBLIC_SKILLS_DIR, branchMeta.path)
    assert.ok(fs.existsSync(branchFile), `Missing branch file: ${branchMeta.path}`)
    const branchBytes = fs.statSync(branchFile).size
    assert.ok(
      branchBytes <= 3_072,
      `Branch ${branchMeta.path} must be <= 3072B, got ${branchBytes}`,
    )

    const branchData = JSON.parse(fs.readFileSync(branchFile, 'utf8'))
    assert.equal(branchData.skills.length, branchMeta.count, `Count mismatch in ${branchMeta.path}`)
    for (const s of branchData.skills) {
      allSkills.push(s)
    }
  }

  assert.ok(allSkills.length >= 70, `Expected >= 70 consolidated skills across branches, got ${allSkills.length}`)
  const allIds = new Set(allSkills.map((s) => s.id))
  assert.equal(allIds.size, allSkills.length, 'Every skill slug must be globally unique')
  const byId = new Map(allSkills.map((s) => [s.id, s]))
  const seenTriggers = new Map()

  for (const entry of fs.readdirSync(PUBLIC_SKILLS_DIR, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      assert.ok(
        SYSTEM_TOP_DIRS.has(entry.name) || allIds.has(entry.name),
        `Unexpected directory in public/skills/: ${entry.name}`,
      )
    }
  }

  for (const skill of allSkills) {
    assert.ok(skill.id && skill.name && skill.path)
    assert.equal(skill.path, `${skill.id}/SKILL.md`, `Expected flat path <slug>/SKILL.md for ${skill.id}`)
    assert.ok(
      ALLOWED_PROFILES.has(skill.profile),
      `Invalid profile for ${skill.id}: ${skill.profile}`,
    )
    if (skill.profile === 'stack-specific') {
      assert.ok(skill.stack, `stack-specific skill ${skill.id} must declare stack`)
    }
    assert.ok(
      Array.isArray(skill.triggers) && skill.triggers.length > 0,
      `Missing triggers for ${skill.id}`,
    )
    assert.ok(skill.summary && skill.summary.length <= 100, `Summary >100 chars for ${skill.id}`)

    for (const tr of skill.triggers) {
      assert.ok(
        !seenTriggers.has(tr),
        `Duplicate trigger "${tr}" between ${seenTriggers.get(tr)} and ${skill.id}`,
      )
      seenTriggers.set(tr, skill.id)
    }

    for (const c of skill.conflicts_with ?? []) {
      assert.ok(allIds.has(c), `Unknown conflict ID "${c}" in ${skill.id}`)
      assert.ok(
        (byId.get(c)?.conflicts_with ?? []).includes(skill.id),
        `Non-reciprocal conflict between ${skill.id} and ${c}`,
      )
    }

    expectedPaths.add(skill.path)
    const mdFile = path.join(PUBLIC_SKILLS_DIR, skill.path)
    assert.ok(fs.existsSync(mdFile), `Missing SKILL.md at ${skill.path}`)
    const mdRaw = fs.readFileSync(mdFile, 'utf8')
    assert.ok(
      !mdRaw.includes('gstack-skill-load') && !mdRaw.includes('phase-publication-hook'),
      `Broken external gstack hook found in ${skill.path}`,
    )

    const size = fs.statSync(mdFile).size
    assert.ok(size > 100, `SKILL.md too short: ${skill.path}`)
    assert.ok(size <= 12_288, `SKILL.md exceeds 12KB (${size}B): ${skill.path}`)

    if (skill.reference) {
      assert.equal(skill.reference, `${skill.id}/references/upstream-full.md`)
      assert.ok(
        fs.existsSync(path.join(PUBLIC_SKILLS_DIR, skill.reference)),
        `Missing reference file: ${skill.reference}`,
      )
    }

    if (skill.scripts_dir) {
      assert.equal(skill.scripts_dir, `${skill.id}/scripts`)
      const scriptsAbs = path.join(PUBLIC_SKILLS_DIR, skill.scripts_dir)
      assert.ok(fs.existsSync(scriptsAbs), `Missing scripts_dir: ${skill.scripts_dir}`)
      const filesOnDisk = fs.readdirSync(scriptsAbs, { recursive: true })
      assert.ok(filesOnDisk.length > 0, `Empty scripts_dir: ${skill.scripts_dir}`)
    }
  }

  const diskSkillMds = collectDiskSkillMds(PUBLIC_SKILLS_DIR)
  assert.equal(diskSkillMds.length, allSkills.length, 'Orphan or missing SKILL.md detected')
  for (const rel of diskSkillMds) {
    assert.ok(expectedPaths.has(rel), `Orphan SKILL.md on disk: ${rel}`)
  }
})

test('25 heavy skills are split to <=6KB core SKILL.md + verbatim untruncated references/upstream-full.md', () => {
  const bySlug = new Map(STATIC_SKILLS_MANIFEST.map((s) => [s.slug, s]))

  for (const slug of EXPECTED_SPLIT_SLUGS) {
    const meta = bySlug.get(slug)
    assert.ok(meta, `Missing manifest entry for split skill ${slug}`)
    assert.ok(meta.referenceStaticPath, `Missing referenceStaticPath for ${slug}`)

    const corePath = path.join(PUBLIC_SKILLS_DIR, slug, 'SKILL.md')
    const coreBytes = fs.statSync(corePath).size
    assert.ok(coreBytes <= 6_144, `Core SKILL.md for ${slug} must be <= 6144B, got ${coreBytes}`)
    const coreText = fs.readFileSync(corePath, 'utf8')
    assert.ok(
      coreText.includes('references/upstream-full.md'),
      `Core SKILL.md for ${slug} must link references/upstream-full.md`,
    )

    const refPath = path.join(PUBLIC_SKILLS_DIR, slug, 'references', 'upstream-full.md')
    assert.ok(fs.existsSync(refPath), `Missing references/upstream-full.md for ${slug}`)
    const refBytes = fs.readFileSync(refPath)
    assert.ok(refBytes.length >= 12_000 && refBytes.length > coreBytes, `Reference file for ${slug} expected >= 12KB`)
    assert.ok(
      !refBytes.toString('utf8').includes('<!-- Truncated to'),
      `Reference truncated for ${slug}`,
    )

    const actualRefSha = createHash('sha256').update(refBytes).digest('hex')
    assert.equal(actualRefSha, meta.referenceSha256, `referenceSha256 mismatch for ${slug}`)
  }
})

test('public/skills/INDEX.md links branches/*.json, flat <slug>/SKILL.md, and [ref] for split skills', () => {
  const indexMd = fs.readFileSync(path.join(PUBLIC_SKILLS_DIR, 'INDEX.md'), 'utf8')

  for (const skill of STATIC_SKILLS_MANIFEST) {
    assert.ok(
      indexMd.includes(`./branches/${skill.scope}.json`),
      `INDEX.md missing branch link ./branches/${skill.scope}.json`,
    )
    assert.ok(
      indexMd.includes(`./${skill.slug}/SKILL.md`),
      `INDEX.md missing link ./${skill.slug}/SKILL.md`,
    )
    if (skill.referenceStaticPath) {
      assert.ok(
        indexMd.includes(`./${skill.slug}/references/upstream-full.md`),
        `INDEX.md missing ref link for ${skill.slug}`,
      )
    }
  }
})

test('bundled upstream scripts sit inside flat <slug>/scripts/, match sha256, and contain no null bytes', () => {
  const scripted = STATIC_SKILLS_MANIFEST.filter((s) => Array.isArray(s.scripts) && s.scripts.length > 0)
  assert.ok(scripted.length >= 18, `Expected >= 18 skills with bundled scripts, got ${scripted.length}`)

  for (const skill of scripted) {
    for (const sc of skill.scripts) {
      const diskPath = path.join(PUBLIC_SKILLS_DIR, skill.slug, 'scripts', ...sc.name.split('/'))
      assert.ok(fs.existsSync(diskPath), `Missing bundled script on disk: ${diskPath}`)
      const buf = fs.readFileSync(diskPath)
      assert.ok(!buf.includes(0), `Script contains binary null byte: ${diskPath}`)
      const actualSha = createHash('sha256').update(buf).digest('hex')
      assert.equal(actualSha, sc.sha256, `Script sha256 mismatch for ${skill.slug}/scripts/${sc.name}`)
    }
  }
})

test('vaultGenerator outputs unified .agents/skills/ flat layout + _scripts/ (no root scripts/) & verbatim passthrough', () => {
  const allSkillItems = STATIC_SKILLS_MANIFEST.map((s) => ({
    ...s,
    cachedSkillMd: '',
    defaultSelected: true,
  }))

  const exportedRoot = buildRootManifestJson(allSkillItems)
  assert.ok(
    Buffer.byteLength(exportedRoot, 'utf8') <= 2_560,
    'Exported Root manifest.json must be <= 2560B',
  )

  const exportedBranches = buildBranchManifestFiles(allSkillItems)
  assert.equal(exportedBranches.length, 10)
  for (const bf of exportedBranches) {
    const bBytes = Buffer.byteLength(bf.content, 'utf8')
    assert.ok(bBytes <= 3_072, `Exported ${bf.path} must be <= 3072B, got ${bBytes}`)
  }

  const exactCore = '---\r\nname: verbatim-check\r\n---\r\nCore without trailing newline'
  const exactRef = '---\r\nname: verbatim-ref\r\n---\r\nFull upstream reference\r\nNo trailing newline'
  const sampleSkills = [
    {
      ...STATIC_SKILLS_MANIFEST[0],
      slug: 'verbatim-check',
      scope: 'engineering',
      category: 'Engineering & Architecture',
      cachedSkillMd: exactCore,
      cachedReferenceMd: exactRef,
      referenceStaticPath: '/skills/verbatim-check/references/upstream-full.md',
      scripts: [{ name: 'run.mjs', staticPath: '/skills/verbatim-check/scripts/run.mjs', bytes: 24, sha256: 'abc' }],
      cachedScripts: { 'run.mjs': 'console.log("verbatim")\n' },
      defaultSelected: true,
    },
    ...STATIC_SKILLS_MANIFEST.slice(1, 4).map((s) => ({
      ...s,
      cachedSkillMd: `# ${s.name}\n\nStatic body for ${s.slug}.\n`,
      defaultSelected: true,
    })),
  ]

  const routerMd = buildSkillsIndexMarkdown(sampleSkills, '../../.agents/skills')
  assert.ok(routerMd.includes('Progressive Tree Routing'))

  const files = generateStackFiles(
    {
      projectName: 'vault-check',
      includeSystemPrompt: true,
      includeDocs: true,
      includeScripts: true,
      embedSkillFiles: true,
    },
    sampleSkills,
  )

  assert.ok(
    !files.some((f) => f.path.startsWith('scripts/')),
    'All vault scripts must be co-located inside .agents/skills/_scripts/, not root scripts/',
  )

  const byPath = new Map(files.map((f) => [f.path, f.content]))
  for (const expected of [
    'AGENTS.md',
    'docs/INIT.md',
    'docs/00-Index.md',
    'docs/Task-Board.base',
    'docs/Change-Log.base',
    'docs/changes/README.md',
    'docs/plans/README.md',
    'docs/architecture/system-topology.canvas',
    'docs/wiki/skills-index.md',
    '.agents/skills/_scripts/ensure-global-stack.ps1',
    '.agents/skills/_scripts/ensure-global-stack.sh',
    '.agents/skills/_scripts/route-skill.mjs',
    '.agents/skills/_scripts/scaffold-skill.mjs',
    '.agents/skills/manifest.json',
    '.agents/skills/branches/engineering.json',
    '.agents/skills/verbatim-check/SKILL.md',
    '.agents/skills/verbatim-check/references/upstream-full.md',
    '.agents/skills/verbatim-check/scripts/run.mjs',
  ]) {
    assert.ok(byPath.has(expected), `Missing generated file: ${expected}`)
  }

  const agentsMd = byPath.get('AGENTS.md') ?? ''
  for (const needle of [
    'Step A',
    'Step B',
    'Step C',
    '2–3',
    'conflicts_with',
    'optional-style',
    'stack-specific',
    '.agents/skills/_scripts/route-skill.mjs',
    '.agents/skills/_scripts/scaffold-skill.mjs',
    'Adding Skills',
  ]) {
    assert.ok(agentsMd.includes(needle), `AGENTS.md missing "${needle}"`)
  }

  const ps1 = byPath.get('.agents/skills/_scripts/ensure-global-stack.ps1') ?? ''
  assert.ok(ps1.includes('-ValidateOnly') && ps1.includes('2560') && ps1.includes('3072') && ps1.includes('12288'))

  const sh = byPath.get('.agents/skills/_scripts/ensure-global-stack.sh') ?? ''
  assert.ok(sh.includes('--validate') && sh.includes('2560') && sh.includes('3072') && sh.includes('12288'))

  assert.equal(byPath.get('.agents/skills/verbatim-check/SKILL.md'), exactCore)
  assert.equal(
    byPath.get('.agents/skills/verbatim-check/references/upstream-full.md'),
    exactRef,
  )
  assert.equal(
    byPath.get('.agents/skills/verbatim-check/scripts/run.mjs'),
    'console.log("verbatim")\n',
  )

  for (const bad of ['../secret.md', 'C:/evil.md', 'a\\b.md', '/etc/passwd', '']) {
    assert.equal(sanitizeRelativePathPure(bad), null, `Should reject ${bad}`)
  }

  // Parity check: exported route-skill.mjs matches public/skills/_scripts/route-skill.mjs byte-for-byte
  const diskRouteMjs = fs.readFileSync(path.join(PUBLIC_SKILLS_DIR, '_scripts', 'route-skill.mjs'), 'utf8')
  assert.equal(byPath.get('.agents/skills/_scripts/route-skill.mjs'), diskRouteMjs)

  // Obsidian Wiki Map vault integrity: 00-Index wikilinks, Task-Board.base schema, JSON Canvas 1.0 integrity
  const indexDoc = byPath.get('docs/00-Index.md') ?? ''
  assert.ok(indexDoc.includes('[[Task-Board.base|Task-Board]]'), '00-Index.md must link Task-Board.base')
  assert.ok(indexDoc.includes('[[Change-Log.base|Change-Log]]'), '00-Index.md must link Change-Log.base')
  assert.ok(
    indexDoc.includes('[[system-topology.canvas|system-topology]]'),
    '00-Index.md must link system-topology.canvas',
  )
  // Every [[wikilink]] in generated docs/00-Index.md must resolve to a generated file in docs/
  const generatedDocNames = new Set()
  for (const p of byPath.keys()) {
    if (p.startsWith('docs/')) {
      const leaf = p.split('/').pop()
      generatedDocNames.add(leaf)
      generatedDocNames.add(leaf.replace(/\.[^.]+$/, ''))
    }
  }
  for (const m of indexDoc.matchAll(/\[\[([^\]|#\\]+)(?:\\?\|[^\]]*)?\]\]/g)) {
    const target = m[1].trim().split('/').pop()
    if (target && target !== 'wikilinks') {
      assert.ok(generatedDocNames.has(target), `Broken [[${target}]] in generated docs/00-Index.md`)
    }
  }

  const baseDoc = byPath.get('docs/Task-Board.base') ?? ''
  assert.ok(
    baseDoc.includes('file.inFolder("docs/plans")') &&
      baseDoc.includes('file.name != "README"') &&
      baseDoc.includes('note.status') &&
      baseDoc.includes('type: kanban'),
    'Task-Board.base must define Obsidian Bases plans filter (excluding README) & kanban view',
  )
  const changeBaseDoc = byPath.get('docs/Change-Log.base') ?? ''
  assert.ok(
    changeBaseDoc.includes('file.inFolder("docs/changes")') &&
      changeBaseDoc.includes('file.name != "README"') &&
      changeBaseDoc.includes('note.kind') &&
      changeBaseDoc.includes('note.supersedes'),
    'Change-Log.base must index sharded change records in docs/changes/',
  )
  assert.ok(
    (byPath.get('docs/changes/README.md') ?? '').includes('supersedes') &&
      (byPath.get('docs/plans/README.md') ?? '').includes('Resume Here'),
    'Sharded changes & split wave checkpoint guides must document supersedes and Resume Here',
  )
  assert.ok(
    agentsMd.includes('Same-Commit Change Shard') && agentsMd.includes('Done Gate'),
    'AGENTS.md must enforce Same-Commit Change Shard and Done Gate',
  )
  const canvasParsed = JSON.parse(byPath.get('docs/architecture/system-topology.canvas') ?? '{}')
  assert.ok(Array.isArray(canvasParsed.nodes) && canvasParsed.nodes.length >= 4)
  assert.ok(Array.isArray(canvasParsed.edges) && canvasParsed.edges.length >= 2)
  const canvasNodeIds = new Set(canvasParsed.nodes.map((n) => n.id))
  assert.equal(canvasNodeIds.size, canvasParsed.nodes.length, 'Canvas node IDs must be unique')
  for (const n of canvasParsed.nodes) {
    assert.match(n.id, /^[0-9a-f]{16}$/, `Canvas node ID must be 16-char hex: ${n.id}`)
  }
  for (const e of canvasParsed.edges) {
    assert.ok(canvasNodeIds.has(e.fromNode) && canvasNodeIds.has(e.toNode), `Broken canvas edge ${e.id}`)
  }

  // Custom 11th branch must NOT overflow 2560B Root manifest cap
  const withCustom = [
    ...allSkillItems,
    {
      id: 'custom-deploy-gate',
      slug: 'team-deploy-gate',
      name: 'Team Deploy Gate',
      repoUrl: '',
      skillMdUrl: '',
      description: 'Verify production deploy checklist',
      category: 'Custom',
      tags: ['deploy'],
      cachedSkillMd: '# Team Deploy Gate\n',
      defaultSelected: true,
      source: 'custom',
    },
  ]
  const rootWithCustom = buildRootManifestJson(withCustom)
  assert.ok(
    Buffer.byteLength(rootWithCustom, 'utf8') <= 2_560,
    `Root manifest with Custom branch must stay <= 2560B, got ${Buffer.byteLength(rootWithCustom, 'utf8')}B`,
  )
})

test('filterSkillsForExport scopes exported vault to selected stacks, omits empty branches, and prunes dangling conflicts', () => {
  const allItems = STATIC_SKILLS_MANIFEST.map((s) => ({
    ...s,
    source: 'static',
    cachedSkillMd: `# ${s.name}\n`,
    defaultSelected: true,
  }))
  const scoped = filterSkillsForExport(allItems, {
    includeCore: true,
    includeCustom: true,
    selectedStacks: ['react', 'cloudflare'],
    styleMode: 'none',
  })
  assert.ok(scoped.length > 20 && scoped.length < allItems.length)
  assert.ok(!scoped.some((s) => s.profile === 'optional-style'))
  assert.ok(
    !scoped.some(
      (s) => s.profile === 'stack-specific' && !['react', 'cloudflare'].includes(s.stack ?? ''),
    ),
  )

  const scopedFiles = generateStackFiles(
    {
      projectName: 'cf-react-app',
      includeSystemPrompt: true,
      includeDocs: true,
      includeScripts: true,
      embedSkillFiles: true,
    },
    scoped,
  )
  const byPath = new Map(scopedFiles.map((f) => [f.path, f.content]))
  assert.ok(!byPath.has('.agents/skills/branches/ui-design.json'), 'Empty ui-design branch should be omitted')
  assert.ok(!byPath.has('.agents/skills/rust-review/SKILL.md'), 'Unselected rust stack must be omitted')

  const scopedIds = new Set(scoped.map((s) => s.slug))
  const reviewBranch = JSON.parse(byPath.get('.agents/skills/branches/review-security.json') ?? '{}')
  for (const s of reviewBranch.skills ?? []) {
    for (const c of s.conflicts_with ?? []) {
      assert.ok(scopedIds.has(c), `Dangling conflict "${c}" in stack-scoped export for ${s.id}`)
    }
  }
})

test('co-located _scripts/route-skill.mjs and _scripts/scaffold-skill.mjs auto-detect parent vault and scaffold flat skills', () => {
  const coLocatedRoute = path.join(PUBLIC_SKILLS_DIR, '_scripts', 'route-skill.mjs')
  const ciJson = execFileSync(
    process.execPath,
    [coLocatedRoute, '--query', 'fix failing github ci workflow', '--json'],
    { cwd: os.tmpdir(), encoding: 'utf8' },
  )
  const ciParsed = JSON.parse(ciJson)
  assert.equal(ciParsed.selected_skills[0].id, 'gh-fix-ci')
  assert.equal(ciParsed.selected_skills[0].path, 'gh-fix-ci/SKILL.md')
  assert.ok(ciParsed.selected_skills[0].scripts.includes('inspect_pr_checks.py'))

  const browserJson = execFileSync(
    process.execPath,
    [coLocatedRoute, '--query', 'playwright e2e webapp-test browser-cli', '--json'],
    { cwd: os.tmpdir(), encoding: 'utf8' },
  )
  const browserParsed = JSON.parse(browserJson)
  assert.ok(browserParsed.skipped_conflicts.length >= 1, 'Expected browser conflicts_with enforcement')

  // Real-world eval checks: CF+Auth diversity, Postgres migration+RLS, Obsidian .base+.canvas, VI query, and 0-match threshold
  const runRoute = (...extra) =>
    JSON.parse(
      execFileSync(process.execPath, [coLocatedRoute, ...extra, '--json'], {
        cwd: os.tmpdir(),
        encoding: 'utf8',
      }),
    )

  const cfAuth = runRoute('--query', 'Build login endpoint on Cloudflare Workers with D1 SQLite and JWT RBAC')
  const cfAuthIds = cfAuth.selected_skills.map((s) => s.id)
  assert.ok(cfAuthIds.includes('cloudflare-workers-best-practices'))
  assert.ok(cfAuthIds.includes('better-auth-best-practices'))

  const pgMig = runRoute('--query', 'Rename column in production PostgreSQL table with zero downtime migration and RLS index')
  const pgMigIds = pgMig.selected_skills.map((s) => s.id)
  assert.ok(pgMigIds.includes('supabase-platform'))
  assert.ok(pgMigIds.includes('addy-deprecation-migration'))

  const obs = runRoute('--query', 'Update docs/Task-Board.base kanban view and docs/architecture/system.canvas diagram')
  const obsIds = obs.selected_skills.map((s) => s.id)
  assert.ok(obsIds.includes('obsidian-bases'))
  assert.ok(obsIds.includes('json-canvas'))

  const wikiRoute = runRoute('--query', 'Cập nhật wiki map, frontmatter và callout')
  assert.ok(
    wikiRoute.selected_skills.some((s) => s.id === 'obsidian-markdown'),
    'Wiki map query should route to obsidian-markdown',
  )

  // Verify all 4 Obsidian skills sit under ai-docs and obsidian-markdown has 0 dangling references/*.md links
  const aiDocsBranch = JSON.parse(
    fs.readFileSync(path.join(PUBLIC_SKILLS_DIR, 'branches', 'ai-docs.json'), 'utf8'),
  )
  const aiDocsIds = new Set(aiDocsBranch.skills.map((s) => s.id))
  for (const obsSlug of ['obsidian-markdown', 'obsidian-bases', 'json-canvas', 'defuddle']) {
    assert.ok(aiDocsIds.has(obsSlug), `Expected ${obsSlug} in branches/ai-docs.json`)
  }
  const obsMdText = fs.readFileSync(path.join(PUBLIC_SKILLS_DIR, 'obsidian-markdown', 'SKILL.md'), 'utf8')
  assert.ok(
    !obsMdText.includes('(references/PROPERTIES.md)') &&
      !obsMdText.includes('(references/EMBEDS.md)') &&
      !obsMdText.includes('(references/CALLOUTS.md)'),
    'obsidian-markdown/SKILL.md must not contain broken unbundled references/*.md links',
  )
  assert.ok(
    obsMdText.includes('## Properties (Frontmatter) Reference') &&
      obsMdText.includes('## Embeds Reference') &&
      obsMdText.includes('## Callouts Reference'),
    'obsidian-markdown/SKILL.md must inline official PROPERTIES, EMBEDS, and CALLOUTS references',
  )

  const viReact = runRoute('--query', 'Tối ưu giao diện React bị re-render chậm và sửa lỗi bàn phím màn hình đọc')
  const viIds = viReact.selected_skills.map((s) => s.id)
  assert.ok(viIds.includes('vercel-react-best-practices'))
  assert.ok(viIds.includes('addy-accessibility-engineering'))

  const outOfCatalog = runRoute('--query', 'Create Kubernetes Helm chart for Go gRPC protobuf service')
  assert.equal(outOfCatalog.selected_skills.length, 0, 'Unmatched stack should return 0 noise skills')

  const styleReview = runRoute(
    '--query',
    'Review PR diff for over-engineering and unnecessary abstractions',
    '--style',
    'ponytail',
  )
  assert.ok(
    styleReview.selected_skills.some((s) => s.id === 'ponytail-review'),
    'Explicit --style ponytail should outrank conflicting core review skill',
  )

  // Verify 3 delta-only Custom Skills (Java/Oracle/DOCX) + 5-group tech stack separation + Angular + Java preset
  assert.equal(SEEDED_CUSTOM_SKILLS.length, 3)
  const staticTriggers = new Set(STATIC_SKILLS_MANIFEST.flatMap((s) => s.triggers))
  for (const cs of SEEDED_CUSTOM_SKILLS) {
    assert.equal(cs.source, 'custom')
    assert.ok(Buffer.byteLength(cs.cachedSkillMd, 'utf8') <= 4_096, `${cs.slug} should stay <= 4KB`)
    assert.ok(
      !/vtit|qldtxdcb|cdtnn|ksgtc/i.test(cs.cachedSkillMd),
      `Internal project identifier leaked in ${cs.slug}`,
    )
    for (const tr of cs.triggers ?? []) {
      assert.ok(!staticTriggers.has(tr), `Custom trigger "${tr}" collides with static catalog`)
      staticTriggers.add(tr)
    }
  }

  const groupedStacks = STACK_GROUPS.flatMap((g) => g.stacks)
  assert.equal(new Set(groupedStacks).size, groupedStacks.length, 'Duplicate stack across STACK_GROUPS')
  for (const s of [...STATIC_SKILLS_MANIFEST, ...SEEDED_CUSTOM_SKILLS]) {
    if (s.profile === 'stack-specific' && s.stack) {
      assert.ok(groupedStacks.includes(s.stack), `Stack "${s.stack}" (${s.slug}) missing from STACK_GROUPS`)
    }
  }

  const fullWithSeededCustom = [
    ...STATIC_SKILLS_MANIFEST.map((s) => ({
      ...s,
      source: 'static',
      cachedSkillMd: `# ${s.name}\n`,
      defaultSelected: true,
    })),
    ...SEEDED_CUSTOM_SKILLS,
  ]
  const root75 = buildRootManifestJson(fullWithSeededCustom)
  assert.ok(Buffer.byteLength(root75, 'utf8') <= 2_560, '75-skill Root manifest must stay <= 2560B')
  for (const bf of buildBranchManifestFiles(fullWithSeededCustom)) {
    assert.ok(
      Buffer.byteLength(bf.content, 'utf8') <= 3_072,
      `${bf.path} must stay <= 3072B with custom skills, got ${Buffer.byteLength(bf.content, 'utf8')}B`,
    )
  }

  const angularJavaPreset = EXPORT_STACK_PRESETS.find((p) => p.id === 'angular-java')
  assert.ok(angularJavaPreset && Array.isArray(angularJavaPreset.stacks))
  const angularJavaExported = filterSkillsForExport(fullWithSeededCustom, {
    includeCore: true,
    includeCustom: true,
    selectedStacks: angularJavaPreset.stacks,
    styleMode: 'none',
  })
  const angularJavaSlugs = new Set(angularJavaExported.map((s) => s.slug))
  for (const expectedSlug of [
    'angular-developer',
    'java-spring-boot',
    'oracle-jpa-liquibase',
    'docx-template-tagging',
    'ecc-api-design',
  ]) {
    assert.ok(angularJavaSlugs.has(expectedSlug), `Expected ${expectedSlug} in angular-java preset`)
  }
  for (const excludedSlug of [
    'vercel-react-best-practices',
    'ecc-backend-patterns',
    'cloudflare-workers-best-practices',
    'supabase-platform',
  ]) {
    assert.ok(!angularJavaSlugs.has(excludedSlug), `Did not expect ${excludedSlug} in angular-java preset`)
  }

  // Write exported angular-java vault to temp dir and test route-skill.mjs on Angular + Java + Oracle + DOCX queries
  const tmpExportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'angular-java-vault-'))
  try {
    const javaFiles = generateStackFiles(
      {
        projectName: 'angular-java-enterprise',
        includeSystemPrompt: true,
        includeDocs: false,
        includeScripts: true,
        embedSkillFiles: true,
      },
      angularJavaExported,
    )
    for (const f of javaFiles) {
      const target = path.join(tmpExportDir, ...f.path.split('/'))
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, f.content, 'utf8')
    }
    const exportedRouter = path.join(tmpExportDir, '.agents', 'skills', '_scripts', 'route-skill.mjs')
    const routeCustom = (q) =>
      JSON.parse(
        execFileSync(process.execPath, [exportedRouter, '--query', q, '--json'], { encoding: 'utf8' }),
      ).selected_skills.map((s) => s.id)

    assert.ok(
      routeCustom('Tối ưu component Angular v21 dùng Signals, Standalone, OnPush và @for').includes(
        'angular-developer',
      ),
    )
    assert.ok(
      routeCustom(
        'Xây API Spring Boot 3 Java 21 với Virtual Threads, Jakarta Valid và Transactional Outbox',
      ).includes('java-spring-boot'),
    )
    assert.ok(
      routeCustom('Viết entity JPA Hibernate 6 trên Oracle 19c kèm Liquibase migration').includes(
        'oracle-jpa-liquibase',
      ),
    )
    assert.ok(
      routeCustom('Gắn tag {{tag}} vào biểu mẫu Word .docx tờ trình để xuất văn bản').includes(
        'docx-template-tagging',
      ),
    )
  } finally {
    fs.rmSync(tmpExportDir, { recursive: true, force: true })
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-scaffold-flat-'))
  try {
    const coLocatedScaffold = path.join(PUBLIC_SKILLS_DIR, '_scripts', 'scaffold-skill.mjs')
    const scJson = execFileSync(
      process.execPath,
      [
        coLocatedScaffold,
        '--root',
        tmpRoot,
        '--slug',
        'api-smoke-check',
        '--scope',
        'testing-tools',
        '--stack',
        'api',
        '--with-script',
        'node',
        '--json',
      ],
      { encoding: 'utf8' },
    )
    const scParsed = JSON.parse(scJson)
    assert.ok(fs.existsSync(path.join(tmpRoot, 'api-smoke-check', 'SKILL.md')))
    const runMjs = path.join(tmpRoot, 'api-smoke-check', 'scripts', 'run.mjs')
    assert.ok(fs.existsSync(runMjs))
    assert.equal(scParsed.branch_entry.path, 'api-smoke-check/SKILL.md')
    assert.equal(scParsed.branch_entry.scripts_dir, 'api-smoke-check/scripts')
    const helpOut = execFileSync(process.execPath, [runMjs, '--help'], { encoding: 'utf8' })
    assert.ok(helpOut.includes('api-smoke-check'))
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
})

test('root AGENTS.md exists and documents flat + 2-tier Skills Vault maintenance rules', () => {
  const rootAgentsPath = path.join(ROOT_DIR, 'AGENTS.md')
  assert.ok(fs.existsSync(rootAgentsPath), 'Root AGENTS.md must exist')
  const content = fs.readFileSync(rootAgentsPath, 'utf8')
  for (const needle of [
    'scripts/sync-static-skills.mjs',
    'src/tools/skills/vaultGenerator.ts',
    'branches/<scope>.json',
    '_scripts/',
    'references/upstream-full.md',
    'scripts/skills-vault.test.mjs',
  ]) {
    assert.ok(content.includes(needle), `Root AGENTS.md missing "${needle}"`)
  }
})

test('abstract conflict tree partitions vault into 5 layers + 10 forks and MWIS solver guarantees 0 conflicts', () => {
  const allVaultSkills = [
    ...STATIC_SKILLS_MANIFEST.map((s) => ({
      ...s,
      source: 'static',
      cachedSkillMd: `# ${s.name}\n`,
      defaultSelected: true,
    })),
    ...SEEDED_CUSTOM_SKILLS,
  ]

  // Raw full vault check: 5 abstract layers, 10 conflict forks, 14 undirected conflict edges, exact 75-skill partition
  const rawTree = analyzeConflictTree(allVaultSkills, allVaultSkills, allVaultSkills)
  assert.equal(rawTree.layers.length, 5, 'Expected 5 abstract architectural layers')
  assert.equal(rawTree.forks.length, 10, 'Expected 10 conflict decision forks')
  assert.equal(rawTree.totalVaultConflictEdges, 14, 'Expected 14 undirected conflict edges in raw vault')
  assert.equal(rawTree.activeEdges.length, 14)
  const partitionedCount = rawTree.layers.reduce((sum, l) => sum + l.totalSkillCount, 0)
  assert.equal(partitionedCount, allVaultSkills.length, 'Every skill must appear in exactly 1 tree node')

  // Angular + Java zero-conflict architecture blueprint -> 0 active conflicts
  const angularJavaPreset = EXPORT_STACK_PRESETS.find((p) => p.id === 'angular-java')
  assert.ok(angularJavaPreset && angularJavaPreset.zeroConflict === true)
  const ngJavaFilter = {
    includeCore: true,
    includeCustom: true,
    selectedStacks: angularJavaPreset.stacks,
    styleMode: 'none',
    autoZeroConflict: true,
  }
  const ngJavaCoarse = filterCoarseCandidateSkills(allVaultSkills, ngJavaFilter)
  assert.ok(listConflictEdges(ngJavaCoarse).length >= 5, 'Coarse selection has intra-core/stack conflicts')
  const ngJavaClean = filterSkillsForExport(allVaultSkills, ngJavaFilter)
  assert.equal(listConflictEdges(ngJavaClean).length, 0, 'Zero-conflict Angular + Java must have 0 conflicts')
  const ngJavaTree = analyzeConflictTree(allVaultSkills, ngJavaCoarse, ngJavaClean)
  assert.equal(ngJavaTree.activeEdges.length, 0)
  assert.equal(ngJavaTree.harmonyPercent, 100)
  for (const mustKeep of [
    'angular-developer',
    'java-spring-boot',
    'oracle-jpa-liquibase',
    'docx-template-tagging',
    'ecc-api-design',
    'grill-me',
    'subagent-driven-development',
    'karpathy-guidelines',
  ]) {
    assert.ok(ngJavaClean.some((s) => s.slug === mustKeep), `Expected ${mustKeep} in 0-conflict Angular + Java`)
  }

  // Maximum Independent Set across entire vault -> 0 conflicts, >= 60 skills preserved
  const allStackIds = STACK_GROUPS.flatMap((g) => g.stacks)
  const maxZeroClean = filterSkillsForExport(allVaultSkills, {
    includeCore: true,
    includeCustom: true,
    selectedStacks: allStackIds,
    styleMode: 'none',
    autoZeroConflict: true,
  })
  assert.equal(listConflictEdges(maxZeroClean).length, 0, 'Full 0-Conflict MWIS must have 0 edges')
  assert.ok(maxZeroClean.length >= 60, `Expected >= 60 non-conflicting skills, got ${maxZeroClean.length}`)

  // User preferredSlugs swaps winners cleanly (e.g. Ponytail beats Karpathy+Caveman; React pair beats Angular)
  const swapped = filterSkillsForExport(allVaultSkills, {
    includeCore: true,
    includeCustom: true,
    selectedStacks: allStackIds,
    styleMode: 'all',
    autoZeroConflict: true,
    preferredSlugs: [
      'brainstorming',
      'ponytail',
      'ponytail-review',
      'gh-address-comments',
      'vercel-react-best-practices',
      'vercel-composition-patterns',
    ],
  })
  assert.equal(listConflictEdges(swapped).length, 0, 'Swapped MWIS preferences must keep 0 conflicts')
  const swappedSlugs = new Set(swapped.map((s) => s.slug))
  assert.ok(swappedSlugs.has('ponytail') && !swappedSlugs.has('karpathy-guidelines') && !swappedSlugs.has('caveman'))
  assert.ok(swappedSlugs.has('ponytail-review') && !swappedSlugs.has('requesting-code-review'))
  assert.ok(swappedSlugs.has('vercel-react-best-practices') && swappedSlugs.has('vercel-composition-patterns'))
  assert.ok(!swappedSlugs.has('angular-developer'))
  assert.ok(swappedSlugs.has('brainstorming') && !swappedSlugs.has('grill-me'))
  assert.ok(swappedSlugs.has('gh-address-comments') && !swappedSlugs.has('receiving-code-review'))

  // One-way custom skill conflict is detected symmetrically and symmetrized in exported branch JSON
  const withCustomConflict = [
    ...allVaultSkills,
    {
      id: 'custom-strict-gate',
      slug: 'strict-pr-gate',
      scope: 'custom',
      name: 'Strict PR Gate',
      repoUrl: '',
      skillMdUrl: '',
      source: 'custom',
      category: 'Custom',
      profile: 'stack-specific',
      stack: 'java',
      triggers: ['pr-gate'],
      conflictsWith: ['requesting-code-review'],
      summary: 'Custom Java PR review gate replacing generic review',
      description: 'Custom Java PR review gate',
      tags: ['java'],
      cachedSkillMd: '# Strict PR Gate\n',
      defaultSelected: true,
    },
  ]
  const resolvedCustom = filterSkillsForExport(withCustomConflict, {
    includeCore: true,
    includeCustom: true,
    selectedStacks: ['java'],
    styleMode: 'none',
    autoZeroConflict: true,
    preferredSlugs: ['strict-pr-gate'],
  })
  assert.equal(listConflictEdges(resolvedCustom).length, 0)
  assert.ok(resolvedCustom.some((s) => s.slug === 'strict-pr-gate'))
  assert.ok(!resolvedCustom.some((s) => s.slug === 'requesting-code-review'))

  const rawBranchFiles = buildBranchManifestFiles(withCustomConflict)
  const reviewJson = JSON.parse(
    rawBranchFiles.find((f) => f.path === '.agents/skills/branches/review-security.json')?.content ?? '{}',
  )
  const reqEntry = (reviewJson.skills ?? []).find((s) => s.id === 'requesting-code-review')
  assert.ok(
    (reqEntry?.conflicts_with ?? []).includes('strict-pr-gate'),
    'Exported branch JSON must symmetrize 1-way custom conflicts',
  )
})
