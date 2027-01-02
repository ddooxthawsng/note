import { useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import {
  fetchAiRanking, type AiModality, type AiProvider, type AiRankingEntry
} from '@/shared/utils/ai'
import type { WorkspaceTab } from './aiConversation'

interface Options {
  tab: WorkspaceTab
  canRanking: boolean
  availableModelOptions: { compositeKey: string; value: string; rawLabel: string; label: string; provider: AiProvider; free: boolean; modalities: AiModality[]; }[]
}

export function useAiRanking({ tab, canRanking, availableModelOptions }: Options) {
  const [ranking, setRanking] = useState<AiRankingEntry[]>([])
  const [loadingRanking, setLoadingRanking] = useState(false)
  const [rankingFreeOnly, setRankingFreeOnly] = useState(true)
  const [rankingModality, setRankingModality] = useState<'all' | AiModality>('all')

  useEffect(() => {
    if (tab !== 'ranking' || !canRanking || ranking.length > 0) return
    setLoadingRanking(true)
    void fetchAiRanking()
      .then((list) => setRanking(list))
      .catch((err) => toast.error((err as Error).message || 'Không tải được bảng xếp hạng'))
      .finally(() => setLoadingRanking(false))
  }, [tab, canRanking, ranking.length])

  const activeRankingEntries = useMemo<AiRankingEntry[]>(() => {
    const byKey = new Map<string, AiRankingEntry>()
    const byId = new Map<string, AiRankingEntry>()
    for (const r of ranking) {
      byKey.set(`${r.provider}::${r.id}`, r)
      byId.set(r.id, r)
    }
    const items = availableModelOptions.map((opt) => {
      const matched = byKey.get(`${opt.provider}::${opt.value}`) ?? byId.get(opt.value)
      if (matched) {
        return {
          ...matched,
          isFree: opt.free,
          modalities: opt.modalities,
        }
      }
      return {
        rank: 0,
        id: opt.value,
        name: opt.rawLabel,
        provider: opt.provider,
        isFree: opt.free,
        modalities: opt.modalities,
        contextWindow: '—',
        overallScore: 0,
        codingScore: 0,
        reasoningScore: 0,
        visionScore: 0,
        speedLabel: 'Đang kích hoạt',
        summary: 'Model đang được kích hoạt trong Chat AI (cấu hình tại Settings).',
      }
    })
    items.sort((a, b) => b.overallScore - a.overallScore || a.name.localeCompare(b.name))
    return items.map((item, idx) => ({ ...item, rank: idx + 1 }))
  }, [availableModelOptions, ranking])

  const filteredRanking = activeRankingEntries.filter((r) => {
    if (rankingFreeOnly && !r.isFree) return false
    if (rankingModality !== 'all' && !r.modalities.includes(rankingModality)) return false
    return true
  })

  return {
    filteredRanking, activeRankingEntries, setRankingFreeOnly, rankingFreeOnly,
    setRankingModality, rankingModality, loadingRanking,
  }
}
