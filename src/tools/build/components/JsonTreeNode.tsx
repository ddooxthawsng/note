import { useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronRight,Sparkles
} from 'lucide-react'
import toast from 'react-hot-toast'
import { copyTextToClipboard } from '@/shared/utils/clipboard'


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

export function countSearchMatches(value: unknown, queryLower: string): number {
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

export function collectMatchingPaths(value: unknown, queryLower: string): Set<string> | null {
  if (!queryLower) return null
  const out = new Set<string>()
  buildMatchingPaths(value, queryLower, '', undefined, out)
  return out
}

export function highlightText(text: string, queryLower: string): ReactNode {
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

export function copyText(text: string, label: string) {
  void copyTextToClipboard(text).then((ok) => {
    if (ok) toast.success(`Đã copy ${label}!`)
    else toast.error('Không copy được')
  })
}

export interface JsonRowContextPayload {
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
export const PRETTY_PAGE_SIZE = 400

export function JsonTreeNode({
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
                className="ml-1.5 inline-flex items-center gap-0.5 rounded bg-accent/20 px-1.5 py-0 font-sans text-[9px] font-semibold text-accent-text hover:bg-accent-hover hover:text-white"
              >
                <Sparkles size={9} />
                {nestedExpanded ? 'Ẩn JSON lồng' : 'Bung JSON lồng'}
              </button>
            )}
            {actionButtons(typeof value === 'string' ? value : JSON.stringify(value))}
          </span>
        </div>
        {nested.ok && nestedExpanded && (
          <div className="ml-5 mt-0.5 rounded-lg border border-accent/25 bg-accent/5 py-1 pl-2">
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
