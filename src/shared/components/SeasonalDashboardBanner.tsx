import { useMemo } from 'react'
import { CalendarClock, EyeOff, SlidersHorizontal, Sparkles } from 'lucide-react'
import { useUiStore } from '@/shared/store/uiStore'
import {
  SEASONAL_THEMES,
  getTimeGreeting,
  getUpcomingHolidays,
  parseLocalDateString,
} from '@/shared/theme/seasonalTheme'
import { Badge, Button } from '@/shared/ui'
import { SeasonIcon } from './SeasonIcon'
import { triggerSeasonalBurst } from '@/shared/theme/seasonalBurst'

export default function SeasonalDashboardBanner() {
  const activeSeason = useUiStore((s) => s.activeSeason)
  const activeCustomEvent = useUiStore((s) => s.activeCustomEvent)
  const seasonalConfig = useUiStore((s) => s.seasonalConfig)
  const previewDate = useUiStore((s) => s.previewDate)
  const openSeasonalModal = useUiStore((s) => s.openSeasonalModal)
  const updateSeasonalConfig = useUiStore((s) => s.updateSeasonalConfig)
  const setPreviewDate = useUiStore((s) => s.setPreviewDate)

  const effectiveDate = useMemo(
    () => parseLocalDateString(previewDate) ?? new Date(),
    [previewDate],
  )
  const upcoming = useMemo(() => getUpcomingHolidays(effectiveDate, 3), [effectiveDate])

  if (activeSeason === 'default' || !seasonalConfig.showBanner) return null

  const meta = SEASONAL_THEMES[activeSeason]
  const timeGreeting = getTimeGreeting()
  const message = activeCustomEvent?.greeting || meta.greeting

  return (
    <div className="glass-card-pro relative overflow-hidden rounded-2xl border border-primary/30 bg-gradient-to-r from-primary/10 via-canvas-card/85 to-accent-teal/10 px-4 py-3.5 shadow-sm backdrop-blur-xl dark:border-primary/30 dark:from-primary/15 dark:via-dark-elevated/85 dark:to-accent-teal/15">
      <div className="relative z-10 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="primary" className="gap-1 px-2.5 py-0.5">
              <SeasonIcon season={activeSeason} size={12} />
              <span>{activeCustomEvent ? activeCustomEvent.title : meta.label}</span>
            </Badge>
            {previewDate && (
              <Badge variant="warning" className="gap-1">
                <span>Xem thử: {effectiveDate.toLocaleDateString('vi-VN')}</span>
                <button
                  type="button"
                  onClick={() => setPreviewDate(null)}
                  className="ml-0.5 underline hover:opacity-80"
                >
                  Thoát
                </button>
              </Badge>
            )}
            <span className="text-xs font-medium text-ink-muted">{timeGreeting}</span>
          </div>
          <p className="text-xs sm:text-sm font-medium text-ink dark:text-gray-100">{message}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Upcoming holiday countdown chips */}
          <div className="flex flex-wrap items-center gap-1.5">
            {upcoming.map((item) => (
              <span
                key={item.id}
                className="inline-flex items-center gap-1 rounded-full border border-hairline bg-canvas/85 px-2.5 py-1 text-[11px] font-medium text-ink-body dark:border-gray-700 dark:bg-dark/75 dark:text-gray-200"
              >
                <CalendarClock size={11} className="text-primary" />
                <span>{item.label}:</span>
                <strong className="text-primary">
                  {item.daysUntil === 0 ? 'Hôm nay' : `còn ${item.daysUntil} ngày`}
                </strong>
              </span>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="subtle"
              onClick={() => triggerSeasonalBurst()}
              title="Thử hiệu ứng bung hạt theo mùa"
            >
              <Sparkles size={12} />
              <span>Thử hiệu ứng</span>
            </Button>
            <Button
              size="xs"
              variant="outline"
              onClick={openSeasonalModal}
            >
              <SlidersHorizontal size={12} />
              <span>Studio</span>
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              onClick={() => updateSeasonalConfig({ showBanner: false })}
              title="Ẩn banner lễ hội"
              aria-label="Ẩn banner lễ hội"
            >
              <EyeOff size={13} />
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
