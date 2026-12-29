import { useEffect, useMemo, useState } from 'react'
import { Check, FolderOpen, Sparkles, X } from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { PROJECT_KIND_BADGE } from '../buildEnvColors'
import type { ProjectKind } from '../buildTemplateSchema'
import type { PathMatchSuggestion, ScannedWorkspaceDir } from '../workspacePathAi'

export interface AiPathDetectProjectRow {
  id: string
  name: string
  kind: ProjectKind
  group: string
  currentPath: string
}

interface AiPathDetectModalProps {
  open: boolean
  workspaceRoot: string
  usedAi: boolean
  aiError?: string
  projects: AiPathDetectProjectRow[]
  suggestions: PathMatchSuggestion[]
  scannedDirs: ScannedWorkspaceDir[]
  onApply: (selectedMap: Record<string, string>) => void
  onClose: () => void
}

const CONF_META: Record<PathMatchSuggestion['confidence'], { label: string; cls: string }> = {
  high: {
    label: 'Cao',
    cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  },
  medium: {
    label: 'Trung bình',
    cls: 'bg-amber-500/15 text-amber-800 dark:text-amber-200',
  },
  low: {
    label: 'Thấp',
    cls: 'bg-gray-500/15 text-gray-600 dark:text-gray-300',
  },
}

export default function AiPathDetectModal({
  open,
  workspaceRoot,
  usedAi,
  aiError,
  projects,
  suggestions,
  scannedDirs,
  onApply,
  onClose,
}: AiPathDetectModalProps) {
  const suggestionMap = useMemo(() => {
    const m = new Map<string, PathMatchSuggestion>()
    for (const s of suggestions) m.set(s.projectId, s)
    return m
  }, [suggestions])

  const [selectedPaths, setSelectedPaths] = useState<Record<string, string>>({})
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    if (!open) return
    const nextPaths: Record<string, string> = {}
    const nextChecked = new Set<string>()
    for (const p of projects) {
      const s = suggestionMap.get(p.id)
      if (s) {
        nextPaths[p.id] = s.relPath
        const curNorm = p.currentPath.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
        const sugNorm = s.relPath.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
        if (sugNorm && sugNorm !== curNorm && (s.confidence === 'high' || s.confidence === 'medium')) {
          nextChecked.add(p.id)
        }
      } else {
        nextPaths[p.id] = p.currentPath
      }
    }
    setSelectedPaths(nextPaths)
    setCheckedIds(nextChecked)
  }, [open, projects, suggestionMap])

  if (!open) return null

  const applyableCount = Array.from(checkedIds).filter((id) => (selectedPaths[id] ?? '').trim().length > 0).length

  const toggleAll = (on: boolean) => {
    if (!on) {
      setCheckedIds(new Set())
      return
    }
    const next = new Set<string>()
    for (const p of projects) {
      if ((selectedPaths[p.id] ?? '').trim()) next.add(p.id)
    }
    setCheckedIds(next)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent size="3xl" hideCloseButton className="max-h-[88vh]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-3.5 dark:border-gray-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Sparkles size={16} className="text-purple-500" />
              <DialogTitle className="font-sans text-sm font-bold text-ink dark:text-gray-100">
                AI tự xác định đường dẫn dự án
              </DialogTitle>
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                  usedAi
                    ? 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-200',
                )}
              >
                {usedAi ? 'AI + Quét thật' : 'Nhận diện nhanh'}
              </span>
            </div>
            <DialogDescription className="mt-0.5 truncate font-mono text-[11px] text-ink-muted" title={workspaceRoot}>
              Root: {workspaceRoot} · Đã quét {scannedDirs.length} thư mục
            </DialogDescription>
            {aiError && (
              <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                Lưu ý: Không gọi được AI ({aiError}) — đang dùng thuật toán nhận diện nhanh từ file cấu hình.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-ink-muted hover:bg-canvas-soft hover:text-ink dark:hover:bg-dark"
            aria-label="Đóng"
          >
            <X size={16} />
          </button>
        </div>

        {/* Rows */}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
          {scannedDirs.length === 0 ? (
            <div className="rounded-xl border border-hairline bg-canvas p-6 text-center text-xs text-ink-muted dark:border-gray-800 dark:bg-dark">
              Không tìm thấy thư mục con nào trong <code className="font-mono">{workspaceRoot}</code>. Kiểm tra lại Workspace Root.
            </div>
          ) : (
            projects.map((p) => {
              const sug = suggestionMap.get(p.id)
              const val = selectedPaths[p.id] ?? ''
              const isChecked = checkedIds.has(p.id)
              const kindBadge = PROJECT_KIND_BADGE[p.kind] || 'bg-gray-500/15 text-gray-500'
              const confMeta = sug ? CONF_META[sug.confidence] : null
              const curNorm = p.currentPath.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
              const valNorm = val.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '')
              const isSameAsCurrent = Boolean(curNorm && valNorm && curNorm === valNorm)
              const hasValueInOptions = scannedDirs.some((d) => d.relPath === val)

              return (
                <div
                  key={p.id}
                  className={cn(
                    'rounded-xl border p-3 transition',
                    isChecked
                      ? 'border-primary/50 bg-primary/5 dark:bg-primary/10'
                      : 'border-hairline bg-canvas dark:border-gray-800 dark:bg-dark',
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="checkbox"
                      checked={isChecked}
                      disabled={!val.trim()}
                      onChange={(e) => {
                        setCheckedIds((prev) => {
                          const next = new Set(prev)
                          if (e.target.checked) next.add(p.id)
                          else next.delete(p.id)
                          return next
                        })
                      }}
                      className="h-4 w-4 rounded border-hairline text-primary focus:ring-primary"
                    />
                    <span className={cn('rounded px-1.5 py-0.5 text-[9px] font-bold uppercase', kindBadge)}>
                      {p.kind}
                    </span>
                    <span className="text-xs font-semibold text-ink dark:text-gray-100">{p.name}</span>
                    {p.group && (
                      <span className="rounded-full bg-canvas-soft px-1.5 py-0.5 text-[10px] text-ink-muted dark:bg-dark-elevated">
                        {p.group}
                      </span>
                    )}
                    {confMeta && (
                      <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] font-bold', confMeta.cls)}>
                        Tin cậy: {confMeta.label}
                      </span>
                    )}
                    {sug && (
                      <span
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[9px] font-bold uppercase',
                          sug.source === 'ai'
                            ? 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                            : 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
                        )}
                      >
                        {sug.source === 'ai' ? 'AI' : 'Nhanh'}
                      </span>
                    )}
                    {isSameAsCurrent && (
                      <span className="ml-auto inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                        <Check size={10} /> Đang đúng
                      </span>
                    )}
                  </div>

                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-center">
                    <div className="truncate font-mono text-[10px] text-ink-muted sm:col-span-4" title={p.currentPath}>
                      Hiện tại: <span className="text-ink-body dark:text-gray-300">{p.currentPath || '(trống)'}</span>
                    </div>
                    <div className="flex items-center gap-1.5 sm:col-span-8">
                      <FolderOpen size={13} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <CustomSelect
                        size="sm"
                        searchable
                        searchPlaceholder="Tìm thư mục..."
                        placeholder="-- Chọn thư mục --"
                        value={hasValueInOptions ? val : ''}
                        onChange={(nextVal) => {
                          setSelectedPaths((prev) => ({ ...prev, [p.id]: nextVal }))
                          if (nextVal) {
                            setCheckedIds((prev) => {
                              const next = new Set(prev)
                              next.add(p.id)
                              return next
                            })
                          }
                        }}
                        options={[
                          { value: '', label: '-- Chọn thư mục --' },
                          ...scannedDirs.map((d) => ({
                            value: d.relPath,
                            label: d.relPath || '(Root)',
                            description: d.hintName || undefined,
                            meta: d.markers.length > 0 ? `[${d.markers.slice(0, 3).join(', ')}]` : undefined,
                            keywords: [d.relPath, d.hintName, ...d.markers].filter(Boolean).join(' '),
                          })),
                        ]}
                        className="h-8 min-w-0 flex-1 font-mono text-[11px]"
                      />
                    </div>
                  </div>

                  {sug && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-ink-muted">
                      <span>{sug.reason}</span>
                      {sug.markers.length > 0 && (
                        <span className="inline-flex flex-wrap gap-1">
                          {sug.markers.slice(0, 4).map((m) => (
                            <code
                              key={m}
                              className="rounded bg-canvas-soft px-1 py-0 font-mono text-[9px] text-ink-body dark:bg-dark-elevated dark:text-gray-300"
                            >
                              {m}
                            </code>
                          ))}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline bg-canvas-soft/60 px-5 py-3 dark:border-gray-800 dark:bg-dark/60">
          <div className="flex items-center gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => toggleAll(true)}
              className="rounded-lg border border-hairline px-2.5 py-1 font-medium text-ink-body hover:border-primary hover:text-primary dark:border-gray-700 dark:text-gray-300"
            >
              Chọn tất cả
            </button>
            <button
              type="button"
              onClick={() => toggleAll(false)}
              className="rounded-lg border border-hairline px-2.5 py-1 font-medium text-ink-body hover:text-ink dark:border-gray-700 dark:text-gray-300"
            >
              Bỏ chọn
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-hairline px-3.5 py-1.5 text-xs font-medium text-ink-muted hover:text-ink dark:border-gray-700"
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={applyableCount === 0}
              onClick={() => {
                const map: Record<string, string> = {}
                for (const id of checkedIds) {
                  const p = (selectedPaths[id] ?? '').trim()
                  if (p) map[id] = p
                }
                onApply(map)
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-1.5 text-xs font-semibold text-white hover:bg-primary-hover disabled:opacity-45"
            >
              <Check size={13} />
              Áp dụng ({applyableCount} đường dẫn)
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
