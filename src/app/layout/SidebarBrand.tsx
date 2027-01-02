import { Link } from 'react-router-dom'
import {
  Check, PanelLeftClose,
  PanelLeftOpen,
  Pencil
} from 'lucide-react'
import { FaroMark } from '@/shared/components/FaroLogo'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'


interface Props {
  sidebarCollapsed: boolean
  editMode: boolean
  setEditMode: React.Dispatch<React.SetStateAction<boolean>>
  setAddingGroup: React.Dispatch<React.SetStateAction<boolean>>
  clearDrag: () => void
  toggleSidebarCollapsed: () => void
}

export function SidebarBrand({
  sidebarCollapsed, editMode, setEditMode, setAddingGroup, clearDrag,
  toggleSidebarCollapsed,
}: Props) {

  return (
    <div
      className={cn(
        'flex h-11 shrink-0 items-center border-b border-line',
        sidebarCollapsed ? 'justify-center px-1.5' : 'justify-between gap-1.5 px-3',
      )}
    >
      {!sidebarCollapsed && (
        <Link
          to="/"
          aria-label="Trang chủ FARO"
          className="flex min-w-0 items-center gap-2 rounded-md py-0.5 text-ink transition-opacity duration-[var(--motion-duration-instant)] hover:opacity-85"
        >
          <FaroMark size={22} />
          <span className="truncate font-display text-[15px] font-semibold tracking-[0.08em]">
            FARO
          </span>
        </Link>
      )}

      <div className="flex shrink-0 items-center gap-1">
        {!sidebarCollapsed && (
          editMode ? (
            <button
              type="button"
              onClick={() => {
                setEditMode(false)
                setAddingGroup(false)
                clearDrag()
              }}
              aria-label="Hoàn tất chỉnh sửa menu"
              className="inline-flex h-7 items-center gap-1 rounded-full bg-accent px-2.5 text-[11px] font-semibold text-accent-ink transition-[background-color,transform] duration-[var(--motion-duration-instant)] ease-[var(--motion-ease-out)] hover:bg-accent-hover active:scale-[0.98]"
            >
              <Check size={12} />
              <span>Xong</span>
            </button>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => setEditMode(true)}
                  aria-label="Chỉnh sửa menu trái"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors duration-[var(--motion-duration-instant)] hover:bg-subtle hover:text-ink"
                >
                  <Pencil size={14} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Chỉnh sửa menu (kéo thả &amp; cài đặt)</TooltipContent>
            </Tooltip>
          )
        )}

        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              aria-label={sidebarCollapsed ? 'Mở rộng thanh menu' : 'Thu gọn thanh menu'}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors duration-[var(--motion-duration-instant)] hover:bg-subtle hover:text-ink"
            >
              {sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">
            {sidebarCollapsed ? 'Mở rộng menu ( [ )' : 'Thu gọn menu ( [ )'}
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}
