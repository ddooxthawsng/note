import toast from 'react-hot-toast'
import {
  Loader2
} from 'lucide-react'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import {
  type AiModality, type AiProvider, type AiRankingEntry
} from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'
import { MODALITY_LABELS } from './aiConversation'
import type { WorkspaceTab } from './aiConversation'


interface Props {
  filteredRanking: AiRankingEntry[]
  activeRankingEntries: AiRankingEntry[]
  setRankingFreeOnly: React.Dispatch<React.SetStateAction<boolean>>
  rankingFreeOnly: boolean
  setRankingModality: React.Dispatch<React.SetStateAction<AiModality | "all">>
  rankingModality: AiModality | "all"
  loadingRanking: boolean
  provider: AiProvider
  model: string
  userMutatedModelRef: React.MutableRefObject<boolean>
  setProvider: React.Dispatch<React.SetStateAction<AiProvider>>
  setModel: React.Dispatch<React.SetStateAction<string>>
  setTab: React.Dispatch<React.SetStateAction<WorkspaceTab>>
}

export function ModelRanking({
  filteredRanking,
  activeRankingEntries,
  setRankingFreeOnly,
  rankingFreeOnly,
  setRankingModality,
  rankingModality,
  loadingRanking,
  provider,
  model,
  userMutatedModelRef,
  setProvider,
  setModel,
  setTab,
}: Props) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl text-ink">
            Bảng xếp hạng Model AI
          </h2>
          <p className="text-xs text-ink-muted">
            Chỉ hiển thị {filteredRanking.length}/{activeRankingEntries.length} model đang bật trong Chat AI (cấu hình tại Settings).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl border border-line bg-ground p-1 text-xs">
            <button
              type="button"
              onClick={() => setRankingFreeOnly(true)}
              className={cn(
                'rounded-lg px-3 py-1 font-medium transition',
                rankingFreeOnly ? 'bg-emerald-600 text-white' : 'text-ink-muted',
              )}
            >
              Model Free
            </button>
            <button
              type="button"
              onClick={() => setRankingFreeOnly(false)}
              className={cn(
                'rounded-lg px-3 py-1 font-medium transition',
                !rankingFreeOnly ? 'bg-accent text-white' : 'text-ink-muted',
              )}
            >
              Tất cả
            </button>
          </div>

          <div className="flex flex-wrap rounded-xl border border-line bg-ground p-1 text-xs">
            {(['all', 'chat', 'image', 'video', 'audio'] as const).map((mod) => (
              <button
                key={mod}
                type="button"
                onClick={() => setRankingModality(mod)}
                className={cn(
                  'rounded-lg px-2.5 py-1 font-medium transition',
                  rankingModality === mod
                    ? 'bg-status-ok text-white'
                    : 'text-ink-muted hover:text-ink',
                )}
              >
                {mod === 'all' ? 'Mọi loại' : MODALITY_LABELS[mod]}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loadingRanking ? (
        <div className="flex h-48 items-center justify-center text-xs text-ink-muted">
          <Loader2 size={18} className="mr-2 animate-spin text-accent-text" /> Đang tải bảng xếp hạng...
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-ground">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-rail text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                <th className="px-3 py-3">#</th>
                <th className="px-3 py-3">Model &amp; Provider</th>
                <th className="px-3 py-3">Khả năng</th>
                <th className="px-3 py-3 text-center">Tổng</th>
                <th className="px-3 py-3 text-center">Code</th>
                <th className="px-3 py-3 text-center">Ảnh</th>
                <th className="px-3 py-3">Tốc độ / Context</th>
                <th className="px-3 py-3 text-right">Chọn</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line ">
              {filteredRanking.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-xs text-ink-muted">
                    Không có model đang dùng nào khớp bộ lọc hiện tại. Vào Settings → AI để thêm hoặc chọn &quot;Tất cả&quot; / &quot;Mọi loại&quot;.
                  </td>
                </tr>
              ) : (
                filteredRanking.map((item) => {
                  const isCurrent = item.provider === provider && item.id === model
                  return (
                    <tr
                      key={`${item.provider}::${item.id}`}
                      className={cn(
                        'hover:bg-rail',
                        isCurrent && 'bg-accent/5',
                      )}
                    >
                      <td className="px-3 py-3 font-mono font-bold text-accent-text">#{item.rank}</td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-ink">{item.name}</span>
                          {item.isFree ? (
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-500">
                              FREE
                            </span>
                          ) : (
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-500">
                              PAID
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-ink-muted">
                          {item.provider} · {item.id}
                        </div>
                        <p className="mt-1 text-[11px] text-ink-muted">{item.summary}</p>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1">
                          {item.modalities.map((mod) => (
                            <span
                              key={mod}
                              className="rounded-md border border-line bg-rail px-1.5 py-0.5 text-[10px] font-medium text-ink-body"
                            >
                              {MODALITY_LABELS[mod] ?? mod}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-3 text-center font-mono font-bold text-ink">
                        {item.overallScore || '—'}
                      </td>
                      <td className="px-3 py-3 text-center font-mono text-ink-body">
                        {item.codingScore || '—'}
                      </td>
                      <td className="px-3 py-3 text-center font-mono text-ink-body">
                        {item.visionScore || '—'}
                      </td>
                      <td className="px-3 py-3 text-[11px] text-ink-muted">
                        <div>{item.speedLabel}</div>
                        <div className="font-mono">{item.contextWindow}</div>
                      </td>
                      <td className="px-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            userMutatedModelRef.current = true
                            setProvider(item.provider)
                            setModel(item.id)
                            useUserPrefsStore.getState().patchPrefs('ai', {
                              provider: item.provider,
                              model: item.id,
                            })
                            setTab('chat')
                            toast.success(`Đã chọn ${item.name}`)
                          }}
                          className={cn(
                            'rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition',
                            isCurrent
                              ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25'
                              : 'bg-accent text-white hover:bg-accent-hover',
                          )}
                        >
                          {isCurrent ? 'Đang dùng' : 'Dùng'}
                        </button>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
