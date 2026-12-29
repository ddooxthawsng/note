import {
  Check,
  ChevronDown,
  Flame,
  GitFork,
  Loader2,
  Plus,
  Search,
  Star,
  X,
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import { Dialog, DialogContent, DialogTitle } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  TRENDING_LANGUAGE_OPTIONS,
  TRENDING_SINCE_OPTIONS,
  TRENDING_SORT_OPTIONS,
  TRENDING_TOPIC_PRESETS,
} from '@/tools/trending/trendingService'
import type { TrendingRepo, TrendingSince, TrendingSort } from '@/tools/trending/types'
import { normalizeRepoUrl } from '../skillService'

interface GithubTrendingImportModalProps {
  open: boolean
  trendingSince: TrendingSince
  trendingLanguage: string
  trendingSort: TrendingSort
  trendingTopic: string
  trendingKeyword: string
  trendingServerQ: string
  trendingLoading: boolean
  trendingLoadingMore: boolean
  trendingHasMore: boolean
  trendingPage: number
  filteredTrendingRepos: TrendingRepo[]
  existingRepoUrlSet: Set<string>
  importingRepos: Set<string>
  onClose: () => void
  onChangeSince: (since: TrendingSince) => void
  onChangeLanguage: (lang: string) => void
  onChangeSort: (sort: TrendingSort) => void
  onChangeTopic: (topic: string) => void
  onChangeKeyword: (kw: string) => void
  onSubmitSearch: (kw: string) => void
  onImportRepo: (repo: TrendingRepo) => void
  onLoadMore: () => void
}

export default function GithubTrendingImportModal({
  open,
  trendingSince,
  trendingLanguage,
  trendingSort,
  trendingTopic,
  trendingKeyword,
  trendingServerQ,
  trendingLoading,
  trendingLoadingMore,
  trendingHasMore,
  trendingPage,
  filteredTrendingRepos,
  existingRepoUrlSet,
  importingRepos,
  onClose,
  onChangeSince,
  onChangeLanguage,
  onChangeSort,
  onChangeTopic,
  onChangeKeyword,
  onSubmitSearch,
  onImportRepo,
  onLoadMore,
}: GithubTrendingImportModalProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogContent size="4xl" hideCloseButton className="max-h-[88dvh]">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Flame size={18} className="text-accent-text" />
            <DialogTitle className="text-xl font-normal text-ink">
              Kéo Skill từ GitHub Trending
            </DialogTitle>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-muted transition hover:bg-panel hover:text-ink"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-2 border-b border-line px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap rounded-xl border border-line bg-rail p-1">
              {TRENDING_SINCE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeSince(opt.value)}
                  className={cn(
                    'rounded-lg px-2.5 py-1 text-xs font-medium transition',
                    trendingSince === opt.value
                      ? 'bg-accent text-white'
                      : 'text-ink-muted hover:text-ink',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <CustomSelect
              ariaLabel="Ngôn ngữ Trending"
              size="sm"
              value={trendingLanguage}
              onChange={onChangeLanguage}
              options={TRENDING_LANGUAGE_OPTIONS.map((lang) => ({
                value: lang.value,
                label: lang.value ? lang.label : 'Tất cả ngôn ngữ',
              }))}
              className="min-w-[145px]"
            />

            <CustomSelect
              ariaLabel="Sắp xếp Trending"
              size="sm"
              value={trendingSort}
              onChange={(val) => onChangeSort(val as TrendingSort)}
              options={TRENDING_SORT_OPTIONS.map((s) => ({
                value: s.value,
                label: s.label,
              }))}
              className="min-w-[155px]"
            />

            <form
              onSubmit={(e) => {
                e.preventDefault()
                onSubmitSearch(trendingKeyword.trim())
              }}
              className="flex min-w-[210px] flex-1 items-center gap-1.5"
            >
              <div className="relative flex-1">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
                />
                <input
                  type="text"
                  value={trendingKeyword}
                  onChange={(e) => onChangeKeyword(e.target.value)}
                  placeholder="Lọc nhanh hoặc Enter tìm trên GitHub..."
                  className="w-full rounded-xl border border-line bg-rail py-1.5 pl-8 pr-7 text-xs text-ink outline-none focus:border-accent"
                />
                {(trendingKeyword || trendingServerQ) && (
                  <button
                    type="button"
                    onClick={() => {
                      onChangeKeyword('')
                      onSubmitSearch('')
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              <button
                type="submit"
                className="shrink-0 rounded-xl border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-xs font-medium text-accent-text hover:bg-accent/20"
              >
                Tìm
              </button>
            </form>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {TRENDING_TOPIC_PRESETS.map((tp) => (
              <button
                key={tp.label}
                type="button"
                onClick={() => onChangeTopic(tp.value)}
                className={cn(
                  'rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition',
                  trendingTopic === tp.value
                    ? 'border-status-ok bg-status-ok text-white'
                    : 'border-line bg-rail text-ink-muted hover:text-ink',
                )}
              >
                {tp.label}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {trendingLoading ? (
            <div className="flex h-48 items-center justify-center gap-2 text-sm text-ink-muted">
              <Loader2 size={18} className="animate-spin text-accent-text" />
              <span>Đang tải GitHub Trending...</span>
            </div>
          ) : filteredTrendingRepos.length === 0 ? (
            <div className="flex h-40 items-center justify-center text-sm text-ink-muted">
              Không có repository phù hợp.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {filteredTrendingRepos.map((repo) => {
                const alreadyAdded = existingRepoUrlSet.has(normalizeRepoUrl(repo.htmlUrl))
                const importing = importingRepos.has(repo.fullName)
                return (
                  <div
                    key={repo.fullName}
                    className="flex flex-col justify-between gap-2 rounded-xl border border-line bg-rail p-3"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <a
                          href={repo.htmlUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate font-mono text-xs font-semibold text-ink hover:text-accent-text"
                        >
                          {repo.fullName}
                        </a>
                        <div className="flex shrink-0 items-center gap-2 text-[11px] text-ink-muted">
                          <span className="inline-flex items-center gap-0.5">
                            <Star size={11} className="fill-status-warn text-status-warn" />
                            {repo.stargazersCount.toLocaleString('en-US')}
                          </span>
                          <span className="inline-flex items-center gap-0.5">
                            <GitFork size={11} className="text-status-ok" />
                            {repo.forksCount.toLocaleString('en-US')}
                          </span>
                        </div>
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs text-ink-muted">
                        {repo.description || 'Chưa có mô tả.'}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-1">
                        {repo.language && (
                          <span className="rounded-md bg-ground px-1.5 py-0.5 text-[10px] font-medium text-ink-body">
                            {repo.language}
                          </span>
                        )}
                        {repo.topics.slice(0, 2).map((t) => (
                          <span
                            key={t}
                            className="rounded-md border border-line px-1.5 py-0.5 text-[10px] text-ink-muted"
                          >
                            #{t}
                          </span>
                        ))}
                      </div>

                      <button
                        type="button"
                        disabled={alreadyAdded || importing}
                        onClick={() => onImportRepo(repo)}
                        className={cn(
                          'inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                          alreadyAdded
                            ? 'border border-status-ok/40 bg-status-ok/15 text-status-ok'
                            : 'bg-accent text-white hover:bg-accent-hover disabled:opacity-60',
                        )}
                      >
                        {importing ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : alreadyAdded ? (
                          <Check size={12} />
                        ) : (
                          <Plus size={12} />
                        )}
                        <span>{alreadyAdded ? 'Đã có' : 'Kéo vào Vault'}</span>
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {!trendingLoading && trendingHasMore && trendingPage < 10 && (
            <div className="mt-4 flex justify-center">
              <button
                type="button"
                disabled={trendingLoadingMore}
                onClick={onLoadMore}
                className="inline-flex items-center gap-1.5 rounded-xl border border-accent/40 bg-accent/10 px-4 py-2 text-xs font-medium text-accent-text transition hover:bg-accent/20 disabled:opacity-60"
              >
                {trendingLoadingMore ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <ChevronDown size={14} />
                )}
                <span>
                  {trendingLoadingMore
                    ? 'Đang tải thêm...'
                    : `Tải thêm Top 60 Repos tiếp theo (Trang ${trendingPage + 1})`}
                </span>
              </button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
