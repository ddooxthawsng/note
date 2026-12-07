import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')

const MAX_MD_CHARS = 24_000
const TIMESTAMP_MS = 1765120000000

const FAMOUS_SKILLS = [
  {
    id: 'skill-mattpocock-tdd',
    slug: 'mattpocock-tdd',
    name: 'Matt Pocock: Real-World TDD',
    repoUrl: 'https://github.com/mattpocock/skills',
    skillMdUrl: 'https://raw.githubusercontent.com/mattpocock/skills/main/skills/engineering/tdd/SKILL.md',
    description:
      'Vertical-slice Test-Driven Development workflow from mattpocock/skills: Red-Green-Refactor without speculative boilerplate.',
    category: 'Engineering',
    tags: ['engineering', 'tdd', 'mattpocock', 'testing'],
    defaultSelected: false,
  },
  {
    id: 'skill-everything-claude-code',
    slug: 'everything-claude-code',
    name: 'Everything Claude Code (ECC)',
    repoUrl: 'https://github.com/affaan-m/ECC',
    skillMdUrl: 'https://raw.githubusercontent.com/affaan-m/ECC/main/skills/agentic-engineering/SKILL.md',
    description:
      'Agentic engineering harness from affaan-m/ECC covering eval-first execution, context budgeting, and security guardrails.',
    category: 'Engineering',
    tags: ['engineering', 'ecc', 'harness', 'agentic'],
    defaultSelected: false,
  },
  {
    id: 'skill-karpathy-guidelines',
    slug: 'karpathy-guidelines',
    name: 'Andrej Karpathy Coding Guidelines',
    repoUrl: 'https://github.com/multica-ai/andrej-karpathy-skills',
    skillMdUrl: 'https://raw.githubusercontent.com/multica-ai/andrej-karpathy-skills/main/skills/karpathy-guidelines/SKILL.md',
    description:
      'Behavioral guardrails derived from Andrej Karpathy observations on LLM coding pitfalls: think first, stay surgical, verify.',
    category: 'Engineering',
    tags: ['engineering', 'karpathy', 'code-quality', 'llm'],
    defaultSelected: false,
  },
  {
    id: 'skill-anthropic-frontend-design',
    slug: 'anthropic-frontend-design',
    name: 'Anthropic: Frontend Design',
    repoUrl: 'https://github.com/anthropics/skills',
    skillMdUrl: 'https://raw.githubusercontent.com/anthropics/skills/main/skills/frontend-design/SKILL.md',
    description:
      'Official Anthropic frontend-design skill for distinctive typography, bold visual hierarchy, and production-grade UI polish.',
    category: 'Design',
    tags: ['design', 'anthropic', 'frontend', 'ui'],
    defaultSelected: false,
  },
  {
    id: 'skill-impeccable-design',
    slug: 'impeccable-design',
    name: 'Impeccable Design Vocabulary',
    repoUrl: 'https://github.com/pbakaus/impeccable',
    skillMdUrl: 'https://raw.githubusercontent.com/pbakaus/impeccable/main/skill/SKILL.src.md',
    description:
      'Design vocabulary and anti-slop review directives from pbakaus/impeccable to steer agents toward deliberate visual craft.',
    category: 'Design',
    tags: ['design', 'anti-slop', 'ui-ux', 'polish'],
    defaultSelected: false,
  },
  {
    id: 'skill-composio-mcp-builder',
    slug: 'composio-mcp-builder',
    name: 'Composio: MCP Server Builder',
    repoUrl: 'https://github.com/ComposioHQ/awesome-claude-skills',
    skillMdUrl: 'https://raw.githubusercontent.com/ComposioHQ/awesome-claude-skills/master/mcp-builder/SKILL.md',
    description:
      'Guide for building reliable Model Context Protocol (MCP) servers, tool schemas, error handling, and agent evaluations.',
    category: 'AI & Agents',
    tags: ['ai-agents', 'mcp', 'composio', 'tools'],
    defaultSelected: false,
  },
  {
    id: 'skill-openai-skill-creator',
    slug: 'openai-skill-creator',
    name: 'OpenAI Codex: Skill Creator',
    repoUrl: 'https://github.com/openai/skills',
    skillMdUrl: 'https://raw.githubusercontent.com/openai/skills/main/skills/.system/skill-creator/SKILL.md',
    description:
      'Official OpenAI Codex system skill for authoring modular, progressive-disclosure SKILL.md packages and validation scripts.',
    category: 'AI & Agents',
    tags: ['ai-agents', 'openai', 'codex', 'skill-authoring'],
    defaultSelected: false,
  },
  {
    id: 'skill-vercel-react-best-practices',
    slug: 'vercel-react-best-practices',
    name: 'Vercel: React Best Practices',
    repoUrl: 'https://github.com/vercel-labs/agent-skills',
    skillMdUrl: 'https://raw.githubusercontent.com/vercel-labs/agent-skills/main/skills/react-best-practices/SKILL.md',
    description:
      'Vercel Engineering React & Next.js performance playbook: eliminating waterfalls, bundle splitting, and re-render hygiene.',
    category: 'Cloud & Framework',
    tags: ['react', 'nextjs', 'vercel', 'performance'],
    defaultSelected: false,
  },
  {
    id: 'skill-cloudflare-workers-best-practices',
    slug: 'cloudflare-workers-best-practices',
    name: 'Cloudflare: Workers Best Practices',
    repoUrl: 'https://github.com/cloudflare/skills',
    skillMdUrl: 'https://raw.githubusercontent.com/cloudflare/skills/main/skills/workers-best-practices/SKILL.md',
    description:
      'Official Cloudflare Workers production guidance covering bindings, D1/R2 patterns, streaming, security, and Wrangler config.',
    category: 'Cloud & Framework',
    tags: ['cloudflare', 'workers', 'd1', 'r2'],
    defaultSelected: false,
  },
  {
    id: 'skill-marketing-seo-audit',
    slug: 'marketing-seo-audit',
    name: 'Marketing Skills: Technical SEO Audit',
    repoUrl: 'https://github.com/coreyhaines31/marketingskills',
    skillMdUrl: 'https://raw.githubusercontent.com/coreyhaines31/marketingskills/main/skills/seo-audit/SKILL.md',
    description:
      'Structured technical & on-page SEO audit framework from coreyhaines31/marketingskills covering crawlability, indexing, and CWV.',
    category: 'Marketing',
    tags: ['marketing', 'seo', 'growth', 'cro'],
    defaultSelected: false,
  },
]

function sqlEscape(value) {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .replace(/'/g, "''")
}

function truncateClean(text, maxChars) {
  const cleaned = text.replace(/\u0000/g, '').trim()
  if (cleaned.length <= maxChars) return cleaned
  return `${cleaned.slice(0, maxChars)}\n\n<!-- Truncated to ${maxChars} chars for D1 statement safety -->`
}

async function fetchSkillMarkdown(entry) {
  const res = await fetch(entry.skillMdUrl, {
    headers: { 'User-Agent': 'tool-note-fetch-famous-skills' },
  })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${entry.skillMdUrl}`)
  }
  const raw = await res.text()
  if (!raw.trim()) {
    throw new Error(`Empty response from ${entry.skillMdUrl}`)
  }
  return truncateClean(raw, MAX_MD_CHARS)
}

async function main() {
  const fetched = []
  for (const item of FAMOUS_SKILLS) {
    const cachedSkillMd = await fetchSkillMarkdown(item)
    console.log(`Fetched ${item.slug} (${cachedSkillMd.length} chars)`)
    fetched.push({
      ...item,
      cachedSkillMd,
    })
  }

  const sqlStatements = [
    '-- Tool-Note D1 Migration (0006_seed_famous_skills.sql)',
    '-- Generated by scripts/fetch-famous-skills.mjs',
    '',
    '-- Normalize existing seeded skill categories to canonical 8 categories',
    "UPDATE skills SET category = 'Superpowers' WHERE LOWER(category) = 'superpowers';",
    "UPDATE skills SET category = 'Design' WHERE LOWER(category) = 'design';",
    "UPDATE skills SET category = 'Global Stack' WHERE id IN ('skill-caveman', 'skill-ponytail', 'skill-obsidian-skills') OR LOWER(category) IN ('communication', 'knowledge', 'global-stack', 'global_stack');",
    '',
  ]

  for (const skill of fetched) {
    const tagsJson = JSON.stringify(skill.tags)
    const stmt = `INSERT OR REPLACE INTO skills (id, slug, name, repo_url, skill_md_url, description, category, tags_json, cached_skill_md, default_selected, created_by, created_at, updated_at) VALUES ('${sqlEscape(skill.id)}', '${sqlEscape(skill.slug)}', '${sqlEscape(skill.name)}', '${sqlEscape(skill.repoUrl)}', '${sqlEscape(skill.skillMdUrl)}', '${sqlEscape(skill.description)}', '${sqlEscape(skill.category)}', '${sqlEscape(tagsJson)}', '${sqlEscape(skill.cachedSkillMd)}', ${skill.defaultSelected ? 1 : 0}, 'admin-ddooxthawsng', ${TIMESTAMP_MS}, ${TIMESTAMP_MS});`
    const byteLen = Buffer.byteLength(stmt, 'utf8')
    if (byteLen >= 90_000) {
      throw new Error(`SQL statement for ${skill.slug} exceeds 90KB (${byteLen} bytes)`)
    }
    sqlStatements.push(stmt)
  }

  const migrationPath = path.join(ROOT_DIR, 'cloudflare', 'migrations', '0006_seed_famous_skills.sql')
  fs.writeFileSync(migrationPath, `${sqlStatements.join('\n')}\n`, 'utf8')
  console.log(`Wrote ${migrationPath}`)

  const tsContent = `// Auto-generated by scripts/fetch-famous-skills.mjs — do not edit manually.
import type { SkillItem } from './types'

export const FAMOUS_SKILLS: SkillItem[] = ${JSON.stringify(fetched, null, 2)}
`
  const tsPath = path.join(ROOT_DIR, 'src', 'tools', 'skills', 'famousSkillsData.ts')
  fs.writeFileSync(tsPath, tsContent, 'utf8')
  console.log(`Wrote ${tsPath}`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
