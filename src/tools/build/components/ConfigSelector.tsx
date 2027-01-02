import {
  Home, Plus, Trash2
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import type { Note } from '@/tools/notes/types/note'


interface Props {
  allConfigs: { id: string; title: string; isStructured: boolean; canDelete?: boolean; }[]
  note: Note
  activeHomeConfigId: string | undefined
  onSelectConfig: ((id: string) => void) | undefined
  onPinConfigToHome: ((id: string) => void) | undefined
  onDeleteConfig: ((id: string, title: string) => void) | undefined
  onOpenCreateConfig: (() => void) | undefined
}

export function ConfigSelector({
  allConfigs, note, activeHomeConfigId, onSelectConfig, onPinConfigToHome, onDeleteConfig,
  onOpenCreateConfig,
}: Props) {

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-panel px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[10px] font-bold uppercase tracking-wider text-ink-muted">
          Bộ cấu hình ({allConfigs.length}):
        </span>
        {allConfigs.map((cfg) => {
          const isEditing = cfg.id === note.id
          const isHome = cfg.id === activeHomeConfigId
          return (
            <div
              key={cfg.id}
              className={cn(
                'inline-flex items-center overflow-hidden rounded-lg border text-[11px] transition',
                isEditing
                  ? 'border-accent bg-accent/10 text-accent-text'
                  : 'border-line bg-ground text-ink-body',
              )}
            >
              <button
                type="button"
                onClick={() => onSelectConfig?.(cfg.id)}
                className="inline-flex items-center gap-1 px-2 py-1 font-semibold"
              >
                <span className="max-w-[180px] truncate">{cfg.title}</span>
                {!cfg.isStructured && (
                  <span className="rounded bg-amber-500/20 px-1 py-0 text-[9px] font-bold text-amber-700 dark:text-amber-300">
                    Cũ
                  </span>
                )}
              </button>
              {onPinConfigToHome && (
                <button
                  type="button"
                  onClick={() => onPinConfigToHome(cfg.id)}
                  className={cn(
                    'inline-flex items-center gap-0.5 border-l px-1.5 py-1 text-[10px] font-semibold transition',
                    isHome
                      ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'border-line text-ink-muted hover:bg-accent/10 hover:text-accent-text',
                  )}
                  title={isHome ? 'Đang hiển thị ở trang chủ' : 'Chọn cấu hình này hiển thị ở trang chủ'}
                >
                  <Home size={10} />
                  {isHome && <span className="hidden sm:inline">Trang chủ</span>}
                </button>
              )}
              {cfg.canDelete && onDeleteConfig && (
                <button
                  type="button"
                  onClick={() => onDeleteConfig(cfg.id, cfg.title)}
                  className="inline-flex items-center border-l border-line px-1.5 py-1 text-ink-muted transition hover:bg-status-err/15 hover:text-status-err"
                  title={`Xoá cấu hình "${cfg.title}"`}
                >
                  <Trash2 size={10} />
                </button>
              )}
            </div>
          )
        })}
      </div>
      {onOpenCreateConfig && (
        <button
          type="button"
          onClick={onOpenCreateConfig}
          className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-accent-hover"
        >
          <Plus size={12} /> Cấu hình mới
        </button>
      )}
    </div>
  )
}
