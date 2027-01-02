import type { SidebarContextMenu } from './AppSidebarRail'
import {
  ChevronDown,
  ChevronRight, EyeOff, Pencil,
  Pin,
  PinOff, SlidersHorizontal
} from 'lucide-react'
import toast from 'react-hot-toast'
import { FloatingPopover } from '@/shared/ui'
import { promptDialog } from '@/shared/utils/dialog'
import {
  type ToolId
} from '@/app/navigation/workspaceNavModel'


const CTX_ITEM_CLS =
  'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition-colors duration-[var(--motion-duration-instant)] hover:bg-subtle hover:text-ink'

interface Props {
  ctxMenu: SidebarContextMenu
  setCtxMenu: React.Dispatch<React.SetStateAction<SidebarContextMenu>>
  ctxTool: import("src/app/navigation/toolsRegistry").ToolDefinition | null
  handleTogglePinWithToast: (toolId: ToolId, groupId?: string) => void
  pinnedSet: Set<ToolId>
  ctxToolTargetGroups: import("src/app/navigation/workspaceNavModel").ToolGroupConfig[]
  moveToolToGroup: (toolId: ToolId, targetGroupId: string) => void
  toggleToolHidden: (toolId: ToolId) => void
  enterEditMode: () => void
  openConfigModal: () => void
  toggleGroupCollapsed: (groupId: string) => void
  renameGroup: (groupId: string, name: string) => void
  toggleGroupHidden: (groupId: string) => void
}

export function SidebarMenu({
  ctxMenu,
  setCtxMenu,
  ctxTool,
  handleTogglePinWithToast,
  pinnedSet,
  ctxToolTargetGroups,
  moveToolToGroup,
  toggleToolHidden,
  enterEditMode,
  openConfigModal,
  toggleGroupCollapsed,
  renameGroup,
  toggleGroupHidden,
}: Props) {
  return (
    <FloatingPopover
      open={Boolean(ctxMenu)}
      onOpenChange={(open) => {
        if (!open) setCtxMenu(null)
      }}
      point={ctxMenu ? { x: ctxMenu.x, y: ctxMenu.y } : null}
      align="start"
      modal={false}
      className="w-56 p-1"
    >
      {ctxMenu?.kind === 'tool' && ctxTool && (
        <div className="flex flex-col gap-0.5">
          <div className="truncate px-2.5 py-1 text-[11px] font-semibold text-ink-muted">
            {ctxTool.title}
          </div>
          <button
            type="button"
            onClick={() => {
              const { toolId, groupId } = ctxMenu
              setCtxMenu(null)
              handleTogglePinWithToast(toolId, groupId)
            }}
            className={CTX_ITEM_CLS}
          >
            {pinnedSet.has(ctxMenu.toolId) ? (
              <>
                <PinOff size={13} className="shrink-0 text-brass" />
                <span>Bỏ ghim</span>
              </>
            ) : (
              <>
                <Pin size={13} className="shrink-0 text-brass" />
                <span>Ghim lên đầu</span>
              </>
            )}
          </button>

          {ctxToolTargetGroups.length > 0 && (
            <>
              <div className="my-1 h-px bg-line" />
              <div className="px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                Chuyển sang nhóm
              </div>
              {ctxToolTargetGroups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    const { toolId } = ctxMenu
                    setCtxMenu(null)
                    moveToolToGroup(toolId, g.id)
                    toast.success(`Đã chuyển ${ctxTool.desktopLabel} → ${g.name}`)
                  }}
                  className={CTX_ITEM_CLS}
                >
                  <ChevronRight size={12} className="shrink-0 text-ink-faint" />
                  <span className="truncate">{g.name}</span>
                </button>
              ))}
            </>
          )}

          <button
            type="button"
            onClick={() => {
              const { toolId } = ctxMenu
              setCtxMenu(null)
              toggleToolHidden(toolId)
              toast(`Đã ẩn ${ctxTool.desktopLabel}`)
            }}
            className={CTX_ITEM_CLS}
          >
            <EyeOff size={13} className="shrink-0 text-ink-muted" />
            <span>Ẩn khỏi menu</span>
          </button>

          <div className="my-1 h-px bg-line" />
          <button type="button" onClick={enterEditMode} className={CTX_ITEM_CLS}>
            <Pencil size={13} className="shrink-0 text-ink-muted" />
            <span>Chỉnh sửa &amp; Kéo thả menu</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCtxMenu(null)
              openConfigModal()
            }}
            className={CTX_ITEM_CLS}
          >
            <SlidersHorizontal size={13} className="shrink-0 text-ink-muted" />
            <span>Cài đặt menu &amp; nhóm...</span>
          </button>
        </div>
      )}

      {ctxMenu?.kind === 'group' && (
        <div className="flex flex-col gap-0.5">
          <div className="truncate px-2.5 py-1 text-[11px] font-semibold text-ink-muted">
            Nhóm: {ctxMenu.groupName}
          </div>
          <button
            type="button"
            onClick={() => {
              const { groupId } = ctxMenu
              setCtxMenu(null)
              toggleGroupCollapsed(groupId)
            }}
            className={CTX_ITEM_CLS}
          >
            {ctxMenu.collapsed ? (
              <>
                <ChevronDown size={13} className="shrink-0 text-ink-muted" />
                <span>Mở rộng nhóm</span>
              </>
            ) : (
              <>
                <ChevronRight size={13} className="shrink-0 text-ink-muted" />
                <span>Thu gọn nhóm</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={async () => {
              const { groupId, groupName } = ctxMenu
              setCtxMenu(null)
              const nextName = await promptDialog('Đổi tên nhóm', groupName, 'Tên nhóm')
              if (nextName && nextName.trim()) {
                renameGroup(groupId, nextName.trim())
              }
            }}
            className={CTX_ITEM_CLS}
          >
            <Pencil size={13} className="shrink-0 text-ink-muted" />
            <span>Đổi tên nhóm</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const { groupId, groupName } = ctxMenu
              setCtxMenu(null)
              toggleGroupHidden(groupId)
              toast(`Đã ẩn nhóm ${groupName}`)
            }}
            className={CTX_ITEM_CLS}
          >
            <EyeOff size={13} className="shrink-0 text-ink-muted" />
            <span>Ẩn nhóm</span>
          </button>

          <div className="my-1 h-px bg-line" />
          <button type="button" onClick={enterEditMode} className={CTX_ITEM_CLS}>
            <Pencil size={13} className="shrink-0 text-ink-muted" />
            <span>Chỉnh sửa &amp; Kéo thả menu</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setCtxMenu(null)
              openConfigModal()
            }}
            className={CTX_ITEM_CLS}
          >
            <SlidersHorizontal size={13} className="shrink-0 text-ink-muted" />
            <span>Cài đặt menu &amp; nhóm...</span>
          </button>
        </div>
      )}
    </FloatingPopover>
  )
}
