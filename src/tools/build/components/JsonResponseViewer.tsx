import { memo, useMemo, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Copy,
  ChevronsDownUp,
  ChevronsUpDown,
  Search,
  Sparkles,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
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

function nodeContainsQuery(value: unknown, queryLower: string, key?: string): boolean {
  if (!queryLower) return false
  if (key !== undefined && key.toLowerCase().includes(queryLower)) return true
  if (value === null || value === undefined) return String(value).includes(queryLower)
  if (typeof value !== 'object') return String(value).toLowerCase().includes(queryLower)
  if (Array.isArray(value)) {
    return value.some((item) => nodeContainsQuery(item, queryLower))
  }
  return Object.entries(value as Record<string, unknown>).some(([k, v]) =>
    nodeContainsQuery(v, queryLower, k),
  )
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

interface JsonTreeNodeProps {
  name?: string | number
  value: unknown
  path: string
  depth: number
  expandEpoch: number
  defaultExpandedMaxDepth: number
  queryLower: string
}

const ARRAY_PAGE_SIZE = 100

function JsonTreeNode({
  name,
  value,
  path,
  depth,
  expandEpoch,
  defaultExpandedMaxDepth,
  queryLower,
}: JsonTreeNodeProps) {
  const hasMatchInside = useMemo(
    () => (queryLower ? nodeContainsQuery(value, queryLower, name !== undefined ? String(name) : undefined) : false),
    [name, queryLower, value],
  )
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
        <div className="group/row flex items-start rounded px-1 hover:bg-white/5">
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
}

function JsonResponseViewerInner({
  value,
  pretty,
  wrapOutput = true,
  prefixNote,
  fillHeight = false,
}: JsonResponseViewerProps) {
  const [viewMode, setViewMode] = useState<'tree' | 'pretty'>('tree')
  const [search, setSearch] = useState('')
  const [expandMaxDepth, setExpandMaxDepth] = useState(3)
  const [expandEpoch, setExpandEpoch] = useState(0)

  const queryLower = search.trim().toLowerCase()
  const matchCount = useMemo(
    () => (queryLower ? countSearchMatches(value, queryLower) : 0),
    [queryLower, value],
  )
  const prettyLines = useMemo(() => (viewMode === 'pretty' ? pretty.split('\n') : []), [pretty, viewMode])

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
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800/90 bg-[#12171f] px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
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
          <button
            type="button"
            onClick={() => copyText(pretty, 'JSON')}
            className="inline-flex items-center gap-1 rounded border border-gray-700 bg-[#0d1117] px-2 py-0.5 text-[10px] font-medium text-gray-300 hover:border-primary hover:text-white"
          >
            <Copy size={11} /> Copy JSON
          </button>
        </div>
      </div>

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
          />
        ) : (
          <div className="table w-full">
            {prettyLines.map((line, i) => (
              <div key={i} className="table-row hover:bg-white/5">
                <span className="table-cell select-none pr-3 text-right text-[10px] text-gray-600">
                  {i + 1}
                </span>
                <span className="table-cell">{renderHighlightedJsonLine(line, queryLower)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

const JsonResponseViewer = memo(JsonResponseViewerInner)
export default JsonResponseViewer
