import { type CSSProperties, type Dispatch, type PointerEvent as ReactPointerEvent, type SetStateAction } from 'react'
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Link2,
  Pin,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react'
import CustomSelect, { type SelectOption } from '@/shared/components/CustomSelect'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { cn } from '@/shared/utils/cn'
import type { CloudApiTokenPreset, CloudShellCommand } from '@/tools/build/buildApiClient'
import { extractCurlMethod } from '@/tools/build/curlParser'
import {
  formatShortTokenPresetLabel,
  isTokenEndpointCommand,
} from '@/tools/build/podApiTokenLinks'
import PodApiSourceTreeView from './PodApiSourceTreeView'
import type { PodApiTreeSourceNode, PodApiTreeMode } from '@/tools/pod-api/podApiSourceTree'

const METHOD_BADGE: Record<string, string> = {
  GET: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  POST: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  PUT: 'bg-amber-500/15 text-amber-800 dark:text-amber-200',
  PATCH: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  DELETE: 'bg-red-500/15 text-red-700 dark:text-red-300',
  HEAD: 'bg-subtle text-ink-muted',
}

export interface SidebarQuickTemplate {
  label: string
  name: string
  groupTag: string
  kind: 'curl' | 'shell'
  command: string
}

export interface ShellCommandSidebarProps {
  mode: 'all' | 'shell-only' | 'api-only'
  sidebarWidth: number
  mobilePane: 'library' | 'editor'
  scopeFilter: 'personal' | 'shared'
  setScopeFilter: (next: 'personal' | 'shared') => void
  personalCount: number
  sharedCount: number
  handleNewDraft: (presetGroupTag?: string, sourceLabel?: string) => void
  controlledEnvFilter?: 'ALL' | 'sit' | 'uat'
  sitCount: number
  uatCount: number
  scopeCommands: CloudShellCommand[]
  envFilter: 'ALL' | 'sit' | 'uat'
  setEnvFilter: (next: 'ALL' | 'sit' | 'uat') => void
  search: string
  setSearch: (val: string) => void
  filterPopoverOpen: boolean
  setFilterPopoverOpen: (open: boolean) => void
  tokenFilter: string
  setTokenFilter: (val: string) => void
  treeMode: PodApiTreeMode
  setTreeMode: (mode: PodApiTreeMode) => void
  groupFilter: string
  setGroupFilter: (val: string) => void
  tokenFilterOptions: SelectOption[]
  treeExpandCtrl: { epoch: number; open: boolean }
  setTreeExpandCtrl: Dispatch<SetStateAction<{ epoch: number; open: boolean }>>
  availableGroups: string[]
  envFilteredCommands: CloudShellCommand[]
  groupCounts: Map<string, number>
  tokenPresetMap: Map<string, CloudApiTokenPreset>
  visibleQuickTemplates: SidebarQuickTemplate[]
  handleApplyTemplate: (tpl: SidebarQuickTemplate) => void
  filteredList: CloudShellCommand[]
  treeNodes: PodApiTreeSourceNode<CloudShellCommand>[]
  selectedId: string | null
  running: boolean
  effectiveEnvFilter: 'ALL' | 'sit' | 'uat'
  currentUserId: string
  isAdmin: boolean
  loadCommandIntoEditor: (cmd: CloudShellCommand) => void
  handleExecute: (targetCmd?: CloudShellCommand) => Promise<void>
  handleDuplicateCommand: (cmd: CloudShellCommand) => void
  handleTogglePin: (cmd: CloudShellCommand) => Promise<void>
  handleDelete: (cmd: CloudShellCommand) => Promise<void>
  handleFilterByPresetId: (presetId: string) => void
  handleRenameCommand: (cmd: CloudShellCommand) => Promise<void>
  handleCopyExternalCommand: (format: 'curl' | 'wget', targetCmd?: CloudShellCommand) => Promise<void>
  setCardCtxMenu: (menu: { cmd: CloudShellCommand; x: number; y: number } | null) => void
  getStatusClass: (status: string) => string
  handleStartSidebarResize: (e: ReactPointerEvent<HTMLDivElement>) => void
}

export default function ShellCommandSidebar({
  mode,
  sidebarWidth,
  mobilePane,
  scopeFilter,
  setScopeFilter,
  personalCount,
  sharedCount,
  handleNewDraft,
  controlledEnvFilter,
  sitCount,
  uatCount,
  scopeCommands,
  envFilter,
  setEnvFilter,
  search,
  setSearch,
  filterPopoverOpen,
  setFilterPopoverOpen,
  tokenFilter,
  setTokenFilter,
  treeMode,
  setTreeMode,
  groupFilter,
  setGroupFilter,
  tokenFilterOptions,
  treeExpandCtrl,
  setTreeExpandCtrl,
  availableGroups,
  envFilteredCommands,
  groupCounts,
  tokenPresetMap,
  visibleQuickTemplates,
  handleApplyTemplate,
  filteredList,
  treeNodes,
  selectedId,
  running,
  effectiveEnvFilter,
  currentUserId,
  isAdmin,
  loadCommandIntoEditor,
  handleExecute,
  handleDuplicateCommand,
  handleTogglePin,
  handleDelete,
  handleFilterByPresetId,
  handleRenameCommand,
  handleCopyExternalCommand,
  setCardCtxMenu,
  getStatusClass,
  handleStartSidebarResize,
}: ShellCommandSidebarProps) {
  return (
    <>
      <aside
        style={mode === 'api-only' ? ({ '--pod-sidebar-w': `${sidebarWidth}px` } as CSSProperties) : undefined}
        className={cn(
          'min-w-0 flex-col gap-2 rounded-2xl border border-line bg-panel p-2.5 shadow-sm',
          mode === 'api-only'
            ? 'lg:h-full lg:min-h-0 lg:w-[var(--pod-sidebar-w)] lg:shrink-0'
            : 'p-3 lg:col-span-4 xl:col-span-3',
          mobilePane === 'library' ? 'flex' : 'hidden lg:flex',
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex min-w-0 rounded-lg border border-line bg-ground p-0.5">
            <button
              type="button"
              onClick={() => {
                setScopeFilter('personal')
                useUserPrefsStore.getState().patchPrefs('podApi', { scopeFilter: 'personal' })
              }}
              className={cn(
                'inline-flex min-h-[34px] items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition sm:min-h-0 sm:py-1',
                scopeFilter === 'personal'
                  ? 'bg-panel text-ink shadow-sm ring-1 ring-line'
                  : 'text-ink-muted hover:text-ink',
              )}
            >
              <User size={12} /> Cá nhân ({personalCount})
            </button>
            <button
              type="button"
              onClick={() => {
                setScopeFilter('shared')
                useUserPrefsStore.getState().patchPrefs('podApi', { scopeFilter: 'shared' })
              }}
              className={cn(
                'inline-flex min-h-[34px] items-center gap-1 rounded-md px-2 text-[11px] font-semibold transition sm:min-h-0 sm:py-1',
                scopeFilter === 'shared'
                  ? 'bg-panel text-ink shadow-sm ring-1 ring-line'
                  : 'text-ink-muted hover:text-ink',
              )}
            >
              <Users size={12} /> Chung ({sharedCount})
            </button>
          </div>
          <button
            type="button"
            onClick={() => handleNewDraft()}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-line bg-ground px-2.5 text-[11px] font-semibold text-ink transition hover:border-accent/50 hover:text-accent-text sm:h-8 sm:min-h-0"
            title="Tạo lệnh API mới"
          >
            <Plus size={12} /> Mới
          </button>
        </div>

        {mode === 'api-only' && controlledEnvFilter === undefined && (sitCount > 0 || uatCount > 0) && (
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-ground p-0.5">
            {(
              [
                { id: 'sit', label: `SIT (${sitCount})`, activeClass: 'bg-emerald-600 text-white shadow-sm' },
                { id: 'uat', label: `UAT (${uatCount})`, activeClass: 'bg-purple-600 text-white shadow-sm' },
                { id: 'ALL', label: `Tất cả (${scopeCommands.length})`, activeClass: 'bg-accent text-white shadow-sm' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setEnvFilter(opt.id)
                  useUserPrefsStore.getState().patchPrefs('podApi', { envFilter: opt.id })
                }}
                className={cn(
                  'inline-flex min-h-[30px] items-center justify-center rounded-lg px-2 text-[10px] font-bold transition',
                  envFilter === opt.id ? opt.activeClass : 'text-ink-muted hover:text-ink',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}

        {mode === 'api-only' ? (
          <div className="flex items-center gap-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 py-1.5">
              <Search size={13} className="shrink-0 text-ink-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tên, lệnh, nhóm..."
                className="min-w-0 flex-1 bg-transparent text-xs outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="text-ink-muted hover:text-ink"
                  title="Xoá tìm kiếm"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <Popover open={filterPopoverOpen} onOpenChange={setFilterPopoverOpen} modal={false}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    'relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border bg-ground text-ink-muted transition hover:border-accent/50 hover:text-accent-text',
                    tokenFilter !== 'ALL' || treeMode === 'caller'
                      ? 'border-amber-500/50 text-amber-600 dark:text-amber-300'
                      : 'border-line',
                  )}
                  title="Bộ lọc cây & Token liên kết"
                  aria-label="Bộ lọc cây & Token liên kết"
                >
                  <SlidersHorizontal size={13} />
                  {(tokenFilter !== 'ALL' || treeMode === 'caller') && (
                    <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72 space-y-3 p-3">
                <div className="space-y-1.5">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Nhóm cây thư mục
                  </span>
                  <div className="grid grid-cols-2 rounded-lg border border-line bg-ground p-0.5 text-[11px]">
                    {(
                      [
                        { id: 'source', label: 'Theo Source' },
                        { id: 'caller', label: 'Theo App gọi' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setTreeMode(opt.id)
                          setGroupFilter('ALL')
                          try {
                            window.localStorage.setItem('tool-note:pod-api-tree-mode', opt.id)
                          } catch {
                            // ignore storage errors
                          }
                        }}
                        className={cn(
                          'rounded-md px-2 py-1 font-semibold transition',
                          treeMode === opt.id
                            ? 'bg-panel text-ink shadow-sm ring-1 ring-line'
                            : 'text-ink-muted hover:text-ink',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    Lọc theo Token liên kết
                  </span>
                  <CustomSelect
                    size="sm"
                    ariaLabel="Lọc theo Token liên kết"
                    value={tokenFilter}
                    onChange={setTokenFilter}
                    options={tokenFilterOptions}
                    className="w-full min-w-0"
                  />
                </div>

                {(tokenFilter !== 'ALL' || treeMode !== 'source') && (
                  <button
                    type="button"
                    onClick={() => {
                      setTokenFilter('ALL')
                      setTreeMode('source')
                      setGroupFilter('ALL')
                    }}
                    className="inline-flex h-7 w-full items-center justify-center rounded-lg border border-line bg-ground text-[11px] font-semibold text-ink-muted hover:border-accent/50 hover:text-accent-text"
                  >
                    Đặt lại bộ lọc
                  </button>
                )}
              </PopoverContent>
            </Popover>

            <button
              type="button"
              onClick={() =>
                setTreeExpandCtrl((prev) => ({ epoch: prev.epoch + 1, open: !prev.open }))
              }
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-ground text-ink-muted transition hover:border-accent/50 hover:text-accent-text"
              title={treeExpandCtrl.open ? 'Thu gọn tất cả folder' : 'Mở hết tất cả folder'}
              aria-label={treeExpandCtrl.open ? 'Thu gọn tất cả folder' : 'Mở hết tất cả folder'}
            >
              {treeExpandCtrl.open ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-1.5 rounded-lg border border-line bg-ground px-2.5 py-2 sm:py-1.5">
              <Search size={13} className="shrink-0 text-ink-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tên, lệnh, nhóm..."
                className="min-w-0 flex-1 bg-transparent text-xs outline-none"
              />
            </div>
            {availableGroups.length > 0 &&
              (availableGroups.length > 6 ? (
                <CustomSelect
                  size="sm"
                  ariaLabel="Lọc theo nhóm API"
                  value={groupFilter}
                  onChange={setGroupFilter}
                  options={[
                    { value: 'ALL', label: `Tất cả nhóm (${envFilteredCommands.length})` },
                    ...availableGroups.map((g) => ({
                      value: g,
                      label: `${g} (${groupCounts.get(g) ?? 0})`,
                    })),
                  ]}
                  className="w-full"
                />
              ) : (
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setGroupFilter('ALL')}
                    className={cn(
                      'rounded-md px-2 py-0.5 text-[10px] font-semibold transition',
                      groupFilter === 'ALL'
                        ? 'bg-accent text-white'
                        : 'bg-ground text-ink-muted hover:text-ink',
                    )}
                  >
                    Tất cả
                  </button>
                  {availableGroups.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGroupFilter(g)}
                      className={cn(
                        'rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase transition',
                        groupFilter === g
                          ? 'bg-accent text-white'
                          : 'bg-ground text-ink-muted hover:text-ink',
                      )}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              ))}
          </>
        )}

        {mode === 'api-only' && tokenFilter !== 'ALL' && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-900 dark:text-amber-200">
            <span className="truncate font-semibold">
              <Link2 size={10} className="mr-1 inline" />
              {tokenFilter === '__WITH_TOKEN__'
                ? 'Đang lọc API có gắn Token'
                : tokenFilter === '__NO_TOKEN__'
                  ? 'Đang lọc API không Token'
                  : `Đang lọc Token: ${
                      tokenPresetMap.get(tokenFilter)
                        ? formatShortTokenPresetLabel(tokenPresetMap.get(tokenFilter)!)
                        : tokenFilter
                    }`}
            </span>
            <button
              type="button"
              onClick={() => setTokenFilter('ALL')}
              className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 font-semibold hover:bg-amber-500/20"
            >
              <X size={10} /> Bỏ
            </button>
          </div>
        )}

        <div
          className={cn(
            'space-y-1.5 overflow-y-auto pr-0.5',
            mode === 'api-only' ? 'max-h-[60vh] lg:min-h-0 lg:max-h-none lg:flex-1' : 'max-h-[60vh]',
          )}
        >
          {scopeCommands.length === 0 && !search.trim() ? (
            <div className="space-y-3 rounded-xl border border-dashed border-line bg-ground p-3.5">
              <div className="space-y-1 text-xs text-ink-muted">
                <p className="font-semibold text-ink">
                  Ngăn {scopeFilter === 'shared' ? 'Dùng chung' : 'Cá nhân'} chưa có lệnh nào
                </p>
                <p className="text-[11px] leading-relaxed">
                  1. Chọn chế độ <strong>Test API</strong> hoặc <strong>Lệnh Shell</strong>
                  <br />
                  2. Dán lệnh &amp; chèn biến{' '}
                  <code className="rounded bg-accent/10 px-1 text-accent-text">{'{{BIẾN}}'}</code>
                  <br />
                  3. Bấm <strong>Chạy trên PC</strong> hoặc <strong>Lưu lệnh</strong>
                </p>
              </div>
              <div className="space-y-1.5 border-t border-line pt-2.5">
                <p className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-accent-text">
                  <Sparkles size={11} /> Mẫu dùng thử 1-click
                </p>
                <div className="grid grid-cols-1 gap-1.5">
                  {visibleQuickTemplates.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      onClick={() => handleApplyTemplate(tpl)}
                      className="flex min-h-[38px] items-center justify-between gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-left text-[11px] font-semibold text-ink transition hover:border-accent/50 hover:text-accent-text"
                    >
                      <span className="truncate">{tpl.label}</span>
                      <span
                        className={cn(
                          'shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase',
                          tpl.kind === 'curl'
                            ? METHOD_BADGE[extractCurlMethod(tpl.command)] || METHOD_BADGE.GET
                            : 'bg-subtle text-ink-muted',
                        )}
                      >
                        {tpl.kind === 'curl' ? extractCurlMethod(tpl.command) : 'SH'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : filteredList.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line p-5 text-center text-xs text-ink-muted">
              Không tìm thấy lệnh phù hợp bộ lọc.
            </p>
          ) : mode === 'api-only' ? (
            <PodApiSourceTreeView
              nodes={treeNodes}
              treeMode={treeMode}
              selectedId={selectedId}
              running={running}
              autoExpandAll={Boolean(search.trim()) || tokenFilter !== 'ALL'}
              expandAllCtrl={treeExpandCtrl}
              tokenPresetMap={tokenPresetMap}
              tokenFilter={tokenFilter}
              effectiveEnvFilter={effectiveEnvFilter}
              currentUserId={currentUserId}
              isAdmin={isAdmin}
              onSelectCommand={(cmd) => loadCommandIntoEditor(cmd)}
              onRunCommand={(cmd) => {
                loadCommandIntoEditor(cmd)
                void handleExecute(cmd)
              }}
              onDuplicateCommand={handleDuplicateCommand}
              onTogglePin={(cmd) => void handleTogglePin(cmd)}
              onDeleteCommand={(cmd) => void handleDelete(cmd)}
              onFilterByPresetId={handleFilterByPresetId}
              onCreateInSource={(defaultGroupTag, sourceLabel) =>
                handleNewDraft(defaultGroupTag, sourceLabel)
              }
              onRenameCommand={(cmd) => void handleRenameCommand(cmd)}
              onCopyExternalCommand={(cmd, fmt) => void handleCopyExternalCommand(fmt, cmd)}
            />
          ) : (
            filteredList.map((cmd) => {
              const method = cmd.kind === 'curl' ? extractCurlMethod(cmd.command) : 'SH'
              const isSelected = selectedId === cmd.id
              const canEditItem =
                cmd.scope === 'personal'
                  ? cmd.userId === currentUserId
                  : cmd.userId === currentUserId || isAdmin
              let displayName = cmd.name
              if (effectiveEnvFilter !== 'ALL') {
                displayName = displayName.replace(/^\[(SIT|UAT)\]\s*/i, '')
              }
              if (groupFilter !== 'ALL') {
                const escGrp = groupFilter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
                displayName = displayName.replace(new RegExp(`^\\[${escGrp}\\]\\s*`, 'i'), '')
              }
              const isTokEndpoint = cmd.kind === 'curl' && isTokenEndpointCommand(cmd)
              const linkedPreset =
                cmd.kind === 'curl' && cmd.meta?.tokenPresetId
                  ? tokenPresetMap.get(cmd.meta.tokenPresetId) ?? null
                  : null
              return (
                <div
                  key={cmd.id}
                  onClick={() => loadCommandIntoEditor(cmd)}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setCardCtxMenu({ cmd, x: e.clientX, y: e.clientY })
                  }}
                  className={cn(
                    'group/card flex cursor-pointer flex-col gap-1 rounded-xl border p-2.5 transition',
                    isSelected
                      ? 'border-accent bg-accent/5'
                      : 'border-line bg-ground hover:border-accent/40',
                  )}
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="flex min-w-0 flex-1 items-start gap-1.5">
                      <span
                        className={cn(
                          'mt-0.5 shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase',
                          cmd.kind === 'curl'
                            ? METHOD_BADGE[method] || METHOD_BADGE.GET
                            : 'bg-subtle text-ink-muted',
                        )}
                      >
                        {method}
                      </span>
                      <span
                        className={cn(
                          'min-w-0 flex-1 break-words text-[12.5px] font-semibold leading-snug text-ink',
                          !isSelected && 'line-clamp-2',
                        )}
                        title={cmd.name}
                      >
                        {displayName}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={running}
                      onClick={(e) => {
                        e.stopPropagation()
                        loadCommandIntoEditor(cmd)
                        void handleExecute(cmd)
                      }}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-emerald-600 hover:bg-emerald-500/15 disabled:opacity-40"
                      title="Chạy ngay"
                    >
                      <Play size={13} />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5 text-[10px] text-ink-muted">
                    <div className="flex min-w-0 flex-wrap items-center gap-1">
                      {cmd.meta?.targetMode === 'pod' && effectiveEnvFilter === 'ALL' && (
                        <span className="shrink-0 rounded bg-sky-500/15 px-1 py-0 font-mono text-[9px] font-bold uppercase text-sky-700 dark:text-sky-300">
                          POD{cmd.meta.podTarget?.envId ? `·${cmd.meta.podTarget.envId.toUpperCase()}` : ''}
                        </span>
                      )}
                      {groupFilter === 'ALL' && (
                        <span className="shrink-0 rounded bg-panel px-1 py-0 font-semibold text-ink-muted">
                          {cmd.groupTag}
                        </span>
                      )}
                      {isTokEndpoint ? (
                        <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-amber-500/35 bg-amber-500/15 px-1.5 py-0 font-semibold text-amber-800 dark:text-amber-200">
                          🔑 API Cấp Token
                        </span>
                      ) : linkedPreset ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleFilterByPresetId(linkedPreset.id)
                          }}
                          className={cn(
                            'inline-flex max-w-[190px] items-center gap-0.5 truncate rounded border px-1.5 py-0 font-semibold transition',
                            tokenFilter === linkedPreset.id
                              ? 'border-amber-500 bg-amber-500 text-white'
                              : 'border-amber-500/30 bg-amber-500/10 text-amber-800 hover:bg-amber-500 hover:text-white dark:text-amber-200',
                          )}
                          title={`${linkedPreset.name} (${linkedPreset.senderApp} → ${linkedPreset.receiverApp}) — Bấm để lọc các API dùng chung Token này`}
                        >
                          <span className="truncate">🔑 {formatShortTokenPresetLabel(linkedPreset)}</span>
                        </button>
                      ) : null}
                    </div>

                    <div className="ml-auto flex shrink-0 items-center gap-1">
                      {cmd.lastStatus && (
                        <span className={cn('font-mono font-semibold', getStatusClass(cmd.lastStatus))}>
                          {cmd.lastStatus}
                          {cmd.lastDurationMs ? ` · ${cmd.lastDurationMs}ms` : ''}
                        </span>
                      )}
                      <span
                        className={cn(
                          'items-center gap-0.5',
                          isSelected ? 'inline-flex' : 'hidden group-hover/card:inline-flex',
                        )}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleDuplicateCommand(cmd)
                          }}
                          className="inline-flex h-5 w-5 items-center justify-center rounded text-ink-muted hover:bg-accent/10 hover:text-accent-text"
                          title="Nhân bản vào Cá nhân"
                        >
                          <Copy size={11} />
                        </button>
                        {canEditItem && (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                void handleTogglePin(cmd)
                              }}
                              className={cn(
                                'inline-flex h-5 w-5 items-center justify-center rounded hover:text-accent-text',
                                cmd.isPinned ? 'text-accent-text' : 'text-ink-muted',
                              )}
                              title="Ghim"
                            >
                              <Pin size={11} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                void handleDelete(cmd)
                              }}
                              className="inline-flex h-5 w-5 items-center justify-center rounded text-ink-muted hover:text-status-err"
                              title="Xoá"
                            >
                              <Trash2 size={11} />
                            </button>
                          </>
                        )}
                      </span>
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </aside>

      {mode === 'api-only' && (
        <div
          onPointerDown={handleStartSidebarResize}
          title="Kéo để thay đổi độ rộng danh sách API"
          className="hidden w-2.5 shrink-0 cursor-col-resize items-center justify-center transition hover:bg-accent/10 active:bg-accent/20 lg:flex"
        >
          <div className="h-12 w-0.5 rounded-full bg-line dark:bg-gray-700" />
        </div>
      )}
    </>
  )
}
