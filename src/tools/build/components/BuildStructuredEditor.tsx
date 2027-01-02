import { TemplateTabs } from './TemplateTabs'
import { TemplateEnvironments } from './TemplateEnvironments'
import { ProjectFilters } from './ProjectFilters'
import { useTemplateVariables } from './useTemplateVariables'
import { ConfigSelector } from './ConfigSelector'
import { LegacyTemplate } from './LegacyTemplate'
import { ProjectListEditor } from './ProjectListEditor'
import { TemplateVariablesEditor } from './TemplateVariablesEditor'
import { BuildSetupEditor } from './BuildSetupEditor'
import { useEffect, useMemo, useState } from 'react'
import {
  Check, Code2, FolderGit2,
  FolderOpen, Loader2, Monitor,
  Plus,
  Save,
  Search, Trash2,
  Variable
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { ApiError } from '@/shared/lib/apiClient'
import { cn } from '@/shared/utils/cn'
import { countWords, updateNote } from '@/tools/notes/services/noteService'
import type { Note } from '@/tools/notes/types/note'
import {
  sanitizeEnvKey
} from '../buildNoteParser'
import {
  createEmptyProject,
  isVisibleOnHome,
  parseStructuredTemplateJson,
  renameSchemaVariable, resolveProjectTabId,
  resolveSchemaTabs,
  serializeBuildTemplateSchema,
  type BuildConfigType,
  type BuildTemplateSchema,
  type EnvBadgeColor,
  type ProjectKind, type TemplateProject, type TemplateVariable
} from '../buildTemplateSchema'
import { type BuildMachineProfile } from '../localBuildAgentClient'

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

  const { overrideCount, projectPathEnvMap, groupedVariables, visiblePathEnvEntries } = useTemplateVariables({ varSearch, activeExpandedProject, draft, varScopeMode, activeProfile })

  const configSelectorBar = allConfigs.length > 0 ? (
    <ConfigSelector
      allConfigs={allConfigs}
      note={note}
      activeHomeConfigId={activeHomeConfigId}
      onSelectConfig={onSelectConfig}
      onPinConfigToHome={onPinConfigToHome}
      onDeleteConfig={onDeleteConfig}
      onOpenCreateConfig={onOpenCreateConfig}
    />
  ) : null

  // Legacy HTML Note Banner: one-click promote to explicit structured config (no raw HTML editor)
  if (!isStructured) {
    return (
      <LegacyTemplate
        configSelectorBar={configSelectorBar}
        converting={converting}
        handleConvertClick={handleConvertClick}
        onDelete={onDelete}
        draft={draft}
      />
    )
  }

  return (
    <div className="space-y-3">
      {configSelectorBar}
      <section className="overflow-hidden rounded-2xl border border-line bg-panel shadow-sm">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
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
            className="min-w-[180px] flex-1 rounded-xl border border-line bg-ground px-3 py-1.5 text-lg text-ink outline-none focus:border-accent"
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
            className="w-48 rounded-xl border border-line bg-ground px-2.5 py-1.5 font-mono text-[11px] text-ink-muted outline-none focus:border-accent focus:text-ink"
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
                ? 'border-accent/40 bg-accent/15 text-accent-text'
                : 'border-line bg-rail text-ink-muted hover:text-accent-text',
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
                  ? 'bg-accent text-white shadow-sm hover:bg-accent-hover'
                  : 'border border-line bg-rail text-ink-muted/70',
              )}
            >
              {saving ? <Loader2 size={13} className="animate-spin" /> : !isDirty ? <Check size={13} className="text-status-ok" /> : <Save size={13} />}
              <span>{saving ? 'Đang lưu...' : !isDirty ? 'Đã lưu' : 'Lưu Cấu hình'}</span>
            </button>
          )}
          {isOwner && onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="rounded-xl border border-line bg-rail p-1.5 text-ink-muted hover:border-status-err/40 hover:text-status-err"
              title="Xoá cấu hình"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Per-Profile Local Path Bar for This Config */}
      {!jsonMode && activeProfile && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-rail px-4 py-2">
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-ink">
            <Monitor size={13} className="text-accent-text" />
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
            <span className="rounded-md bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent-text">
              {activeProfile.name}
            </span>
          )}
          <div className="flex min-w-[220px] flex-1 items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 py-1">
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
              className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-ink outline-none placeholder:text-ink-muted/60"
            />
          </div>
          <span
            className={cn(
              'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold',
              overrideCount > 0
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'bg-ground text-ink-muted',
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
            className="w-full rounded-xl border border-line bg-ground p-3.5 font-mono text-xs leading-relaxed text-ink outline-none focus:border-accent"
          />
        </div>
      ) : (
        <div className="flex flex-col lg:flex-row">
          {/* Main Left Configurator */}
          <div className="min-w-0 flex-1 space-y-4 p-3.5 sm:p-4">
            {/* 0 & 1 Compact 2-Column Top Strip: Tabs + Environments */}
            <div className="grid gap-3 md:grid-cols-2">
              {/* Left card: Dynamic Tabs */}
              <TemplateTabs
                newTabLabel={newTabLabel}
                draft={draft}
                newTabConfigType={newTabConfigType}
                newTabColor={newTabColor}
                mutateSchema={mutateSchema}
                setNewTabLabel={setNewTabLabel}
                setAddingTab={setAddingTab}
                schemaTabs={schemaTabs}
                canEdit={canEdit}
                addingTab={addingTab}
                setNewTabConfigType={setNewTabConfigType}
                setNewTabColor={setNewTabColor}
              />

              {/* Right card: Environments */}
              <TemplateEnvironments
                newEnvId={newEnvId}
                draft={draft}
                newEnvLabel={newEnvLabel}
                newEnvColor={newEnvColor}
                mutateSchema={mutateSchema}
                setNewEnvId={setNewEnvId}
                setNewEnvLabel={setNewEnvLabel}
                setAddingEnv={setAddingEnv}
                canEdit={canEdit}
                addingEnv={addingEnv}
                setNewEnvColor={setNewEnvColor}
              />
            </div>

            {/* 2. Projects / Services */}
            <div className="space-y-2.5 border-t border-line pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink">
                  <FolderGit2 size={14} className="text-accent-text" />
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
                <ProjectFilters
                  setEditorTabFilter={setEditorTabFilter}
                  editorTabFilter={editorTabFilter}
                  draft={draft}
                  schemaTabs={schemaTabs}
                  projectGroups={projectGroups}
                  setEditorGroupFilter={setEditorGroupFilter}
                  editorGroupFilter={editorGroupFilter}
                  editorSearch={editorSearch}
                  setEditorSearch={setEditorSearch}
                />
              )}

              <ProjectListEditor
                filteredDraftProjects={filteredDraftProjects}
                expandedProjectId={expandedProjectId}
                activeProjectSubTab={activeProjectSubTab}
                draft={draft}
                schemaTabs={schemaTabs}
                tabMap={tabMap}
                projectPathEnvMap={projectPathEnvMap}
                activeProfile={activeProfile}
                advancedProjectMeta={advancedProjectMeta}
                setExpandedProjectId={setExpandedProjectId}
                envMap={envMap}
                canEdit={canEdit}
                isProjectsFiltered={isProjectsFiltered}
                moveProject={moveProject}
                updateProject={updateProject}
                mutateSchema={mutateSchema}
                onSavePathOverride={onSavePathOverride}
                setAdvancedProjectMeta={setAdvancedProjectMeta}
                setActiveProjectSubTab={setActiveProjectSubTab}
              />
            </div>

            {/* 3. Setup Items */}
            <BuildSetupEditor
              setSetupOpen={setSetupOpen}
              visibleSetupCount={visibleSetupCount}
              draft={draft}
              setupOpen={setupOpen}
              canEdit={canEdit}
              mutateSchema={mutateSchema}
            />
          </div>

          {/* Right-side Variables Panel */}
          <aside className="flex w-full shrink-0 flex-col border-t border-line bg-rail lg:w-80 lg:border-l lg:border-t-0">
            <div className="space-y-2 border-b border-line px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink">
                  <Variable size={13} className="text-accent-text" />
                  Biến ({groupedVariables.totalShown}/{draft.variables.length})
                </span>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setAddingVar((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent-text hover:bg-accent-hover hover:text-white"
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
                      ? 'bg-accent text-white'
                      : 'bg-ground text-ink-muted hover:text-ink',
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
                      ? 'bg-accent text-white'
                      : 'bg-ground text-ink-muted hover:text-ink',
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
                    className="w-full rounded-md border border-line bg-ground py-1 pl-6 pr-2 font-mono text-[10px] text-ink outline-none focus:border-accent"
                  />
                </div>
              )}
            </div>

            <TemplateVariablesEditor
              addingVar={addingVar}
              handleAddVariable={handleAddVariable}
              newVarKey={newVarKey}
              setNewVarKey={setNewVarKey}
              newVarValue={newVarValue}
              setNewVarValue={setNewVarValue}
              newVarNumeric={newVarNumeric}
              setNewVarNumeric={setNewVarNumeric}
              activeProfile={activeProfile}
              visiblePathEnvEntries={visiblePathEnvEntries}
              onChangeWorkspaceRoot={onChangeWorkspaceRoot}
              onSavePathOverride={onSavePathOverride}
              groupedVariables={groupedVariables}
              envMap={envMap}
              canEdit={canEdit}
              handleRenameVarInDraft={handleRenameVarInDraft}
              mutateSchema={mutateSchema}
            />
          </aside>
        </div>
      )}
      </section>
    </div>
  )
}
