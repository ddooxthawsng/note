import { useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, Loader2, TextCursorInput, X } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Switch,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { computeBatchRenames, type BatchRenameMode } from '../utils/arkeQuery'
import type { StorageFile } from '../types'

interface DriveBatchRenameModalProps {
  files: StorageFile[]
  open: boolean
  onClose: () => void
  onApply: (
    renames: Array<{ id: string; fileName: string }>,
    undoPayload: Array<{ id: string; fileName: string }>,
  ) => Promise<void>
}

export default function DriveBatchRenameModal({
  files,
  open,
  onClose,
  onApply,
}: DriveBatchRenameModalProps) {
  const [mode, setMode] = useState<BatchRenameMode>('replace')
  const [find, setFind] = useState('')
  const [replace, setReplace] = useState('')
  const [useRegex, setUseRegex] = useState(false)
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [prefix, setPrefix] = useState('')
  const [suffix, setSuffix] = useState('')
  const [template, setTemplate] = useState('{name}_{n:03}')
  const [startIndex, setStartIndex] = useState(1)
  const [keepExtension, setKeepExtension] = useState(true)
  const [submitting, setSubmitting] = useState(false)

  const preview = useMemo(
    () =>
      computeBatchRenames(files, {
        mode,
        find,
        replace,
        useRegex,
        caseSensitive,
        prefix,
        suffix,
        template,
        startIndex,
        keepExtension,
      }),
    [files, mode, find, replace, useRegex, caseSensitive, prefix, suffix, template, startIndex, keepExtension],
  )

  const changedValid = preview.items.filter((i) => i.changed && !i.error)
  const hasErrors = preview.items.some((i) => Boolean(i.error))
  const canSubmit =
    !submitting &&
    !preview.regexError &&
    !preview.hasCollisions &&
    !hasErrors &&
    changedValid.length > 0

  async function handleApply() {
    if (!canSubmit) return
    setSubmitting(true)
    try {
      await onApply(
        changedValid.map((i) => ({ id: i.id, fileName: i.newName })),
        preview.undoPayload,
      )
      onClose()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !submitting) onClose()
      }}
    >
      <DialogContent size="3xl" hideCloseButton className="max-h-[90vh] p-5">
        <div className="flex items-start justify-between gap-2 border-b border-line pb-3">
          <div>
            <DialogTitle className="flex items-center gap-2 text-lg text-ink">
              <TextCursorInput size={18} className="text-accent-text" />
              <span>Đổi tên hàng loạt ({files.length} tệp)</span>
            </DialogTitle>
            <DialogDescription className="mt-0.5 text-xs text-ink-muted">
              Hỗ trợ Regex, Thêm tiền tố/hậu tố và Mẫu số thứ tự. Có nút Hoàn tác sau khi áp dụng.
            </DialogDescription>
          </div>
          <button
            type="button"
            disabled={submitting}
            aria-label="Đóng"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-panel hover:text-ink"
          >
            <X size={16} />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="flex flex-wrap gap-1.5 pt-3">
          {(
            [
              { id: 'replace', label: 'Tìm & Thay thế' },
              { id: 'affix', label: 'Tiền tố / Hậu tố' },
              { id: 'template', label: 'Mẫu (Template)' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMode(tab.id)}
              className={cn(
                'rounded-xl border px-3 py-1.5 text-xs font-medium transition',
                mode === tab.id
                  ? 'border-accent/40 bg-accent/15 text-accent-text'
                  : 'border-line bg-rail text-ink-body hover:bg-panel',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Inputs */}
        <div className="space-y-3 rounded-xl border border-line bg-rail p-3.5 text-xs">
          {mode === 'replace' && (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="font-medium text-ink-body">Tìm kiếm</span>
                  <input
                    type="text"
                    value={find}
                    onChange={(e) => setFind(e.target.value)}
                    placeholder={useRegex ? 'vd: \\s+' : 'vd: draft'}
                    className="min-h-[38px] w-full rounded-lg border border-line bg-ground px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-ink-body">Thay bằng</span>
                  <input
                    type="text"
                    value={replace}
                    onChange={(e) => setReplace(e.target.value)}
                    placeholder="vd: final"
                    className="min-h-[38px] w-full rounded-lg border border-line bg-ground px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex cursor-pointer items-center gap-2 text-ink-body">
                  <Switch checked={useRegex} onCheckedChange={setUseRegex} />
                  <span>Dùng Regex</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-ink-body">
                  <Switch checked={caseSensitive} onCheckedChange={setCaseSensitive} />
                  <span>Phân biệt HOA/thường</span>
                </label>
              </div>
            </>
          )}

          {mode === 'affix' && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="font-medium text-ink-body">Tiền tố (Prefix)</span>
                <input
                  type="text"
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                  placeholder="vd: 2026_"
                  className="min-h-[38px] w-full rounded-lg border border-line bg-ground px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-ink-body">Hậu tố (Suffix)</span>
                <input
                  type="text"
                  value={suffix}
                  onChange={(e) => setSuffix(e.target.value)}
                  placeholder="vd: _final"
                  className="min-h-[38px] w-full rounded-lg border border-line bg-ground px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </label>
            </div>
          )}

          {mode === 'template' && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <label className="space-y-1 sm:col-span-2">
                <span className="font-medium text-ink-body">
                  Mẫu (hỗ trợ <code>{'{name}'}</code>, <code>{'{ext}'}</code>,{' '}
                  <code>{'{n}'}</code>, <code>{'{n:03}'}</code>, <code>{'{date}'}</code>)
                </span>
                <input
                  type="text"
                  value={template}
                  onChange={(e) => setTemplate(e.target.value)}
                  placeholder="{name}_{n:03}"
                  className="min-h-[38px] w-full rounded-lg border border-line bg-ground px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-ink-body">Bắt đầu từ</span>
                <input
                  type="number"
                  value={startIndex}
                  onChange={(e) => setStartIndex(Number(e.target.value) || 0)}
                  className="min-h-[38px] w-full rounded-lg border border-line bg-ground px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                />
              </label>
            </div>
          )}

          <label className="inline-flex cursor-pointer items-center gap-2 text-ink-body">
            <Switch checked={keepExtension} onCheckedChange={setKeepExtension} />
            <span>Giữ nguyên phần mở rộng (.ext)</span>
          </label>
        </div>

        {/* Warnings */}
        {preview.regexError && (
          <div className="flex items-center gap-2 rounded-xl border border-status-err/40 bg-status-err/10 px-3 py-2 text-xs text-status-err">
            <AlertTriangle size={14} className="shrink-0" />
            <span>Regex không hợp lệ: {preview.regexError}</span>
          </div>
        )}
        {preview.hasCollisions && (
          <div className="flex items-center gap-2 rounded-xl border border-status-warn/40 bg-status-warn/10 px-3 py-2 text-xs text-status-warn">
            <AlertTriangle size={14} className="shrink-0" />
            <span>Phát hiện tên tệp bị trùng sau khi đổi tên. Vui lòng điều chỉnh mẫu hoặc số thứ tự.</span>
          </div>
        )}

        {/* Preview Table */}
        <div className="max-h-64 overflow-auto rounded-xl border border-line bg-ground">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-rail text-ink-muted">
                <th className="px-3 py-2 font-medium">Tên cũ</th>
                <th className="w-6 px-1 py-2" />
                <th className="px-3 py-2 font-medium">Tên mới</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {preview.items.map((item) => (
                <tr
                  key={item.id}
                  className={cn(
                    item.collision || item.error
                      ? 'bg-status-err/5'
                      : item.changed
                        ? 'bg-accent/5'
                        : '',
                  )}
                >
                  <td className="max-w-[220px] truncate px-3 py-1.5 text-ink-muted">
                    {item.oldName}
                  </td>
                  <td className="px-1 py-1.5 text-ink-muted">
                    <ArrowRight size={12} />
                  </td>
                  <td className="max-w-[260px] px-3 py-1.5">
                    <div
                      className={cn(
                        'truncate font-medium',
                        item.collision || item.error
                          ? 'text-status-err'
                          : item.changed
                            ? 'text-accent-text'
                            : 'text-ink-body',
                      )}
                    >
                      {item.newName}
                    </div>
                    {item.error && (
                      <div className="text-[10px] text-status-err">{item.error}</div>
                    )}
                    {item.collision && !item.error && (
                      <div className="text-[10px] text-status-warn">Trùng tên</div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
          <span className="text-xs text-ink-muted">
            Sẽ đổi tên <strong className="text-ink">{changedValid.length}</strong> / {files.length} tệp
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-[38px] rounded-xl border border-line px-4 py-1.5 text-xs font-medium text-ink-body hover:bg-panel"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void handleApply()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {submitting && <Loader2 size={14} className="animate-spin" />}
              <span>Áp dụng ({changedValid.length})</span>
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
