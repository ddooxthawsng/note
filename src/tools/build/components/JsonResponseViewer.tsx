import { memo, useMemo, useState, type ReactNode } from 'react'
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  FileCode2,
  ListTree,
  Search,X
} from 'lucide-react'
import { FloatingPopover } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { countSearchMatches, collectMatchingPaths, highlightText, copyText, PRETTY_PAGE_SIZE, JsonTreeNode } from './JsonTreeNode'
import type { JsonRowContextPayload } from './JsonTreeNode'


export type ExtractedJsonResult =
  | { ok: true; value: unknown; pretty: string; prefixNote?: string }
  | { ok: false }

export function tryExtractJsonPayload(rawText: string): ExtractedJsonResult {
  const cleaned = String(rawText || '').replace(/^\uFEFF/, '').trim()
  if (!cleaned) return { ok: false }
  if (
    (cleaned.startsWith('{') && cleaned.endsWith('}')) ||
    (cleaned.startsWith('[') && cleaned.endsWith(']'))
  ) {
    try {
      const value = JSON.parse(cleaned)
      return { ok: true, value, pretty: JSON.stringify(value, null, 2) }
    } catch {
      // fall through to embedded search
    }
  }
  // Tolerant extraction for CLI/shell output containing a JSON block
  const firstObj = cleaned.indexOf('{')
  const lastObj = cleaned.lastIndexOf('}')
  const firstArr = cleaned.indexOf('[')
  const lastArr = cleaned.lastIndexOf(']')
  let start = -1
  let end = -1
  if (firstObj >= 0 && lastObj > firstObj && (firstArr < 0 || firstObj < firstArr)) {
    start = firstObj
    end = lastObj
  } else if (firstArr >= 0 && lastArr > firstArr) {
    start = firstArr
    end = lastArr
  }
  if (start >= 0 && end > start) {
    const candidate = cleaned.slice(start, end + 1)
    try {
      const value = JSON.parse(candidate)
      if (value && typeof value === 'object') {
        const prefix = cleaned.slice(0, start).trim()
        return {
          ok: true,
          value,
          pretty: JSON.stringify(value, null, 2),
          ...(prefix ? { prefixNote: prefix.slice(0, 180) } : {}),
        }
      }
    } catch {
      // ignore
    }
  }
  return { ok: false }
}

function renderHighlightedJsonLine(line: string, queryLower: string): ReactNode {
  const tokenRe =
    /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g
  const parts: ReactNode[] = []
  let lastIdx = 0
  let m: RegExpExecArray | null
  let seq = 0
  while ((m = tokenRe.exec(line)) !== null) {
    if (m.index > lastIdx) parts.push(line.slice(lastIdx, m.index))
    const tok = m[0]
    let cls = 'text-emerald-300'
    if (tok.startsWith('"')) {
      if (tok.endsWith(':')) {
        const keyPart = tok.slice(0, -1)
        parts.push(
          <span key={seq++} className="text-sky-300">
            {highlightText(keyPart, queryLower)}
          </span>,
        )
        parts.push(':')
        lastIdx = tokenRe.lastIndex
        continue
      }
      cls = 'text-emerald-300'
    } else if (tok === 'true' || tok === 'false') {
      cls = 'text-purple-300'
    } else if (tok === 'null') {
      cls = 'italic text-gray-500'
    } else {
      cls = 'text-amber-300'
    }
    parts.push(
      <span key={seq++} className={cls}>
        {highlightText(tok, queryLower)}
      </span>,
    )
    lastIdx = tokenRe.lastIndex
  }
  if (lastIdx < line.length) parts.push(line.slice(lastIdx))
  return parts
}

interface JsonResponseViewerProps {
  value: unknown
  pretty: string
  wrapOutput?: boolean
  prefixNote?: string
  fillHeight?: boolean
  compactToolbar?: boolean
  hideCopyButton?: boolean
  leadingSlot?: ReactNode
}

function JsonResponseViewerInner({
  value,
  pretty,
  wrapOutput = true,
  prefixNote,
  fillHeight = false,
  compactToolbar = false,
  hideCopyButton = false,
  leadingSlot,
}: JsonResponseViewerProps) {
  const [viewMode, setViewMode] = useState<'tree' | 'pretty'>('tree')
  const [search, setSearch] = useState('')
  const [expandMaxDepth, setExpandMaxDepth] = useState(3)
  const [expandEpoch, setExpandEpoch] = useState(0)
  const [prettyVisibleCount, setPrettyVisibleCount] = useState(PRETTY_PAGE_SIZE)
  const [ctxMenu, setCtxMenu] = useState<JsonRowContextPayload | null>(null)

  const queryLower = search.trim().toLowerCase()
  const matchingPaths = useMemo(
    () => collectMatchingPaths(value, queryLower),
    [queryLower, value],
  )
  const matchCount = useMemo(
    () => (queryLower ? countSearchMatches(value, queryLower) : 0),
    [queryLower, value],
  )
  const prettyLines = useMemo(() => (viewMode === 'pretty' ? pretty.split('\n') : []), [pretty, viewMode])
  const visiblePrettyLines = useMemo(
    () => (prettyLines.length <= prettyVisibleCount ? prettyLines : prettyLines.slice(0, prettyVisibleCount)),
    [prettyLines, prettyVisibleCount],
  )

  const handleExpandAll = () => {
    setExpandMaxDepth(99)
    setExpandEpoch((n) => n + 1)
  }
  const handleCollapseAll = () => {
    setExpandMaxDepth(1)
    setExpandEpoch((n) => n + 1)
  }

  return (
    <div className={cn('flex flex-col', fillHeight && 'min-h-0 flex-1')}>
      {/* Inner JSON toolbar */}
      {compactToolbar ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-800/90 bg-[#12171f] px-3 py-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1">{leadingSlot}</div>

          <div className="flex flex-wrap items-center gap-1">
            <div className="flex items-center gap-1 rounded-md border border-gray-700 bg-[#0d1117] px-2 py-0.5">
              <Search size={11} className="shrink-0 text-gray-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm JSON..."
                className="w-24 bg-transparent text-[11px] text-gray-200 placeholder:text-gray-500 outline-none sm:w-32"
              />
              {search && (
                <>
                  <span className="font-mono text-[10px] text-amber-300">{matchCount}</span>
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="text-gray-500 hover:text-gray-200"
                    title="Xoá tìm kiếm"
                  >
                    <X size={11} />
                  </button>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setViewMode((m) => (m === 'tree' ? 'pretty' : 'tree'))}
              className="inline-flex h-6 w-6 items-center justify-center rounded border border-gray-700 bg-[#0d1117] text-gray-300 hover:border-gray-500 hover:text-white"
              title={viewMode === 'tree' ? 'Chuyển sang Pretty màu' : 'Chuyển sang Cây JSON'}
              aria-label="Chuyển Cây JSON / Pretty màu"
            >
              {viewMode === 'tree' ? <FileCode2 size={12} /> : <ListTree size={12} />}
            </button>
            {viewMode === 'tree' && (
              <>
                <button
                  type="button"
                  onClick={handleExpandAll}
                  className="inline-flex h-6 w-6 items-center justify-center rounded border border-gray-700 bg-[#0d1117] text-gray-300 hover:border-gray-500 hover:text-white"
                  title="Mở tất cả nhánh"
                  aria-label="Mở tất cả nhánh"
                >
                  <ChevronsUpDown size={12} />
                </button>
                <button
                  type="button"
                  onClick={handleCollapseAll}
                  className="inline-flex h-6 w-6 items-center justify-center rounded border border-gray-700 bg-[#0d1117] text-gray-300 hover:border-gray-500 hover:text-white"
                  title="Thu gọn tất cả nhánh"
                  aria-label="Thu gọn tất cả nhánh"
                >
                  <ChevronsDownUp size={12} />
                </button>
              </>
            )}
            {!hideCopyButton && (
              <button
                type="button"
                onClick={() => copyText(pretty, 'JSON')}
                className="inline-flex h-6 items-center gap-1 rounded border border-gray-700 bg-[#0d1117] px-2 text-[10px] font-medium text-gray-300 hover:border-accent hover:text-white"
              >
                <Copy size={11} /> Copy
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800/90 bg-[#12171f] px-3 py-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {leadingSlot}
            <div className="inline-flex rounded-md border border-gray-700 bg-[#0d1117] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('tree')}
                className={cn(
                  'rounded px-2 py-0.5 text-[10px] font-semibold transition',
                  viewMode === 'tree' ? 'bg-accent text-white' : 'text-gray-400 hover:text-gray-200',
                )}
              >
                Cây JSON
              </button>
              <button
                type="button"
                onClick={() => setViewMode('pretty')}
                className={cn(
                  'rounded px-2 py-0.5 text-[10px] font-semibold transition',
                  viewMode === 'pretty' ? 'bg-accent text-white' : 'text-gray-400 hover:text-gray-200',
                )}
              >
                Pretty màu
              </button>
            </div>

            {viewMode === 'tree' && (
              <>
                <button
                  type="button"
                  onClick={handleExpandAll}
                  className="inline-flex items-center gap-1 rounded border border-gray-700 bg-[#0d1117] px-2 py-0.5 text-[10px] font-medium text-gray-300 hover:border-gray-500 hover:text-white"
                >
                  <ChevronsUpDown size={11} /> Mở tất cả
                </button>
                <button
                  type="button"
                  onClick={handleCollapseAll}
                  className="inline-flex items-center gap-1 rounded border border-gray-700 bg-[#0d1117] px-2 py-0.5 text-[10px] font-medium text-gray-300 hover:border-gray-500 hover:text-white"
                >
                  <ChevronsDownUp size={11} /> Thu gọn
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center gap-1 rounded-md border border-gray-700 bg-[#0d1117] px-2 py-0.5">
              <Search size={11} className="shrink-0 text-gray-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm key / giá trị..."
                className="w-32 bg-transparent text-[11px] text-gray-200 placeholder:text-gray-500 outline-none sm:w-44"
              />
              {search && (
                <>
                  <span className="font-mono text-[10px] text-amber-300">{matchCount}</span>
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="text-gray-500 hover:text-gray-200"
                    title="Xoá tìm kiếm"
                  >
                    <X size={11} />
                  </button>
                </>
              )}
            </div>
            {!hideCopyButton && (
              <button
                type="button"
                onClick={() => copyText(pretty, 'JSON')}
                className="inline-flex items-center gap-1 rounded border border-gray-700 bg-[#0d1117] px-2 py-0.5 text-[10px] font-medium text-gray-300 hover:border-accent hover:text-white"
              >
                <Copy size={11} /> Copy JSON
              </button>
            )}
          </div>
        </div>
      )}

      {prefixNote && (
        <div className="border-b border-gray-800/70 bg-amber-500/10 px-3 py-1 font-mono text-[10px] text-amber-200">
          Đã tự tách khối JSON từ output (bỏ phần đầu: {prefixNote})
        </div>
      )}

      <div
        className={cn(
          'overflow-auto p-3 font-mono text-xs text-gray-200',
          fillHeight ? 'min-h-0 flex-1' : 'min-h-[240px] max-h-[54vh] sm:min-h-[280px]',
          wrapOutput ? 'whitespace-pre-wrap break-all' : 'whitespace-pre',
        )}
      >
        {viewMode === 'tree' ? (
          <JsonTreeNode
            value={value}
            path=""
            depth={0}
            expandEpoch={expandEpoch}
            defaultExpandedMaxDepth={expandMaxDepth}
            queryLower={queryLower}
            matchingPaths={matchingPaths}
            onRowContextMenu={setCtxMenu}
          />
        ) : (
          <div className="table w-full">
            {visiblePrettyLines.map((line, i) => (
              <div key={i} className="table-row hover:bg-white/5">
                <span className="table-cell select-none pr-3 text-right text-[10px] text-gray-600">
                  {i + 1}
                </span>
                <span className="table-cell">{renderHighlightedJsonLine(line, queryLower)}</span>
              </div>
            ))}
            {prettyLines.length > visiblePrettyLines.length && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setPrettyVisibleCount((c) => c + PRETTY_PAGE_SIZE)}
                  className="rounded bg-gray-800 px-2.5 py-1 font-sans text-[10px] font-semibold text-sky-300 hover:bg-gray-700"
                >
                  Hiển thị thêm ({prettyLines.length - visiblePrettyLines.length} dòng còn lại)
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right-click context menu for JSON tree nodes */}
      <FloatingPopover
        open={Boolean(ctxMenu)}
        onOpenChange={(open) => {
          if (!open) setCtxMenu(null)
        }}
        point={ctxMenu ? { x: ctxMenu.x, y: ctxMenu.y } : null}
        className="w-56 select-none p-1.5"
        modal={false}
      >
        {ctxMenu && (
          <div className="flex flex-col gap-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                const text =
                  typeof ctxMenu.value === 'string'
                    ? ctxMenu.value
                    : JSON.stringify(ctxMenu.value, null, 2)
                setCtxMenu(null)
                copyText(text, 'giá trị')
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
            >
              <Copy size={13} className="text-ink-muted" />
              <span>Copy giá trị</span>
            </button>
            {ctxMenu.path && (
              <button
                type="button"
                onClick={() => {
                  const p = ctxMenu.path
                  setCtxMenu(null)
                  copyText(p, `path ${p}`)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
              >
                <Copy size={13} className="text-sky-500" />
                <span className="truncate">Copy đường dẫn (Path)</span>
              </button>
            )}
            {ctxMenu.name !== undefined && (
              <button
                type="button"
                onClick={() => {
                  const keyStr =
                    typeof ctxMenu.name === 'number'
                      ? String(ctxMenu.name)
                      : JSON.stringify(ctxMenu.name)
                  const valStr = JSON.stringify(ctxMenu.value, null, 2)
                  setCtxMenu(null)
                  copyText(`${keyStr}: ${valStr}`, '"key": value')
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
              >
                <Copy size={13} className="text-ink-muted" />
                <span>Copy &quot;key&quot;: value</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setCtxMenu(null)
                copyText(pretty, 'toàn bộ JSON')
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
            >
              <Copy size={13} className="text-emerald-500" />
              <span>Copy toàn bộ JSON</span>
            </button>
            {ctxMenu.isObj && ctxMenu.onToggleExpand && (
              <>
                <div className="my-1 h-px bg-line dark:bg-gray-800" />
                <button
                  type="button"
                  onClick={() => {
                    const toggle = ctxMenu.onToggleExpand
                    setCtxMenu(null)
                    toggle?.()
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-panel hover:text-ink"
                >
                  {ctxMenu.isExpanded ? (
                    <ChevronsDownUp size={13} className="text-ink-muted" />
                  ) : (
                    <ChevronsUpDown size={13} className="text-ink-muted" />
                  )}
                  <span>{ctxMenu.isExpanded ? 'Thu gọn nhánh này' : 'Mở rộng nhánh này'}</span>
                </button>
              </>
            )}
          </div>
        )}
      </FloatingPopover>
    </div>
  )
}

const JsonResponseViewer = memo(JsonResponseViewerInner)
export default JsonResponseViewer
