#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const ALLOWED_SCOPES = new Set([
  'workflow',
  'engineering',
  'architecture-perf',
  'review-security',
  'frontend',
  'ui-design',
  'backend-cloud',
  'testing-tools',
  'security-ops',
  'ai-docs',
  'custom',
])

const RESERVED_DIRS = new Set(['branches', '_scripts'])
const ALLOWED_PROFILES = new Set(['core', 'stack-specific', 'optional-style'])
const ALLOWED_SCRIPTS = new Set(['none', 'node', 'python', 'bash'])

function printHelp() {
  console.log(`Usage: node .agents/skills/_scripts/scaffold-skill.mjs --slug <kebab-case> [options]

Scaffold a new flat Agent Skill (<root>/<slug>/{SKILL.md, scripts/}) compliant with agentskills.io + 2-Tier Tree.

Options:
  --slug <slug>          Required kebab-case slug (1-64 chars, no "--")
  --scope <scope>        Logical branch in branches/<scope>.json (default: custom). Allowed: ${Array.from(ALLOWED_SCOPES).join(', ')}
  --root <dir>           Vault root (auto-detects parent vault, .agents/skills, public/skills)
  --name <title>         Human display name (default: title-cased slug)
  --summary <text>       Concise summary <=100 chars (for branches/*.json)
  --profile <profile>    core | stack-specific | optional-style (default: stack-specific)
  --stack <stack>        Stack tag when profile=stack-specific (default: custom)
  --with-script <kind>   none | node | python | bash (default: node)
  --force                Overwrite existing skill directory
  --json                 Output machine-readable JSON
  -h, --help             Show this help message
`)
}

function validateSlug(raw) {
  const slug = String(raw ?? '').trim().toLowerCase()
  if (
    !slug ||
    slug.length > 64 ||
    RESERVED_DIRS.has(slug) ||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug) ||
    slug.includes('--')
  ) {
    throw new Error(`Invalid --slug "${raw}". Use lowercase kebab-case (a-z, 0-9, single hyphens), 1-64 chars.`)
  }
  return slug
}

function resolveRoot(explicitRoot) {
  if (explicitRoot) return path.resolve(explicitRoot)
  const parentDir = path.resolve(__dirname, '..')
  if (fs.existsSync(path.join(parentDir, 'manifest.json'))) return parentDir
  if (fs.existsSync(path.resolve('.agents', 'skills'))) return path.resolve('.agents', 'skills')
  return path.resolve('public', 'skills')
}

function toTitle(slug) {
  return slug
    .split('-')
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(' ')
}

function parseArgs(argv) {
  const args = {
    slug: '',
    scope: 'custom',
    root: '',
    name: '',
    summary: '',
    profile: 'stack-specific',
    stack: 'custom',
    withScript: 'node',
    force: false,
    json: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '-h' || flag === '--help') args.help = true
    else if (flag === '--force') args.force = true
    else if (flag === '--json') args.json = true
    else if (flag === '--slug') args.slug = argv[++i] ?? ''
    else if (flag === '--scope') args.scope = (argv[++i] ?? 'custom').trim().toLowerCase()
    else if (flag === '--root') args.root = argv[++i] ?? ''
    else if (flag === '--name') args.name = argv[++i] ?? ''
    else if (flag === '--summary') args.summary = argv[++i] ?? ''
    else if (flag === '--profile') args.profile = (argv[++i] ?? 'stack-specific').trim().toLowerCase()
    else if (flag === '--stack') args.stack = (argv[++i] ?? 'custom').trim().toLowerCase()
    else if (flag === '--with-script') args.withScript = (argv[++i] ?? 'node').trim().toLowerCase()
    else throw new Error(`Unknown option: ${flag}`)
  }
  return args
}

function renderScriptTemplate(kind, slug) {
  if (kind === 'node') {
    return {
      fileName: 'run.mjs',
      runCmd: `node scripts/run.mjs --target . --json`,
      content: `#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'

function printHelp() {
  console.log(\`Usage: node scripts/run.mjs --target <dir> [--json]

Non-interactive helper script for ${slug}.
\`)
}

const argv = process.argv.slice(2)
if (argv.includes('--help') || argv.includes('-h')) {
  printHelp()
  process.exit(0)
}

const targetIdx = argv.indexOf('--target')
const target = targetIdx >= 0 ? argv[targetIdx + 1] : ''
if (!target) {
  console.error('Error: --target <dir> is required. Run with --help for usage.')
  process.exit(1)
}

const absTarget = path.resolve(target)
if (!fs.existsSync(absTarget)) {
  console.error(\`Error: target not found: \${absTarget}\`)
  process.exit(2)
}

const result = { skill: '${slug}', target: absTarget, ok: true }
if (argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2))
} else {
  console.log(\`[ok] \${result.skill} checked \${result.target}\`)
}
`,
    }
  }

  if (kind === 'python') {
    return {
      fileName: 'run.py',
      runCmd: `uv run scripts/run.py --target . --json`,
      content: `# /// script
# requires-python = ">=3.10"
# dependencies = []
# ///
"""Non-interactive helper script for ${slug}."""

import argparse
import json
from pathlib import Path
import sys


def main() -> int:
    parser = argparse.ArgumentParser(description="Helper script for ${slug}")
    parser.add_argument("--target", required=True, help="Target file or directory")
    parser.add_argument("--json", action="store_true", help="Emit JSON output")
    args = parser.parse_args()

    target = Path(args.target).resolve()
    if not target.exists():
        print(f"Error: target not found: {target}", file=sys.stderr)
        return 2

    payload = {"skill": "${slug}", "target": str(target), "ok": True}
    if args.json:
        print(json.dumps(payload, indent=2))
    else:
        print(f"[ok] {payload['skill']} checked {payload['target']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
`,
    }
  }

  return {
    fileName: 'run.sh',
    runCmd: `bash scripts/run.sh --target .`,
    content: `#!/usr/bin/env bash
set -euo pipefail

if [[ "\${1:-}" == "--help" || "\${1:-}" == "-h" ]]; then
  echo "Usage: bash scripts/run.sh --target <path>"
  exit 0
fi

TARGET=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) TARGET="\${2:-}"; shift 2 ;;
    *) echo "Unknown flag: $1" >&2; exit 1 ;;
  esac
done

if [[ -z "$TARGET" || ! -e "$TARGET" ]]; then
  echo "Error: valid --target <path> is required. Run with --help for usage." >&2
  exit 1
fi

echo "[ok] ${slug} checked $TARGET"
`,
  }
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

  if (!args.slug) {
    console.error('Error: --slug <kebab-case> is required. Run with --help for usage.')
    process.exit(1)
  }

  const slug = validateSlug(args.slug)
  if (!ALLOWED_SCOPES.has(args.scope)) {
    console.error(`Error: invalid --scope "${args.scope}". Allowed: ${Array.from(ALLOWED_SCOPES).join(', ')}`)
    process.exit(1)
  }
  if (!ALLOWED_PROFILES.has(args.profile)) {
    console.error(`Error: invalid --profile "${args.profile}". Allowed: core, stack-specific, optional-style`)
    process.exit(1)
  }
  if (!ALLOWED_SCRIPTS.has(args.withScript)) {
    console.error(`Error: invalid --with-script "${args.withScript}". Allowed: none, node, python, bash`)
    process.exit(1)
  }

  const displayName = args.name.trim() || toTitle(slug)
  const rawSummary = args.summary.trim() || `Execute ${displayName} checklist and verification steps.`
  const summary = rawSummary.length <= 100 ? rawSummary : `${rawSummary.slice(0, 97).trimEnd()}...`

  const vaultRoot = resolveRoot(args.root)
  const skillDir = path.join(vaultRoot, slug)
  if (fs.existsSync(skillDir) && !args.force) {
    console.error(`Error: skill directory already exists at ${skillDir}. Pass --force to overwrite.`)
    process.exit(1)
  }

  fs.mkdirSync(skillDir, { recursive: true })
  const createdFiles = []

  let scriptMeta = null
  if (args.withScript !== 'none') {
    scriptMeta = renderScriptTemplate(args.withScript, slug)
    const scriptsDir = path.join(skillDir, 'scripts')
    fs.mkdirSync(scriptsDir, { recursive: true })
    const scriptPath = path.join(scriptsDir, scriptMeta.fileName)
    fs.writeFileSync(scriptPath, scriptMeta.content, 'utf8')
    createdFiles.push(path.relative(vaultRoot, scriptPath).replace(/\\/g, '/'))
  }

  const scriptSection = scriptMeta
    ? `\n## Available Scripts\n- \`scripts/${scriptMeta.fileName}\` — Run directly without reading source into context unless debugging:\n  \`\`\`bash\n  ${scriptMeta.runCmd}\n  \`\`\`\n`
    : ''

  const stackLine = args.profile === 'stack-specific' ? `stack: ${args.stack}\n` : ''
  const skillMd = `---
name: ${slug}
profile: ${args.profile}
${stackLine}description: ${summary} Use when tasks require ${displayName}.
---

# ${displayName}

## When to Use / Skip
- **Use:** ${summary}
- **Skip:** Tasks unrelated to ${args.profile === 'stack-specific' ? args.stack : args.scope}.
${scriptSection}
## Execution Checklist
1. Inspect target files before making edits.
2. Apply minimal, verifiable changes matching repository conventions.
3. Run verification checks and report exact command results.
`
  const skillMdPath = path.join(skillDir, 'SKILL.md')
  fs.writeFileSync(skillMdPath, skillMd, 'utf8')
  createdFiles.unshift(path.relative(vaultRoot, skillMdPath).replace(/\\/g, '/'))

  const branchEntry = {
    id: slug,
    name: displayName,
    path: `${slug}/SKILL.md`,
    profile: args.profile,
    ...(args.profile === 'stack-specific' ? { stack: args.stack } : {}),
    ...(scriptMeta ? { scripts_dir: `${slug}/scripts` } : {}),
    triggers: slug.split('-').slice(0, 3),
    conflicts_with: [],
    summary,
  }

  if (args.json) {
    console.log(JSON.stringify({ root: vaultRoot, branch: args.scope, files: createdFiles, branch_entry: branchEntry }, null, 2))
  } else {
    console.log(`Created flat skill at ${skillDir}:`)
    for (const f of createdFiles) console.log(`  - ${f}`)
    console.log(`\nAdd to branches/${args.scope}.json:`)
    console.log(`  ${JSON.stringify(branchEntry)}`)
  }
}

main()
