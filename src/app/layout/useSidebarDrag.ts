import { useState, type DragEvent } from 'react'
import {
  type ToolId
} from '@/app/navigation/workspaceNavModel'
import type { DragPayload } from './AppSidebarRail'
import type { DropTarget } from './AppSidebarRail'

interface Options {
  ensureToolPinAllowed: (toolId: ToolId, sourceGroupId?: string) => boolean
  pinToolAt: (toolId: ToolId, targetToolId?: ToolId | null, position?: "before" | "after") => void
  reorderPinnedTool: (sourceToolId: ToolId, targetToolId: ToolId, position?: "before" | "after") => void
  reorderGroup: (sourceGroupId: string, targetGroupId: string, position?: "before" | "after") => void
  reorderTool: (toolId: ToolId, targetGroupId: string, targetToolId?: ToolId | null, position?: "before" | "after") => void
  toggleToolPinned: (toolId: ToolId) => void
}

export function useSidebarDrag({
  ensureToolPinAllowed, pinToolAt, reorderPinnedTool, reorderGroup, reorderTool,
  toggleToolPinned,
}: Options) {
  const [dragPayload, setDragPayload] = useState<DragPayload>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget>(null)

  function clearDrag() {
    setDragPayload(null)
    setDropTarget(null)
  }

  function handlePinnedZoneDragOver(e: DragEvent<HTMLDivElement>) {
    if (!dragPayload || (dragPayload.kind !== 'pinned' && dragPayload.kind !== 'tool')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDropTarget({ kind: 'pinned-zone' })
  }

  function handlePinnedZoneDrop(e: DragEvent<HTMLDivElement>) {
    if (!dragPayload) return
    e.preventDefault()
    if (dragPayload.kind === 'tool') {
      if (ensureToolPinAllowed(dragPayload.toolId, dragPayload.sourceGroupId)) {
        pinToolAt(dragPayload.toolId)
      }
    } else if (dragPayload.kind === 'pinned') {
      pinToolAt(dragPayload.toolId)
    }
    clearDrag()
  }

  function handlePinnedItemDragOver(e: DragEvent<HTMLDivElement>, targetToolId: ToolId) {
    if (!dragPayload || (dragPayload.kind !== 'pinned' && dragPayload.kind !== 'tool')) return
    if (dragPayload.toolId === targetToolId) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    const rect = e.currentTarget.getBoundingClientRect()
    const position: 'before' | 'after' =
      e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
    setDropTarget({ kind: 'pinned', toolId: targetToolId, position })
  }

  function handlePinnedItemDrop(e: DragEvent<HTMLDivElement>, targetToolId: ToolId) {
    if (!dragPayload) return
    e.preventDefault()
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    const position: 'before' | 'after' =
      e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
    if (dragPayload.kind === 'pinned' && dragPayload.toolId !== targetToolId) {
      reorderPinnedTool(dragPayload.toolId, targetToolId, position)
    } else if (dragPayload.kind === 'tool') {
      if (ensureToolPinAllowed(dragPayload.toolId, dragPayload.sourceGroupId)) {
        pinToolAt(dragPayload.toolId, targetToolId, position)
      }
    }
    clearDrag()
  }

  function handleGroupDragOver(e: DragEvent<HTMLDivElement>, groupId: string) {
    if (!dragPayload) return
    if (dragPayload.kind === 'group') {
      if (dragPayload.groupId === groupId) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      const rect = e.currentTarget.getBoundingClientRect()
      const position: 'before' | 'after' =
        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      setDropTarget({ kind: 'group', groupId, position })
    } else if (dragPayload.kind === 'tool' || dragPayload.kind === 'pinned') {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      setDropTarget({ kind: 'group-body', groupId })
    }
  }

  function handleGroupDrop(e: DragEvent<HTMLDivElement>, groupId: string) {
    if (!dragPayload) return
    e.preventDefault()
    if (dragPayload.kind === 'group' && dragPayload.groupId !== groupId) {
      const rect = e.currentTarget.getBoundingClientRect()
      const position: 'before' | 'after' =
        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      reorderGroup(dragPayload.groupId, groupId, position)
    } else if (dragPayload.kind === 'tool') {
      reorderTool(dragPayload.toolId, groupId)
    } else if (dragPayload.kind === 'pinned') {
      toggleToolPinned(dragPayload.toolId)
      reorderTool(dragPayload.toolId, groupId)
    }
    clearDrag()
  }

  function handleToolDragOver(e: DragEvent<HTMLDivElement>, groupId: string, toolId: ToolId) {
    if (!dragPayload || dragPayload.kind === 'group' || dragPayload.toolId === toolId) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'move'
    const rect = e.currentTarget.getBoundingClientRect()
    const position: 'before' | 'after' =
      e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
    setDropTarget({ kind: 'tool', groupId, toolId, position })
  }

  function handleToolDrop(e: DragEvent<HTMLDivElement>, groupId: string, toolId: ToolId) {
    if (!dragPayload || dragPayload.kind === 'group') return
    e.preventDefault()
    e.stopPropagation()
    if (dragPayload.toolId !== toolId) {
      const rect = e.currentTarget.getBoundingClientRect()
      const position: 'before' | 'after' =
        e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      if (dragPayload.kind === 'pinned') {
        toggleToolPinned(dragPayload.toolId)
      }
      reorderTool(dragPayload.toolId, groupId, toolId, position)
    }
    clearDrag()
  }

  return {
    setDragPayload, setDropTarget, clearDrag, handlePinnedZoneDragOver, handlePinnedZoneDrop,
    dropTarget, dragPayload, handlePinnedItemDragOver, handlePinnedItemDrop,
    handleGroupDragOver, handleGroupDrop, handleToolDragOver, handleToolDrop,
  }
}
