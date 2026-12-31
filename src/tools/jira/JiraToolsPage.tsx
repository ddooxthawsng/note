import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Chrome,
  Compass,
  Copy,
  Download,
  ExternalLink,
  FileArchive,
  FolderTree,
  GitBranch,
  HelpCircle,
  Info,
  Layers,
  MoreHorizontal,
  Puzzle,
  ShieldCheck,
  Terminal,
  Wrench,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { copyTextToClipboard } from '@/shared/utils/clipboard'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  BROWSER_SHORTCUTS,
  BULK_UPDATER_USAGE_STEPS,
  CHROME_INSTALL_STEPS,
  COMPAT_MATRIX,
  EXPORTER_OUTPUT_TREE,
  EXPORTER_USAGE_STEPS,
  FIREFOX_INSTALL_STEPS,
  JIRA_EXTENSIONS_BUILT_AT,
  JIRA_FAQ,
  JIRA_TOOLS,
  SONAR_CLI_COMMANDS,
  SONAR_INSTALL_STEPS,
  SONAR_OUTPUT_TREE,
  SONAR_QUICK_SHORTCUTS,
  SONAR_TOOL,
  SONAR_USAGE_STEPS,
  type BrowserTarget,
  type CliToolDef,
  type GuideStep,
  type InstallTab,
  type JiraToolDef,
  type ToolCategory,
  type UsageToolId,
} from './jiraToolsData'

type ToolkitTab = 'extensions' | 'sonar' | 'guides' | 'faq'
type GuideMode = 'install' | 'usage'

function parseToolkitTab(raw: string | null): ToolkitTab {
  if (raw === 'sonar' || raw === 'guides' || raw === 'faq' || raw === 'extensions') {
    return raw
  }
  return 'extensions'
}

function formatSizeKb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  return `${(kb / 1024).toFixed(2)} MB`
}

async function copyText(text: string, label: string) {
  const ok = await copyTextToClipboard(text)
  if (ok) toast.success(`Đã copy ${label}!`)
  else toast.error('Không thể copy vào clipboard.')
}

export default function JiraToolsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = parseToolkitTab(searchParams.get('tab'))

  const [browserFilter, setBrowserFilter] = useState<BrowserTarget>('all')
  const [guideMode, setGuideMode] = useState<GuideMode>('install')
  const [installTab, setInstallTab] = useState<InstallTab>('chrome')
  const [usageTab, setUsageTab] = useState<UsageToolId>('exporter')
  const [faqCategory, setFaqCategory] = useState<ToolCategory>('all')

  function setActiveTab(next: ToolkitTab) {
    const params = new URLSearchParams(searchParams)
    if (next === 'extensions') params.delete('tab')
    else params.set('tab', next)
    setSearchParams(params, { replace: true })
  }

  function handleSelectBrowserFilter(target: BrowserTarget) {
    setBrowserFilter(target)
    if (target === 'chrome' || target === 'firefox') {
      setInstallTab(target)
    }
  }

  function openGuide(mode: GuideMode, target?: InstallTab | UsageToolId) {
    setGuideMode(mode)
    if (mode === 'install' && (target === 'chrome' || target === 'firefox' || target === 'sonar')) {
      setInstallTab(target)
    } else if (
      mode === 'usage' &&
      (target === 'exporter' || target === 'bulkUpdater' || target === 'sonarPull')
    ) {
      setUsageTab(target)
    }
    setActiveTab('guides')
  }

  const filteredFaqs = JIRA_FAQ.filter((item) => faqCategory === 'all' || item.category === faqCategory)

  return (
    <div className="w-full flex-1 overflow-y-auto p-4 pb-24 sm:p-6 md:pb-8 lg:px-8">
      <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5">
        {/* Compact Header Banner */}
        <section className="rounded-xl border border-line bg-panel px-4 py-3.5 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-rail text-accent-text">
                <Puzzle size={18} />
              </div>
              <div className="flex min-w-0 items-center gap-1.5">
                <h1 className="truncate font-display text-xl font-medium tracking-normal text-ink sm:text-2xl">
                  Dev Toolkit — Jira, Workhub &amp; SonarQube
                </h1>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Mô tả Dev Toolkit"
                      className="shrink-0 rounded-md p-1 text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
                    >
                      <Info size={14} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" align="start" className="max-w-xs leading-relaxed">
                    Kho tiện ích nội bộ gồm 2 Browser Extensions cho Jira / DPM Workhub (export offline &amp; cập nhật hàng loạt) và 1 Local CLI Tool kéo báo cáo SonarQube về Markdown + JSON kèm snippet code.
                  </TooltipContent>
                </Tooltip>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ground px-2.5 py-0.5 text-[11px] font-medium text-ink-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                <span>2 Extensions · 1 CLI</span>
                <span>·</span>
                <span className="tabular-nums">
                  Build {new Date(JIRA_EXTENSIONS_BUILT_AT).toLocaleDateString('vi-VN')}
                </span>
              </span>
            </div>

            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="gap-1.5">
                  <MoreHorizontal size={15} />
                  <span className="hidden sm:inline">Tiện ích</span>
                  <ChevronDown size={13} className="opacity-70" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel>Liên kết &amp; URL nhanh</DropdownMenuLabel>
                <DropdownMenuItem asChild>
                  <a href={SONAR_TOOL.tokenUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink size={14} className="text-ink-muted" />
                    <span>Tạo SonarQube Token</span>
                  </a>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => void copyText('chrome://extensions', 'chrome://extensions')}
                >
                  <Copy size={14} className="text-ink-muted" />
                  <span>Copy chrome://extensions</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => void copyText('edge://extensions', 'edge://extensions')}
                >
                  <Copy size={14} className="text-ink-muted" />
                  <span>Copy edge://extensions</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() =>
                    void copyText(
                      'about:debugging#/runtime/this-firefox',
                      'about:debugging',
                    )
                  }
                >
                  <Copy size={14} className="text-ink-muted" />
                  <span>Copy about:debugging</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Mở nhanh tab</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => openGuide('install')}>
                  <ShieldCheck size={14} className="text-ink-muted" />
                  <span>Hướng dẫn cài đặt</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => openGuide('usage')}>
                  <BookOpen size={14} className="text-ink-muted" />
                  <span>Hướng dẫn sử dụng</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setActiveTab('faq')}>
                  <Layers size={14} className="text-ink-muted" />
                  <span>Ma trận tương thích &amp; FAQ</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </section>

        {/* Primary 4-Tab Workspace */}
        <Tabs
          value={activeTab}
          onValueChange={(val) => setActiveTab(val as ToolkitTab)}
          className="space-y-4"
        >
          <TabsList
            layoutId="jira-toolkit-tabs"
            activeValue={activeTab}
            className="w-full justify-start sm:w-auto"
          >
            <TabsTrigger value="extensions">
              <Puzzle size={14} />
              <span>Jira Extensions</span>
              <span className="font-mono text-[10px] tabular-nums text-ink-faint">2</span>
            </TabsTrigger>
            <TabsTrigger value="sonar">
              <Terminal size={14} />
              <span>SonarQube CLI</span>
              <span className="font-mono text-[10px] tabular-nums text-ink-faint">1</span>
            </TabsTrigger>
            <TabsTrigger value="guides">
              <BookOpen size={14} />
              <span>Cài đặt &amp; Sử dụng</span>
            </TabsTrigger>
            <TabsTrigger value="faq">
              <HelpCircle size={14} />
              <span>Tương thích &amp; FAQ</span>
            </TabsTrigger>
          </TabsList>

          {/* Tab 1: Jira & DPM Workhub Browser Extensions */}
          <TabsContent value="extensions" className="mt-0 space-y-4 animate-fade-in">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-ink">
                  Tiện ích trình duyệt — Jira &amp; DPM Workhub
                </h2>
                <p className="text-xs text-ink-muted">
                  Chrome / Edge / Firefox 128+ (Manifest V3) · Tải trực tiếp bản cài đặt đã kiểm tra SHA-256.
                </p>
              </div>

              <div className="inline-flex items-center gap-1 rounded-lg border border-line bg-subtle p-0.5">
                {(
                  [
                    { id: 'all', label: 'Tất cả' },
                    { id: 'chrome', label: 'Chrome / Edge' },
                    { id: 'firefox', label: 'Firefox 128+' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectBrowserFilter(opt.id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-[var(--motion-duration-fast)]',
                      browserFilter === opt.id
                        ? 'bg-panel text-ink shadow-sm'
                        : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              {JIRA_TOOLS.map((tool) => (
                <ToolDownloadCard key={tool.id} tool={tool} browserFilter={browserFilter} />
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
              <span>Cần xem cách nạp add-on?</span>
              <button
                type="button"
                onClick={() =>
                  openGuide('install', browserFilter === 'firefox' ? 'firefox' : 'chrome')
                }
                className="font-medium text-accent-text hover:underline"
              >
                Mở hướng dẫn cài đặt →
              </button>
              <span className="text-ink-faint">·</span>
              <button
                type="button"
                onClick={() => setActiveTab('faq')}
                className="font-medium text-accent-text hover:underline"
              >
                Xem ma trận tương thích →
              </button>
            </div>
          </TabsContent>

          {/* Tab 2: SonarQube Local CLI */}
          <TabsContent value="sonar" className="mt-0 space-y-4 animate-fade-in">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-ink">
                  Công cụ Local CLI — SonarQube Pull Tool
                </h2>
                <p className="text-xs text-ink-muted">
                  Node.js 20+ / Windows .bat · Zero Dependencies · Đã lọc sạch token bí mật.
                </p>
              </div>
              <button
                type="button"
                onClick={() => openGuide('install', 'sonar')}
                className="text-xs font-medium text-accent-text hover:underline"
              >
                Mở hướng dẫn cài đặt SonarQube →
              </button>
            </div>

            <CliToolDownloadCard tool={SONAR_TOOL} />

            {/* Quick CLI Command Reference */}
            <section className="rounded-xl border border-line bg-panel p-4 sm:p-5">
              <div className="mb-3 flex items-center gap-2">
                <Terminal size={15} className="text-status-ok" />
                <h3 className="text-sm font-semibold text-ink">Bảng tra cứu nhanh lệnh CLI</h3>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {SONAR_CLI_COMMANDS.map((cmd) => (
                  <div
                    key={cmd.command}
                    className="flex items-start justify-between gap-2 rounded-lg border border-line bg-ground px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-ink">{cmd.label}</div>
                      <code className="mt-0.5 block break-all font-mono text-[11px] text-status-ok">
                        {cmd.command}
                      </code>
                      <div className="mt-0.5 text-[11px] text-ink-muted">{cmd.note}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyText(cmd.command, cmd.label)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-panel px-2 py-1 text-[11px] font-medium text-ink-body transition-colors hover:border-line-strong hover:text-ink"
                    >
                      <Copy size={11} /> Copy
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </TabsContent>

          {/* Tab 3: Install & Usage Guides (single focused card) */}
          <TabsContent value="guides" className="mt-0 animate-fade-in">
            <section className="rounded-xl border border-line bg-panel p-5 sm:p-6">
              <div className="mb-5 flex flex-col gap-3 border-b border-line pb-4 lg:flex-row lg:items-center lg:justify-between">
                {/* Sub-mode switch: Install vs Usage */}
                <div className="inline-flex w-fit rounded-lg border border-line bg-subtle p-0.5">
                  <button
                    type="button"
                    onClick={() => setGuideMode('install')}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors duration-[var(--motion-duration-fast)]',
                      guideMode === 'install'
                        ? 'bg-panel text-ink shadow-sm'
                        : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <ShieldCheck size={14} />
                    <span>Hướng dẫn cài đặt</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setGuideMode('usage')}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors duration-[var(--motion-duration-fast)]',
                      guideMode === 'usage'
                        ? 'bg-panel text-ink shadow-sm'
                        : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <BookOpen size={14} />
                    <span>Hướng dẫn sử dụng</span>
                  </button>
                </div>

                {/* Target switcher for active mode */}
                {guideMode === 'install' ? (
                  <div className="inline-flex w-fit flex-wrap rounded-lg border border-line bg-ground p-0.5">
                    {(
                      [
                        { id: 'chrome', label: 'Chrome / Edge', icon: Chrome },
                        { id: 'firefox', label: 'Firefox 128+', icon: Compass },
                        { id: 'sonar', label: 'SonarQube CLI', icon: Terminal },
                      ] as const
                    ).map(({ id, label, icon: Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setInstallTab(id)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-[var(--motion-duration-fast)]',
                          installTab === id
                            ? 'bg-accent-soft text-accent-text'
                            : 'text-ink-muted hover:text-ink',
                        )}
                      >
                        <Icon size={13} />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="inline-flex w-fit flex-wrap rounded-lg border border-line bg-ground p-0.5">
                    {(
                      [
                        { id: 'exporter', label: 'Full Exporter', icon: FileArchive },
                        { id: 'bulkUpdater', label: 'Bulk Updater', icon: Wrench },
                        { id: 'sonarPull', label: 'SonarQube Pull', icon: Terminal },
                      ] as const
                    ).map(({ id, label, icon: Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setUsageTab(id)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-[var(--motion-duration-fast)]',
                          usageTab === id
                            ? 'bg-accent-soft text-accent-text'
                            : 'text-ink-muted hover:text-ink',
                        )}
                      >
                        <Icon size={13} />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {guideMode === 'install' ? (
                <>
                  {/* Quick Shortcuts */}
                  <div className="mb-5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {(installTab === 'sonar'
                      ? SONAR_QUICK_SHORTCUTS
                      : BROWSER_SHORTCUTS.filter((s) =>
                          installTab === 'firefox' ? s.browser === 'firefox' : s.browser !== 'firefox',
                        )
                    ).map((shortcut) => (
                      <div
                        key={shortcut.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-line bg-ground px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-ink">{shortcut.label}</div>
                          <div className="truncate font-mono text-[11px] text-accent-text">
                            {shortcut.url}
                          </div>
                          <div className="text-[11px] text-ink-muted">{shortcut.note}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void copyText(shortcut.url, shortcut.url)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-panel px-2.5 py-1.5 text-[11px] font-medium text-ink-body transition-colors hover:border-line-strong hover:text-ink"
                        >
                          <Copy size={12} /> Copy
                        </button>
                      </div>
                    ))}
                  </div>

                  {installTab === 'firefox' && (
                    <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-status-warn/35 bg-status-warn-soft p-3.5 text-xs text-ink-body">
                      <AlertTriangle size={16} className="mt-0.5 shrink-0 text-status-warn" />
                      <div>
                        <strong className="text-ink">Lưu ý riêng cho Firefox MV3:</strong> Sau khi nạp add-on, hãy nhớ cấp quyền truy cập domain <code className="rounded border border-line bg-panel px-1 py-0.5 font-mono">viettelsoftware.com</code> (qua nút <strong>Cấp quyền</strong> trong Bulk Updater, bấm icon Exporter trên toolbar, hoặc vào <code className="rounded border border-line bg-panel px-1 py-0.5 font-mono">about:addons</code>). Chrome/Edge không cần bước này.
                      </div>
                    </div>
                  )}

                  {installTab === 'sonar' && (
                    <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-status-ok/35 bg-status-ok-soft p-3.5 text-xs text-ink-body">
                      <ShieldCheck size={16} className="mt-0.5 shrink-0 text-status-ok" />
                      <div>
                        <strong className="text-ink">Vị trí giải nén &amp; bảo mật token:</strong> Đặt thư mục <code className="rounded border border-line bg-panel px-1 py-0.5 font-mono">sonar-pull</code> ngang hàng với <code className="rounded border border-line bg-panel px-1 py-0.5 font-mono">BE/</code> và <code className="rounded border border-line bg-panel px-1 py-0.5 font-mono">*-fe/</code> để tool tự kèm snippet code. Token cá nhân chỉ lưu trong <code className="rounded border border-line bg-panel px-1 py-0.5 font-mono">.env.sonar</code> (đã khai báo trong <code className="rounded border border-line bg-panel px-1 py-0.5 font-mono">.gitignore</code>) — tuyệt đối không commit lên git.
                      </div>
                    </div>
                  )}

                  <StepList
                    steps={
                      installTab === 'chrome'
                        ? CHROME_INSTALL_STEPS
                        : installTab === 'firefox'
                          ? FIREFOX_INSTALL_STEPS
                          : SONAR_INSTALL_STEPS
                    }
                  />
                </>
              ) : (
                <>
                  <StepList
                    steps={
                      usageTab === 'exporter'
                        ? EXPORTER_USAGE_STEPS
                        : usageTab === 'bulkUpdater'
                          ? BULK_UPDATER_USAGE_STEPS
                          : SONAR_USAGE_STEPS
                    }
                  />

                  {usageTab === 'exporter' && (
                    <OutputTreeCard
                      title="Cấu trúc gói Export đầu ra"
                      tree={EXPORTER_OUTPUT_TREE}
                      copyLabel="cấu trúc thư mục Export"
                    />
                  )}

                  {usageTab === 'sonarPull' && (
                    <OutputTreeCard
                      title="Cấu trúc báo cáo SonarQube đầu ra"
                      tree={SONAR_OUTPUT_TREE}
                      copyLabel="cấu trúc báo cáo SonarQube"
                    />
                  )}
                </>
              )}
            </section>
          </TabsContent>

          {/* Tab 4: Browser Compatibility Matrix & FAQ */}
          <TabsContent value="faq" className="mt-0 space-y-5 animate-fade-in">
            <section className="rounded-xl border border-line bg-panel p-5 sm:p-6">
              <h2 className="mb-4 flex items-center gap-2 text-base font-semibold text-ink">
                <Layers size={17} className="text-accent-text" />
                Ma trận tương thích Browser Extensions (Chrome / Edge vs Firefox)
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-line text-xs uppercase tracking-wider text-ink-muted">
                      <th className="py-2.5 pr-4 font-semibold">Tính năng</th>
                      <th className="py-2.5 pr-4 font-semibold">Chrome / Edge</th>
                      <th className="py-2.5 font-semibold">Firefox 128+</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {COMPAT_MATRIX.map((row) => (
                      <tr key={row.feature} className="align-top">
                        <td className="py-3 pr-4 font-medium text-ink">{row.feature}</td>
                        <td className="py-3 pr-4 text-ink-body">
                          <span className="inline-flex items-start gap-1.5">
                            <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-status-ok" />
                            <span>{row.chromeEdge}</span>
                          </span>
                        </td>
                        <td className="py-3 text-ink-body">
                          <span className="inline-flex items-start gap-1.5">
                            {row.firefoxSupported === 'full' ? (
                              <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-status-ok" />
                            ) : (
                              <Info size={15} className="mt-0.5 shrink-0 text-status-warn" />
                            )}
                            <span>{row.firefox}</span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-xl border border-line bg-panel p-5 sm:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
                  <HelpCircle size={17} className="text-accent-text" />
                  Xử lý sự cố thường gặp
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-ink-muted tabular-nums">
                    {filteredFaqs.length} mục
                  </span>
                  <div className="inline-flex rounded-lg border border-line bg-subtle p-0.5">
                    {(
                      [
                        { id: 'all', label: 'Tất cả' },
                        { id: 'extensions', label: 'Extensions' },
                        { id: 'cli', label: 'CLI' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFaqCategory(opt.id)}
                        className={cn(
                          'rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-[var(--motion-duration-fast)]',
                          faqCategory === opt.id
                            ? 'bg-panel text-ink shadow-sm'
                            : 'text-ink-muted hover:text-ink',
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {filteredFaqs.map((item) => (
                  <div
                    key={item.question}
                    className="rounded-lg border border-line bg-ground p-4"
                  >
                    <span className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-ink-muted">
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          item.category === 'cli' ? 'bg-status-ok' : 'bg-accent',
                        )}
                      />
                      {item.categoryLabel}
                    </span>
                    <h3 className="text-sm font-semibold text-ink">{item.question}</h3>
                    <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">{item.answer}</p>
                  </div>
                ))}
              </div>
            </section>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  )
}

function ToolDownloadCard({
  tool,
  browserFilter,
}: {
  tool: JiraToolDef
  browserFilter: BrowserTarget
}) {
  const Icon = tool.id === 'exporter' ? FileArchive : Wrench
  const firefoxPrimary = browserFilter === 'firefox'
  const primaryPkg = firefoxPrimary ? tool.firefox : tool.chrome
  const secondaryPkg = firefoxPrimary ? tool.chrome : tool.firefox
  const primaryLabel = firefoxPrimary ? 'Firefox' : 'Chrome / Edge'
  const secondaryLabel = firefoxPrimary ? 'Chrome / Edge' : 'Firefox'

  function getAbsoluteUrl(downloadPath: string): string {
    if (typeof window === 'undefined') return downloadPath
    return `${window.location.origin}${downloadPath}`
  }

  return (
    <article className="flex flex-col justify-between gap-4 rounded-xl border border-line bg-panel p-5 sm:p-6">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="rounded-lg border border-line bg-rail p-2.5 text-accent-text">
              <Icon size={20} />
            </span>
            <div>
              <h3 className="font-sans text-lg font-semibold text-ink">{tool.name}</h3>
              <span className="mt-0.5 inline-flex items-center gap-1.5 rounded-full bg-rail px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                {tool.badge} · v{tool.chrome.version}
              </span>
            </div>
          </div>
        </div>

        <p className="text-sm text-ink-muted">{tool.subtitle}</p>

        <div className="flex flex-wrap gap-1.5">
          {tool.targets.map((target) => (
            <code
              key={target}
              className="rounded-md border border-line bg-ground px-2 py-0.5 font-mono text-[11px] text-ink-body"
            >
              {target}
            </code>
          ))}
        </div>

        <ul className="space-y-1.5 text-xs leading-relaxed text-ink-body">
          {tool.highlights.map((line) => (
            <li key={line} className="flex items-start gap-2">
              <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-status-ok" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2.5 border-t border-line pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="primary" size="md" className="min-h-[40px] flex-1">
            <a href={primaryPkg.downloadPath} download={primaryPkg.filename}>
              <Download size={15} />
              <span>
                Tải {primaryLabel} ({formatSizeKb(primaryPkg.sizeBytes)})
              </span>
            </a>
          </Button>

          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="md" className="min-h-[40px] gap-1.5">
                <span>Bản khác &amp; SHA</span>
                <ChevronDown size={14} className="opacity-70" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel>Tải bản phụ</DropdownMenuLabel>
              <DropdownMenuItem asChild>
                <a href={secondaryPkg.downloadPath} download={secondaryPkg.filename}>
                  <Download size={14} className="text-ink-muted" />
                  <span>
                    {secondaryLabel} ({formatSizeKb(secondaryPkg.sizeBytes)})
                  </span>
                </a>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Sao chép liên kết &amp; checksum</DropdownMenuLabel>
              <DropdownMenuItem
                onSelect={() =>
                  void copyText(getAbsoluteUrl(tool.chrome.downloadPath), 'link bản Chrome/Edge')
                }
              >
                <Copy size={14} className="text-ink-muted" />
                <span>Copy link Chrome / Edge</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  void copyText(getAbsoluteUrl(tool.firefox.downloadPath), 'link bản Firefox')
                }
              >
                <Copy size={14} className="text-ink-muted" />
                <span>Copy link Firefox</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => void copyText(tool.chrome.sha256, 'SHA-256 Chrome/Edge')}
              >
                <ShieldCheck size={14} className="text-ink-muted" />
                <span>Copy SHA-256 Chrome / Edge</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => void copyText(tool.firefox.sha256, 'SHA-256 Firefox')}
              >
                <ShieldCheck size={14} className="text-ink-muted" />
                <span>Copy SHA-256 Firefox</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <details className="text-[11px] text-ink-muted">
          <summary className="cursor-pointer select-none font-medium hover:text-ink">
            Xem checksum SHA-256
          </summary>
          <div className="mt-1 space-y-1 break-all font-mono text-[10px] text-ink-body">
            <div>Chrome: {tool.chrome.sha256}</div>
            <div>Firefox: {tool.firefox.sha256}</div>
          </div>
        </details>
      </div>
    </article>
  )
}

function CliToolDownloadCard({ tool }: { tool: CliToolDef }) {
  function getAbsoluteUrl(downloadPath: string): string {
    if (typeof window === 'undefined') return downloadPath
    return `${window.location.origin}${downloadPath}`
  }

  return (
    <article className="flex flex-col gap-5 rounded-xl border border-line bg-panel p-5 sm:p-6">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <div className="space-y-3">
          <div className="flex items-start gap-3">
            <span className="rounded-lg border border-line bg-rail p-2.5 text-ink-body">
              <Terminal size={20} />
            </span>
            <div>
              <h3 className="font-sans text-lg font-semibold text-ink">{tool.name}</h3>
              <span className="mt-0.5 inline-flex items-center gap-1.5 rounded-full bg-rail px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-status-ok" />
                {tool.badge} · v{tool.archive.version}
              </span>
            </div>
          </div>

          <p className="text-sm text-ink-muted">{tool.subtitle}</p>

          <div className="flex flex-wrap gap-1.5">
            <code className="rounded-md border border-line bg-ground px-2 py-0.5 font-mono text-[11px] text-ink-body">
              {tool.targetUrl}
            </code>
            <span className="rounded-md border border-line bg-ground px-2 py-0.5 text-[11px] font-medium text-ink-muted">
              {tool.runtime}
            </span>
          </div>

          <ul className="space-y-1.5 text-xs leading-relaxed text-ink-body">
            {tool.highlights.map((line) => (
              <li key={line} className="flex items-start gap-2">
                <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-status-ok" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Configured Modules Grid */}
        <div className="rounded-lg border border-line bg-ground p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">
              Cấu hình sẵn 4 module (8 projects)
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-panel px-2 py-0.5 font-mono text-[10px] font-medium text-ink-muted">
              <GitBranch size={10} /> branch: sit
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {tool.modules.map((mod) => (
              <div
                key={mod.module}
                className="rounded-md border border-line bg-panel p-2.5"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-mono text-xs font-semibold text-ink">
                    {mod.module}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded border border-line bg-ground px-1.5 py-0.5 text-[10px] font-medium uppercase text-ink-muted">
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        mod.scope === 'new' ? 'bg-accent' : 'bg-status-warn',
                      )}
                    />
                    {mod.scope}
                  </span>
                </div>
                <div className="mt-1 space-y-0.5 font-mono text-[10px] text-ink-muted">
                  {mod.projects.map((p) => (
                    <div key={p} className="truncate" title={p}>
                      {p}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Download & File Manifest */}
      <div className="space-y-3 border-t border-line pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="primary" size="md" className="min-h-[40px] flex-1 sm:flex-none">
            <a href={tool.archive.downloadPath} download={tool.archive.filename}>
              <Download size={15} />
              <span>Tải SonarQube Pull Tool (.zip · {formatSizeKb(tool.archive.sizeBytes)})</span>
            </a>
          </Button>

          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="md" className="min-h-[40px] gap-1.5">
                <span>Token &amp; Tiện ích</span>
                <ChevronDown size={14} className="opacity-70" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-60">
              <DropdownMenuLabel>Thao tác phụ</DropdownMenuLabel>
              <DropdownMenuItem asChild>
                <a href={tool.tokenUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink size={14} className="text-ink-muted" />
                  <span>Tạo SonarQube Token</span>
                </a>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  void copyText(
                    getAbsoluteUrl(tool.archive.downloadPath),
                    'link tải SonarQube Pull Tool',
                  )
                }
              >
                <Copy size={14} className="text-ink-muted" />
                <span>Copy link tải .zip</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => void copyText(tool.archive.sha256, 'SHA-256 SonarQube Tool')}
              >
                <ShieldCheck size={14} className="text-ink-muted" />
                <span>Copy SHA-256</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-ink-muted">
          <div className="flex flex-wrap items-center gap-1.5">
            <span>Tệp bên trong:</span>
            {tool.archive.files.map((file) => (
              <code
                key={file}
                className="rounded border border-line bg-ground px-1.5 py-0.5 font-mono text-[10px] text-ink-body"
              >
                {file}
              </code>
            ))}
          </div>

          <details className="text-[11px]">
            <summary className="cursor-pointer select-none font-medium text-ink-muted hover:text-ink">
              SHA-256
            </summary>
            <div className="mt-1 break-all font-mono text-[10px] text-ink-body">
              {tool.archive.sha256}
            </div>
          </details>
        </div>
      </div>
    </article>
  )
}

function OutputTreeCard({
  title,
  tree,
  copyLabel,
}: {
  title: string
  tree: string
  copyLabel: string
}) {
  return (
    <div className="mt-5 rounded-lg border border-line bg-ground p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
          <FolderTree size={15} className="text-accent-text" /> {title}
        </span>
        <button
          type="button"
          onClick={() => void copyText(tree, copyLabel)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent-text hover:underline"
        >
          <Copy size={12} /> Copy
        </button>
      </div>
      <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-ink-body">
        {tree}
      </pre>
    </div>
  )
}

function StepList({ steps }: { steps: GuideStep[] }) {
  return (
    <ol className="space-y-3">
      {steps.map((step) => (
        <li
          key={step.title}
          className="rounded-lg border border-line bg-ground p-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink">{step.title}</h3>
            {step.code && (
              <button
                type="button"
                onClick={() => void copyText(step.code!, step.code!)}
                className="inline-flex items-center gap-1 rounded-md border border-line bg-panel px-2 py-0.5 font-mono text-[11px] font-medium text-accent-text transition-colors hover:border-line-strong"
              >
                <span>{step.code}</span>
                <Copy size={11} />
              </button>
            )}
          </div>
          <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-ink-body">
            {step.detail}
          </p>
        </li>
      ))}
    </ol>
  )
}
