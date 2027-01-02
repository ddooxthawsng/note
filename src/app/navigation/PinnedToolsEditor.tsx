import type { DragPayload, DropTarget } from './WorkspaceNavConfigModal'
import { type DragEvent } from 'react'
import {
  GripVertical,
  LayoutDashboard, Pin,
  Plus, X
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger, Switch
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { TOOLS_BY_ID } from './toolsRegistry'
import { FaroMark } from '@/shared/components/FaroLogo'
import {
  MAX_BAR_PINNED, type ToolId
} from './workspaceNavModel'


interface Props {
  handlePinnedBarDragOver: (e: DragEvent<HTMLDivElement>) => void
  setDropTarget: React.Dispatch<React.SetStateAction<DropTarget>>
  handlePinnedBarDrop: (e: DragEvent<HTMLDivElement>) => void
  dropTarget: DropTarget
  showDashboardLink: boolean
  setShowDashboardLink: (show: boolean) => void
  resolved: import("src/app/navigation/workspaceNavModel").ResolvedVisibleWorkspace
  dragPayload: DragPayload
  setDragPayload: React.Dispatch<React.SetStateAction<DragPayload>>
  clearDrag: () => void
  handlePinnedChipDragOver: (e: DragEvent<HTMLDivElement>, targetToolId: ToolId) => void
  handlePinnedChipDrop: (e: DragEvent<HTMLDivElement>, targetToolId: ToolId) => void
  toggleToolPinned: (toolId: ToolId) => void
  unpinnedVisibleTools: ToolId[]
  pinToolAt: (toolId: ToolId, targetToolId?: ToolId | null, position?: "before" | "after") => void
}

export function PinnedToolsEditor({
  handlePinnedBarDragOver,
  setDropTarget,
  handlePinnedBarDrop,
  dropTarget,
  showDashboardLink,
  setShowDashboardLink,
  resolved,
  dragPayload,
  setDragPayload,
  clearDrag,
  handlePinnedChipDragOver,
  handlePinnedChipDrop,
  toggleToolPinned,
  unpinnedVisibleTools,
  pinToolAt,
}: Props) {
  return (
    <div
      onDragOver={handlePinnedBarDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setDropTarget((prev) => (prev?.kind === 'pinned-bar' ? null : prev))
        }
      }}
      onDrop={handlePinnedBarDrop}
      className={cn(
        'rounded-xl border p-3 transition',
        dropTarget?.kind === 'pinned-bar' || dropTarget?.kind === 'pinned'
          ? 'border-accent bg-accent/5 ring-2 ring-accent/25'
          : 'border-accent/30 bg-accent/[0.04] /[0.06]',
      )}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <Pin size={13} className="text-accent-text" />
            <span>Thanh menu trái · Lối tắt ghim</span>
          </div>
          <p className="text-[11px] text-ink-muted">
            Kéo thả chip để đổi thứ tự, hoặc kéo công cụ từ dưới lên đây để ghim (hiển thị tối đa {MAX_BAR_PINNED} lối tắt).
          </p>
        </div>

        <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-line bg-ground px-2.5 py-1 text-[11px] font-medium text-ink-body">
          <Switch
            checked={showDashboardLink}
            onCheckedChange={setShowDashboardLink}
            aria-label="Hiện nút Dashboard trên thanh menu"
          />
          <span>Hiện Dashboard</span>
        </label>
      </div>

      <div className="flex min-h-[42px] flex-wrap items-center gap-1.5 rounded-lg border border-dashed border-line bg-ground p-2">
        {/* Brand anchor preview */}
        <span className="inline-flex select-none items-center gap-1.5 rounded-md px-1.5 py-1 font-display text-sm font-semibold tracking-[0.08em] text-ink-muted opacity-85">
          <FaroMark size={20} />
          FARO
        </span>

        <span className="mx-0.5 h-4 w-px bg-line dark:bg-gray-700" aria-hidden="true" />

        {/* Dashboard link toggleable chip */}
        <button
          type="button"
          onClick={() => setShowDashboardLink(!showDashboardLink)}
          title={showDashboardLink ? 'Bấm để ẩn nút Dashboard khỏi góc trên trái' : 'Bấm để hiện nút Dashboard ở góc trên trái'}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium transition',
            showDashboardLink
              ? 'border-line bg-panel text-ink hover:border-accent/50'
              : 'border-dashed border-line bg-transparent text-ink-muted line-through opacity-60 hover:opacity-100',
          )}
        >
          <LayoutDashboard size={13} className={showDashboardLink ? 'text-accent-text' : ''} />
          <span>Dashboard</span>
        </button>

        {/* Draggable pinned shortcuts */}
        {resolved.pinnedTools.map((toolId, idx) => {
          const tool = TOOLS_BY_ID[toolId]
          if (!tool) return null
          const Icon = tool.icon
          const isDragging = dragPayload?.kind === 'pinned' && dragPayload.toolId === toolId
          const isOverflow = idx >= MAX_BAR_PINNED
          const dropBefore =
            dropTarget?.kind === 'pinned' &&
            dropTarget.toolId === toolId &&
            dropTarget.position === 'before'
          const dropAfter =
            dropTarget?.kind === 'pinned' &&
            dropTarget.toolId === toolId &&
            dropTarget.position === 'after'

          return (
            <div
              key={toolId}
              draggable
              onDragStart={(e) => {
                e.stopPropagation()
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('text/plain', toolId)
                setDragPayload({ kind: 'pinned', toolId })
              }}
              onDragEnd={clearDrag}
              onDragOver={(e) => handlePinnedChipDragOver(e, toolId)}
              onDrop={(e) => handlePinnedChipDrop(e, toolId)}
              className={cn(
                'relative inline-flex cursor-grab items-center gap-1 rounded-lg border border-accent/35 bg-accent/10 px-2 py-1 text-xs font-medium text-accent-text transition active:cursor-grabbing',
                isDragging && 'opacity-40',
                isOverflow && 'opacity-60',
              )}
            >
              {dropBefore && (
                <span className="pointer-events-none absolute -left-1 top-0.5 bottom-0.5 w-0.5 rounded-full bg-accent" />
              )}
              {dropAfter && (
                <span className="pointer-events-none absolute -right-1 top-0.5 bottom-0.5 w-0.5 rounded-full bg-accent" />
              )}
              <GripVertical size={12} className="shrink-0 opacity-60" />
              <Icon size={13} className="shrink-0" />
              <span className="whitespace-nowrap">{tool.desktopLabel}</span>
              {isOverflow && (
                <span className="rounded bg-ground px-1 text-[9px] text-ink-muted">
                  &gt;{MAX_BAR_PINNED}
                </span>
              )}
              <button
                type="button"
                onClick={() => toggleToolPinned(toolId)}
                aria-label={`Bỏ ghim ${tool.title}`}
                title={`Bỏ ghim ${tool.title}`}
                className="ml-0.5 rounded p-0.5 hover:bg-accent/20"
              >
                <X size={11} />
              </button>
            </div>
          )
        })}

        {resolved.pinnedTools.length === 0 && (
          <span className="px-1.5 text-[11px] italic text-ink-muted">
            Chưa ghim lối tắt — kéo công cụ từ dưới lên đây
          </span>
        )}

        {/* Quick Add pinned shortcut via Radix DropdownMenu */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={unpinnedVisibleTools.length === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-dashed border-accent/40 bg-ground px-2 py-1 text-xs font-medium text-accent-text transition hover:bg-accent/10 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Plus size={12} />
              <span>Ghim thêm</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-[200px]">
            <DropdownMenuLabel>Thêm lối tắt góc trên trái</DropdownMenuLabel>
            {unpinnedVisibleTools.map((toolId) => {
              const tool = TOOLS_BY_ID[toolId]
              if (!tool) return null
              const Icon = tool.icon
              return (
                <DropdownMenuItem
                  key={toolId}
                  onSelect={() => pinToolAt(toolId)}
                  className="gap-2 py-1.5 text-xs"
                >
                  <Icon size={14} className="shrink-0 text-accent-text" />
                  <span className="truncate">{tool.title}</span>
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
