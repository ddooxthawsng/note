import type { RightTab } from './SkillsToolPage'
import { useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight, FileCode2,
  FileJson,
  FileText,
  Folder,
  FolderOpen
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { buildNestedTree, countTreeFiles, type TreeFolderNode } from './vaultTreeHelpers'
import {
  fetchStaticReferenceMarkdown,
  fetchStaticScriptFile,
  fetchStaticSkillMarkdown
} from './skillService'
import {
  generateStackFiles
} from './stackExporter'
import {
  type SkillItem, type StackExportLayout,
  type StackExportOptions
} from './types'

interface Options {
  options: StackExportOptions
  exportedSkills: SkillItem[]
  treeFilter: string
  skills: SkillItem[]
  setSkills: React.Dispatch<React.SetStateAction<SkillItem[]>>
  feBeSplit: { frontend: SkillItem[]; backend: SkillItem[]; }
  setActiveTab: React.Dispatch<React.SetStateAction<RightTab>>
  setOptions: React.Dispatch<React.SetStateAction<StackExportOptions>>
  openSkillContextMenu: (e: React.MouseEvent, skill: SkillItem) => void
}

export function useVaultPreview({
  options, exportedSkills, treeFilter, skills, setSkills, feBeSplit, setActiveTab,
  setOptions, openSkillContextMenu,
}: Options) {
  const [previewPath, setPreviewPath] = useState<string>('AGENTS.md')
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(
    () =>
      new Set([
        '',
        'docs',
        'docs/architecture',
        'docs/changes',
        'docs/plans',
        'docs/wiki',
        '.agents',
        '.agents/agents',
        '.agents/skills',
        '.agents/skills/_scripts',
        '.agents/skills/branches',
      ]),
  )
  const [loadingPreviewSlug, setLoadingPreviewSlug] = useState<string | null>(null)

  const generatedFiles = useMemo(
    () => generateStackFiles(options, exportedSkills),
    [options, exportedSkills],
  )

  const generatedPathsSet = useMemo(
    () => new Set(generatedFiles.map((f) => f.path)),
    [generatedFiles],
  )

  const filteredGeneratedFiles = useMemo(() => {
    const q = treeFilter.trim().toLowerCase()
    if (!q) return generatedFiles
    return generatedFiles.filter((f) => f.path.toLowerCase().includes(q))
  }, [generatedFiles, treeFilter])

  const fileTreeRoot = useMemo(
    () =>
      buildNestedTree(
        filteredGeneratedFiles,
        options.projectName.trim() || 'my-agent-project',
      ),
    [filteredGeneratedFiles, options.projectName],
  )

  const activePreviewFile = useMemo(
    () => generatedFiles.find((f) => f.path === previewPath) ?? generatedFiles[0] ?? null,
    [generatedFiles, previewPath],
  )

  const activePreviewMeta = useMemo(() => {
    if (!activePreviewFile) return null
    const match = activePreviewFile.path.match(
      /^(?:(?:frontend|backend)\/)?\.agents\/skills\/(?!branches\/|_scripts\/)([^/]+)\/(SKILL\.md|references\/upstream-full\.md|scripts\/(.+))$/,
    )
    if (!match) return null
    const skill = skills.find((s) => s.slug === match[1])
    if (!skill) return null
    return {
      isReference: match[2] === 'references/upstream-full.md',
      isScript: match[2].startsWith('scripts/'),
      isDistilledCore: match[2] === 'SKILL.md' && Boolean(skill.referenceStaticPath),
    }
  }, [activePreviewFile, skills])

  function toggleFolder(folderPath: string) {
    setExpandedFolders((prev) => {
      const next = new Set(prev)
      if (next.has(folderPath)) next.delete(folderPath)
      else next.add(folderPath)
      return next
    })
  }

  async function ensureSkillLoadedForPreview(targetPath: string) {
    setPreviewPath(targetPath)
    const match = targetPath.match(
      /^(?:(?:frontend|backend)\/)?\.agents\/skills\/(?!branches\/|_scripts\/)([^/]+)\/(SKILL\.md|references\/upstream-full\.md|scripts\/(.+))$/,
    )
    if (!match) return
    const slug = match[1]
    const kind = match[2]
    const scriptName = match[3]
    const skill = skills.find((s) => s.slug === slug)
    if (!skill) return

    if (kind.startsWith('scripts/') && scriptName) {
      if (skill.cachedScripts?.[scriptName] !== undefined) return
      const scMeta = skill.scripts?.find((sc) => sc.name === scriptName)
      if (!scMeta) return
      setLoadingPreviewSlug(slug)
      try {
        const body = await fetchStaticScriptFile(scMeta.staticPath)
        setSkills((prev) =>
          prev.map((s) =>
            s.slug === slug
              ? { ...s, cachedScripts: { ...(s.cachedScripts ?? {}), [scriptName]: body } }
              : s,
          ),
        )
      } finally {
        setLoadingPreviewSlug((curr) => (curr === slug ? null : curr))
      }
      return
    }

    if (kind === 'references/upstream-full.md') {
      if ((skill.cachedReferenceMd && skill.cachedReferenceMd.length > 0) || !skill.referenceStaticPath) {
        return
      }
      setLoadingPreviewSlug(slug)
      try {
        const refMd = await fetchStaticReferenceMarkdown(skill)
        if (refMd) {
          setSkills((prev) =>
            prev.map((s) => (s.slug === slug ? { ...s, cachedReferenceMd: refMd } : s)),
          )
        }
      } finally {
        setLoadingPreviewSlug((curr) => (curr === slug ? null : curr))
      }
      return
    }

    if (skill.cachedSkillMd.length > 0 || !skill.staticPath) return
    setLoadingPreviewSlug(slug)
    try {
      const md = await fetchStaticSkillMarkdown(skill)
      if (md) {
        setSkills((prev) =>
          prev.map((s) => (s.slug === slug ? { ...s, cachedSkillMd: md } : s)),
        )
      }
    } finally {
      setLoadingPreviewSlug((curr) => (curr === slug ? null : curr))
    }
  }

  function handleInspectSkillInFiles(skill: SkillItem, openReference = false) {
    const isSplit = (options.exportLayout ?? 'single') === 'split-fe-be'
    const inFe = feBeSplit.frontend.some((s) => s.slug === skill.slug)
    const inBe = feBeSplit.backend.some((s) => s.slug === skill.slug)
    const prefix = isSplit ? (inBe && !inFe ? 'backend/' : 'frontend/') : ''
    const targetPath = openReference
      ? `${prefix}.agents/skills/${skill.slug}/references/upstream-full.md`
      : `${prefix}.agents/skills/${skill.slug}/SKILL.md`
    setActiveTab('files')
    setExpandedFolders((prev) => {
      const next = new Set([
        ...prev,
        '',
        ...(prefix ? [prefix.slice(0, -1)] : []),
        `${prefix}.agents`,
        `${prefix}.agents/skills`,
        `${prefix}.agents/skills/${skill.slug}`,
      ])
      if (openReference) next.add(`${prefix}.agents/skills/${skill.slug}/references`)
      return next
    })
    void ensureSkillLoadedForPreview(targetPath)
  }

  function handleSelectExportLayout(layout: StackExportLayout) {
    setOptions((prev) => ({ ...prev, exportLayout: layout }))
    if (layout === 'split-fe-be') {
      setExpandedFolders((prev) =>
        new Set([
          ...prev,
          '',
          'frontend',
          'frontend/.agents',
          'frontend/.agents/skills',
          'frontend/.agents/skills/branches',
          'backend',
          'backend/.agents',
          'backend/.agents/skills',
          'backend/.agents/skills/branches',
        ]),
      )
      setPreviewPath('frontend/AGENTS.md')
    } else {
      setPreviewPath('AGENTS.md')
    }
  }

  function renderTreeNode(node: TreeFolderNode, depth = 0) {
    const isRoot = node.path === ''
    const isExpanded = treeFilter.trim().length > 0 || expandedFolders.has(node.path)
    const fileCount = countTreeFiles(node)
    const sortedChildren = Array.from(node.children.values()).sort((a, b) => {
      const rank = (name: string) => (name === '_scripts' ? 0 : name === 'branches' ? 1 : 2)
      const diff = rank(a.name) - rank(b.name)
      return diff !== 0 ? diff : a.name.localeCompare(b.name)
    })

    return (
      <div key={node.path || '__root__'}>
        <button
          type="button"
          onClick={() => toggleFolder(node.path)}
          style={{ paddingLeft: `${depth * 12 + 6}px` }}
          className="flex w-full items-center justify-between gap-1.5 rounded-lg py-1 pr-2 text-left text-xs font-medium text-ink transition hover:bg-panel"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            {isExpanded ? (
              <ChevronDown size={13} className="shrink-0 text-ink-muted" />
            ) : (
              <ChevronRight size={13} className="shrink-0 text-ink-muted" />
            )}
            {isExpanded ? (
              <FolderOpen size={13} className="shrink-0 text-amber-500" />
            ) : (
              <Folder size={13} className="shrink-0 text-amber-500" />
            )}
            <span className={cn('truncate font-mono', isRoot && 'font-semibold')}>
              {node.name}/
            </span>
          </span>
          <span className="shrink-0 rounded bg-active px-1.5 py-0.2 font-mono text-[10px] text-ink-muted">
            {fileCount}
          </span>
        </button>

        {isExpanded && (
          <div className="space-y-0.5">
            {sortedChildren.map((child) => renderTreeNode(child, depth + 1))}
            {node.files.map((file) => {
              const isActive = activePreviewFile?.path === file.fullPath
              const isScript =
                file.fullPath.includes('/_scripts/') || file.fullPath.includes('/scripts/')
              const isJson = file.fullPath.endsWith('.json') || file.fullPath.endsWith('.canvas')
              const skillMatch = file.fullPath.match(
                /^(?:(?:frontend|backend)\/)?\.agents\/skills\/(?!branches\/|_scripts\/)([^/]+)\//,
              )
              const matchedSkill = skillMatch
                ? skills.find((s) => s.slug === skillMatch[1])
                : undefined
              return (
                <button
                  key={file.fullPath}
                  type="button"
                  onClick={() => void ensureSkillLoadedForPreview(file.fullPath)}
                  onContextMenu={
                    matchedSkill ? (e) => openSkillContextMenu(e, matchedSkill) : undefined
                  }
                  style={{ paddingLeft: `${(depth + 1) * 12 + 20}px` }}
                  className={cn(
                    'flex w-full items-center gap-1.5 rounded-lg py-1 pr-2 text-left font-mono text-[11px] transition',
                    isActive
                      ? 'bg-active font-semibold text-ink'
                      : 'text-ink-body hover:bg-panel',
                  )}
                >
                  {isActive && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />}
                  {isScript ? (
                    <FileCode2 size={12} className="shrink-0" />
                  ) : isJson ? (
                    <FileJson size={12} className="shrink-0" />
                  ) : (
                    <FileText size={12} className="shrink-0" />
                  )}
                  <span className="truncate">{file.label}</span>
                </button>
              )
            })}
          </div>
        )}
      </div>
    )
  }

  return {
    generatedFiles, handleSelectExportLayout, activePreviewFile, handleInspectSkillInFiles,
    generatedPathsSet, ensureSkillLoadedForPreview, filteredGeneratedFiles, renderTreeNode,
    fileTreeRoot, activePreviewMeta, loadingPreviewSlug, setExpandedFolders,
  }
}
