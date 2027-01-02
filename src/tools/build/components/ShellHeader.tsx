import {
  Globe, Monitor, Server, Terminal as TerminalIcon, Variable,
  Wifi,
  WifiOff
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  type OnlinePcAgent
} from '../buildApiClient'
import type { useShellTransport } from './useShellTransport'

interface Props {
  mode: "all" | "shell-only" | "api-only"
  switchEditorMode: (nextKind: "curl" | "shell") => void
  draftKind: "curl" | "shell"
  onOpenPodApiTool: (() => void) | undefined
  totalApiCommandsCount: number | undefined
  isMobileMode: boolean
  onlineAgents: OnlinePcAgent[]
  onGoToEnvTab: () => void
  varCounts: { all: number; shared: number; template: number; path: number; }
  transport: Pick<ReturnType<typeof useShellTransport>,
    'handleTargetClick' | 'hasActiveTarget' | 'activeRemoteAgent'
    | 'targetLabel'
  >
}

export function ShellHeader({
  mode, switchEditorMode, draftKind, onOpenPodApiTool, totalApiCommandsCount, isMobileMode,
  onlineAgents, onGoToEnvTab, varCounts, transport,
}: Props) {
  const {
    handleTargetClick, hasActiveTarget, activeRemoteAgent, targetLabel
  } = transport

  return (
    <section className="shrink-0 rounded-2xl border border-line bg-panel p-3 shadow-sm">
    <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
        {mode === 'all' ? (
          <div className="grid grid-cols-2 rounded-xl border border-line bg-ground p-0.5 sm:inline-flex">
            <button
              type="button"
              onClick={() => switchEditorMode('curl')}
              className={cn(
                'inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:min-h-0',
                draftKind === 'curl'
                  ? 'bg-accent text-white shadow-sm'
                  : 'text-ink-muted hover:text-ink',
              )}
            >
              <Globe size={14} />
              <span>Test API (cURL)</span>
            </button>
            <button
              type="button"
              onClick={() => switchEditorMode('shell')}
              className={cn(
                'inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition sm:min-h-0',
                draftKind === 'shell'
                  ? 'bg-accent text-white shadow-sm'
                  : 'text-ink-muted hover:text-ink',
              )}
            >
              <TerminalIcon size={14} />
              <span>Lệnh Shell</span>
            </button>
          </div>
        ) : mode === 'api-only' ? (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-sky-500/35 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300">
            <Server size={14} />
            <span>Gọi API trực tiếp từ Pod Shell / PC</span>
          </span>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-line bg-ground px-3 py-1.5 text-xs font-semibold text-ink">
              <TerminalIcon size={14} className="text-accent-text" />
              <span>Kho Lệnh Terminal (Shell)</span>
            </span>
            {onOpenPodApiTool && (
              <button
                type="button"
                onClick={onOpenPodApiTool}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-700 transition hover:bg-sky-600 hover:text-white sm:min-h-0 dark:text-sky-300"
              >
                <Globe size={13} />
                <span>
                  Mở công cụ Pod API
                  {typeof totalApiCommandsCount === 'number' ? ` (${totalApiCommandsCount})` : ''}
                </span>
              </button>
            )}
          </div>
        )}
        <p className="text-[11px] leading-snug text-ink-muted">
          {mode === 'api-only'
            ? 'Chọn Pod K8s đích, tự động lấy IAM S2S Token, format JSON Tree và lưu + đặt tên tái sử dụng.'
            : draftKind === 'curl'
              ? 'Chạy cURL qua PC Agent (không bị CORS), tự tách Status, Headers & Pretty JSON.'
              : 'Chạy lệnh terminal trong thư mục dự án trên PC và xem log trực tiếp.'}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleTargetClick}
          className={cn(
            'inline-flex min-h-[40px] max-w-full items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition sm:h-9 sm:min-h-0',
            hasActiveTarget
              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300'
              : 'border-amber-500/45 bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:text-amber-200',
          )}
          title="Chọn máy tính thực thi hoặc kết nối Local Agent"
        >
          {hasActiveTarget ? (
            <>
              <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
              {activeRemoteAgent ? <Monitor size={13} className="shrink-0" /> : <Wifi size={13} className="shrink-0" />}
              <span className="truncate">{targetLabel}</span>
            </>
          ) : (
            <>
              <WifiOff size={13} className="shrink-0" />
              <span className="truncate">
                {isMobileMode || onlineAgents.length > 0 ? 'Chọn PC Online' : 'Kết nối Agent'}
              </span>
            </>
          )}
        </button>
        <button
          type="button"
          onClick={onGoToEnvTab}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-line bg-ground px-3 text-xs font-semibold text-ink-body transition hover:border-accent/50 hover:text-accent-text sm:h-9 sm:min-h-0"
          title="Mở tab Env để quản lý biến {{...}}"
        >
          <Variable size={13} className="text-accent-text" />
          <span>Env ({varCounts.all})</span>
        </button>
      </div>
    </div>
      </section>
  )
}
