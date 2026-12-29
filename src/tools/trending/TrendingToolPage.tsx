import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { escapeHtml } from '@/shared/utils/format'
import {
  AlertTriangle,
  Bookmark,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Flame,
  GitFork,
  Info,
  Loader2,
  MoreHorizontal,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Terminal,
  Trash2,
  X,
} from 'lucide-react'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FloatingPopover,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/shared/ui'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUiStore } from '@/shared/store/uiStore'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { cn } from '@/shared/utils/cn'
import { confirmDialog } from '@/shared/utils/dialog'
import { saveBlob } from '@/shared/utils/download'
import { isSafeAnchorHref } from '@/shared/utils/sanitizeHtml'
import { createNote } from '@/tools/notes/services/noteService'
import {
  importTrendingRepoAsSkill,
  listSkills,
  normalizeRepoUrl,
} from '@/tools/skills/skillService'
import {
  OBSCURA_FALLBACK_REPO,
  SPOTLIGHT_REPO_FULL_NAME,
  TRENDING_LANGUAGE_OPTIONS,
  TRENDING_LIMIT_OPTIONS,
  TRENDING_MIN_STARS_OPTIONS,
  TRENDING_MODE_OPTIONS,
  TRENDING_SINCE_OPTIONS,
  TRENDING_SORT_OPTIONS,
  TRENDING_TOPIC_PRESETS,
  fetchGithubTrending,
  pinTrendingRepo,
  unpinTrendingRepo,
} from './trendingService'
import type {
  TrendingMode,
  TrendingRepo,
  TrendingResponse,
  TrendingSince,
  TrendingSort,
} from './types'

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
  sql: '#e38c00',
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

function formatShortDate(iso: string | undefined): string | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  const diffHours = Math.max(0, Math.floor((Date.now() - ms) / 3_600_000))
  if (diffHours < 1) return 'vừa push'
  if (diffHours < 24) return `${diffHours}h trước`
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays <= 30) return `${diffDays}d trước`
  try {
    return new Date(ms).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: '2-digit' })
  } catch {
    return null
  }
}

function buildRepoNoteHtml(repo: TrendingRepo, since: TrendingSince): string {
  const sinceLabel = TRENDING_SINCE_OPTIONS.find((s) => s.value === since)?.label ?? since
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
    repo.license ? `<li><strong>License:</strong> ${escapeHtml(repo.license)}</li>` : '',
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

  const remoteTrendingPrefs = useUserPrefsStore((s) => s.prefs.trending)
  const prefsHydratedUid = useUserPrefsStore((s) => s.hydratedUid)

  // Server query filters
  const [since, setSince] = useState<TrendingSince>(() =>
    remoteTrendingPrefs?.since === 'weekly' ||
    remoteTrendingPrefs?.since === 'monthly' ||
    remoteTrendingPrefs?.since === 'all'
      ? remoteTrendingPrefs.since
      : 'daily',
  )
  const [mode, setMode] = useState<TrendingMode>(() =>
    remoteTrendingPrefs?.mode === 'pushed' ? 'pushed' : 'created',
  )
  const [sort, setSort] = useState<TrendingSort>(() =>
    (remoteTrendingPrefs?.sort as TrendingSort) || 'stars',
  )
  const [language, setLanguage] = useState<string>(() => remoteTrendingPrefs?.language ?? '')
  const [topic, setTopic] = useState<string>('')
  const [minStars, setMinStars] = useState<number>(() =>
    typeof remoteTrendingPrefs?.minStars === 'number' ? remoteTrendingPrefs.minStars : 0,
  )
  const [limit, setLimit] = useState<number>(() =>
    typeof remoteTrendingPrefs?.limit === 'number' && remoteTrendingPrefs.limit > 0
      ? remoteTrendingPrefs.limit
      : 60,
  )
  const [serverQuery, setServerQuery] = useState<string>('')

  // Client instant filters
  const [keyword, setKeyword] = useState<string>('')
  const [hideInSkills, setHideInSkills] = useState<boolean>(() =>
    Boolean(remoteTrendingPrefs?.hideInSkills),
  )
  const [onlyWithLicense, setOnlyWithLicense] = useState<boolean>(() =>
    Boolean(remoteTrendingPrefs?.onlyWithLicense),
  )
  const [onlyBookmarked, setOnlyBookmarked] = useState<boolean>(false)
  const [filterOpen, setFilterOpen] = useState<boolean>(false)
  const [pinPopoverOpen, setPinPopoverOpen] = useState<boolean>(false)
  const [repoCtxMenu, setRepoCtxMenu] = useState<{
    repo: TrendingRepo
    x: number
    y: number
  } | null>(null)

  const bookmarkStorageKey = `tool-note:trending-bookmarks:${user?.uid ?? 'guest'}`
  const [bookmarkedRepos, setBookmarkedRepos] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(`tool-note:trending-bookmarks:${user?.uid ?? 'guest'}`)
      if (!raw) return new Set()
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed)
        ? new Set(parsed.filter((v): v is string => typeof v === 'string'))
        : new Set()
    } catch {
      return new Set()
    }
  })

  useEffect(() => {
    try {
      const raw = localStorage.getItem(bookmarkStorageKey)
      if (!raw) {
        setBookmarkedRepos(new Set())
        return
      }
      const parsed = JSON.parse(raw)
      setBookmarkedRepos(
        Array.isArray(parsed)
          ? new Set(parsed.filter((v): v is string => typeof v === 'string'))
          : new Set(),
      )
    } catch {
      setBookmarkedRepos(new Set())
    }
  }, [bookmarkStorageKey])

  const hydratedTrendingUidRef = useRef<string | null>(null)

  useEffect(() => {
    if (!user?.uid) {
      hydratedTrendingUidRef.current = null
      return
    }
    if (prefsHydratedUid !== user.uid) return
    if (hydratedTrendingUidRef.current === user.uid) return
    hydratedTrendingUidRef.current = user.uid
    if (!remoteTrendingPrefs) return
    if (
      remoteTrendingPrefs.since === 'daily' ||
      remoteTrendingPrefs.since === 'weekly' ||
      remoteTrendingPrefs.since === 'monthly' ||
      remoteTrendingPrefs.since === 'all'
    ) {
      setSince(remoteTrendingPrefs.since)
    }
    if (remoteTrendingPrefs.mode === 'created' || remoteTrendingPrefs.mode === 'pushed') {
      setMode(remoteTrendingPrefs.mode)
    }
    if (typeof remoteTrendingPrefs.sort === 'string' && remoteTrendingPrefs.sort) {
      setSort(remoteTrendingPrefs.sort as TrendingSort)
    }
    if (typeof remoteTrendingPrefs.language === 'string') {
      setLanguage(remoteTrendingPrefs.language)
    }
    if (typeof remoteTrendingPrefs.minStars === 'number') {
      setMinStars(remoteTrendingPrefs.minStars)
    }
    if (typeof remoteTrendingPrefs.limit === 'number' && remoteTrendingPrefs.limit > 0) {
      setLimit(remoteTrendingPrefs.limit)
    }
    if (typeof remoteTrendingPrefs.hideInSkills === 'boolean') {
      setHideInSkills(remoteTrendingPrefs.hideInSkills)
    }
    if (typeof remoteTrendingPrefs.onlyWithLicense === 'boolean') {
      setOnlyWithLicense(remoteTrendingPrefs.onlyWithLicense)
    }
  }, [prefsHydratedUid, remoteTrendingPrefs, user?.uid])

  // Results & pagination state
  const [data, setData] = useState<TrendingResponse | null>(null)
  const [loadedPages, setLoadedPages] = useState<number>(1)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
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

  const loadTrendingPage = useCallback(
    async (opts: { page?: number; append?: boolean; forceRefresh?: boolean } = {}) => {
      const targetPage = opts.page ?? 1
      const append = Boolean(opts.append && targetPage > 1)
      const forceRefresh = Boolean(opts.forceRefresh)

      if (append) {
        setLoadingMore(true)
      } else if (forceRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setError(null)

      try {
        const res = await fetchGithubTrending({
          language,
          since,
          mode,
          sort,
          topic,
          q: serverQuery,
          minStars,
          limit,
          page: targetPage,
          refresh: forceRefresh,
        })

        if (append) {
          setData((prev) => {
            if (!prev) return res
            const seen = new Set(prev.items.map((r) => r.fullName.toLowerCase()))
            const merged = [...prev.items]
            for (const item of res.items) {
              const key = item.fullName.toLowerCase()
              if (!seen.has(key)) {
                seen.add(key)
                merged.push({ ...item, rank: merged.length + 1 })
              }
            }
            return {
              ...res,
              items: merged,
            }
          })
        } else {
          setData(res)
        }
        setLoadedPages(targetPage)
      } catch (err) {
        const message = (err as Error).message || 'Không thể tải danh sách GitHub Trending.'
        setError(message)
        toast.error(message)
      } finally {
        setLoading(false)
        setLoadingMore(false)
        setRefreshing(false)
      }
    },
    [language, since, mode, sort, topic, serverQuery, minStars, limit],
  )

  useEffect(() => {
    void loadTrendingPage({ page: 1, append: false, forceRefresh: false })
  }, [loadTrendingPage])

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

  const activeSecondaryFilterCount =
    (mode !== 'created' && since !== 'all' ? 1 : 0) +
    (sort !== 'stars' ? 1 : 0) +
    (minStars > 0 ? 1 : 0) +
    (limit !== 60 ? 1 : 0) +
    (topic ? 1 : 0) +
    (hideInSkills ? 1 : 0) +
    (onlyWithLicense ? 1 : 0) +
    (onlyBookmarked ? 1 : 0)

  const hasCustomFilters =
    Boolean(language) ||
    Boolean(topic) ||
    Boolean(serverQuery) ||
    Boolean(keyword.trim()) ||
    since !== 'daily' ||
    mode !== 'created' ||
    sort !== 'stars' ||
    minStars > 0 ||
    limit !== 60 ||
    hideInSkills ||
    onlyWithLicense ||
    onlyBookmarked

  function persistBookmarks(next: Set<string>) {
    try {
      localStorage.setItem(bookmarkStorageKey, JSON.stringify(Array.from(next)))
    } catch {
      // Ignore storage quota errors
    }
  }

  function handleToggleBookmark(repo: TrendingRepo) {
    const key = repo.fullName.toLowerCase()
    const next = new Set(bookmarkedRepos)
    if (next.has(key)) {
      next.delete(key)
      toast.success(`Đã bỏ lưu Bookmark ${repo.fullName}`)
    } else {
      next.add(key)
      toast.success(`Đã lưu Bookmark ${repo.fullName}`)
    }
    setBookmarkedRepos(next)
    persistBookmarks(next)
  }

  async function handleClearAllBookmarks() {
    if (bookmarkedRepos.size === 0) return
    const ok = await confirmDialog(
      `Xoá tất cả ${bookmarkedRepos.size} Bookmark?`,
      'Danh sách repository đã đánh dấu Bookmark trên trình duyệt sẽ bị xoá.',
      'Xoá tất cả',
    )
    if (!ok) return
    const empty = new Set<string>()
    setBookmarkedRepos(empty)
    setOnlyBookmarked(false)
    persistBookmarks(empty)
    toast.success('Đã xoá toàn bộ Bookmark')
  }

  async function handleCopyGitClone(repo: TrendingRepo) {
    if (!isSafeAnchorHref(repo.htmlUrl)) {
      toast.error('URL repository không hợp lệ.')
      return
    }
    const cloneCmd = `git clone ${repo.htmlUrl.replace(/\.git$/i, '')}.git`
    try {
      await navigator.clipboard.writeText(cloneCmd)
      toast.success(`Đã copy lệnh git clone cho ${repo.fullName}`)
    } catch {
      toast.error('Không thể sao chép vào clipboard.')
    }
  }

  function handleExportTrendingJson() {
    const items = [spotlightRepo, ...filteredGridRepos]
    const payload = {
      exportedAt: new Date().toISOString(),
      filters: { since, mode, sort, language, topic, minStars, limit, serverQuery, onlyBookmarked },
      count: items.length,
      items,
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    saveBlob(blob, `github-trending-${since}-${new Date().toISOString().slice(0, 10)}.json`)
    toast.success(`Đã xuất ${items.length} repository ra file JSON`)
  }

  function openRepoContextMenu(e: MouseEvent<HTMLElement>, repo: TrendingRepo) {
    e.preventDefault()
    e.stopPropagation()
    setRepoCtxMenu({ repo, x: e.clientX, y: e.clientY })
  }

  function handleResetFilters() {
    setSince('daily')
    setMode('created')
    setSort('stars')
    setLanguage('')
    setTopic('')
    setMinStars(0)
    setLimit(60)
    setServerQuery('')
    setKeyword('')
    setHideInSkills(false)
    setOnlyWithLicense(false)
    setOnlyBookmarked(false)
    useUserPrefsStore.getState().patchPrefs('trending', {
      since: 'daily',
      mode: 'created',
      sort: 'stars',
      language: '',
      minStars: 0,
      limit: 60,
      hideInSkills: false,
      onlyWithLicense: false,
    })
  }

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault()
    setServerQuery(keyword.trim())
  }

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
    const isSameAsServer = q && q === serverQuery.trim().toLowerCase()

    return otherRepos.filter((repo) => {
      if (hideInSkills && existingSkillRepoUrls.has(normalizeRepoUrl(repo.htmlUrl))) {
        return false
      }
      if (onlyWithLicense && !repo.license) {
        return false
      }
      if (onlyBookmarked && !bookmarkedRepos.has(repo.fullName.toLowerCase())) {
        return false
      }
      if (!q || isSameAsServer) return true
      return (
        repo.fullName.toLowerCase().includes(q) ||
        repo.name.toLowerCase().includes(q) ||
        repo.owner.toLowerCase().includes(q) ||
        repo.description.toLowerCase().includes(q) ||
        (repo.language?.toLowerCase().includes(q) ?? false) ||
        repo.topics.some((t) => t.toLowerCase().includes(q))
      )
    })
  }, [
    otherRepos,
    keyword,
    serverQuery,
    hideInSkills,
    onlyWithLicense,
    onlyBookmarked,
    bookmarkedRepos,
    existingSkillRepoUrls,
  ])

  const customTopicActive =
    Boolean(topic) && !TRENDING_TOPIC_PRESETS.some((p) => p.value === topic)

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
      setPinPopoverOpen(false)
      await loadTrendingPage({ page: 1, forceRefresh: true })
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
      await loadTrendingPage({ page: 1, forceRefresh: true })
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
        {/* Header — compact single row with single solid primary CTA */}
        <section className="glass-card-pro rounded-2xl border border-hairline/80 bg-canvas-card/85 px-4 py-3 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/85">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-2">
                <Flame size={17} className="shrink-0 text-primary" />
                <h1 className="font-serif text-lg sm:text-xl font-normal tracking-tight text-ink dark:text-gray-100">
                  GitHub Trending
                </h1>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Thông tin GitHub Trending"
                      className="rounded-md p-1 text-ink-muted transition hover:bg-canvas hover:text-ink dark:hover:bg-dark"
                    >
                      <Info size={14} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" align="start" className="max-w-xs leading-relaxed">
                    Khám phá tới Top 1000 repository theo thời gian, lọc theo ngôn ngữ, chủ đề, mức sao. Chuột phải vào card để mở menu nhanh.
                  </TooltipContent>
                </Tooltip>
              </div>
              {data && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-canvas/80 px-2.5 py-0.5 text-[11px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark/60 dark:text-gray-300">
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      data.cached ? 'bg-ink-muted/60' : 'bg-emerald-500',
                    )}
                  />
                  <span className="font-mono">
                    Top {data.items.length}
                    {data.totalCount > data.items.length
                      ? ` / ${formatCompactCount(data.totalCount)}`
                      : ''}
                  </span>
                  <span>·</span>
                  <Clock size={11} />
                  <span>{formatFetchedTime(data.fetchedAt)}</span>
                </span>
              )}
              {bookmarkedRepos.size > 0 && (
                <button
                  type="button"
                  onClick={() => setOnlyBookmarked((prev) => !prev)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition',
                    onlyBookmarked
                      ? 'border-ink/25 bg-canvas-strong text-ink dark:border-gray-500 dark:bg-dark-soft dark:text-gray-100'
                      : 'border-hairline bg-canvas/80 text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark/60 dark:text-gray-300',
                  )}
                >
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      onlyBookmarked ? 'bg-primary' : 'bg-amber-500',
                    )}
                  />
                  <span>Bookmark ({bookmarkedRepos.size})</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {isAdmin && (
                <Popover open={pinPopoverOpen} onOpenChange={setPinPopoverOpen} modal={false}>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm" className="gap-1.5">
                      <Pin size={14} />
                      <span className="hidden sm:inline">Ghim repo</span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-80 space-y-3">
                    <div className="text-xs font-semibold text-ink dark:text-gray-100">
                      Admin Ghim Repository
                    </div>
                    <form
                      onSubmit={(e) => void handleAdminPinSubmit(e)}
                      className="space-y-2"
                    >
                      <input
                        type="text"
                        value={pinInput}
                        onChange={(e) => setPinInput(e.target.value)}
                        placeholder="owner/repo (vd: vercel/next.js)"
                        className="w-full rounded-lg border border-hairline bg-canvas/90 px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted-soft focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-dark/80 dark:text-gray-100"
                      />
                      <input
                        type="text"
                        value={pinNoteInput}
                        onChange={(e) => setPinNoteInput(e.target.value)}
                        placeholder="Ghi chú ghim (tùy chọn)"
                        className="w-full rounded-lg border border-hairline bg-canvas/90 px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted-soft focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-dark/80 dark:text-gray-100"
                      />
                      <Button
                        type="submit"
                        variant="secondary"
                        size="sm"
                        disabled={pinSubmitting}
                        className="w-full"
                      >
                        {pinSubmitting ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <Plus size={14} />
                        )}
                        <span>Ghim lên đầu</span>
                      </Button>
                    </form>
                    {customPinnedRepos.length > 0 && (
                      <div className="space-y-1.5 border-t border-hairline/70 pt-2 dark:border-gray-800">
                        <div className="text-[11px] font-medium text-ink-muted">Đang ghim:</div>
                        <div className="flex flex-wrap gap-1.5">
                          {customPinnedRepos.map((repo) => (
                            <span
                              key={repo.fullName}
                              className="inline-flex items-center gap-1 rounded-full border border-hairline bg-canvas px-2 py-0.5 text-[11px] text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                            >
                              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                              <span className="truncate max-w-[160px]">{repo.fullName}</span>
                              <button
                                type="button"
                                disabled={togglingPinRepos.has(repo.fullName)}
                                onClick={() => void handleTogglePinRepo(repo)}
                                aria-label={`Bỏ ghim ${repo.fullName}`}
                                className="rounded-full p-0.5 text-ink-muted hover:text-error disabled:opacity-50"
                              >
                                <X size={11} />
                              </button>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </PopoverContent>
                </Popover>
              )}

              <Button
                variant="primary"
                size="sm"
                onClick={() => void loadTrendingPage({ page: 1, forceRefresh: true })}
                disabled={loading || refreshing}
              >
                <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
                <span>{refreshing ? 'Đang làm mới...' : 'Làm mới'}</span>
              </Button>
            </div>
          </div>
        </section>

        {/* Compact 1-Row Filter Bar */}
        <section className="glass-card-pro rounded-2xl border border-hairline/80 bg-canvas-card/80 px-3 py-2.5 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/80">
          <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
            <form onSubmit={handleSearchSubmit} className="relative min-w-[200px] flex-1">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
              />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="Lọc nhanh hoặc Enter để tìm trên GitHub..."
                className="h-9 w-full rounded-xl border border-hairline bg-canvas/90 pl-8 pr-16 text-xs sm:text-sm text-ink placeholder:text-ink-muted-soft focus:border-primary focus:outline-none dark:border-gray-700 dark:bg-dark/80 dark:text-gray-100"
              />
              <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                {(keyword || serverQuery) && (
                  <button
                    type="button"
                    onClick={() => {
                      setKeyword('')
                      setServerQuery('')
                    }}
                    aria-label="Xóa từ khóa"
                    className="rounded-md p-1 text-ink-muted hover:text-ink dark:hover:text-gray-200"
                  >
                    <X size={13} />
                  </button>
                )}
                <button
                  type="submit"
                  aria-label="Tìm trực tiếp trên GitHub"
                  title="Tìm trực tiếp trên GitHub API"
                  className="rounded-md p-1 text-ink-muted transition hover:bg-canvas-strong hover:text-primary dark:hover:bg-dark-soft"
                >
                  <Search size={13} />
                </button>
              </div>
            </form>

            <CustomSelect
              ariaLabel="Khoảng thời gian"
              size="sm"
              value={since}
              onChange={(val) => {
                const next = val as TrendingSince
                setSince(next)
                useUserPrefsStore.getState().patchPrefs('trending', { since: next })
              }}
              options={TRENDING_SINCE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
              className="w-[132px] shrink-0"
            />

            <CustomSelect
              ariaLabel="Ngôn ngữ lập trình"
              size="sm"
              searchable
              searchPlaceholder="Tìm ngôn ngữ..."
              value={language}
              onChange={(val) => {
                setLanguage(val)
                useUserPrefsStore.getState().patchPrefs('trending', { language: val })
              }}
              options={TRENDING_LANGUAGE_OPTIONS.map((lang) => ({
                value: lang.value,
                label: lang.label,
              }))}
              className="w-[152px] shrink-0"
            />

            <Popover open={filterOpen} onOpenChange={setFilterOpen} modal={false}>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm" className="h-9 shrink-0 gap-1.5">
                  <SlidersHorizontal size={14} />
                  <span>Bộ lọc</span>
                  {activeSecondaryFilterCount > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-canvas-strong px-1.5 py-0.5 font-mono text-[10px] text-ink dark:bg-dark-soft dark:text-gray-100">
                      <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                      {activeSecondaryFilterCount}
                    </span>
                  )}
                  <ChevronDown size={13} className="opacity-70" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[320px] space-y-3.5 sm:w-[360px]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink dark:text-gray-100">
                    Bộ lọc nâng cao
                  </span>
                  {hasCustomFilters && (
                    <button
                      type="button"
                      onClick={handleResetFilters}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-primary"
                    >
                      <RotateCcw size={11} />
                      <span>Đặt lại</span>
                    </button>
                  )}
                </div>

                {since !== 'all' && (
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-ink-muted">Chế độ khám phá</label>
                    <div className="grid grid-cols-2 gap-1 rounded-lg border border-hairline bg-canvas/80 p-0.5 dark:border-gray-700 dark:bg-dark">
                      {TRENDING_MODE_OPTIONS.map((opt) => {
                        const active = mode === opt.value
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            title={opt.hint}
                            onClick={() => {
                              setMode(opt.value)
                              useUserPrefsStore.getState().patchPrefs('trending', { mode: opt.value })
                            }}
                            className={cn(
                              'inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium transition',
                              active
                                ? 'bg-canvas-strong text-ink dark:bg-dark-soft dark:text-gray-100'
                                : 'text-ink-muted hover:text-ink dark:text-gray-400',
                            )}
                          >
                            {active && <span className="h-1.5 w-1.5 rounded-full bg-primary" />}
                            <span>{opt.label}</span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-ink-muted">Sắp xếp</label>
                    <CustomSelect
                      ariaLabel="Sắp xếp theo"
                      size="sm"
                      value={sort}
                      onChange={(val) => {
                        setSort(val as TrendingSort)
                        useUserPrefsStore.getState().patchPrefs('trending', { sort: val })
                      }}
                      options={TRENDING_SORT_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                      className="w-full"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-ink-muted">Stars tối thiểu</label>
                    <CustomSelect
                      ariaLabel="Số sao tối thiểu"
                      size="sm"
                      value={String(minStars)}
                      onChange={(val) => {
                        const next = Number(val) || 0
                        setMinStars(next)
                        useUserPrefsStore.getState().patchPrefs('trending', { minStars: next })
                      }}
                      options={TRENDING_MIN_STARS_OPTIONS.map((o) => ({
                        value: String(o.value),
                        label: o.label,
                      }))}
                      className="w-full"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-ink-muted">Số lượng mỗi trang</label>
                  <CustomSelect
                    ariaLabel="Số lượng repo mỗi trang"
                    size="sm"
                    value={String(limit)}
                    onChange={(val) => {
                      const next = Number(val) || 60
                      setLimit(next)
                      useUserPrefsStore.getState().patchPrefs('trending', { limit: next })
                    }}
                    options={TRENDING_LIMIT_OPTIONS.map((o) => ({
                      value: String(o.value),
                      label: o.label,
                    }))}
                    className="w-full"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-medium text-ink-muted">Chủ đề / Ecosystem</label>
                  <div className="flex flex-wrap gap-1.5">
                    {TRENDING_TOPIC_PRESETS.map((tp) => {
                      const active = topic === tp.value
                      return (
                        <button
                          key={tp.label}
                          type="button"
                          onClick={() => setTopic(tp.value)}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition',
                            active
                              ? 'border-ink/25 bg-canvas-strong text-ink dark:border-gray-500 dark:bg-dark-soft dark:text-gray-100'
                              : 'border-hairline/80 bg-canvas/70 text-ink-muted hover:text-ink dark:border-gray-700 dark:bg-dark dark:text-gray-300',
                          )}
                        >
                          {active && <span className="h-1.5 w-1.5 rounded-full bg-primary" />}
                          <span>{tp.label}</span>
                        </button>
                      )
                    })}
                    {customTopicActive && (
                      <button
                        type="button"
                        onClick={() => setTopic('')}
                        className="inline-flex items-center gap-1 rounded-full border border-ink/25 bg-canvas-strong px-2 py-0.5 text-[11px] font-medium text-ink dark:border-gray-500 dark:bg-dark-soft dark:text-gray-100"
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                        <span>#{topic}</span>
                        <X size={10} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="space-y-2 border-t border-hairline/70 pt-2.5 dark:border-gray-800">
                  <label className="flex items-center justify-between gap-2 text-xs text-ink-body dark:text-gray-200">
                    <span>Ẩn repo đã có trong Skills</span>
                    <Switch
                      checked={hideInSkills}
                      onCheckedChange={(checked) => {
                        setHideInSkills(checked)
                        useUserPrefsStore.getState().patchPrefs('trending', { hideInSkills: checked })
                      }}
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 text-xs text-ink-body dark:text-gray-200">
                    <span>Chỉ repo có License rõ ràng</span>
                    <Switch
                      checked={onlyWithLicense}
                      onCheckedChange={(checked) => {
                        setOnlyWithLicense(checked)
                        useUserPrefsStore.getState().patchPrefs('trending', { onlyWithLicense: checked })
                      }}
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 text-xs text-ink-body dark:text-gray-200">
                    <span>Chỉ xem Bookmark ({bookmarkedRepos.size})</span>
                    <Switch
                      checked={onlyBookmarked}
                      onCheckedChange={setOnlyBookmarked}
                    />
                  </label>
                </div>
              </PopoverContent>
            </Popover>

            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Thao tác khác"
                  title="Thao tác khác"
                  className="shrink-0"
                >
                  <MoreHorizontal size={16} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel>Tiện ích</DropdownMenuLabel>
                <DropdownMenuItem
                  disabled={loading || refreshing}
                  onSelect={() => void loadTrendingPage({ page: 1, forceRefresh: true })}
                >
                  <RefreshCw size={14} className="text-ink-muted" />
                  <span>Làm mới (bỏ cache)</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={handleExportTrendingJson}>
                  <Download size={14} className="text-ink-muted" />
                  <span>Xuất danh sách JSON</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!hasCustomFilters}
                  onSelect={handleResetFilters}
                >
                  <RotateCcw size={14} className="text-ink-muted" />
                  <span>Đặt lại tất cả bộ lọc</span>
                </DropdownMenuItem>
                {bookmarkedRepos.size > 0 && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => void handleClearAllBookmarks()}
                      className="text-error data-[highlighted]:bg-error/10 data-[highlighted]:text-error"
                    >
                      <Trash2 size={14} />
                      <span>Xoá tất cả Bookmark ({bookmarkedRepos.size})</span>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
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
              onClick={() => void loadTrendingPage({ page: 1, forceRefresh: true })}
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
          onContextMenu={(e) => openRepoContextMenu(e, spotlightRepo)}
          title="Chuột phải để mở thao tác nhanh"
          className="glass-card-pro animate-stagger-1 cursor-context-menu rounded-2xl border border-primary/30 bg-canvas-card/90 p-5 backdrop-blur-xl shadow-sm dark:border-primary/25 dark:bg-dark-elevated/95 sm:p-6"
        >
          <div className="relative z-10 flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-canvas/90 px-2.5 py-0.5 text-xs font-medium text-ink dark:border-gray-700 dark:bg-dark/70 dark:text-gray-100">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                  Pinned #1
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-canvas/85 px-2.5 py-0.5 text-xs font-medium text-ink-muted dark:border-gray-700 dark:bg-dark/70 dark:text-gray-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                  Spotlight
                </span>
                {bookmarkedRepos.has(spotlightRepo.fullName.toLowerCase()) && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-hairline bg-canvas/85 px-2 py-0.5 text-[11px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark/70 dark:text-gray-300">
                    <Bookmark size={11} className="fill-amber-500 text-amber-500" />
                    Đã lưu
                  </span>
                )}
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
                  {spotlightRepo.topics.slice(0, 8).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTopic(topic === t ? '' : t)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition',
                        topic === t
                          ? 'border-ink/25 bg-canvas-strong text-ink dark:border-gray-500 dark:bg-dark-soft dark:text-gray-100'
                          : 'border-hairline/80 bg-canvas/80 text-ink-muted hover:border-ink/25 hover:text-ink dark:border-gray-700 dark:bg-dark/60 dark:text-gray-300',
                      )}
                    >
                      {topic === t && <span className="h-1.5 w-1.5 rounded-full bg-primary" />}
                      <span>#{t}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <a
                href={spotlightRepo.htmlUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas-strong px-3.5 py-1.5 text-xs sm:text-sm font-medium text-ink transition hover:border-primary/40 hover:text-primary dark:border-gray-600 dark:bg-dark-soft dark:text-gray-100"
              >
                <ExternalLink size={14} />
                <span>Mở GitHub</span>
              </a>

              <button
                type="button"
                onClick={() => void handleCopyUrl(spotlightRepo)}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas/90 px-3 py-1.5 text-xs sm:text-sm font-medium text-ink-body transition hover:bg-canvas-strong dark:border-gray-700 dark:bg-dark/80 dark:text-gray-200 dark:hover:bg-dark-soft"
              >
                {copiedRepo === spotlightRepo.fullName ? (
                  <Check size={14} className="text-success" />
                ) : (
                  <Copy size={14} />
                )}
                <span>{copiedRepo === spotlightRepo.fullName ? 'Đã sao chép' : 'Sao chép URL'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleToggleBookmark(spotlightRepo)}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas/90 px-3 py-1.5 text-xs sm:text-sm font-medium text-ink-body transition hover:border-primary/40 dark:border-gray-700 dark:bg-dark/80 dark:text-gray-200"
              >
                <Bookmark
                  size={14}
                  className={
                    bookmarkedRepos.has(spotlightRepo.fullName.toLowerCase())
                      ? 'fill-amber-500 text-amber-500'
                      : 'text-ink-muted'
                  }
                />
                <span>
                  {bookmarkedRepos.has(spotlightRepo.fullName.toLowerCase())
                    ? 'Bỏ Bookmark'
                    : 'Bookmark'}
                </span>
              </button>

              <button
                type="button"
                disabled={savingNoteRepos.has(spotlightRepo.fullName)}
                onClick={() => void handleSaveToNote(spotlightRepo)}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas/90 px-3 py-1.5 text-xs sm:text-sm font-medium text-ink-body transition hover:border-primary/40 disabled:opacity-60 dark:border-gray-700 dark:bg-dark/80 dark:text-gray-200"
              >
                {savingNoteRepos.has(spotlightRepo.fullName) ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : savedNoteIds[spotlightRepo.fullName] ? (
                  <BookmarkCheck size={14} className="text-success" />
                ) : (
                  <BookmarkPlus size={14} className="text-ink-muted" />
                )}
                <span>
                  {savedNoteIds[spotlightRepo.fullName] ? 'Đã lưu · Mở Note' : 'Lưu vào Note'}
                </span>
              </button>

              <button
                type="button"
                disabled={addingSkillRepos.has(spotlightRepo.fullName)}
                onClick={() => void handleAddRepoToSkills(spotlightRepo)}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas/90 px-3 py-1.5 text-xs sm:text-sm font-medium text-ink-body transition hover:border-primary/40 disabled:opacity-60 dark:border-gray-700 dark:bg-dark/80 dark:text-gray-200"
              >
                {addingSkillRepos.has(spotlightRepo.fullName) ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : existingSkillRepoUrls.has(normalizeRepoUrl(spotlightRepo.htmlUrl)) ? (
                  <Check size={14} className="text-success" />
                ) : (
                  <Sparkles size={14} className="text-ink-muted" />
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

        {/* Trending Grid (#2..#N) */}
        {loading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 9 }).map((_, idx) => (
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
                  ? `Không tìm thấy repository phù hợp với "${keyword}" trong trang hiện tại`
                  : 'Chưa có repository phù hợp trong bộ lọc hiện tại.'}
              </p>
              <p className="text-sm text-ink-muted">
                {keyword && keyword.trim() !== serverQuery
                  ? 'Bấm nút bên dưới để truy vấn trực tiếp từ khóa này trên toàn bộ GitHub.'
                  : 'Thử mở rộng khoảng thời gian (Tuần/Tháng/Năm/Mọi thời đại) hoặc đặt lại bộ lọc.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {keyword && keyword.trim() !== serverQuery && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setServerQuery(keyword.trim())}
                >
                  Tìm &ldquo;{keyword.trim()}&rdquo; trên toàn GitHub
                </Button>
              )}
              {hasCustomFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="rounded-xl border border-hairline bg-canvas px-4 py-2 text-xs font-medium text-ink transition hover:bg-canvas-strong dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                >
                  Đặt lại toàn bộ lọc
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredGridRepos.map((repo, idx) => {
                const isSavingNote = savingNoteRepos.has(repo.fullName)
                const savedNoteId = savedNoteIds[repo.fullName]
                const isAddingSkill = addingSkillRepos.has(repo.fullName)
                const isInSkills = existingSkillRepoUrls.has(normalizeRepoUrl(repo.htmlUrl))
                const isTogglingPin = togglingPinRepos.has(repo.fullName)
                const isBookmarked = bookmarkedRepos.has(repo.fullName.toLowerCase())
                const staggerClass = `animate-stagger-${(idx % 5) + 1}`
                const pushedLabel = formatShortDate(repo.pushedAt || repo.updatedAt)

                return (
                  <article
                    key={repo.fullName}
                    onMouseMove={handleCardMouseMove}
                    onMouseLeave={handleCardMouseLeave}
                    onContextMenu={(e) => openRepoContextMenu(e, repo)}
                    title="Chuột phải để mở thao tác nhanh"
                    className={cn(
                      'glass-card-pro flex cursor-context-menu flex-col justify-between rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 backdrop-blur-xl hover:border-primary/40 hover:shadow-lg dark:border-gray-800/80 dark:bg-dark-elevated/80',
                      repo.pinned && 'border-primary/35 dark:border-primary/30',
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
                            <span className="inline-flex items-center gap-1 rounded-full border border-hairline bg-canvas/85 px-2 py-0.5 text-[11px] font-medium text-ink dark:border-gray-700 dark:bg-dark/70 dark:text-gray-200">
                              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                              Đã ghim
                            </span>
                          )}
                          {isBookmarked && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-hairline bg-canvas/85 px-2 py-0.5 text-[10px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark/70">
                              <Bookmark size={10} className="fill-amber-500 text-amber-500" />
                              Lưu
                            </span>
                          )}
                          {repo.language && (
                            <button
                              type="button"
                              onClick={() => {
                                const next = language === repo.language ? '' : (repo.language ?? '')
                                setLanguage(next)
                                useUserPrefsStore.getState().patchPrefs('trending', { language: next })
                              }}
                              title={`Lọc theo ngôn ngữ ${repo.language}`}
                              className="inline-flex items-center gap-1.5 rounded-full border border-hairline/80 bg-canvas/75 px-2.5 py-0.5 text-[11px] font-medium text-ink-body transition hover:border-primary/40 dark:border-gray-700 dark:bg-dark/60 dark:text-gray-300"
                            >
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: getLanguageColor(repo.language) }}
                              />
                              {repo.language}
                            </button>
                          )}
                          {repo.license && (
                            <span
                              title={`License: ${repo.license}`}
                              className="inline-flex items-center gap-1 rounded-full border border-hairline/70 bg-canvas/70 px-2 py-0.5 font-mono text-[10px] text-ink-muted dark:border-gray-700 dark:bg-dark/60"
                            >
                              <Scale size={9} />
                              {repo.license}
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
                        <div className="flex items-baseline justify-between gap-2">
                          <a
                            href={repo.htmlUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block truncate font-mono text-base font-semibold leading-snug text-ink transition hover:text-primary dark:text-gray-100 dark:hover:text-primary"
                          >
                            <span className="text-ink-muted font-normal">{repo.owner}/</span>
                            <span>{repo.name}</span>
                          </a>
                          {pushedLabel && (
                            <span className="shrink-0 text-[10px] text-ink-muted">
                              {pushedLabel}
                            </span>
                          )}
                        </div>

                        {repo.pinNote && (
                          <p className="text-xs font-medium text-primary">{repo.pinNote}</p>
                        )}

                        <p className="line-clamp-3 text-sm leading-relaxed text-ink-muted dark:text-gray-400">
                          {repo.description || 'Chưa có mô tả từ repository.'}
                        </p>
                      </div>

                      {/* Clickable Topics */}
                      {repo.topics.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {repo.topics.slice(0, 5).map((t) => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => setTopic(topic === t ? '' : t)}
                              title={`Lọc theo chủ đề #${t}`}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition',
                                topic === t
                                  ? 'border-ink/25 bg-canvas-strong font-medium text-ink dark:border-gray-500 dark:bg-dark-soft dark:text-gray-100'
                                  : 'border-hairline/70 bg-canvas/70 text-ink-muted hover:border-ink/25 hover:text-ink dark:border-gray-700 dark:bg-dark/60 dark:text-gray-300',
                              )}
                            >
                              {topic === t && (
                                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                              )}
                              <span>#{t}</span>
                            </button>
                          ))}
                          {repo.topics.length > 5 && (
                            <span className="rounded-full px-1.5 py-0.5 text-[11px] text-ink-muted">
                              +{repo.topics.length - 5}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Card actions */}
                    <div className="relative z-10 mt-4 flex flex-wrap items-center gap-1.5 border-t border-hairline/60 pt-3 dark:border-gray-800">
                      <button
                        type="button"
                        disabled={isSavingNote}
                        onClick={() => void handleSaveToNote(repo)}
                        className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas/85 px-2.5 py-1.5 text-xs font-medium text-ink-body transition hover:border-primary/40 hover:text-ink disabled:opacity-60 dark:border-gray-700 dark:bg-dark/70 dark:text-gray-200"
                      >
                        {isSavingNote ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : savedNoteId ? (
                          <BookmarkCheck size={13} className="text-success" />
                        ) : (
                          <BookmarkPlus size={13} className="text-ink-muted" />
                        )}
                        <span>{savedNoteId ? 'Mở Note' : 'Lưu Note'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isAddingSkill}
                        onClick={() => void handleAddRepoToSkills(repo)}
                        className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-canvas/85 px-2.5 py-1.5 text-xs font-medium text-ink-body transition hover:border-primary/40 hover:text-ink disabled:opacity-60 dark:border-gray-700 dark:bg-dark/70 dark:text-gray-200"
                      >
                        {isAddingSkill ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : isInSkills ? (
                          <Check size={13} className="text-success" />
                        ) : (
                          <Sparkles size={13} className="text-ink-muted" />
                        )}
                        <span>{isInSkills ? 'Skills' : '+ Skill'}</span>
                      </button>

                      <a
                        href={repo.htmlUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Mở trên GitHub"
                        aria-label={`Mở ${repo.fullName} trên GitHub`}
                        className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-xl border border-hairline bg-canvas/85 text-ink-body transition hover:border-primary/40 hover:text-primary dark:border-gray-700 dark:bg-dark/70 dark:text-gray-200"
                      >
                        <ExternalLink size={13} />
                      </a>

                      {isAdmin && (
                        <button
                          type="button"
                          disabled={isTogglingPin}
                          onClick={() => void handleTogglePinRepo(repo)}
                          title={repo.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                          aria-label={repo.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                          className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-xl border border-hairline bg-canvas/85 text-ink-muted transition hover:border-primary/40 hover:text-primary disabled:opacity-60 dark:border-gray-700 dark:bg-dark/70 dark:text-gray-300"
                        >
                          {isTogglingPin ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : repo.pinned ? (
                            <PinOff size={13} className="text-primary" />
                          ) : (
                            <Pin size={13} />
                          )}
                        </button>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>

            {/* Load More Top Repos Footer */}
            <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-hairline/70 bg-canvas-card/60 p-4 text-center dark:border-gray-800 dark:bg-dark-elevated/60">
              <p className="text-xs text-ink-muted">
                Đang hiển thị <strong>{filteredGridRepos.length + 1}</strong> repo
                {data && data.totalCount > data.items.length
                  ? ` trên tổng ${data.totalCount.toLocaleString('en-US')} kết quả từ GitHub`
                  : ''}{' '}
                (Trang {loadedPages})
              </p>
              {data?.hasMore && loadedPages < 10 && (
                <Button
                  variant="outline"
                  size="md"
                  disabled={loadingMore}
                  onClick={() =>
                    void loadTrendingPage({ page: loadedPages + 1, append: true })
                  }
                >
                  {loadingMore ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <ChevronDown size={16} />
                  )}
                  <span>
                    {loadingMore
                      ? 'Đang tải thêm Top Repos...'
                      : `Tải thêm Top ${limit} Repos tiếp theo (Trang ${loadedPages + 1})`}
                  </span>
                </Button>
              )}
            </div>
          </>
        )}
      </div>

      {/* Right-click FloatingPopover context menu */}
      <FloatingPopover
        open={repoCtxMenu !== null}
        onOpenChange={(open) => {
          if (!open) setRepoCtxMenu(null)
        }}
        point={repoCtxMenu ? { x: repoCtxMenu.x, y: repoCtxMenu.y } : null}
        modal={false}
        className="w-56"
      >
        {repoCtxMenu && (() => {
          const targetRepo = repoCtxMenu.repo
          const isBookmarked = bookmarkedRepos.has(targetRepo.fullName.toLowerCase())
          const isSpotlight = targetRepo.fullName.toLowerCase() === SPOTLIGHT_REPO_FULL_NAME
          const isInSkills = existingSkillRepoUrls.has(normalizeRepoUrl(targetRepo.htmlUrl))
          const savedNoteId = savedNoteIds[targetRepo.fullName]
          return (
            <div className="flex flex-col gap-0.5">
              <div className="border-b border-hairline/70 px-2.5 py-1.5 dark:border-gray-800">
                <div className="truncate font-mono text-xs font-semibold text-ink dark:text-gray-100">
                  {targetRepo.fullName}
                </div>
                <div className="text-[10px] text-ink-muted">
                  #{targetRepo.rank} · ★ {formatCompactCount(targetRepo.stargazersCount)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRepoCtxMenu(null)
                  if (isSafeAnchorHref(targetRepo.htmlUrl)) {
                    window.open(targetRepo.htmlUrl, '_blank', 'noopener,noreferrer')
                  } else {
                    toast.error('URL repository không hợp lệ.')
                  }
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <ExternalLink size={13} className="text-ink-muted" />
                <span>Mở trên GitHub</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRepoCtxMenu(null)
                  void handleCopyUrl(targetRepo)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <Copy size={13} className="text-ink-muted" />
                <span>Copy URL</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRepoCtxMenu(null)
                  void handleCopyGitClone(targetRepo)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <Terminal size={13} className="text-ink-muted" />
                <span>Copy git clone</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRepoCtxMenu(null)
                  handleToggleBookmark(targetRepo)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <Bookmark
                  size={13}
                  className={isBookmarked ? 'fill-amber-500 text-amber-500' : 'text-ink-muted'}
                />
                <span>{isBookmarked ? 'Bỏ lưu Bookmark' : 'Lưu Bookmark'}</span>
              </button>
              <div className="my-1 h-px bg-hairline/80 dark:bg-gray-800/80" />
              <button
                type="button"
                onClick={() => {
                  setRepoCtxMenu(null)
                  void handleSaveToNote(targetRepo)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                {savedNoteId ? (
                  <BookmarkCheck size={13} className="text-success" />
                ) : (
                  <BookmarkPlus size={13} className="text-ink-muted" />
                )}
                <span>{savedNoteId ? 'Mở Note đã lưu' : 'Lưu vào Note'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRepoCtxMenu(null)
                  void handleAddRepoToSkills(targetRepo)
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
              >
                <Sparkles size={13} className={isInSkills ? 'text-success' : 'text-ink-muted'} />
                <span>{isInSkills ? 'Mở Skills Vault' : 'Thêm vào Skills'}</span>
              </button>
              {isAdmin && !isSpotlight && (
                <button
                  type="button"
                  onClick={() => {
                    setRepoCtxMenu(null)
                    void handleTogglePinRepo(targetRepo)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-ink-body transition hover:bg-canvas-card hover:text-ink dark:text-gray-200 dark:hover:bg-dark"
                >
                  {targetRepo.pinned ? (
                    <PinOff size={13} className="text-ink-muted" />
                  ) : (
                    <Pin size={13} className="text-ink-muted" />
                  )}
                  <span>{targetRepo.pinned ? 'Bỏ ghim repo' : 'Ghim lên đầu'}</span>
                </button>
              )}
            </div>
          )
        })()}
      </FloatingPopover>
    </div>
  )
}
