import { formatDateTime } from '@/shared/utils/format'
import {
  History, Trash2
} from 'lucide-react'
import type {
  WinSyncHistoryEntry
} from '../types'


interface Props {
  history: WinSyncHistoryEntry[]
  handleClearHistory: () => void
}

export function SyncHistory({
  history,
  handleClearHistory,
}: Props) {
  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-ink">
          <History size={15} className="text-accent-text" />
          <span>Lịch sử đồng bộ của tài khoản này</span>
        </div>
        {history.length > 0 && (
          <button
            type="button"
            onClick={handleClearHistory}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-ink-muted hover:bg-status-err/10 hover:text-status-err"
          >
            <Trash2 size={12} />
            <span>Xóa lịch sử</span>
          </button>
        )}
      </div>

      {history.length === 0 ? (
        <div className="text-xs text-ink-muted">Chưa có phiên đồng bộ nào được ghi nhận.</div>
      ) : (
        <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
          {history.map((entry) => (
            <div
              key={entry.id}
              className="rounded-xl border border-line bg-ground px-3 py-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-ink">
                  {entry.folderName} · <span className="uppercase">{entry.direction}</span>
                </span>
                <span className="text-ink-muted">{formatDateTime(entry.syncedAt)}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-3 text-ink-body">
                <span>
                  Kéo về: <strong className="text-status-ok">{entry.downloaded}</strong>
                </span>
                <span>
                  Đẩy lên: <strong className="text-accent-text">{entry.uploaded}</strong>
                </span>
                <span>
                  Thư mục: <strong>{entry.foldersCreated}</strong>
                </span>
                <span>
                  Bỏ qua: <strong>{entry.skipped}</strong>
                </span>
                {entry.errors.length > 0 && (
                  <span className="text-status-err">Lỗi: {entry.errors.length}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
