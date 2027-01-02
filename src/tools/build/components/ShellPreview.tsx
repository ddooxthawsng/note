import {
  ChevronDown,
  ChevronRight, Copy,
  Eye,
  EyeOff
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import {
  normalizeMultilineForExec
} from '../curlParser'
import type { useShellDraft } from './useShellDraft'
import type { useExternalCommand } from './useExternalCommand'

interface Props {
  resolvedPreview: { execCommand: string; previewCommand: string; missingVars: string[]; }
  draft: Pick<ReturnType<typeof useShellDraft>,
    'setShowPreview' | 'showPreview'
    | 'draftKind'
  >
  external: ReturnType<typeof useExternalCommand>
}

export function ShellPreview({ resolvedPreview, draft, external }: Props) {
  const {
    setShowPreview, showPreview, draftKind
  } = draft
  const {
    setPreviewHttpFmt, previewHttpFmt, setRevealPreviewValues, revealPreviewValues,
    copyingExternalFmt, handleCopyExternalCommand, externalPreviewInfo
  } = external

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setShowPreview((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink"
        >
          {showPreview ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <Eye size={12} />
          <span>Xem trước lệnh thực tế sau khi thay biến (đã ẩn secret)</span>
        </button>

        {showPreview && draftKind === 'curl' && (
          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
            <div className="inline-flex rounded-md border border-line bg-ground p-0.5">
              {(['curl', 'wget'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setPreviewHttpFmt(fmt)}
                  className={cn(
                    'rounded px-1.5 py-0.5 font-mono font-semibold transition',
                    previewHttpFmt === fmt
                      ? 'bg-accent text-white'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  {fmt === 'curl' ? 'cURL' : 'wget'}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setRevealPreviewValues((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-ground px-1.5 py-0.5 font-semibold text-ink-muted hover:text-ink"
            >
              {revealPreviewValues ? <EyeOff size={10} /> : <Eye size={10} />}
              <span>{revealPreviewValues ? 'Ẩn Secret' : 'Hiện đủ value'}</span>
            </button>
            <button
              type="button"
              disabled={copyingExternalFmt !== null}
              onClick={() => void handleCopyExternalCommand('curl')}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-600/15 px-2 py-0.5 font-semibold text-emerald-700 hover:bg-emerald-600 hover:text-white dark:text-emerald-300"
            >
              <Copy size={10} /> Copy cURL (đủ value)
            </button>
            <button
              type="button"
              disabled={copyingExternalFmt !== null}
              onClick={() => void handleCopyExternalCommand('wget')}
              className="inline-flex items-center gap-1 rounded-md bg-sky-600/15 px-2 py-0.5 font-semibold text-sky-700 hover:bg-sky-600 hover:text-white dark:text-sky-300"
            >
              <Copy size={10} /> Copy wget (đủ value)
            </button>
          </div>
        )}
      </div>
      {showPreview && (
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-line bg-[#0d1117] p-2.5 font-mono text-[11px] text-emerald-300">
          {draftKind === 'curl'
            ? externalPreviewInfo?.text || resolvedPreview.previewCommand
            : normalizeMultilineForExec(resolvedPreview.previewCommand)}
        </pre>
      )}
    </div>
  )
}
