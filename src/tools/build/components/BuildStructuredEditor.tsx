import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Eye,
  EyeOff,
  FolderGit2,
  FolderOpen,
  Home,
  Layers,
  Loader2,
  Minus,
  Monitor,
  Plus,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Variable,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { ApiError } from '@/shared/lib/apiClient'
import { cn } from '@/shared/utils/cn'
import { countWords, updateNote } from '@/tools/notes/services/noteService'
import type { Note } from '@/tools/notes/types/note'
import {
  incrementNumericString,
  sanitizeEnvKey,
} from '../buildNoteParser'
import {
  ENV_BADGE_COLORS,
  createEmptyProject,
  isVisibleOnHome,
  parseStructuredTemplateJson,
  renameSchemaVariable,
  resolveProjectConfigType,
  resolveProjectTabId,
  resolveSchemaTabs,
  serializeBuildTemplateSchema,
  type BuildConfigType,
  type BuildTemplateSchema,
  type EnvBadgeColor,
  type ProjectKind,
  type TemplateComboBuild,
  type TemplateEnvironment,
  type TemplateProject,
  type TemplateSetupItem,
  type TemplateTabConfig,
  type TemplateVariable,
} from '../buildTemplateSchema'
import {
  CONFIG_TYPE_META,
  CONFIG_TYPE_OPTIONS,
  ENV_COLOR_OPTIONS,
  ENV_COLOR_STYLES,
  PROJECT_KIND_BADGE,
  PROJECT_KIND_OPTIONS,
} from '../buildEnvColors'
import {
  buildProfilePathEnvEntries,
  resolveTargetCwd,
  type BuildMachineProfile,
} from '../localBuildAgentClient'

interface BuildStructuredEditorProps {
  note: Note
  schema: BuildTemplateSchema
  isStructured: boolean
  canEdit: boolean
  isOwner: boolean
  editorEmail: string | null
  allConfigs?: Array<{ id: string; title: string; isStructured: boolean; canDelete?: boolean }>
  activeHomeConfigId?: string
  profiles?: BuildMachineProfile[]
  activeProfile?: BuildMachineProfile
  onSelectProfile?: (profileId: string) => void
  onChangeWorkspaceRoot?: (root: string) => void
  onSavePathOverride?: (projectId: string, nextPath: string) => void
  onSelectConfig?: (id: string) => void
  onPinConfigToHome?: (id: string) => void
  onOpenCreateConfig?: () => void
  onSaved: (updated: Note) => void
  onConvertToStructured: (schema: BuildTemplateSchema) => Promise<void>
  onDelete?: () => void
  onDeleteConfig?: (id: string, title: string) => void
}

export default function BuildStructuredEditor({
  note,
  schema: initialSchema,
  isStructured,
  canEdit,
  isOwner,
  editorEmail,
  allConfigs = [],
  activeHomeConfigId,
  profiles = [],
  activeProfile,
  onSelectProfile,
  onChangeWorkspaceRoot,
  onSavePathOverride,
  onSelectConfig,
  onPinConfigToHome,
  onOpenCreateConfig,
  onSaved,
  onConvertToStructured,
  onDelete,
  onDeleteConfig,
}: BuildStructuredEditorProps) {
  const [title, setTitle] = useState(note.title || '')
  const [draft, setDraft] = useState<BuildTemplateSchema>(initialSchema)
  const [isDirty, setIsDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [converting, setConverting] = useState(false)
  const [jsonMode, setJsonMode] = useState(false)
  const [jsonText, setJsonText] = useState(() => serializeBuildTemplateSchema(initialSchema))

  const [addingEnv, setAddingEnv] = useState(false)
  const [newEnvId, setNewEnvId] = useState('')
  const [newEnvLabel, setNewEnvLabel] = useState('')
  const [newEnvColor, setNewEnvColor] = useState<EnvBadgeColor>('rose')

  const [addingTab, setAddingTab] = useState(false)
  const [newTabLabel, setNewTabLabel] = useState('')
  const [newTabConfigType, setNewTabConfigType] = useState<BuildConfigType>('docker-build')
  const [newTabColor, setNewTabColor] = useState<EnvBadgeColor>('sky')

  const [expandedProjectId, setExpandedProjectId] = useState<string | null>(
    initialSchema.projects[0]?.id ?? null,
  )
  const [activeProjectSubTab, setActiveProjectSubTab] = useState<Record<string, string>>({})
  const [setupOpen, setSetupOpen] = useState(false)

  const [addingVar, setAddingVar] = useState(false)
  const [newVarKey, setNewVarKey] = useState('')
  const [newVarValue, setNewVarValue] = useState('')
  const [newVarNumeric, setNewVarNumeric] = useState(false)

  const [editorTabFilter, setEditorTabFilter] = useState<string>('all')
  const [editorGroupFilter, setEditorGroupFilter] = useState<string>('ALL')
  const [editorSearch, setEditorSearch] = useState('')
  const [advancedProjectMeta, setAdvancedProjectMeta] = useState<Record<string, boolean>>({})
  const [varScopeMode, setVarScopeMode] = useState<'active' | 'all'>('all')
  const [varSearch, setVarSearch] = useState('')

  useEffect(() => {
    setTitle(note.title || '')
    setDraft(initialSchema)
    setJsonText(serializeBuildTemplateSchema(initialSchema))
    setIsDirty(false)
    setExpandedProjectId((prev) =>
      prev && initialSchema.projects.some((p) => p.id === prev)
        ? prev
        : initialSchema.projects[0]?.id ?? null,
    )
    // Only reset draft when switching template note or when clean server update lands
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.id, note.updatedAt])

  function mutateSchema(updater: (prev: BuildTemplateSchema) => BuildTemplateSchema) {
    setDraft((prev) => {
      const next = updater(prev)
      if (jsonMode) setJsonText(serializeBuildTemplateSchema(next))
      return next
    })
    setIsDirty(true)
  }

  async function handleSave() {
    if (!canEdit || !isStructured) return
    let nextSchema = draft
    if (jsonMode) {
      const parsed = parseStructuredTemplateJson(jsonText)
      if (!parsed) {
        toast.error('JSON không hợp lệ — kiểm tra lại schemaVersion: 1 và projects.')
        return
      }
      nextSchema = parsed
      setDraft(parsed)
    }
    const content = serializeBuildTemplateSchema(nextSchema)
    setSaving(true)
    try {
      const saved = await updateNote(
        note.id,
        {
          title: title.trim() || 'Build Template',
          content,
          wordCount: countWords(content),
          lastEditedBy: editorEmail,
        },
        { expectedUpdatedAt: note.updatedAt ?? undefined },
      )
      if (saved) onSaved(saved)
      setIsDirty(false)
      toast.success('Đã lưu cấu hình Build Template!')
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        toast.error('Template vừa được sửa ở phiên khác — hãy bấm Làm mới trước.')
      } else {
        toast.error(err instanceof Error ? err.message : 'Không thể lưu template')
      }
    } finally {
      setSaving(false)
    }
  }

  async function handleConvertClick() {
    setConverting(true)
    try {
      await onConvertToStructured({
        ...initialSchema,
        linkedNoteId: note.id,
      })
    } finally {
      setConverting(false)
    }
  }

  function handleAddEnvironment(e: React.FormEvent) {
    e.preventDefault()
    const id = newEnvId.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
    if (!id) {
      toast.error('Nhập mã môi trường (vd: dev, staging, prod)')
      return
    }
    if (draft.environments.some((env) => env.id === id)) {
      toast.error(`Môi trường "${id}" đã tồn tại.`)
      return
    }
    const env: TemplateEnvironment = {
      id,
      label: newEnvLabel.trim() || id.toUpperCase(),
      color: ENV_BADGE_COLORS.includes(newEnvColor) ? newEnvColor : 'sky',
    }
    mutateSchema((prev) => ({ ...prev, environments: [...prev.environments, env] }))
    setNewEnvId('')
    setNewEnvLabel('')
    setAddingEnv(false)
    toast.success(`Đã thêm môi trường ${env.label}`)
  }

  function handleRemoveEnvironment(envId: string) {
    mutateSchema((prev) => ({
      ...prev,
      environments: prev.environments.filter((e) => e.id !== envId),
      projects: prev.projects.map((p) => ({
        ...p,
        envs: p.envs.filter((pe) => pe.envId !== envId),
        combos: p.combos.map((c) => ({
          ...c,
          envIds: c.envIds.filter((id) => id !== envId),
        })),
      })),
    }))
  }

  function handleAddTab(e: React.FormEvent) {
    e.preventDefault()
    const label = newTabLabel.trim()
    if (!label) {
      toast.error('Nhập tên Tab (vd: Frontend, Backend, K8s Ops)')
      return
    }
    const baseId = label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'tab'
    const currentTabs = resolveSchemaTabs(draft)
    let id = baseId
    let counter = 2
    while (currentTabs.some((t) => t.id === id)) {
      id = `${baseId}-${counter}`
      counter += 1
    }
    const nextTab: TemplateTabConfig = {
      id,
      label,
      configType: newTabConfigType,
      color: newTabColor,
    }
    mutateSchema((prev) => ({
      ...prev,
      schemaVersion: 2,
      tabs: [...resolveSchemaTabs(prev), nextTab],
    }))
    setNewTabLabel('')
    setAddingTab(false)
    toast.success(`Đã thêm Tab "${label}"`)
  }

  function handleRemoveTab(tabId: string) {
    const currentTabs = resolveSchemaTabs(draft)
    if (currentTabs.length <= 1) {
      toast.error('Cần giữ lại ít nhất 1 Tab.')
      return
    }
    const remaining = currentTabs.filter((t) => t.id !== tabId)
    const fallback = remaining[0]
    mutateSchema((prev) => ({
      ...prev,
      schemaVersion: 2,
      tabs: remaining,
      projects: prev.projects.map((p) =>
        p.tabId === tabId ? { ...p, tabId: fallback.id } : p,
      ),
    }))
  }

  function moveTab(tabId: string, delta: -1 | 1) {
    mutateSchema((prev) => {
      const currentTabs = resolveSchemaTabs(prev)
      const idx = currentTabs.findIndex((t) => t.id === tabId)
      const targetIdx = idx + delta
      if (idx < 0 || targetIdx < 0 || targetIdx >= currentTabs.length) return prev
      const next = [...currentTabs]
      const [item] = next.splice(idx, 1)
      next.splice(targetIdx, 0, item)
      return { ...prev, schemaVersion: 2, tabs: next }
    })
  }

  function moveProject(projectId: string, delta: -1 | 1) {
    mutateSchema((prev) => {
      const idx = prev.projects.findIndex((p) => p.id === projectId)
      const targetIdx = idx + delta
      if (idx < 0 || targetIdx < 0 || targetIdx >= prev.projects.length) return prev
      const next = [...prev.projects]
      const [item] = next.splice(idx, 1)
      next.splice(targetIdx, 0, item)
      return { ...prev, projects: next }
    })
  }

  function handleAddProject(kind: ProjectKind, opts?: { tabId?: string; configType?: BuildConfigType }) {
    const currentTabs = resolveSchemaTabs(draft)
    const targetTab =
      (opts?.tabId && currentTabs.find((t) => t.id === opts.tabId)) ||
      currentTabs.find((t) => t.id === kind) ||
      currentTabs[0]
    const { project, newVars } = createEmptyProject(
      kind,
      draft.environments,
      draft.projects.map((p) => p.id),
      draft.variables.map((v) => v.key),
      {
        tabId: opts?.tabId ?? targetTab?.id,
        configType: opts?.configType ?? targetTab?.configType,
      },
    )
    mutateSchema((prev) => ({
      ...prev,
      projects: [...prev.projects, project],
      variables: [...prev.variables, ...newVars],
    }))
    setExpandedProjectId(project.id)
    if (project.envs[0]) {
      setActiveProjectSubTab((prev) => ({ ...prev, [project.id]: project.envs[0].envId }))
    }
    toast.success(`Đã thêm dự án ${project.name}`)
  }

  function updateProject(projectId: string, updater: (p: TemplateProject) => TemplateProject) {
    mutateSchema((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? updater(p) : p)),
    }))
  }

  function handleAddVariable(e: React.FormEvent) {
    e.preventDefault()
    const key = sanitizeEnvKey(newVarKey)
    if (!key) {
      toast.error('Nhập tên biến (chỉ chữ, số, _)')
      return
    }
    if (draft.variables.some((v) => v.key === key)) {
      toast.error(`Biến "${key}" đã tồn tại.`)
      return
    }
    const nextVar: TemplateVariable = {
      key,
      value: newVarValue,
      isNumeric: newVarNumeric || /^-?\d+$/.test(newVarValue.trim()),
    }
    mutateSchema((prev) => ({ ...prev, variables: [...prev.variables, nextVar] }))
    setNewVarKey('')
    setNewVarValue('')
    setNewVarNumeric(false)
    setAddingVar(false)
  }

  function handleRenameVarInDraft(oldKey: string, nextRawKey: string) {
    try {
      const { schema: next, changedCount } = renameSchemaVariable(draft, oldKey, nextRawKey)
      if (changedCount > 0) {
        setDraft(next)
        if (jsonMode) setJsonText(serializeBuildTemplateSchema(next))
        setIsDirty(true)
        toast.success(`Đã đổi tên ${oldKey} → ${sanitizeEnvKey(nextRawKey)}`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không đổi được tên biến')
    }
  }

  const envMap = useMemo(() => new Map(draft.environments.map((e) => [e.id, e])), [draft.environments])
  const schemaTabs = useMemo(() => resolveSchemaTabs(draft), [draft])
  const tabMap = useMemo(() => new Map(schemaTabs.map((t) => [t.id, t])), [schemaTabs])
  const visibleProjectsCount = draft.projects.filter(isVisibleOnHome).length
  const visibleSetupCount = draft.setupItems.filter(isVisibleOnHome).length

  const projectGroups = useMemo(
    () => Array.from(new Set(draft.projects.map((p) => p.group).filter(Boolean))),
    [draft.projects],
  )
  const isProjectsFiltered =
    editorTabFilter !== 'all' || editorGroupFilter !== 'ALL' || editorSearch.trim().length > 0
  const filteredDraftProjects = useMemo(() => {
    const q = editorSearch.trim().toLowerCase()
    return draft.projects.filter((p) => {
      if (editorTabFilter !== 'all' && resolveProjectTabId(p, schemaTabs) !== editorTabFilter) return false
      if (editorGroupFilter !== 'ALL' && p.group !== editorGroupFilter) return false
      if (q) {
        const hay = `${p.name} ${p.group} ${p.relativePath} ${p.id}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [draft.projects, editorGroupFilter, editorSearch, editorTabFilter, schemaTabs])

  const activeExpandedProject = useMemo(
    () => draft.projects.find((p) => p.id === expandedProjectId) ?? null,
    [draft.projects, expandedProjectId],
  )

  const groupedVariables = useMemo(() => {
    const q = varSearch.trim().toLowerCase()
    const activeEnvVarKeys = new Set(
      activeExpandedProject?.envs.map((pe) => pe.versionVarKey).filter(Boolean) ?? [],
    )
    const filtered = draft.variables.filter((v) => {
      if (varScopeMode === 'active' && activeExpandedProject) {
        const belongsToActive =
          v.projectId === activeExpandedProject.id ||
          !v.projectId ||
          activeEnvVarKeys.has(v.key)
        if (!belongsToActive) return false
      }
      if (q) {
        const hay = `${v.key} ${v.value} ${v.prefix || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    const globals: TemplateVariable[] = []
    const byProject = new Map<string, TemplateVariable[]>()
    for (const v of filtered) {
      if (!v.projectId) {
        globals.push(v)
        continue
      }
      const list = byProject.get(v.projectId) ?? []
      list.push(v)
      byProject.set(v.projectId, list)
    }

    const groups: Array<{ id: string; label: string; isGlobal: boolean; items: TemplateVariable[] }> = []
    if (globals.length > 0) {
      groups.push({ id: '__global__', label: 'Biến dùng chung (Global)', isGlobal: true, items: globals })
    }
    const projectMap = new Map(draft.projects.map((p) => [p.id, p]))
    for (const [pid, items] of byProject.entries()) {
      const proj = projectMap.get(pid)
      groups.push({
        id: pid,
        label: proj ? `${proj.name}${proj.group ? ` · ${proj.group}` : ''}` : pid,
        isGlobal: false,
        items,
      })
    }
    return { totalShown: filtered.length, groups }
  }, [activeExpandedProject, draft.projects, draft.variables, varScopeMode, varSearch])

  const overrideCount = activeProfile ? Object.keys(activeProfile.pathOverrides ?? {}).length : 0
  const editorPathEnvEntries = useMemo(
    () => (activeProfile ? buildProfilePathEnvEntries(activeProfile, draft.projects) : []),
    [activeProfile, draft.projects],
  )
  const projectPathEnvMap = useMemo(() => {
    const map = new Map<string, (typeof editorPathEnvEntries)[number]>()
    for (const entry of editorPathEnvEntries) {
      if (entry.projectId) map.set(entry.projectId, entry)
    }
    return map
  }, [editorPathEnvEntries])
  const visiblePathEnvEntries = useMemo(() => {
    const q = varSearch.trim().toLowerCase()
    return editorPathEnvEntries.filter((entry) => {
      if (varScopeMode === 'active' && activeExpandedProject) {
        if (entry.scope !== 'workspace-root' && entry.projectId !== activeExpandedProject.id) {
          return false
        }
      }
      if (q) {
        const hay = `${entry.key} ${entry.projectName || ''} ${entry.resolvedPath}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [activeExpandedProject, editorPathEnvEntries, varScopeMode, varSearch])

  const configSelectorBar = allConfigs.length > 0 ? (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline/80 bg-canvas-card/85 px-3 py-2 dark:border-gray-800/80 dark:bg-dark-elevated/85">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
          Bộ cấu hình ({allConfigs.length}):
        </span>
        {allConfigs.map((cfg) => {
          const isEditing = cfg.id === note.id
          const isHome = cfg.id === activeHomeConfigId
          return (
            <div
              key={cfg.id}
              className={cn(
                'inline-flex items-center overflow-hidden rounded-lg border text-[11px] transition',
                isEditing
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-hairline bg-canvas text-ink-body dark:border-gray-700 dark:bg-dark dark:text-gray-300',
              )}
            >
              <button
                type="button"
                onClick={() => onSelectConfig?.(cfg.id)}
                className="inline-flex items-center gap-1 px-2 py-1 font-semibold"
              >
                <span className="max-w-[180px] truncate">{cfg.title}</span>
                {!cfg.isStructured && (
                  <span className="rounded bg-amber-500/20 px-1 py-0 text-[9px] font-bold text-amber-700 dark:text-amber-300">
                    Cũ
                  </span>
                )}
              </button>
              {onPinConfigToHome && (
                <button
                  type="button"
                  onClick={() => onPinConfigToHome(cfg.id)}
                  className={cn(
                    'inline-flex items-center gap-0.5 border-l px-1.5 py-1 text-[10px] font-semibold transition',
                    isHome
                      ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'border-hairline/70 text-ink-muted hover:bg-primary/10 hover:text-primary dark:border-gray-700',
                  )}
                  title={isHome ? 'Đang hiển thị ở trang chủ' : 'Chọn cấu hình này hiển thị ở trang chủ'}
                >
                  <Home size={10} />
                  {isHome && <span className="hidden sm:inline">Trang chủ</span>}
                </button>
              )}
              {cfg.canDelete && onDeleteConfig && (
                <button
                  type="button"
                  onClick={() => onDeleteConfig(cfg.id, cfg.title)}
                  className="inline-flex items-center border-l border-hairline/70 px-1.5 py-1 text-ink-muted transition hover:bg-error/15 hover:text-error dark:border-gray-700"
                  title={`Xoá cấu hình "${cfg.title}"`}
                >
                  <Trash2 size={10} />
                </button>
              )}
            </div>
          )
        })}
      </div>
      {onOpenCreateConfig && (
        <button
          type="button"
          onClick={onOpenCreateConfig}
          className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-primary-hover"
        >
          <Plus size={12} /> Cấu hình mới
        </button>
      )}
    </div>
  ) : null

  // Legacy HTML Note Banner: one-click promote to explicit structured config (no raw HTML editor)
  if (!isStructured) {
    return (
      <section className="space-y-4">
        {configSelectorBar}
        <div className="rounded-2xl border border-primary/35 bg-gradient-to-br from-primary/10 via-canvas-card to-canvas-card p-5 dark:from-primary/15 dark:via-dark-elevated dark:to-dark-elevated">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                <Sparkles size={12} /> Chuẩn hoá thành Cấu hình tường minh
              </span>
              <h2 className="font-sans text-base font-semibold text-ink dark:text-gray-100">
                Note gốc này đang lưu dạng HTML tự do — không thể tách chắc chắn lệnh Chuẩn bị và lệnh Build bằng tay
              </h2>
              <p className="max-w-2xl text-xs leading-relaxed text-ink-muted">
                Bấm nút bên phải để <strong>chuyển thành Cấu hình JSON chuẩn (Schema v2)</strong> tách riêng từng mục <strong>Tab</strong>, <strong>Môi trường</strong>, <strong>Dự án Build</strong>, <strong>Lệnh chuẩn bị 1 lần</strong> và <strong>Biến Env</strong>. Bạn có thể chọn chính xác mục nào hiển thị ở trang chủ; note gốc trong Notes vẫn được giữ nguyên và tự đồng bộ version!
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <button
                type="button"
                disabled={converting}
                onClick={() => void handleConvertClick()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-primary-hover disabled:opacity-50"
              >
                {converting ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                <span>Chuẩn hoá thành Cấu hình (tự sync Note gốc)</span>
              </button>
              {onDelete && (
                <button
                  type="button"
                  onClick={onDelete}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-error/40 bg-error/10 px-3.5 py-2.5 text-xs font-semibold text-error transition hover:bg-error hover:text-white"
                  title="Xoá cấu hình thừa này"
                >
                  <Trash2 size={14} />
                  <span>Xoá cấu hình này</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Read-only preview of parsed schema */}
        <div className="rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 dark:border-gray-800/80 dark:bg-dark-elevated/80">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            Xem trước cấu trúc nhận diện được ({draft.environments.length} môi trường · {draft.projects.length} dự án · {draft.variables.length} biến)
          </h3>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {draft.environments.map((env) => (
              <span
                key={env.id}
                className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold', ENV_COLOR_STYLES[env.color].badge)}
              >
                <span className={cn('h-2 w-2 rounded-full', ENV_COLOR_STYLES[env.color].dot)} />
                {env.label} ({env.id})
              </span>
            ))}
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {draft.projects.map((p) => (
              <div key={p.id} className="rounded-xl border border-hairline bg-canvas p-3 text-xs dark:border-gray-800 dark:bg-dark">
                <div className="flex items-center gap-1.5">
                  <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-bold uppercase', PROJECT_KIND_BADGE[p.kind])}>
                    {p.kind}
                  </span>
                  <span className="truncate font-semibold text-ink dark:text-gray-100">{p.name}</span>
                </div>
                <p className="mt-1 truncate font-mono text-[11px] text-ink-muted">
                  Nhóm: {p.group} · {p.relativePath || '(root)'}
                </p>
                <p className="mt-0.5 text-[10px] text-ink-muted">
                  {p.envs.length} môi trường · {p.combos.length} combo
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>
    )
  }

  return (
    <div className="space-y-3">
      {configSelectorBar}
      <section className="overflow-hidden rounded-2xl border border-hairline/80 bg-canvas-card/85 shadow-sm backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/85">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-3 dark:border-gray-800">
        <div className="flex min-w-[220px] flex-1 flex-wrap items-center gap-2">
          <input
            type="text"
            value={title}
            readOnly={!canEdit}
            onChange={(e) => {
              setTitle(e.target.value)
              setIsDirty(true)
            }}
            placeholder="Tên Cấu hình Build..."
            className="min-w-[180px] flex-1 rounded-xl border border-hairline bg-canvas px-3 py-1.5 font-serif text-lg text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
          />
          <input
            type="text"
            value={draft.linkedNoteId || ''}
            readOnly={!canEdit}
            onChange={(e) =>
              mutateSchema((prev) => ({
                ...prev,
                linkedNoteId: e.target.value.trim() || undefined,
              }))
            }
            placeholder="Linked Note ID (tự sync ver)"
            title="Nếu điền ID của note build thủ công, mỗi lần build xong sẽ tự cập nhật version ngược về note đó."
            className="w-48 rounded-xl border border-hairline bg-canvas px-2.5 py-1.5 font-mono text-[11px] text-ink-muted outline-none focus:border-primary focus:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-300"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (!jsonMode) {
                setJsonText(serializeBuildTemplateSchema(draft))
                setJsonMode(true)
              } else {
                const parsed = parseStructuredTemplateJson(jsonText)
                if (!parsed) {
                  toast.error('JSON không hợp lệ — hãy sửa lỗi cú pháp trước khi quay lại giao diện.')
                  return
                }
                setDraft(parsed)
                setJsonMode(false)
              }
            }}
            className={cn(
              'inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition',
              jsonMode
                ? 'border-primary/40 bg-primary/15 text-primary'
                : 'border-hairline bg-canvas-soft text-ink-muted hover:text-primary dark:border-gray-700 dark:bg-dark',
            )}
          >
            <Code2 size={13} />
            <span>{jsonMode ? 'Giao diện' : 'JSON'}</span>
          </button>
          {canEdit && (
            <button
              type="button"
              disabled={!isDirty || saving}
              onClick={() => void handleSave()}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition',
                isDirty
                  ? 'bg-primary text-white shadow-sm hover:bg-primary-hover'
                  : 'border border-hairline bg-canvas-soft text-ink-muted/70 dark:border-gray-700 dark:bg-dark',
              )}
            >
              {saving ? <Loader2 size={13} className="animate-spin" /> : !isDirty ? <Check size={13} className="text-success" /> : <Save size={13} />}
              <span>{saving ? 'Đang lưu...' : !isDirty ? 'Đã lưu' : 'Lưu Cấu hình'}</span>
            </button>
          )}
          {isOwner && onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="rounded-xl border border-hairline bg-canvas-soft p-1.5 text-ink-muted hover:border-error/40 hover:text-error dark:border-gray-700 dark:bg-dark"
              title="Xoá cấu hình"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Per-Profile Local Path Bar for This Config */}
      {!jsonMode && activeProfile && (
        <div className="flex flex-wrap items-center gap-2 border-b border-hairline/70 bg-canvas-soft/50 px-4 py-2 dark:border-gray-800 dark:bg-dark/40">
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-ink dark:text-gray-200">
            <Monitor size={13} className="text-primary" />
            <span>Đường dẫn máy cho cấu hình này:</span>
          </span>
          {profiles.length > 0 && onSelectProfile ? (
            <CustomSelect
              size="sm"
              ariaLabel="Chọn Profile máy"
              value={activeProfile.id}
              onChange={onSelectProfile}
              options={profiles.map((p) => ({
                value: p.id,
                label: p.hostname ? `${p.name} (${p.hostname})` : p.name,
              }))}
              className="min-w-[160px] max-w-[220px]"
            />
          ) : (
            <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
              {activeProfile.name}
            </span>
          )}
          <div className="flex min-w-[220px] flex-1 items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 py-1 dark:border-gray-700 dark:bg-dark-elevated">
            <FolderOpen size={12} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
            <code className="shrink-0 rounded bg-emerald-500/10 px-1 py-0 text-[9px] font-bold text-emerald-700 dark:text-emerald-300">
              WORKSPACE_ROOT
            </code>
            <input
              type="text"
              value={activeProfile.workspaceRoot}
              onChange={(e) => onChangeWorkspaceRoot?.(e.target.value)}
              placeholder="vd: C:\Work\du-an-nay"
              title="Lưu cục bộ theo cặp (Profile, Cấu hình này) — dùng dạng {{WORKSPACE_ROOT}} / $WORKSPACE_ROOT."
              className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-ink outline-none placeholder:text-ink-muted/60 dark:text-gray-100"
            />
          </div>
          <span
            className={cn(
              'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold',
              overrideCount > 0
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'bg-canvas text-ink-muted dark:bg-dark-elevated',
            )}
            title="Lưu cục bộ trong trình duyệt theo cặp (Profile, Cấu hình), không ghi đè cấu hình khác."
          >
            {overrideCount > 0 ? `${overrideCount} override` : 'Dùng đường dẫn mặc định'}
          </span>
        </div>
      )}

      {jsonMode ? (
        <div className="p-4">
          <textarea
            value={jsonText}
            readOnly={!canEdit}
            onChange={(e) => {
              setJsonText(e.target.value)
              setIsDirty(true)
            }}
            rows={26}
            className="w-full rounded-xl border border-hairline bg-canvas p-3.5 font-mono text-xs leading-relaxed text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
          />
        </div>
      ) : (
        <div className="flex flex-col lg:flex-row">
          {/* Main Left Configurator */}
          <div className="min-w-0 flex-1 space-y-4 p-3.5 sm:p-4">
            {/* 0 & 1 Compact 2-Column Top Strip: Tabs + Environments */}
            <div className="grid gap-3 md:grid-cols-2">
              {/* Left card: Dynamic Tabs */}
              <div className="space-y-2 rounded-xl border border-hairline/70 bg-canvas-soft/40 p-3 dark:border-gray-800 dark:bg-dark/30">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink dark:text-gray-100">
                    <Layers size={13} className="text-primary" />
                    Tab hiển thị ({schemaTabs.length})
                  </h3>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => setAddingTab((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary hover:text-white"
                    >
                      <Plus size={10} /> Tab
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {schemaTabs.map((tab, tIdx) => {
                    const shown = isVisibleOnHome(tab)
                    return (
                      <span
                        key={tab.id}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition',
                          ENV_COLOR_STYLES[tab.color].pill,
                          !shown && 'opacity-55',
                        )}
                      >
                        <span className={cn('h-1.5 w-1.5 rounded-full', ENV_COLOR_STYLES[tab.color].dot)} />
                        <span>{tab.label}</span>
                        <span className={cn('rounded px-1 py-0 text-[8px] font-bold uppercase', CONFIG_TYPE_META[tab.configType].badge)}>
                          {CONFIG_TYPE_META[tab.configType].shortLabel}
                        </span>
                        {canEdit && schemaTabs.length > 1 && (
                          <span className="inline-flex items-center">
                            <button
                              type="button"
                              disabled={tIdx === 0}
                              onClick={() => moveTab(tab.id, -1)}
                              className="rounded p-0.5 text-ink-muted hover:text-primary disabled:opacity-25"
                              title="Di chuyển Tab lên trước"
                            >
                              <ArrowUp size={10} />
                            </button>
                            <button
                              type="button"
                              disabled={tIdx === schemaTabs.length - 1}
                              onClick={() => moveTab(tab.id, 1)}
                              className="rounded p-0.5 text-ink-muted hover:text-primary disabled:opacity-25"
                              title="Di chuyển Tab ra sau"
                            >
                              <ArrowDown size={10} />
                            </button>
                          </span>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              mutateSchema((prev) => ({
                                ...prev,
                                schemaVersion: 2,
                                tabs: resolveSchemaTabs(prev).map((t) =>
                                  t.id === tab.id ? { ...t, showOnHome: !shown } : t,
                                ),
                              }))
                            }
                            className={cn(
                              'rounded-full p-0.5 transition',
                              shown ? 'text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400' : 'text-ink-muted hover:text-primary',
                            )}
                            title={shown ? 'Đang hiện ở trang chủ (bấm để ẩn)' : 'Đang ẩn khỏi trang chủ (bấm để hiện)'}
                          >
                            {shown ? <Eye size={10} /> : <EyeOff size={10} />}
                          </button>
                        )}
                        {canEdit && schemaTabs.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveTab(tab.id)}
                            className="rounded-full p-0.5 text-ink-muted hover:text-error"
                            title={`Xoá Tab ${tab.label}`}
                          >
                            <X size={10} />
                          </button>
                        )}
                      </span>
                    )
                  })}
                </div>

                {addingTab && (
                  <form
                    onSubmit={handleAddTab}
                    className="flex flex-wrap items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/5 p-2 dark:bg-primary/10"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={newTabLabel}
                      onChange={(e) => setNewTabLabel(e.target.value)}
                      placeholder="Tên Tab (vd: Frontend, Scripts)"
                      className="min-w-[130px] flex-1 rounded-lg border border-hairline bg-canvas px-2 py-1 text-[11px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                    />
                    <CustomSelect
                      size="sm"
                      ariaLabel="Loại cấu hình của Tab"
                      value={newTabConfigType}
                      onChange={(v) => setNewTabConfigType(v as BuildConfigType)}
                      options={CONFIG_TYPE_OPTIONS}
                      className="min-w-[180px]"
                    />
                    <CustomSelect
                      size="sm"
                      ariaLabel="Màu Tab"
                      value={newTabColor}
                      onChange={(v) => setNewTabColor(v as EnvBadgeColor)}
                      options={ENV_COLOR_OPTIONS}
                      className="min-w-[115px]"
                    />
                    <button type="submit" className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-white">
                      Thêm
                    </button>
                    <button type="button" onClick={() => setAddingTab(false)} className="rounded-lg border border-hairline bg-canvas px-2 py-1 text-[11px] text-ink-muted dark:border-gray-700 dark:bg-dark">
                      Huỷ
                    </button>
                  </form>
                )}
              </div>

              {/* Right card: Environments */}
              <div className="space-y-2 rounded-xl border border-hairline/70 bg-canvas-soft/40 p-3 dark:border-gray-800 dark:bg-dark/30">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink dark:text-gray-100">
                    <Layers size={13} className="text-primary" />
                    Môi trường ({draft.environments.length})
                  </h3>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => setAddingEnv((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary hover:text-white"
                    >
                      <Plus size={10} /> Môi trường
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {draft.environments.map((env) => (
                    <span
                      key={env.id}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                        ENV_COLOR_STYLES[env.color].pill,
                      )}
                    >
                      <span className={cn('h-1.5 w-1.5 rounded-full', ENV_COLOR_STYLES[env.color].dot)} />
                      <span>{env.label}</span>
                      <code className="font-mono text-[9px] text-ink-muted">({env.id})</code>
                      {canEdit && draft.environments.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveEnvironment(env.id)}
                          className="rounded-full p-0.5 text-ink-muted hover:text-error"
                          title={`Xoá môi trường ${env.label}`}
                        >
                          <X size={10} />
                        </button>
                      )}
                    </span>
                  ))}
                </div>

                {addingEnv && (
                  <form
                    onSubmit={handleAddEnvironment}
                    className="flex flex-wrap items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/5 p-2 dark:bg-primary/10"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={newEnvId}
                      onChange={(e) => setNewEnvId(e.target.value)}
                      placeholder="ID (vd: prod)"
                      className="w-24 rounded-lg border border-hairline bg-canvas px-2 py-1 font-mono text-[11px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                    />
                    <input
                      type="text"
                      value={newEnvLabel}
                      onChange={(e) => setNewEnvLabel(e.target.value)}
                      placeholder="Nhãn (vd: PROD)"
                      className="w-28 rounded-lg border border-hairline bg-canvas px-2 py-1 text-[11px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                    />
                    <CustomSelect
                      size="sm"
                      value={newEnvColor}
                      onChange={(v) => setNewEnvColor(v as EnvBadgeColor)}
                      options={ENV_COLOR_OPTIONS}
                      className="min-w-[115px]"
                    />
                    <button type="submit" className="rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-white">
                      Thêm
                    </button>
                    <button type="button" onClick={() => setAddingEnv(false)} className="rounded-lg border border-hairline bg-canvas px-2 py-1 text-[11px] text-ink-muted dark:border-gray-700 dark:bg-dark">
                      Huỷ
                    </button>
                  </form>
                )}
              </div>
            </div>

            {/* 2. Projects / Services */}
            <div className="space-y-2.5 border-t border-hairline/60 pt-3 dark:border-gray-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink dark:text-gray-100">
                  <FolderGit2 size={14} className="text-primary" />
                  Dự án / Lệnh build ({visibleProjectsCount}/{draft.projects.length} hiện trang chủ)
                </h3>
                {canEdit && (
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleAddProject('fe', { configType: 'docker-build' })}
                      className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[11px] font-semibold text-sky-700 hover:bg-sky-500 hover:text-white dark:text-sky-300"
                    >
                      <Plus size={10} /> Docker FE
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddProject('be', { configType: 'docker-build' })}
                      className="inline-flex items-center gap-1 rounded-md border border-purple-500/30 bg-purple-500/10 px-2 py-0.5 text-[11px] font-semibold text-purple-700 hover:bg-purple-500 hover:text-white dark:text-purple-300"
                    >
                      <Plus size={10} /> Docker BE
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddProject('custom', { configType: 'script-runner' })}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300"
                    >
                      <Plus size={10} /> Script
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddProject('infra', { configType: 'k8s-ops' })}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 hover:bg-amber-600 hover:text-white dark:text-amber-300"
                    >
                      <Plus size={10} /> K8s Ops
                    </button>
                  </div>
                )}
              </div>

              {/* Slim filter & search bar */}
              {draft.projects.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline/70 bg-canvas-soft/50 px-2.5 py-1.5 dark:border-gray-800 dark:bg-dark/40">
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setEditorTabFilter('all')}
                      className={cn(
                        'rounded-md px-2 py-0.5 text-[10px] font-semibold transition',
                        editorTabFilter === 'all'
                          ? 'bg-primary text-white'
                          : 'bg-canvas text-ink-muted hover:text-ink dark:bg-dark-elevated',
                      )}
                    >
                      Tất cả ({draft.projects.length})
                    </button>
                    {schemaTabs.map((tab) => {
                      const count = draft.projects.filter((p) => resolveProjectTabId(p, schemaTabs) === tab.id).length
                      const active = editorTabFilter === tab.id
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setEditorTabFilter(tab.id)}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold transition',
                            active
                              ? 'bg-primary text-white'
                              : 'bg-canvas text-ink-muted hover:text-ink dark:bg-dark-elevated',
                          )}
                        >
                          <span className={cn('h-1.5 w-1.5 rounded-full', active ? 'bg-white' : ENV_COLOR_STYLES[tab.color].dot)} />
                          <span>{tab.label}</span>
                          <span className="opacity-75">{count}</span>
                        </button>
                      )
                    })}
                    {projectGroups.length > 1 && (
                      <>
                        <span className="mx-0.5 h-3 w-px bg-hairline/70 dark:bg-gray-700" />
                        {['ALL', ...projectGroups].map((grp) => (
                          <button
                            key={grp}
                            type="button"
                            onClick={() => setEditorGroupFilter(grp)}
                            className={cn(
                              'rounded-full px-2 py-0.5 text-[10px] font-semibold transition',
                              editorGroupFilter === grp
                                ? 'bg-primary/15 text-primary'
                                : 'text-ink-muted hover:text-ink',
                            )}
                          >
                            {grp === 'ALL' ? 'Mọi nhóm' : grp}
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                  <div className="relative flex min-w-[150px] items-center">
                    <Search size={11} className="pointer-events-none absolute left-2 text-ink-muted" />
                    <input
                      type="text"
                      value={editorSearch}
                      onChange={(e) => setEditorSearch(e.target.value)}
                      placeholder="Tìm service..."
                      className="w-full rounded-md border border-hairline bg-canvas py-0.5 pl-6 pr-2 text-[11px] text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-2">
                {filteredDraftProjects.length === 0 ? (
                  <div className="rounded-xl border border-hairline/70 bg-canvas p-5 text-center text-xs text-ink-muted dark:border-gray-800 dark:bg-dark">
                    Không có dự án khớp bộ lọc.
                  </div>
                ) : (
                  filteredDraftProjects.map((project, pIdx) => {
                    const expanded = expandedProjectId === project.id
                    const currentTab =
                      activeProjectSubTab[project.id] ||
                      project.envs[0]?.envId ||
                      'combos'
                    const unattachedEnvs = draft.environments.filter(
                      (e) => !project.envs.some((pe) => pe.envId === e.id),
                    )
                    const projectEnvVarKeys = new Set(
                      project.envs.map((pe) => pe.versionVarKey).filter(Boolean),
                    )
                    const projectSpecificVars = draft.variables.filter(
                      (v) =>
                        v.projectId === project.id ||
                        !v.projectId ||
                        projectEnvVarKeys.has(v.key),
                    )
                    const quickInsertVars =
                      projectSpecificVars.length > 0 ? projectSpecificVars : draft.variables.slice(0, 6)
                    const projectVarKeySet = new Set(projectSpecificVars.map((v) => v.key))
                    const availableVars = [
                      ...draft.variables.filter((v) => projectVarKeySet.has(v.key)),
                      ...draft.variables.filter((v) => !projectVarKeySet.has(v.key)),
                    ].map((v) => ({
                      value: v.key,
                      label: `${v.key} (= ${v.value})`,
                    }))
                    const projectTabId = resolveProjectTabId(project, schemaTabs)
                    const projectTabMeta = tabMap.get(projectTabId)
                    const projectConfigType = resolveProjectConfigType(project, schemaTabs)
                    const projectPathEnv = projectPathEnvMap.get(project.id)
                    const profileOverride = activeProfile?.pathOverrides?.[project.id] || ''
                    const resolvedCwd = activeProfile
                      ? resolveTargetCwd(
                          activeProfile.workspaceRoot,
                          project.relativePath,
                          profileOverride || undefined,
                          activeProfile.envVars,
                        )
                      : ''
                    const showAdvanced = Boolean(advancedProjectMeta[project.id])
                    const fullIndex = draft.projects.findIndex((p) => p.id === project.id)

                    return (
                      <div
                        key={project.id}
                        className="overflow-hidden rounded-xl border border-hairline bg-canvas dark:border-gray-800 dark:bg-dark"
                      >
                        {/* Project Accordion Header */}
                        <div
                          onClick={() => setExpandedProjectId(expanded ? null : project.id)}
                          className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2 transition hover:bg-canvas-soft/60 dark:hover:bg-dark-elevated/60"
                        >
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-bold uppercase', PROJECT_KIND_BADGE[project.kind])}>
                              {project.kind}
                            </span>
                            <span className="text-sm font-semibold text-ink dark:text-gray-100">{project.name}</span>
                            {project.group && (
                              <span className="rounded-full bg-canvas-soft px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted dark:bg-dark-elevated">
                                {project.group}
                              </span>
                            )}
                            {projectTabMeta && (
                              <span className={cn('rounded-full border px-1.5 py-0.5 text-[9px] font-semibold', ENV_COLOR_STYLES[projectTabMeta.color].pill)}>
                                {projectTabMeta.label}
                              </span>
                            )}
                            <code
                              className={cn(
                                'truncate font-mono text-[11px]',
                                profileOverride
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-ink-muted',
                              )}
                              title={profileOverride ? `Đường dẫn riêng trên ${activeProfile?.name}: ${profileOverride}` : undefined}
                            >
                              {profileOverride || project.relativePath || '(root)'}
                              {profileOverride ? ' *' : ''}
                            </code>
                          </div>
                          <div className="flex items-center gap-1">
                            {project.envs.map((pe) => {
                              const envMeta = envMap.get(pe.envId)
                              return (
                                <span
                                  key={pe.envId}
                                  className={cn(
                                    'rounded px-1.5 py-0.5 text-[9px] font-bold uppercase',
                                    envMeta ? ENV_COLOR_STYLES[envMeta.color].badge : 'bg-gray-500/15 text-gray-500',
                                  )}
                                >
                                  {envMeta?.label || pe.envId}
                                </span>
                              )
                            })}
                            {canEdit && !isProjectsFiltered && draft.projects.length > 1 && (
                              <>
                                <button
                                  type="button"
                                  disabled={fullIndex <= 0}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    moveProject(project.id, -1)
                                  }}
                                  className="rounded p-0.5 text-ink-muted hover:text-primary disabled:opacity-25"
                                  title="Di chuyển lên"
                                >
                                  <ArrowUp size={12} />
                                </button>
                                <button
                                  type="button"
                                  disabled={pIdx === filteredDraftProjects.length - 1}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    moveProject(project.id, 1)
                                  }}
                                  className="rounded p-0.5 text-ink-muted hover:text-primary disabled:opacity-25"
                                  title="Di chuyển xuống"
                                >
                                  <ArrowDown size={12} />
                                </button>
                              </>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  const shown = isVisibleOnHome(project)
                                  updateProject(project.id, (p) => ({ ...p, showOnHome: !shown }))
                                }}
                                className={cn(
                                  'rounded p-1 transition',
                                  isVisibleOnHome(project)
                                    ? 'text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400'
                                    : 'text-ink-muted hover:text-primary',
                                )}
                                title={isVisibleOnHome(project) ? 'Đang hiện ở trang chủ (bấm để ẩn)' : 'Đang ẩn khỏi trang chủ (bấm để hiện)'}
                              >
                                {isVisibleOnHome(project) ? <Eye size={13} /> : <EyeOff size={13} />}
                              </button>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  mutateSchema((prev) => ({
                                    ...prev,
                                    projects: prev.projects.filter((p) => p.id !== project.id),
                                  }))
                                }}
                                className="rounded p-1 text-ink-muted hover:text-error"
                                title="Xoá dự án"
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                            {expanded ? <ChevronUp size={15} className="text-ink-muted" /> : <ChevronDown size={15} className="text-ink-muted" />}
                          </div>
                        </div>

                        {/* Expanded Project Editor */}
                        {expanded && (
                          <div className="space-y-2.5 border-t border-hairline/70 p-3 dark:border-gray-800">
                            {/* Row 1: Clean 4-column core fields */}
                            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                              <div>
                                <label className="mb-0.5 block text-[10px] font-bold uppercase text-ink-muted">Tên service</label>
                                <input
                                  type="text"
                                  readOnly={!canEdit}
                                  value={project.name}
                                  onChange={(e) => updateProject(project.id, (p) => ({ ...p, name: e.target.value }))}
                                  className="w-full rounded-lg border border-hairline bg-canvas-soft px-2.5 py-1 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                                />
                              </div>
                              <div>
                                <label className="mb-0.5 block text-[10px] font-bold uppercase text-ink-muted">Nhóm</label>
                                <input
                                  type="text"
                                  readOnly={!canEdit}
                                  value={project.group}
                                  onChange={(e) => updateProject(project.id, (p) => ({ ...p, group: e.target.value }))}
                                  placeholder="vd: KSG, KHSK"
                                  className="w-full rounded-lg border border-hairline bg-canvas-soft px-2.5 py-1 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                                />
                              </div>
                              <div>
                                <label className="mb-0.5 block text-[10px] font-bold uppercase text-ink-muted">Thuộc Tab</label>
                                <CustomSelect
                                  size="sm"
                                  disabled={!canEdit}
                                  value={projectTabId}
                                  onChange={(v) => updateProject(project.id, (p) => ({ ...p, tabId: v }))}
                                  options={schemaTabs.map((t) => ({
                                    value: t.id,
                                    label: `${t.label} (${CONFIG_TYPE_META[t.configType].shortLabel})`,
                                  }))}
                                  className="w-full"
                                />
                              </div>
                              <div>
                                <label className="mb-0.5 block text-[10px] font-bold uppercase text-ink-muted">Thư mục tương đối (chung)</label>
                                <input
                                  type="text"
                                  readOnly={!canEdit}
                                  value={project.relativePath}
                                  onChange={(e) => updateProject(project.id, (p) => ({ ...p, relativePath: e.target.value }))}
                                  placeholder="vd: BE/qlksgtc"
                                  className="w-full rounded-lg border border-hairline bg-canvas-soft px-2.5 py-1 font-mono text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                                />
                              </div>
                            </div>

                            {/* Row 2: Inline Profile Path Override + Resolved CWD + Optional Advanced Toggle */}
                            <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-hairline/60 bg-canvas-soft/40 px-2.5 py-2 dark:border-gray-800 dark:bg-dark-elevated/30">
                              <div className="min-w-[220px] flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <label className="shrink-0 text-[10px] font-bold uppercase text-ink-muted">
                                    Đường dẫn trên &quot;{activeProfile?.name || 'máy này'}&quot;:
                                  </label>
                                  {projectPathEnv && (
                                    <code className="shrink-0 rounded bg-emerald-500/10 px-1 py-0 text-[9px] font-bold text-emerald-700 dark:text-emerald-300">
                                      {projectPathEnv.key}
                                    </code>
                                  )}
                                  <input
                                    type="text"
                                    disabled={!activeProfile || !onSavePathOverride}
                                    value={profileOverride}
                                    onChange={(e) => onSavePathOverride?.(project.id, e.target.value)}
                                    placeholder="Để trống = dùng Workspace Root + thư mục tương đối"
                                    className="min-w-[180px] flex-1 rounded-md border border-hairline bg-canvas px-2 py-0.5 font-mono text-[11px] text-ink outline-none focus:border-primary disabled:opacity-60 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                                  />
                                </div>
                                <p className="truncate font-mono text-[10px] text-ink-muted" title={resolvedCwd || undefined}>
                                  cwd: <span className={resolvedCwd ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                                    {resolvedCwd || '(chưa đặt Workspace Root)'}
                                  </span>
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setAdvancedProjectMeta((prev) => ({
                                    ...prev,
                                    [project.id]: !prev[project.id],
                                  }))
                                }
                                className={cn(
                                  'inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-semibold transition',
                                  showAdvanced
                                    ? 'border-primary/40 bg-primary/10 text-primary'
                                    : 'border-hairline bg-canvas text-ink-muted hover:text-primary dark:border-gray-700 dark:bg-dark',
                                )}
                              >
                                <SlidersHorizontal size={11} />
                                <span>
                                  Kind: {project.kind.toUpperCase()} · {project.configType ? CONFIG_TYPE_META[project.configType].shortLabel : 'Theo Tab'}
                                </span>
                              </button>
                            </div>

                            {showAdvanced && (
                              <div className="grid gap-2 rounded-lg border border-primary/25 bg-primary/5 p-2.5 sm:grid-cols-2 dark:bg-primary/10">
                                <div>
                                  <label className="mb-0.5 block text-[10px] font-bold uppercase text-ink-muted">Nhãn ngắn (Kind)</label>
                                  <CustomSelect
                                    size="sm"
                                    disabled={!canEdit}
                                    value={project.kind}
                                    onChange={(v) => updateProject(project.id, (p) => ({ ...p, kind: v as ProjectKind }))}
                                    options={PROJECT_KIND_OPTIONS}
                                    className="w-full"
                                  />
                                </div>
                                <div>
                                  <label className="mb-0.5 block text-[10px] font-bold uppercase text-ink-muted">Ghi đè loại config</label>
                                  <CustomSelect
                                    size="sm"
                                    disabled={!canEdit}
                                    value={projectConfigType}
                                    onChange={(v) => updateProject(project.id, (p) => ({ ...p, configType: v as BuildConfigType }))}
                                    options={CONFIG_TYPE_OPTIONS}
                                    className="w-full"
                                  />
                                </div>
                              </div>
                            )}

                            {/* Env & Combo Sub-tabs inside project */}
                            <div className="flex flex-wrap items-center gap-1.5 border-b border-hairline/60 pb-2 dark:border-gray-800">
                              {project.envs.map((pe) => {
                                const envMeta = envMap.get(pe.envId)
                                const active = currentTab === pe.envId
                                return (
                                  <button
                                    key={pe.envId}
                                    type="button"
                                    onClick={() => setActiveProjectSubTab((prev) => ({ ...prev, [project.id]: pe.envId }))}
                                    className={cn(
                                      'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
                                      active
                                        ? 'bg-primary text-white'
                                        : 'bg-canvas-soft text-ink-muted hover:text-ink dark:bg-dark-elevated dark:text-gray-300',
                                    )}
                                  >
                                    <span>{envMeta?.label || pe.envId}</span>
                                  </button>
                                )
                              })}
                              <button
                                type="button"
                                onClick={() => setActiveProjectSubTab((prev) => ({ ...prev, [project.id]: 'combos' }))}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
                                  currentTab === 'combos'
                                    ? 'bg-primary text-white'
                                    : 'bg-canvas-soft text-ink-muted hover:text-ink dark:bg-dark-elevated dark:text-gray-300',
                                )}
                              >
                                Build gộp ({project.combos.length})
                              </button>
                              {canEdit && unattachedEnvs.length > 0 && (
                                <CustomSelect
                                  size="sm"
                                  placeholder="+ Gắn môi trường"
                                  value=""
                                  onChange={(envId) => {
                                    if (!envId) return
                                    updateProject(project.id, (p) => ({
                                      ...p,
                                      envs: [...p.envs, { envId, commands: [] }],
                                    }))
                                    setActiveProjectSubTab((prev) => ({ ...prev, [project.id]: envId }))
                                  }}
                                  options={unattachedEnvs.map((e) => ({ value: e.id, label: `+ ${e.label}` }))}
                                  className="ml-auto min-w-[140px]"
                                />
                              )}
                            </div>

                            {/* Active Env Tab Content */}
                            {currentTab !== 'combos' ? (
                              (() => {
                                const envSpec = project.envs.find((pe) => pe.envId === currentTab)
                                if (!envSpec) return null
                                return (
                                  <div className="space-y-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <div className="flex min-w-[220px] flex-1 items-center gap-2">
                                        <span className="shrink-0 text-[11px] font-semibold text-ink-muted">Biến version:</span>
                                        <CustomSelect
                                          size="sm"
                                          disabled={!canEdit}
                                          value={envSpec.versionVarKey || ''}
                                          onChange={(val) =>
                                            updateProject(project.id, (p) => ({
                                              ...p,
                                              envs: p.envs.map((pe) =>
                                                pe.envId === currentTab
                                                  ? { ...pe, versionVarKey: val || undefined }
                                                  : pe,
                                              ),
                                            }))
                                          }
                                          options={[
                                            { value: '', label: '(Không gắn)' },
                                            ...availableVars,
                                          ]}
                                          className="min-w-[180px] flex-1"
                                        />
                                      </div>
                                      {canEdit && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            updateProject(project.id, (p) => ({
                                              ...p,
                                              envs: p.envs.filter((pe) => pe.envId !== currentTab),
                                            }))
                                          }
                                          className="rounded-lg border border-hairline px-2 py-1 text-[11px] text-ink-muted hover:text-error dark:border-gray-700"
                                        >
                                          Gỡ môi trường
                                        </button>
                                      )}
                                    </div>

                                    <div>
                                      <div className="mb-1 flex flex-wrap items-center gap-1 text-[10px] text-ink-muted">
                                        <span className="font-bold uppercase">Lệnh (1 lệnh / dòng):</span>
                                        {canEdit &&
                                          quickInsertVars.map((v) => (
                                            <button
                                              key={v.key}
                                              type="button"
                                              onClick={() =>
                                                updateProject(project.id, (p) => ({
                                                  ...p,
                                                  envs: p.envs.map((pe) =>
                                                    pe.envId === currentTab
                                                      ? {
                                                          ...pe,
                                                          commands: [
                                                            ...pe.commands.slice(0, -1),
                                                            `${pe.commands[pe.commands.length - 1] ?? ''}{{${v.key}}}`,
                                                          ],
                                                        }
                                                      : pe,
                                                  ),
                                                }))
                                              }
                                              className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-primary hover:bg-primary hover:text-white"
                                              title={`Chèn {{${v.key}}} vào cuối dòng`}
                                            >
                                              {`{{${v.key}}}`}
                                            </button>
                                          ))}
                                        {canEdit && activeProfile && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                updateProject(project.id, (p) => ({
                                                  ...p,
                                                  envs: p.envs.map((pe) =>
                                                    pe.envId === currentTab
                                                      ? {
                                                          ...pe,
                                                          commands: [
                                                            ...pe.commands.slice(0, -1),
                                                            `${pe.commands[pe.commands.length - 1] ?? ''}{{WORKSPACE_ROOT}}`,
                                                          ],
                                                        }
                                                      : pe,
                                                  ),
                                                }))
                                              }
                                              className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300"
                                              title="Chèn {{WORKSPACE_ROOT}} vào cuối dòng"
                                            >
                                              {`{{WORKSPACE_ROOT}}`}
                                            </button>
                                            {projectPathEnv && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  updateProject(project.id, (p) => ({
                                                    ...p,
                                                    envs: p.envs.map((pe) =>
                                                      pe.envId === currentTab
                                                        ? {
                                                            ...pe,
                                                            commands: [
                                                              ...pe.commands.slice(0, -1),
                                                              `${pe.commands[pe.commands.length - 1] ?? ''}{{${projectPathEnv.key}}}`,
                                                            ],
                                                          }
                                                        : pe,
                                                    ),
                                                  }))
                                                }
                                                className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300"
                                                title={`Chèn {{${projectPathEnv.key}}} vào cuối dòng`}
                                              >
                                                {`{{${projectPathEnv.key}}}`}
                                              </button>
                                            )}
                                          </>
                                        )}
                                      </div>
                                    <textarea
                                      rows={4}
                                      readOnly={!canEdit}
                                      value={envSpec.commands.join('\n')}
                                      onChange={(e) =>
                                        updateProject(project.id, (p) => ({
                                          ...p,
                                          envs: p.envs.map((pe) =>
                                            pe.envId === currentTab
                                              ? { ...pe, commands: e.target.value.split('\n') }
                                              : pe,
                                          ),
                                        }))
                                      }
                                      className="w-full rounded-xl border border-hairline bg-canvas-soft p-2.5 font-mono text-[11px] leading-relaxed text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                                    />
                                  </div>
                                </div>
                              )
                            })()
                          ) : (
                            /* Combo Builds Tab */
                            <div className="space-y-2.5">
                              {project.combos.map((combo) => (
                                <div key={combo.id} className="space-y-2 rounded-xl border border-hairline bg-canvas-soft/50 p-3 dark:border-gray-800 dark:bg-dark-elevated/40">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <input
                                      type="text"
                                      readOnly={!canEdit}
                                      value={combo.label}
                                      onChange={(e) =>
                                        updateProject(project.id, (p) => ({
                                          ...p,
                                          combos: p.combos.map((c) => (c.id === combo.id ? { ...c, label: e.target.value } : c)),
                                        }))
                                      }
                                      className="min-w-[160px] flex-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-xs font-semibold text-ink outline-none dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                                    />
                                    <CustomSelect
                                      size="sm"
                                      disabled={!canEdit}
                                      value={combo.mode}
                                      onChange={(mode) =>
                                        updateProject(project.id, (p) => ({
                                          ...p,
                                          combos: p.combos.map((c) =>
                                            c.id === combo.id
                                              ? { ...c, mode: mode as TemplateComboBuild['mode'] }
                                              : c,
                                          ),
                                        }))
                                      }
                                      options={[
                                        { value: 'sequential', label: 'Chạy tuần tự từng môi trường' },
                                        { value: 'custom-steps', label: 'Lệnh gộp / Multi-tag tùy chỉnh' },
                                      ]}
                                      className="min-w-[200px]"
                                    />
                                    {canEdit && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateProject(project.id, (p) => ({
                                            ...p,
                                            combos: p.combos.filter((c) => c.id !== combo.id),
                                          }))
                                        }
                                        className="rounded p-1 text-ink-muted hover:text-error"
                                      >
                                        <Trash2 size={13} />
                                      </button>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                    <span className="font-semibold text-ink-muted">Môi trường áp dụng:</span>
                                    {project.envs.map((pe) => {
                                      const checked = combo.envIds.includes(pe.envId)
                                      return (
                                        <label key={pe.envId} className="inline-flex cursor-pointer items-center gap-1">
                                          <input
                                            type="checkbox"
                                            disabled={!canEdit}
                                            checked={checked}
                                            onChange={() =>
                                              updateProject(project.id, (p) => ({
                                                ...p,
                                                combos: p.combos.map((c) =>
                                                  c.id === combo.id
                                                    ? {
                                                        ...c,
                                                        envIds: checked
                                                          ? c.envIds.filter((id) => id !== pe.envId)
                                                          : [...c.envIds, pe.envId],
                                                      }
                                                    : c,
                                                ),
                                              }))
                                            }
                                            className="rounded border-hairline text-primary focus:ring-primary"
                                          />
                                          <span>{envMap.get(pe.envId)?.label || pe.envId}</span>
                                        </label>
                                      )
                                    })}
                                  </div>

                                  {combo.mode === 'custom-steps' && (
                                    <div className="space-y-1.5 pt-1">
                                      {combo.steps.map((step, sIdx) => (
                                        <div key={step.id} className="grid gap-1.5 rounded-lg border border-hairline bg-canvas p-2 md:grid-cols-12 dark:border-gray-800 dark:bg-dark">
                                          <input
                                            type="text"
                                            readOnly={!canEdit}
                                            value={step.label}
                                            onChange={(e) =>
                                              updateProject(project.id, (p) => ({
                                                ...p,
                                                combos: p.combos.map((c) =>
                                                  c.id === combo.id
                                                    ? {
                                                        ...c,
                                                        steps: c.steps.map((st, idx) =>
                                                          idx === sIdx ? { ...st, label: e.target.value } : st,
                                                        ),
                                                      }
                                                    : c,
                                                ),
                                              }))
                                            }
                                            placeholder="Nhãn bước"
                                            className="rounded-md border border-hairline bg-canvas-soft px-2 py-1 text-[11px] outline-none md:col-span-3 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                                          />
                                          <input
                                            type="text"
                                            readOnly={!canEdit}
                                            value={step.command}
                                            onChange={(e) =>
                                              updateProject(project.id, (p) => ({
                                                ...p,
                                                combos: p.combos.map((c) =>
                                                  c.id === combo.id
                                                    ? {
                                                        ...c,
                                                        steps: c.steps.map((st, idx) =>
                                                          idx === sIdx ? { ...st, command: e.target.value } : st,
                                                        ),
                                                      }
                                                    : c,
                                                ),
                                              }))
                                            }
                                            placeholder="Lệnh thực thi..."
                                            className="rounded-md border border-hairline bg-canvas-soft px-2 py-1 font-mono text-[11px] outline-none md:col-span-6 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                                          />
                                          <div className="flex items-center gap-1 md:col-span-3">
                                            <CustomSelect
                                              size="sm"
                                              disabled={!canEdit}
                                              value={step.completesEnvId || ''}
                                              onChange={(val) =>
                                                updateProject(project.id, (p) => ({
                                                  ...p,
                                                  combos: p.combos.map((c) =>
                                                    c.id === combo.id
                                                      ? {
                                                          ...c,
                                                          steps: c.steps.map((st, idx) =>
                                                            idx === sIdx
                                                              ? { ...st, completesEnvId: val || undefined }
                                                              : st,
                                                          ),
                                                        }
                                                      : c,
                                                  ),
                                                }))
                                              }
                                              options={[
                                                { value: '', label: 'Không cập nhật ver' },
                                                ...draft.environments.map((env) => ({
                                                  value: env.id,
                                                  label: `Hoàn tất: ${env.label}`,
                                                })),
                                              ]}
                                              className="min-w-0 flex-1"
                                            />
                                            {canEdit && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  updateProject(project.id, (p) => ({
                                                    ...p,
                                                    combos: p.combos.map((c) =>
                                                      c.id === combo.id
                                                        ? { ...c, steps: c.steps.filter((_, idx) => idx !== sIdx) }
                                                        : c,
                                                    ),
                                                  }))
                                                }
                                                className="rounded p-1 text-ink-muted hover:text-error"
                                              >
                                                <X size={12} />
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      ))}
                                      {canEdit && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            updateProject(project.id, (p) => ({
                                              ...p,
                                              combos: p.combos.map((c) =>
                                                c.id === combo.id
                                                  ? {
                                                      ...c,
                                                      steps: [
                                                        ...c.steps,
                                                        {
                                                          id: `step-${Date.now()}`,
                                                          label: `Bước ${c.steps.length + 1}`,
                                                          command: '',
                                                        },
                                                      ],
                                                    }
                                                  : c,
                                              ),
                                            }))
                                          }
                                          className="inline-flex items-center gap-1 rounded-lg border border-primary/30 px-2 py-1 text-[11px] font-semibold text-primary hover:bg-primary/10"
                                        >
                                          <Plus size={11} /> Thêm bước
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              ))}
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateProject(project.id, (p) => ({
                                      ...p,
                                      combos: [
                                        ...p.combos,
                                        {
                                          id: `${project.id}-combo-${Date.now()}`,
                                          label: 'Build gộp',
                                          envIds: p.envs.map((pe) => pe.envId),
                                          mode: 'sequential',
                                          steps: [],
                                        },
                                      ],
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary hover:text-white"
                                >
                                  <Plus size={11} /> Thêm nút Build gộp (Combo)
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })
                )}
              </div>
            </div>

            {/* 3. Setup Items */}
            <div className="overflow-hidden rounded-xl border border-hairline dark:border-gray-800">
              <button
                type="button"
                onClick={() => setSetupOpen((v) => !v)}
                className="flex w-full items-center justify-between px-3.5 py-2.5 text-left hover:bg-canvas-soft/50 dark:hover:bg-dark/40"
              >
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-muted">
                  <ShieldCheck size={14} className="text-amber-500" />
                  3. Lệnh chuẩn bị 1 lần ({visibleSetupCount}/{draft.setupItems.length} hiện trang chủ)
                </span>
                {setupOpen ? <ChevronUp size={15} className="text-ink-muted" /> : <ChevronDown size={15} className="text-ink-muted" />}
              </button>
              {setupOpen && (
                <div className="space-y-3 border-t border-hairline p-3.5 dark:border-gray-800">
                  {draft.setupItems.map((item, idx) => (
                    <div key={item.id} className="space-y-2 rounded-xl border border-hairline bg-canvas p-3 dark:border-gray-800 dark:bg-dark">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          readOnly={!canEdit}
                          value={item.name}
                          onChange={(e) =>
                            mutateSchema((prev) => ({
                              ...prev,
                              setupItems: prev.setupItems.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s)),
                            }))
                          }
                          className="min-w-[180px] flex-1 rounded-lg border border-hairline bg-canvas-soft px-2.5 py-1 text-xs font-semibold outline-none dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                        />
                        <CustomSelect
                          size="sm"
                          disabled={!canEdit}
                          value={item.cwdMode}
                          onChange={(val) =>
                            mutateSchema((prev) => ({
                              ...prev,
                              setupItems: prev.setupItems.map((s, i) =>
                                i === idx ? { ...s, cwdMode: val as TemplateSetupItem['cwdMode'] } : s,
                              ),
                            }))
                          }
                          options={[
                            { value: 'root', label: 'Chạy tại Workspace Root' },
                            { value: 'pick-fe', label: 'Chọn repo FE' },
                            { value: 'pick-project', label: 'Chọn bất kỳ project' },
                          ]}
                          className="min-w-[180px]"
                        />
                        <label className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                          <input
                            type="checkbox"
                            disabled={!canEdit}
                            checked={item.maskSecrets}
                            onChange={(e) =>
                              mutateSchema((prev) => ({
                                ...prev,
                                setupItems: prev.setupItems.map((s, i) =>
                                  i === idx ? { ...s, maskSecrets: e.target.checked } : s,
                                ),
                              }))
                            }
                            className="rounded border-hairline text-primary"
                          />
                          Che mật khẩu
                        </label>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              const shown = isVisibleOnHome(item)
                              mutateSchema((prev) => ({
                                ...prev,
                                setupItems: prev.setupItems.map((s, i) =>
                                  i === idx ? { ...s, showOnHome: !shown } : s,
                                ),
                              }))
                            }}
                            className={cn(
                              'rounded p-1 transition',
                              isVisibleOnHome(item)
                                ? 'text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400'
                                : 'text-ink-muted hover:text-primary',
                            )}
                            title={isVisibleOnHome(item) ? 'Đang hiện ở trang chủ (bấm để ẩn)' : 'Đang ẩn khỏi trang chủ (bấm để hiện)'}
                          >
                            {isVisibleOnHome(item) ? <Eye size={13} /> : <EyeOff size={13} />}
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              mutateSchema((prev) => ({
                                ...prev,
                                setupItems: prev.setupItems.filter((_, i) => i !== idx),
                              }))
                            }
                            className="rounded p-1 text-ink-muted hover:text-error"
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={2}
                        readOnly={!canEdit}
                        value={item.commands.join('\n')}
                        onChange={(e) =>
                          mutateSchema((prev) => ({
                            ...prev,
                            setupItems: prev.setupItems.map((s, i) =>
                              i === idx ? { ...s, commands: e.target.value.split('\n') } : s,
                            ),
                          }))
                        }
                        className="w-full rounded-lg border border-hairline bg-canvas-soft p-2 font-mono text-[11px] outline-none dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                      />
                    </div>
                  ))}
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() =>
                        mutateSchema((prev) => ({
                          ...prev,
                          setupItems: [
                            ...prev.setupItems,
                            {
                              id: `setup-${Date.now()}`,
                              name: 'Lệnh chuẩn bị mới',
                              cwdMode: 'root',
                              commands: [''],
                              maskSecrets: false,
                            },
                          ],
                        }))
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary hover:text-white"
                    >
                      <Plus size={11} /> Thêm lệnh chuẩn bị
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right-side Variables Panel */}
          <aside className="flex w-full shrink-0 flex-col border-t border-hairline bg-canvas-soft/60 lg:w-80 lg:border-l lg:border-t-0 dark:border-gray-800 dark:bg-dark-elevated/60">
            <div className="space-y-2 border-b border-hairline px-3 py-2.5 dark:border-gray-800">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink dark:text-gray-100">
                  <Variable size={13} className="text-primary" />
                  Biến ({groupedVariables.totalShown}/{draft.variables.length})
                </span>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setAddingVar((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary hover:text-white"
                  >
                    <Plus size={10} /> Biến
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setVarScopeMode('all')}
                  className={cn(
                    'flex-1 rounded-md px-2 py-0.5 text-[10px] font-semibold transition',
                    varScopeMode === 'all'
                      ? 'bg-primary text-white'
                      : 'bg-canvas text-ink-muted hover:text-ink dark:bg-dark',
                  )}
                >
                  Tất cả ({draft.variables.length})
                </button>
                <button
                  type="button"
                  disabled={!activeExpandedProject}
                  onClick={() => setVarScopeMode('active')}
                  className={cn(
                    'flex-1 rounded-md px-2 py-0.5 text-[10px] font-semibold transition disabled:opacity-40',
                    varScopeMode === 'active'
                      ? 'bg-primary text-white'
                      : 'bg-canvas text-ink-muted hover:text-ink dark:bg-dark',
                  )}
                  title={activeExpandedProject ? `Lọc biến của ${activeExpandedProject.name} + Global` : 'Mở 1 dự án để lọc'}
                >
                  Dự án đang mở
                </button>
              </div>
              {draft.variables.length > 6 && (
                <div className="relative flex items-center">
                  <Search size={11} className="pointer-events-none absolute left-2 text-ink-muted" />
                  <input
                    type="text"
                    value={varSearch}
                    onChange={(e) => setVarSearch(e.target.value)}
                    placeholder="Tìm biến..."
                    className="w-full rounded-md border border-hairline bg-canvas py-1 pl-6 pr-2 font-mono text-[10px] text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                </div>
              )}
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto p-2.5">
              {addingVar && (
                <form
                  onSubmit={handleAddVariable}
                  className="space-y-1.5 rounded-lg border border-primary/30 bg-primary/5 p-2 dark:bg-primary/10"
                >
                  <input
                    type="text"
                    autoFocus
                    value={newVarKey}
                    onChange={(e) => setNewVarKey(e.target.value)}
                    placeholder="KEY (vd: REGISTRY)"
                    className="w-full rounded-md border border-hairline bg-canvas px-2 py-1 font-mono text-[11px] outline-none dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                  <input
                    type="text"
                    value={newVarValue}
                    onChange={(e) => setNewVarValue(e.target.value)}
                    placeholder="Giá trị"
                    className="w-full rounded-md border border-hairline bg-canvas px-2 py-1 font-mono text-[11px] outline-none dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                  />
                  <div className="flex items-center justify-between">
                    <label className="inline-flex items-center gap-1 text-[10px] text-ink-muted">
                      <input
                        type="checkbox"
                        checked={newVarNumeric}
                        onChange={(e) => setNewVarNumeric(e.target.checked)}
                        className="rounded border-hairline text-primary"
                      />
                      Số (+1 được)
                    </label>
                    <button type="submit" className="rounded-md bg-primary px-2 py-0.5 text-[10px] font-semibold text-white">
                      Thêm
                    </button>
                  </div>
                </form>
              )}

              {activeProfile && visiblePathEnvEntries.length > 0 && (
                <div className="space-y-1">
                  <p className="px-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                    Đường dẫn ({activeProfile.name}) ({visiblePathEnvEntries.length})
                  </p>
                  {visiblePathEnvEntries.map((entry) => {
                    const isRoot = entry.scope === 'workspace-root'
                    const hasOverride = !isRoot && Boolean(entry.overrideValue)
                    return (
                      <div
                        key={entry.key}
                        className="flex items-center gap-1 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-2 py-1.5 dark:bg-emerald-500/10"
                        title={`cwd: ${entry.resolvedPath || '(chưa đặt)'}`}
                      >
                        <span className="shrink-0 rounded bg-emerald-500/20 px-1 py-0.5 text-[8px] font-bold uppercase text-emerald-800 dark:text-emerald-200">
                          {isRoot ? 'ROOT' : 'PATH'}
                        </span>
                        <code
                          className="min-w-0 max-w-[110px] shrink-0 truncate font-mono text-[10px] font-semibold text-ink dark:text-gray-100"
                          title={entry.key}
                        >
                          {entry.key}
                        </code>
                        <input
                          type="text"
                          value={isRoot ? activeProfile.workspaceRoot : entry.overrideValue}
                          onChange={(e) => {
                            if (isRoot) onChangeWorkspaceRoot?.(e.target.value)
                            else if (entry.projectId) onSavePathOverride?.(entry.projectId, e.target.value)
                          }}
                          placeholder={isRoot ? 'C:\\Work\\...' : entry.defaultRelativePath || '(root)'}
                          className="min-w-0 flex-1 rounded border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
                        />
                        {hasOverride && entry.projectId && (
                          <button
                            type="button"
                            onClick={() => onSavePathOverride?.(entry.projectId!, '')}
                            className="shrink-0 rounded p-0.5 text-ink-muted hover:text-error"
                            title="Xoá override"
                          >
                            <X size={10} />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}

              {groupedVariables.groups.length === 0 ? (
                <p className="py-4 text-center text-[11px] text-ink-muted">Không có biến phù hợp.</p>
              ) : (
                groupedVariables.groups.map((grp) => (
                  <div key={grp.id} className="space-y-1">
                    <p className="px-0.5 text-[9px] font-bold uppercase tracking-wider text-ink-muted">
                      {grp.label} ({grp.items.length})
                    </p>
                    {grp.items.map((v) => {
                      const envMeta = v.envId ? envMap.get(v.envId) : undefined
                      return (
                        <div
                          key={v.key}
                          className="flex items-center gap-1 rounded-lg border border-hairline bg-canvas px-2 py-1.5 dark:border-gray-800 dark:bg-dark"
                        >
                          {envMeta && (
                            <span className={cn('shrink-0 rounded px-1 py-0.5 text-[8px] font-bold uppercase', ENV_COLOR_STYLES[envMeta.color].badge)}>
                              {envMeta.label}
                            </span>
                          )}
                          <input
                            type="text"
                            readOnly={!canEdit}
                            defaultValue={v.key}
                            onBlur={(e) => {
                              if (e.target.value !== v.key) handleRenameVarInDraft(v.key, e.target.value)
                            }}
                            title={v.key}
                            className="min-w-0 flex-1 bg-transparent font-mono text-[10px] font-semibold text-ink outline-none focus:text-primary dark:text-gray-100"
                          />
                          {v.prefix && (
                            <span className="shrink-0 font-mono text-[10px] text-ink-muted">{v.prefix}</span>
                          )}
                          <input
                            type="text"
                            readOnly={!canEdit}
                            value={v.value}
                            onChange={(e) =>
                              mutateSchema((prev) => ({
                                ...prev,
                                variables: prev.variables.map((item) =>
                                  item.key === v.key
                                    ? { ...item, value: e.target.value, isNumeric: /^-?\d+$/.test(e.target.value.trim()) }
                                    : item,
                                ),
                              }))
                            }
                            className={cn(
                              'rounded border border-hairline bg-canvas-soft px-1.5 py-0.5 font-mono text-[11px] font-semibold outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100',
                              v.isNumeric ? 'w-12 text-center' : 'w-20',
                            )}
                          />
                          {canEdit && v.isNumeric && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  const next = incrementNumericString(v.value, -1)
                                  if (next !== null) {
                                    mutateSchema((prev) => ({
                                      ...prev,
                                      variables: prev.variables.map((item) => (item.key === v.key ? { ...item, value: next } : item)),
                                    }))
                                  }
                                }}
                                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-hairline bg-canvas-soft text-ink-muted hover:text-primary dark:border-gray-700"
                                title="Giảm 1"
                              >
                                <Minus size={9} />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const next = incrementNumericString(v.value, 1)
                                  if (next !== null) {
                                    mutateSchema((prev) => ({
                                      ...prev,
                                      variables: prev.variables.map((item) => (item.key === v.key ? { ...item, value: next } : item)),
                                    }))
                                  }
                                }}
                                className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-primary/30 bg-primary/10 text-primary hover:bg-primary hover:text-white"
                                title="Tăng 1"
                              >
                                <Plus size={9} />
                              </button>
                            </>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() =>
                                mutateSchema((prev) => ({
                                  ...prev,
                                  variables: prev.variables.filter((item) => item.key !== v.key),
                                }))
                              }
                              className="shrink-0 rounded p-0.5 text-ink-muted hover:text-error"
                              title="Xoá biến"
                            >
                              <Trash2 size={10} />
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>
      )}
      </section>
    </div>
  )
}
