import type { LiveTokenCommandsPreview } from './AuthPresetEditorPanel'
import { type Dispatch, type SetStateAction } from 'react'
import {
  Check,
  Copy,
  Eye,
  EyeOff, ShieldCheck
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'


interface Props {
  setPreviewFormat: (fmt: "curl" | "wget") => void
  previewFormat: "curl" | "wget"
  setRevealPreviewSecret: Dispatch<SetStateAction<boolean>>
  revealPreviewSecret: boolean
  liveTokenCommands: LiveTokenCommandsPreview
  handleCopy: (text: string, key: string, label: string) => Promise<void>
  copiedKey: string | null
}

export function AuthRequestPreview({
  setPreviewFormat,
  previewFormat,
  setRevealPreviewSecret,
  revealPreviewSecret,
  liveTokenCommands,
  handleCopy,
  copiedKey,
}: Props) {
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-ink-muted">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 font-semibold uppercase tracking-wider">
            <ShieldCheck size={11} className="text-emerald-500" />
            Xem trước lệnh
          </span>
          <div className="inline-flex rounded-md border border-line bg-ground p-0.5">
            {(['curl', 'wget'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setPreviewFormat(fmt)}
                className={cn(
                  'rounded px-1.5 py-0.5 font-mono font-semibold transition',
                  previewFormat === fmt
                    ? 'bg-panel text-ink shadow-sm ring-1 ring-line'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                {fmt === 'curl' ? 'cURL' : 'wget'}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setRevealPreviewSecret((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-line bg-ground px-1.5 py-0.5 font-semibold text-ink-muted hover:text-ink"
          >
            {revealPreviewSecret ? <EyeOff size={10} /> : <Eye size={10} />}
            <span>{revealPreviewSecret ? 'Ẩn Secret' : 'Hiện đủ'}</span>
          </button>
        </div>
        <button
          type="button"
          disabled={previewFormat === 'wget' ? !liveTokenCommands.wgetFull : !liveTokenCommands.curlFull}
          onClick={() =>
            void handleCopy(
              previewFormat === 'wget'
                ? liveTokenCommands.wgetFull
                : liveTokenCommands.curlFull,
              'preview-cmd',
              `${previewFormat === 'wget' ? 'wget' : 'cURL'} lấy Token (đủ value)`,
            )
          }
          className="inline-flex items-center gap-1 rounded border border-line bg-ground px-2 py-0.5 font-semibold text-ink-body hover:border-accent/40 hover:text-accent-text disabled:opacity-40"
        >
          {copiedKey === 'preview-cmd' ? (
            <Check size={10} className="text-emerald-500" />
          ) : (
            <Copy size={10} />
          )}
          <span>Copy {previewFormat === 'wget' ? 'wget' : 'cURL'}</span>
        </button>
      </div>
      <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-gray-800 bg-[#0d1117] p-2.5 font-mono text-[10.5px] leading-relaxed text-emerald-200">
        {previewFormat === 'wget'
          ? (revealPreviewSecret
              ? liveTokenCommands.wgetFull
              : liveTokenCommands.wgetMasked) ||
            liveTokenCommands.errorVi ||
            'Không tạo được lệnh wget.'
          : revealPreviewSecret
            ? liveTokenCommands.curlFull
            : liveTokenCommands.curlMasked}
      </pre>
    </div>
  )
}
