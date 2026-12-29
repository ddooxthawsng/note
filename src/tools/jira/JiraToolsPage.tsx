import { useState } from 'react'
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
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tabs,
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

function formatSizeKb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  return `${(kb / 1024).toFixed(2)} MB`
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`Đã copy ${label}!`)
  } catch {
    toast.error('Không thể copy vào clipboard.')
  }
}

export default function JiraToolsPage() {
  const [categoryFilter, setCategoryFilter] = useState<ToolCategory>('all')
  const [browserFilter, setBrowserFilter] = useState<BrowserTarget>('all')
  const [installTab, setInstallTab] = useState<InstallTab>('chrome')
  const [usageTab, setUsageTab] = useState<UsageToolId>('exporter')

  function handleSelectCategory(next: ToolCategory) {
    setCategoryFilter(next)
    if (next === 'cli') {
      setInstallTab('sonar')
      setUsageTab('sonarPull')
    } else if (next === 'extensions') {
      setInstallTab((prev) => (prev === 'sonar' ? (browserFilter === 'firefox' ? 'firefox' : 'chrome') : prev))
      setUsageTab((prev) => (prev === 'sonarPull' ? 'exporter' : prev))
    }
  }

  function handleSelectBrowserFilter(target: BrowserTarget) {
    setBrowserFilter(target)
    if (target === 'chrome' || target === 'firefox') {
      setInstallTab(target)
    }
  }

  const showExtensions = categoryFilter !== 'cli'
  const showCli = categoryFilter !== 'extensions'
  const filteredFaqs = JIRA_FAQ.filter((item) => categoryFilter === 'all' || item.category === categoryFilter)

  function jumpToSection(sectionId: string, requiredCategory?: ToolCategory) {
    if (requiredCategory && categoryFilter !== 'all' && categoryFilter !== requiredCategory) {
      handleSelectCategory(requiredCategory)
    }
    window.setTimeout(() => {
      document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 30)
  }

  return (
    <div className="w-full flex-1 overflow-y-auto p-4 pb-24 sm:p-6 md:pb-8 lg:px-8 animate-fade-in-up">
      <div className="flex w-full flex-col gap-5">
        {/* Compact Header Banner */}
        <section className="rounded-2xl border border-hairline/80 bg-canvas-card/85 px-4 py-3 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/85">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-hairline bg-canvas-soft text-primary dark:border-gray-700 dark:bg-dark">
                <Puzzle size={18} />
              </div>
              <div className="flex min-w-0 items-center gap-1.5">
                <h1 className="truncate font-serif text-lg sm:text-xl font-normal text-ink dark:text-gray-100">
                  Dev Toolkit — Jira, Workhub &amp; SonarQube
                </h1>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="Mô tả Dev Toolkit"
                      className="shrink-0 rounded-md p-1 text-ink-muted transition hover:bg-canvas hover:text-ink dark:hover:bg-dark"
                    >
                      <Info size={14} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" align="start" className="max-w-xs leading-relaxed">
                    Kho tiện ích nội bộ gồm 2 Browser Extensions cho Jira / DPM Workhub (export offline &amp; cập nhật hàng loạt) và 1 Local CLI Tool kéo báo cáo SonarQube về Markdown + JSON kèm snippet code.
                  </TooltipContent>
                </Tooltip>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-canvas/80 px-2.5 py-0.5 text-[11px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark/70 dark:text-gray-300">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                <span>2 Extensions · 1 CLI</span>
                <span>·</span>
                <span>Build {new Date(JIRA_EXTENSIONS_BUILT_AT).toLocaleDateString('vi-VN')}</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Tabs
                value={categoryFilter}
                onValueChange={(val) => handleSelectCategory(val as ToolCategory)}
              >
                <TabsList>
                  <TabsTrigger
                    value="all"
                    className="data-[state=active]:bg-canvas-strong data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:bg-dark-soft dark:data-[state=active]:text-gray-100"
                  >
                    Tất cả (3)
                  </TabsTrigger>
                  <TabsTrigger
                    value="extensions"
                    className="data-[state=active]:bg-canvas-strong data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:bg-dark-soft dark:data-[state=active]:text-gray-100"
                  >
                    Extensions (2)
                  </TabsTrigger>
                  <TabsTrigger
                    value="cli"
                    className="data-[state=active]:bg-canvas-strong data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:bg-dark-soft dark:data-[state=active]:text-gray-100"
                  >
                    CLI (1)
                  </TabsTrigger>
                </TabsList>
              </Tabs>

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
                  <DropdownMenuLabel>Hướng dẫn nhanh</DropdownMenuLabel>
                  <DropdownMenuItem onSelect={() => jumpToSection('jira-compat', 'extensions')}>
                    <Layers size={14} className="text-ink-muted" />
                    <span>Ma trận tương thích</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => jumpToSection('jira-install')}>
                    <ShieldCheck size={14} className="text-ink-muted" />
                    <span>Hướng dẫn cài đặt</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => jumpToSection('jira-usage')}>
                    <BookOpen size={14} className="text-ink-muted" />
                    <span>Hướng dẫn sử dụng</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => jumpToSection('jira-faq')}>
                    <HelpCircle size={14} className="text-ink-muted" />
                    <span>Xử lý sự cố (FAQ)</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </section>

        {/* Group 1: Browser Extensions — Jira & DPM Workhub */}
        {showExtensions && (
          <section className="space-y-4">
            <div className="flex flex-col gap-3 rounded-2xl border border-hairline/75 bg-canvas-card/65 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-gray-800/75 dark:bg-dark-elevated/65">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
                  <Puzzle size={17} />
                </span>
                <div>
                  <h2 className="text-base font-semibold text-ink dark:text-gray-100">
                    1. Tiện ích trình duyệt — Jira &amp; DPM Workhub
                  </h2>
                  <p className="text-xs text-ink-muted">
                    2 Extensions · Chrome / Edge / Firefox 128+ (Manifest V3)
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Trình duyệt:
                </span>
                <div className="inline-flex rounded-xl border border-hairline bg-canvas/80 p-1 dark:border-gray-800 dark:bg-dark/80">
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
                        'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                        browserFilter === opt.id
                          ? 'bg-canvas-strong text-ink dark:bg-dark-soft dark:text-gray-100'
                          : 'text-ink-muted hover:text-ink dark:text-gray-400 dark:hover:text-white',
                      )}
                    >
                      {browserFilter === opt.id && (
                        <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                      )}
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              {JIRA_TOOLS.map((tool) => (
                <ToolDownloadCard key={tool.id} tool={tool} browserFilter={browserFilter} />
              ))}
            </div>
          </section>
        )}

        {/* Group 2: Local CLI Tool — SonarQube */}
        {showCli && (
          <section className="space-y-4">
            <div className="flex flex-col gap-2 rounded-2xl border border-hairline/75 bg-canvas-card/65 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-gray-800/75 dark:bg-dark-elevated/65">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-body dark:border-gray-700 dark:bg-dark dark:text-gray-200">
                  <Terminal size={16} />
                </span>
                <div>
                  <h2 className="text-base font-semibold text-ink dark:text-gray-100">
                    2. Công cụ Local CLI — SonarQube
                  </h2>
                  <p className="text-xs text-ink-muted">
                    1 CLI Tool · Node.js 20+ / Windows .bat · Zero Dependencies
                  </p>
                </div>
              </div>
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-hairline bg-canvas/80 px-2.5 py-1 text-[11px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark dark:text-gray-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Đã lọc sạch token bí mật
              </span>
            </div>

            <CliToolDownloadCard tool={SONAR_TOOL} />
          </section>
        )}

        {/* Browser Compatibility Matrix */}
        {showExtensions && (
          <section
            id="jira-compat"
            className="rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 sm:p-6 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/80"
          >
            <h2 className="mb-4 flex items-center gap-2 font-serif text-lg font-medium text-ink dark:text-gray-100">
              <Layers size={18} className="text-primary" /> Ma trận tương thích Browser Extensions (Chrome / Edge vs Firefox)
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-hairline text-xs uppercase tracking-wider text-ink-muted dark:border-gray-800">
                    <th className="py-2.5 pr-4 font-semibold">Tính năng</th>
                    <th className="py-2.5 pr-4 font-semibold">Chrome / Edge</th>
                    <th className="py-2.5 font-semibold">Firefox 128+</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline/70 dark:divide-gray-800/70">
                  {COMPAT_MATRIX.map((row) => (
                    <tr key={row.feature} className="align-top">
                      <td className="py-3 pr-4 font-medium text-ink dark:text-gray-100">{row.feature}</td>
                      <td className="py-3 pr-4 text-ink-body dark:text-gray-300">
                        <span className="inline-flex items-start gap-1.5">
                          <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-success" />
                          <span>{row.chromeEdge}</span>
                        </span>
                      </td>
                      <td className="py-3 text-ink-body dark:text-gray-300">
                        <span className="inline-flex items-start gap-1.5">
                          {row.firefoxSupported === 'full' ? (
                            <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-success" />
                          ) : (
                            <Info size={15} className="mt-0.5 shrink-0 text-amber-500" />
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
        )}

        {/* Installation Guide */}
        <section
          id="jira-install"
          className="rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 sm:p-6 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/80"
        >
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="flex items-center gap-2 font-serif text-lg font-medium text-ink dark:text-gray-100">
              <ShieldCheck size={18} className="text-primary" /> Hướng dẫn cài đặt đầy đủ
            </h2>
            <Tabs value={installTab} onValueChange={(val) => setInstallTab(val as InstallTab)}>
              <TabsList>
                <TabsTrigger
                  value="chrome"
                  className="data-[state=active]:bg-canvas-strong data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:bg-dark-soft dark:data-[state=active]:text-gray-100"
                >
                  <Chrome size={14} /> Chrome / Edge
                </TabsTrigger>
                <TabsTrigger
                  value="firefox"
                  className="data-[state=active]:bg-canvas-strong data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:bg-dark-soft dark:data-[state=active]:text-gray-100"
                >
                  <Compass size={14} /> Firefox 128+
                </TabsTrigger>
                <TabsTrigger
                  value="sonar"
                  className="data-[state=active]:bg-canvas-strong data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:bg-dark-soft dark:data-[state=active]:text-gray-100"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  <Terminal size={14} /> SonarQube CLI
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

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
                className="flex items-center justify-between gap-2 rounded-xl border border-hairline/80 bg-canvas/70 px-3 py-2.5 dark:border-gray-800 dark:bg-dark/70"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-ink dark:text-gray-100">{shortcut.label}</div>
                  <div className="truncate font-mono text-[11px] text-primary">{shortcut.url}</div>
                  <div className="text-[11px] text-ink-muted">{shortcut.note}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void copyText(shortcut.url, shortcut.url)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-hairline bg-canvas-card px-2.5 py-1.5 text-[11px] font-semibold text-ink-body transition hover:border-primary hover:text-primary dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-200"
                >
                  <Copy size={12} /> Copy
                </button>
              </div>
            ))}
          </div>

          {installTab === 'firefox' && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-900 dark:text-amber-200">
              <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <strong>Lưu ý riêng cho Firefox MV3:</strong> Sau khi nạp add-on, hãy nhớ cấp quyền truy cập domain <code className="rounded bg-black/10 px-1 py-0.5 dark:bg-white/10">viettelsoftware.com</code> (qua nút <strong>Cấp quyền</strong> trong Bulk Updater, bấm icon Exporter trên toolbar, hoặc vào <code className="rounded bg-black/10 px-1 py-0.5 dark:bg-white/10">about:addons</code>). Chrome/Edge không cần bước này.
              </div>
            </div>
          )}

          {installTab === 'sonar' && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-xs text-emerald-900 dark:text-emerald-200">
              <ShieldCheck size={16} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div>
                <strong>Vị trí giải nén &amp; bảo mật token:</strong> Đặt thư mục <code className="rounded bg-black/10 px-1 py-0.5 dark:bg-white/10">sonar-pull</code> ngang hàng với <code className="rounded bg-black/10 px-1 py-0.5 dark:bg-white/10">BE/</code> và <code className="rounded bg-black/10 px-1 py-0.5 dark:bg-white/10">*-fe/</code> để tool tự kèm snippet code. Token cá nhân chỉ lưu trong <code className="rounded bg-black/10 px-1 py-0.5 dark:bg-white/10">.env.sonar</code> (đã khai báo trong <code className="rounded bg-black/10 px-1 py-0.5 dark:bg-white/10">.gitignore</code>) — tuyệt đối không commit lên git.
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
        </section>

        {/* Usage Guide */}
        <section
          id="jira-usage"
          className="rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 sm:p-6 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/80"
        >
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="flex items-center gap-2 font-serif text-lg font-medium text-ink dark:text-gray-100">
              <BookOpen size={18} className="text-primary" /> Hướng dẫn sử dụng chi tiết
            </h2>
            <Tabs value={usageTab} onValueChange={(val) => setUsageTab(val as UsageToolId)}>
              <TabsList>
                <TabsTrigger
                  value="exporter"
                  className="data-[state=active]:bg-canvas-strong data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:bg-dark-soft dark:data-[state=active]:text-gray-100"
                >
                  <FileArchive size={14} /> Full Exporter
                </TabsTrigger>
                <TabsTrigger
                  value="bulkUpdater"
                  className="data-[state=active]:bg-canvas-strong data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:bg-dark-soft dark:data-[state=active]:text-gray-100"
                >
                  <Wrench size={14} /> Bulk Updater
                </TabsTrigger>
                <TabsTrigger
                  value="sonarPull"
                  className="data-[state=active]:bg-canvas-strong data-[state=active]:text-ink data-[state=active]:shadow-none dark:data-[state=active]:bg-dark-soft dark:data-[state=active]:text-gray-100"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  <Terminal size={14} /> SonarQube Pull
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>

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
            <div className="mt-5 space-y-4">
              <div className="rounded-xl border border-hairline/80 bg-canvas/80 p-4 dark:border-gray-800 dark:bg-dark/80">
                <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-ink dark:text-gray-100">
                  <Terminal size={15} className="text-emerald-600 dark:text-emerald-400" /> Bảng tra cứu nhanh lệnh CLI
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {SONAR_CLI_COMMANDS.map((cmd) => (
                    <div
                      key={cmd.command}
                      className="flex items-start justify-between gap-2 rounded-lg border border-hairline/75 bg-canvas-card/75 px-3 py-2.5 dark:border-gray-800/75 dark:bg-dark-elevated/75"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-ink dark:text-gray-100">{cmd.label}</div>
                        <code className="mt-0.5 block break-all font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                          {cmd.command}
                        </code>
                        <div className="mt-0.5 text-[11px] text-ink-muted">{cmd.note}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyText(cmd.command, cmd.label)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-hairline bg-canvas px-2 py-1 text-[11px] font-semibold text-ink-body transition hover:border-primary hover:text-primary dark:border-gray-700 dark:bg-dark dark:text-gray-200"
                      >
                        <Copy size={11} /> Copy
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <OutputTreeCard
                title="Cấu trúc báo cáo SonarQube đầu ra"
                tree={SONAR_OUTPUT_TREE}
                copyLabel="cấu trúc báo cáo SonarQube"
              />
            </div>
          )}
        </section>

        {/* Troubleshooting FAQ */}
        <section
          id="jira-faq"
          className="rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 sm:p-6 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/80"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-serif text-lg font-medium text-ink dark:text-gray-100">
              <HelpCircle size={18} className="text-primary" /> Xử lý sự cố thường gặp
            </h2>
            <span className="text-xs text-ink-muted">
              Hiển thị {filteredFaqs.length} mục
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {filteredFaqs.map((item) => (
              <div
                key={item.question}
                className="rounded-xl border border-hairline/80 bg-canvas/70 p-4 dark:border-gray-800 dark:bg-dark/70"
              >
                <span className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-hairline/80 bg-canvas-card px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-ink-muted dark:border-gray-700 dark:bg-dark-elevated dark:text-gray-300">
                  <span
                    className={cn(
                      'h-1.5 w-1.5 rounded-full',
                      item.category === 'cli' ? 'bg-emerald-500' : 'bg-primary',
                    )}
                  />
                  {item.categoryLabel}
                </span>
                <h3 className="text-sm font-semibold text-ink dark:text-gray-100">{item.question}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">{item.answer}</p>
              </div>
            ))}
          </div>
        </section>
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
    <article className="flex flex-col justify-between gap-4 rounded-2xl border border-hairline/80 bg-canvas-card/85 p-5 sm:p-6 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/85">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="rounded-xl border border-hairline bg-canvas-soft p-2.5 text-primary dark:border-gray-700 dark:bg-dark">
              <Icon size={20} />
            </span>
            <div>
              <h3 className="font-sans text-lg font-semibold text-ink dark:text-gray-100">{tool.name}</h3>
              <span className="mt-0.5 inline-flex items-center gap-1.5 rounded-full bg-canvas-soft px-2 py-0.5 text-[11px] font-medium text-ink-muted dark:bg-dark">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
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
              className="rounded-md border border-hairline/80 bg-canvas/70 px-2 py-0.5 font-mono text-[11px] text-ink-body dark:border-gray-800 dark:bg-dark/70 dark:text-gray-300"
            >
              {target}
            </code>
          ))}
        </div>

        <ul className="space-y-1.5 text-xs leading-relaxed text-ink-body dark:text-gray-300">
          {tool.highlights.map((line) => (
            <li key={line} className="flex items-start gap-2">
              <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-success" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2.5 border-t border-hairline/70 pt-4 dark:border-gray-800/70">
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
          <summary className="cursor-pointer select-none font-medium hover:text-ink dark:hover:text-gray-200">
            Xem checksum SHA-256
          </summary>
          <div className="mt-1 space-y-1 break-all font-mono text-[10px] text-ink-body dark:text-gray-300">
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
    <article className="flex flex-col gap-5 rounded-2xl border border-hairline/80 bg-canvas-card/85 p-5 sm:p-6 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/85">
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <div className="space-y-3">
          <div className="flex items-start gap-3">
            <span className="rounded-xl border border-hairline bg-canvas-soft p-2.5 text-ink-body dark:border-gray-700 dark:bg-dark dark:text-gray-200">
              <Terminal size={20} />
            </span>
            <div>
              <h3 className="font-sans text-lg font-semibold text-ink dark:text-gray-100">{tool.name}</h3>
              <span className="mt-0.5 inline-flex items-center gap-1.5 rounded-full bg-canvas-soft px-2 py-0.5 text-[11px] font-medium text-ink-muted dark:bg-dark">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {tool.badge} · v{tool.archive.version}
              </span>
            </div>
          </div>

          <p className="text-sm text-ink-muted">{tool.subtitle}</p>

          <div className="flex flex-wrap gap-1.5">
            <code className="rounded-md border border-hairline/80 bg-canvas/70 px-2 py-0.5 font-mono text-[11px] text-ink-body dark:border-gray-800 dark:bg-dark/70 dark:text-gray-300">
              {tool.targetUrl}
            </code>
            <span className="rounded-md border border-hairline/80 bg-canvas/70 px-2 py-0.5 text-[11px] font-medium text-ink-muted dark:border-gray-800 dark:bg-dark/70">
              {tool.runtime}
            </span>
          </div>

          <ul className="space-y-1.5 text-xs leading-relaxed text-ink-body dark:text-gray-300">
            {tool.highlights.map((line) => (
              <li key={line} className="flex items-start gap-2">
                <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-success" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Configured Modules Grid */}
        <div className="rounded-xl border border-hairline/80 bg-canvas/70 p-4 dark:border-gray-800 dark:bg-dark/70">
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink dark:text-gray-100">
              Cấu hình sẵn 4 module (8 projects)
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-canvas-card px-2 py-0.5 font-mono text-[10px] font-medium text-ink-muted dark:bg-dark-elevated">
              <GitBranch size={10} /> branch: sit
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {tool.modules.map((mod) => (
              <div
                key={mod.module}
                className="rounded-lg border border-hairline/75 bg-canvas-card/85 p-2.5 dark:border-gray-800/75 dark:bg-dark-elevated/85"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-mono text-xs font-semibold text-ink dark:text-gray-100">
                    {mod.module}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded border border-hairline/70 bg-canvas px-1.5 py-0.5 text-[10px] font-medium uppercase text-ink-muted dark:border-gray-700 dark:bg-dark dark:text-gray-300">
                    <span
                      className={cn(
                        'h-1.5 w-1.5 rounded-full',
                        mod.scope === 'new' ? 'bg-primary' : 'bg-amber-500',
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
      <div className="space-y-3 border-t border-hairline/70 pt-4 dark:border-gray-800/70">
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
                className="rounded border border-hairline/75 bg-canvas/70 px-1.5 py-0.5 font-mono text-[10px] text-ink-body dark:border-gray-800 dark:bg-dark/70 dark:text-gray-300"
              >
                {file}
              </code>
            ))}
          </div>

          <details className="text-[11px]">
            <summary className="cursor-pointer select-none font-medium text-ink-muted hover:text-ink dark:hover:text-gray-200">
              SHA-256
            </summary>
            <div className="mt-1 break-all font-mono text-[10px] text-ink-body dark:text-gray-300">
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
    <div className="mt-5 rounded-xl border border-hairline/80 bg-canvas/80 p-4 dark:border-gray-800 dark:bg-dark/80">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink dark:text-gray-100">
          <FolderTree size={15} className="text-primary" /> {title}
        </span>
        <button
          type="button"
          onClick={() => void copyText(tree, copyLabel)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
        >
          <Copy size={12} /> Copy
        </button>
      </div>
      <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-ink-body dark:text-gray-300">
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
          className="rounded-xl border border-hairline/75 bg-canvas/65 p-3.5 dark:border-gray-800/75 dark:bg-dark/65"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink dark:text-gray-100">{step.title}</h3>
            {step.code && (
              <button
                type="button"
                onClick={() => void copyText(step.code!, step.code!)}
                className="inline-flex items-center gap-1 rounded-md border border-hairline bg-canvas-card px-2 py-0.5 font-mono text-[11px] font-medium text-primary transition hover:border-primary dark:border-gray-700 dark:bg-dark-elevated"
              >
                <span>{step.code}</span>
                <Copy size={11} />
              </button>
            )}
          </div>
          <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-ink-body dark:text-gray-300">
            {step.detail}
          </p>
        </li>
      ))}
    </ol>
  )
}
