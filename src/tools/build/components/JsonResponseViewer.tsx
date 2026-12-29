import { memo, useMemo, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  FileCode2,
  ListTree,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { FloatingPopover } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'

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

function tryParseNestedJsonString(val: string): { ok: true; value: unknown } | { ok: false } {
  const t = val.trim()
  if (t.length < 2) return { ok: false }
  if (!((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']')))) {
    return { ok: false }
  }
  try {
    const parsed = JSON.parse(t)
    if (parsed && typeof parsed === 'object') return { ok: true, value: parsed }
    return { ok: false }
  } catch {
    return { ok: false }
  }
}

function countSearchMatches(value: unknown, queryLower: string): number {
  if (!queryLower) return 0
  let count = 0
  const walk = (node: unknown, key?: string) => {
    if (key !== undefined && key.toLowerCase().includes(queryLower)) count += 1
    if (node === null || node === undefined) {
      if (String(node).includes(queryLower)) count += 1
      return
    }
    if (typeof node === 'object') {
      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i += 1) walk(node[i])
      } else {
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
          walk(v, k)
        }
      }
      return
    }
    if (String(node).toLowerCase().includes(queryLower)) count += 1
  }
  walk(value)
  return count
}

function buildMatchingPaths(
  value: unknown,
  queryLower: string,
  path = '',
  key?: string,
  out = new Set<string>(),
): boolean {
  let selfMatch = key !== undefined && key.toLowerCase().includes(queryLower)
  if (value === null || value === undefined) {
    if (String(value).includes(queryLower)) selfMatch = true
  } else if (typeof value !== 'object') {
    if (String(value).toLowerCase().includes(queryLower)) selfMatch = true
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      if (buildMatchingPaths(value[i], queryLower, formatJsonPath(path, i), undefined, out)) {
        selfMatch = true
      }
    }
  } else {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (buildMatchingPaths(v, queryLower, formatJsonPath(path, k), k, out)) {
        selfMatch = true
      }
    }
  }
  if (selfMatch) out.add(path)
  return selfMatch
}

function collectMatchingPaths(value: unknown, queryLower: string): Set<string> | null {
  if (!queryLower) return null
  const out = new Set<string>()
  buildMatchingPaths(value, queryLower, '', undefined, out)
  return out
}

function highlightText(text: string, queryLower: string): ReactNode {
  if (!queryLower) return text
  const lower = text.toLowerCase()
  const idx = lower.indexOf(queryLower)
  if (idx < 0) return text
  const parts: ReactNode[] = []
  let cursor = 0
  let pos = idx
  let seq = 0
  while (pos >= 0 && seq < 32) {
    if (pos > cursor) parts.push(text.slice(cursor, pos))
    parts.push(
      <mark key={seq++} className="rounded bg-amber-400/35 px-0.5 text-amber-100">
        {text.slice(pos, pos + queryLower.length)}
      </mark>,
    )
    cursor = pos + queryLower.length
    pos = lower.indexOf(queryLower, cursor)
  }
  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts
}

function formatJsonPath(parent: string, key: string | number): string {
  if (typeof key === 'number') return `${parent}[${key}]`
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) {
    return parent ? `${parent}.${key}` : key
  }
  const escaped = key.replace(/"/g, '\\"')
  return parent ? `${parent}["${escaped}"]` : `["${escaped}"]`
}

function copyText(text: string, label: string) {
  void navigator.clipboard
    .writeText(text)
    .then(() => toast.success(`Đã copy ${label}!`))
    .catch(() => toast.error('Không copy được'))
}

interface JsonRowContextPayload {
  name?: string | number
  value: unknown
  path: string
  isObj: boolean
  isExpanded: boolean
  onToggleExpand?: () => void
  x: number
  y: number
}

interface JsonTreeNodeProps {
  name?: string | number
  value: unknown
  path: string
  depth: number
  expandEpoch: number
  defaultExpandedMaxDepth: number
  queryLower: string
  matchingPaths: Set<string> | null
  onRowContextMenu?: (payload: JsonRowContextPayload) => void
}

const ARRAY_PAGE_SIZE = 100
const PRETTY_PAGE_SIZE = 400

function JsonTreeNode({
  name,
  value,
  path,
  depth,
  expandEpoch,
  defaultExpandedMaxDepth,
  queryLower,
  matchingPaths,
  onRowContextMenu,
}: JsonTreeNodeProps) {
  const hasMatchInside = matchingPaths ? matchingPaths.has(path) : false
  const [localExpanded, setLocalExpanded] = useState<boolean | null>(null)
  const [nestedExpanded, setNestedExpanded] = useState(false)
  const [visibleCount, setVisibleCount] = useState(ARRAY_PAGE_SIZE)
  const [lastEpoch, setLastEpoch] = useState(expandEpoch)

  if (lastEpoch !== expandEpoch) {
    setLastEpoch(expandEpoch)
    setLocalExpanded(null)
  }

  const isObj = value !== null && typeof value === 'object'
  const isArr = Array.isArray(value)
  const expanded =
    queryLower && hasMatchInside
      ? true
      : localExpanded !== null
        ? localExpanded
        : depth < defaultExpandedMaxDepth

  const renderKey = () => {
    if (name === undefined) return null
    const keyStr = typeof name === 'number' ? String(name) : `"${name}"`
    return (
      <>
        <span className={typeof name === 'number' ? 'text-gray-500' : 'text-sky-300'}>
          {highlightText(keyStr, queryLower)}
        </span>
        <span className="mr-1 text-gray-500">:</span>
      </>
    )
  }

  const actionButtons = (copyValueStr: string) => (
    <span className="ml-2 inline-flex items-center gap-1 opacity-0 transition-opacity group-hover/row:opacity-100">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          copyText(copyValueStr, 'giá trị')
        }}
        className="rounded bg-gray-800 px-1 py-0.5 font-sans text-[9px] text-gray-300 hover:bg-gray-700 hover:text-white"
        title="Copy giá trị"
      >
        Value
      </button>
      {path && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            copyText(path, `path ${path}`)
          }}
          className="rounded bg-gray-800 px-1 py-0.5 font-sans text-[9px] text-sky-300 hover:bg-gray-700 hover:text-sky-100"
          title={`Copy JSONPath: ${path}`}
        >
          Path
        </button>
      )}
    </span>
  )

  if (!isObj) {
    const nested = typeof value === 'string' ? tryParseNestedJsonString(value) : { ok: false as const }
    let valEl: ReactNode
    if (value === null) {
      valEl = <span className="italic text-gray-500">{highlightText('null', queryLower)}</span>
    } else if (typeof value === 'boolean') {
      valEl = <span className="text-purple-300">{highlightText(String(value), queryLower)}</span>
    } else if (typeof value === 'number') {
      valEl = <span className="text-amber-300">{highlightText(String(value), queryLower)}</span>
    } else {
      valEl = (
        <span className="text-emerald-300">
          &quot;{highlightText(String(value), queryLower)}&quot;
        </span>
      )
    }

    return (
      <div className="leading-relaxed">
        <div
          onContextMenu={(e) => {
            if (!onRowContextMenu) return
            e.preventDefault()
            e.stopPropagation()
            onRowContextMenu({
              name,
              value,
              path,
              isObj: false,
              isExpanded: false,
              x: e.clientX,
              y: e.clientY,
            })
          }}
          className="group/row flex items-start rounded px-1 hover:bg-white/5"
        >
          <span className="mr-1 inline-block w-3.5 shrink-0" />
          <span className="min-w-0 break-all">
            {renderKey()}
            {valEl}
            {nested.ok && (
              <button
                type="button"
                onClick={() => setNestedExpanded((v) => !v)}
                className="ml-1.5 inline-flex items-center gap-0.5 rounded bg-primary/20 px-1.5 py-0 font-sans text-[9px] font-semibold text-primary hover:bg-primary hover:text-white"
              >
                <Sparkles size={9} />
                {nestedExpanded ? 'Ẩn JSON lồng' : 'Bung JSON lồng'}
              </button>
            )}
            {actionButtons(typeof value === 'string' ? value : JSON.stringify(value))}
          </span>
        </div>
        {nested.ok && nestedExpanded && (
          <div className="ml-5 mt-0.5 rounded-lg border border-primary/25 bg-primary/5 py-1 pl-2">
            <JsonTreeNode
              value={nested.value}
              path={`${path}(json)`}
              depth={depth + 1}
              expandEpoch={expandEpoch}
              defaultExpandedMaxDepth={defaultExpandedMaxDepth + 2}
              queryLower={queryLower}
              matchingPaths={null}
            />
          </div>
        )}
      </div>
    )
  }

  const entries: Array<[string | number, unknown]> = isArr
    ? (value as unknown[]).map((v, i) => [i, v])
    : Object.entries(value as Record<string, unknown>)
  const count = entries.length
  const openChar = isArr ? '[' : '{'
  const closeChar = isArr ? ']' : '}'
  const summaryLabel = isArr ? `Array(${count})` : `Object(${count})`

  if (count === 0) {
    return (
      <div className="group/row flex items-start rounded px-1 leading-relaxed hover:bg-white/5">
        <span className="mr-1 inline-block w-3.5 shrink-0" />
        <span>
          {renderKey()}
          <span className="text-gray-400">
            {openChar}
            {closeChar}
          </span>
          {actionButtons(isArr ? '[]' : '{}')}
        </span>
      </div>
    )
  }

  const visibleEntries = isArr ? entries.slice(0, visibleCount) : entries

  return (
    <div className="leading-relaxed">
      <div
        role="button"
        tabIndex={0}
        onClick={() => setLocalExpanded(!expanded)}
        onContextMenu={(e) => {
          if (!onRowContextMenu) return
          e.preventDefault()
          e.stopPropagation()
          onRowContextMenu({
            name,
            value,
            path,
            isObj: true,
            isExpanded: expanded,
            onToggleExpand: () => setLocalExpanded(!expanded),
            x: e.clientX,
            y: e.clientY,
          })
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setLocalExpanded(!expanded)
          }
        }}
        className="group/row flex cursor-pointer items-center rounded px-1 hover:bg-white/5"
      >
        <span className="mr-1 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center text-gray-500">
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </span>
        <span className="min-w-0 break-all">
          {renderKey()}
          <span className="text-gray-400">{openChar}</span>
          {!expanded && (
            <>
              <span className="mx-1 rounded bg-gray-800 px-1 font-sans text-[10px] text-gray-400">
                {summaryLabel}
              </span>
              <span className="text-gray-400">{closeChar}</span>
            </>
          )}
          {expanded && (
            <span className="ml-1.5 font-sans text-[10px] text-gray-500">{summaryLabel}</span>
          )}
          {actionButtons(JSON.stringify(value, null, 2))}
        </span>
      </div>

      {expanded && (
        <div className="ml-4 border-l border-gray-800 pl-2">
          {visibleEntries.map(([k, v]) => {
            const childPath = formatJsonPath(path, k)
            return (
              <JsonTreeNode
                key={String(k)}
                name={k}
                value={v}
                path={childPath}
                depth={depth + 1}
                expandEpoch={expandEpoch}
                defaultExpandedMaxDepth={defaultExpandedMaxDepth}
                queryLower={queryLower}
                matchingPaths={matchingPaths}
                onRowContextMenu={onRowContextMenu}
              />
            )
          })}
          {isArr && count > visibleCount && (
            <button
              type="button"
              onClick={() => setVisibleCount((c) => c + ARRAY_PAGE_SIZE)}
              className="my-1 ml-4 rounded bg-gray-800 px-2 py-0.5 font-sans text-[10px] font-semibold text-sky-300 hover:bg-gray-700"
            >
              Xem thêm {Math.min(ARRAY_PAGE_SIZE, count - visibleCount)} phần tử (còn {count - visibleCount})...
            </button>
          )}
          <div className="pl-4 text-gray-400">{closeChar}</div>
        </div>
      )}
    </div>
  )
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
                className="inline-flex h-6 items-center gap-1 rounded border border-gray-700 bg-[#0d1117] px-2 text-[10px] font-medium text-gray-300 hover:border-primary hover:text-white"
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
                  viewMode === 'tree' ? 'bg-primary text-white' : 'text-gray-400 hover:text-gray-200',
                )}
              >
                Cây JSON
              </button>
              <button
                type="button"
                onClick={() => setViewMode('pretty')}
                className={cn(
                  'rounded px-2 py-0.5 text-[10px] font-semibold transition',
                  viewMode === 'pretty' ? 'bg-primary text-white' : 'text-gray-400 hover:text-gray-200',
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
                className="inline-flex items-center gap-1 rounded border border-gray-700 bg-[#0d1117] px-2 py-0.5 text-[10px] font-medium text-gray-300 hover:border-primary hover:text-white"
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
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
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
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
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
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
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
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
            >
              <Copy size={13} className="text-emerald-500" />
              <span>Copy toàn bộ JSON</span>
            </button>
            {ctxMenu.isObj && ctxMenu.onToggleExpand && (
              <>
                <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800" />
                <button
                  type="button"
                  onClick={() => {
                    const toggle = ctxMenu.onToggleExpand
                    setCtxMenu(null)
                    toggle?.()
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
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
