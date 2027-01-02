import { SharedEnvTable } from './SharedEnvTable'
import { WorkspacePathsTable } from './WorkspacePathsTable'
import { EnvironmentMenu } from './EnvironmentMenu'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  Copy, FolderOpen,
  Loader2,
  Minus,
  MoreHorizontal, Plus, Save, Sparkles
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import { incrementNumericString } from '../buildNoteParser'
import type { BuildMachineProfile, ProfilePathEnvEntry } from '../buildProfiles'
import type { BuildTemplateSchema, TemplateVariable } from '../buildTemplateSchema'
import { ENV_COLOR_STYLES } from '../buildEnvColors'
import type { CloudSharedEnvItem } from '../buildApiClient'

interface BuildEnvTabProps {
  schema: BuildTemplateSchema
  envDrafts: Record<string, string>
  savingEnv: boolean
  canEdit: boolean
  isAdmin?: boolean
  sharedEnv?: CloudSharedEnvItem[]
  legacyEnvVarsCount?: number
  onMigrateLegacyEnv?: () => void
  onUpsertSharedEnv?: (key: string, payload: { value: string; isSecret: boolean; description?: string }) => Promise<void>
  onDeleteSharedEnv?: (key: string) => Promise<void>
  profiles: BuildMachineProfile[]
  activeProfile: BuildMachineProfile
  configTitle?: string
  pathEnvEntries: ProfilePathEnvEntry[]
  onChangeDraft: (key: string, value: string) => void
  onSaveUpdates: (updates: Record<string, string>) => void
  onRenameKey: (oldKey: string, newKey: string) => void
  onSelectProfile: (profileId: string) => void
  onChangeWorkspaceRoot: (nextRoot: string) => void
  onSavePathOverride: (projectId: string, nextPath: string) => void
  onRemovePathOverride: (projectId: string) => void
  onUpdateProfileEnvVars: (nextEnvVars: Record<string, string>) => void
  canAiDetectPaths?: boolean
  aiDetectingPaths?: boolean
  onAiDetectPaths?: () => void
}

export type EnvCtxMenuState =
  | {
      section: 'template'
      x: number
      y: number
      align: 'start' | 'end'
      item: TemplateVariable
      currentVal: string
    }
  | {
      section: 'shared'
      x: number
      y: number
      align: 'start' | 'end'
      item: CloudSharedEnvItem
      currentVal: string
    }
  | {
      section: 'path'
      x: number
      y: number
      align: 'start' | 'end'
      entry: ProfilePathEnvEntry
      isRoot: boolean
      hasCustomOverride: boolean
    }
  | {
      section: 'profile'
      x: number
      y: number
      align: 'start' | 'end'
      key: string
      value: string
      isSecret: boolean
    }

const SECRET_PROFILE_KEY_RE = /TOKEN|SECRET|PASSWORD|PASS/i



function BuildEnvTabInner({
  schema,
  envDrafts,
  savingEnv,
  canEdit,
  isAdmin = false,
  sharedEnv = [],
  legacyEnvVarsCount = 0,
  onMigrateLegacyEnv,
  onUpsertSharedEnv,
  onDeleteSharedEnv,
  profiles,
  activeProfile,
  configTitle,
  pathEnvEntries,
  onChangeDraft,
  onSaveUpdates,
  onRenameKey,
  onSelectProfile,
  onChangeWorkspaceRoot,
  onSavePathOverride,
  onRemovePathOverride,
  onUpdateProfileEnvVars,
  canAiDetectPaths = false,
  aiDetectingPaths = false,
  onAiDetectPaths,
}: BuildEnvTabProps) {
  const [renamingKey, setRenamingKey] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [newProfileKey, setNewProfileKey] = useState('')
  const [newProfileValue, setNewProfileValue] = useState('')
  const [newSharedKey, setNewSharedKey] = useState('')
  const [newSharedValue, setNewSharedValue] = useState('')
  const [newSharedSecret, setNewSharedSecret] = useState(false)
  const [newSharedDesc, setNewSharedDesc] = useState('')
  const [sharedSearch, setSharedSearch] = useState('')
  const [sharedDrafts, setSharedDrafts] = useState<Record<string, string>>({})
  const focusedSharedKeyRef = useRef<string | null>(null)
  const sharedInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const pathInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const profileInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(() => new Set())
  const [ctxMenu, setCtxMenu] = useState<EnvCtxMenuState | null>(null)

  useEffect(() => {
    setSharedDrafts((prev) => {
      if (Object.keys(prev).length === 0) return prev
      const validKeys = new Set(sharedEnv.map((i) => i.envKey))
      let changed = false
      const next: Record<string, string> = {}
      for (const [k, v] of Object.entries(prev)) {
        if (validKeys.has(k) && focusedSharedKeyRef.current === k) {
          next[k] = v
        } else {
          changed = true
        }
      }
      return changed ? next : prev
    })
  }, [sharedEnv])

  const dirtyCount = Object.keys(envDrafts).length
  const profileEnvEntries = Object.entries(activeProfile.envVars ?? {})
  const filteredSharedEnv = useMemo(() => {
    const q = sharedSearch.trim().toLowerCase()
    if (!q) return sharedEnv
    return sharedEnv.filter(
      (item) =>
        item.envKey.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q),
    )
  }, [sharedEnv, sharedSearch])

  async function handleAddSharedEnv(e: React.FormEvent) {
    e.preventDefault()
    if (!onUpsertSharedEnv) return
    const cleanKey = newSharedKey
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
    if (!cleanKey || !/^[A-Z_][A-Z0-9_]*$/.test(cleanKey)) {
      toast.error('Tên biến chỉ gồm A-Z, 0-9, _')
      return
    }
    await onUpsertSharedEnv(cleanKey, {
      value: newSharedValue,
      isSecret: newSharedSecret,
      description: newSharedDesc.trim(),
    })
    setNewSharedKey('')
    setNewSharedValue('')
    setNewSharedSecret(false)
    setNewSharedDesc('')
  }

  function handleAddProfileEnv(e: React.FormEvent) {
    e.preventDefault()
    const cleanKey = newProfileKey
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
    if (!cleanKey || !/^[A-Z_][A-Z0-9_]*$/.test(cleanKey)) return
    onUpdateProfileEnvVars({
      ...(activeProfile.envVars ?? {}),
      [cleanKey]: newProfileValue,
    })
    setNewProfileKey('')
    setNewProfileValue('')
  }

  function handleCopyPlaceholder(key: string) {
    const text = `{{${key}}}`
    void navigator.clipboard
      .writeText(text)
      .then(() => toast.success(`Đã copy ${text}`))
      .catch(() => toast.error('Không thể copy vào clipboard'))
  }

  function handleCopyValue(value: string, label: string) {
    void navigator.clipboard
      .writeText(value)
      .then(() => toast.success(`Đã copy giá trị ${label}`))
      .catch(() => toast.error('Không thể copy vào clipboard'))
  }

  function shouldSkipContextMenu(e: React.MouseEvent<HTMLElement>) {
    const target = e.target as HTMLElement | null
    return Boolean(target?.closest('input, textarea'))
  }

  function toggleRevealKey(rk: string) {
    setRevealedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(rk)) next.delete(rk)
      else next.add(rk)
      return next
    })
  }

  const envMap = useMemo(() => new Map(schema.environments.map((e) => [e.id, e])), [schema.environments])
  const projectMap = useMemo(() => new Map(schema.projects.map((p) => [p.id, p])), [schema.projects])

  return (
    <section className="space-y-5">
      {/* Section 1: Template Variables */}
      <div className="rounded-2xl border border-line bg-panel p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-sans text-base font-semibold text-ink">
              Biến Version &amp; Cấu hình chung ({schema.variables.length})
            </h2>
            <p className="text-xs text-ink-muted">
              Mọi biến dùng chung theo dạng <code className="rounded border border-line bg-ground px-1 font-mono text-ink">{'{{KEY}}'}</code> — khi build thành công, biến gắn với môi trường đó tự động cập nhật (và đồng bộ về Note thủ công nếu có liên kết).
            </p>
          </div>
          {canEdit && dirtyCount > 0 && (
            <button
              type="button"
              disabled={savingEnv}
              onClick={() => onSaveUpdates(envDrafts)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-accent-hover disabled:opacity-50"
            >
              {savingEnv ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
              <span>Lưu tất cả ({dirtyCount})</span>
            </button>
          )}
        </div>

        {!canEdit && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-500/35 bg-ground px-3.5 py-2 text-xs text-ink-body">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
            <span>Bạn đang ở chế độ chỉ xem với template này nên không thể lưu thay đổi lên bản chung.</span>
          </div>
        )}

        {schema.variables.length === 0 ? (
          <p className="py-8 text-center text-sm text-ink-muted">
            Chưa có biến Version/Cấu hình nào. Vào tab <strong>Cấu hình</strong> để thêm biến mới.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-line text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  <th className="py-2 pr-3">Tên biến (Env Key)</th>
                  <th className="py-2 pr-3">Dự án / Service</th>
                  <th className="py-2 pr-3">Môi trường</th>
                  <th className="py-2 pr-3">Giá trị</th>
                  <th className="py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line ">
                {schema.variables.map((item: TemplateVariable) => {
                  const draft = envDrafts[item.key]
                  const currentVal = draft !== undefined ? draft : item.value
                  const isDirty = draft !== undefined && draft !== item.value
                  const envMeta = item.envId ? envMap.get(item.envId) : undefined
                  const projMeta = item.projectId ? projectMap.get(item.projectId) : undefined
                  return (
                    <tr
                      key={item.key}
                      onContextMenu={(e) => {
                        if (shouldSkipContextMenu(e)) return
                        e.preventDefault()
                        setCtxMenu({
                          section: 'template',
                          x: e.clientX,
                          y: e.clientY,
                          align: 'start',
                          item,
                          currentVal,
                        })
                      }}
                      className="group transition hover:bg-rail"
                    >
                      <td className="py-2.5 pr-3">
                        {renamingKey === item.key ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              autoFocus
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  onRenameKey(item.key, renameDraft)
                                  setRenamingKey(null)
                                }
                                if (e.key === 'Escape') setRenamingKey(null)
                              }}
                              className="w-44 rounded-md border border-accent/50 bg-ground px-1.5 py-0.5 font-mono text-xs text-ink outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                onRenameKey(item.key, renameDraft)
                                setRenamingKey(null)
                              }}
                              className="rounded-md bg-accent px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              OK
                            </button>
                          </div>
                        ) : (
                          <code className="font-mono font-semibold text-ink">
                            {item.key}
                          </code>
                        )}
                      </td>
                      <td className="max-w-[200px] truncate py-2.5 pr-3 text-ink-muted">
                        {projMeta ? projMeta.name : item.label || 'Global (dùng chung)'}
                      </td>
                      <td className="py-2.5 pr-3">
                        {envMeta ? (
                          <span className="inline-flex items-center gap-1 rounded border border-line bg-ground px-1.5 py-0.5 text-[10px] font-medium uppercase text-ink-body">
                            <span className={cn('h-1.5 w-1.5 rounded-full', ENV_COLOR_STYLES[envMeta.color].dot)} />
                            {envMeta.label}
                          </span>
                        ) : (
                          <span className="text-ink-muted">All</span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-1">
                          {item.prefix && (
                            <span className="font-mono text-ink-muted">{item.prefix}</span>
                          )}
                          <input
                            type="text"
                            readOnly={!canEdit}
                            value={currentVal}
                            onChange={(e) => onChangeDraft(item.key, e.target.value)}
                            className={cn(
                              'w-32 rounded-md border bg-ground px-2 py-1 font-mono text-xs font-semibold text-ink outline-none focus:border-accent',
                              isDirty ? 'border-accent' : 'border-line',
                            )}
                          />
                          {canEdit && item.isNumeric && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  const next = incrementNumericString(currentVal, -1)
                                  if (next !== null) onChangeDraft(item.key, next)
                                }}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-line bg-ground text-ink-muted hover:text-ink"
                                title="Giảm"
                              >
                                <Minus size={11} />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const next = incrementNumericString(currentVal, 1)
                                  if (next !== null) onChangeDraft(item.key, next)
                                }}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-line bg-ground text-ink-muted hover:text-ink"
                                title="Tăng"
                              >
                                <Plus size={11} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          {canEdit && isDirty && (
                            <button
                              type="button"
                              disabled={savingEnv}
                              onClick={() => onSaveUpdates({ [item.key]: currentVal })}
                              className="inline-flex items-center gap-1 rounded-lg border border-accent/40 bg-ground px-2 py-1 text-[11px] font-semibold text-accent-text hover:bg-accent-hover hover:text-white disabled:opacity-45"
                            >
                              <Save size={11} /> Lưu
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleCopyPlaceholder(item.key)}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-panel hover:text-accent-text"
                            title={`Copy {{${item.key}}}`}
                            aria-label={`Copy {{${item.key}}}`}
                          >
                            <Copy size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect()
                              setCtxMenu({
                                section: 'template',
                                x: rect.right,
                                y: rect.bottom + 4,
                                align: 'end',
                                item,
                                currentVal,
                              })
                            }}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-panel hover:text-ink sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover:opacity-100"
                            title="Thêm tác vụ"
                            aria-label={`Tác vụ cho ${item.key}`}
                          >
                            <MoreHorizontal size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Section 2: Shared Global Env (ALL accounts with buildTool) */}
      <div className="rounded-2xl border border-line bg-panel p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-sans text-base font-semibold text-ink">
              Env Dùng Chung — Tất cả Account ({sharedEnv.length})
            </h2>
            <p className="text-xs text-ink-muted">
              Dùng chung cho toàn bộ tài khoản có quyền Build Tool (mã hoá secret at-rest). Thứ tự ưu tiên: <strong>Override tại card &gt; Biến Template &gt; Path Profile &gt; Env Dùng Chung</strong>.
            </p>
          </div>
          {legacyEnvVarsCount > 0 && onMigrateLegacyEnv && (
            <button
              type="button"
              onClick={onMigrateLegacyEnv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-ground px-3 py-1.5 text-xs font-medium text-ink hover:border-amber-500"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              Di trú {legacyEnvVarsCount} biến cũ từ trình duyệt
            </button>
          )}
        </div>

        {isAdmin && onUpsertSharedEnv && (
          <form onSubmit={(e) => void handleAddSharedEnv(e)} className="mb-3 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newSharedKey}
              onChange={(e) => setNewSharedKey(e.target.value)}
              placeholder="TEN_BIEN_CHUNG (vd: API_BASE_URL)"
              className="w-52 rounded-xl border border-line bg-ground px-3 py-1.5 font-mono text-xs uppercase outline-none focus:border-accent"
            />
            <input
              type={newSharedSecret ? 'password' : 'text'}
              value={newSharedValue}
              onChange={(e) => setNewSharedValue(e.target.value)}
              placeholder="Giá trị dùng chung..."
              className="min-w-[180px] flex-1 rounded-xl border border-line bg-ground px-3 py-1.5 font-mono text-xs outline-none focus:border-accent"
            />
            <input
              type="text"
              value={newSharedDesc}
              onChange={(e) => setNewSharedDesc(e.target.value)}
              placeholder="Mô tả ngắn"
              className="w-40 rounded-xl border border-line bg-ground px-3 py-1.5 text-xs outline-none focus:border-accent"
            />
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink-body">
              <input
                type="checkbox"
                checked={newSharedSecret}
                onChange={(e) => setNewSharedSecret(e.target.checked)}
              />
              Secret
            </label>
            <button
              type="submit"
              disabled={!newSharedKey.trim()}
              className="inline-flex items-center gap-1 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-45"
            >
              <Plus size={12} /> Lưu
            </button>
          </form>
        )}

        <input
          type="text"
          value={sharedSearch}
          onChange={(e) => setSharedSearch(e.target.value)}
          placeholder="Tìm biến dùng chung..."
          className="mb-2.5 w-full max-w-xs rounded-lg border border-line bg-ground px-2.5 py-1 text-xs outline-none focus:border-accent"
        />

        {filteredSharedEnv.length === 0 ? (
          <p className="py-4 text-center text-xs text-ink-muted">Chưa có biến dùng chung nào.</p>
        ) : (
          <SharedEnvTable
            filteredSharedEnv={filteredSharedEnv}
            revealedKeys={revealedKeys}
            sharedDrafts={sharedDrafts}
            shouldSkipContextMenu={shouldSkipContextMenu}
            setCtxMenu={setCtxMenu}
            isAdmin={isAdmin}
            sharedInputRefs={sharedInputRefs}
            onUpsertSharedEnv={onUpsertSharedEnv}
            focusedSharedKeyRef={focusedSharedKeyRef}
            setSharedDrafts={setSharedDrafts}
            handleCopyPlaceholder={handleCopyPlaceholder}
          />
        )}
      </div>

      {/* Section 3: Local Profile Path Env Table + Custom Env Vars */}
      <div className="rounded-2xl border border-line bg-panel p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="inline-flex items-center gap-1.5 font-sans text-base font-semibold text-ink">
                <FolderOpen size={15} className="text-ink-muted" />
                <span>
                  Biến Đường dẫn theo Profile: <span className="text-ink dark:text-white">{activeProfile.name}</span>
                </span>
              </h3>
              {configTitle && (
                <span className="inline-flex items-center gap-1 rounded-full border border-line bg-ground px-2.5 py-0.5 text-[10px] font-medium text-ink-body">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  {configTitle}
                </span>
              )}
              <span className="rounded-full border border-line bg-ground px-2 py-0.5 font-mono text-[10px] text-ink-muted">
                Shell: {activeProfile.shell}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-ink-muted">
              Mỗi cặp <strong>(Profile, Cấu hình)</strong> giữ riêng <code className="rounded border border-line bg-ground px-1 font-mono text-ink">WORKSPACE_ROOT</code> và các biến <code className="rounded border border-line bg-ground px-1 font-mono text-ink">PATH_*</code> — dùng trực tiếp dạng <code className="font-mono">{'{{WORKSPACE_ROOT}}'}</code> / <code className="font-mono">{'{{PATH_...}}'}</code> trong lệnh và <code className="font-mono">$WORKSPACE_ROOT</code> / <code className="font-mono">$PATH_...</code> trong terminal (chỉ lưu local trên trình duyệt này).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onAiDetectPaths && (
              <button
                type="button"
                onClick={onAiDetectPaths}
                disabled={aiDetectingPaths || !canAiDetectPaths || !activeProfile.workspaceRoot.trim()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 text-xs font-medium text-ink-body transition hover:border-accent/40 hover:text-ink disabled:opacity-45"
                title="Dùng AI quét Workspace Root và tự xác định đường dẫn từng dự án"
              >
                {aiDetectingPaths ? (
                  <Loader2 size={13} className="animate-spin text-ink-muted" />
                ) : (
                  <Sparkles size={13} className="text-ink-muted" />
                )}
                <span>AI tự tìm Path</span>
              </button>
            )}
            <CustomSelect
              size="sm"
              ariaLabel="Chọn profile máy"
              value={activeProfile.id}
              onChange={onSelectProfile}
              options={profiles.map((p) => ({ value: p.id, label: p.name }))}
              className="min-w-[160px]"
            />
          </div>
        </div>

        <WorkspacePathsTable
          activeProfile={activeProfile}
          pathEnvEntries={pathEnvEntries}
          shouldSkipContextMenu={shouldSkipContextMenu}
          setCtxMenu={setCtxMenu}
          pathInputRefs={pathInputRefs}
          onChangeWorkspaceRoot={onChangeWorkspaceRoot}
          onSavePathOverride={onSavePathOverride}
          handleCopyPlaceholder={handleCopyPlaceholder}
        />

        {/* Custom Per-Profile Environment Variables */}
        <div className="mt-4 space-y-2.5 border-t border-line pt-4">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-ink">
              Biến môi trường Terminal theo Profile ({profileEnvEntries.length})
            </h4>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              Dùng được dạng <code className="rounded border border-line bg-ground px-1 font-mono text-ink">{'{{KEY}}'}</code> trong lệnh/đường dẫn <strong>và</strong> tự động truyền thành biến môi trường thật (<code className="font-mono">$KEY</code> / <code className="font-mono">%KEY%</code>) khi chạy terminal trên máy local.
            </p>
          </div>

          <form onSubmit={handleAddProfileEnv} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newProfileKey}
              onChange={(e) => setNewProfileKey(e.target.value)}
              placeholder="TEN_BIEN (vd: FE_ROOT, DOCKER_CONFIG)"
              className="w-56 rounded-xl border border-line bg-ground px-3 py-1.5 font-mono text-xs uppercase outline-none focus:border-accent"
            />
            <input
              type="text"
              value={newProfileValue}
              onChange={(e) => setNewProfileValue(e.target.value)}
              placeholder="Giá trị trên máy này..."
              className="min-w-[200px] flex-1 rounded-xl border border-line bg-ground px-3 py-1.5 font-mono text-xs outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={!newProfileKey.trim()}
              className="inline-flex items-center gap-1 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-45"
            >
              <Plus size={12} /> Thêm biến
            </button>
          </form>

          {profileEnvEntries.length > 0 && (
            <div className="space-y-1.5">
              {profileEnvEntries.map(([key, value]) => {
                const isSecret = SECRET_PROFILE_KEY_RE.test(key)
                const revealed = revealedKeys.has(key)
                return (
                  <div
                    key={key}
                    onContextMenu={(e) => {
                      if (shouldSkipContextMenu(e)) return
                      e.preventDefault()
                      setCtxMenu({
                        section: 'profile',
                        x: e.clientX,
                        y: e.clientY,
                        align: 'start',
                        key,
                        value,
                        isSecret,
                      })
                    }}
                    className="group flex flex-wrap items-center gap-2 rounded-xl border border-line bg-ground px-3 py-2 transition hover:border-accent/30"
                  >
                    <code className="w-48 shrink-0 truncate font-mono text-xs font-semibold text-ink" title={key}>
                      {key}
                    </code>
                    <input
                      ref={(el) => {
                        profileInputRefs.current[key] = el
                      }}
                      type={isSecret && !revealed ? 'password' : 'text'}
                      value={value}
                      onChange={(e) =>
                        onUpdateProfileEnvVars({
                          ...(activeProfile.envVars ?? {}),
                          [key]: e.target.value,
                        })
                      }
                      className="min-w-[180px] flex-1 rounded-lg border border-line bg-rail px-2.5 py-1 font-mono text-xs text-ink outline-none focus:border-accent"
                    />
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => handleCopyPlaceholder(key)}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-panel hover:text-accent-text"
                        title={`Copy {{${key}}}`}
                        aria-label={`Copy {{${key}}}`}
                      >
                        <Copy size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect()
                          setCtxMenu({
                            section: 'profile',
                            x: rect.right,
                            y: rect.bottom + 4,
                            align: 'end',
                            key,
                            value,
                            isSecret,
                          })
                        }}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-panel hover:text-ink sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover:opacity-100"
                        title="Thêm tác vụ"
                        aria-label={`Tác vụ cho ${key}`}
                      >
                        <MoreHorizontal size={13} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Shared Right-Click & "⋯" Context Menu for Env Rows */}
      <EnvironmentMenu
        ctxMenu={ctxMenu}
        setCtxMenu={setCtxMenu}
        handleCopyPlaceholder={handleCopyPlaceholder}
        handleCopyValue={handleCopyValue}
        canEdit={canEdit}
        setRenameDraft={setRenameDraft}
        setRenamingKey={setRenamingKey}
        revealedKeys={revealedKeys}
        isAdmin={isAdmin}
        toggleRevealKey={toggleRevealKey}
        onUpsertSharedEnv={onUpsertSharedEnv}
        sharedInputRefs={sharedInputRefs}
        onDeleteSharedEnv={onDeleteSharedEnv}
        activeProfile={activeProfile}
        pathInputRefs={pathInputRefs}
        onRemovePathOverride={onRemovePathOverride}
        profileInputRefs={profileInputRefs}
        onUpdateProfileEnvVars={onUpdateProfileEnvVars}
      />
    </section>
  )
}

const BuildEnvTab = memo(BuildEnvTabInner)
export default BuildEnvTab
