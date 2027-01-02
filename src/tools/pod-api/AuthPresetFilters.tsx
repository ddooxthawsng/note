import {
  ChevronsDownUp,
  ChevronsUpDown, Filter, Search, X
} from 'lucide-react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'


interface Props {
  search: string
  setSearch: React.Dispatch<React.SetStateAction<string>>
  filterPopoverOpen: boolean
  setFilterPopoverOpen: React.Dispatch<React.SetStateAction<boolean>>
  activeFilterCount: number
  setScopeFilter: React.Dispatch<React.SetStateAction<"shared" | "ALL" | "personal">>
  scopeFilter: "shared" | "ALL" | "personal"
  sitCount: number
  uatCount: number
  setEnvFilter: React.Dispatch<React.SetStateAction<"ALL" | "SIT" | "UAT">>
  onControlledEnvChange: ((next: "ALL" | "SIT" | "UAT") => void) | undefined
  envFilter: "ALL" | "SIT" | "UAT"
  setSecretFilter: React.Dispatch<React.SetStateAction<"ALL" | "has" | "missing">>
  secretFilter: "ALL" | "has" | "missing"
  controlledEnv: "ALL" | "SIT" | "UAT" | undefined
  setAuthExpandCtrl: React.Dispatch<React.SetStateAction<{ epoch: number; open: boolean; }>>
  authExpandCtrl: { epoch: number; open: boolean; }
}

export function AuthPresetFilters({
  search,
  setSearch,
  filterPopoverOpen,
  setFilterPopoverOpen,
  activeFilterCount,
  setScopeFilter,
  scopeFilter,
  sitCount,
  uatCount,
  setEnvFilter,
  onControlledEnvChange,
  envFilter,
  setSecretFilter,
  secretFilter,
  controlledEnv,
  setAuthExpandCtrl,
  authExpandCtrl,
}: Props) {
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <div className="relative min-w-0 flex-1">
        <Search
          size={13}
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-muted"
        />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Tìm tên, App gửi, App nhận..."
          className="h-8 w-full rounded-lg border border-line bg-ground pl-8 pr-7 text-xs outline-none focus:border-accent"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch('')}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
            title="Xoá tìm kiếm"
            aria-label="Xoá tìm kiếm"
          >
            <X size={12} />
          </button>
        )}
      </div>

      <Popover open={filterPopoverOpen} onOpenChange={setFilterPopoverOpen} modal={false}>
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(
              'relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border bg-ground text-ink-muted transition hover:border-accent/50 hover:text-ink',
              activeFilterCount > 0
                ? 'border-accent/50 text-accent-text'
                : 'border-line',
            )}
            title="Lọc theo môi trường, phạm vi & Secret"
            aria-label="Bộ lọc Preset"
          >
            <Filter size={13} />
            {activeFilterCount > 0 && (
              <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-accent" />
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64 space-y-3 p-3">
          <div className="space-y-1.5">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Phạm vi
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-ground p-0.5 text-[10.5px]">
              {(
                [
                  { id: 'ALL', label: 'Tất cả' },
                  { id: 'shared', label: 'Chung' },
                  { id: 'personal', label: 'Cá nhân' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScopeFilter(opt.id)}
                  className={cn(
                    'rounded-md py-1 font-semibold transition',
                    scopeFilter === opt.id
                      ? 'bg-panel text-ink shadow-sm ring-1 ring-line'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Môi trường
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-ground p-0.5 text-[10.5px]">
              {(
                [
                  { id: 'ALL', label: 'Tất cả', dot: '' },
                  { id: 'SIT', label: `SIT (${sitCount})`, dot: 'bg-emerald-500' },
                  { id: 'UAT', label: `UAT (${uatCount})`, dot: 'bg-sky-500' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setEnvFilter(opt.id)
                    onControlledEnvChange?.(opt.id)
                  }}
                  className={cn(
                    'inline-flex items-center justify-center gap-1 rounded-md py-1 font-semibold transition',
                    envFilter === opt.id
                      ? 'bg-panel text-ink shadow-sm ring-1 ring-line'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  {opt.dot && <span className={cn('h-1.5 w-1.5 rounded-full', opt.dot)} />}
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Trạng thái Secret
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-line bg-ground p-0.5 text-[10.5px]">
              {(
                [
                  { id: 'ALL', label: 'Tất cả' },
                  { id: 'has', label: 'Có' },
                  { id: 'missing', label: 'Thiếu' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSecretFilter(opt.id)}
                  className={cn(
                    'rounded-md py-1 font-semibold transition',
                    secretFilter === opt.id
                      ? 'bg-panel text-ink shadow-sm ring-1 ring-line'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setScopeFilter('ALL')
                setSecretFilter('ALL')
                if (controlledEnv === undefined) setEnvFilter('ALL')
              }}
              className="w-full rounded-lg border border-line bg-ground py-1.5 text-[11px] font-semibold text-ink-muted hover:border-accent/40 hover:text-accent-text"
            >
              Đặt lại bộ lọc
            </button>
          )}
        </PopoverContent>
      </Popover>

      <button
        type="button"
        onClick={() =>
          setAuthExpandCtrl((prev) => ({ epoch: prev.epoch + 1, open: !prev.open }))
        }
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-muted hover:border-accent/50 hover:text-ink"
        title={authExpandCtrl.open ? 'Thu gọn tất cả folder' : 'Mở hết tất cả folder'}
        aria-label={authExpandCtrl.open ? 'Thu gọn tất cả folder' : 'Mở hết tất cả folder'}
      >
        {authExpandCtrl.open ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
      </button>
    </div>
  )
}
