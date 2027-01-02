import {
  Globe,
  KeyRound, Variable
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'


interface Props {
  setActiveTab: (nextTab: "call" | "auth" | "env") => void
  activeTab: "call" | "auth" | "env"
  visibleEnvApiCount: number
  visibleEnvPresetCount: number
  logicalEnvPairsCount: number
}

export function PodApiTabs({
  setActiveTab,
  activeTab,
  visibleEnvApiCount,
  visibleEnvPresetCount,
  logicalEnvPairsCount,
}: Props) {
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-2.5"
      title="Gọi HTTP/cURL trực tiếp trong Pod K8s (HTTP-only an toàn), tự lấy IAM S2S Token & xem JSON Tree."
    >
      <div className="flex items-center gap-2">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400">
          <Globe size={15} />
        </div>
        <h1 className="text-base font-semibold leading-none text-ink">
          Pod API
        </h1>
      </div>

      <div className="inline-flex rounded-lg border border-line bg-ground p-0.5">
        <button
          type="button"
          onClick={() => setActiveTab('call')}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] font-semibold transition',
            activeTab === 'call'
              ? 'bg-panel text-ink shadow-sm ring-1 ring-line dark:ring-gray-700'
              : 'text-ink-muted hover:text-ink',
          )}
        >
          <Globe size={12} className="text-sky-500" />
          <span>Gọi API Pod</span>
          <span className="font-mono text-[10px] font-medium text-ink-muted">{visibleEnvApiCount}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('auth')}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] font-semibold transition',
            activeTab === 'auth'
              ? 'bg-panel text-ink shadow-sm ring-1 ring-line dark:ring-gray-700'
              : 'text-ink-muted hover:text-ink',
          )}
        >
          <KeyRound size={12} className="text-amber-500" />
          <span>Authen</span>
          <span className="font-mono text-[10px] font-medium text-ink-muted">{visibleEnvPresetCount}</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('env')}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] font-semibold transition',
            activeTab === 'env'
              ? 'bg-panel text-ink shadow-sm ring-1 ring-line dark:ring-gray-700'
              : 'text-ink-muted hover:text-ink',
          )}
        >
          <Variable size={12} className="text-emerald-500" />
          <span>Env</span>
          <span className="font-mono text-[10px] font-medium text-ink-muted">{logicalEnvPairsCount}</span>
        </button>
      </div>
    </div>
  )
}
