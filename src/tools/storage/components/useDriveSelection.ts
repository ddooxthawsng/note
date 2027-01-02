import {
  type MouseEvent as ReactMouseEvent
} from 'react'
import {
  computeRangeSelection,
  normalizeSelectionRect,
  rectsIntersect,
  type NormalizedRect,
} from '../selectionUtils'

interface Options {
  setSelectedKeys: React.Dispatch<React.SetStateAction<Set<string>>>
  lastAnchorKeyRef: React.MutableRefObject<string | null>
  orderedSelectKeys: string[]
  allVisibleSelected: boolean
  anyModalOpen: boolean
  selectedKeys: Set<string>
  selectionAreaRef: React.MutableRefObject<HTMLDivElement | null>
  setMarqueeRect: React.Dispatch<React.SetStateAction<NormalizedRect | null>>
  suppressNextClickRef: React.MutableRefObject<boolean>
}

export function useDriveSelection({
  setSelectedKeys,
  lastAnchorKeyRef,
  orderedSelectKeys,
  allVisibleSelected,
  anyModalOpen,
  selectedKeys,
  selectionAreaRef,
  setMarqueeRect,
  suppressNextClickRef,
}: Options) {
  function clearSelection() {
    setSelectedKeys(new Set())
    lastAnchorKeyRef.current = null
  }
  function selectByKey(
    key: string,
    e?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean },
  ) {
    if (e?.shiftKey) {
      if (typeof window !== 'undefined') {
        window.getSelection()?.removeAllRanges()
      }
      setSelectedKeys((prev) =>
        computeRangeSelection(orderedSelectKeys, lastAnchorKeyRef.current, key, prev, true),
      )
      return
    }
    setSelectedKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
    lastAnchorKeyRef.current = key
  }
  function toggleSelectAll() {
    if (allVisibleSelected) {
      clearSelection()
    } else {
      setSelectedKeys(new Set(orderedSelectKeys))
    }
  }
  function handleSelectionMouseDown(e: ReactMouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return
    if (anyModalOpen) return

    const target = e.target as HTMLElement | null
    if (
      target?.closest(
        'button, a, input, select, textarea, [role="menu"], [draggable="true"]',
      )
    ) {
      return
    }

    const startX = e.clientX
    const startY = e.clientY
    const additive = e.ctrlKey || e.metaKey || e.shiftKey
    const baseSelection = new Set(selectedKeys)
    let didDrag = false
    let rafId: number | null = null

    let cachedRects: Array<{ key: string; rect: DOMRect }> | null = null
    const ensureCachedRects = () => {
      if (cachedRects) return cachedRects
      const container = selectionAreaRef.current
      if (!container) return []
      const nodes = container.querySelectorAll<HTMLElement>('[data-select-key]')
      const list: Array<{ key: string; rect: DOMRect }> = []
      nodes.forEach((node) => {
        const key = node.dataset.selectKey
        if (key) list.push({ key, rect: node.getBoundingClientRect() })
      })
      cachedRects = list
      return list
    }

    const updateHitKeys = (rect: NormalizedRect) => {
      const hit = new Set<string>(additive ? baseSelection : [])
      const items = ensureCachedRects()
      for (let i = 0; i < items.length; i += 1) {
        if (rectsIntersect(rect, items[i].rect)) {
          hit.add(items[i].key)
        }
      }
      setSelectedKeys(hit)
    }

    const handleMouseMove = (moveEvent: globalThis.MouseEvent) => {
      const dx = moveEvent.clientX - startX
      const dy = moveEvent.clientY - startY
      if (!didDrag && Math.hypot(dx, dy) < 6) return
      if (!didDrag) {
        didDrag = true
        window.getSelection()?.removeAllRanges()
      }
      const rect = normalizeSelectionRect(startX, startY, moveEvent.clientX, moveEvent.clientY)
      setMarqueeRect(rect)
      if (rafId !== null) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        updateHitKeys(rect)
        rafId = null
      })
    }

    const handleMouseUp = (upEvent: globalThis.MouseEvent) => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
      if (rafId !== null) cancelAnimationFrame(rafId)
      setMarqueeRect(null)
      if (didDrag) {
        const finalRect = normalizeSelectionRect(startX, startY, upEvent.clientX, upEvent.clientY)
        updateHitKeys(finalRect)
        suppressNextClickRef.current = true
        requestAnimationFrame(() => {
          suppressNextClickRef.current = false
        })
      }
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
  }

  return {
    clearSelection,
    toggleSelectAll,
    handleSelectionMouseDown,
    selectByKey,
  }
}
