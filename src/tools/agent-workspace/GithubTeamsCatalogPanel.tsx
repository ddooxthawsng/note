import { useMemo, useState } from 'react'
import { CheckCircle2, ExternalLink, Loader2, Plus, Search, Sparkles, Star } from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import { Badge, Button, Input } from '@/shared/ui'
import {
  buildCustomGithubTeamPreset,
  GITHUB_AGENT_TEAM_CATALOG,
  installGithubTeamPreset,
  searchGithubAgentRepos,
  type GithubAgentTeamPreset,
  type GithubSearchRepo,
} from './githubAgentTeams'
import { workspaceApi, type Snapshot } from './workspaceApi'
import { nextDefinitionVersion, runOrQueueWorkspaceMutation } from './workspaceOffline'

interface Props {
  data: Snapshot
  disabled: boolean
  submit: (fn: () => Promise<void>) => Promise<void>
}

export function GithubTeamsCatalogPanel({ data, disabled, submit }: Props) {
  const [query, setQuery] = useState('')
  const [cliChoice, setCliChoice] = useState('sim')
  const [modelDraft, setModelDraft] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [liveResults, setLiveResults] = useState<GithubSearchRepo[]>([])
  const [installingId, setInstallingId] = useState<string | null>(null)

  const installedTeamIds = useMemo(() => {
    const ids = new Set<string>()
    for (const def of data.definitions ?? []) {
      if (def.kind === 'team') ids.add(def.id)
    }
    return ids
  }, [data.definitions])

  const cliOptions = useMemo(() => {
    const slugs = new Set(['sim', 'codex', 'claude', 'gemini'])
    for (const cap of data.capabilities ?? []) {
      for (const p of cap.providers) slugs.add(p.id)
    }
    return Array.from(slugs).map((id) => ({
      value: id,
      label: id === 'sim' ? 'sim (mô phỏng an toàn)' : id,
    }))
  }, [data.capabilities])

  const filteredCatalog = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return GITHUB_AGENT_TEAM_CATALOG
    return GITHUB_AGENT_TEAM_CATALOG.filter(
      (item) =>
        item.teamName.toLowerCase().includes(q) ||
        item.sourceRepo.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.badge.toLowerCase().includes(q),
    )
  }, [query])

  const handleInstall = (preset: GithubAgentTeamPreset) => {
    setInstallingId(preset.id)
    void submit(async () => {
      try {
        const online = typeof navigator === 'undefined' || navigator.onLine
        const offlineApi = {
          saveDefinition: async (body: {
            kind: 'agent' | 'team'
            id: string
            version?: number
            name: string
            spec: Parameters<typeof workspaceApi.saveDefinition>[0]['spec']
          }) => {
            const outcome = await runOrQueueWorkspaceMutation({
              online,
              action: () => workspaceApi.saveDefinition(body),
              fallbackOp: { method: 'POST', path: '/api/workspace/definitions', body },
            })
            if (outcome.queued) {
              return { kind: body.kind, id: body.id, version: body.version ?? 1, state: 'draft', queued: true }
            }
            return outcome.result
          },
          publishDefinition: async (body: { kind: 'agent' | 'team'; id: string; version: number }) => {
            const outcome = await runOrQueueWorkspaceMutation({
              online,
              action: () => workspaceApi.publishDefinition(body),
              fallbackOp: { method: 'POST', path: '/api/workspace/definitions/publish', body },
            })
            if (outcome.queued) {
              return { kind: body.kind, id: body.id, version: body.version, state: 'published', queued: true }
            }
            return outcome.result
          },
        }
        const res = await installGithubTeamPreset(preset, {
          cli: cliChoice,
          model: modelDraft.trim() || undefined,
          api: offlineApi,
          resolveNextVersion: (kind, id) => nextDefinitionVersion(data, kind, id),
        })
        toast.success(
          res.queued
            ? `Đã xếp hàng cài "${preset.teamName}" offline — sẽ tự đồng bộ khi có mạng`
            : `Đã cài & xuất bản "${preset.teamName}" (${res.teamId} v${res.version})`,
        )
      } finally {
        setInstallingId(null)
      }
    })
  }

  const handleLiveSearch = async () => {
    if (searching) return
    setSearching(true)
    setSearchError('')
    try {
      const items = await searchGithubAgentRepos(query)
      setLiveResults(items)
      if (items.length === 0) {
        toast('Không thấy repo phù hợp trên GitHub.')
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Lỗi tìm kiếm GitHub.')
    } finally {
      setSearching(false)
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-line bg-panel p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div className="min-w-0 space-y-0.5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <Sparkles size={16} className="text-accent-text" /> Kho đội Agent từ GitHub (Cài 1-click)
          </h2>
          <p className="text-xs text-ink-muted">
            Tự động tạo & xuất bản đủ 3 vai trò độc lập (Planner · Developer · Reviewer) gắn kèm skills sẵn có của FARO.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-ink-muted">CLI khi cài:</span>
          <CustomSelect
            ariaLabel="Chọn CLI khi cài đội GitHub"
            value={cliChoice}
            onChange={setCliChoice}
            options={cliOptions}
            className="w-48"
          />
          <Input
            value={modelDraft}
            maxLength={80}
            onChange={(e) => setModelDraft(e.target.value)}
            placeholder="Model (tùy chọn)"
            className="w-40"
          />
        </div>
      </div>

      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void handleLiveSearch()
        }}
      >
        <div className="relative min-w-[220px] flex-1">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Lọc nhanh hoặc gõ từ khóa (vd: java spring, react, codex, security)..."
            className="pl-9"
          />
        </div>
        <Button type="submit" variant="outline" disabled={searching}>
          {searching ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />}
          Tìm live trên GitHub
        </Button>
      </form>

      {searchError && (
        <p className="rounded-lg bg-status-warn-soft px-3 py-2 text-xs text-status-warn">{searchError}</p>
      )}

      {/* Curated GitHub Agent Teams Grid */}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {filteredCatalog.map((preset) => {
          const alreadyInstalled = installedTeamIds.has(preset.teamId)
          const busyThis = installingId === preset.id
          return (
            <article
              key={preset.id}
              className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-ground p-4 text-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-sm font-semibold text-ink">{preset.teamName}</h3>
                    <Badge variant="info">{preset.badge}</Badge>
                    {alreadyInstalled && (
                      <Badge variant="success">
                        <CheckCircle2 size={11} className="mr-1 inline" /> Đã cài
                      </Badge>
                    )}
                  </div>
                  <a
                    href={preset.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 break-all font-mono text-[11px] text-accent-text hover:underline"
                  >
                    {preset.sourceRepo} <ExternalLink size={11} />
                  </a>
                </div>
              </div>

              <p className="leading-5 text-ink-body">{preset.summary}</p>

              <ul className="space-y-1.5 rounded-lg border border-line bg-panel p-2.5">
                {preset.roles.map((r) => (
                  <li key={r.role} className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="min-w-0 truncate text-ink">
                      <strong className="capitalize">{r.role}</strong> · {r.agentName}
                    </span>
                    <Badge variant={r.maxAccess === 'workspace-write' ? 'warning' : 'default'}>
                      {r.maxAccess === 'workspace-write' ? 'Ghi' : 'Đọc'}
                    </Badge>
                  </li>
                ))}
              </ul>

              <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="font-mono text-[11px] text-ink-muted">
                  {Array.from(new Set(preset.roles.flatMap((r) => r.skills))).length} skills
                </span>
                <Button
                  size="sm"
                  variant={alreadyInstalled ? 'outline' : 'primary'}
                  disabled={disabled || busyThis || installingId !== null}
                  onClick={() => handleInstall(preset)}
                >
                  {busyThis ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                  {alreadyInstalled ? 'Cập nhật phiên bản mới' : 'Cài đội này (1-click)'}
                </Button>
              </div>
            </article>
          )
        })}
      </div>

      {/* Live GitHub Search Results */}
      {liveResults.length > 0 && (
        <div className="space-y-2 border-t border-line pt-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Kết quả tìm trực tiếp từ GitHub ({liveResults.length})
          </h3>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {liveResults.map((repo) => {
              const preset = buildCustomGithubTeamPreset(repo)
              const busyThis = installingId === preset.id
              return (
                <article
                  key={repo.id}
                  className="flex min-w-0 flex-col gap-2 rounded-xl border border-line bg-ground p-3.5 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <a
                      href={repo.html_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-w-0 items-center gap-1 break-all font-mono text-xs font-semibold text-accent-text hover:underline"
                    >
                      {repo.full_name} <ExternalLink size={11} className="shrink-0" />
                    </a>
                    <Badge variant="default">
                      <Star size={11} className="mr-1 inline" /> {repo.stargazers_count.toLocaleString('en-US')}
                    </Badge>
                  </div>
                  <p className="line-clamp-2 text-ink-body">
                    {repo.description || 'Repository đội ngũ AI agent trên GitHub.'}
                  </p>
                  <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                    {repo.language ? <Badge variant="info">{repo.language}</Badge> : <span />}
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={disabled || busyThis || installingId !== null}
                      onClick={() => handleInstall(preset)}
                    >
                      {busyThis ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                      Import thành đội FARO
                    </Button>
                  </div>
                </article>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}
