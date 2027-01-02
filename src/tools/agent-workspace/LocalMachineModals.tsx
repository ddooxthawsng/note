import { useEffect, useState } from 'react'
import { ArrowUp, ArrowUpCircle, Check, Folder, FolderGit2, FolderOpen, GitBranch, Loader2 } from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Switch,
  Textarea,
} from '@/shared/ui'
import {
  EXPECTED_LOCAL_AGENT_VERSION,
  type BrowseDirResponse,
  type LocalBindingStatus,
  type LocalPresetConfig,
  type LocalProviderConfig,
  type PickDirResponse,
  type ProviderKind,
} from './localWorkspaceClient'
import { WORKSPACE_MODES, type WorkspaceMode } from './workspaceModes'

const slugify = (raw: string) =>
  raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)

const splitLines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)

const TEMPLATE_CHIPS = ['{{promptFile}}', '{{outputFile}}', '{{workingDir}}', '{{mode}}', '{{role}}', '{{model}}']

const PROVIDER_TEMPLATES: Array<{
  label: string
  id: string
  kind: ProviderKind
  cmd: string
  args: string[]
  readArgs: string[]
  writeArgs: string[]
}> = [
  { label: 'Codex CLI', id: 'codex', kind: 'codex-stdio', cmd: 'codex', args: ['app-server'], readArgs: [], writeArgs: [] },
  { label: 'Claude Code', id: 'claude', kind: 'claude-cli', cmd: 'claude', args: [], readArgs: [], writeArgs: [] },
  { label: 'Gemini CLI', id: 'gemini', kind: 'gemini-cli', cmd: 'gemini', args: [], readArgs: [], writeArgs: [] },
  {
    label: 'Aider',
    id: 'aider',
    kind: 'generic-cli',
    cmd: 'aider',
    args: [],
    readArgs: ['--message-file', '{{promptFile}}', '--yes', '--no-auto-commits'],
    writeArgs: ['--message-file', '{{promptFile}}', '--yes', '--no-auto-commits'],
  },
  {
    label: 'OpenCode',
    id: 'opencode',
    kind: 'generic-cli',
    cmd: 'opencode',
    args: ['run', '--file', '{{promptFile}}'],
    readArgs: [],
    writeArgs: [],
  },
  { label: 'Qwen Code', id: 'qwen', kind: 'gemini-cli', cmd: 'qwen', args: [], readArgs: [], writeArgs: [] },
  { label: 'Tùy chỉnh', id: '', kind: 'generic-cli', cmd: '', args: [], readArgs: [], writeArgs: [] },
]

export function ProviderConfigDialog({
  open,
  onOpenChange,
  initial,
  busy,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: LocalProviderConfig | null
  busy: boolean
  onSave: (cfg: Omit<LocalProviderConfig, 'builtin' | 'ready'>) => Promise<void>
}) {
  const [id, setId] = useState('')
  const [kind, setKind] = useState<ProviderKind>('generic-cli')
  const [cmd, setCmd] = useState('')
  const [argsText, setArgsText] = useState('')
  const [readArgsText, setReadArgsText] = useState('')
  const [writeArgsText, setWriteArgsText] = useState('')
  const [timeoutSec, setTimeoutSec] = useState('180')
  const [stdin, setStdin] = useState(false)
  const [supportsWrite, setSupportsWrite] = useState(true)
  const [showSplitArgs, setShowSplitArgs] = useState(false)

  useEffect(() => {
    if (!open) return
    if (initial) {
      setId(initial.id)
      setKind(initial.kind)
      setCmd(initial.cmd)
      setArgsText((initial.args ?? []).join('\n'))
      setReadArgsText((initial.readArgs ?? []).join('\n'))
      setWriteArgsText((initial.writeArgs ?? []).join('\n'))
      setTimeoutSec(String(initial.timeoutSec || 180))
      setStdin(Boolean(initial.stdin))
      setSupportsWrite(initial.supportsWrite !== false)
      setShowSplitArgs((initial.readArgs ?? []).length > 0 || (initial.writeArgs ?? []).length > 0)
    } else {
      setId('')
      setKind('generic-cli')
      setCmd('')
      setArgsText('')
      setReadArgsText('')
      setWriteArgsText('')
      setTimeoutSec('180')
      setStdin(false)
      setSupportsWrite(true)
      setShowSplitArgs(false)
    }
  }, [open, initial])

  const applyTemplate = (tpl: (typeof PROVIDER_TEMPLATES)[number]) => {
    setId(tpl.id)
    setKind(tpl.kind)
    setCmd(tpl.cmd)
    setArgsText(tpl.args.join('\n'))
    setReadArgsText(tpl.readArgs.join('\n'))
    setWriteArgsText(tpl.writeArgs.join('\n'))
    setShowSplitArgs(tpl.readArgs.length > 0 || tpl.writeArgs.length > 0)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{initial ? `Cấu hình CLI: ${initial.id}` : 'Cắm CLI Provider mới'}</DialogTitle>
          <DialogDescription>
            Cấu hình chỉ lưu cục bộ tại máy PC này (~/.faro/workspace/providers.json), không gửi lệnh lên Cloud.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[68vh] space-y-3 overflow-y-auto px-5 py-4 text-xs">
          {!initial && (
            <div className="space-y-1.5">
              <p className="font-medium text-ink">Mẫu điền nhanh</p>
              <div className="flex flex-wrap gap-1.5">
                {PROVIDER_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="rounded-full border border-line bg-panel px-3 py-1 text-xs text-ink-body transition hover:border-accent hover:text-accent-text"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 font-medium text-ink">
              Slug ID
              <Input
                value={id}
                disabled={Boolean(initial)}
                onChange={(e) => setId(slugify(e.target.value))}
                placeholder="vd: aider, opencode, my-cli"
              />
            </label>
            <div className="space-y-1 font-medium text-ink">
              <p>Loại giao thức</p>
              <CustomSelect
                ariaLabel="Loại giao thức CLI"
                value={kind}
                onChange={(v) => setKind(v as ProviderKind)}
                options={[
                  { value: 'generic-cli', label: 'Generic CLI (bất kỳ)' },
                  { value: 'codex-stdio', label: 'Codex stdio JSON-RPC' },
                  { value: 'claude-cli', label: 'Claude Code CLI' },
                  { value: 'gemini-cli', label: 'Gemini / Qwen CLI' },
                  { value: 'sim', label: 'Mô phỏng (sim)' },
                ]}
                className="w-full"
              />
            </div>
          </div>

          {kind !== 'sim' && (
            <>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_120px]">
                <label className="space-y-1 font-medium text-ink">
                  Lệnh hoặc đường dẫn file thực thi
                  <Input
                    value={cmd}
                    onChange={(e) => setCmd(e.target.value)}
                    placeholder="vd: codex, claude, hoặc C:\...\cli.exe"
                  />
                </label>
                <label className="space-y-1 font-medium text-ink">
                  Timeout (giây)
                  <Input
                    type="number"
                    min={5}
                    max={900}
                    value={timeoutSec}
                    onChange={(e) => setTimeoutSec(e.target.value)}
                  />
                </label>
              </div>

              <div className="space-y-1">
                <label className="font-medium text-ink" htmlFor="aw-prov-args">
                  Tham số mặc định (mỗi dòng 1 tham số)
                </label>
                <Textarea
                  id="aw-prov-args"
                  rows={3}
                  className="font-mono text-xs"
                  value={argsText}
                  onChange={(e) => setArgsText(e.target.value)}
                  placeholder={'--message-file\n{{promptFile}}'}
                />
                {kind === 'generic-cli' && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-ink-muted">Chèn biến:</span>
                    {TEMPLATE_CHIPS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setArgsText((prev) => (prev.trim() ? `${prev.trim()}\n${chip}` : chip))}
                        className="rounded border border-line bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink hover:border-accent"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {kind === 'generic-cli' && (
                <div className="space-y-2 rounded-lg border border-line bg-ground p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-ink">Tách riêng tham số cho Đọc / Ghi</span>
                    <Switch checked={showSplitArgs} onCheckedChange={setShowSplitArgs} aria-label="Tách riêng tham số đọc ghi" />
                  </div>
                  {showSplitArgs && (
                    <div className="grid gap-3 pt-1 sm:grid-cols-2">
                      <label className="space-y-1 font-medium text-ink">
                        Tham số chế độ Đọc (readArgs)
                        <Textarea rows={3} className="font-mono text-xs" value={readArgsText} onChange={(e) => setReadArgsText(e.target.value)} />
                      </label>
                      <label className="space-y-1 font-medium text-ink">
                        Tham số chế độ Ghi (writeArgs)
                        <Textarea rows={3} className="font-mono text-xs" value={writeArgsText} onChange={(e) => setWriteArgsText(e.target.value)} />
                      </label>
                    </div>
                  )}
                </div>
              )}

              <div className="grid gap-2 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-ground px-3 py-2">
                  <span className="font-medium text-ink">Cho phép sửa code</span>
                  <Switch checked={supportsWrite} onCheckedChange={setSupportsWrite} aria-label="Cho phép sửa code" />
                </div>
                {kind === 'generic-cli' && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-ground px-3 py-2">
                    <span className="font-medium text-ink">Truyền JSON qua stdin</span>
                    <Switch checked={stdin} onCheckedChange={setStdin} aria-label="Truyền JSON qua stdin" />
                  </div>
                )}
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Hủy</Button>
          <Button
            variant="primary"
            disabled={busy || !id.trim() || (kind !== 'sim' && !cmd.trim())}
            onClick={() =>
              void onSave({
                id: id.trim(),
                kind,
                cmd: cmd.trim(),
                args: splitLines(argsText),
                readArgs: showSplitArgs ? splitLines(readArgsText) : [],
                writeArgs: showSplitArgs ? splitLines(writeArgsText) : [],
                timeoutSec: Math.max(5, Math.min(900, Number(timeoutSec) || 180)),
                stdin,
                supportsWrite,
              })
            }
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            Lưu cấu hình CLI
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const PRESET_TEMPLATES: Array<{ label: string; id: string; cmd: string; args: string[] }> = [
  { label: 'npm test', id: 'npm-test', cmd: 'npm', args: ['test'] },
  { label: 'pnpm test', id: 'pnpm-test', cmd: 'pnpm', args: ['test'] },
  { label: 'Maven', id: 'maven-test', cmd: 'mvn', args: ['test', '-B'] },
  { label: 'Gradle', id: 'gradle-test', cmd: 'gradlew', args: ['test'] },
  { label: 'Cargo', id: 'cargo-test', cmd: 'cargo', args: ['test', '--quiet'] },
  { label: 'Pytest', id: 'pytest', cmd: 'pytest', args: ['-q'] },
  { label: 'Node Test', id: 'node-test', cmd: 'node', args: ['--test'] },
]

export function PresetConfigDialog({
  open,
  onOpenChange,
  busy,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  busy: boolean
  onSave: (cfg: LocalPresetConfig) => Promise<void>
}) {
  const [id, setId] = useState('')
  const [cmd, setCmd] = useState('')
  const [argsText, setArgsText] = useState('')
  const [timeoutSec, setTimeoutSec] = useState('120')

  useEffect(() => {
    if (!open) return
    setId('')
    setCmd('')
    setArgsText('')
    setTimeoutSec('120')
  }, [open])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>Thêm Preset kiểm thử cục bộ</DialogTitle>
          <DialogDescription>Lệnh test chạy cô lập trên bản sao C1, không tác động tới repo gốc.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 px-5 py-4 text-xs">
          <div className="flex flex-wrap gap-1.5">
            {PRESET_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  setId(tpl.id)
                  setCmd(tpl.cmd)
                  setArgsText(tpl.args.join('\n'))
                }}
                className="rounded-full border border-line bg-panel px-2.5 py-1 text-xs text-ink-body hover:border-accent hover:text-accent-text"
              >
                {tpl.label}
              </button>
            ))}
          </div>
          <label className="block space-y-1 font-medium text-ink">
            Slug Preset
            <Input value={id} onChange={(e) => setId(slugify(e.target.value))} placeholder="vd: npm-test, maven-unit" />
          </label>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_120px]">
            <label className="space-y-1 font-medium text-ink">
              Lệnh thực thi
              <Input value={cmd} onChange={(e) => setCmd(e.target.value)} placeholder="vd: npm, mvn, cargo, pytest" />
            </label>
            <label className="space-y-1 font-medium text-ink">
              Timeout (giây)
              <Input type="number" min={5} max={600} value={timeoutSec} onChange={(e) => setTimeoutSec(e.target.value)} />
            </label>
          </div>
          <label className="block space-y-1 font-medium text-ink">
            Tham số (mỗi dòng 1 tham số)
            <Textarea rows={3} className="font-mono text-xs" value={argsText} onChange={(e) => setArgsText(e.target.value)} placeholder="test" />
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Hủy</Button>
          <Button
            variant="primary"
            disabled={busy || !id.trim() || !cmd.trim()}
            onClick={() =>
              void onSave({
                id: id.trim(),
                cmd: cmd.trim(),
                args: splitLines(argsText),
                timeoutSec: Math.max(5, Math.min(600, Number(timeoutSec) || 120)),
              })
            }
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            Lưu Preset
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function BindProjectDialog({
  open,
  onOpenChange,
  initial,
  availablePresets,
  busy,
  onBrowse,
  onPickDir,
  needsAgentUpdate,
  onUpdateAgent,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: LocalBindingStatus | null
  availablePresets: string[]
  busy: boolean
  onBrowse: (path?: string) => Promise<BrowseDirResponse>
  onPickDir?: (initialPath?: string) => Promise<PickDirResponse>
  needsAgentUpdate?: boolean
  onUpdateAgent?: () => Promise<void>
  onSave: (payload: { alias: string; root: string; presets: string[]; allowWrite: boolean; workspaceMode: WorkspaceMode }) => Promise<void>
}) {
  const [alias, setAlias] = useState('')
  const [root, setRoot] = useState('')
  const [presets, setPresets] = useState<string[]>(['unit'])
  const [allowWrite, setAllowWrite] = useState(false)
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('direct')
  const [browseData, setBrowseData] = useState<BrowseDirResponse | null>(null)
  const [browsing, setBrowsing] = useState(false)
  const [pickingNative, setPickingNative] = useState(false)
  const [browseErr, setBrowseErr] = useState<string | null>(null)
  const [gitTopLevelHint, setGitTopLevelHint] = useState<string | null>(null)

  const loadDir = async (dirPath?: string) => {
    setBrowsing(true)
    setBrowseErr(null)
    try {
      const res = await onBrowse(dirPath)
      setBrowseData(res)
    } catch (e) {
      setBrowseErr(e instanceof Error ? e.message : 'Không duyệt được thư mục.')
    } finally {
      setBrowsing(false)
    }
  }

  const handleSelectPath = (dirPath: string, suggestedName?: string, topLevel?: string | null) => {
    setRoot(dirPath)
    if (suggestedName && !alias.trim()) setAlias(suggestedName.slice(0, 60))
    setGitTopLevelHint(topLevel && topLevel !== dirPath ? topLevel : null)
  }

  const handleNativePick = async () => {
    if (!onPickDir || pickingNative) return
    setPickingNative(true)
    setBrowseErr(null)
    try {
      const res = await onPickDir(root.trim() || browseData?.currentPath || undefined)
      if (!res.cancelled && res.path) {
        handleSelectPath(res.path, res.name, res.isGitRepo ? null : res.gitTopLevel)
        void loadDir(res.path)
      }
    } catch (e) {
      setBrowseErr(e instanceof Error ? e.message : 'Không mở được hộp thoại chọn thư mục.')
    } finally {
      setPickingNative(false)
    }
  }

  useEffect(() => {
    if (!open) return
    setGitTopLevelHint(null)
    setBrowseErr(null)
    if (initial) {
      setAlias(initial.alias)
      setRoot(initial.root)
      setPresets(initial.presets.length ? initial.presets : ['unit'])
      setAllowWrite(initial.allowWrite)
      setWorkspaceMode(initial.workspaceMode || 'isolated-clone')
      void loadDir(initial.root || undefined)
    } else {
      setAlias('')
      setRoot('')
      setPresets(['unit'])
      setAllowWrite(false)
      setWorkspaceMode('direct')
      void loadDir(undefined)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial])

  const activeTopLevel =
    gitTopLevelHint || (!browseData?.currentIsGitRepo && browseData?.gitTopLevel ? browseData.gitTopLevel : null)

  const folderNameFromPath = (p: string) => {
    const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/)
    return parts[parts.length - 1] || p
  }

  const presetList = Array.from(new Set(['unit', ...availablePresets]))

  const togglePreset = (p: string) => {
    setPresets((prev) => {
      if (prev.includes(p)) {
        const next = prev.filter((x) => x !== p)
        return next.length ? next : ['unit']
      }
      return prev.length < 8 ? [...prev, p] : prev
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{initial ? `Sửa dự án: ${initial.alias}` : 'Đăng ký dự án Git trên máy này'}</DialogTitle>
          <DialogDescription>
            Đường dẫn thư mục chỉ lưu trên máy local, không bao giờ gửi lên Cloud.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[68vh] space-y-3 overflow-y-auto px-5 py-4 text-xs">
          {needsAgentUpdate && onUpdateAgent && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2">
              <p className="text-[11px] text-ink">
                Cập nhật Workspace Agent lên <strong className="font-mono">{EXPECTED_LOCAL_AGENT_VERSION}</strong> để mở hộp thoại chọn thư mục gốc &amp; hỗ trợ Git Submodule.
              </p>
              <Button size="sm" variant="primary" disabled={busy} onClick={() => void onUpdateAgent()}>
                <ArrowUpCircle size={13} /> Cập nhật Agent ({EXPECTED_LOCAL_AGENT_VERSION})
              </Button>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 font-medium text-ink">
              Tên hiển thị (alias)
              <Input value={alias} maxLength={60} onChange={(e) => setAlias(e.target.value)} placeholder="vd: Banking API" />
            </label>
            <div className="space-y-1 font-medium text-ink">
              <label htmlFor="aw-bind-root">Đường dẫn thư mục gốc Git</label>
              <div className="flex items-center gap-1.5">
                <Input
                  id="aw-bind-root"
                  value={root}
                  onChange={(e) => {
                    setRoot(e.target.value)
                    setGitTopLevelHint(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && root.trim()) {
                      e.preventDefault()
                      void loadDir(root.trim())
                    }
                  }}
                  placeholder="D:\Projects\Demo"
                  className="min-w-0 flex-1"
                />
                {onPickDir && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || pickingNative}
                    onClick={() => void handleNativePick()}
                    className="shrink-0"
                  >
                    {pickingNative ? <Loader2 size={13} className="animate-spin" /> : <FolderOpen size={13} />}
                    {pickingNative ? 'Đang mở hộp thoại...' : 'Chọn thư mục...'}
                  </Button>
                )}
              </div>
            </div>
          </div>

          {activeTopLevel && activeTopLevel !== root.trim() && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-subtle px-3 py-2 text-[11px]">
              <span className="min-w-0 flex-1 text-ink">
                Thư mục này nằm bên trong repo Git <strong className="break-all font-mono">{activeTopLevel}</strong>.
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  handleSelectPath(activeTopLevel, folderNameFromPath(activeTopLevel), null)
                  void loadDir(activeTopLevel)
                }}
              >
                Dùng gốc Git
              </Button>
            </div>
          )}

          <div className="space-y-2 rounded-lg border border-line bg-ground p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="truncate font-mono text-[11px] text-ink-muted">
                  {browseData?.currentPath || 'Chọn ổ đĩa / thư mục'}
                </span>
                {browseData?.currentIsGitRepo && <Badge variant="success">Git</Badge>}
                {(browseData?.currentIsSubmodule || browseData?.currentHasSubmodules) && (
                  <Badge variant="info">
                    <GitBranch size={11} className="mr-1 inline" />
                    Submodule
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {browseData?.currentPath && (
                  <Button
                    type="button"
                    size="sm"
                    variant={root.trim() === browseData.currentPath ? 'primary' : 'outline'}
                    onClick={() =>
                      handleSelectPath(
                        browseData.currentPath,
                        folderNameFromPath(browseData.currentPath),
                        browseData.currentIsGitRepo ? null : browseData.gitTopLevel,
                      )
                    }
                  >
                    <Check size={13} /> Chọn thư mục này
                  </Button>
                )}
                {browseData?.parentPath && (
                  <Button type="button" size="sm" variant="outline" onClick={() => void loadDir(browseData.parentPath || undefined)}>
                    <ArrowUp size={13} /> Lên trên
                  </Button>
                )}
                <Button type="button" size="sm" variant="outline" onClick={() => void loadDir(undefined)}>
                  Gốc ổ đĩa
                </Button>
              </div>
            </div>
            {browseErr && <p className="text-status-err">{browseErr}</p>}
            {browsing ? (
              <p className="flex items-center gap-1.5 py-2 text-ink-muted">
                <Loader2 size={13} className="animate-spin" /> Đang đọc thư mục...
              </p>
            ) : (
              <ul className="max-h-44 divide-y divide-line overflow-y-auto rounded-md border border-line bg-panel">
                {(browseData?.entries ?? []).length === 0 && (
                  <li className="px-3 py-2 text-ink-muted">Không có thư mục con.</li>
                )}
                {(browseData?.entries ?? []).map((entry) => {
                  const isSelected = root.trim() === entry.path
                  return (
                    <li key={entry.path} className="flex items-center justify-between gap-2 px-3 py-1.5 hover:bg-rail">
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-2 text-left text-ink"
                        onClick={() => {
                          if (entry.isGitRepo) {
                            handleSelectPath(entry.path, entry.name, null)
                          }
                          void loadDir(entry.path)
                        }}
                      >
                        {entry.isGitRepo ? (
                          <FolderGit2 size={14} className="shrink-0 text-status-ok" />
                        ) : (
                          <Folder size={14} className="shrink-0 text-ink-muted" />
                        )}
                        <span className="truncate">{entry.name}</span>
                        {entry.isGitRepo && <Badge variant="success">Git</Badge>}
                        {(entry.isSubmodule || entry.hasSubmodules) && (
                          <Badge variant="info">Submodule</Badge>
                        )}
                      </button>
                      <Button
                        type="button"
                        size="sm"
                        variant={isSelected ? 'primary' : 'outline'}
                        onClick={() => {
                          handleSelectPath(entry.path, entry.name, null)
                          if (!entry.isGitRepo) void loadDir(entry.path)
                        }}
                      >
                        {isSelected ? 'Đã chọn' : 'Chọn'}
                      </Button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <div className="space-y-1.5">
            <p className="font-medium text-ink">Preset kiểm thử được phép chạy trên dự án này</p>
            <div className="flex flex-wrap gap-1.5">
              {presetList.map((p) => {
                const active = presets.includes(p)
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => togglePreset(p)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] transition ${active ? 'border-accent bg-accent/15 text-accent-text' : 'border-line bg-panel text-ink-body hover:bg-rail'}`}
                  >
                    {p}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="font-medium text-ink">Chế độ thư mục mặc định</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {WORKSPACE_MODES.map((m) => {
                const selected = workspaceMode === m.id
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setWorkspaceMode(m.id)}
                    className={`flex flex-col items-start gap-1 rounded-lg border p-2.5 text-left transition ${selected ? 'border-accent bg-accent/10' : 'border-line bg-ground hover:bg-rail'}`}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span className="font-semibold text-ink">{m.shortLabel}</span>
                      {m.recommended && <Badge variant="success">Khuyên dùng</Badge>}
                    </div>
                    <p className="text-[11px] leading-4 text-ink-muted">{m.output}</p>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-status-warn/40 bg-status-warn-soft p-3">
            <div>
              <p className="font-medium text-ink">Cho phép CLI thật ghi code trên dự án này</p>
              <p className="text-[11px] text-ink-muted">
                {workspaceMode === 'direct'
                  ? 'Sửa trực tiếp trên nhánh hiện tại sau khi duyệt A1 (có chụp mốc C0/C1/C2).'
                  : workspaceMode === 'worktree'
                    ? 'Tạo nhánh faro/... riêng; giữ nguyên file đang làm dở ở thư mục chính.'
                    : 'Repo gốc luôn được bảo vệ; mọi thay đổi chỉ xuất qua patch sau khi bạn duyệt A2.'}
              </p>
            </div>
            <Switch checked={allowWrite} onCheckedChange={setAllowWrite} aria-label="Cho phép ghi CLI" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Hủy</Button>
          <Button
            variant="primary"
            disabled={busy || !alias.trim() || !root.trim()}
            onClick={() => void onSave({ alias: alias.trim(), root: root.trim(), presets, allowWrite, workspaceMode })}
          >
            {busy && <Loader2 size={14} className="animate-spin" />}
            Lưu & đăng ký
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
