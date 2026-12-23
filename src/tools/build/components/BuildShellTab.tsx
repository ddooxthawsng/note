import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  Clock,
  Copy,
  Globe,
  Loader2,
  Pin,
  Play,
  Plus,
  Save,
  Search,
  Terminal as TerminalIcon,
  Trash2,
  Users,
  User,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import {
  createShellCommand,
  deleteShellCommand,
  patchShellCommand,
  recordShellCommandRun,
  type CloudShellCommand,
  type CloudSharedEnvItem,
  type OnlinePcAgent,
} from '../buildApiClient'
import {
  detectCommandKind,
  extractCurlMethod,
  maskSecretsInText,
  normalizeMultilineForExec,
  parseCurlOutput,
  prepareCurlForMetadataCapture,
  type ParsedCurlOutput,
} from '../curlParser'

interface BuildShellTabProps {
  commands: CloudShellCommand[]
  currentUserId: string
  isAdmin: boolean
  sharedEnv: CloudSharedEnvItem[]
  pathEnvMap: Record<string, string>
  cwdOptions: Array<{ label: string; value: string }>
  defaultCwd: string
  onlineAgents: OnlinePcAgent[]
  selectedRemoteProfileId: string | null
  localAgentConnected: boolean
  initialDraftCommand?: string | null
  onConsumeInitialDraft?: () => void
  onCommandsChange: (next: CloudShellCommand[]) => void
  onRunCommand: (opts: {
    command: string
    cwd: string
    parseHttpMeta: boolean
    maskedValues: string[]
    onOutputComplete: (rawOutput: string, exitCode: number, durationMs: number, machineName: string) => void
  }) => Promise<void>
}

const METHOD_BADGE: Record<string, string> = {
  GET: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  POST: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  PUT: 'bg-amber-500/15 text-amber-800 dark:text-amber-200',
  PATCH: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  DELETE: 'bg-red-500/15 text-red-700 dark:text-red-300',
  HEAD: 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
}

function interpolateVars(input: string, vars: Record<string, string>): string {
  let out = input
  for (const [k, v] of Object.entries(vars)) {
    out = out.split(`{{${k}}}`).join(v)
  }
  return out
}

function BuildShellTabInner({
  commands,
  currentUserId,
  isAdmin,
  sharedEnv,
  pathEnvMap,
  cwdOptions,
  defaultCwd,
  localAgentConnected,
  onlineAgents,
  selectedRemoteProfileId,
  initialDraftCommand,
  onConsumeInitialDraft,
  onCommandsChange,
  onRunCommand,
}: BuildShellTabProps) {
  const commandsRef = useRef(commands)
  commandsRef.current = commands
  const [scopeFilter, setScopeFilter] = useState<'personal' | 'shared'>('personal')
  const [search, setSearch] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  // Editor state
  const [draftScope, setDraftScope] = useState<'personal' | 'shared'>('personal')
  const [draftName, setDraftName] = useState('')
  const [draftGroup, setDraftGroup] = useState('API')
  const [draftKind, setDraftKind] = useState<'curl' | 'shell'>('curl')
  const [draftCommand, setDraftCommand] = useState('')
  const [draftCwd, setDraftCwd] = useState(defaultCwd)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)

  // Result viewer
  const [responseTab, setResponseTab] = useState<'body' | 'headers' | 'raw'>('body')
  const [lastRaw, setLastRaw] = useState('')
  const [lastParsed, setLastParsed] = useState<ParsedCurlOutput | null>(null)
  const [lastExitCode, setLastExitCode] = useState<number | null>(null)

  useEffect(() => {
    if (initialDraftCommand) {
      setSelectedId(null)
      setDraftCommand(initialDraftCommand)
      setDraftKind(detectCommandKind(initialDraftCommand))
      setDraftName('')
      setDraftScope(scopeFilter)
      onConsumeInitialDraft?.()
    }
  }, [initialDraftCommand, onConsumeInitialDraft, scopeFilter])

  const selectedCmd = useMemo(
    () => commands.find((c) => c.id === selectedId) ?? null,
    [commands, selectedId],
  )

  const canModifySelected = useMemo(() => {
    if (!selectedCmd) return true
    if (selectedCmd.scope === 'personal') return selectedCmd.userId === currentUserId
    return selectedCmd.userId === currentUserId || isAdmin
  }, [currentUserId, isAdmin, selectedCmd])

  const filteredList = useMemo(() => {
    const q = search.trim().toLowerCase()
    return commands.filter((c) => {
      if (c.scope !== scopeFilter) return false
      if (!q) return true
      return (
        c.name.toLowerCase().includes(q) ||
        c.groupTag.toLowerCase().includes(q) ||
        c.command.toLowerCase().includes(q)
      )
    })
  }, [commands, scopeFilter, search])

  const mergedVars = useMemo(() => {
    const map: Record<string, string> = {}
    for (const item of sharedEnv) {
      map[item.envKey] = item.envValue
    }
    for (const [k, v] of Object.entries(pathEnvMap)) {
      map[k] = v
    }
    return map
  }, [pathEnvMap, sharedEnv])

  const secretValues = useMemo(
    () => sharedEnv.filter((e) => e.isSecret && e.envValue.length >= 3).map((e) => e.envValue),
    [sharedEnv],
  )

  const envChips = useMemo(
    () => [
      ...sharedEnv.slice(0, 10).map((e) => e.envKey),
      ...Object.keys(pathEnvMap).slice(0, 6),
    ],
    [pathEnvMap, sharedEnv],
  )

  const canExecute = localAgentConnected || onlineAgents.some((a) => !selectedRemoteProfileId || a.profileId === selectedRemoteProfileId) || onlineAgents.length > 0

  function loadCommandIntoEditor(cmd: CloudShellCommand) {
    setSelectedId(cmd.id)
    setDraftScope(cmd.scope)
    setDraftName(cmd.name)
    setDraftGroup(cmd.groupTag)
    setDraftKind(cmd.kind)
    setDraftCommand(cmd.command)
    setDraftCwd(cmd.cwdOverride || defaultCwd)
    setLastRaw('')
    setLastParsed(null)
    setLastExitCode(null)
  }

  function handleNewDraft() {
    setSelectedId(null)
    setDraftScope(scopeFilter)
    setDraftName('')
    setDraftGroup('API')
    setDraftKind('curl')
    setDraftCommand('')
    setDraftCwd(defaultCwd)
    setLastRaw('')
    setLastParsed(null)
    setLastExitCode(null)
  }

  async function handleSave() {
    const cmdText = draftCommand.trim()
    if (!cmdText) {
      toast.error('Nhập lệnh shell hoặc curl trước khi lưu.')
      return
    }
    setSaving(true)
    try {
      const autoKind = detectCommandKind(cmdText)
      const finalName = draftName.trim() || `${autoKind.toUpperCase()} ${new Date().toLocaleTimeString('vi-VN')}`
      if (selectedCmd && canModifySelected) {
        const updated = await patchShellCommand(selectedCmd.id, {
          scope: draftScope,
          name: finalName,
          groupTag: draftGroup.trim() || 'GENERAL',
          kind: draftKind,
          command: cmdText,
          cwdOverride: draftCwd || null,
        })
        onCommandsChange(commands.map((c) => (c.id === updated.id ? updated : c)))
        toast.success('Đã cập nhật lệnh đã lưu!')
      } else {
        const created = await createShellCommand({
          scope: draftScope,
          name: finalName,
          groupTag: draftGroup.trim() || 'GENERAL',
          kind: autoKind,
          command: cmdText,
          cwdOverride: draftCwd || undefined,
        })
        onCommandsChange([created, ...commands])
        setSelectedId(created.id)
        setScopeFilter(created.scope)
        toast.success(`Đã lưu vào ngăn ${created.scope === 'shared' ? 'Dùng chung' : 'Cá nhân'}!`)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không lưu được lệnh')
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(cmd: CloudShellCommand) {
    const ok = await confirmDialog('Xoá lệnh đã lưu?', `Xoá "${cmd.name}" khỏi kho lệnh?`, 'Xoá')
    if (!ok) return
    try {
      await deleteShellCommand(cmd.id)
      onCommandsChange(commands.filter((c) => c.id !== cmd.id))
      if (selectedId === cmd.id) handleNewDraft()
      toast.success('Đã xoá lệnh')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không xoá được lệnh')
    }
  }

  async function handleTogglePin(cmd: CloudShellCommand) {
    try {
      const updated = await patchShellCommand(cmd.id, { isPinned: !cmd.isPinned })
      onCommandsChange(commands.map((c) => (c.id === updated.id ? updated : c)))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không cập nhật được ghim')
    }
  }

  async function handleExecute(targetCmd?: CloudShellCommand) {
    const rawCmd = targetCmd ? targetCmd.command : draftCommand
    if (!rawCmd.trim()) {
      toast.error('Nhập lệnh trước khi chạy.')
      return
    }
    const kind = targetCmd ? targetCmd.kind : detectCommandKind(rawCmd)
    const interpolated = interpolateVars(rawCmd, mergedVars)
    const finalCommand =
      kind === 'curl' ? prepareCurlForMetadataCapture(interpolated) : normalizeMultilineForExec(interpolated)
    const cwd = (targetCmd?.cwdOverride || draftCwd || defaultCwd || '').trim()

    setRunning(true)
    setLastRaw('')
    setLastParsed(null)
    setLastExitCode(null)
    try {
      await onRunCommand({
        command: finalCommand,
        cwd,
        parseHttpMeta: kind === 'curl',
        maskedValues: secretValues,
        onOutputComplete: (rawOutput, exitCode, durationMs, machineName) => {
          const maskedOut = maskSecretsInText(rawOutput, secretValues)
          setLastRaw(maskedOut)
          setLastExitCode(exitCode)
          const parsed = kind === 'curl' ? parseCurlOutput(maskedOut, durationMs) : null
          setLastParsed(parsed)
          if (kind === 'curl') setResponseTab(parsed?.isJson ? 'body' : 'raw')
          else setResponseTab('raw')

          const savedTarget = targetCmd ?? selectedCmd
          if (savedTarget) {
            const statusLabel =
              kind === 'curl' && parsed && parsed.statusCode > 0
                ? String(parsed.statusCode)
                : `exit ${exitCode}`
            void recordShellCommandRun(savedTarget.id, {
              status: statusLabel,
              durationMs,
              machineName,
              snippet: maskedOut.slice(0, 4000),
            })
              .then((res) => {
                onCommandsChange(
                  commandsRef.current.map((c) =>
                    c.id === savedTarget.id
                      ? {
                          ...c,
                          lastStatus: res.lastStatus,
                          lastDurationMs: res.lastDurationMs,
                          lastRunAt: res.lastRunAt,
                          history: res.history,
                        }
                      : c,
                  ),
                )
              })
              .catch(() => {
                // ignore history sync failure
              })
          }
        },
      })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Lỗi chạy lệnh')
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
      {/* Left Library Column */}
      <aside className="flex flex-col gap-2.5 rounded-2xl border border-hairline/80 bg-canvas-card/90 p-3 shadow-sm lg:col-span-4 dark:border-gray-800 dark:bg-dark-elevated/90">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex rounded-lg border border-hairline bg-canvas p-0.5 dark:border-gray-700 dark:bg-dark">
            <button
              type="button"
              onClick={() => setScopeFilter('personal')}
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                scopeFilter === 'personal' ? 'bg-primary text-white' : 'text-ink-muted hover:text-ink',
              )}
            >
              <User size={12} /> Cá nhân
            </button>
            <button
              type="button"
              onClick={() => setScopeFilter('shared')}
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition',
                scopeFilter === 'shared' ? 'bg-primary text-white' : 'text-ink-muted hover:text-ink',
              )}
            >
              <Users size={12} /> Dùng chung
            </button>
          </div>
          <button
            type="button"
            onClick={handleNewDraft}
            className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-2.5 text-[11px] font-semibold text-white hover:bg-primary-hover"
          >
            <Plus size={12} /> Mới
          </button>
        </div>

        <div className="flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 dark:border-gray-700 dark:bg-dark">
          <Search size={13} className="text-ink-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm API curl, shell, nhóm..."
            className="min-w-0 flex-1 bg-transparent text-xs outline-none dark:text-gray-100"
          />
        </div>

        <div className="max-h-[56vh] space-y-1.5 overflow-y-auto pr-0.5">
          {filteredList.length === 0 ? (
            <p className="rounded-xl border border-dashed border-hairline p-6 text-center text-xs text-ink-muted dark:border-gray-700">
              Chưa có lệnh nào trong ngăn {scopeFilter === 'shared' ? 'Dùng chung' : 'Cá nhân'}.
            </p>
          ) : (
            filteredList.map((cmd) => {
              const method = cmd.kind === 'curl' ? extractCurlMethod(cmd.command) : 'SH'
              const isSelected = selectedId === cmd.id
              const canEditItem = cmd.scope === 'personal' ? cmd.userId === currentUserId : cmd.userId === currentUserId || isAdmin
              return (
                <div
                  key={cmd.id}
                  onClick={() => loadCommandIntoEditor(cmd)}
                  className={cn(
                    'flex cursor-pointer flex-col gap-1 rounded-xl border p-2.5 transition',
                    isSelected
                      ? 'border-primary bg-primary/5 dark:bg-primary/10'
                      : 'border-hairline bg-canvas hover:border-primary/40 dark:border-gray-800 dark:bg-dark',
                  )}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={cn(
                          'shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase',
                          cmd.kind === 'curl'
                            ? METHOD_BADGE[method] || METHOD_BADGE.GET
                            : 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
                        )}
                      >
                        {method}
                      </span>
                      <span className="truncate text-xs font-semibold text-ink dark:text-gray-100">
                        {cmd.name}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        disabled={running || !canExecute}
                        onClick={(e) => {
                          e.stopPropagation()
                          loadCommandIntoEditor(cmd)
                          void handleExecute(cmd)
                        }}
                        className="rounded p-1 text-emerald-600 hover:bg-emerald-500/15 disabled:opacity-40"
                        title="Chạy ngay"
                      >
                        <Play size={12} />
                      </button>
                      {canEditItem && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              void handleTogglePin(cmd)
                            }}
                            className={cn('rounded p-1 hover:text-primary', cmd.isPinned ? 'text-primary' : 'text-ink-muted')}
                            title="Ghim"
                          >
                            <Pin size={11} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              void handleDelete(cmd)
                            }}
                            className="rounded p-1 text-ink-muted hover:text-error"
                            title="Xoá"
                          >
                            <Trash2 size={11} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10px] text-ink-muted">
                    <span className="truncate">{cmd.groupTag}{cmd.scope === 'shared' && cmd.ownerName ? ` · ${cmd.ownerName}` : ''}</span>
                    {cmd.lastStatus && (
                      <span className="font-mono">
                        {cmd.lastStatus} {cmd.lastDurationMs ? `· ${cmd.lastDurationMs}ms` : ''}
                      </span>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </aside>

      {/* Right Editor & Response Column */}
      <section className="flex min-w-0 flex-col gap-3 lg:col-span-8">
        <div className="space-y-3 rounded-2xl border border-hairline/80 bg-canvas-card/90 p-4 shadow-sm dark:border-gray-800 dark:bg-dark-elevated/90">
          <div className="grid gap-2 sm:grid-cols-12">
            <input
              type="text"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
              placeholder="Tên API / Lệnh (vd: Login SIT, Kiểm tra pod)..."
              className="rounded-lg border border-hairline bg-canvas px-3 py-1.5 text-xs font-semibold outline-none focus:border-primary sm:col-span-5 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
            <input
              type="text"
              value={draftGroup}
              onChange={(e) => setDraftGroup(e.target.value)}
              placeholder="Nhóm (vd: AUTH)"
              className="rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs uppercase outline-none focus:border-primary sm:col-span-2 dark:border-gray-700 dark:bg-dark dark:text-gray-100"
            />
            <div className="sm:col-span-3">
              <CustomSelect
                size="sm"
                ariaLabel="Ngăn lưu lệnh"
                value={draftScope}
                onChange={(v) => setDraftScope(v === 'shared' ? 'shared' : 'personal')}
                options={[
                  { value: 'personal', label: 'Cá nhân' },
                  { value: 'shared', label: 'Dùng chung (team)' },
                ]}
                className="w-full"
              />
            </div>
            <div className="sm:col-span-2">
              <CustomSelect
                size="sm"
                ariaLabel="Loại lệnh"
                value={draftKind}
                onChange={(v) => setDraftKind(v === 'curl' ? 'curl' : 'shell')}
                options={[
                  { value: 'curl', label: 'cURL API' },
                  { value: 'shell', label: 'Shell' },
                ]}
                className="w-full"
              />
            </div>
          </div>

          <textarea
            rows={5}
            value={draftCommand}
            onChange={(e) => {
              const val = e.target.value
              setDraftCommand(val)
              setDraftKind(detectCommandKind(val))
            }}
            placeholder={'curl -X POST "{{API_URL}}/auth/login" \\\n  -H "Content-Type: application/json" \\\n  -d \'{"user":"demo"}\''}
            className="w-full rounded-xl border border-hairline bg-[#0d1117] p-3 font-mono text-xs leading-relaxed text-gray-100 outline-none focus:border-primary dark:border-gray-700"
          />

          {envChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[10px] font-semibold text-ink-muted">Chèn nhanh:</span>
              {envChips.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDraftCommand((prev) => `${prev}{{${key}}}`)}
                  className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-primary hover:bg-primary hover:text-white"
                >
                  {`{{${key}}}`}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <CustomSelect
              size="sm"
              ariaLabel="Thư mục chạy lệnh"
              value={draftCwd}
              onChange={setDraftCwd}
              options={cwdOptions.length ? cwdOptions : [{ value: '', label: '(home)' }]}
              className="min-w-[200px] max-w-[300px]"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving || (!canModifySelected && Boolean(selectedCmd))}
                onClick={() => void handleSave()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-3 text-xs font-semibold text-primary hover:bg-primary hover:text-white disabled:opacity-45"
              >
                {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                <span>{selectedCmd && canModifySelected ? 'Cập nhật' : 'Lưu lệnh'}</span>
              </button>
              <button
                type="button"
                disabled={running || !draftCommand.trim() || !canExecute}
                onClick={() => void handleExecute()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-45"
              >
                {running ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                <span>Chạy trên PC</span>
              </button>
            </div>
          </div>
        </div>

        {/* Output / Response Viewer */}
        <div className="overflow-hidden rounded-2xl border border-gray-800 bg-[#0d1117] text-gray-100 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 bg-[#161b22] px-3 py-2">
            <div className="flex items-center gap-2">
              {lastParsed && lastParsed.statusCode > 0 ? (
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 font-mono text-[11px] font-bold',
                    lastParsed.statusCode >= 200 && lastParsed.statusCode < 300
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : lastParsed.statusCode >= 400 && lastParsed.statusCode < 500
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-red-500/20 text-red-300',
                  )}
                >
                  {lastParsed.statusCode} {lastParsed.statusText}
                </span>
              ) : lastExitCode !== null ? (
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 font-mono text-[11px] font-bold',
                    lastExitCode === 0 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300',
                  )}
                >
                  exit {lastExitCode}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-gray-400">
                  {draftKind === 'curl' ? <Globe size={13} /> : <TerminalIcon size={13} />}
                  Kết quả
                </span>
              )}
              {lastParsed && (
                <span className="font-mono text-[10px] text-gray-400">
                  {lastParsed.durationMs}ms · {lastParsed.sizeBytes}B
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              {(['body', 'headers', 'raw'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setResponseTab(tab)}
                  className={cn(
                    'rounded-md px-2 py-1 text-[10px] font-semibold uppercase',
                    responseTab === tab ? 'bg-primary text-white' : 'text-gray-400 hover:text-gray-200',
                  )}
                >
                  {tab === 'body' ? 'Body (JSON)' : tab === 'headers' ? 'Headers' : 'Raw'}
                </button>
              ))}
              {lastRaw && (
                <button
                  type="button"
                  onClick={() => {
                    const text = responseTab === 'body' && lastParsed ? lastParsed.prettyBody : lastRaw
                    void navigator.clipboard.writeText(text).then(() => toast.success('Đã copy kết quả!'))
                  }}
                  className="ml-1 rounded p-1 text-gray-400 hover:text-white"
                  title="Copy"
                >
                  <Copy size={12} />
                </button>
              )}
            </div>
          </div>

          <pre className="max-h-72 overflow-auto p-3 font-mono text-xs leading-relaxed text-gray-200">
            {running
              ? 'Đang gửi lệnh tới PC Agent...'
              : !lastRaw
                ? 'Chọn PC đang online và bấm "Chạy trên PC" để kiểm tra API / lệnh shell (không bị CORS vì chạy qua PC Agent).'
                : responseTab === 'body' && lastParsed
                  ? lastParsed.prettyBody
                  : responseTab === 'headers' && lastParsed
                    ? Object.entries(lastParsed.headers)
                        .map(([k, v]) => `${k}: ${v}`)
                        .join('\n') || '(Không có headers)'
                    : lastRaw}
          </pre>
        </div>

        {/* Last 10 Runs History */}
        {selectedCmd && selectedCmd.history.length > 0 && (
          <div className="rounded-xl border border-hairline/80 bg-canvas-card/85 p-3 dark:border-gray-800 dark:bg-dark-elevated/85">
            <h4 className="mb-2 inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
              <Clock size={12} /> Lịch sử gần nhất ({selectedCmd.history.length}/10)
            </h4>
            <div className="space-y-1">
              {selectedCmd.history.slice(0, 10).map((entry, idx) => (
                <button
                  key={`${entry.ranAt}-${idx}`}
                  type="button"
                  onClick={() => {
                    setLastRaw(entry.snippet)
                    setLastParsed(selectedCmd.kind === 'curl' ? parseCurlOutput(entry.snippet, entry.durationMs) : null)
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-hairline/60 bg-canvas px-2.5 py-1.5 text-left text-[11px] hover:border-primary/40 dark:border-gray-800 dark:bg-dark"
                >
                  <span className="font-mono font-semibold text-primary">{entry.status}</span>
                  <span className="truncate text-ink-muted">{entry.machineName || entry.ranBy}</span>
                  <span className="shrink-0 font-mono text-[10px] text-ink-muted">
                    {entry.durationMs}ms · {new Date(entry.ranAt).toLocaleTimeString('vi-VN', { hour12: false })}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  )
}

const BuildShellTab = memo(BuildShellTabInner)
export default BuildShellTab
