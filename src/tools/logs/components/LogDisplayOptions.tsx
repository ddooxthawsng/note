import { useState } from 'react'
import {
  ChevronDown, SlidersHorizontal
} from 'lucide-react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch
} from '@/shared/ui'


interface Props {
  hasDisplayFilterActive: boolean
  noiseCount: number
  hideNoise: boolean
  onToggleHideNoise: () => void
  foldFramework: boolean
  onToggleFoldFramework: () => void
  appPackagePrefix: string
  onChangeAppPackagePrefix: (v: string) => void
  wrapLines: boolean
  setWrapLines: React.Dispatch<React.SetStateAction<boolean>>
  autoScroll: boolean
  setAutoScroll: React.Dispatch<React.SetStateAction<boolean>>
}

export function LogDisplayOptions({
  hasDisplayFilterActive, noiseCount, hideNoise, onToggleHideNoise, foldFramework,
  onToggleFoldFramework, appPackagePrefix, onChangeAppPackagePrefix, wrapLines,
  setWrapLines, autoScroll, setAutoScroll,
}: Props) {

  const [displayOpen, setDisplayOpen] = useState(false)
  return (
    <Popover open={displayOpen} onOpenChange={setDisplayOpen} modal={false}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="Lọc & Hiển thị"
          className="relative inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 py-1.5 text-xs font-medium text-ink transition hover:border-accent/40"
        >
          <SlidersHorizontal size={13} className="text-ink-muted" />
          <span className="hidden sm:inline">Lọc &amp; Hiển thị</span>
          {hasDisplayFilterActive && (
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
          )}
          <ChevronDown size={12} className="text-ink-muted" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={6} className="w-72 p-3 shadow-2xl">
        <div className="flex flex-col gap-2.5 text-xs">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            Lọc nhiễu &amp; Stack trace
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-medium text-ink">
                Ẩn noise{noiseCount > 0 ? ` (${noiseCount})` : ''}
              </div>
              <div className="text-[10.5px] text-ink-muted">
                /actuator/health, /healthz, /metrics, DEBUG
              </div>
            </div>
            <Switch
              checked={hideNoise}
              onCheckedChange={() => onToggleHideNoise()}
              aria-label="Ẩn noise"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="font-medium text-ink">Gập framework</div>
              <div className="text-[10.5px] text-ink-muted">
                Gập gọn frame Spring/Tomcat/Hibernate/JDK
              </div>
            </div>
            <Switch
              checked={foldFramework}
              onCheckedChange={() => onToggleFoldFramework()}
              aria-label="Gập framework"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[11px] font-medium text-ink-body">
              Package prefix
            </label>
            <input
              type="text"
              value={appPackagePrefix}
              onChange={(e) => onChangeAppPackagePrefix(e.target.value)}
              placeholder="com.viettel"
              title="Tiền tố package code của bạn (phân cách bởi dấu phẩy) để highlight app frames"
              className="w-full rounded-lg border border-line bg-ground px-2.5 py-1.5 font-mono text-[11px] text-ink outline-none focus:border-accent"
            />
          </div>

          <div className="border-t border-line pt-2">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
              Hiển thị
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink">
                  Xuống dòng tự động (Wrap)
                </span>
                <Switch
                  checked={wrapLines}
                  onCheckedChange={setWrapLines}
                  aria-label="Xuống dòng tự động"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-ink">Auto-scroll</span>
                <Switch
                  checked={autoScroll}
                  onCheckedChange={setAutoScroll}
                  aria-label="Auto-scroll"
                />
              </div>
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
