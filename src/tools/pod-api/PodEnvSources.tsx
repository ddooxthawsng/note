import { cn } from '@/shared/utils/cn'
import type { EnvSourceMeta } from '@/tools/pod-api/podEnvVariables'

interface Props {
  setTypeFilter: React.Dispatch<React.SetStateAction<"url" | "ALL" | "secret">>
  typeFilter: "url" | "ALL" | "secret"
  setSourceFilter: React.Dispatch<React.SetStateAction<string>>
  sourceFilter: string
  sourceCounts: Map<string, number>
  availableSources: EnvSourceMeta[]
}

export function PodEnvSources({
  setTypeFilter,
  typeFilter,
  setSourceFilter,
  sourceFilter,
  sourceCounts,
  availableSources,
}: Props) {
  return (
    <aside className="flex shrink-0 flex-col gap-2 rounded-2xl border border-line bg-panel p-2.5 shadow-sm lg:w-[225px] lg:overflow-hidden">
      <div className="grid grid-cols-3 gap-0.5 rounded-lg border border-line bg-ground p-0.5 text-[10.5px]">
        {(
          [
            { id: 'ALL', label: 'Tất cả' },
            { id: 'url', label: 'URL' },
            { id: 'secret', label: 'Secret' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTypeFilter(t.id)}
            className={cn(
              'rounded-md py-1 font-semibold transition',
              typeFilter === t.id
                ? 'bg-panel text-ink shadow-sm ring-1 ring-line dark:ring-gray-700'
                : 'text-ink-muted hover:text-ink',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
        <button
          type="button"
          onClick={() => setSourceFilter('ALL')}
          className={cn(
            'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[11.5px] font-semibold transition',
            sourceFilter === 'ALL'
              ? 'bg-accent/10 text-accent-text'
              : 'text-ink-body hover:bg-ground',
          )}
        >
          <span>Tất cả phân hệ</span>
          <span className="font-mono text-[10px] font-medium text-ink-muted">
            {Array.from(sourceCounts.values()).reduce((a, b) => a + b, 0)}
          </span>
        </button>
        {availableSources.map((src) => (
          <button
            key={src.id}
            type="button"
            onClick={() => setSourceFilter(src.id)}
            className={cn(
              'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[11.5px] transition',
              sourceFilter === src.id
                ? 'bg-accent/10 font-semibold text-accent-text'
                : 'font-medium text-ink-body hover:bg-ground',
            )}
          >
            <span className="truncate font-mono">{src.label}</span>
            <span className="font-mono text-[10px] text-ink-muted">
              {sourceCounts.get(src.id) ?? 0}
            </span>
          </button>
        ))}
      </div>
    </aside>
  )
}
