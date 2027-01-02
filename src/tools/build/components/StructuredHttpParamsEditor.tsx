import { HttpRowMenu } from './HttpRowMenu'
import { HttpQueryEditor } from './HttpQueryEditor'
import { HttpBasicAuth } from './HttpBasicAuth'
import { HttpBodyEditor } from './HttpBodyEditor'
import { HttpHeadersEditor } from './HttpHeadersEditor'
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Code2, KeyRound,
  Plus
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { Switch, Tabs, TabsContent, TabsList, TabsTrigger } from '@/shared/ui'
import {
  buildFormUrlencodedBody,
  buildJsonObjectBody, makeParamRowId,
  parseFormUrlencodedRows,
  parseJsonObjectRows,
  splitUrlAndQueryParams,
  type HttpBodyEditorMode
} from '../httpParamsCodec'
import { hydrateFromCommand, serializeSnapshot, ensureContentTypeHeader } from './httpEditorSnapshot'
import type { HttpMethod, EditorSnapshot } from './httpEditorSnapshot'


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

export type RowContextMenuState = {
  section: 'query' | 'form' | 'json' | 'header'
  rowId: string
  key: string
  value: string
  enabled: boolean
  x: number
  y: number
} | null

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
    <HttpRowMenu
      rowCtxMenu={rowCtxMenu}
      setRowCtxMenu={setRowCtxMenu}
      handleToggleRowEnabled={handleToggleRowEnabled}
      handleDuplicateRow={handleDuplicateRow}
      handleDeleteRow={handleDeleteRow}
    />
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
    <HttpQueryEditor
      compactHeader={compactHeader}
      commit={commit}
      snap={snap}
      openRowContextMenu={openRowContextMenu}
      trackFocus={trackFocus}
      handleDeleteRow={handleDeleteRow}
    />
  )

  const renderBasicAuthCard = () =>
    snap.basicAuthEnabled ? (
      <HttpBasicAuth
        commit={commit}
        snap={snap}
        trackFocus={trackFocus}
        showBasicSecret={showBasicSecret}
        setShowBasicSecret={setShowBasicSecret}
      />
    ) : null

  const renderBodyEditorContent = (hideLabel = false) => (
    <HttpBodyEditor
      hideLabel={hideLabel}
      activeBodyCount={activeBodyCount}
      handleSwitchBodyMode={handleSwitchBodyMode}
      snap={snap}
      commit={commit}
      openRowContextMenu={openRowContextMenu}
      trackFocus={trackFocus}
      handleDeleteRow={handleDeleteRow}
    />
  )

  const renderHeaderRowsContent = () =>
    snap.headerRows.length === 0 ? (
      <p className="rounded-lg border border-dashed border-line px-3 py-3 text-center text-[11px] text-ink-muted">
        Chưa có header tuỳ chỉnh nào.
      </p>
    ) : (
      <HttpHeadersEditor
        snap={snap}
        commit={commit}
        openRowContextMenu={openRowContextMenu}
        trackFocus={trackFocus}
        handleDeleteRow={handleDeleteRow}
      />
    )

  if (layout === 'tabbed') {
    const methodSelectOptions = (['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const).map(
      (m) => ({ value: m, label: m }),
    )
    const tabTriggerCls =
      'relative h-9 rounded-none border-b-2 border-transparent bg-transparent px-2.5 py-0 text-[11.5px] font-semibold text-ink-muted shadow-none transition hover:text-ink data-[state=active]:border-accent data-[state=active]:bg-transparent data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:text-white'

    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2.5">
        {/* Hero URL Bar (Postman-style) */}
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-stretch">
          <div className="flex min-w-0 flex-1 items-center overflow-hidden rounded-xl border border-line bg-ground focus-within:border-accent/70">
            <div className="w-[88px] shrink-0 border-r border-line">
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
              className="h-9 min-w-0 flex-1 bg-transparent px-2.5 font-mono text-xs text-ink outline-none placeholder:text-ink-muted/70"
            />
            {!hidePasteButton && (
              <button
                type="button"
                onClick={() => void handlePasteRawCurl()}
                className="mr-1 inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-line bg-panel px-2 text-[10.5px] font-semibold text-ink-body transition hover:border-accent/50 hover:text-accent-text"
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
          <TabsList className="h-9 w-full justify-start gap-0.5 rounded-none border-0 border-b border-line bg-transparent p-0 dark:bg-transparent">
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
                <span className="rounded bg-ground px-1.5 py-0 font-mono text-[10px] font-bold text-ink-muted ring-1 ring-line dark:ring-gray-700">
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
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-line px-3 py-2 text-[11px] text-ink-muted">
                    <span>Cần xác thực HTTP Basic Auth (<code className="font-mono">-u user:secret</code>)?</span>
                    <button
                      type="button"
                      onClick={() => commit((prev) => ({ ...prev, basicAuthEnabled: true }))}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-ground px-2 text-[10.5px] font-semibold text-ink-body transition hover:border-amber-500/50 hover:text-amber-700 dark:hover:text-amber-300"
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
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-line bg-ground px-2 text-[10.5px] font-semibold text-ink-body transition hover:border-accent/50 hover:text-accent-text"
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
            <div className="flex flex-wrap items-center gap-4 rounded-xl border border-line bg-ground px-3 py-2 text-[11px] text-ink-muted">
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
          className="min-h-[34px] min-w-0 flex-1 rounded-lg border border-line bg-ground px-2.5 py-1 font-mono text-xs outline-none focus:border-accent"
        />
        <button
          type="button"
          onClick={() => void handlePasteRawCurl()}
          className="inline-flex h-[34px] shrink-0 items-center justify-center gap-1 rounded-lg border border-line bg-ground px-2.5 text-[11px] font-semibold text-ink-body transition hover:border-accent/50 hover:text-accent-text"
          title="Dán nhanh lệnh cURL/wget hoặc URL có ?param=value từ clipboard để tự tách Key-Value"
        >
          <ClipboardPaste size={12} />
          <span>Dán cURL</span>
        </button>
      </div>

      {/* Section A: Query Params (?key=value) */}
      <div className="space-y-1.5 rounded-xl border border-line bg-ground p-2.5">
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
              className="inline-flex h-6 items-center gap-1 rounded-md bg-accent/15 px-2 text-[10.5px] font-semibold text-accent-text hover:bg-accent-hover hover:text-white"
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
      <div className="space-y-1.5 rounded-xl border border-line bg-ground p-2.5">
        {renderBodyEditorContent(false)}
      </div>

      {/* Section D: Headers (collapsible) */}
      <div className="rounded-xl border border-line bg-ground">
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
          <button
            type="button"
            onClick={() => setHeadersExpanded((v) => !v)}
            className="inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider text-ink-muted hover:text-ink"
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
            className="inline-flex h-6 items-center gap-1 rounded-md bg-accent/10 px-2 text-[10px] font-semibold text-accent-text hover:bg-accent-hover hover:text-white"
          >
            <Plus size={11} /> Thêm Header
          </button>
        </div>

        {headersExpanded && (
          <div className="space-y-1 border-t border-line p-2.5">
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
          className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-accent-text hover:underline"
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
