import type { SharedCtxMenuState } from './PodEnvManagerTab'
import {
  Check,
  Copy, Globe,
  Link2, Lock,
  MoreHorizontal
} from 'lucide-react'
import {
  type CloudSharedEnvItem,
  type CloudShellCommand
} from '@/tools/build/buildApiClient'
import type { LogicalEnvPair } from '@/tools/pod-api/podEnvVariables'

interface Props {
  visiblePairs: LogicalEnvPair<CloudSharedEnvItem>[]
  viewMode: "sit" | "uat" | "compare"
  editingKey: string | null
  renderInlineEditor: (item: CloudSharedEnvItem) => React.JSX.Element
  revealedKeys: Record<string, boolean>
  getRefsForItem: (baseKey: string, envKey: string) => CloudShellCommand[]
  setSharedCtxMenu: React.Dispatch<React.SetStateAction<SharedCtxMenuState | null>>
  handleCopy: (text: string, id: string, label: string) => Promise<void>
  copiedKey: string | null
  setRefsDialog: React.Dispatch<React.SetStateAction<{ varLabel: string; cmds: CloudShellCommand[]; } | null>>
}

export function PodEnvTable({
  visiblePairs,
  viewMode,
  editingKey,
  renderInlineEditor,
  revealedKeys,
  getRefsForItem,
  setSharedCtxMenu,
  handleCopy,
  copiedKey,
  setRefsDialog,
}: Props) {
  return (
    <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
      {visiblePairs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line p-8 text-center text-xs text-ink-muted">
          Không tìm thấy biến Env phù hợp bộ lọc.
        </div>
      ) : viewMode === 'compare' ? (
        <div className="space-y-2">
          <div className="hidden grid-cols-12 gap-2 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted lg:grid">
            <span className="col-span-3">Biến logic</span>
            <span className="col-span-4 inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              SIT
            </span>
            <span className="col-span-4 inline-flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />
              UAT
            </span>
            <span className="col-span-1 text-right">Trạng thái</span>
          </div>
          {visiblePairs.map((pair) => {
            const renderCell = (item: CloudSharedEnvItem | null, envLabel: 'SIT' | 'UAT') => {
              if (!item) {
                return (
                  <span className="italic text-ink-muted/70">Chưa khai báo {envLabel}</span>
                )
              }
              if (editingKey === item.envKey) return renderInlineEditor(item)
              const isRev = Boolean(revealedKeys[item.envKey])
              const refCmds = getRefsForItem(pair.baseKey, item.envKey)
              return (
                <div
                  onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setSharedCtxMenu({
                      item,
                      baseKey: pair.baseKey,
                      refCmds,
                      x: e.clientX,
                      y: e.clientY,
                      align: 'start',
                    })
                  }}
                  className="group/cell flex min-w-0 items-start justify-between gap-1 rounded-lg border border-line bg-panel px-2 py-1.5"
                >
                  <span className="min-w-0 flex-1 break-all font-mono text-[10.5px] text-ink-body">
                    {item.isSecret && !isRev ? '••••••••••••' : item.envValue}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      const rect = e.currentTarget.getBoundingClientRect()
                      setSharedCtxMenu({
                        item,
                        baseKey: pair.baseKey,
                        refCmds,
                        x: rect.right,
                        y: rect.bottom + 4,
                        align: 'end',
                      })
                    }}
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-muted opacity-100 transition hover:bg-ground hover:text-ink lg:opacity-0 lg:group-hover/cell:opacity-100 lg:focus-visible:opacity-100"
                    title="Tuỳ chọn biến"
                    aria-label="Tuỳ chọn biến"
                  >
                    <MoreHorizontal size={12} />
                  </button>
                </div>
              )
            }
            return (
              <div
                key={pair.baseKey}
                className="grid grid-cols-1 gap-2 rounded-xl border border-line bg-ground p-2.5 text-xs lg:grid-cols-12 lg:items-start"
              >
                <div className="min-w-0 lg:col-span-3">
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          `{{${pair.baseKey}}}`,
                          `b-${pair.baseKey}`,
                          `{{${pair.baseKey}}}`,
                        )
                      }
                      className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-accent-text hover:underline"
                      title="Copy biến tự đổi theo SIT/UAT"
                    >
                      <span>{`{{${pair.baseKey}}}`}</span>
                      {copiedKey === `b-${pair.baseKey}` && (
                        <Check size={10} className="text-emerald-500" />
                      )}
                    </button>
                    {pair.isSecret && <Lock size={10} className="text-amber-500" />}
                  </div>
                  <p className="truncate text-[10.5px] text-ink-muted">{pair.friendlyTitle}</p>
                </div>
                <div className="min-w-0 lg:col-span-4">
                  {renderCell(pair.sitItem || pair.commonItem, 'SIT')}
                </div>
                <div className="min-w-0 lg:col-span-4">
                  {renderCell(pair.uatItem || pair.commonItem, 'UAT')}
                </div>
                <div className="flex lg:col-span-1 lg:justify-end">
                  {pair.isSecret ? (
                    <span className="inline-flex items-center gap-1 rounded border border-line bg-panel px-1.5 py-0.5 text-[9.5px] font-medium text-ink-muted">
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                      Secret
                    </span>
                  ) : pair.hasDiff ? (
                    <span className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-800 dark:text-amber-200">
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                      Khác
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded border border-line bg-panel px-1.5 py-0.5 text-[9.5px] font-medium text-ink-muted">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      Giống
                    </span>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        visiblePairs.map((pair) => {
          const item =
            viewMode === 'sit'
              ? pair.sitItem || pair.commonItem
              : pair.uatItem || pair.commonItem
          if (!item) return null
          if (editingKey === item.envKey) {
            return <div key={item.envKey}>{renderInlineEditor(item)}</div>
          }
          const isRev = Boolean(revealedKeys[item.envKey])
          const totalRefCmds = getRefsForItem(pair.baseKey, item.envKey)

          return (
            <div
              key={item.envKey}
              onContextMenu={(e) => {
                e.preventDefault()
                e.stopPropagation()
                setSharedCtxMenu({
                  item,
                  baseKey: pair.baseKey,
                  refCmds: totalRefCmds,
                  x: e.clientX,
                  y: e.clientY,
                  align: 'start',
                })
              }}
              className="group/row flex flex-col gap-1.5 rounded-xl border border-line bg-ground p-2.5 transition hover:border-accent/40"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  {item.isSecret ? (
                    <Lock size={12} className="shrink-0 text-amber-500" />
                  ) : (
                    <Globe size={12} className="shrink-0 text-sky-500" />
                  )}
                  <span className="text-[12px] font-semibold text-ink">
                    {pair.friendlyTitle}
                  </span>
                  <span className="rounded bg-panel px-1.5 py-0 font-mono text-[9.5px] font-medium text-ink-muted">
                    {pair.sourceLabel}
                  </span>
                  <code className="font-mono text-[10px] text-ink-muted">
                    {`{{${pair.baseKey}}}`}
                  </code>
                  {totalRefCmds.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setRefsDialog({
                          varLabel: `{{${pair.baseKey}}}`,
                          cmds: totalRefCmds,
                        })
                      }
                      className="inline-flex items-center gap-0.5 rounded border border-line bg-panel px-1.5 py-0 text-[9.5px] font-medium text-ink-muted transition hover:border-accent/40 hover:text-accent-text"
                      title="Xem các API đang dùng biến này"
                    >
                      <Link2 size={9} /> {totalRefCmds.length} API
                    </button>
                  )}
                </div>

                {/* Decluttered inline buttons: 1-click Copy {{KEY}} + subtle hover "..." */}
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        `{{${pair.baseKey}}}`,
                        `alias-${item.envKey}`,
                        `{{${pair.baseKey}}}`,
                      )
                    }
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-panel px-2 font-mono text-[10px] font-semibold text-ink-body transition hover:border-accent/50 hover:text-accent-text"
                    title={`Copy {{${pair.baseKey}}} (tự đổi theo SIT/UAT)`}
                  >
                    {copiedKey === `alias-${item.envKey}` ? (
                      <Check size={10} className="text-emerald-500" />
                    ) : (
                      <Copy size={10} />
                    )}
                    <span>{`{{KEY}}`}</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      const rect = e.currentTarget.getBoundingClientRect()
                      setSharedCtxMenu({
                        item,
                        baseKey: pair.baseKey,
                        refCmds: totalRefCmds,
                        x: rect.right,
                        y: rect.bottom + 4,
                        align: 'end',
                      })
                    }}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-ink-muted opacity-100 transition hover:border-line hover:bg-panel hover:text-ink lg:opacity-0 lg:group-hover/row:opacity-100 lg:focus-visible:opacity-100"
                    title="Tuỳ chọn biến"
                    aria-label="Tuỳ chọn biến"
                  >
                    <MoreHorizontal size={13} />
                  </button>
                </div>
              </div>

              <div className="break-all rounded-lg bg-[#0d1117] px-2.5 py-1.5 font-mono text-[11px] text-emerald-200">
                {item.isSecret && !isRev
                  ? '••••••••••••••••••••••••'
                  : item.envValue || '(rỗng)'}
              </div>
            </div>
          )
        })
      )}
    </div>
  )
}
