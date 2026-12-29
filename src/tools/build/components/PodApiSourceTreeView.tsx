import { memo, useEffect, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  Filter,
  Folder,
  FolderOpen,
  MoreHorizontal,
  Pin,
  Play,
  Plus,
  Terminal,
  Trash2,
} from 'lucide-react'
import { FloatingPopover } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import type { CloudApiTokenPreset, CloudShellCommand } from '../buildApiClient'
import { extractCurlMethod } from '../curlParser'
import {
  extractShortEndpointPath,
  formatShortTokenPresetLabel,
  isTokenEndpointCommand,
} from '../podApiTokenLinks'
import type {
  PodApiSourceSection,
  PodApiTreeMode,
  PodApiTreeSourceNode,
} from '@/tools/pod-api/podApiSourceTree'

const METHOD_BADGE: Record<string, string> = {
  GET: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  POST: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  PUT: 'bg-amber-500/15 text-amber-800 dark:text-amber-200',
  PATCH: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  DELETE: 'bg-red-500/15 text-red-700 dark:text-red-300',
  HEAD: 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
}

function getStatusClass(status: string): string {
  const s = (status || '').trim()
  if (/^2\d\d/.test(s)) return 'text-emerald-600 dark:text-emerald-400'
  if (/^3\d\d/.test(s)) return 'text-sky-600 dark:text-sky-400'
  if (/^[45]\d\d/.test(s)) return 'text-red-500 dark:text-red-400'
  if (/^exit\s+0$/i.test(s)) return 'text-emerald-600 dark:text-emerald-400'
  if (/^exit\s+/i.test(s)) return 'text-red-500 dark:text-red-400'
  return 'text-ink-muted'
}

const SECTION_LABEL: Record<PodApiSourceSection, string> = {
  'cdt-src': 'Dự án CDT (Source)',
  'shared-src': 'Service tích hợp & Platform',
  'custom-src': 'Nhóm tuỳ chỉnh',
}

export interface PodApiSourceTreeViewProps {
  nodes: Array<PodApiTreeSourceNode<CloudShellCommand>>
  treeMode: PodApiTreeMode
  selectedId: string | null
  running: boolean
  autoExpandAll: boolean
  expandAllCtrl: { epoch: number; open: boolean }
  tokenPresetMap: Map<string, CloudApiTokenPreset>
  tokenFilter: string
  effectiveEnvFilter: 'ALL' | 'sit' | 'uat'
  currentUserId: string
  isAdmin: boolean
  onSelectCommand: (cmd: CloudShellCommand) => void
  onRunCommand: (cmd: CloudShellCommand) => void
  onDuplicateCommand: (cmd: CloudShellCommand) => void
  onTogglePin: (cmd: CloudShellCommand) => void
  onDeleteCommand: (cmd: CloudShellCommand) => void
  onFilterByPresetId: (presetId: string) => void
  onCreateInSource?: (defaultGroupTag: string, sourceLabel: string) => void
  onRenameCommand?: (cmd: CloudShellCommand) => void
  onCopyExternalCommand?: (cmd: CloudShellCommand, format: 'curl' | 'wget') => void
}

type TreeContextMenuState =
  | { kind: 'command'; cmd: CloudShellCommand; x: number; y: number }
  | { kind: 'folder'; node: PodApiTreeSourceNode<CloudShellCommand>; x: number; y: number }
  | null

function PodApiSourceTreeViewInner({
  nodes,
  treeMode,
  selectedId,
  running,
  autoExpandAll,
  expandAllCtrl,
  tokenPresetMap,
  tokenFilter,
  effectiveEnvFilter,
  currentUserId,
  isAdmin,
  onSelectCommand,
  onRunCommand,
  onDuplicateCommand,
  onTogglePin,
  onDeleteCommand,
  onFilterByPresetId,
  onCreateInSource,
  onRenameCommand,
  onCopyExternalCommand,
}: PodApiSourceTreeViewProps) {
  const [openSources, setOpenSources] = useState<Record<string, boolean>>({})
  const [openSubFolders, setOpenSubFolders] = useState<Record<string, boolean>>({})
  const [ctxMenu, setCtxMenu] = useState<TreeContextMenuState>(null)

  const canModifyCommand = (cmd: CloudShellCommand) =>
    cmd.scope === 'personal'
      ? cmd.userId === currentUserId
      : cmd.userId === currentUserId || isAdmin

  // Handle explicit Expand All / Collapse All trigger
  useEffect(() => {
    if (expandAllCtrl.epoch === 0) return
    const nextSources: Record<string, boolean> = {}
    const nextSubs: Record<string, boolean> = {}
    for (const node of nodes) {
      nextSources[node.id] = expandAllCtrl.open
      for (const sub of node.subFolders) {
        nextSubs[sub.id] = expandAllCtrl.open
      }
    }
    setOpenSources(nextSources)
    setOpenSubFolders(nextSubs)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expandAllCtrl.epoch, expandAllCtrl.open])

  // Auto-open the source node and sub-folder containing selectedId
  useEffect(() => {
    if (!selectedId) return
    for (const node of nodes) {
      for (const sub of node.subFolders) {
        if (sub.items.some((leaf) => leaf.command.id === selectedId)) {
          setOpenSources((prev) => (prev[node.id] ? prev : { ...prev, [node.id]: true }))
          setOpenSubFolders((prev) => (prev[sub.id] ? prev : { ...prev, [sub.id]: true }))
          return
        }
      }
    }
  }, [nodes, selectedId])

  const renderLeaf = (cmd: CloudShellCommand, cleanTitle: string) => {
    const method = cmd.kind === 'curl' ? extractCurlMethod(cmd.command) : 'SH'
    const isSelected = selectedId === cmd.id
    const canEditItem =
      cmd.scope === 'personal'
        ? cmd.userId === currentUserId
        : cmd.userId === currentUserId || isAdmin
    const isTokEndpoint = cmd.kind === 'curl' && isTokenEndpointCommand(cmd)
    const linkedPreset =
      cmd.kind === 'curl' && cmd.meta?.tokenPresetId
        ? tokenPresetMap.get(cmd.meta.tokenPresetId) ?? null
        : null
    const endpointPath = extractShortEndpointPath(cmd.command)

    return (
      <div
        key={cmd.id}
        onClick={() => onSelectCommand(cmd)}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setCtxMenu({ kind: 'command', cmd, x: e.clientX, y: e.clientY })
        }}
        className={cn(
          'group/leaf flex cursor-pointer flex-col gap-0.5 rounded-lg border px-2 py-1.5 transition',
          isSelected
            ? 'border-primary/70 bg-primary/10 dark:bg-primary/15'
            : 'border-transparent hover:border-hairline hover:bg-canvas dark:hover:border-gray-800 dark:hover:bg-dark',
        )}
      >
        <div className="flex items-start justify-between gap-1">
          <div className="flex min-w-0 flex-1 items-start gap-1.5">
            <span
              className={cn(
                'mt-0.5 w-[38px] shrink-0 rounded px-1 py-0 text-center font-mono text-[8.5px] font-bold uppercase leading-[14px]',
                cmd.kind === 'curl'
                  ? METHOD_BADGE[method] || METHOD_BADGE.GET
                  : 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
              )}
            >
              {method}
            </span>
            <span
              className={cn(
                'min-w-0 flex-1 break-words text-[12px] font-medium leading-snug text-ink dark:text-gray-100',
                isSelected && 'font-semibold text-primary dark:text-primary',
                !isSelected && 'line-clamp-2',
              )}
              title={cmd.name}
            >
              {cleanTitle}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              disabled={running}
              onClick={(e) => {
                e.stopPropagation()
                onSelectCommand(cmd)
                onRunCommand(cmd)
              }}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-emerald-600 opacity-75 hover:bg-emerald-500/15 hover:opacity-100 disabled:opacity-40"
              title="Chạy ngay"
            >
              <Play size={11} />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                const rect = e.currentTarget.getBoundingClientRect()
                setCtxMenu({ kind: 'command', cmd, x: rect.left, y: rect.bottom })
              }}
              className={cn(
                'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-canvas-card hover:text-ink dark:hover:bg-dark-elevated dark:hover:text-gray-100',
                isSelected ? 'opacity-100' : 'opacity-0 group-hover/leaf:opacity-100',
              )}
              title="Thao tác khác (chuột phải)"
              aria-label="Thao tác khác"
            >
              <MoreHorizontal size={12} />
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-1.5 pl-[44px] text-[9.5px] text-ink-muted">
          <span
            className="min-w-0 flex-1 truncate font-mono text-ink-muted/80"
            title={endpointPath || cmd.name}
          >
            {endpointPath || ''}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            {cmd.meta?.targetMode === 'pod' && effectiveEnvFilter === 'ALL' && cmd.meta.podTarget?.envId && (
              <span className="rounded bg-sky-500/15 px-1 font-mono text-[8.5px] font-bold uppercase text-sky-700 dark:text-sky-300">
                {cmd.meta.podTarget.envId}
              </span>
            )}
            {isTokEndpoint ? (
              <span className="rounded border border-amber-500/35 bg-amber-500/15 px-1 font-semibold text-amber-800 dark:text-amber-200">
                🔑 Token
              </span>
            ) : linkedPreset ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  onFilterByPresetId(linkedPreset.id)
                }}
                className={cn(
                  'max-w-[115px] truncate rounded border px-1 font-semibold transition',
                  tokenFilter === linkedPreset.id
                    ? 'border-amber-500 bg-amber-500 text-white'
                    : 'border-amber-500/25 bg-amber-500/10 text-amber-800 hover:bg-amber-500 hover:text-white dark:text-amber-200',
                )}
                title={`${linkedPreset.name} (${linkedPreset.senderApp} → ${linkedPreset.receiverApp}) — Bấm để lọc`}
              >
                🔑 {formatShortTokenPresetLabel(linkedPreset)}
              </button>
            ) : null}
            {cmd.isPinned && (
              <Pin size={9} className="shrink-0 text-primary" />
            )}
            {cmd.lastStatus && (
              <span className={cn('font-mono font-semibold', getStatusClass(cmd.lastStatus))}>
                {cmd.lastStatus}
              </span>
            )}
            {!canEditItem && isSelected && (
              <span className="text-[8.5px] text-amber-600/90 dark:text-amber-300/90" title="Lệnh dùng chung (chỉ xem)">
                RO
              </span>
            )}
          </div>
        </div>
      </div>
    )
  }

  let prevSection: PodApiSourceSection | null = null

  return (
    <div className="space-y-1">
      {nodes.map((node) => {
        const showSectionHeader = treeMode === 'source' && node.section !== prevSection
        prevSection = node.section

        const isNodeOpen = autoExpandAll || Boolean(openSources[node.id])
        const folderColorClass =
          node.badgeKind === 'fe'
            ? 'text-purple-500 dark:text-purple-400'
            : node.badgeKind === 'be'
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-sky-600 dark:text-sky-400'

        const skipSubFolderLevel = node.subFolders.length === 1

        return (
          <div key={node.id} className="space-y-0.5">
            {showSectionHeader && (
              <div className="px-1.5 pb-0.5 pt-2 text-[9.5px] font-bold uppercase tracking-wider text-ink-muted/80 first:pt-0.5">
                {SECTION_LABEL[node.section]}
              </div>
            )}

            <div
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                setCtxMenu({ kind: 'folder', node, x: e.clientX, y: e.clientY })
              }}
              className="group/node flex items-center gap-1 rounded-lg border border-transparent px-1.5 py-1.5 transition hover:border-hairline hover:bg-canvas dark:hover:border-gray-800 dark:hover:bg-dark"
            >
              <button
                type="button"
                onClick={() =>
                  setOpenSources((prev) => ({ ...prev, [node.id]: !isNodeOpen }))
                }
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                {isNodeOpen ? (
                  <ChevronDown size={13} className="shrink-0 text-ink-muted" />
                ) : (
                  <ChevronRight size={13} className="shrink-0 text-ink-muted" />
                )}
                {isNodeOpen ? (
                  <FolderOpen size={14} className={cn('shrink-0', folderColorClass)} />
                ) : (
                  <Folder size={14} className={cn('shrink-0', folderColorClass)} />
                )}
                <span className="shrink-0 font-mono text-[12px] font-bold text-ink dark:text-gray-100">
                  {node.label}
                </span>
                <span className="min-w-0 flex-1 truncate text-[10.5px] text-ink-muted">
                  {node.subtitle}
                </span>
              </button>

              {onCreateInSource && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    onCreateInSource(node.defaultGroupTag, node.label)
                  }}
                  className="hidden h-5 w-5 shrink-0 items-center justify-center rounded text-ink-muted hover:bg-primary/15 hover:text-primary group-hover/node:inline-flex"
                  title={`Tạo API mới trong ${node.label}`}
                >
                  <Plus size={12} />
                </button>
              )}

              <span className="shrink-0 rounded-full bg-canvas-card px-1.5 py-0 font-mono text-[10px] font-semibold text-ink-muted dark:bg-dark-elevated">
                {node.totalCount}
              </span>
            </div>

            {isNodeOpen && (
              <div className="ml-3 space-y-0.5 border-l border-hairline/80 pl-1.5 dark:border-gray-800">
                {skipSubFolderLevel
                  ? node.subFolders[0].items.map((leaf) =>
                      renderLeaf(leaf.command, leaf.cleanTitle),
                    )
                  : node.subFolders.map((sub) => {
                      const isSubOpen = autoExpandAll || Boolean(openSubFolders[sub.id])
                      return (
                        <div key={sub.id} className="space-y-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              setOpenSubFolders((prev) => ({
                                ...prev,
                                [sub.id]: !isSubOpen,
                              }))
                            }
                            className="flex w-full items-center justify-between gap-1.5 rounded-md px-1.5 py-1 text-left transition hover:bg-canvas dark:hover:bg-dark"
                          >
                            <span className="flex min-w-0 items-center gap-1 text-[11px] font-semibold text-ink-body dark:text-gray-300">
                              {isSubOpen ? (
                                <ChevronDown size={12} className="shrink-0 text-ink-muted" />
                              ) : (
                                <ChevronRight size={12} className="shrink-0 text-ink-muted" />
                              )}
                              <span className="truncate">{sub.label}</span>
                            </span>
                            <span className="shrink-0 font-mono text-[9.5px] text-ink-muted">
                              {sub.items.length}
                            </span>
                          </button>

                          {isSubOpen && (
                            <div className="ml-2.5 space-y-0.5 border-l border-hairline/60 pl-1.5 dark:border-gray-800/80">
                              {sub.items.map((leaf) =>
                                renderLeaf(leaf.command, leaf.cleanTitle),
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
              </div>
            )}
          </div>
        )
      })}

      {/* Shared Right-Click / More Context Menu */}
      <FloatingPopover
        open={Boolean(ctxMenu)}
        onOpenChange={(open) => {
          if (!open) setCtxMenu(null)
        }}
        point={ctxMenu ? { x: ctxMenu.x, y: ctxMenu.y } : null}
        className="w-56 select-none p-1.5"
        modal={false}
      >
        {ctxMenu?.kind === 'command' && (() => {
          const cmd = ctxMenu.cmd
          const canEdit = canModifyCommand(cmd)
          const method = cmd.kind === 'curl' ? extractCurlMethod(cmd.command) : 'SH'
          return (
            <div className="flex flex-col gap-0.5 text-xs">
              <div className="flex items-center gap-1.5 border-b border-hairline/70 px-2 pb-1.5 pt-1 dark:border-gray-800">
                <span
                  className={cn(
                    'shrink-0 rounded px-1 py-0 font-mono text-[8.5px] font-bold uppercase',
                    cmd.kind === 'curl'
                      ? METHOD_BADGE[method] || METHOD_BADGE.GET
                      : 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
                  )}
                >
                  {method}
                </span>
                <span className="min-w-0 truncate text-[11px] font-semibold text-ink-muted" title={cmd.name}>
                  {cmd.name}
                </span>
              </div>

              <button
                type="button"
                disabled={running}
                onClick={() => {
                  setCtxMenu(null)
                  onSelectCommand(cmd)
                  onRunCommand(cmd)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink disabled:opacity-45 dark:text-gray-200 dark:hover:bg-dark"
              >
                <Play size={13} className="text-emerald-500" />
                <span>Chạy ngay</span>
              </button>

              {onCopyExternalCommand && cmd.kind === 'curl' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCtxMenu(null)
                      onCopyExternalCommand(cmd, 'curl')
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                  >
                    <Copy size={13} className="text-ink-muted" />
                    <span>Copy cURL</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCtxMenu(null)
                      onCopyExternalCommand(cmd, 'wget')
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                  >
                    <Terminal size={13} className="text-ink-muted" />
                    <span>Copy wget</span>
                  </button>
                </>
              )}

              <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800" />

              {canEdit && onRenameCommand && (
                <button
                  type="button"
                  onClick={() => {
                    setCtxMenu(null)
                    onRenameCommand(cmd)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                >
                  <Edit3 size={13} className="text-ink-muted" />
                  <span>Đổi tên...</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null)
                  onDuplicateCommand(cmd)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <Copy size={13} className="text-ink-muted" />
                <span>Nhân bản vào Cá nhân</span>
              </button>

              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    setCtxMenu(null)
                    onTogglePin(cmd)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                >
                  <Pin size={13} className={cmd.isPinned ? 'text-primary' : 'text-ink-muted'} />
                  <span>{cmd.isPinned ? 'Bỏ ghim' : 'Ghim lên đầu'}</span>
                </button>
              )}

              {cmd.meta?.tokenPresetId && (
                <button
                  type="button"
                  onClick={() => {
                    const pid = cmd.meta!.tokenPresetId!
                    setCtxMenu(null)
                    onFilterByPresetId(pid)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                >
                  <Filter size={13} className="text-amber-500" />
                  <span>Lọc API chung Token</span>
                </button>
              )}

              <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800" />

              {canEdit ? (
                <button
                  type="button"
                  onClick={() => {
                    setCtxMenu(null)
                    onDeleteCommand(cmd)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400"
                >
                  <Trash2 size={13} />
                  <span>Xoá lệnh...</span>
                </button>
              ) : (
                <p className="px-2.5 py-1 text-[10.5px] italic text-ink-muted">
                  Chỉ tác giả / Admin mới xoá được
                </p>
              )}
            </div>
          )
        })()}

        {ctxMenu?.kind === 'folder' && (() => {
          const node = ctxMenu.node
          const isOpen = autoExpandAll || Boolean(openSources[node.id])
          const allSubsOpen =
            node.subFolders.length > 1 &&
            node.subFolders.every((sub) => autoExpandAll || Boolean(openSubFolders[sub.id]))
          return (
            <div className="flex flex-col gap-0.5 text-xs">
              <div className="flex items-center gap-1.5 border-b border-hairline/70 px-2 pb-1.5 pt-1 dark:border-gray-800">
                <Folder size={12} className="shrink-0 text-sky-500" />
                <span className="min-w-0 truncate font-mono text-[11px] font-bold text-ink dark:text-gray-100">
                  {node.label}
                </span>
              </div>

              {onCreateInSource && (
                <button
                  type="button"
                  onClick={() => {
                    setCtxMenu(null)
                    onCreateInSource(node.defaultGroupTag, node.label)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                >
                  <Plus size={13} className="text-primary" />
                  <span>Tạo API mới trong {node.label}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setCtxMenu(null)
                  setOpenSources((prev) => ({ ...prev, [node.id]: !isOpen }))
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                {isOpen ? (
                  <ChevronRight size={13} className="text-ink-muted" />
                ) : (
                  <ChevronDown size={13} className="text-ink-muted" />
                )}
                <span>{isOpen ? 'Thu gọn thư mục' : 'Mở thư mục'}</span>
              </button>

              {node.subFolders.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setCtxMenu(null)
                    setOpenSources((prev) => ({ ...prev, [node.id]: !allSubsOpen }))
                    setOpenSubFolders((prev) => {
                      const next = { ...prev }
                      for (const sub of node.subFolders) {
                        next[sub.id] = !allSubsOpen
                      }
                      return next
                    })
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                >
                  <FolderOpen size={13} className="text-ink-muted" />
                  <span>{allSubsOpen ? 'Thu gọn thư mục con' : 'Mở hết thư mục con'}</span>
                </button>
              )}
            </div>
          )
        })()}
      </FloatingPopover>
    </div>
  )
}

const PodApiSourceTreeView = memo(PodApiSourceTreeViewInner)
export default PodApiSourceTreeView
