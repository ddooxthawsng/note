import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Eye, EyeOff, FolderOpen, Loader2, Minus, Pencil, Plus, RotateCcw, Save, Sparkles, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import { incrementNumericString } from '../buildNoteParser'
import type { BuildMachineProfile, ProfilePathEnvEntry } from '../buildProfiles'
import type { BuildTemplateSchema, ProjectKind, TemplateVariable } from '../buildTemplateSchema'
import { ENV_COLOR_STYLES, PROJECT_KIND_BADGE } from '../buildEnvColors'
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
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(() => new Set())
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

  const envMap = useMemo(() => new Map(schema.environments.map((e) => [e.id, e])), [schema.environments])
  const projectMap = useMemo(() => new Map(schema.projects.map((p) => [p.id, p])), [schema.projects])

  return (
    <section className="space-y-5">
      <div className="rounded-2xl border border-hairline/80 bg-canvas-card/85 p-5 dark:border-gray-800/80 dark:bg-dark-elevated/85">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-sans text-base font-semibold text-ink dark:text-gray-100">
              Biến Version &amp; Cấu hình chung ({schema.variables.length})
            </h2>
            <p className="text-xs text-ink-muted">
              Mọi biến dùng chung theo dạng <code className="rounded bg-primary/10 px-1 text-primary">{'{{KEY}}'}</code> — khi build thành công, biến gắn với môi trường đó tự động cập nhật (và đồng bộ về Note thủ công nếu có liên kết).
            </p>
          </div>
          {canEdit && dirtyCount > 0 && (
            <button
              type="button"
              disabled={savingEnv}
              onClick={() => onSaveUpdates(envDrafts)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-primary-hover disabled:opacity-50"
            >
              {savingEnv ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
              <span>Lưu tất cả ({dirtyCount})</span>
            </button>
          )}
        </div>

        {!canEdit && (
          <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300">
            Bạn đang ở chế độ chỉ xem với template này nên không thể lưu thay đổi lên bản chung.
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
                <tr className="border-b border-hairline text-[11px] font-semibold uppercase tracking-wider text-ink-muted dark:border-gray-800">
                  <th className="py-2 pr-3">Tên biến (Env Key)</th>
                  <th className="py-2 pr-3">Dự án / Service</th>
                  <th className="py-2 pr-3">Môi trường</th>
                  <th className="py-2 pr-3">Giá trị</th>
                  <th className="py-2 text-right">Lưu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline/60 dark:divide-gray-800">
                {schema.variables.map((item: TemplateVariable) => {
                  const draft = envDrafts[item.key]
                  const currentVal = draft !== undefined ? draft : item.value
                  const isDirty = draft !== undefined && draft !== item.value
                  const envMeta = item.envId ? envMap.get(item.envId) : undefined
                  const projMeta = item.projectId ? projectMap.get(item.projectId) : undefined
                  return (
                    <tr key={item.key} className="hover:bg-canvas-soft/40 dark:hover:bg-dark/40">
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
                              className="w-44 rounded-md border border-primary/50 bg-canvas px-1.5 py-0.5 font-mono text-xs text-ink outline-none dark:bg-dark dark:text-gray-100"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                onRenameKey(item.key, renameDraft)
                                setRenamingKey(null)
                              }}
                              className="rounded-md bg-primary px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              OK
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <code className="font-mono font-semibold text-ink dark:text-gray-100">
                              {item.key}
                            </code>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRenameDraft(item.key)
                                  setRenamingKey(item.key)
                                }}
                                className="rounded p-0.5 text-ink-muted hover:text-primary"
                                title="Đổi tên biến"
                              >
                                <Pencil size={11} />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="max-w-[200px] truncate py-2.5 pr-3 text-ink-muted">
                        {projMeta ? projMeta.name : item.label || 'Global (dùng chung)'}
                      </td>
                      <td className="py-2.5 pr-3">
                        {envMeta ? (
                          <span
                            className={cn(
                              'rounded px-1.5 py-0.5 text-[10px] font-bold uppercase',
                              ENV_COLOR_STYLES[envMeta.color].badge,
                            )}
                          >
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
                              'w-32 rounded-md border bg-canvas px-2 py-1 font-mono text-xs font-semibold text-ink outline-none focus:border-primary dark:bg-dark dark:text-gray-100',
                              isDirty ? 'border-primary' : 'border-hairline dark:border-gray-700',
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
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-hairline bg-canvas-soft text-ink-muted hover:text-primary dark:border-gray-700 dark:bg-dark"
                              >
                                <Minus size={11} />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const next = incrementNumericString(currentVal, 1)
                                  if (next !== null) onChangeDraft(item.key, next)
                                }}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-primary/30 bg-primary/10 text-primary hover:bg-primary hover:text-white"
                              >
                                <Plus size={11} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 text-right">
                        {canEdit && isDirty ? (
                          <button
                            type="button"
                            disabled={savingEnv}
                            onClick={() => onSaveUpdates({ [item.key]: currentVal })}
                            className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-primary-hover disabled:opacity-45"
                          >
                            <Save size={11} /> Lưu
                          </button>
                        ) : (
                          <span className="text-ink-muted/60">—</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Shared Global Env (ALL accounts with buildTool) */}
      <div className="rounded-2xl border border-primary/30 bg-canvas-card/90 p-5 dark:border-gray-800/80 dark:bg-dark-elevated/90">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-sans text-base font-semibold text-ink dark:text-gray-100">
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
              className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-500/25 dark:text-amber-200"
            >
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
              className="w-52 rounded-xl border border-hairline bg-canvas px-3 py-1.5 font-mono text-xs uppercase outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
            <input
              type={newSharedSecret ? 'password' : 'text'}
              value={newSharedValue}
              onChange={(e) => setNewSharedValue(e.target.value)}
              placeholder="Giá trị dùng chung..."
              className="min-w-[180px] flex-1 rounded-xl border border-hairline bg-canvas px-3 py-1.5 font-mono text-xs outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
            <input
              type="text"
              value={newSharedDesc}
              onChange={(e) => setNewSharedDesc(e.target.value)}
              placeholder="Mô tả ngắn"
              className="w-40 rounded-xl border border-hairline bg-canvas px-3 py-1.5 text-xs outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-ink-body dark:text-gray-300">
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
              className="inline-flex items-center gap-1 rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-45"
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
          className="mb-2.5 w-full max-w-xs rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-xs outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
        />

        {filteredSharedEnv.length === 0 ? (
          <p className="py-4 text-center text-xs text-ink-muted">Chưa có biến dùng chung nào.</p>
        ) : (
          <div className="space-y-1.5">
            {filteredSharedEnv.map((item) => {
              const revealed = revealedKeys.has(`shared:${item.envKey}`)
              return (
                <div
                  key={item.envKey}
                  className="flex flex-wrap items-center gap-2 rounded-xl border border-hairline bg-canvas px-3 py-2 dark:border-gray-800 dark:bg-dark"
                >
                  <code className="w-48 shrink-0 truncate font-mono text-xs font-semibold text-primary" title={item.envKey}>
                    {item.envKey}
                  </code>
                  {item.isSecret && (
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-800 dark:text-amber-200">
                      Secret
                    </span>
                  )}
                  {item.hasDecryptError && (
                    <span className="rounded bg-red-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase text-red-700 dark:text-red-300" title="Không giải mã được (khoá mã hoá đã thay đổi). Nhập giá trị mới nếu muốn ghi đè.">
                      Lỗi giải mã
                    </span>
                  )}
                  {item.isSecret && !isAdmin ? (
                    <span className="min-w-[160px] flex-1 rounded-lg border border-hairline bg-canvas-soft px-2.5 py-1 font-mono text-xs text-ink-muted dark:border-gray-700 dark:bg-dark-elevated">
                      {item.hasValue === false ? '(Chưa đặt giá trị)' : '•••••• (Bí mật — chỉ Admin)'}
                    </span>
                  ) : (
                    <input
                      type={item.isSecret && !revealed ? 'password' : 'text'}
                      value={sharedDrafts[item.envKey] ?? item.envValue}
                      readOnly={!isAdmin || !onUpsertSharedEnv}
                      placeholder={item.hasDecryptError ? 'Không giải mã được — nhập lại để ghi đè' : undefined}
                      onFocus={() => {
                        focusedSharedKeyRef.current = item.envKey
                      }}
                      onChange={(e) => {
                        if (!isAdmin || !onUpsertSharedEnv) return
                        const v = e.target.value
                        setSharedDrafts((prev) => ({ ...prev, [item.envKey]: v }))
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.currentTarget.blur()
                        } else if (e.key === 'Escape') {
                          setSharedDrafts((prev) => {
                            if (!(item.envKey in prev)) return prev
                            const next = { ...prev }
                            delete next[item.envKey]
                            return next
                          })
                          e.currentTarget.blur()
                        }
                      }}
                      onBlur={(e) => {
                        focusedSharedKeyRef.current = null
                        if (!isAdmin || !onUpsertSharedEnv) return
                        const nextVal = e.target.value
                        setSharedDrafts((prev) => {
                          if (!(item.envKey in prev)) return prev
                          const next = { ...prev }
                          delete next[item.envKey]
                          return next
                        })
                        if (item.hasDecryptError && !nextVal.trim()) return
                        if (nextVal !== item.envValue) {
                          void onUpsertSharedEnv(item.envKey, {
                            value: nextVal,
                            isSecret: item.isSecret,
                            description: item.description,
                          })
                        }
                      }}
                      className="min-w-[160px] flex-1 rounded-lg border border-hairline bg-canvas-soft px-2.5 py-1 font-mono text-xs text-ink outline-none focus:border-primary read-only:opacity-80 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                    />
                  )}
                  {item.description && (
                    <span className="hidden max-w-[160px] truncate text-[11px] text-ink-muted xl:inline" title={item.description}>
                      {item.description}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleCopyPlaceholder(item.envKey)}
                    className="rounded p-1 text-ink-muted hover:text-primary"
                    title={`Copy {{${item.envKey}}}`}
                  >
                    <Copy size={12} />
                  </button>
                  {isAdmin && item.isSecret && (
                    <button
                      type="button"
                      onClick={() =>
                        setRevealedKeys((prev) => {
                          const next = new Set(prev)
                          const rk = `shared:${item.envKey}`
                          if (next.has(rk)) next.delete(rk)
                          else next.add(rk)
                          return next
                        })
                      }
                      className="rounded p-1 text-ink-muted hover:text-primary"
                      title={revealed ? 'Ẩn' : 'Hiện'}
                    >
                      {revealed ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                  )}
                  {isAdmin && item.isSecret && onUpsertSharedEnv && (
                    <button
                      type="button"
                      onClick={() =>
                        void onUpsertSharedEnv(item.envKey, {
                          value: item.envValue,
                          isSecret: false,
                          description: item.description,
                        })
                      }
                      className="rounded border border-hairline px-1.5 py-0.5 text-[10px] text-ink-muted hover:text-amber-600 dark:border-gray-700"
                      title="Chỉ Admin: bỏ đánh dấu Secret"
                    >
                      Bỏ secret
                    </button>
                  )}
                  {isAdmin && onDeleteSharedEnv && (
                    <button
                      type="button"
                      onClick={() => void onDeleteSharedEnv(item.envKey)}
                      className="rounded p-1 text-ink-muted hover:text-error"
                      title={`Chỉ Admin: xoá ${item.envKey}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Local Profile Path Env Table + Custom Env Vars */}
      <div className="rounded-2xl border border-hairline/80 bg-canvas-card/85 p-5 dark:border-gray-800/80 dark:bg-dark-elevated/85">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="inline-flex items-center gap-1.5 font-sans text-base font-semibold text-ink dark:text-gray-100">
                <FolderOpen size={15} className="text-emerald-600 dark:text-emerald-400" />
                <span>
                  Biến Đường dẫn theo Profile: <span className="text-primary">{activeProfile.name}</span>
                </span>
              </h3>
              {configTitle && (
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  {configTitle}
                </span>
              )}
              <span className="rounded-full bg-canvas-soft px-2 py-0.5 font-mono text-[10px] text-ink-muted dark:bg-dark">
                Shell: {activeProfile.shell}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-ink-muted">
              Mỗi cặp <strong>(Profile, Cấu hình)</strong> giữ riêng <code className="rounded bg-primary/10 px-1 text-primary">WORKSPACE_ROOT</code> và các biến <code className="rounded bg-emerald-500/10 px-1 text-emerald-700 dark:text-emerald-300">PATH_*</code> — dùng trực tiếp dạng <code className="font-mono">{'{{WORKSPACE_ROOT}}'}</code> / <code className="font-mono">{'{{PATH_...}}'}</code> trong lệnh và <code className="font-mono">$WORKSPACE_ROOT</code> / <code className="font-mono">$PATH_...</code> trong terminal (chỉ lưu local trên trình duyệt này).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onAiDetectPaths && (
              <button
                type="button"
                onClick={onAiDetectPaths}
                disabled={aiDetectingPaths || !canAiDetectPaths || !activeProfile.workspaceRoot.trim()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-500/10 px-2.5 text-xs font-semibold text-purple-700 transition hover:bg-purple-500/20 disabled:opacity-45 dark:text-purple-300"
                title="Dùng AI quét Workspace Root và tự xác định đường dẫn từng dự án"
              >
                {aiDetectingPaths ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Sparkles size={13} />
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

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead>
              <tr className="border-b border-hairline text-[11px] font-semibold uppercase tracking-wider text-ink-muted dark:border-gray-800">
                <th className="py-2 pr-3">Tên biến Env</th>
                <th className="py-2 pr-3">Phạm vi / Dự án</th>
                <th className="py-2 pr-3">Giá trị trên {activeProfile.name}</th>
                <th className="py-2 text-right">Đường dẫn chạy (cwd)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline/60 dark:divide-gray-800">
              {pathEnvEntries.map((entry) => {
                const isRoot = entry.scope === 'workspace-root'
                const kindBadge =
                  entry.projectKind && entry.projectKind in PROJECT_KIND_BADGE
                    ? PROJECT_KIND_BADGE[entry.projectKind as ProjectKind]
                    : 'bg-gray-500/15 text-gray-500'
                const hasCustomOverride = !isRoot && Boolean(entry.overrideValue)
                const cwdOk = Boolean(entry.resolvedPath) && (isRoot || Boolean(activeProfile.workspaceRoot.trim()) || hasCustomOverride)
                return (
                  <tr key={entry.key} className="hover:bg-canvas-soft/40 dark:hover:bg-dark/40">
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-1.5">
                        <code
                          className={cn(
                            'font-mono font-semibold',
                            isRoot
                              ? 'text-primary'
                              : 'text-emerald-700 dark:text-emerald-300',
                          )}
                        >
                          {entry.key}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopyPlaceholder(entry.key)}
                          className="rounded p-0.5 text-ink-muted hover:text-primary"
                          title={`Copy {{${entry.key}}}`}
                        >
                          <Copy size={11} />
                        </button>
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      {isRoot ? (
                        <span className="font-semibold text-ink dark:text-gray-200">
                          Workspace Root (cấu hình này)
                        </span>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          {entry.projectKind && (
                            <span className={cn('rounded px-1.5 py-0.5 text-[9px] font-bold uppercase', kindBadge)}>
                              {entry.projectKind}
                            </span>
                          )}
                          <span className="truncate font-medium text-ink dark:text-gray-100">
                            {entry.projectName}
                          </span>
                          {entry.projectGroup && (
                            <span className="rounded-full bg-canvas-soft px-1.5 py-0.5 text-[10px] text-ink-muted dark:bg-dark">
                              {entry.projectGroup}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <input
                        type="text"
                        value={isRoot ? activeProfile.workspaceRoot : entry.overrideValue}
                        onChange={(e) => {
                          if (isRoot) {
                            onChangeWorkspaceRoot(e.target.value)
                          } else if (entry.projectId) {
                            onSavePathOverride(entry.projectId, e.target.value)
                          }
                        }}
                        placeholder={
                          isRoot
                            ? 'vd: C:\\Work\\du-an-nay'
                            : `Mặc định: ${entry.defaultRelativePath || '(Workspace Root)'}`
                        }
                        className={cn(
                          'w-full min-w-[220px] rounded-lg border bg-canvas px-2.5 py-1 font-mono text-xs text-ink outline-none focus:border-primary dark:bg-dark dark:text-gray-100',
                          hasCustomOverride
                            ? 'border-amber-500/50'
                            : 'border-hairline dark:border-gray-700',
                        )}
                      />
                    </td>
                    <td className="py-2.5 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <code
                          className={cn(
                            'max-w-[260px] truncate font-mono text-[11px]',
                            cwdOk
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400',
                          )}
                          title={entry.resolvedPath || undefined}
                        >
                          {isRoot
                            ? entry.resolvedPath || '(chưa đặt)'
                            : entry.resolvedPath
                              ? `${!activeProfile.workspaceRoot.trim() && !hasCustomOverride ? '(chưa có ROOT) ' : ''}${entry.resolvedPath}`
                              : '(chưa đặt WORKSPACE_ROOT)'}
                        </code>
                        {hasCustomOverride && entry.projectId && (
                          <button
                            type="button"
                            onClick={() => onRemovePathOverride(entry.projectId!)}
                            className="rounded p-0.5 text-ink-muted hover:text-error"
                            title="Xoá override (quay về mặc định)"
                          >
                            <RotateCcw size={12} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Custom Per-Profile Environment Variables */}
        <div className="mt-4 space-y-2.5 border-t border-hairline/60 pt-4 dark:border-gray-800">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wider text-ink dark:text-gray-100">
              Biến môi trường Terminal theo Profile ({profileEnvEntries.length})
            </h4>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              Dùng được dạng <code className="rounded bg-primary/10 px-1 text-primary">{'{{KEY}}'}</code> trong lệnh/đường dẫn <strong>và</strong> tự động truyền thành biến môi trường thật (<code className="font-mono">$KEY</code> / <code className="font-mono">%KEY%</code>) khi chạy terminal trên máy local.
            </p>
          </div>

          <form onSubmit={handleAddProfileEnv} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newProfileKey}
              onChange={(e) => setNewProfileKey(e.target.value)}
              placeholder="TEN_BIEN (vd: FE_ROOT, DOCKER_CONFIG)"
              className="w-56 rounded-xl border border-hairline bg-canvas px-3 py-1.5 font-mono text-xs uppercase outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
            <input
              type="text"
              value={newProfileValue}
              onChange={(e) => setNewProfileValue(e.target.value)}
              placeholder="Giá trị trên máy này..."
              className="min-w-[200px] flex-1 rounded-xl border border-hairline bg-canvas px-3 py-1.5 font-mono text-xs outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
            <button
              type="submit"
              disabled={!newProfileKey.trim()}
              className="inline-flex items-center gap-1 rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-45"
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
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-hairline bg-canvas px-3 py-2 dark:border-gray-800 dark:bg-dark"
                  >
                    <code className="w-48 shrink-0 truncate font-mono text-xs font-semibold text-primary" title={key}>
                      {key}
                    </code>
                    <input
                      type={isSecret && !revealed ? 'password' : 'text'}
                      value={value}
                      onChange={(e) =>
                        onUpdateProfileEnvVars({
                          ...(activeProfile.envVars ?? {}),
                          [key]: e.target.value,
                        })
                      }
                      className="min-w-[180px] flex-1 rounded-lg border border-hairline bg-canvas-soft px-2.5 py-1 font-mono text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
                    />
                    {isSecret && (
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedKeys((prev) => {
                            const next = new Set(prev)
                            if (next.has(key)) next.delete(key)
                            else next.add(key)
                            return next
                          })
                        }
                        className="rounded p-1 text-ink-muted hover:text-primary"
                        title={revealed ? 'Ẩn giá trị' : 'Hiện giá trị'}
                      >
                        {revealed ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const next = { ...(activeProfile.envVars ?? {}) }
                        delete next[key]
                        onUpdateProfileEnvVars(next)
                      }}
                      className="rounded p-1 text-ink-muted hover:text-error"
                      title={`Xoá biến ${key}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

const BuildEnvTab = memo(BuildEnvTabInner)
export default BuildEnvTab
