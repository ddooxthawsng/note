import toast from 'react-hot-toast'
import {
  rustBuildZipBytes,
  rustGenerateAgentStack,
  rustSanitizeRelativePath,
} from '@/shared/wasm/rustCore'
import type { GeneratedStackFile, SkillItem, StackExportOptions } from './types'

interface FileSystemWritableFileStreamLike {
  write: (data: string | BufferSource | Blob) => Promise<void>
  close: () => Promise<void>
}

interface FileSystemFileHandleLike {
  createWritable: () => Promise<FileSystemWritableFileStreamLike>
}

interface FileSystemDirectoryHandleLike {
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<FileSystemDirectoryHandleLike>
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FileSystemFileHandleLike>
}

interface WindowWithDirectoryPicker extends Window {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandleLike>
}

/** Sanitize a relative export path, rejecting traversal, backslashes, drive letters, and leading slashes. */
export function sanitizeRelativePath(rawPath: string): string | null {
  const trimmed = rawPath.trim()
  if (!trimmed) return null

  try {
    const wasmSanitized = rustSanitizeRelativePath(trimmed)
    if (wasmSanitized !== null) {
      return wasmSanitized || null
    }
  } catch {
    return null
  }

  if (trimmed.startsWith('/') || trimmed.includes('\\') || trimmed.includes(':')) {
    return null
  }

  const segments = trimmed.split('/')
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return null
  }

  return segments.join('/')
}

export function sanitizeSlug(slug: string): string {
  const cleaned = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || 'custom-skill'
}

export function generateStackFiles(
  options: StackExportOptions,
  selectedSkills: SkillItem[],
): GeneratedStackFile[] {
  const projectName = options.projectName.trim() || 'my-project'

  try {
    const wasmFiles = rustGenerateAgentStack(
      JSON.stringify({
        projectName,
        includeSystemPrompt: options.includeSystemPrompt,
        includeDocs: options.includeDocs,
        includeScripts: options.includeScripts,
        embedSkillFiles: options.embedSkillFiles,
        skills: selectedSkills.map((s) => ({
          slug: sanitizeSlug(s.slug),
          name: s.name,
          repoUrl: s.repoUrl,
          skillMdUrl: s.skillMdUrl || undefined,
          description: s.description,
          category: s.category,
          cachedSkillMd: s.cachedSkillMd || undefined,
        })),
      }),
    )

    if (wasmFiles !== null && Array.isArray(wasmFiles) && wasmFiles.length > 0) {
      return wasmFiles.filter((f) => sanitizeRelativePath(f.path) !== null)
    }
  } catch {
    // Fallback to TypeScript template generator
  }

  const files: GeneratedStackFile[] = []
  const today = new Date().toISOString().slice(0, 10)
  const skillBulletList = selectedSkills.length
    ? selectedSkills
        .map((s) => `- \`${sanitizeSlug(s.slug)}\` (${s.category}) — ${s.description || s.repoUrl}`)
        .join('\n')
    : '- *(No skills selected)*'

  if (options.includeSystemPrompt) {
    files.push({
      path: 'SYSTEM_PROMPT.md',
      content: `# Global Agent Stack — ${projectName}

## 1. Core Operating Rules
- Read \`docs/00-Index.md\` before modifying code. Never re-initialize existing wiki conventions.
- Follow **Test-Driven / Verification-First** discipline: verify root causes, write focused tests for risky paths, and run build/tests before reporting completion.
- Keep diffs minimal, reuse existing utilities, and preserve trust-boundary validation.

## 2. Enabled Skills (${selectedSkills.length})
${skillBulletList}

## 3. Knowledge Base Layout
- \`docs/00-Index.md\` — Entrypoint & \`[[wikilinks]]\` map
- \`docs/wiki/\` — \`architecture.md\`, \`conventions.md\`, \`runbook.md\`, \`adr-log.md\`, \`tooling-and-setup.md\`
- \`.agents/skills/<slug>/SKILL.md\` — Embedded agent skills
`,
    })
  }

  if (options.includeDocs) {
    files.push(
      {
        path: 'docs/00-Index.md',
        content: `---
status: active
project: ${projectName}
updated: ${today}
---

# Project Index & Agent Rules (\`${projectName}\`)

## 1. Session Bootstrap Rule (Anti Re-Init)
- Read \`docs/00-Index.md\` first. Open only the \`[[wikilinks]]\` needed for the current task.
- Never overwrite existing agreements in \`docs/wiki/\` silently.

## 2. Enabled Agent Skills
${skillBulletList}

## 3. Wiki Map
- [[architecture]] — System boundaries, data flow, and external dependencies
- [[conventions]] — Naming, layering, code quality, and security guardrails
- [[runbook]] — Local dev, build, test, and deployment procedures
- [[adr-log]] — Architectural decisions and trade-offs
- [[tooling-and-setup]] — Agent stack bootstrap and skill installation
`,
      },
      {
        path: 'docs/wiki/architecture.md',
        content: `---
status: active
tags: [architecture]
updated: ${today}
---

# Architecture — ${projectName}

## Overview
Document core modules, runtime boundaries, and external services here.

## Data Flows
1. Client / UI -> Service / Store -> API / Storage
2. Trust boundaries validate auth, permissions, and input schemas server-side.
`,
      },
      {
        path: 'docs/wiki/conventions.md',
        content: `---
status: active
tags: [conventions, security]
updated: ${today}
---

# Conventions & Guardrails

- Keep modules focused and avoid speculative abstractions.
- Reuse existing helpers before introducing new utilities or dependencies.
- Validate paths, auth tokens, and file limits at every boundary.
- Add 1 focused test for risky branches, parsers, or security rules.
`,
      },
      {
        path: 'docs/wiki/runbook.md',
        content: `---
status: active
tags: [runbook]
updated: ${today}
---

# Runbook — ${projectName}

## Bootstrap Agent Stack
\`\`\`powershell
./scripts/ensure-global-stack.ps1
\`\`\`

\`\`\`bash
bash ./scripts/ensure-global-stack.sh
\`\`\`
`,
      },
      {
        path: 'docs/wiki/adr-log.md',
        content: `---
status: active
tags: [adr]
updated: ${today}
---

# ADR Log

## ADR-001: Adopt Agent Global Stack & Wiki v2
- **Status:** Accepted (${today})
- **Context:** Standardize agent instructions, knowledge base wikilinks, and reusable skills across projects.
`,
      },
      {
        path: 'docs/wiki/tooling-and-setup.md',
        content: `---
status: active
tags: [tooling, skills]
updated: ${today}
---

# Tooling & Skills Setup

## Selected Skills
${selectedSkills
  .map((s) => `- **${s.name}** (\`${sanitizeSlug(s.slug)}\`): ${s.repoUrl}`)
  .join('\n') || '- None'}
`,
      },
    )
  }

  if (options.includeScripts) {
    const repoUrls = Array.from(new Set(selectedSkills.map((s) => s.repoUrl).filter(Boolean)))
    const psList = repoUrls.map((u) => `  "${u.replace(/"/g, '')}"`).join('\n')
    const shList = repoUrls.map((u) => `  "${u.replace(/"/g, '')}"`).join('\n')

    files.push(
      {
        path: 'scripts/ensure-global-stack.ps1',
        content: `$ErrorActionPreference = "Stop"
Write-Host "Bootstrapping agent global stack for ${projectName}..."

$skillsDir = Join-Path $PSScriptRoot "..\\.agents\\skills"
New-Item -ItemType Directory -Force -Path $skillsDir | Out-Null

$skillRepos = @(
${psList}
)

Write-Host "Configured $($skillRepos.Count) skill source(s)."
Get-ChildItem -Path $skillsDir -Directory | ForEach-Object {
  Write-Host " - Skill ready: $($_.Name)"
}
`,
      },
      {
        path: 'scripts/ensure-global-stack.sh',
        content: `#!/usr/bin/env bash
set -euo pipefail

echo "Bootstrapping agent global stack for ${projectName}..."
SCRIPT_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
SKILLS_DIR="$SCRIPT_DIR/../.agents/skills"
mkdir -p "$SKILLS_DIR"

SKILL_REPOS=(
${shList}
)

echo "Configured \${#SKILL_REPOS[@]} skill source(s)."
for dir in "$SKILLS_DIR"/*/; do
  [ -d "$dir" ] && echo " - Skill ready: $(basename "$dir")"
done
`,
      },
    )
  }

  if (options.embedSkillFiles) {
    for (const skill of selectedSkills) {
      const slug = sanitizeSlug(skill.slug)
      const path = sanitizeRelativePath(`.agents/skills/${slug}/SKILL.md`)
      if (!path) continue
      const content =
        skill.cachedSkillMd.trim() ||
        `---\nname: ${slug}\ndescription: ${skill.description || skill.name}\n---\n\n# ${skill.name}\n\nSource: ${skill.repoUrl}\n`
      files.push({
        path,
        content: content.endsWith('\n') ? content : `${content}\n`,
      })
    }
  }

  return files
}

export function downloadStackZip(files: GeneratedStackFile[], zipName: string): boolean {
  if (files.length === 0) {
    toast.error('Không có file nào để đóng gói')
    return false
  }

  const sanitizedFiles = files
    .map((f) => {
      const cleanPath = sanitizeRelativePath(f.path)
      return cleanPath ? { path: cleanPath, content: f.content } : null
    })
    .filter((f): f is GeneratedStackFile => f !== null)

  let zipBytes: Uint8Array | null = null
  try {
    zipBytes = rustBuildZipBytes(JSON.stringify(sanitizedFiles))
  } catch {
    zipBytes = null
  }
  if (!zipBytes) {
    toast.error('Rust/WASM ZIP builder chưa sẵn sàng. Vui lòng tải lại trang hoặc dùng Export Folder.')
    return false
  }

  const safeZipBase = sanitizeSlug(zipName) || 'agent-stack'
  const fileName = safeZipBase.endsWith('.zip') ? safeZipBase : `${safeZipBase}-agent-stack.zip`
  const arrayCopy = new Uint8Array(zipBytes.length)
  arrayCopy.set(zipBytes)
  const blob = new Blob([arrayCopy], { type: 'application/zip' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  return true
}

export async function exportStackToDirectory(files: GeneratedStackFile[]): Promise<number> {
  if (files.length === 0) {
    throw new Error('Không có file nào để xuất')
  }

  const win = window as WindowWithDirectoryPicker
  if (typeof win.showDirectoryPicker !== 'function') {
    toast.error('Trình duyệt không hỗ trợ File System Access API. Hãy dùng nút Download .zip.')
    return 0
  }

  const rootHandle = await win.showDirectoryPicker({ mode: 'readwrite' })
  let written = 0

  for (const file of files) {
    const cleanPath = sanitizeRelativePath(file.path)
    if (!cleanPath) {
      throw new Error(`Đường dẫn không hợp lệ: ${file.path}`)
    }
    const parts = cleanPath.split('/')
    const fileName = parts.pop()
    if (!fileName) continue

    let dir = rootHandle
    for (const segment of parts) {
      dir = await dir.getDirectoryHandle(segment, { create: true })
    }

    const fileHandle = await dir.getFileHandle(fileName, { create: true })
    const writable = await fileHandle.createWritable()
    await writable.write(file.content)
    await writable.close()
    written += 1
  }

  return written
}
