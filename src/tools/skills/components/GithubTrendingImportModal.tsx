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
  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 backdrop-blur-sm animate-fade-in"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas shadow-2xl dark:border-gray-800 dark:bg-dark-elevated animate-scale-in">
        <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5 dark:border-gray-800">
          <div className="flex items-center gap-2">
            <Flame size={18} className="text-primary" />
            <h2 className="font-serif text-xl font-normal text-ink dark:text-gray-100">
              Kéo Skill từ GitHub Trending
            </h2>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-muted transition hover:bg-canvas-card hover:text-ink dark:hover:bg-dark"
          >
            <X size={18} />
          </button>
        </div>

        <div className="space-y-2 border-b border-hairline/70 px-5 py-3 dark:border-gray-800">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap rounded-xl border border-hairline bg-canvas-soft p-1 dark:border-gray-700 dark:bg-dark">
              {TRENDING_SINCE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeSince(opt.value)}
                  className={cn(
                    'rounded-lg px-2.5 py-1 text-xs font-medium transition',
                    trendingSince === opt.value
                      ? 'bg-primary text-white'
                      : 'text-ink-muted hover:text-ink dark:text-gray-300',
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
                  className="w-full rounded-xl border border-hairline bg-canvas-soft py-1.5 pl-8 pr-7 text-xs text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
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
                className="shrink-0 rounded-xl border border-primary/40 bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-primary/20"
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
                    ? 'border-accent-teal bg-accent-teal text-white'
                    : 'border-hairline bg-canvas-soft text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-300',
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
              <Loader2 size={18} className="animate-spin text-primary" />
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
                    className="flex flex-col justify-between gap-2 rounded-xl border border-hairline/80 bg-canvas-soft/70 p-3 dark:border-gray-800 dark:bg-dark/60"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <a
                          href={repo.htmlUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate font-mono text-xs font-semibold text-ink hover:text-primary dark:text-gray-100"
                        >
                          {repo.fullName}
                        </a>
                        <div className="flex shrink-0 items-center gap-2 text-[11px] text-ink-muted">
                          <span className="inline-flex items-center gap-0.5">
                            <Star size={11} className="fill-accent-amber text-accent-amber" />
                            {repo.stargazersCount.toLocaleString('en-US')}
                          </span>
                          <span className="inline-flex items-center gap-0.5">
                            <GitFork size={11} className="text-accent-teal" />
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
                          <span className="rounded-md bg-canvas px-1.5 py-0.5 text-[10px] font-medium text-ink-body dark:bg-dark-elevated dark:text-gray-300">
                            {repo.language}
                          </span>
                        )}
                        {repo.topics.slice(0, 2).map((t) => (
                          <span
                            key={t}
                            className="rounded-md border border-hairline/70 px-1.5 py-0.5 text-[10px] text-ink-muted dark:border-gray-700"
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
                            ? 'border border-success/40 bg-success/15 text-success'
                            : 'bg-primary text-white hover:bg-primary-hover disabled:opacity-60',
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
                className="inline-flex items-center gap-1.5 rounded-xl border border-primary/40 bg-primary/10 px-4 py-2 text-xs font-medium text-primary transition hover:bg-primary/20 disabled:opacity-60"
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
      </div>
    </div>
  )
}
