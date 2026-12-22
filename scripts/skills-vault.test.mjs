import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { SEEDED_CUSTOM_SKILLS } from '../src/tools/skills/customSeedSkills.ts'
import {
  STATIC_SKILLS_MANIFEST,
} from '../src/tools/skills/staticSkillsManifest.generated.ts'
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
  partitionSkillsForFeBe,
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
  'spec-kit',
  'subagent-driven-development',
  'brainstorming',
  'executing-plans',
  'angular-developer',
  'typescript-patterns',
  'react-testing',
  'api-design',
  'security-review',
  'java-springboot',
  'java-hibernate-jpa',
  'oracle-jpa-liquibase',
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

test('public/skills flat agentskills.io + 2-tier tree: Root <=2.5KB, 3 Branches <=3KB, _scripts co-located, 0 orphans', () => {
  const rootPath = path.join(PUBLIC_SKILLS_DIR, 'manifest.json')
  assert.ok(fs.existsSync(rootPath), 'Root manifest.json must exist')

  const rootBytes = fs.statSync(rootPath).size
  assert.ok(rootBytes <= 2_560, `Root manifest.json must be <= 2560B, got ${rootBytes}`)

  const root = JSON.parse(fs.readFileSync(rootPath, 'utf8'))
  assert.deepEqual(root.always_on, ['karpathy-guidelines', 'caveman'])
  assert.ok(Array.isArray(root.core_skills) && root.core_skills.length >= 4)
  assert.equal(
    root.branches.length,
    5,
    'Expected 5 canonical branches (core-baseline, superpowers, frontend, backend-java, arch-security)',
  )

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

  assert.equal(allSkills.length, 32, `Expected 32 focused skills across 5 branches, got ${allSkills.length}`)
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

test('12 heavy skills are split to <=6KB core SKILL.md + verbatim untruncated references/upstream-full.md', () => {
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
      coreText.includes('references/upstream-full.md') && coreText.includes('DO NOT bulk-read'),
      `Core SKILL.md for ${slug} must link references/upstream-full.md with DO NOT bulk-read selective guide`,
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

  // deslop-please ships README.md (~6.5KB) as verbatim upstream-full.md paired with a concise <=6KB core SKILL.md
  const deslopMeta = bySlug.get('deslop-please')
  assert.ok(deslopMeta, 'Missing manifest entry for deslop-please')
  assert.ok(deslopMeta.referenceStaticPath, 'Missing referenceStaticPath for deslop-please')
  const deslopCorePath = path.join(PUBLIC_SKILLS_DIR, 'deslop-please', 'SKILL.md')
  const deslopCoreBytes = fs.statSync(deslopCorePath).size
  assert.ok(deslopCoreBytes <= 6_144, `Core SKILL.md for deslop-please must be <= 6144B, got ${deslopCoreBytes}`)
  const deslopCoreText = fs.readFileSync(deslopCorePath, 'utf8')
  assert.ok(
    deslopCoreText.includes('references/upstream-full.md') && deslopCoreText.includes('DO NOT bulk-read'),
    'Core SKILL.md for deslop-please must link references/upstream-full.md with DO NOT bulk-read selective guide',
  )
  const deslopRefPath = path.join(PUBLIC_SKILLS_DIR, 'deslop-please', 'references', 'upstream-full.md')
  assert.ok(fs.existsSync(deslopRefPath), 'Missing references/upstream-full.md for deslop-please')
  const deslopRefBytes = fs.readFileSync(deslopRefPath)
  assert.ok(deslopRefBytes.length > 1_000, 'Reference file for deslop-please expected non-trivial upstream README')
  assert.equal(
    createHash('sha256').update(deslopRefBytes).digest('hex'),
    deslopMeta.referenceSha256,
    'referenceSha256 mismatch for deslop-please',
  )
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
  assert.ok(scripted.length >= 3, `Expected >= 3 skills with bundled scripts, got ${scripted.length}`)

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
  assert.equal(exportedBranches.length, 5)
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
      scope: 'core-baseline',
      category: 'Core Baseline',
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
    '.agents/agents/test-runner.md',
    'docs/INIT.md',
    'docs/00-Index.md',
    'docs/srs/README.md',
    'docs/changes/README.md',
    'docs/plans/README.md',
    'docs/wiki/skills-index.md',
    '.agents/skills/_scripts/ensure-global-stack.ps1',
    '.agents/skills/_scripts/ensure-global-stack.sh',
    '.agents/skills/_scripts/route-skill.mjs',
    '.agents/skills/_scripts/scaffold-skill.mjs',
    '.agents/skills/manifest.json',
    '.agents/skills/branches/core-baseline.json',
    '.agents/skills/verbatim-check/SKILL.md',
    '.agents/skills/verbatim-check/references/upstream-full.md',
    '.agents/skills/verbatim-check/scripts/run.mjs',
  ]) {
    assert.ok(byPath.has(expected), `Missing generated file: ${expected}`)
  }
  assert.ok(!byPath.has('docs/Task-Board.base'), 'Desktop-only Task-Board.base must be omitted')
  assert.ok(!byPath.has('docs/Change-Log.base'), 'Desktop-only Change-Log.base must be omitted')
  assert.ok(!byPath.has('docs/architecture/system-topology.canvas'), 'Desktop-only .canvas must be omitted')
  assert.ok(!byPath.has('.agents/skills/_scripts/prune-plans.mjs'), 'prune-plans.mjs must be omitted')

  const agentsMd = byPath.get('AGENTS.md') ?? ''
  for (const needle of [
    'Step A',
    'Step B',
    'Step C',
    'without a hard cap',
    'conflicts_with',
    'karpathy-guidelines',
    'caveman',
    'Auto-Load on Planning',
    'deslop-please',
    'module-cycle',
    'field-leak',
    'shallow-module',
    'time-in-test',
    'Obsidian',
    'Superpowers',
    'angular-developer',
    'vercel-react-best-practices',
    'springboot-patterns',
    'springboot-security',
    'api-design',
    'hexagonal-architecture',
    'security-review',
    'java-springboot',
    'java-hibernate-jpa',
    'oracle-jpa-liquibase',
    'rules-<topic>',
    'Wiki & Rules Map',
    '.agents/skills/_scripts/route-skill.mjs',
    '.agents/skills/_scripts/scaffold-skill.mjs',
    'Adding Skills',
  ]) {
    assert.ok(agentsMd.includes(needle), `AGENTS.md missing "${needle}"`)
  }
  assert.ok(
    !agentsMd.includes('cloudflare-security-audit'),
    'AGENTS.md must not mention removed Cloudflare security audit skill',
  )

  assert.ok(!agentsMd.includes('at most **2–3'), 'AGENTS.md should not impose a hard 2-3 skill cap')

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

  // Agent-native Markdown Wiki Map integrity: every [[wikilink]] in docs/00-Index.md must resolve
  const indexDoc = byPath.get('docs/00-Index.md') ?? ''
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

  assert.ok(
    (byPath.get('docs/srs/README.md') ?? '').includes('Mơ hồ (hỏi BA)') &&
      (byPath.get('docs/srs/README.md') ?? '').includes('supersedes'),
    'docs/srs/README.md must include 4-state audit table and BA rule update supersedes workflow',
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
  for (const needle of [
    '## 4. Test Execution Policy',
    '.agents/agents/test-runner.md',
    'mvn -B test',
    'vitest run --reporter=dot',
    '2 lần sửa liên tiếp',
    'TDD Red',
  ]) {
    assert.ok(agentsMd.includes(needle), `AGENTS.md missing test policy "${needle}"`)
  }

  const testRunnerMd = byPath.get('.agents/agents/test-runner.md') ?? ''
  for (const needle of [
    'name: test-runner',
    'model: haiku',
    'tools: Bash, Read, Grep, Glob',
    'codegraph affected',
    'git diff --name-only',
    'KHÔNG nối',
    'target/surefire-reports/<FQCN_ExecutedClass>.txt',
    'Compile / Setup Error',
    'Caused by:',
    'Action needed',
  ]) {
    assert.ok(testRunnerMd.includes(needle), `test-runner.md missing "${needle}"`)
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
    selectedStacks: [],
    styleMode: 'none',
  })
  assert.equal(scoped.length, 16, 'Core-only export should include 4 baseline + 1 obsidian-md + 11 superpowers = 16 skills')
  assert.ok(!scoped.some((s) => s.profile === 'stack-specific'))

  const scopedFiles = generateStackFiles(
    {
      projectName: 'obsidian-sp-app',
      includeSystemPrompt: true,
      includeDocs: true,
      includeScripts: true,
      embedSkillFiles: true,
    },
    scoped,
  )
  const byPath = new Map(scopedFiles.map((f) => [f.path, f.content]))
  assert.ok(!byPath.has('.agents/skills/branches/frontend.json'), 'Empty frontend branch should be omitted')
  assert.ok(!byPath.has('.agents/skills/angular-developer/SKILL.md'), 'Unselected frontend stack must be omitted')

  const scopedIds = new Set(scoped.map((s) => s.slug))
  const spBranch = JSON.parse(byPath.get('.agents/skills/branches/superpowers.json') ?? '{}')
  for (const s of spBranch.skills ?? []) {
    for (const c of s.conflicts_with ?? []) {
      assert.ok(scopedIds.has(c), `Dangling conflict "${c}" in stack-scoped export for ${s.id}`)
    }
  }
})

test('co-located _scripts/route-skill.mjs and _scripts/scaffold-skill.mjs auto-detect parent vault and scaffold flat skills', () => {
  const coLocatedRoute = path.join(PUBLIC_SKILLS_DIR, '_scripts', 'route-skill.mjs')
  const runRoute = (...extra) =>
    JSON.parse(
      execFileSync(process.execPath, [coLocatedRoute, ...extra, '--json'], {
        cwd: os.tmpdir(),
        encoding: 'utf8',
      }),
    )

  const angularRoute = runRoute('--query', 'Build Angular standalone component with Signals and RxJS')
  assert.equal(angularRoute.selected_skills[0].id, 'angular-developer')
  assert.equal(angularRoute.selected_skills[0].path, 'angular-developer/SKILL.md')
  assert.ok(!angularRoute.selected_skills.some((s) => s.id.startsWith('vercel-')))
  assert.deepEqual(
    angularRoute.always_on.map((s) => s.id),
    ['karpathy-guidelines', 'caveman'],
    'Default always_on must include karpathy-guidelines + caveman',
  )

  const reactRoute = runRoute('--query', 'Fix React Next.js waterfall re-render and compound component props')
  const reactIds = reactRoute.selected_skills.map((s) => s.id)
  assert.ok(reactIds.includes('vercel-react-best-practices'))
  assert.ok(reactIds.includes('vercel-composition-patterns'))
  assert.ok(!reactIds.includes('angular-developer'))

  const feConflict = runRoute('--query', 'Build angular signals standalone and react nextjs waterfall bundle')
  assert.ok(
    feConflict.skipped_conflicts.length >= 1,
    'Expected angular-developer <-> React skills conflict enforcement',
  )

  const planConflict = runRoute('--query', 'subagents parallel multi-task exec-plan inline milestones')
  assert.ok(planConflict.skipped_conflicts.length >= 1, 'Expected executing-plans <-> subagent-driven-development conflict enforcement')

  const wikiRoute = runRoute('--query', 'Cập nhật wiki map, frontmatter và callout')
  assert.ok(
    wikiRoute.selected_skills.some((s) => s.id === 'obsidian-markdown'),
    'Wiki map query should route to obsidian-markdown',
  )

  const deslopEnRoute = runRoute(
    '--query',
    'Fix module-cycle, field-leak, and shallow-module errors from deslop-please',
  )
  assert.ok(
    deslopEnRoute.selected_skills.some((s) => s.id === 'deslop-please'),
    'deslop-please EN query should route to deslop-please',
  )

  const deslopViRoute = runRoute(
    '--query',
    'Chữa lỗi vòng lặp module và time-in-test bằng deslop-please',
  )
  assert.ok(
    deslopViRoute.selected_skills.some((s) => s.id === 'deslop-please'),
    'deslop-please VI query should route to deslop-please',
  )

  const specKitEnRoute = runRoute(
    '--query',
    'Use GitHub Spec Kit SDD constitution and spec-driven workflow',
  )
  assert.ok(
    specKitEnRoute.selected_skills.some((s) => s.id === 'spec-kit'),
    'spec-kit EN query should route to spec-kit',
  )

  const specKitViRoute = runRoute(
    '--query',
    'Phát triển dự án lớn theo đặc tả với Spec Kit',
  )
  assert.ok(
    specKitViRoute.selected_skills.some((s) => s.id === 'spec-kit'),
    'spec-kit VI query should route to spec-kit',
  )

  const planViRoute = runRoute('--query', 'Lập kế hoạch xây dựng module quản lý đơn hàng')
  const planViIds = planViRoute.selected_skills.map((s) => s.id)
  assert.ok(planViIds.includes('writing-plans'), 'VI plan query should select writing-plans')
  assert.ok(planViIds.includes('deslop-please'), 'VI plan query should auto-select deslop-please')

  const planEnRoute = runRoute('--query', 'Write an implementation plan for user billing service')
  const planEnIds = planEnRoute.selected_skills.map((s) => s.id)
  assert.ok(planEnIds.includes('writing-plans'), 'EN plan query should select writing-plans')
  assert.ok(planEnIds.includes('deslop-please'), 'EN plan query should auto-select deslop-please')

  const planMultiStackRoute = runRoute(
    '--query',
    'Create a plan for Spring Boot 3 Java 21 API with Hibernate and Oracle Liquibase',
  )
  const planMultiStackIds = planMultiStackRoute.selected_skills.map((s) => s.id)
  assert.ok(
    planMultiStackIds.includes('deslop-please'),
    `Multi-stack plan query should keep deslop-please above relativeFloor, got: ${planMultiStackIds.join(', ')}`,
  )

  // Uncapped routing by default vs explicit --max-skills cap
  const multiDomain = runRoute(
    '--query',
    'Obsidian wiki map callouts, React nextjs bundle waterfall, compound component react-props, and strict red-green TDD',
  )
  assert.ok(
    multiDomain.selected_skills.length > 3,
    `Expected > 3 skills for multi-domain query when uncapped, got ${multiDomain.selected_skills.length}`,
  )
  const cappedMulti = runRoute(
    '--query',
    'Obsidian wiki map callouts, React nextjs bundle waterfall, compound component react-props, and strict red-green TDD',
    '--max-skills',
    '2',
  )
  assert.equal(cappedMulti.selected_skills.length, 2, 'Explicit --max-skills 2 should still cap output')

  // Verify obsidian-markdown sits under branches/core-baseline.json with 0 dangling references/*.md links
  const baseBranch = JSON.parse(
    fs.readFileSync(path.join(PUBLIC_SKILLS_DIR, 'branches', 'core-baseline.json'), 'utf8'),
  )
  const baseBranchIds = new Set(baseBranch.skills.map((s) => s.id))
  assert.ok(baseBranchIds.has('obsidian-markdown'), 'Expected obsidian-markdown in branches/core-baseline.json')
  assert.ok(!baseBranchIds.has('obsidian-bases') && !baseBranchIds.has('json-canvas'))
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

  const removedSecurity = runRoute('--query', 'audit github actions workflow prompt injection')
  assert.equal(removedSecurity.selected_skills.length, 0, 'Removed CI security skills should not be matched')

  const outOfCatalog = runRoute('--query', 'Create Kubernetes Helm chart for Go gRPC protobuf service')
  assert.equal(outOfCatalog.selected_skills.length, 0, 'Unmatched stack should return 0 noise skills')

  const spTdd = runRoute('--query', 'Write strict red-green TDD unit tests and systematic-debugging root-cause')
  assert.ok(spTdd.selected_skills.some((s) => s.id === 'superpowers-tdd'))
  assert.ok(spTdd.selected_skills.some((s) => s.id === 'systematic-debugging'))

  // Plan execution auto-pick 1 of 2 based on task independence vs sequential coupling
  const parallelPlan = runRoute('--query', 'Thực thi kế hoạch các task độc lập chạy song song')
  assert.ok(parallelPlan.selected_skills.some((s) => s.id === 'subagent-driven-development'))
  assert.ok(!parallelPlan.selected_skills.some((s) => s.id === 'executing-plans'))

  const sequentialPlan = runRoute('--query', 'Thực thi kế hoạch tuần tự từng bước phụ thuộc nhau trong 1 phiên')
  assert.ok(sequentialPlan.selected_skills.some((s) => s.id === 'executing-plans'))
  assert.ok(!sequentialPlan.selected_skills.some((s) => s.id === 'subagent-driven-development'))

  // Regression guards: always_on never duplicated in selected_skills
  const surgicalRoute = runRoute('--query', 'refactor module with surgical diff and code review')
  assert.ok(surgicalRoute.always_on.some((s) => s.id === 'karpathy-guidelines'))
  assert.ok(
    !surgicalRoute.selected_skills.some((s) => s.id === 'karpathy-guidelines' || s.id === 'caveman'),
    'always_on skills must not be duplicated inside selected_skills',
  )

  // Verify 0 pre-seeded custom skills (replaced by upstream Java/Hibernate/Oracle static skills) + grouped stacks + Java/Angular/React presets
  assert.equal(SEEDED_CUSTOM_SKILLS.length, 0)
  const staticTriggers = new Set(STATIC_SKILLS_MANIFEST.flatMap((s) => s.triggers))
  for (const cs of SEEDED_CUSTOM_SKILLS) {
    assert.equal(cs.source, 'custom')
    assert.ok(Buffer.byteLength(cs.cachedSkillMd, 'utf8') <= 4_096, `${cs.slug} should stay <= 4KB`)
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
  const rootManifest = buildRootManifestJson(fullWithSeededCustom)
  assert.ok(Buffer.byteLength(rootManifest, 'utf8') <= 2_560, 'Root manifest must stay <= 2560B')
  for (const bf of buildBranchManifestFiles(fullWithSeededCustom)) {
    assert.ok(
      Buffer.byteLength(bf.content, 'utf8') <= 3_072,
      `${bf.path} must stay <= 3072B with custom skills, got ${Buffer.byteLength(bf.content, 'utf8')}B`,
    )
  }

  const javaAngularPreset = EXPORT_STACK_PRESETS.find((p) => p.id === 'java-angular')
  assert.ok(javaAngularPreset && Array.isArray(javaAngularPreset.stacks))
  const javaAngularExported = filterSkillsForExport(fullWithSeededCustom, {
    includeCore: true,
    includeCustom: true,
    selectedStacks: javaAngularPreset.stacks,
    styleMode: 'none',
  })
  const javaAngularSlugs = new Set(javaAngularExported.map((s) => s.slug))
  for (const expectedSlug of [
    'karpathy-guidelines',
    'caveman',
    'deslop-please',
    'obsidian-markdown',
    'angular-developer',
    'typescript-patterns',
    'springboot-patterns',
    'springboot-security',
    'api-design',
    'security-review',
    'java-springboot',
    'java-hibernate-jpa',
    'oracle-jpa-liquibase',
  ]) {
    assert.ok(javaAngularSlugs.has(expectedSlug), `Expected ${expectedSlug} in java-angular preset`)
  }
  assert.ok(!javaAngularSlugs.has('vercel-react-best-practices'))
  assert.ok(!javaAngularSlugs.has('vercel-composition-patterns'))
  assert.ok(!javaAngularSlugs.has('react-testing'))

  const javaReactPreset = EXPORT_STACK_PRESETS.find((p) => p.id === 'java-react')
  assert.ok(javaReactPreset && Array.isArray(javaReactPreset.stacks))
  const javaReactExported = filterSkillsForExport(fullWithSeededCustom, {
    includeCore: true,
    includeCustom: true,
    selectedStacks: javaReactPreset.stacks,
    styleMode: 'none',
  })
  const javaReactSlugs = new Set(javaReactExported.map((s) => s.slug))
  for (const expectedSlug of [
    'deslop-please',
    'vercel-react-best-practices',
    'vercel-composition-patterns',
    'react-testing',
    'typescript-patterns',
    'springboot-patterns',
    'security-review',
    'java-springboot',
    'java-hibernate-jpa',
    'oracle-jpa-liquibase',
  ]) {
    assert.ok(javaReactSlugs.has(expectedSlug), `Expected ${expectedSlug} in java-react preset`)
  }
  assert.ok(!javaReactSlugs.has('angular-developer'))

  const minimalPreset = EXPORT_STACK_PRESETS.find((p) => p.id === 'core-minimal')
  assert.ok(minimalPreset && Array.isArray(minimalPreset.stacks))
  const minimalExported = filterSkillsForExport(fullWithSeededCustom, {
    includeCore: true,
    includeCustom: true,
    selectedStacks: minimalPreset.stacks,
    styleMode: 'none',
  })
  const minimalSlugs = new Set(minimalExported.map((s) => s.slug))
  for (const excludedSlug of [
    'angular-developer',
    'vercel-react-best-practices',
    'vercel-composition-patterns',
    'java-springboot',
    'java-hibernate-jpa',
    'oracle-jpa-liquibase',
  ]) {
    assert.ok(!minimalSlugs.has(excludedSlug), `Did not expect ${excludedSlug} in minimal preset`)
  }

  // Write exported java-angular vault to temp dir and test route-skill.mjs on upstream Java/Hibernate/Oracle skills
  const tmpExportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'obsidian-custom-vault-'))
  try {
    const javaFiles = generateStackFiles(
      {
        projectName: 'java-angular-enterprise',
        includeSystemPrompt: true,
        includeDocs: false,
        includeScripts: true,
        embedSkillFiles: true,
      },
      javaAngularExported,
    )
    for (const f of javaFiles) {
      const target = path.join(tmpExportDir, ...f.path.split('/'))
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, f.content, 'utf8')
    }
    const exportedRouter = path.join(tmpExportDir, '.agents', 'skills', '_scripts', 'route-skill.mjs')
    const routeExported = (q) =>
      JSON.parse(
        execFileSync(process.execPath, [exportedRouter, '--query', q, '--json'], { encoding: 'utf8' }),
      ).selected_skills.map((s) => s.id)

    assert.ok(
      routeExported(
        'Xây API Spring Boot 3 Java 21 với Virtual Threads, ProblemDetail và Transactional Outbox',
      ).includes('java-springboot'),
    )
    assert.ok(
      routeExported('Chẩn đoán lỗi N+1 Hibernate 6 và EntityGraph khi tải JPA entity').includes(
        'java-hibernate-jpa',
      ),
    )
    assert.ok(
      routeExported('Viết Liquibase migration và Spring Data JPA trên Oracle DB với ojdbc').includes(
        'oracle-jpa-liquibase',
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

test('abstract conflict tree partitions vault into 5 layers + 2 forks and MWIS solver guarantees 0 conflicts', () => {
  const allVaultSkills = [
    ...STATIC_SKILLS_MANIFEST.map((s) => ({
      ...s,
      source: 'static',
      cachedSkillMd: `# ${s.name}\n`,
      defaultSelected: true,
    })),
    ...SEEDED_CUSTOM_SKILLS,
  ]

  // Raw full vault check: 5 abstract layers, 2 conflict forks (plan-exec + frontend-fw), 4 undirected conflict edges
  const rawTree = analyzeConflictTree(allVaultSkills, allVaultSkills, allVaultSkills)
  assert.equal(rawTree.layers.length, 5, 'Expected 5 abstract architectural layers')
  assert.equal(rawTree.forks.length, 2, 'Expected 2 conflict decision forks (plan-exec + frontend-fw)')
  assert.equal(rawTree.totalVaultConflictEdges, 4, 'Expected 4 undirected conflict edges in raw vault')
  assert.equal(rawTree.activeEdges.length, 4)
  assert.ok(!allVaultSkills.some((s) => s.slug === 'ponytail' || s.slug === 'ponytail-review'), 'Ponytail skills must be removed')
  const partitionedCount = rawTree.layers.reduce((sum, l) => sum + l.totalSkillCount, 0)
  assert.equal(partitionedCount, allVaultSkills.length, 'Every skill must appear in exactly 1 tree node')

  // Default Java + Angular zero-conflict preset -> 0 active conflicts
  const defaultPreset = EXPORT_STACK_PRESETS.find((p) => p.id === 'java-angular')
  assert.ok(defaultPreset && defaultPreset.zeroConflict === true)
  const defaultFilter = {
    includeCore: true,
    includeCustom: true,
    selectedStacks: defaultPreset.stacks,
    styleMode: 'none',
    autoZeroConflict: true,
  }
  const defaultCoarse = filterCoarseCandidateSkills(allVaultSkills, defaultFilter)
  assert.equal(listConflictEdges(defaultCoarse).length, 1, 'Coarse selection has 1 conflict edge (subagent vs executing-plans)')
  const defaultClean = filterSkillsForExport(allVaultSkills, defaultFilter)
  assert.equal(listConflictEdges(defaultClean).length, 0, 'Zero-conflict preset must have 0 conflicts')
  const defaultTree = analyzeConflictTree(allVaultSkills, defaultCoarse, defaultClean)
  assert.equal(defaultTree.activeEdges.length, 0)
  assert.equal(defaultTree.harmonyPercent, 100)
  for (const mustKeep of [
    'karpathy-guidelines',
    'caveman',
    'deslop-please',
    'obsidian-markdown',
    'subagent-driven-development',
    'angular-developer',
    'typescript-patterns',
    'springboot-patterns',
    'security-review',
    'java-springboot',
    'java-hibernate-jpa',
    'oracle-jpa-liquibase',
  ]) {
    assert.ok(defaultClean.some((s) => s.slug === mustKeep), `Expected ${mustKeep} in default preset`)
  }

  // Maximum Independent Set across entire vault (all stacks) -> 0 conflicts (drops executing-plans + 3 React skills)
  const allStackIds = STACK_GROUPS.flatMap((g) => g.stacks)
  const maxZeroClean = filterSkillsForExport(allVaultSkills, {
    includeCore: true,
    includeCustom: true,
    selectedStacks: allStackIds,
    styleMode: 'none',
    autoZeroConflict: true,
  })
  assert.equal(listConflictEdges(maxZeroClean).length, 0, 'Full 0-Conflict MWIS must have 0 edges')
  assert.equal(
    maxZeroClean.length,
    allVaultSkills.length - 4,
    'MWIS drops 1 plan-exec skill + 3 React skills (Angular weight 330 > React trio 300)',
  )

  // User preferredSlugs swaps executing-plans and React skills over subagent-driven-development + angular-developer cleanly
  const swapped = filterSkillsForExport(allVaultSkills, {
    includeCore: true,
    includeCustom: true,
    selectedStacks: allStackIds,
    styleMode: 'all',
    autoZeroConflict: true,
    preferredSlugs: [
      'executing-plans',
      'vercel-react-best-practices',
      'vercel-composition-patterns',
      'react-testing',
    ],
  })
  assert.equal(listConflictEdges(swapped).length, 0, 'Swapped MWIS preferences must keep 0 conflicts')
  const swappedSlugs = new Set(swapped.map((s) => s.slug))
  assert.ok(swappedSlugs.has('karpathy-guidelines') && swappedSlugs.has('caveman'))
  assert.ok(swappedSlugs.has('executing-plans') && !swappedSlugs.has('subagent-driven-development'))
  assert.ok(
    swappedSlugs.has('vercel-react-best-practices') &&
      swappedSlugs.has('vercel-composition-patterns') &&
      swappedSlugs.has('react-testing') &&
      !swappedSlugs.has('angular-developer'),
  )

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
  const spJson = JSON.parse(
    rawBranchFiles.find((f) => f.path === '.agents/skills/branches/superpowers.json')?.content ?? '{}',
  )
  const reqEntry = (spJson.skills ?? []).find((s) => s.id === 'requesting-code-review')
  assert.ok(
    (reqEntry?.conflicts_with ?? []).includes('strict-pr-gate'),
    'Exported branch JSON must symmetrize 1-way custom conflicts',
  )
})

test('local-tools.json manifest & ensure-global-stack -ValidateOnly work cleanly without Desktop-only files', () => {
  const generated = generateStackFiles(
    {
      projectName: 'local-tools-check',
      includeSystemPrompt: true,
      includeDocs: true,
      includeScripts: true,
      embedSkillFiles: true,
    },
    STATIC_SKILLS_MANIFEST.slice(0, 3).map((s) => ({ ...s, cachedSkillMd: '', defaultSelected: true })),
  )
  const byPath = new Map(generated.map((f) => [f.path, f.content]))
  assert.ok(!byPath.has('.agents/skills/_scripts/prune-plans.mjs'), 'prune-plans.mjs must be removed')
  assert.ok(
    byPath.get('AGENTS.md')?.includes('docs/srs/'),
    'AGENTS.md must document on-demand docs/srs/ lookup without static index',
  )
  assert.ok(
    byPath.get('AGENTS.md')?.includes('.agents/local-tools.json') &&
      byPath.get('AGENTS.md')?.includes('blast radius') &&
      byPath.get('AGENTS.md')?.includes('codegraph init') &&
      byPath.get('AGENTS.md')?.includes('codegraph explore') &&
      byPath.get('AGENTS.md')?.includes('codegraph impact') &&
      byPath.get('AGENTS.md')?.includes('codegraph sync --quiet') &&
      byPath.get('AGENTS.md')?.includes('codegraph index --force') &&
      !byPath.get('AGENTS.md')?.includes('Re-run `codegraph init`') &&
      byPath.get('AGENTS.md')?.includes('rtk git diff') &&
      byPath.get('AGENTS.md')?.includes('markitdown <file>'),
    'AGENTS.md must include local-tools.json and explicit trigger + auto re-index rules for codegraph, rtk, and markitdown',
  )
  assert.ok(
    byPath.get('docs/INIT.md')?.includes('.agents/local-tools.json') &&
      byPath.get('docs/INIT.md')?.includes('.gitignore') &&
      byPath.get('docs/INIT.md')?.includes('@colbymchenry/codegraph') &&
      byPath.get('docs/INIT.md')?.includes('codegraph sync --quiet') &&
      byPath.get('docs/INIT.md')?.includes('post-commit') &&
      byPath.get('docs/INIT.md')?.includes('.codegraph/') &&
      byPath.get('docs/INIT.md')?.includes('deslop-please'),
    'docs/INIT.md must document .agents/local-tools.json, npm install, CodeGraph auto-sync hooks, and deslop-please',
  )
  const psContent = byPath.get('.agents/skills/_scripts/ensure-global-stack.ps1') ?? ''
  const shContent = byPath.get('.agents/skills/_scripts/ensure-global-stack.sh') ?? ''
  assert.ok(
    psContent.includes('Write-LocalToolsManifest') &&
      psContent.includes('[ValidateSet("init", "update", "validate")]') &&
      psContent.includes('@colbymchenry/codegraph') &&
      !psContent.includes('Ensure-CargoRepo -BinName "codegraph"') &&
      psContent.includes('Sync-CodegraphIndex') &&
      psContent.includes('Install-CodegraphGitHooks') &&
      psContent.includes('SkipCodegraphIndex') &&
      psContent.includes('auto_sync_hooks') &&
      psContent.includes('deslop-please') &&
      psContent.includes('deslop_please') &&
      shContent.includes('write_local_tools_manifest') &&
      shContent.includes('--update') &&
      shContent.includes('@colbymchenry/codegraph') &&
      !shContent.includes('ensure_cargo_repo "codegraph"') &&
      shContent.includes('sync_codegraph_index') &&
      shContent.includes('install_codegraph_git_hooks') &&
      shContent.includes('--skip-codegraph') &&
      shContent.includes('auto_sync_hooks') &&
      shContent.includes('deslop-please') &&
      shContent.includes('deslop_please'),
    'Both ensure-global-stack scripts must support init/update/validate, npm codegraph install, auto-sync hooks, deslop-please, and skip flags',
  )

  // Verify exportMode: 'update' preserves project docs/wiki/*, docs/00-Index.md, docs/srs/*, docs/changes/*, docs/plans/*
  const updateFiles = generateStackFiles(
    {
      projectName: 'existing-project',
      exportMode: 'update',
      includeSystemPrompt: true,
      includeDocs: true,
      includeScripts: true,
      embedSkillFiles: true,
    },
    STATIC_SKILLS_MANIFEST.slice(0, 3).map((s) => ({ ...s, cachedSkillMd: '', defaultSelected: true })),
  )
  const updatePaths = new Set(updateFiles.map((f) => f.path))
  assert.ok(
    updatePaths.has('AGENTS.md') &&
      updatePaths.has('.agents/agents/test-runner.md') &&
      updatePaths.has('docs/INIT.md') &&
      updatePaths.has('docs/wiki/skills-index.md'),
  )
  assert.ok(updatePaths.has('.agents/skills/manifest.json'))
  for (const preserved of [
    'docs/00-Index.md',
    'docs/wiki/architecture.md',
    'docs/wiki/conventions.md',
    'docs/wiki/runbook.md',
    'docs/wiki/adr-log.md',
    'docs/srs/README.md',
    'docs/changes/README.md',
    'docs/plans/README.md',
  ]) {
    assert.ok(!updatePaths.has(preserved), `Update mode must NOT overwrite existing ${preserved}`)
  }

  if (process.platform === 'win32') {
    const psTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'local-tools-ps-'))
    try {
      for (const f of generated) {
        const dest = path.join(psTmp, ...f.path.split('/'))
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        fs.writeFileSync(dest, f.content, 'utf8')
      }
      fs.mkdirSync(path.join(psTmp, '.codegraph'), { recursive: true })
      const psScript = path.join(psTmp, '.agents', 'skills', '_scripts', 'ensure-global-stack.ps1')
      execFileSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psScript, '-ValidateOnly'],
        { encoding: 'utf8' },
      )
      const localToolsPath = path.join(psTmp, '.agents', 'local-tools.json')
      assert.ok(fs.existsSync(localToolsPath), 'ensure-global-stack.ps1 -ValidateOnly must write .agents/local-tools.json')
      const localTools = JSON.parse(fs.readFileSync(localToolsPath, 'utf8').replace(/^\uFEFF/, ''))
      assert.equal(localTools.codegraph?.indexed, true)
      assert.equal(localTools.codegraph?.auto_sync_hooks, false)
      assert.ok(!fs.existsSync(path.join(psTmp, '.git', 'hooks')), '-ValidateOnly must stay side-effect-free and not create .git/hooks')
      assert.equal(typeof localTools.codegraph?.installed, 'boolean')
      assert.equal(typeof localTools.rtk?.installed, 'boolean')
      assert.equal(typeof localTools.deslop_please?.installed, 'boolean')
      assert.equal(typeof localTools.markitdown?.installed, 'boolean')

      fs.mkdirSync(path.join(psTmp, '.git', 'hooks'), { recursive: true })
      fs.writeFileSync(
        path.join(psTmp, '.git', 'hooks', 'post-commit'),
        '#!/bin/sh\ncodegraph sync --quiet\n',
        'utf8',
      )
      execFileSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psScript, '-ValidateOnly'],
        { encoding: 'utf8' },
      )
      const localToolsWithHooks = JSON.parse(fs.readFileSync(localToolsPath, 'utf8').replace(/^\uFEFF/, ''))
      assert.equal(localToolsWithHooks.codegraph?.auto_sync_hooks, true)
    } finally {
      fs.rmSync(psTmp, { recursive: true, force: true })
    }
  }
})

test('ECC subagents are removed and route-skill.mjs deterministically routes ECC skills only', () => {
  const agentsDir = path.join(PUBLIC_SKILLS_DIR, 'agents')
  assert.ok(!fs.existsSync(agentsDir), 'public/skills/agents must not exist after removing subagents')

  const coLocatedRoute = path.join(PUBLIC_SKILLS_DIR, '_scripts', 'route-skill.mjs')
  const runRoute = (...extra) =>
    JSON.parse(
      execFileSync(process.execPath, [coLocatedRoute, ...extra, '--json'], {
        cwd: os.tmpdir(),
        encoding: 'utf8',
      }),
    )

  const springAuth = runRoute('--query', 'Review Spring Security JWT auth controller')
  assert.equal(springAuth.recommended_subagents, undefined)
  assert.equal(springAuth.dispatch_plan, undefined)
  assert.ok(springAuth.selected_skills.some((s) => s.id === 'springboot-security'))
  assert.ok(springAuth.selected_skills.some((s) => s.id === 'security-review'))

  const archDesign = runRoute('--query', 'Design hexagonal ports and adapters REST API OpenAPI contract')
  assert.equal(archDesign.recommended_subagents, undefined)
  assert.ok(archDesign.selected_skills.some((s) => s.id === 'hexagonal-architecture'))
  assert.ok(archDesign.selected_skills.some((s) => s.id === 'api-design'))
  assert.ok(archDesign.selected_skills.some((s) => s.id === 'contract-first'))

  const reactTs = runRoute('--query', 'Write React Testing Library Vitest tests with TypeScript patterns')
  assert.equal(reactTs.recommended_subagents, undefined)
  assert.ok(reactTs.selected_skills.some((s) => s.id === 'react-testing'))
  assert.ok(reactTs.selected_skills.some((s) => s.id === 'typescript-patterns'))
})

test('FE-only presets and split-fe-be export layout generate independent frontend/ and backend/ vaults', () => {
  const fullStaticSkills = STATIC_SKILLS_MANIFEST.map((s) => ({
    ...s,
    source: 'static',
    cachedSkillMd: `# ${s.name}\n`,
    defaultSelected: true,
  }))

  const angularPreset = EXPORT_STACK_PRESETS.find((p) => p.id === 'angular-only')
  const reactPreset = EXPORT_STACK_PRESETS.find((p) => p.id === 'react-only')
  assert.ok(angularPreset && reactPreset, 'angular-only and react-only presets must exist')

  const angularExported = filterSkillsForExport(fullStaticSkills, {
    includeCore: true,
    includeCustom: true,
    selectedStacks: angularPreset.stacks,
    excludedSlugs: angularPreset.excludedSlugs,
    styleMode: 'none',
    autoZeroConflict: true,
  })
  assert.equal(listConflictEdges(angularExported).length, 0)
  const angularSlugs = new Set(angularExported.map((s) => s.slug))
  assert.ok(angularSlugs.has('angular-developer'))
  assert.ok(angularSlugs.has('typescript-patterns'))
  assert.ok(angularSlugs.has('contract-first'))
  assert.ok(angularSlugs.has('security-review'))
  assert.ok(!angularSlugs.has('api-design'))
  assert.ok(!angularSlugs.has('hexagonal-architecture'))
  assert.ok(!angularSlugs.has('java-springboot'))
  assert.ok(!angularSlugs.has('oracle-jpa-liquibase'))
  assert.ok(!angularSlugs.has('springboot-patterns'))

  const reactExported = filterSkillsForExport(fullStaticSkills, {
    includeCore: true,
    includeCustom: true,
    selectedStacks: reactPreset.stacks,
    excludedSlugs: reactPreset.excludedSlugs,
    styleMode: 'none',
    autoZeroConflict: true,
  })
  assert.equal(listConflictEdges(reactExported).length, 0)
  const reactSlugs = new Set(reactExported.map((s) => s.slug))
  assert.ok(reactSlugs.has('vercel-react-best-practices'))
  assert.ok(reactSlugs.has('react-testing'))
  assert.ok(reactSlugs.has('typescript-patterns'))
  assert.ok(reactSlugs.has('contract-first'))
  assert.ok(reactSlugs.has('security-review'))
  assert.ok(!reactSlugs.has('api-design'))
  assert.ok(!reactSlugs.has('hexagonal-architecture'))
  assert.ok(!reactSlugs.has('java-springboot'))
  assert.ok(!reactSlugs.has('oracle-jpa-liquibase'))
  assert.ok(!reactSlugs.has('springboot-patterns'))

  const javaAngularPreset = EXPORT_STACK_PRESETS.find((p) => p.id === 'java-angular')
  const javaAngularExported = filterSkillsForExport(fullStaticSkills, {
    includeCore: true,
    includeCustom: true,
    selectedStacks: javaAngularPreset.stacks,
    styleMode: 'none',
    autoZeroConflict: true,
  })
  const partitioned = partitionSkillsForFeBe(javaAngularExported)
  assert.ok(partitioned.frontend.some((s) => s.slug === 'angular-developer'))
  assert.ok(partitioned.frontend.some((s) => s.slug === 'contract-first'))
  assert.ok(partitioned.frontend.some((s) => s.slug === 'security-review'))
  assert.ok(!partitioned.frontend.some((s) => s.slug === 'api-design'))
  assert.ok(!partitioned.frontend.some((s) => s.slug === 'hexagonal-architecture'))
  assert.ok(!partitioned.frontend.some((s) => s.slug === 'java-springboot'))
  assert.ok(partitioned.backend.some((s) => s.slug === 'java-springboot'))
  assert.ok(partitioned.backend.some((s) => s.slug === 'api-design'))
  assert.ok(partitioned.backend.some((s) => s.slug === 'hexagonal-architecture'))
  assert.ok(partitioned.backend.some((s) => s.slug === 'contract-first'))
  assert.ok(!partitioned.backend.some((s) => s.slug === 'angular-developer'))

  const splitFiles = generateStackFiles(
    {
      projectName: 'enterprise-app',
      exportLayout: 'split-fe-be',
      includeSystemPrompt: true,
      includeDocs: true,
      includeScripts: true,
      embedSkillFiles: true,
    },
    javaAngularExported,
  )
  assert.ok(
    splitFiles.length > 0 &&
      splitFiles.every((f) => f.path.startsWith('frontend/') || f.path.startsWith('backend/')),
    'All split-fe-be files must live under frontend/ or backend/',
  )

  const byPath = new Map(splitFiles.map((f) => [f.path, f.content]))
  const feAgentsMd = byPath.get('frontend/AGENTS.md') ?? ''
  const beAgentsMd = byPath.get('backend/AGENTS.md') ?? ''
  assert.ok(feAgentsMd.includes('(Frontend)') && feAgentsMd.includes('angular-developer'))
  assert.ok(feAgentsMd.includes('deslop-please --lang ts'))
  assert.ok(feAgentsMd.includes('contract-first') && feAgentsMd.includes('security-review'))
  assert.ok(
    !feAgentsMd.includes('Backend Java & Oracle Stack') &&
      !feAgentsMd.includes('api-design') &&
      !feAgentsMd.includes('hexagonal-architecture'),
  )
  assert.ok(beAgentsMd.includes('(Backend)') && beAgentsMd.includes('java-springboot'))
  assert.ok(beAgentsMd.includes('deslop-please --lang java'))
  assert.ok(beAgentsMd.includes('api-design') && beAgentsMd.includes('hexagonal-architecture'))
  assert.ok(!beAgentsMd.includes('Frontend Stack'))

  const feRunnerMd = byPath.get('frontend/.agents/agents/test-runner.md') ?? ''
  const beRunnerMd = byPath.get('backend/.agents/agents/test-runner.md') ?? ''
  assert.ok(feAgentsMd.includes('vitest run --reporter=dot') && !feAgentsMd.includes('mvn -B test'))
  assert.ok(
    feRunnerMd.includes('vitest run --reporter=dot') &&
      feRunnerMd.includes('jest --watchAll=false') &&
      feRunnerMd.includes('ng test --watch=false') &&
      !feRunnerMd.includes('mvn -B test') &&
      !feRunnerMd.includes('target/surefire-reports/'),
    'frontend test-runner.md must include FE runners and omit Maven/Surefire rules',
  )
  assert.ok(beAgentsMd.includes('mvn -B test') && !beAgentsMd.includes('vitest run --reporter=dot'))
  assert.ok(
    beRunnerMd.includes('mvn -B test') &&
      beRunnerMd.includes('target/surefire-reports/<FQCN_ExecutedClass>.txt') &&
      !beRunnerMd.includes('vitest') &&
      !beRunnerMd.includes('jest') &&
      !beRunnerMd.includes('ng test'),
    'backend test-runner.md must include Maven/Surefire rules and omit FE runners',
  )

  const feRootRaw = byPath.get('frontend/.agents/skills/manifest.json') ?? ''
  const beRootRaw = byPath.get('backend/.agents/skills/manifest.json') ?? ''
  assert.ok(Buffer.byteLength(feRootRaw, 'utf8') <= 2_560)
  assert.ok(Buffer.byteLength(beRootRaw, 'utf8') <= 2_560)
  const feRoot = JSON.parse(feRootRaw)
  const beRoot = JSON.parse(beRootRaw)
  assert.ok(feRoot.branches.some((b) => b.id === 'frontend'))
  assert.ok(!feRoot.branches.some((b) => b.id === 'backend-java'))
  assert.ok(beRoot.branches.some((b) => b.id === 'backend-java'))
  assert.ok(!beRoot.branches.some((b) => b.id === 'frontend'))

  const feArchBranch = JSON.parse(byPath.get('frontend/.agents/skills/branches/arch-security.json') ?? '{}')
  const beArchBranch = JSON.parse(byPath.get('backend/.agents/skills/branches/arch-security.json') ?? '{}')
  assert.deepEqual(
    feArchBranch.skills.map((s) => s.id),
    ['contract-first', 'security-review'],
  )
  assert.deepEqual(
    beArchBranch.skills.map((s) => s.id),
    ['api-design', 'hexagonal-architecture', 'contract-first', 'security-review'],
  )

  assert.ok(byPath.has('frontend/.agents/skills/angular-developer/SKILL.md'))
  assert.ok(!byPath.has('frontend/.agents/skills/api-design/SKILL.md'))
  assert.ok(!byPath.has('frontend/.agents/skills/hexagonal-architecture/SKILL.md'))
  assert.ok(!byPath.has('frontend/.agents/skills/java-springboot/SKILL.md'))
  assert.ok(byPath.has('backend/.agents/skills/api-design/SKILL.md'))
  assert.ok(byPath.has('backend/.agents/skills/hexagonal-architecture/SKILL.md'))
  assert.ok(byPath.has('backend/.agents/skills/java-springboot/SKILL.md'))
  assert.ok(byPath.has('backend/.agents/skills/java-hibernate-jpa/SKILL.md'))
  assert.ok(byPath.has('backend/.agents/skills/oracle-jpa-liquibase/SKILL.md'))
  assert.ok(!byPath.has('backend/.agents/skills/angular-developer/SKILL.md'))

  for (const sharedPath of [
    '.agents/skills/karpathy-guidelines/SKILL.md',
    '.agents/skills/caveman/SKILL.md',
    '.agents/skills/deslop-please/SKILL.md',
    '.agents/skills/obsidian-markdown/SKILL.md',
    '.agents/skills/contract-first/SKILL.md',
    '.agents/skills/security-review/SKILL.md',
    'docs/00-Index.md',
    '.agents/skills/_scripts/route-skill.mjs',
  ]) {
    assert.ok(byPath.has(`frontend/${sharedPath}`), `Missing frontend/${sharedPath}`)
    assert.ok(byPath.has(`backend/${sharedPath}`), `Missing backend/${sharedPath}`)
  }

  const tmpSplitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'split-fe-be-vault-'))
  try {
    for (const f of splitFiles) {
      const target = path.join(tmpSplitDir, ...f.path.split('/'))
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, f.content, 'utf8')
    }
    const feRouter = path.join(tmpSplitDir, 'frontend', '.agents', 'skills', '_scripts', 'route-skill.mjs')
    const beRouter = path.join(tmpSplitDir, 'backend', '.agents', 'skills', '_scripts', 'route-skill.mjs')
    const feRouted = JSON.parse(
      execFileSync(process.execPath, [feRouter, '--query', 'Angular Signals OnPush', '--json'], {
        encoding: 'utf8',
      }),
    ).selected_skills.map((s) => s.id)
    assert.ok(feRouted.includes('angular-developer'))
    assert.ok(!feRouted.includes('java-springboot') && !feRouted.includes('oracle-jpa-liquibase'))

    const beRouted = JSON.parse(
      execFileSync(
        process.execPath,
        [beRouter, '--query', 'Oracle Liquibase Hibernate N+1', '--json'],
        { encoding: 'utf8' },
      ),
    ).selected_skills.map((s) => s.id)
    assert.ok(beRouted.includes('oracle-jpa-liquibase'))
    assert.ok(beRouted.includes('java-hibernate-jpa'))
    assert.ok(!beRouted.includes('angular-developer'))
  } finally {
    fs.rmSync(tmpSplitDir, { recursive: true, force: true })
  }
})
