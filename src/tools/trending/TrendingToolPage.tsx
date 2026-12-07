import { useCallback, useEffect, useMemo, useState, type FormEvent, type MouseEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import {
  AlertTriangle,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  Clock,
  Code2,
  Copy,
  ExternalLink,
  Flame,
  GitFork,
  Loader2,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Star,
  X,
} from 'lucide-react'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUiStore } from '@/shared/store/uiStore'
import { cn } from '@/shared/utils/cn'
import { createNote } from '@/tools/notes/services/noteService'
import {
  importTrendingRepoAsSkill,
  listSkills,
  normalizeRepoUrl,
} from '@/tools/skills/skillService'
import {
  OBSCURA_FALLBACK_REPO,
  SPOTLIGHT_REPO_FULL_NAME,
  fetchGithubTrending,
  pinTrendingRepo,
  unpinTrendingRepo,
} from './trendingService'
import type { TrendingRepo, TrendingResponse, TrendingSince } from './types'

const SINCE_OPTIONS: Array<{ value: TrendingSince; label: string }> = [
  { value: 'daily', label: 'Hôm nay' },
  { value: 'weekly', label: 'Tuần này' },
  { value: 'monthly', label: 'Tháng này' },
]

const LANGUAGE_FILTERS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Tất cả' },
  { value: 'Rust', label: 'Rust' },
  { value: 'TypeScript', label: 'TypeScript' },
  { value: 'Python', label: 'Python' },
  { value: 'Go', label: 'Go' },
  { value: 'JavaScript', label: 'JavaScript' },
  { value: 'C++', label: 'C++' },
  { value: 'Zig', label: 'Zig' },
]

const LANGUAGE_COLORS: Record<string, string> = {
  rust: '#dea584',
  typescript: '#3178c6',
  python: '#3572a5',
  go: '#00add8',
  javascript: '#f1e05a',
  'c++': '#f34b7d',
  c: '#555555',
  zig: '#ec915c',
  java: '#b07219',
  'c#': '#178600',
  swift: '#f05138',
  kotlin: '#a97bff',
  ruby: '#701516',
  php: '#4f5d95',
  shell: '#89e051',
  html: '#e34c26',
  css: '#563d7c',
  vue: '#41b883',
  svelte: '#ff3e00',
}

function getLanguageColor(language: string | null): string {
  if (!language) return '#8e8b82'
  return LANGUAGE_COLORS[language.toLowerCase()] ?? '#cc785c'
}

function formatCompactCount(count: number): string {
  if (!Number.isFinite(count) || count < 0) return '0'
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(1).replace(/\.0$/, '')}k`
  }
  return count.toLocaleString('en-US')
}

function formatFetchedTime(ts: number | undefined): string {
  if (!ts) return '—'
  try {
    return new Date(ts).toLocaleTimeString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return '—'
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function buildRepoNoteHtml(repo: TrendingRepo, since: TrendingSince): string {
  const sinceLabel = SINCE_OPTIONS.find((s) => s.value === since)?.label ?? since
  const safeName = escapeHtml(repo.fullName)
  const safeUrl = escapeHtml(repo.htmlUrl)
  const safeDesc = escapeHtml(repo.description || 'Không có mô tả.')
  const safeLang = escapeHtml(repo.language ?? 'Không xác định')
  const safePinNote = repo.pinNote ? `<p><strong>Ghi chú ghim:</strong> ${escapeHtml(repo.pinNote)}</p>` : ''
  const topicsHtml =
    repo.topics.length > 0
      ? `<p><strong>Topics:</strong> ${repo.topics.map((t) => `<code>${escapeHtml(t)}</code>`).join(' ')}</p>`
      : ''

  return [
    `<h2>${safeName}</h2>`,
    `<p><strong>GitHub:</strong> <a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeUrl}</a></p>`,
    `<p>${safeDesc}</p>`,
    safePinNote,
    `<ul>`,
    `<li><strong>Xếp hạng Trending (${escapeHtml(sinceLabel)}):</strong> #${repo.rank}</li>`,
    `<li><strong>Ngôn ngữ:</strong> ${safeLang}</li>`,
    `<li><strong>Stars:</strong> ${repo.stargazersCount.toLocaleString('en-US')}</li>`,
    `<li><strong>Forks:</strong> ${repo.forksCount.toLocaleString('en-US')}</li>`,
    `</ul>`,
    topicsHtml,
    `<p><em>Lưu từ GitHub Trending lúc ${escapeHtml(new Date().toLocaleString('vi-VN'))}</em></p>`,
  ]
    .filter(Boolean)
    .join('')
}

function handleCardMouseMove(e: MouseEvent<HTMLElement>) {
  const card = e.currentTarget
  const rect = card.getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  const px = x / Math.max(1, rect.width) - 0.5
  const py = y / Math.max(1, rect.height) - 0.5
  card.style.setProperty('--mx', `${x.toFixed(1)}px`)
  card.style.setProperty('--my', `${y.toFixed(1)}px`)
  card.style.setProperty('--rx', `${(-py * 3.5).toFixed(2)}deg`)
  card.style.setProperty('--ry', `${(px * 4.5).toFixed(2)}deg`)
}

function handleCardMouseLeave(e: MouseEvent<HTMLElement>) {
  const card = e.currentTarget
  card.style.setProperty('--rx', '0deg')
  card.style.setProperty('--ry', '0deg')
}

export default function TrendingToolPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const setEditingNoteId = useUiStore((s) => s.setEditingNoteId)
  const isAdmin = user?.role === 'admin'

  const [since, setSince] = useState<TrendingSince>('daily')
  const [language, setLanguage] = useState<string>('')
  const [keyword, setKeyword] = useState<string>('')

  const [data, setData] = useState<TrendingResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [copiedRepo, setCopiedRepo] = useState<string | null>(null)
  const [savingNoteRepos, setSavingNoteRepos] = useState<Set<string>>(new Set())
  const [savedNoteIds, setSavedNoteIds] = useState<Record<string, string>>({})
  const [existingSkillRepoUrls, setExistingSkillRepoUrls] = useState<Set<string>>(new Set())
  const [addingSkillRepos, setAddingSkillRepos] = useState<Set<string>>(new Set())

  // Admin pin controls
  const [pinInput, setPinInput] = useState('')
  const [pinNoteInput, setPinNoteInput] = useState('')
  const [pinSubmitting, setPinSubmitting] = useState(false)
  const [togglingPinRepos, setTogglingPinRepos] = useState<Set<string>>(new Set())

  const loadTrending = useCallback(
    async (targetLang: string, targetSince: TrendingSince, forceRefresh = false) => {
      if (forceRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setError(null)

      try {
        const res = await fetchGithubTrending(targetLang, targetSince, forceRefresh)
        setData(res)
      } catch (err) {
        const message = (err as Error).message || 'Không thể tải danh sách GitHub Trending.'
        setError(message)
        toast.error(message)
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [],
  )

  useEffect(() => {
    void loadTrending(language, since, false)
  }, [language, since, loadTrending])

  useEffect(() => {
    let active = true
    void listSkills()
      .then((res) => {
        if (!active) return
        setExistingSkillRepoUrls(
          new Set(
            res.skills
              .map((s) => normalizeRepoUrl(s.repoUrl))
              .filter(Boolean),
          ),
        )
      })
      .catch(() => {
        // Non-blocking
      })
    return () => {
      active = false
    }
  }, [])

  const spotlightRepo = useMemo<TrendingRepo>(() => {
    const items = data?.items ?? []
    const found = items.find(
      (item) => item.fullName.toLowerCase() === SPOTLIGHT_REPO_FULL_NAME,
    )
    if (!found) return OBSCURA_FALLBACK_REPO
    return {
      ...found,
      rank: 1,
      pinned: true,
      description: found.description || OBSCURA_FALLBACK_REPO.description,
      language: found.language ?? OBSCURA_FALLBACK_REPO.language,
      topics: found.topics.length > 0 ? found.topics : OBSCURA_FALLBACK_REPO.topics,
    }
  }, [data])

  const otherRepos = useMemo<TrendingRepo[]>(() => {
    const items = data?.items ?? []
    return items
      .filter((item) => item.fullName.toLowerCase() !== SPOTLIGHT_REPO_FULL_NAME)
      .map((item, idx) => ({
        ...item,
        rank: item.rank > 1 ? item.rank : idx + 2,
      }))
  }, [data])

  const customPinnedRepos = useMemo<TrendingRepo[]>(() => {
    return otherRepos.filter((item) => item.pinned)
  }, [otherRepos])

  const filteredGridRepos = useMemo<TrendingRepo[]>(() => {
    const q = keyword.trim().toLowerCase()
    if (!q) return otherRepos
    return otherRepos.filter((repo) => {
      return (
        repo.fullName.toLowerCase().includes(q) ||
        repo.name.toLowerCase().includes(q) ||
        repo.owner.toLowerCase().includes(q) ||
        repo.description.toLowerCase().includes(q) ||
        (repo.language?.toLowerCase().includes(q) ?? false) ||
        repo.topics.some((topic) => topic.toLowerCase().includes(q))
      )
    })
  }, [otherRepos, keyword])

  async function handleCopyUrl(repo: TrendingRepo) {
    try {
      await navigator.clipboard.writeText(repo.htmlUrl)
      setCopiedRepo(repo.fullName)
      toast.success(`Đã sao chép URL ${repo.fullName}`)
      window.setTimeout(() => {
        setCopiedRepo((prev) => (prev === repo.fullName ? null : prev))
      }, 2000)
    } catch {
      toast.error('Không thể sao chép vào clipboard.')
    }
  }

  function handleOpenSavedNote(noteId: string) {
    setEditingNoteId(noteId)
    navigate('/tools/notes')
  }

  async function handleAddRepoToSkills(repo: TrendingRepo) {
    const normalized = normalizeRepoUrl(repo.htmlUrl)
    if (existingSkillRepoUrls.has(normalized)) {
      navigate('/tools/skills')
      return
    }
    setAddingSkillRepos((prev) => new Set(prev).add(repo.fullName))
    try {
      const created = await importTrendingRepoAsSkill(repo)
      setExistingSkillRepoUrls((prev) => {
        const next = new Set(prev)
        next.add(normalized)
        if (created.repoUrl) next.add(normalizeRepoUrl(created.repoUrl))
        return next
      })
      toast.success(
        (t) => (
          <div className="flex items-center gap-3">
            <span className="text-sm">
              Đã thêm <strong>{created.name}</strong> ({created.category}) vào Skills
            </span>
            <button
              type="button"
              onClick={() => {
                toast.dismiss(t.id)
                navigate('/tools/skills')
              }}
              className="shrink-0 rounded-lg bg-primary px-2.5 py-1 text-xs font-medium text-white transition hover:bg-primary-hover"
            >
              Mở Skills
            </button>
          </div>
        ),
        { duration: 5000 },
      )
    } catch (err) {
      toast.error((err as Error).message || 'Không thể thêm repo vào Skills.')
    } finally {
      setAddingSkillRepos((prev) => {
        const next = new Set(prev)
        next.delete(repo.fullName)
        return next
      })
    }
  }

  async function handleSaveToNote(repo: TrendingRepo) {
    const existingNoteId = savedNoteIds[repo.fullName]
    if (existingNoteId) {
      handleOpenSavedNote(existingNoteId)
      return
    }

    if (!user?.uid) {
      toast.error('Vui lòng đăng nhập để lưu vào Note.')
      return
    }

    setSavingNoteRepos((prev) => new Set(prev).add(repo.fullName))
    try {
      const tags = Array.from(
        new Set([
          'github-trending',
          ...(repo.language ? [repo.language.toLowerCase()] : []),
          ...repo.topics.slice(0, 3).map((t) => t.toLowerCase()),
        ]),
      )

      const noteId = await createNote(user.uid, {
        title: `GitHub: ${repo.fullName}`,
        content: buildRepoNoteHtml(repo, since),
        tags,
        type: 'note',
      })

      setSavedNoteIds((prev) => ({ ...prev, [repo.fullName]: noteId }))
      toast.success(
        (t) => (
          <div className="flex items-center gap-3">
            <span className="text-sm">Đã lưu {repo.fullName} vào Note</span>
            <button
              type="button"
              onClick={() => {
                toast.dismiss(t.id)
                handleOpenSavedNote(noteId)
              }}
              className="shrink-0 rounded-lg bg-primary px-2.5 py-1 text-xs font-medium text-white transition hover:bg-primary-hover"
            >
              Mở Note
            </button>
          </div>
        ),
        { duration: 5000 },
      )
    } catch (err) {
      toast.error((err as Error).message || 'Không thể lưu repo vào Note.')
    } finally {
      setSavingNoteRepos((prev) => {
        const next = new Set(prev)
        next.delete(repo.fullName)
        return next
      })
    }
  }

  async function handleAdminPinSubmit(e: FormEvent) {
    e.preventDefault()
    if (!isAdmin) return
    const target = pinInput.trim()
    if (!target) {
      toast.error('Vui lòng nhập owner/repo cần ghim.')
      return
    }

    setPinSubmitting(true)
    try {
      await pinTrendingRepo(target, pinNoteInput.trim() || undefined)
      toast.success(`Đã ghim ${target} lên danh sách Trending`)
      setPinInput('')
      setPinNoteInput('')
      await loadTrending(language, since, true)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể ghim repository.')
    } finally {
      setPinSubmitting(false)
    }
  }

  async function handleTogglePinRepo(repo: TrendingRepo) {
    if (!isAdmin) return
    if (repo.fullName.toLowerCase() === SPOTLIGHT_REPO_FULL_NAME) return

    setTogglingPinRepos((prev) => new Set(prev).add(repo.fullName))
    try {
      if (repo.pinned) {
        await unpinTrendingRepo(repo.fullName)
        toast.success(`Đã bỏ ghim ${repo.fullName}`)
      } else {
        await pinTrendingRepo(repo.fullName)
        toast.success(`Đã ghim ${repo.fullName}`)
      }
      await loadTrending(language, since, true)
    } catch (err) {
      toast.error((err as Error).message || 'Không thể cập nhật trạng thái ghim.')
    } finally {
      setTogglingPinRepos((prev) => {
        const next = new Set(prev)
        next.delete(repo.fullName)
        return next
      })
    }
  }

  return (
    <div className="w-full flex-1 overflow-y-auto px-3 py-4 sm:px-6 sm:py-6 animate-fade-in-up">
      <div className="flex w-full flex-col gap-5">
        {/* Header */}
        <section className="glass-card-pro rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/80 sm:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="animate-badge-pulse inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
                  <Flame size={12} className="animate-shimmer-glow" />
                  GitHub Trending
                </span>
                {data && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-canvas/80 px-2.5 py-1 text-[11px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark/60 dark:text-gray-300">
                    <Clock size={12} />
                    Cập nhật {formatFetchedTime(data.fetchedAt)}
                    {data.cached ? ' · Cache' : ' · Trực tiếp'}
                  </span>
                )}
                {isAdmin && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-teal/30 bg-accent-teal/10 px-2.5 py-1 text-[11px] font-medium text-accent-teal">
                    <Shield size={12} />
                    Admin Pin Mode
                  </span>
                )}
              </div>
              <h1 className="font-serif text-3xl font-normal tracking-tight text-ink dark:text-gray-100 sm:text-4xl">
                GitHub Trending Explorer
              </h1>
              <p className="text-sm text-ink-muted dark:text-gray-400">
                Theo dõi các repository nổi bật theo ngày, tuần, tháng và lưu nhanh vào Notes của bạn.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void loadTrending(language, since, true)}
                disabled={loading || refreshing}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-primary-hover active:scale-95 disabled:opacity-60"
              >
                <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} />
                <span>{refreshing ? 'Đang làm mới...' : 'Làm mới'}</span>
              </button>
            </div>
          </div>
        </section>

        {/* Warning or Error Banner */}
        {data?.warning && (
          <div className="flex items-start gap-3 rounded-2xl border border-warning/35 bg-warning/10 px-4 py-3 text-sm text-ink dark:text-amber-200">
            <AlertTriangle size={18} className="mt-0.5 shrink-0 text-warning" />
            <div className="flex-1">{data.warning}</div>
          </div>
        )}

        {error && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-error/35 bg-error/10 px-4 py-3 text-sm text-error">
            <div className="flex items-center gap-2.5">
              <AlertTriangle size={18} className="shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadTrending(language, since, true)}
              className="rounded-lg border border-error/40 bg-canvas/80 px-3 py-1.5 text-xs font-medium text-error transition hover:bg-error/15 dark:bg-dark/60"
            >
              Thử lại
            </button>
          </div>
        )}

        {/* #1 Pinned Spotlight Card */}
        <section
          onMouseMove={handleCardMouseMove}
          onMouseLeave={handleCardMouseLeave}
          className="glass-card-pro animate-stagger-1 rounded-2xl border border-primary/40 bg-gradient-to-br from-primary/10 via-canvas-card/90 to-accent-teal/10 p-5 backdrop-blur-xl shadow-md dark:border-primary/35 dark:from-primary/15 dark:via-dark-elevated/95 dark:to-accent-teal/10 sm:p-6"
        >
          <div className="relative z-10 flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-white shadow-sm">
                  <Pin size={12} />
                  Pinned #1
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-amber/35 bg-accent-amber/15 px-2.5 py-1 text-xs font-medium text-amber-800 dark:text-accent-amber">
                  <Flame size={13} />
                  Spotlight
                </span>
                {spotlightRepo.language && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-canvas/85 px-2.5 py-1 text-xs font-medium text-ink dark:border-gray-700 dark:bg-dark/70 dark:text-gray-200">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: getLanguageColor(spotlightRepo.language) }}
                    />
                    {spotlightRepo.language}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span
                  title={`${spotlightRepo.stargazersCount.toLocaleString('en-US')} stars`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-hairline/80 bg-canvas/85 px-3 py-1.5 text-xs font-semibold text-ink dark:border-gray-700 dark:bg-dark/70 dark:text-gray-100"
                >
                  <Star size={14} className="fill-accent-amber text-accent-amber" />
                  {spotlightRepo.stargazersCount > 0
                    ? formatCompactCount(spotlightRepo.stargazersCount)
                    : '—'}
                </span>
                <span
                  title={`${spotlightRepo.forksCount.toLocaleString('en-US')} forks`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-hairline/80 bg-canvas/85 px-3 py-1.5 text-xs font-semibold text-ink dark:border-gray-700 dark:bg-dark/70 dark:text-gray-100"
                >
                  <GitFork size={14} className="text-accent-teal" />
                  {spotlightRepo.forksCount > 0
                    ? formatCompactCount(spotlightRepo.forksCount)
                    : '—'}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Sparkles size={18} className="shrink-0 text-primary" />
                <h2 className="font-mono text-xl font-semibold tracking-tight text-ink dark:text-gray-50 sm:text-2xl">
                  {spotlightRepo.fullName}
                </h2>
              </div>

              {spotlightRepo.pinNote && (
                <p className="inline-flex items-center gap-1.5 rounded-lg border border-primary/25 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                  <Pin size={12} />
                  {spotlightRepo.pinNote}
                </p>
              )}

              <p className="max-w-3xl text-sm leading-relaxed text-ink-body dark:text-gray-300 sm:text-base">
                {spotlightRepo.description}
              </p>

              {spotlightRepo.topics.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {spotlightRepo.topics.slice(0, 8).map((topic) => (
                    <span
                      key={topic}
                      className="rounded-full border border-hairline/80 bg-canvas/80 px-2.5 py-0.5 text-[11px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark/60 dark:text-gray-300"
                    >
                      #{topic}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <a
                href={spotlightRepo.htmlUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-primary-hover active:scale-95"
              >
                <ExternalLink size={15} />
                <span>Mở GitHub</span>
              </a>

              <button
                type="button"
                onClick={() => void handleCopyUrl(spotlightRepo)}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-hairline bg-canvas/90 px-3.5 py-2 text-sm font-medium text-ink-body transition hover:bg-canvas-strong dark:border-gray-700 dark:bg-dark/80 dark:text-gray-200 dark:hover:bg-dark-soft"
              >
                {copiedRepo === spotlightRepo.fullName ? (
                  <Check size={15} className="text-success" />
                ) : (
                  <Copy size={15} />
                )}
                <span>{copiedRepo === spotlightRepo.fullName ? 'Đã sao chép' : 'Sao chép URL'}</span>
              </button>

              <button
                type="button"
                disabled={savingNoteRepos.has(spotlightRepo.fullName)}
                onClick={() => void handleSaveToNote(spotlightRepo)}
                className={cn(
                  'inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-medium transition disabled:opacity-60',
                  savedNoteIds[spotlightRepo.fullName]
                    ? 'border-success/40 bg-success/15 text-success hover:bg-success/20'
                    : 'border-accent-teal/40 bg-accent-teal/15 text-accent-teal hover:bg-accent-teal/25',
                )}
              >
                {savingNoteRepos.has(spotlightRepo.fullName) ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : savedNoteIds[spotlightRepo.fullName] ? (
                  <BookmarkCheck size={15} />
                ) : (
                  <BookmarkPlus size={15} />
                )}
                <span>
                  {savedNoteIds[spotlightRepo.fullName] ? 'Đã lưu · Mở Note' : 'Lưu vào Note'}
                </span>
              </button>

              <button
                type="button"
                disabled={addingSkillRepos.has(spotlightRepo.fullName)}
                onClick={() => void handleAddRepoToSkills(spotlightRepo)}
                className={cn(
                  'inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-medium transition disabled:opacity-60',
                  existingSkillRepoUrls.has(normalizeRepoUrl(spotlightRepo.htmlUrl))
                    ? 'border-success/40 bg-success/15 text-success hover:bg-success/20'
                    : 'border-primary/40 bg-primary/10 text-primary hover:bg-primary/20',
                )}
              >
                {addingSkillRepos.has(spotlightRepo.fullName) ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : existingSkillRepoUrls.has(normalizeRepoUrl(spotlightRepo.htmlUrl)) ? (
                  <Check size={15} />
                ) : (
                  <Sparkles size={15} />
                )}
                <span>
                  {existingSkillRepoUrls.has(normalizeRepoUrl(spotlightRepo.htmlUrl))
                    ? 'Đã có · Mở Skills'
                    : 'Thêm vào Skills'}
                </span>
              </button>
            </div>
          </div>
        </section>

        {/* Controls Bar */}
        <section className="glass-card-pro rounded-2xl border border-hairline/80 bg-canvas-card/75 p-4 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/75">
          <div className="flex flex-col gap-3.5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              {/* Since segmented selector */}
              <div className="inline-flex w-fit rounded-xl border border-hairline bg-canvas/85 p-1 dark:border-gray-700 dark:bg-dark/70">
                {SINCE_OPTIONS.map((opt) => {
                  const active = since === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setSince(opt.value)}
                      className={cn(
                        'rounded-lg px-3.5 py-1.5 text-xs font-medium transition sm:text-sm',
                        active
                          ? 'bg-primary text-white shadow-sm'
                          : 'text-ink-muted hover:text-ink dark:text-gray-400 dark:hover:text-gray-200',
                      )}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>

              {/* Local keyword search */}
              <div className="relative w-full lg:max-w-xs">
                <Search
                  size={15}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
                />
                <input
                  type="text"
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder="Lọc theo tên, mô tả, topic..."
                  className="w-full rounded-xl border border-hairline bg-canvas/90 py-2 pl-9 pr-9 text-sm text-ink placeholder:text-ink-muted-soft focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-dark/80 dark:text-gray-100"
                />
                {keyword && (
                  <button
                    type="button"
                    onClick={() => setKeyword('')}
                    aria-label="Xóa từ khóa"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-ink-muted hover:text-ink dark:hover:text-gray-200"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            {/* Language filter pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 inline-flex items-center gap-1 text-xs font-medium text-ink-muted">
                <Code2 size={14} />
                Ngôn ngữ:
              </span>
              {LANGUAGE_FILTERS.map((lang) => {
                const active = language === lang.value
                return (
                  <button
                    key={lang.label}
                    type="button"
                    onClick={() => setLanguage(lang.value)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition',
                      active
                        ? 'border-primary bg-primary text-white shadow-sm'
                        : 'border-hairline bg-canvas/80 text-ink-body hover:border-primary/40 hover:text-ink dark:border-gray-700 dark:bg-dark/70 dark:text-gray-300 dark:hover:text-white',
                    )}
                  >
                    {lang.value && (
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{
                          backgroundColor: active ? '#ffffff' : getLanguageColor(lang.value),
                        }}
                      />
                    )}
                    {lang.label}
                  </button>
                )
              })}
            </div>
          </div>
        </section>

        {/* Admin Pin Bar */}
        {isAdmin && (
          <section className="glass-card-pro rounded-2xl border border-accent-teal/35 bg-canvas-card/75 p-4 backdrop-blur-xl shadow-sm dark:border-accent-teal/30 dark:bg-dark-elevated/80">
            <form
              onSubmit={(e) => void handleAdminPinSubmit(e)}
              className="flex flex-col gap-3 sm:flex-row sm:items-center"
            >
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-accent-teal shrink-0">
                <Pin size={14} />
                <span>Admin Ghim Repo</span>
              </div>
              <input
                type="text"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="owner/repo (vd: vercel/next.js)"
                className="flex-1 rounded-xl border border-hairline bg-canvas/90 px-3 py-2 text-sm text-ink placeholder:text-ink-muted-soft focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-dark/80 dark:text-gray-100"
              />
              <input
                type="text"
                value={pinNoteInput}
                onChange={(e) => setPinNoteInput(e.target.value)}
                placeholder="Ghi chú ghim (tùy chọn)"
                className="flex-1 rounded-xl border border-hairline bg-canvas/90 px-3 py-2 text-sm text-ink placeholder:text-ink-muted-soft focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-dark/80 dark:text-gray-100"
              />
              <button
                type="submit"
                disabled={pinSubmitting}
                className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-accent-teal px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:opacity-90 disabled:opacity-60"
              >
                {pinSubmitting ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
                <span>Ghim repo</span>
              </button>
            </form>

            {customPinnedRepos.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-hairline/60 pt-3 dark:border-gray-800">
                <span className="text-xs text-ink-muted">Đang ghim thêm:</span>
                {customPinnedRepos.map((repo) => (
                  <span
                    key={repo.fullName}
                    className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
                  >
                    <Pin size={11} />
                    <span>{repo.fullName}</span>
                    <button
                      type="button"
                      disabled={togglingPinRepos.has(repo.fullName)}
                      onClick={() => void handleTogglePinRepo(repo)}
                      aria-label={`Bỏ ghim ${repo.fullName}`}
                      className="rounded-full p-0.5 transition hover:bg-primary/20 disabled:opacity-50"
                    >
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Trending Grid (#2..#N) */}
        {loading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-56 animate-pulse rounded-2xl border border-hairline/70 bg-canvas-card/60 p-5 dark:border-gray-800 dark:bg-dark-elevated/60"
              >
                <div className="flex justify-between">
                  <div className="h-5 w-20 rounded-full bg-canvas-strong dark:bg-dark-soft" />
                  <div className="h-5 w-24 rounded-full bg-canvas-strong dark:bg-dark-soft" />
                </div>
                <div className="mt-4 h-6 w-3/4 rounded-lg bg-canvas-strong dark:bg-dark-soft" />
                <div className="mt-3 h-4 w-full rounded bg-canvas-strong dark:bg-dark-soft" />
                <div className="mt-2 h-4 w-5/6 rounded bg-canvas-strong dark:bg-dark-soft" />
                <div className="mt-6 flex gap-2">
                  <div className="h-9 w-28 rounded-xl bg-canvas-strong dark:bg-dark-soft" />
                  <div className="h-9 w-28 rounded-xl bg-canvas-strong dark:bg-dark-soft" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredGridRepos.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-hairline bg-canvas-card/50 px-6 py-12 text-center dark:border-gray-800 dark:bg-dark-elevated/50">
            <Search size={28} className="text-ink-muted" />
            <div className="space-y-1">
              <p className="text-base font-medium text-ink dark:text-gray-100">
                {keyword
                  ? `Không tìm thấy repository phù hợp với "${keyword}"`
                  : 'Chưa có repository trending nào khác trong bộ lọc hiện tại.'}
              </p>
              <p className="text-sm text-ink-muted">
                {keyword
                  ? 'Thử xóa từ khóa tìm kiếm hoặc chọn ngôn ngữ khác.'
                  : 'Bạn có thể làm mới hoặc chuyển sang khoảng thời gian/ngôn ngữ khác.'}
              </p>
            </div>
            {keyword && (
              <button
                type="button"
                onClick={() => setKeyword('')}
                className="rounded-xl border border-hairline bg-canvas px-4 py-2 text-xs font-medium text-ink transition hover:bg-canvas-strong dark:border-gray-700 dark:bg-dark dark:text-gray-200"
              >
                Xóa bộ lọc từ khóa
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredGridRepos.map((repo, idx) => {
              const isSavingNote = savingNoteRepos.has(repo.fullName)
              const savedNoteId = savedNoteIds[repo.fullName]
              const isAddingSkill = addingSkillRepos.has(repo.fullName)
              const isInSkills = existingSkillRepoUrls.has(normalizeRepoUrl(repo.htmlUrl))
              const isTogglingPin = togglingPinRepos.has(repo.fullName)
              const staggerClass = `animate-stagger-${(idx % 5) + 1}`

              return (
                <article
                  key={repo.fullName}
                  onMouseMove={handleCardMouseMove}
                  onMouseLeave={handleCardMouseLeave}
                  className={cn(
                    'glass-card-pro flex flex-col justify-between rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 backdrop-blur-xl hover:border-primary/45 hover:shadow-lg dark:border-gray-800/80 dark:bg-dark-elevated/80',
                    repo.pinned && 'border-primary/40 dark:border-primary/35',
                    staggerClass,
                  )}
                >
                  <div className="relative z-10 flex flex-col gap-3">
                    {/* Card top badges & metrics */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center rounded-full border border-hairline bg-canvas/90 px-2.5 py-0.5 font-mono text-xs font-semibold text-ink dark:border-gray-700 dark:bg-dark/70 dark:text-gray-100">
                          #{repo.rank}
                        </span>
                        {repo.pinned && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                            <Pin size={10} />
                            Đã ghim
                          </span>
                        )}
                        {repo.language && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline/80 bg-canvas/75 px-2.5 py-0.5 text-[11px] font-medium text-ink-body dark:border-gray-700 dark:bg-dark/60 dark:text-gray-300">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: getLanguageColor(repo.language) }}
                            />
                            {repo.language}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 text-xs font-medium text-ink-muted shrink-0">
                        <span
                          title={`${repo.stargazersCount.toLocaleString('en-US')} stars`}
                          className="inline-flex items-center gap-1 text-ink dark:text-gray-200"
                        >
                          <Star size={13} className="fill-accent-amber text-accent-amber" />
                          {formatCompactCount(repo.stargazersCount)}
                        </span>
                        <span
                          title={`${repo.forksCount.toLocaleString('en-US')} forks`}
                          className="inline-flex items-center gap-1"
                        >
                          <GitFork size={13} className="text-accent-teal" />
                          {formatCompactCount(repo.forksCount)}
                        </span>
                      </div>
                    </div>

                    {/* Repo name & description */}
                    <div className="space-y-1.5">
                      <a
                        href={repo.htmlUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="block font-mono text-base font-semibold leading-snug text-ink transition hover:text-primary dark:text-gray-100 dark:hover:text-primary"
                      >
                        <span className="text-ink-muted font-normal">{repo.owner}/</span>
                        <span>{repo.name}</span>
                      </a>

                      {repo.pinNote && (
                        <p className="text-xs font-medium text-primary">{repo.pinNote}</p>
                      )}

                      <p className="line-clamp-3 text-sm leading-relaxed text-ink-muted dark:text-gray-400">
                        {repo.description || 'Chưa có mô tả từ repository.'}
                      </p>
                    </div>

                    {/* Topics */}
                    {repo.topics.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {repo.topics.slice(0, 4).map((topic) => (
                          <span
                            key={topic}
                            className="rounded-full border border-hairline/70 bg-canvas/70 px-2 py-0.5 text-[11px] text-ink-muted dark:border-gray-700 dark:bg-dark/60 dark:text-gray-300"
                          >
                            {topic}
                          </span>
                        ))}
                        {repo.topics.length > 4 && (
                          <span className="rounded-full px-1.5 py-0.5 text-[11px] text-ink-muted">
                            +{repo.topics.length - 4}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Card actions */}
                  <div className="relative z-10 mt-4 flex flex-wrap items-center gap-2 border-t border-hairline/60 pt-3 dark:border-gray-800">
                    <button
                      type="button"
                      disabled={isSavingNote}
                      onClick={() => void handleSaveToNote(repo)}
                      className={cn(
                        'inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition disabled:opacity-60',
                        savedNoteId
                          ? 'border-success/40 bg-success/15 text-success hover:bg-success/20'
                          : 'border-accent-teal/35 bg-accent-teal/10 text-accent-teal hover:bg-accent-teal/20',
                      )}
                    >
                      {isSavingNote ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : savedNoteId ? (
                        <BookmarkCheck size={14} />
                      ) : (
                        <BookmarkPlus size={14} />
                      )}
                      <span>{savedNoteId ? 'Đã lưu · Mở Note' : 'Lưu vào Note'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isAddingSkill}
                      onClick={() => void handleAddRepoToSkills(repo)}
                      className={cn(
                        'inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition disabled:opacity-60',
                        isInSkills
                          ? 'border-success/40 bg-success/15 text-success hover:bg-success/20'
                          : 'border-primary/35 bg-primary/10 text-primary hover:bg-primary/20',
                      )}
                    >
                      {isAddingSkill ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : isInSkills ? (
                        <Check size={13} />
                      ) : (
                        <Sparkles size={13} />
                      )}
                      <span>{isInSkills ? 'Đã có · Skills' : 'Thêm Skill'}</span>
                    </button>

                    <a
                      href={repo.htmlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas/85 px-3 py-1.5 text-xs font-medium text-ink-body transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark/70 dark:text-gray-200"
                    >
                      <ExternalLink size={13} />
                      <span>Mở GitHub</span>
                    </a>

                    {isAdmin && (
                      <button
                        type="button"
                        disabled={isTogglingPin}
                        onClick={() => void handleTogglePinRepo(repo)}
                        title={repo.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                        className={cn(
                          'inline-flex min-h-[36px] items-center justify-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-60',
                          repo.pinned
                            ? 'border-warning/40 bg-warning/15 text-warning hover:bg-warning/25'
                            : 'border-hairline bg-canvas/85 text-ink-muted hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark/70 dark:text-gray-300',
                        )}
                      >
                        {isTogglingPin ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : repo.pinned ? (
                          <PinOff size={13} />
                        ) : (
                          <Pin size={13} />
                        )}
                        <span className="hidden sm:inline">
                          {repo.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                        </span>
                      </button>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
