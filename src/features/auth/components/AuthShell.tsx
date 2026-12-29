import { Moon, Sun } from 'lucide-react'
import { useUiStore } from '@/shared/store/uiStore'
import { FaroMark } from '@/shared/components/FaroLogo'

export default function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle: string
  children: React.ReactNode
}) {
  const theme = useUiStore((s) => s.theme)
  const toggleTheme = useUiStore((s) => s.toggleTheme)

  return (
    <div className="relative flex min-h-[100dvh] flex-col items-center justify-center overflow-hidden bg-ground px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="faro-beacon-wash" aria-hidden="true" />
      <div className="fixed right-4 top-[max(1rem,env(safe-area-inset-top))] z-10">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-panel text-ink-muted transition-colors hover:border-line-strong hover:text-ink"
        >
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>
      </div>

      <div className="relative z-10 w-full max-w-[400px] overflow-hidden rounded-xl border border-line bg-panel p-6 sm:p-7 shadow-popover animate-fade-in">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-brass" aria-hidden="true" />
        <div className="mb-6 flex flex-col items-start">
          <div className="mb-4 flex items-center gap-2.5">
            <FaroMark size={30} />
            <span className="font-display text-base font-semibold tracking-[0.08em] text-ink">FARO</span>
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-normal text-ink">{title}</h1>
          <p className="mt-1 text-[13px] text-ink-muted">{subtitle}</p>
        </div>

        {children}
      </div>
    </div>
  )
}
