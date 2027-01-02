import {
  Loader2
} from 'lucide-react'
import {
  Switch
} from '@/shared/ui'
import {
  type AiRetentionConfig
} from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'


const AUTO_DELETE_OPTIONS = [
  { value: 0, label: 'Không tự xóa' },
  { value: 6, label: 'Sau 6 giờ' },
  { value: 12, label: 'Sau 12 giờ' },
  { value: 24, label: 'Sau 24 giờ' },
  { value: 72, label: 'Sau 3 ngày' },
  { value: 168, label: 'Sau 7 ngày' },
]

const TRASH_RETENTION_OPTIONS = [7, 14, 30]

interface Props {
  isAdmin: boolean
  setAiRetention: React.Dispatch<React.SetStateAction<AiRetentionConfig>>
  aiRetention: AiRetentionConfig
  handleSaveRetention: () => Promise<void>
  savingRetention: boolean
}

export function AiRetentionSettings({
  isAdmin,
  setAiRetention,
  aiRetention,
  handleSaveRetention,
  savingRetention,
}: Props) {
  return (
    <section className="rounded-xl border border-line bg-panel p-5">
      <h3 className="mb-1 text-[18px] font-medium text-ink">
        Tự động dọn Chat AI &amp; Thùng rác (Chỉ giữ Text · Backup Telegram)
      </h3>
      <p className="mb-4 text-xs text-ink-muted">
        Chỉ Admin được cấu hình. Hội thoại quá hạn sẽ tự chuyển vào Thùng rác (loại bỏ ảnh/file, chỉ giữ text và đẩy bản sao text lên Telegram nếu bật), tự động xóa vĩnh viễn sau 7–30 ngày.
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-ink-body">
            Tự động chuyển vào Thùng rác sau
          </label>
          <div className="flex flex-wrap gap-1.5">
            {AUTO_DELETE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                disabled={!isAdmin}
                onClick={() =>
                  setAiRetention((prev) => ({ ...prev, autoDeleteHours: opt.value }))
                }
                className={cn(
                  'rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-60',
                  aiRetention.autoDeleteHours === opt.value
                    ? 'border-accent/60 bg-accent/10 font-semibold text-accent-text'
                    : 'border-line bg-ground text-ink-body hover:border-accent/40',
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-ink-body">
            Giữ trong Thùng rác trước khi xóa vĩnh viễn
          </label>
          <div className="flex flex-wrap gap-2">
            {TRASH_RETENTION_OPTIONS.map((days) => (
              <button
                key={days}
                type="button"
                disabled={!isAdmin}
                onClick={() =>
                  setAiRetention((prev) => ({ ...prev, trashRetentionDays: days }))
                }
                className={cn(
                  'rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-60',
                  aiRetention.trashRetentionDays === days
                    ? 'border-accent/60 bg-accent/10 font-semibold text-accent-text'
                    : 'border-line bg-ground text-ink-body hover:border-accent/40',
                )}
              >
                {days} ngày
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-ground px-4 py-3">
        <div>
          <div className="text-xs font-semibold text-ink">
            Lưu bản sao text sang Telegram khi vào Thùng rác
          </div>
          <div className="text-[11px] text-ink-muted">
            Tạo file `.txt` trên kênh Telegram Private để lưu trữ nhẹ trước khi hết hạn D1.
          </div>
        </div>
        <Switch
          checked={aiRetention.archiveToTelegram}
          disabled={!isAdmin}
          onCheckedChange={(checked) =>
            setAiRetention((prev) => ({ ...prev, archiveToTelegram: checked }))
          }
          aria-label="Lưu trữ Telegram trước khi hết hạn D1"
        />
      </div>

      {isAdmin && (
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={() => void handleSaveRetention()}
            disabled={savingRetention}
            className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-accent-hover disabled:opacity-60"
          >
            {savingRetention && <Loader2 size={14} className="animate-spin" />}
            Lưu chính sách dọn Chat AI
          </button>
        </div>
      )}
    </section>
  )
}
