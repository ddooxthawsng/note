import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Code2,
  Copy,
  CopyPlus,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  ToggleLeft,
  Trash2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { FloatingPopover, Switch, Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  buildCurlFromStructured,
  parseCurlToStructured,
  type CurlBasicAuth,
} from '../curlParser'
import {
  buildFormUrlencodedBody,
  buildJsonObjectBody,
  buildUrlWithQueryParams,
  detectHttpBodyMode,
  makeParamRowId,
  parseFormUrlencodedRows,
  parseJsonObjectRows,
  splitUrlAndQueryParams,
  type HttpBodyEditorMode,
  type JsonKeyValueRow,
  type JsonValueType,
  type KeyValueParamRow,
} from '../httpParamsCodec'

export type StructuredRequestTab = 'params' | 'auth' | 'headers' | 'body' | 'curl'

export interface StructuredHttpParamsEditorProps {
  command: string
  onChangeCommand: (nextCommand: string) => void
  onSwitchToRawMode: () => void
  onRegisterInsertTarget?: (inserter: ((token: string) => boolean) | null) => void
  layout?: 'stacked' | 'tabbed'
  activeTab?: StructuredRequestTab
  onActiveTabChange?: (tab: StructuredRequestTab) => void
  hidePasteButton?: boolean
  urlRightSlot?: ReactNode
  belowUrlSlot?: ReactNode
  authTabSlot?: ReactNode
  hasAuthConfigured?: boolean
  rawCurlSlot?: ReactNode
  extraOptionsSlot?: ReactNode
  onParseClipboardCurlRef?: (fn: (() => Promise<void>) | null) => void
}

type RowContextMenuState = {
  section: 'query' | 'form' | 'json' | 'header'
  rowId: string
  key: string
  value: string
  enabled: boolean
  x: number
  y: number
} | null

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD'

interface EditorSnapshot {
  method: HttpMethod
  baseUrl: string
  urlHash: string
  queryRows: KeyValueParamRow[]
  headerRows: KeyValueParamRow[]
  basicAuthEnabled: boolean
  basicUsername: string
  basicPassword: string
  bodyMode: HttpBodyEditorMode
  formBodyRows: KeyValueParamRow[]
  jsonBodyRows: JsonKeyValueRow[]
  rawBodyText: string
  insecure: boolean
  followRedirects: boolean
  hasUnsupportedFlags: boolean
  unsupportedFlags: string[]
}

function hydrateFromCommand(command: string): EditorSnapshot {
  const parsed = parseCurlToStructured(command)
  const { baseUrl, hash, queryRows } = splitUrlAndQueryParams(parsed.url)
  const bodyMode = detectHttpBodyMode(parsed.body, parsed.headers)
  const formBodyRows = bodyMode === 'form' ? parseFormUrlencodedRows(parsed.body) : []
  const jsonParsed = bodyMode === 'json-kv' ? parseJsonObjectRows(parsed.body) : { ok: true as const, rows: [] }
  const jsonBodyRows = jsonParsed.ok ? jsonParsed.rows : []
  const finalBodyMode: HttpBodyEditorMode =
    bodyMode === 'json-kv' && !jsonParsed.ok ? 'raw' : bodyMode

  return {
    method: parsed.method,
    baseUrl,
    urlHash: hash,
    queryRows,
    headerRows: parsed.headers.map((h) => ({
      id: makeParamRowId(),
      key: h.key,
      value: h.value,
      enabled: true,
    })),
    basicAuthEnabled: Boolean(parsed.basicAuth && (parsed.basicAuth.username || parsed.basicAuth.password)),
    basicUsername: parsed.basicAuth?.username ?? '',
    basicPassword: parsed.basicAuth?.password ?? '',
    bodyMode: finalBodyMode,
    formBodyRows,
    jsonBodyRows,
    rawBodyText: parsed.body,
    insecure: parsed.insecure,
    followRedirects: parsed.followRedirects,
    hasUnsupportedFlags: parsed.hasUnsupportedFlags,
    unsupportedFlags: parsed.unsupportedFlags,
  }
}

function serializeSnapshot(snap: EditorSnapshot): string {
  const fullUrl = buildUrlWithQueryParams(snap.baseUrl, snap.queryRows, snap.urlHash)
  const headers = snap.headerRows
    .filter((h) => h.enabled && h.key.trim())
    .map((h) => ({ key: h.key.trim(), value: h.value }))

  let body = ''
  if (snap.bodyMode === 'form') {
    body = buildFormUrlencodedBody(snap.formBodyRows)
  } else if (snap.bodyMode === 'json-kv') {
    body = buildJsonObjectBody(snap.jsonBodyRows)
  } else if (snap.bodyMode === 'raw') {
    body = snap.rawBodyText
  }

  const basicAuth: CurlBasicAuth | null =
    snap.basicAuthEnabled && (snap.basicUsername || snap.basicPassword)
      ? { username: snap.basicUsername, password: snap.basicPassword }
      : null

  return buildCurlFromStructured({
    method: snap.method,
    url: fullUrl,
    headers,
    body,
    basicAuth,
    insecure: snap.insecure,
    followRedirects: snap.followRedirects,
  })
}

function ensureContentTypeHeader(
  rows: KeyValueParamRow[],
  targetContentType: string,
): KeyValueParamRow[] {
  const hasCt = rows.some((r) => r.key.trim().toLowerCase() === 'content-type')
  if (hasCt) return rows
  return [
    ...rows,
    {
      id: makeParamRowId(),
      key: 'Content-Type',
      value: targetContentType,
      enabled: true,
    },
  ]
}

const JSON_TYPE_OPTIONS: Array<{ value: JsonValueType; label: string }> = [
  { value: 'string', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'Bool' },
  { value: 'json', label: 'JSON' },
  { value: 'null', label: 'Null' },
]

function StructuredHttpParamsEditorInner({
  command,
  onChangeCommand,
  onSwitchToRawMode,
  onRegisterInsertTarget,
  layout = 'stacked',
  activeTab,
  onActiveTabChange,
  hidePasteButton = false,
  urlRightSlot,
  belowUrlSlot,
  authTabSlot,
  hasAuthConfigured = false,
  rawCurlSlot,
  extraOptionsSlot,
  onParseClipboardCurlRef,
}: StructuredHttpParamsEditorProps) {
  const lastEmittedRef = useRef<string>(command)
  const [snap, setSnap] = useState<EditorSnapshot>(() => hydrateFromCommand(command))
  const [showBasicSecret, setShowBasicSecret] = useState(false)
  const [headersExpanded, setHeadersExpanded] = useState(() => snap.headerRows.length > 0)
  const [internalTab, setInternalTab] = useState<StructuredRequestTab>('params')
  const [rowCtxMenu, setRowCtxMenu] = useState<RowContextMenuState>(null)

  const currentTab: StructuredRequestTab = activeTab ?? internalTab
  const setCurrentTab = useCallback(
    (next: StructuredRequestTab) => {
      setInternalTab(next)
      onActiveTabChange?.(next)
    },
    [onActiveTabChange],
  )

  const focusSetterRef = useRef<((val: string) => void) | null>(null)
  const focusElRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)

  // Re-hydrate whenever command changes externally (switching API, raw edit, etc.)
  useEffect(() => {
    if (command === lastEmittedRef.current) return
    lastEmittedRef.current = command
    const next = hydrateFromCommand(command)
    setSnap(next)
    setHeadersExpanded(next.headerRows.length > 0)
    if (layout === 'tabbed' && next.hasUnsupportedFlags) {
      setCurrentTab('curl')
    }
  }, [command, layout, setCurrentTab])

  const commit = useCallback(
    (updater: (prev: EditorSnapshot) => EditorSnapshot) => {
      setSnap((prev) => {
        const next = updater(prev)
        const serialized = serializeSnapshot(next)
        lastEmittedRef.current = serialized
        onChangeCommand(serialized)
        return next
      })
    },
    [onChangeCommand],
  )

  // Expose caret insertion hook for {{VAR}} chips
  useEffect(() => {
    if (!onRegisterInsertTarget) return
    onRegisterInsertTarget((token: string) => {
      const el = focusElRef.current
      const setter = focusSetterRef.current
      if (!el || !setter || !document.body.contains(el)) return false
      const start = el.selectionStart ?? el.value.length
      const end = el.selectionEnd ?? el.value.length
      const nextVal = el.value.slice(0, start) + token + el.value.slice(end)
      setter(nextVal)
      requestAnimationFrame(() => {
        el.focus()
        const caret = start + token.length
        try {
          el.setSelectionRange(caret, caret)
        } catch {
          // ignore on unsupported inputs
        }
      })
      return true
    })
    return () => onRegisterInsertTarget(null)
  }, [onRegisterInsertTarget])

  const trackFocus = (
    el: HTMLInputElement | HTMLTextAreaElement | null,
    setter: (nextVal: string) => void,
  ) => {
    focusElRef.current = el
    focusSetterRef.current = setter
  }

  const handleBaseUrlChange = useCallback(
    (rawVal: string) => {
      const trimmed = rawVal.trim()
      if (/^(?:curl|wget)(?:\.exe)?\s+/i.test(trimmed)) {
        const next = hydrateFromCommand(trimmed)
        lastEmittedRef.current = trimmed
        setSnap(next)
        setHeadersExpanded(next.headerRows.length > 0)
        onChangeCommand(trimmed)
        toast.success('Đã tự tách lệnh cURL / wget thành bảng Key-Value!')
        return
      }
      if (rawVal.includes('?')) {
        const split = splitUrlAndQueryParams(rawVal)
        commit((prev) => ({
          ...prev,
          baseUrl: split.baseUrl,
          urlHash: split.hash || prev.urlHash,
          queryRows:
            split.queryRows.length > 0 ? [...prev.queryRows, ...split.queryRows] : prev.queryRows,
        }))
        return
      }
      commit((prev) => ({ ...prev, baseUrl: rawVal }))
    },
    [commit, onChangeCommand],
  )

  const handlePasteRawCurl = useCallback(async () => {
    try {
      const txt = (await navigator.clipboard.readText()).trim()
      if (!txt) {
        toast.error('Clipboard đang trống.')
        return
      }
      if (/^(?:curl|wget)(?:\.exe)?(?:\s|$)/i.test(txt)) {
        const next = hydrateFromCommand(txt)
        lastEmittedRef.current = txt
        setSnap(next)
        setHeadersExpanded(next.headerRows.length > 0)
        onChangeCommand(txt)
        toast.success('Đã tách lệnh cURL / wget thành bảng Key-Value!')
      } else {
        handleBaseUrlChange(txt)
        toast.success('Đã dán URL và tự tách query params (nếu có)!')
      }
    } catch {
      toast.error('Trình duyệt không cho đọc clipboard — hãy dán trực tiếp vào ô URL.')
    }
  }, [handleBaseUrlChange, onChangeCommand])

  useEffect(() => {
    if (!onParseClipboardCurlRef) return
    onParseClipboardCurlRef(handlePasteRawCurl)
    return () => onParseClipboardCurlRef(null)
  }, [handlePasteRawCurl, onParseClipboardCurlRef])

  const handleSwitchBodyMode = (nextMode: HttpBodyEditorMode) => {
    commit((prev) => {
      if (nextMode === prev.bodyMode) return prev
      if (nextMode === 'none') {
        return { ...prev, bodyMode: 'none' }
      }
      if (nextMode === 'form') {
        const sourceText =
          prev.bodyMode === 'raw' ? prev.rawBodyText : prev.bodyMode === 'json-kv' ? '' : ''
        const rows =
          prev.formBodyRows.length > 0
            ? prev.formBodyRows
            : sourceText.includes('=')
              ? parseFormUrlencodedRows(sourceText)
              : [{ id: makeParamRowId(), key: '', value: '', enabled: true }]
        return {
          ...prev,
          bodyMode: 'form',
          formBodyRows: rows,
          headerRows: ensureContentTypeHeader(prev.headerRows, 'application/x-www-form-urlencoded'),
        }
      }
      if (nextMode === 'json-kv') {
        const rawSrc = prev.bodyMode === 'raw' ? prev.rawBodyText : ''
        const parsed = rawSrc ? parseJsonObjectRows(rawSrc) : { ok: true as const, rows: [] }
        if (!parsed.ok) {
          toast.error('Body Raw hiện tại không phải JSON Object ({...}) hợp lệ.')
          return prev
        }
        const rows =
          parsed.rows.length > 0
            ? parsed.rows
            : prev.jsonBodyRows.length > 0
              ? prev.jsonBodyRows
              : [{ id: makeParamRowId(), key: '', value: '', valueType: 'string' as const, enabled: true }]
        return {
          ...prev,
          bodyMode: 'json-kv',
          jsonBodyRows: rows,
          headerRows: ensureContentTypeHeader(prev.headerRows, 'application/json'),
        }
      }
      // raw
      let rawText = prev.rawBodyText
      if (prev.bodyMode === 'form') rawText = buildFormUrlencodedBody(prev.formBodyRows)
      else if (prev.bodyMode === 'json-kv') rawText = buildJsonObjectBody(prev.jsonBodyRows)
      return { ...prev, bodyMode: 'raw', rawBodyText: rawText }
    })
  }

  const openRowContextMenu = (
    e: React.MouseEvent,
    section: 'query' | 'form' | 'json' | 'header',
    row: { id: string; key: string; value: string; enabled: boolean },
  ) => {
    e.preventDefault()
    e.stopPropagation()
    setRowCtxMenu({
      section,
      rowId: row.id,
      key: row.key,
      value: row.value,
      enabled: row.enabled,
      x: e.clientX,
      y: e.clientY,
    })
  }

  const handleToggleRowEnabled = (section: 'query' | 'form' | 'json' | 'header', rowId: string) => {
    commit((prev) => {
      if (section === 'query') {
        return {
          ...prev,
          queryRows: prev.queryRows.map((r) => (r.id === rowId ? { ...r, enabled: !r.enabled } : r)),
        }
      }
      if (section === 'form') {
        return {
          ...prev,
          formBodyRows: prev.formBodyRows.map((r) => (r.id === rowId ? { ...r, enabled: !r.enabled } : r)),
        }
      }
      if (section === 'json') {
        return {
          ...prev,
          jsonBodyRows: prev.jsonBodyRows.map((r) => (r.id === rowId ? { ...r, enabled: !r.enabled } : r)),
        }
      }
      return {
        ...prev,
        headerRows: prev.headerRows.map((r) => (r.id === rowId ? { ...r, enabled: !r.enabled } : r)),
      }
    })
  }

  const handleDuplicateRow = (section: 'query' | 'form' | 'json' | 'header', rowId: string) => {
    commit((prev) => {
      const insertCopy = <T extends { id: string }>(arr: T[]): T[] => {
        const idx = arr.findIndex((r) => r.id === rowId)
        if (idx < 0) return arr
        const copy = { ...arr[idx], id: makeParamRowId() }
        return [...arr.slice(0, idx + 1), copy, ...arr.slice(idx + 1)]
      }
      if (section === 'query') return { ...prev, queryRows: insertCopy(prev.queryRows) }
      if (section === 'form') return { ...prev, formBodyRows: insertCopy(prev.formBodyRows) }
      if (section === 'json') return { ...prev, jsonBodyRows: insertCopy(prev.jsonBodyRows) }
      return { ...prev, headerRows: insertCopy(prev.headerRows) }
    })
  }

  const handleDeleteRow = (section: 'query' | 'form' | 'json' | 'header', rowId: string) => {
    commit((prev) => {
      if (section === 'query') return { ...prev, queryRows: prev.queryRows.filter((r) => r.id !== rowId) }
      if (section === 'form') return { ...prev, formBodyRows: prev.formBodyRows.filter((r) => r.id !== rowId) }
      if (section === 'json') return { ...prev, jsonBodyRows: prev.jsonBodyRows.filter((r) => r.id !== rowId) }
      return { ...prev, headerRows: prev.headerRows.filter((r) => r.id !== rowId) }
    })
  }

  const renderRowContextMenu = () => (
    <FloatingPopover
      open={Boolean(rowCtxMenu)}
      onOpenChange={(open) => {
        if (!open) setRowCtxMenu(null)
      }}
      point={rowCtxMenu ? { x: rowCtxMenu.x, y: rowCtxMenu.y } : null}
      className="w-48 select-none p-1.5"
      modal={false}
    >
      {rowCtxMenu && (
        <div className="flex flex-col gap-0.5 text-xs">
          <button
            type="button"
            onClick={() => {
              const { section, rowId } = rowCtxMenu
              setRowCtxMenu(null)
              handleToggleRowEnabled(section, rowId)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
          >
            <ToggleLeft size={13} className="text-ink-muted" />
            <span>{rowCtxMenu.enabled ? 'Tắt dòng này' : 'Bật dòng này'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const { section, rowId } = rowCtxMenu
              setRowCtxMenu(null)
              handleDuplicateRow(section, rowId)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
          >
            <CopyPlus size={13} className="text-ink-muted" />
            <span>Nhân bản dòng</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const text = rowCtxMenu.section === 'header'
                ? `${rowCtxMenu.key}: ${rowCtxMenu.value}`
                : `${rowCtxMenu.key}=${rowCtxMenu.value}`
              setRowCtxMenu(null)
              void navigator.clipboard
                .writeText(text)
                .then(() => toast.success(`Đã copy "${text}"`))
                .catch(() => toast.error('Không copy được'))
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
          >
            <Copy size={13} className="text-ink-muted" />
            <span>
              Copy &quot;{rowCtxMenu.section === 'header' ? 'key: value' : 'key=value'}&quot;
            </span>
          </button>
          <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800" />
          <button
            type="button"
            onClick={() => {
              const { section, rowId } = rowCtxMenu
              setRowCtxMenu(null)
              handleDeleteRow(section, rowId)
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
          >
            <Trash2 size={13} />
            <span>Xoá dòng</span>
          </button>
        </div>
      )}
    </FloatingPopover>
  )

  if (layout !== 'tabbed' && snap.hasUnsupportedFlags) {
    return (
      <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200">
        <p className="font-semibold">
          Lệnh này có cờ / toán tử nâng cao chưa hiển thị dạng bảng Key-Value:{' '}
          <code className="font-mono">{snap.unsupportedFlags.join(', ')}</code>
        </p>
        <p className="text-[11px] opacity-90">
          Để tránh làm hỏng lệnh gốc, hãy chỉnh sửa ở chế độ <strong>cURL gốc</strong>.
        </p>
        <button
          type="button"
          onClick={onSwitchToRawMode}
          className="inline-flex h-8 items-center gap-1 rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700"
        >
          <Code2 size={13} /> Mở cURL gốc
        </button>
      </div>
    )
  }

  const activeQueryCount = snap.queryRows.filter((r) => r.enabled && (r.key.trim() || r.value)).length
  const activeHeaderCount = snap.headerRows.filter((r) => r.enabled && r.key.trim()).length
  const activeBodyCount =
    snap.bodyMode === 'form'
      ? snap.formBodyRows.filter((r) => r.enabled && (r.key.trim() || r.value)).length
      : snap.bodyMode === 'json-kv'
        ? snap.jsonBodyRows.filter((r) => r.enabled && r.key.trim()).length
        : 0

  const renderQueryRowsContent = (compactHeader = false) => (
    <div className="space-y-1.5">
      {!compactHeader ? null : (
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[11px] text-ink-muted">Query Params trên URL (<code className="font-mono">?key=value</code>)</span>
          <button
            type="button"
            onClick={() =>
              commit((prev) => ({
                ...prev,
                queryRows: [
                  ...prev.queryRows,
                  { id: makeParamRowId(), key: '', value: '', enabled: true },
                ],
              }))
            }
            className="inline-flex h-6 items-center gap-1 rounded-md border border-hairline bg-canvas px-2 text-[10.5px] font-semibold text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
          >
            <Plus size={11} /> Thêm Param
          </button>
        </div>
      )}
      {snap.queryRows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-hairline/80 px-3 py-3 text-center text-[11px] text-ink-muted dark:border-gray-800">
          Chưa có query param — bấm <strong>+ Thêm Param</strong> để thêm <code className="font-mono">?key=value</code>.
        </p>
      ) : (
        <div className="space-y-1">
          {snap.queryRows.map((row) => {
            const updateRow = (patch: Partial<KeyValueParamRow>) =>
              commit((prev) => ({
                ...prev,
                queryRows: prev.queryRows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)),
              }))
            return (
              <div
                key={row.id}
                onContextMenu={(e) => openRowContextMenu(e, 'query', row)}
                className="grid grid-cols-12 items-center gap-1.5"
              >
                <div className="col-span-5 flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={row.enabled}
                    onChange={(e) => updateRow({ enabled: e.target.checked })}
                    className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-emerald-600"
                    title={row.enabled ? 'Bỏ tick để tạm tắt param này' : 'Tick để bật param này'}
                  />
                  <input
                    type="text"
                    value={row.key}
                    onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ key: v }))}
                    onChange={(e) => updateRow({ key: e.target.value })}
                    placeholder="Key (vd: year)"
                    className={cn(
                      'min-w-0 flex-1 rounded-lg border border-hairline bg-canvas-card px-2 py-1 font-mono text-[11.5px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100',
                      !row.enabled && 'opacity-50 line-through',
                    )}
                  />
                </div>
                <div className="col-span-7 flex items-center gap-1">
                  <input
                    type="text"
                    value={row.value}
                    onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ value: v }))}
                    onChange={(e) => updateRow({ value: e.target.value })}
                    placeholder="Value (vd: 2026, {{VAR}})"
                    className={cn(
                      'min-w-0 flex-1 rounded-lg border border-hairline bg-canvas-card px-2 py-1 font-mono text-[11.5px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100',
                      !row.enabled && 'opacity-50',
                    )}
                  />
                  <button
                    type="button"
                    onClick={() => handleDeleteRow('query', row.id)}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-error/10 hover:text-error"
                    title="Xoá param"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )

  const renderBasicAuthCard = () =>
    snap.basicAuthEnabled ? (
      <div className="space-y-1.5 rounded-xl border border-amber-500/35 bg-amber-500/5 p-2.5 dark:border-amber-500/25 dark:bg-amber-950/15">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-200">
            <KeyRound size={11} /> Basic Auth (<code className="font-mono">-u user:secret</code>)
          </span>
          <button
            type="button"
            onClick={() =>
              commit((prev) => ({
                ...prev,
                basicAuthEnabled: false,
                basicUsername: '',
                basicPassword: '',
              }))
            }
            className="text-[10.5px] font-semibold text-ink-muted hover:text-error"
          >
            Xoá -u
          </button>
        </div>
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-12">
          <input
            type="text"
            value={snap.basicUsername}
            onFocus={(e) =>
              trackFocus(e.currentTarget, (v) => commit((prev) => ({ ...prev, basicUsername: v })))
            }
            onChange={(e) => commit((prev) => ({ ...prev, basicUsername: e.target.value }))}
            placeholder="Username / App gửi (vd: APP_012)"
            className="rounded-lg border border-hairline bg-canvas-card px-2.5 py-1.5 font-mono text-[11.5px] outline-none focus:border-amber-500 sm:col-span-5 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
          />
          <div className="flex items-center gap-1 sm:col-span-7">
            <input
              type={showBasicSecret ? 'text' : 'password'}
              value={snap.basicPassword}
              onFocus={(e) =>
                trackFocus(e.currentTarget, (v) => commit((prev) => ({ ...prev, basicPassword: v })))
              }
              onChange={(e) => commit((prev) => ({ ...prev, basicPassword: e.target.value }))}
              placeholder="Password / Client Secret"
              className="min-w-0 flex-1 rounded-lg border border-hairline bg-canvas-card px-2.5 py-1.5 font-mono text-[11.5px] outline-none focus:border-amber-500 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100"
            />
            <button
              type="button"
              onClick={() => setShowBasicSecret((v) => !v)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-hairline bg-canvas-card text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark-elevated"
              title={showBasicSecret ? 'Ẩn Secret' : 'Hiện Secret'}
            >
              {showBasicSecret ? <EyeOff size={13} /> : <Eye size={13} />}
            </button>
          </div>
        </div>
      </div>
    ) : null

  const renderBodyEditorContent = (hideLabel = false) => (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {!hideLabel && (
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
              Body Params
            </span>
          )}
          {!hideLabel && activeBodyCount > 0 && (
            <span className="rounded bg-sky-500/15 px-1.5 py-0 font-mono text-[10px] font-bold text-sky-700 dark:text-sky-300">
              {activeBodyCount}
            </span>
          )}
          <div className="inline-flex rounded-lg border border-hairline bg-canvas p-0.5 text-[10.5px] dark:border-gray-700 dark:bg-dark">
            {(
              [
                { id: 'none', label: 'Không' },
                { id: 'form', label: 'Form KV' },
                { id: 'json-kv', label: 'JSON KV' },
                { id: 'raw', label: 'Raw' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => handleSwitchBodyMode(m.id)}
                className={cn(
                  'rounded-md px-2 py-0.5 font-semibold transition',
                  snap.bodyMode === m.id
                    ? 'bg-canvas-card text-ink shadow-sm ring-1 ring-hairline/70 dark:bg-dark-elevated dark:text-gray-100 dark:ring-gray-700'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {snap.bodyMode === 'form' && (
          <button
            type="button"
            onClick={() =>
              commit((prev) => ({
                ...prev,
                formBodyRows: [
                  ...prev.formBodyRows,
                  { id: makeParamRowId(), key: '', value: '', enabled: true },
                ],
              }))
            }
            className="inline-flex h-6 items-center gap-1 rounded-md border border-hairline bg-canvas px-2 text-[10.5px] font-semibold text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
          >
            <Plus size={11} /> Thêm Body Param
          </button>
        )}
        {snap.bodyMode === 'json-kv' && (
          <button
            type="button"
            onClick={() =>
              commit((prev) => ({
                ...prev,
                jsonBodyRows: [
                  ...prev.jsonBodyRows,
                  { id: makeParamRowId(), key: '', value: '', valueType: 'string', enabled: true },
                ],
              }))
            }
            className="inline-flex h-6 items-center gap-1 rounded-md border border-hairline bg-canvas px-2 text-[10.5px] font-semibold text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
          >
            <Plus size={11} /> Thêm trường JSON
          </button>
        )}
        {snap.bodyMode === 'raw' && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                const parsed = parseJsonObjectRows(snap.rawBodyText)
                if (!parsed.ok) {
                  toast.error('Body Raw không phải JSON Object ({...}) hợp lệ.')
                  return
                }
                commit((prev) => ({
                  ...prev,
                  bodyMode: 'json-kv',
                  jsonBodyRows: parsed.rows,
                }))
              }}
              className="rounded-md border border-hairline bg-canvas px-2 py-0.5 text-[10px] font-semibold text-ink-body hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
            >
              → JSON KV
            </button>
            <button
              type="button"
              onClick={() => {
                const raw = snap.rawBodyText.trim()
                if (!raw) return
                try {
                  commit((prev) => ({
                    ...prev,
                    rawBodyText: JSON.stringify(JSON.parse(raw), null, 2),
                  }))
                  toast.success('Đã format JSON!')
                } catch {
                  toast.error('Body không phải JSON hợp lệ.')
                }
              }}
              className="rounded-md border border-hairline bg-canvas px-2 py-0.5 text-[10px] font-semibold text-ink-muted hover:text-primary dark:border-gray-700 dark:bg-dark"
            >
              Format JSON
            </button>
          </div>
        )}
      </div>

      {snap.bodyMode === 'none' && !hideLabel && (
        <p className="px-0.5 text-[11px] text-ink-muted">
          Request không gửi Body. Chọn <strong>Form KV</strong> hoặc <strong>JSON KV</strong> nếu cần truyền param trong body.
        </p>
      )}

      {snap.bodyMode === 'form' && (
        <div className="space-y-1">
          {snap.formBodyRows.map((row) => {
            const updateRow = (patch: Partial<KeyValueParamRow>) =>
              commit((prev) => ({
                ...prev,
                formBodyRows: prev.formBodyRows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)),
              }))
            return (
              <div
                key={row.id}
                onContextMenu={(e) => openRowContextMenu(e, 'form', row)}
                className="grid grid-cols-12 items-center gap-1.5"
              >
                <div className="col-span-5 flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={row.enabled}
                    onChange={(e) => updateRow({ enabled: e.target.checked })}
                    className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-sky-600"
                  />
                  <input
                    type="text"
                    value={row.key}
                    onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ key: v }))}
                    onChange={(e) => updateRow({ key: e.target.value })}
                    placeholder="Key (vd: grant_type, audience)"
                    className={cn(
                      'min-w-0 flex-1 rounded-lg border border-hairline bg-canvas-card px-2 py-1 font-mono text-[11.5px] outline-none focus:border-sky-500 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100',
                      !row.enabled && 'opacity-50 line-through',
                    )}
                  />
                </div>
                <div className="col-span-7 flex items-center gap-1">
                  <input
                    type="text"
                    value={row.value}
                    onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ value: v }))}
                    onChange={(e) => updateRow({ value: e.target.value })}
                    placeholder="Value (vd: client_credentials, GDTCK)"
                    className={cn(
                      'min-w-0 flex-1 rounded-lg border border-hairline bg-canvas-card px-2 py-1 font-mono text-[11.5px] outline-none focus:border-sky-500 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100',
                      !row.enabled && 'opacity-50',
                    )}
                  />
                  <button
                    type="button"
                    onClick={() => handleDeleteRow('form', row.id)}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-error/10 hover:text-error"
                    title="Xoá body param"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {snap.bodyMode === 'json-kv' && (
        <div className="space-y-1">
          {snap.jsonBodyRows.map((row) => {
            const updateRow = (patch: Partial<JsonKeyValueRow>) =>
              commit((prev) => ({
                ...prev,
                jsonBodyRows: prev.jsonBodyRows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)),
              }))
            return (
              <div
                key={row.id}
                onContextMenu={(e) => openRowContextMenu(e, 'json', row)}
                className="grid grid-cols-12 items-center gap-1.5"
              >
                <div className="col-span-4 flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={row.enabled}
                    onChange={(e) => updateRow({ enabled: e.target.checked })}
                    className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-sky-600"
                  />
                  <input
                    type="text"
                    value={row.key}
                    onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ key: v }))}
                    onChange={(e) => updateRow({ key: e.target.value })}
                    placeholder="Field key"
                    className={cn(
                      'min-w-0 flex-1 rounded-lg border border-hairline bg-canvas-card px-2 py-1 font-mono text-[11.5px] outline-none focus:border-sky-500 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100',
                      !row.enabled && 'opacity-50 line-through',
                    )}
                  />
                </div>
                <div className="col-span-3">
                  <CustomSelect
                    size="sm"
                    ariaLabel="Kiểu dữ liệu JSON"
                    value={row.valueType}
                    onChange={(v) => {
                      const nextType = v as JsonValueType
                      updateRow({
                        valueType: nextType,
                        value:
                          nextType === 'boolean'
                            ? 'true'
                            : nextType === 'null'
                              ? 'null'
                              : row.value === 'null'
                                ? ''
                                : row.value,
                      })
                    }}
                    options={JSON_TYPE_OPTIONS}
                    className="w-full"
                  />
                </div>
                <div className="col-span-5 flex items-center gap-1">
                  {row.valueType === 'boolean' ? (
                    <div className="min-w-0 flex-1">
                      <CustomSelect
                        size="sm"
                        ariaLabel="Giá trị boolean"
                        value={row.value.toLowerCase() === 'false' ? 'false' : 'true'}
                        onChange={(v) => updateRow({ value: v })}
                        options={[
                          { value: 'true', label: 'true' },
                          { value: 'false', label: 'false' },
                        ]}
                        className="w-full"
                      />
                    </div>
                  ) : row.valueType === 'null' ? (
                    <span className="flex-1 rounded-lg border border-dashed border-hairline bg-canvas px-2 py-1 font-mono text-[11px] italic text-ink-muted dark:border-gray-700 dark:bg-dark">
                      null
                    </span>
                  ) : (
                    <input
                      type="text"
                      value={row.value}
                      onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ value: v }))}
                      onChange={(e) => updateRow({ value: e.target.value })}
                      placeholder={
                        row.valueType === 'number'
                          ? '2026'
                          : row.valueType === 'json'
                            ? '[1,2] hoặc {"a":1}'
                            : 'Giá trị'
                      }
                      className={cn(
                        'min-w-0 flex-1 rounded-lg border border-hairline bg-canvas-card px-2 py-1 font-mono text-[11.5px] outline-none focus:border-sky-500 dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100',
                        !row.enabled && 'opacity-50',
                      )}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteRow('json', row.id)}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-error/10 hover:text-error"
                    title="Xoá trường JSON"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {snap.bodyMode === 'raw' && (
        <textarea
          rows={5}
          value={snap.rawBodyText}
          onFocus={(e) =>
            trackFocus(e.currentTarget, (v) => commit((prev) => ({ ...prev, rawBodyText: v })))
          }
          onChange={(e) => commit((prev) => ({ ...prev, rawBodyText: e.target.value }))}
          placeholder='{"key": "value"}'
          className="w-full rounded-lg border border-hairline bg-[#0d1117] p-2.5 font-mono text-xs text-gray-100 placeholder:text-gray-500 outline-none focus:border-primary dark:border-gray-700"
        />
      )}
    </div>
  )

  const renderHeaderRowsContent = () =>
    snap.headerRows.length === 0 ? (
      <p className="rounded-lg border border-dashed border-hairline/80 px-3 py-3 text-center text-[11px] text-ink-muted dark:border-gray-800">
        Chưa có header tuỳ chỉnh nào.
      </p>
    ) : (
      <div className="space-y-1">
        {snap.headerRows.map((row) => {
          const updateRow = (patch: Partial<KeyValueParamRow>) =>
            commit((prev) => ({
              ...prev,
              headerRows: prev.headerRows.map((r) => (r.id === row.id ? { ...r, ...patch } : r)),
            }))
          return (
            <div
              key={row.id}
              onContextMenu={(e) => openRowContextMenu(e, 'header', row)}
              className="grid grid-cols-12 items-center gap-1.5"
            >
              <div className="col-span-5 flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={row.enabled}
                  onChange={(e) => updateRow({ enabled: e.target.checked })}
                  className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-primary"
                />
                <input
                  type="text"
                  value={row.key}
                  onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ key: v }))}
                  onChange={(e) => updateRow({ key: e.target.value })}
                  placeholder="Header Key"
                  className={cn(
                    'min-w-0 flex-1 rounded-lg border border-hairline bg-canvas-card px-2 py-1 font-mono text-[11.5px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100',
                    !row.enabled && 'opacity-50 line-through',
                  )}
                />
              </div>
              <div className="col-span-7 flex items-center gap-1">
                <input
                  type="text"
                  value={row.value}
                  onFocus={(e) => trackFocus(e.currentTarget, (v) => updateRow({ value: v }))}
                  onChange={(e) => updateRow({ value: e.target.value })}
                  placeholder="Header Value"
                  className={cn(
                    'min-w-0 flex-1 rounded-lg border border-hairline bg-canvas-card px-2 py-1 font-mono text-[11.5px] outline-none focus:border-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-100',
                    !row.enabled && 'opacity-50',
                  )}
                />
                <button
                  type="button"
                  onClick={() => handleDeleteRow('header', row.id)}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-error/10 hover:text-error"
                  title="Xoá header"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          )
        })}
      </div>
    )

  if (layout === 'tabbed') {
    const methodSelectOptions = (['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const).map(
      (m) => ({ value: m, label: m }),
    )
    const tabTriggerCls =
      'relative h-9 rounded-none border-b-2 border-transparent bg-transparent px-2.5 py-0 text-[11.5px] font-semibold text-ink-muted shadow-none transition hover:text-ink data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-ink data-[state=active]:shadow-none dark:hover:text-gray-200 dark:data-[state=active]:text-white'

    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2.5">
        {/* Hero URL Bar (Postman-style) */}
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-stretch">
          <div className="flex min-w-0 flex-1 items-center overflow-hidden rounded-xl border border-hairline bg-canvas focus-within:border-primary/70 dark:border-gray-700 dark:bg-dark">
            <div className="w-[88px] shrink-0 border-r border-hairline/80 dark:border-gray-700/80">
              <CustomSelect
                size="sm"
                ariaLabel="HTTP Method"
                value={snap.method}
                onChange={(v) => commit((prev) => ({ ...prev, method: v as HttpMethod }))}
                options={methodSelectOptions}
                className="w-full [&_button]:h-9 [&_button]:rounded-none [&_button]:border-0 [&_button]:bg-transparent [&_button]:font-mono [&_button]:text-[11.5px] [&_button]:font-bold"
              />
            </div>
            <input
              type="text"
              value={snap.baseUrl}
              onFocus={(e) => trackFocus(e.currentTarget, handleBaseUrlChange)}
              onChange={(e) => handleBaseUrlChange(e.target.value)}
              placeholder="http://service:8080/api/endpoint hoặc dán cURL trực tiếp..."
              className="h-9 min-w-0 flex-1 bg-transparent px-2.5 font-mono text-xs text-ink outline-none placeholder:text-ink-muted/70 dark:text-gray-100"
            />
            {!hidePasteButton && (
              <button
                type="button"
                onClick={() => void handlePasteRawCurl()}
                className="mr-1 inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-hairline bg-canvas-card px-2 text-[10.5px] font-semibold text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200"
                title="Dán nhanh lệnh cURL/wget từ clipboard"
              >
                <ClipboardPaste size={12} />
                <span className="hidden sm:inline">Dán</span>
              </button>
            )}
          </div>
          {urlRightSlot && <div className="flex shrink-0 items-stretch">{urlRightSlot}</div>}
        </div>

        {/* Context strip (Pod pill + Auth quick pill + missing vars banner) */}
        {belowUrlSlot}

        {/* Postman-style Request Tabs */}
        <Tabs
          value={currentTab}
          onValueChange={(v) => setCurrentTab(v as StructuredRequestTab)}
          className="flex min-h-0 flex-1 flex-col"
        >
          <TabsList className="h-9 w-full justify-start gap-0.5 rounded-none border-0 border-b border-hairline/80 bg-transparent p-0 dark:border-gray-800 dark:bg-transparent">
            <TabsTrigger value="params" className={tabTriggerCls}>
              <span>Params</span>
              {activeQueryCount > 0 && (
                <span className="rounded bg-emerald-500/15 px-1.5 py-0 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  {activeQueryCount}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="auth" className={tabTriggerCls}>
              <span>Auth</span>
              {(hasAuthConfigured || snap.basicAuthEnabled) && (
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              )}
            </TabsTrigger>
            <TabsTrigger value="headers" className={tabTriggerCls}>
              <span>Headers</span>
              {activeHeaderCount > 0 && (
                <span className="rounded bg-canvas px-1.5 py-0 font-mono text-[10px] font-bold text-ink-muted ring-1 ring-hairline dark:bg-dark dark:ring-gray-700">
                  {activeHeaderCount}
                </span>
              )}
            </TabsTrigger>
            <TabsTrigger value="body" className={tabTriggerCls}>
              <span>Body</span>
              {snap.bodyMode !== 'none' && (
                <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
              )}
            </TabsTrigger>
            <TabsTrigger value="curl" className={tabTriggerCls}>
              <span>cURL &amp; Tuỳ chọn</span>
              {(snap.hasUnsupportedFlags || snap.insecure || snap.followRedirects) && (
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              )}
            </TabsTrigger>
          </TabsList>

          {snap.hasUnsupportedFlags && currentTab !== 'curl' && currentTab !== 'auth' ? (
            <div className="mt-2.5 space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
              <p className="font-semibold">
                Lệnh có cờ nâng cao chưa hiển thị dạng bảng Key-Value:{' '}
                <code className="font-mono">{snap.unsupportedFlags.join(', ')}</code>
              </p>
              <button
                type="button"
                onClick={() => setCurrentTab('curl')}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-amber-600 px-2.5 text-[11px] font-semibold text-white hover:bg-amber-700"
              >
                <Code2 size={12} /> Mở tab cURL &amp; Tuỳ chọn
              </button>
            </div>
          ) : (
            <>
              <TabsContent value="params" className="mt-2.5 space-y-2">
                {renderQueryRowsContent(true)}
              </TabsContent>

              <TabsContent value="auth" className="mt-2.5 space-y-2.5">
                {authTabSlot}
                {snap.basicAuthEnabled ? (
                  renderBasicAuthCard()
                ) : (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-hairline/80 px-3 py-2 text-[11px] text-ink-muted dark:border-gray-800">
                    <span>Cần xác thực HTTP Basic Auth (<code className="font-mono">-u user:secret</code>)?</span>
                    <button
                      type="button"
                      onClick={() => commit((prev) => ({ ...prev, basicAuthEnabled: true }))}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-hairline bg-canvas px-2 text-[10.5px] font-semibold text-ink-body transition hover:border-amber-500/50 hover:text-amber-700 dark:border-gray-700 dark:bg-dark dark:text-gray-200 dark:hover:text-amber-300"
                    >
                      <KeyRound size={11} /> Bật Basic Auth
                    </button>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="headers" className="mt-2.5 space-y-2">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[11px] text-ink-muted">HTTP Headers tuỳ chỉnh</span>
                  <button
                    type="button"
                    onClick={() =>
                      commit((prev) => ({
                        ...prev,
                        headerRows: [
                          ...prev.headerRows,
                          { id: makeParamRowId(), key: '', value: '', enabled: true },
                        ],
                      }))
                    }
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-hairline bg-canvas px-2 text-[10.5px] font-semibold text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                  >
                    <Plus size={11} /> Thêm Header
                  </button>
                </div>
                {renderHeaderRowsContent()}
              </TabsContent>

              <TabsContent value="body" className="mt-2.5 space-y-2">
                {renderBodyEditorContent(true)}
              </TabsContent>
            </>
          )}

          <TabsContent value="curl" className="mt-2.5 space-y-2.5">
            {rawCurlSlot}
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-hairline/70 bg-canvas/50 px-3 py-2 text-[11px] text-ink-muted dark:border-gray-800 dark:bg-dark/40">
              <div className="flex items-center gap-1.5">
                <Switch
                  id="kv-tab-insecure-switch"
                  checked={snap.insecure}
                  onCheckedChange={(checked) => commit((prev) => ({ ...prev, insecure: checked }))}
                />
                <label htmlFor="kv-tab-insecure-switch" className="cursor-pointer">
                  Bỏ qua lỗi SSL (<code className="font-mono">-k</code>)
                </label>
              </div>
              <div className="flex items-center gap-1.5">
                <Switch
                  id="kv-tab-redirect-switch"
                  checked={snap.followRedirects}
                  onCheckedChange={(checked) => commit((prev) => ({ ...prev, followRedirects: checked }))}
                />
                <label htmlFor="kv-tab-redirect-switch" className="cursor-pointer">
                  Theo dõi Redirect (<code className="font-mono">-L</code>)
                </label>
              </div>
            </div>
            {extraOptionsSlot}
          </TabsContent>
        </Tabs>

        {renderRowContextMenu()}
      </div>
    )
  }

  return (
    <div className="space-y-2.5">
      {/* Row 1: Method + Base URL + Quick Paste cURL */}
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
        <div className="w-full shrink-0 sm:w-[104px]">
          <CustomSelect
            size="sm"
            ariaLabel="HTTP Method"
            value={snap.method}
            onChange={(v) => commit((prev) => ({ ...prev, method: v as HttpMethod }))}
            options={[
              { value: 'GET', label: 'GET' },
              { value: 'POST', label: 'POST' },
              { value: 'PUT', label: 'PUT' },
              { value: 'PATCH', label: 'PATCH' },
              { value: 'DELETE', label: 'DELETE' },
              { value: 'HEAD', label: 'HEAD' },
            ]}
            className="w-full"
          />
        </div>
        <input
          type="text"
          value={snap.baseUrl}
          onFocus={(e) => trackFocus(e.currentTarget, handleBaseUrlChange)}
          onChange={(e) => handleBaseUrlChange(e.target.value)}
          placeholder="http://service:8080/api/endpoint hoặc {{QLDTXDCB_K8S_URL_SIT}}/path"
          className="min-h-[34px] min-w-0 flex-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1 font-mono text-xs outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
        />
        <button
          type="button"
          onClick={() => void handlePasteRawCurl()}
          className="inline-flex h-[34px] shrink-0 items-center justify-center gap-1 rounded-lg border border-hairline bg-canvas px-2.5 text-[11px] font-semibold text-ink-body transition hover:border-primary/50 hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
          title="Dán nhanh lệnh cURL/wget hoặc URL có ?param=value từ clipboard để tự tách Key-Value"
        >
          <ClipboardPaste size={12} />
          <span>Dán cURL</span>
        </button>
      </div>

      {/* Section A: Query Params (?key=value) */}
      <div className="space-y-1.5 rounded-xl border border-hairline/80 bg-canvas/60 p-2.5 dark:border-gray-800 dark:bg-dark/50">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted">
              Query Params
            </span>
            <span className="rounded bg-emerald-500/15 px-1.5 py-0 font-mono text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
              {activeQueryCount}
            </span>
            <span className="hidden text-[10px] text-ink-muted sm:inline">(trên URL ?key=value)</span>
          </div>
          <div className="flex items-center gap-1.5">
            {!snap.basicAuthEnabled && (
              <button
                type="button"
                onClick={() => commit((prev) => ({ ...prev, basicAuthEnabled: true }))}
                className="inline-flex h-6 items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 text-[10px] font-semibold text-amber-800 hover:bg-amber-500 hover:text-white dark:text-amber-200"
              >
                <KeyRound size={10} /> + Basic Auth (-u)
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                commit((prev) => ({
                  ...prev,
                  queryRows: [
                    ...prev.queryRows,
                    { id: makeParamRowId(), key: '', value: '', enabled: true },
                  ],
                }))
              }
              className="inline-flex h-6 items-center gap-1 rounded-md bg-primary/15 px-2 text-[10.5px] font-semibold text-primary hover:bg-primary hover:text-white"
            >
              <Plus size={11} /> Thêm Param
            </button>
          </div>
        </div>
        {renderQueryRowsContent(false)}
      </div>

      {/* Section B: Basic Auth (-u username:password) */}
      {renderBasicAuthCard()}

      {/* Section C: Body Params (None | Form Key-Value | JSON Key-Value | Raw) */}
      <div className="space-y-1.5 rounded-xl border border-hairline/80 bg-canvas/60 p-2.5 dark:border-gray-800 dark:bg-dark/50">
        {renderBodyEditorContent(false)}
      </div>

      {/* Section D: Headers (collapsible) */}
      <div className="rounded-xl border border-hairline/80 bg-canvas/60 dark:border-gray-800 dark:bg-dark/50">
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
          <button
            type="button"
            onClick={() => setHeadersExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted hover:text-ink dark:hover:text-gray-200"
          >
            {headersExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>Headers ({activeHeaderCount})</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setHeadersExpanded(true)
              commit((prev) => ({
                ...prev,
                headerRows: [
                  ...prev.headerRows,
                  { id: makeParamRowId(), key: '', value: '', enabled: true },
                ],
              }))
            }}
            className="inline-flex h-6 items-center gap-1 rounded-md bg-primary/10 px-2 text-[10px] font-semibold text-primary hover:bg-primary hover:text-white"
          >
            <Plus size={11} /> Thêm Header
          </button>
        </div>

        {headersExpanded && (
          <div className="space-y-1 border-t border-hairline/60 p-2.5 dark:border-gray-800">
            {renderHeaderRowsContent()}
          </div>
        )}
      </div>

      {/* Footer: SSL / Redirect Switches & Switch to Raw */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-ink-muted">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1.5">
            <Switch
              id="kv-insecure-switch"
              checked={snap.insecure}
              onCheckedChange={(checked) => commit((prev) => ({ ...prev, insecure: checked }))}
            />
            <label htmlFor="kv-insecure-switch" className="cursor-pointer">
              Bỏ qua lỗi SSL (<code className="font-mono">-k</code>)
            </label>
          </div>
          <div className="flex items-center gap-1.5">
            <Switch
              id="kv-redirect-switch"
              checked={snap.followRedirects}
              onCheckedChange={(checked) => commit((prev) => ({ ...prev, followRedirects: checked }))}
            />
            <label htmlFor="kv-redirect-switch" className="cursor-pointer">
              Theo dõi Redirect (<code className="font-mono">-L</code>)
            </label>
          </div>
        </div>
        <button
          type="button"
          onClick={onSwitchToRawMode}
          className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-primary hover:underline"
        >
          <Code2 size={11} /> Xem / sửa cURL gốc →
        </button>
      </div>

      {renderRowContextMenu()}
    </div>
  )
}

const StructuredHttpParamsEditor = memo(StructuredHttpParamsEditorInner)
export default StructuredHttpParamsEditor
