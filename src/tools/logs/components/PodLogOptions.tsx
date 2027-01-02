import {
  Activity, ChevronDown, Download, Play, SlidersHorizontal,
  Square
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger, Popover,
  PopoverContent,
  PopoverTrigger,
  Switch
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type { K8sPodSummary } from '../types'


interface Props {
  logOptsOpen: boolean
  setLogOptsOpen: React.Dispatch<React.SetStateAction<boolean>>
  logOptionsSummary: string
  previous: boolean
  tailLines: number
  onChangeTailLines: (n: number) => void
  sinceSeconds: number
  onChangeSinceSeconds: (s: number) => void
  onTogglePrevious: (v: boolean) => void
  streaming: boolean
  onStopTail: () => void
  onStartTail: () => void
  activePod: K8sPodSummary | null
  transportMode: "none" | "local" | "cloud-relay"
  onFetchSnapshot: () => void
  loadingEvents: boolean
  onLoadEvents: () => void
}

export function PodLogOptions({
  logOptsOpen,
  setLogOptsOpen,
  logOptionsSummary,
  previous,
  tailLines,
  onChangeTailLines,
  sinceSeconds,
  onChangeSinceSeconds,
  onTogglePrevious,
  streaming,
  onStopTail,
  onStartTail,
  activePod,
  transportMode,
  onFetchSnapshot,
  loadingEvents,
  onLoadEvents,
}: Props) {
  return (
    <div className="ml-auto flex shrink-0 items-center gap-1.5">
      <Popover open={logOptsOpen} onOpenChange={setLogOptsOpen} modal={false}>
        <PopoverTrigger asChild>
          <button
            type="button"
            title="Tuỳ chọn tải log"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 text-xs font-medium text-ink-body transition hover:border-accent/40 hover:text-ink"
          >
            <SlidersHorizontal size={12} className="text-ink-muted" />
            <span className="font-mono text-[11px]">{logOptionsSummary}</span>
            {previous && (
              <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1 py-0 text-[9.5px] font-semibold text-amber-700 dark:text-amber-300">
                <span className="h-1 w-1 rounded-full bg-amber-500" />
                prev
              </span>
            )}
            <ChevronDown size={12} className="text-ink-muted" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={6} className="w-64 p-3 shadow-2xl">
          <div className="flex flex-col gap-2.5 text-xs">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Tuỳ chọn log
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-ink-body">
                Số dòng
              </span>
              <CustomSelect
                size="sm"
                className="w-full"
                value={String(tailLines)}
                onChange={(v) => onChangeTailLines(Number(v) || 500)}
                options={[
                  { label: '200 dòng', value: '200' },
                  { label: '500 dòng', value: '500' },
                  { label: '1000 dòng', value: '1000' },
                  { label: '2000 dòng', value: '2000' },
                  { label: '5000 dòng', value: '5000' },
                ]}
              />
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-medium text-ink-body">
                Từ
              </span>
              <CustomSelect
                size="sm"
                className="w-full"
                value={String(sinceSeconds)}
                onChange={(v) => onChangeSinceSeconds(Number(v) || 0)}
                options={[
                  { label: 'Tất cả', value: '0' },
                  { label: '5 phút', value: '300' },
                  { label: '15 phút', value: '900' },
                  { label: '1 giờ', value: '3600' },
                  { label: '6 giờ', value: '21600' },
                ]}
              />
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-line pt-2">
              <div>
                <div className="font-medium text-ink">Trước crash</div>
                <div className="font-mono text-[10px] text-ink-muted">--previous</div>
              </div>
              <Switch
                checked={previous}
                onCheckedChange={onTogglePrevious}
                aria-label="Trước crash (--previous)"
              />
            </div>
          </div>
        </PopoverContent>
      </Popover>

      {/* Split Primary CTA: [▶ Live Tail ▾] */}
      <div className="inline-flex h-8 shrink-0 items-stretch overflow-hidden rounded-lg shadow-sm">
        {streaming ? (
          <button
            type="button"
            onClick={onStopTail}
            className="inline-flex items-center gap-1.5 bg-red-600 px-3 text-xs font-semibold text-white transition hover:bg-red-700"
          >
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
            <Square size={10} />
            Dừng Tail
          </button>
        ) : (
          <button
            type="button"
            onClick={onStartTail}
            disabled={!activePod || transportMode === 'none'}
            className="inline-flex items-center gap-1.5 bg-accent px-3 text-xs font-semibold text-white transition hover:bg-accent-hover disabled:opacity-50"
          >
            <Play size={11} />
            Live Tail
          </button>
        )}

        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={!activePod || transportMode === 'none'}
              aria-label="Tuỳ chọn chạy log khác"
              title="Snapshot / Tải K8s Events"
              className={cn(
                'inline-flex w-7 items-center justify-center border-l border-white/25 text-white transition disabled:opacity-50',
                streaming
                  ? 'bg-red-600 hover:bg-red-700'
                  : 'bg-accent hover:bg-accent-hover',
              )}
            >
              <ChevronDown size={13} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={6} className="w-48">
            <DropdownMenuItem
              disabled={!activePod || transportMode === 'none'}
              onSelect={onFetchSnapshot}
              className="text-xs sm:text-xs"
            >
              <Download size={13} className="text-ink-muted" />
              Snapshot (1 lần)
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!activePod || loadingEvents || transportMode === 'none'}
              onSelect={onLoadEvents}
              className="text-xs sm:text-xs"
            >
              <Activity size={13} className="text-ink-muted" />
              Tải K8s Events
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
