import type { PresetContextMenuState } from './PodAuthConfigTab'
import {
  ChevronDown,
  ChevronRight, Folder,
  FolderOpen,
  Link2,
  MoreHorizontal, Zap
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { type CloudApiTokenPreset, type CloudShellCommand } from '@/tools/build/buildApiClient'
import {
  detectPresetEnv
} from '@/tools/build/podApiTokenLinks'
import { PLACEMENT_BADGE_LABEL } from './podAuthDefaults'


interface Props {
  filteredPresets: CloudApiTokenPreset[]
  authTreeNodes: import("src/tools/pod-api/podApiSourceTree").AuthPresetTreeSourceNode<CloudApiTokenPreset>[]
  search: string
  openAuthFolders: Record<string, boolean>
  setOpenAuthFolders: React.Dispatch<React.SetStateAction<Record<string, boolean>>>
  linkedCommandsByPresetId: Map<string, CloudShellCommand[]>
  creating: boolean
  selectedId: string | null
  loadPresetIntoEditor: (preset: CloudApiTokenPreset, switchMobile?: boolean) => void
  setPresetCtxMenu: React.Dispatch<React.SetStateAction<PresetContextMenuState | null>>
  envFilter: "ALL" | "SIT" | "UAT"
  testing: boolean
  handleTestGetToken: (overridePreset?: CloudApiTokenPreset) => Promise<void>
}

export function AuthPresetList({
  filteredPresets,
  authTreeNodes,
  search,
  openAuthFolders,
  setOpenAuthFolders,
  linkedCommandsByPresetId,
  creating,
  selectedId,
  loadPresetIntoEditor,
  setPresetCtxMenu,
  envFilter,
  testing,
  handleTestGetToken,
}: Props) {
  return (
    <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
      {filteredPresets.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line p-6 text-center text-xs text-ink-muted">
          Không có cấu hình Authen phù hợp.
        </div>
      ) : (
        authTreeNodes.map((node) => {
          const isOpen = Boolean(search.trim()) || Boolean(openAuthFolders[node.id])
          return (
            <div key={node.id} className="space-y-0.5">
              <button
                type="button"
                onClick={() =>
                  setOpenAuthFolders((prev) => ({ ...prev, [node.id]: !isOpen }))
                }
                className="flex w-full items-center justify-between gap-1.5 rounded-lg border border-transparent px-1.5 py-1.5 text-left transition hover:border-line hover:bg-ground"
              >
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  {isOpen ? (
                    <ChevronDown size={13} className="shrink-0 text-ink-muted" />
                  ) : (
                    <ChevronRight size={13} className="shrink-0 text-ink-muted" />
                  )}
                  {isOpen ? (
                    <FolderOpen size={14} className="shrink-0 text-ink-muted" />
                  ) : (
                    <Folder size={14} className="shrink-0 text-ink-muted" />
                  )}
                  <span className="shrink-0 font-mono text-[11.5px] font-semibold text-ink">
                    {node.label}
                  </span>
                  <span className="truncate text-[10px] text-ink-muted">{node.subtitle}</span>
                </span>
                <span className="shrink-0 rounded-full bg-ground px-1.5 py-0 font-mono text-[10px] font-medium text-ink-muted">
                  {node.presets.length}
                </span>
              </button>

              {isOpen && (
                <div className="ml-3 space-y-1 border-l border-line pl-1.5">
                  {node.presets.map((preset) => {
                    const env = detectPresetEnv(preset)
                    const linkedCount = linkedCommandsByPresetId.get(preset.id)?.length ?? 0
                    const isSelected = !creating && selectedId === preset.id
                    const placementLabel =
                      PLACEMENT_BADGE_LABEL[preset.config?.placement || 'custom'] || 'Tuỳ chỉnh'
                    return (
                      <div
                        key={preset.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => loadPresetIntoEditor(preset, true)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            loadPresetIntoEditor(preset, true)
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          setPresetCtxMenu({
                            preset,
                            x: e.clientX,
                            y: e.clientY,
                            align: 'start',
                          })
                        }}
                        className={cn(
                          'group/card flex w-full cursor-pointer flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition outline-none focus-visible:ring-2 focus-visible:ring-accent/40',
                          isSelected
                            ? 'border-accent/50 bg-accent/10 shadow-sm'
                            : 'border-line bg-ground hover:border-line hover:bg-ground',
                        )}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <span className="line-clamp-2 min-w-0 flex-1 text-[11.5px] font-semibold leading-snug text-ink">
                            {preset.name.replace(/^\[(SIT|UAT)\]\s*/i, '')}
                          </span>
                          <div className="flex shrink-0 items-center gap-0.5">
                            {env && envFilter === 'ALL' && (
                              <span className="mr-0.5 inline-flex items-center gap-1 rounded border border-line bg-panel px-1 py-0 font-mono text-[8.5px] font-semibold uppercase text-ink-muted">
                                <span
                                  className={cn(
                                    'h-1.5 w-1.5 rounded-full',
                                    env === 'sit' ? 'bg-emerald-500' : 'bg-sky-500',
                                  )}
                                />
                                {env}
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={testing}
                              onClick={(e) => {
                                e.stopPropagation()
                                void handleTestGetToken(preset)
                              }}
                              className={cn(
                                'inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted transition hover:bg-panel hover:text-accent-text disabled:opacity-45',
                                isSelected
                                  ? 'opacity-100'
                                  : 'opacity-100 lg:opacity-0 lg:group-hover/card:opacity-100 lg:focus-visible:opacity-100',
                              )}
                              title="Test lấy Token"
                              aria-label="Test lấy Token"
                            >
                              <Zap size={11} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                const rect = e.currentTarget.getBoundingClientRect()
                                setPresetCtxMenu({
                                  preset,
                                  x: rect.right,
                                  y: rect.bottom + 4,
                                  align: 'end',
                                })
                              }}
                              className={cn(
                                'inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted transition hover:bg-panel hover:text-ink',
                                isSelected
                                  ? 'opacity-100'
                                  : 'opacity-100 lg:opacity-0 lg:group-hover/card:opacity-100 lg:focus-visible:opacity-100',
                              )}
                              title="Tuỳ chọn Preset"
                              aria-label="Tuỳ chọn Preset"
                            >
                              <MoreHorizontal size={12} />
                            </button>
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-1.5 text-[10px]">
                          <span className="truncate font-mono text-ink-muted">
                            {preset.senderApp || '?'} → {preset.receiverApp || '?'}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="rounded bg-panel px-1 py-0 text-[9px] text-ink-muted">
                              {placementLabel}
                            </span>
                            <span
                              className={cn(
                                'h-1.5 w-1.5 shrink-0 rounded-full',
                                preset.hasSecret ? 'bg-emerald-500' : 'bg-red-500',
                              )}
                              title={preset.hasSecret ? 'Đã lưu Secret' : 'Thiếu Secret'}
                            />
                            {linkedCount > 0 && (
                              <span className="inline-flex items-center gap-0.5 font-mono text-[9.5px] font-medium text-ink-muted">
                                <Link2 size={9} /> {linkedCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })
      )}
    </div>
  )
}
