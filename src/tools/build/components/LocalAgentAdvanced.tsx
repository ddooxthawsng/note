import {
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  Eye,
  EyeOff,
  Loader2, Wifi
} from 'lucide-react'
import toast from 'react-hot-toast'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem, DropdownMenuTrigger
} from '@/shared/ui'
import {
  type BuildMachineProfile
} from '../localBuildAgentClient'


interface Props {
  setAdvancedOpen: React.Dispatch<React.SetStateAction<boolean>>
  advancedOpen: boolean
  activeProfile: BuildMachineProfile
  onUpdateActiveProfile: (patch: Partial<Omit<BuildMachineProfile, "id">>) => void
  showToken: boolean
  setShowToken: React.Dispatch<React.SetStateAction<boolean>>
  checkingAgent: boolean
  onProbeAgent: () => void
  handleCopyCliCommand: () => Promise<void>
}

export function LocalAgentAdvanced({
  setAdvancedOpen,
  advancedOpen,
  activeProfile,
  onUpdateActiveProfile,
  showToken,
  setShowToken,
  checkingAgent,
  onProbeAgent,
  handleCopyCliCommand,
}: Props) {
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-panel">
      <button
        type="button"
        onClick={() => setAdvancedOpen((v) => !v)}
        className="flex w-full items-center justify-between px-5 py-3.5 text-left transition hover:bg-rail"
      >
        <span className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Cấu hình nâng cao (Port / Token thủ công / Chạy tay CLI)
        </span>
        {advancedOpen ? <ChevronUp size={15} className="text-ink-muted" /> : <ChevronDown size={15} className="text-ink-muted" />}
      </button>

      {advancedOpen && (
        <div className="space-y-4 border-t border-line p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Agent URL
              </label>
              <input
                type="text"
                value={activeProfile.agentUrl}
                onChange={(e) => onUpdateActiveProfile({ agentUrl: e.target.value })}
                className="w-full rounded-xl border border-line bg-ground px-3 py-2 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Pairing Token (tự điền khi auto-pair)
              </label>
              <div className="flex items-center gap-1.5">
                <div className="flex min-w-0 flex-1 items-center rounded-xl border border-line bg-ground px-2.5 focus-within:border-accent">
                  <input
                    type={showToken ? 'text' : 'password'}
                    value={activeProfile.token}
                    onChange={(e) => onUpdateActiveProfile({ token: e.target.value.trim() })}
                    placeholder="Tự động điền khi kết nối..."
                    className="min-w-0 flex-1 bg-transparent py-2 font-mono text-xs text-ink outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((v) => !v)}
                    className="p-1 text-ink-muted hover:text-ink"
                  >
                    {showToken ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const text = (await navigator.clipboard.readText()).trim()
                      if (text) {
                        onUpdateActiveProfile({ token: text })
                        toast.success('Đã dán Token!')
                      }
                    } catch {
                      toast.error('Không đọc được clipboard')
                    }
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-line bg-ground px-3 py-2 text-xs font-medium text-ink-body hover:border-accent/40 hover:text-ink"
                >
                  <ClipboardPaste size={13} /> Dán
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={checkingAgent}
              onClick={onProbeAgent}
              className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-ground px-3.5 py-2 text-xs font-medium text-ink transition hover:border-accent/40 hover:text-accent-text disabled:opacity-50"
            >
              {checkingAgent ? <Loader2 size={13} className="animate-spin" /> : <Wifi size={13} className="text-ink-muted" />}
              <span>Kiểm tra kết nối</span>
            </button>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-ground px-3 py-2 text-xs font-medium text-ink-body transition hover:border-accent/40 hover:text-ink"
                >
                  <Download size={13} className="text-ink-muted" />
                  <span>Tải &amp; CLI</span>
                  <ChevronDown size={12} className="text-ink-muted" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuItem asChild>
                  <a href="/tool-build-agent.mjs" download="tool-build-agent.mjs">
                    <Download size={13} className="text-ink-muted" />
                    <span>Tải file .mjs gốc</span>
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void handleCopyCliCommand()}>
                  <Copy size={13} className="text-ink-muted" />
                  <span>Copy npm.cmd run build-agent</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <p className="text-[11px] text-ink-muted">
            Domain riêng ngoài Cloudflare Pages / Firebase: thêm cờ <code className="rounded border border-line bg-ground px-1 font-mono text-ink">--origin https://domain</code>. Muốn tắt auto-pair: thêm <code className="rounded border border-line bg-ground px-1 font-mono text-ink">--strict-pair</code>.
          </p>
        </div>
      )}
    </div>
  )
}
