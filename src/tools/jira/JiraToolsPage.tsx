import { useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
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
  Puzzle,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
} from 'lucide-react'
import toast from 'react-hot-toast'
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

  return (
    <div className="w-full flex-1 overflow-y-auto p-4 sm:p-6 lg:px-8 animate-fade-in-up">
      <div className="flex w-full flex-col gap-6">
        {/* Hero Banner */}
        <section className="rounded-2xl border border-hairline/80 bg-canvas-card/85 p-6 sm:p-8 backdrop-blur-xl shadow-lg dark:border-gray-800/80 dark:bg-dark-elevated/85">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-4">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-tr from-primary to-accent-teal text-white shadow-md">
                <Puzzle size={28} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary">
                    <Sparkles size={11} /> Browser Extensions (2) · Chrome / Edge / Firefox
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                    <Terminal size={11} /> Local CLI Tool (1) · Node.js / Windows .bat
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-accent-teal/15 px-2.5 py-0.5 text-[11px] font-semibold text-accent-teal">
                    Jira · DPM Workhub · SonarQube
                  </span>
                </div>
                <h1 className="mt-2 text-2xl sm:text-3xl font-serif font-normal text-ink dark:text-gray-100">
                  Dev Toolkit — Jira, Workhub &amp; SonarQube
                </h1>
                <p className="mt-1 max-w-3xl text-sm text-ink-muted">
                  Kho tiện ích nội bộ được gom nhóm rõ ràng gồm <strong>Browser Extensions</strong> cho Jira / DPM Workhub (export offline &amp; cập nhật hàng loạt) và <strong>Local CLI Tool</strong> kéo báo cáo SonarQube về Markdown + JSON kèm snippet code.
                </p>
              </div>
            </div>

            {/* Category Filter */}
            <div className="flex flex-col gap-1.5 shrink-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                Nhóm công cụ
              </span>
              <div className="inline-flex rounded-xl border border-hairline bg-canvas/80 p-1 dark:border-gray-800 dark:bg-dark/80">
                {(
                  [
                    { id: 'all', label: 'Tất cả (3)' },
                    { id: 'extensions', label: 'Browser Extensions (2)' },
                    { id: 'cli', label: 'Local CLI (1)' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectCategory(opt.id)}
                    className={cn(
                      'rounded-lg px-3 py-1.5 text-xs font-semibold transition whitespace-nowrap',
                      categoryFilter === opt.id
                        ? 'bg-primary text-white shadow-sm'
                        : 'text-ink-body hover:text-ink dark:text-gray-300 dark:hover:text-white',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-ink-muted">
                Build gói: {new Date(JIRA_EXTENSIONS_BUILT_AT).toLocaleDateString('vi-VN')}
              </span>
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
                        'rounded-lg px-2.5 py-1 text-xs font-semibold transition',
                        browserFilter === opt.id
                          ? 'bg-primary text-white shadow-sm'
                          : 'text-ink-body hover:text-ink dark:text-gray-300 dark:hover:text-white',
                      )}
                    >
                      {opt.label}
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
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                  <Terminal size={17} />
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
              <span className="inline-flex w-fit items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                <ShieldCheck size={12} /> Đã lọc sạch token bí mật
              </span>
            </div>

            <CliToolDownloadCard tool={SONAR_TOOL} />
          </section>
        )}

        {/* Browser Compatibility Matrix */}
        {showExtensions && (
          <section className="rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 sm:p-6 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/80">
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
        <section className="rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 sm:p-6 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/80">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="flex items-center gap-2 font-serif text-lg font-medium text-ink dark:text-gray-100">
              <ShieldCheck size={18} className="text-primary" /> Hướng dẫn cài đặt đầy đủ
            </h2>
            <div className="inline-flex flex-wrap rounded-xl border border-hairline bg-canvas/80 p-1 dark:border-gray-800 dark:bg-dark/80">
              <button
                type="button"
                onClick={() => setInstallTab('chrome')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                  installTab === 'chrome'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-ink-body hover:text-ink dark:text-gray-300',
                )}
              >
                <Chrome size={14} /> Chrome / Edge
              </button>
              <button
                type="button"
                onClick={() => setInstallTab('firefox')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                  installTab === 'firefox'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-ink-body hover:text-ink dark:text-gray-300',
                )}
              >
                <Compass size={14} /> Firefox 128+
              </button>
              <button
                type="button"
                onClick={() => setInstallTab('sonar')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                  installTab === 'sonar'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-ink-body hover:text-ink dark:text-gray-300',
                )}
              >
                <Terminal size={14} /> SonarQube CLI
              </button>
            </div>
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
        <section className="rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 sm:p-6 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/80">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="flex items-center gap-2 font-serif text-lg font-medium text-ink dark:text-gray-100">
              <BookOpen size={18} className="text-primary" /> Hướng dẫn sử dụng chi tiết
            </h2>
            <div className="inline-flex flex-wrap rounded-xl border border-hairline bg-canvas/80 p-1 dark:border-gray-800 dark:bg-dark/80">
              <button
                type="button"
                onClick={() => setUsageTab('exporter')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                  usageTab === 'exporter'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-ink-body hover:text-ink dark:text-gray-300',
                )}
              >
                <FileArchive size={14} /> Full Exporter
              </button>
              <button
                type="button"
                onClick={() => setUsageTab('bulkUpdater')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                  usageTab === 'bulkUpdater'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-ink-body hover:text-ink dark:text-gray-300',
                )}
              >
                <Wrench size={14} /> Bulk Updater
              </button>
              <button
                type="button"
                onClick={() => setUsageTab('sonarPull')}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                  usageTab === 'sonarPull'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-ink-body hover:text-ink dark:text-gray-300',
                )}
              >
                <Terminal size={14} /> SonarQube Pull
              </button>
            </div>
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
        <section className="rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 sm:p-6 backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/80">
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
                <span
                  className={cn(
                    'mb-2 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider',
                    item.category === 'cli'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-primary/10 text-primary',
                  )}
                >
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
  const showChromePrimary = browserFilter === 'all' || browserFilter === 'chrome'
  const showFirefoxPrimary = browserFilter === 'all' || browserFilter === 'firefox'

  function getAbsoluteUrl(downloadPath: string): string {
    if (typeof window === 'undefined') return downloadPath
    return `${window.location.origin}${downloadPath}`
  }

  return (
    <article className="flex flex-col justify-between gap-4 rounded-2xl border border-hairline/80 bg-canvas-card/85 p-5 sm:p-6 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/85">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="rounded-xl border border-primary/25 bg-primary/10 p-2.5 text-primary">
              <Icon size={22} />
            </span>
            <div>
              <h3 className="font-sans text-lg font-semibold text-ink dark:text-gray-100">{tool.name}</h3>
              <span className="mt-0.5 inline-block rounded-full bg-canvas-soft px-2 py-0.5 text-[11px] font-medium text-ink-muted dark:bg-dark">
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

      <div className="space-y-3 border-t border-hairline/70 pt-4 dark:border-gray-800/70">
        <div className="grid gap-2.5 sm:grid-cols-2">
          <a
            href={tool.chrome.downloadPath}
            download={tool.chrome.filename}
            className={cn(
              'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition active:scale-95',
              showChromePrimary
                ? 'bg-primary text-white shadow-sm hover:bg-primary-hover'
                : 'border border-hairline bg-canvas/80 text-ink-body hover:border-primary hover:text-primary dark:border-gray-700 dark:bg-dark/80 dark:text-gray-300',
            )}
          >
            <Download size={15} />
            <span>Chrome / Edge ({formatSizeKb(tool.chrome.sizeBytes)})</span>
          </a>

          <a
            href={tool.firefox.downloadPath}
            download={tool.firefox.filename}
            className={cn(
              'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition active:scale-95',
              browserFilter === 'firefox'
                ? 'bg-primary text-white shadow-sm hover:bg-primary-hover'
                : showFirefoxPrimary
                  ? 'border border-amber-500/40 bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:text-amber-200'
                  : 'border border-hairline bg-canvas/80 text-ink-body hover:border-primary hover:text-primary dark:border-gray-700 dark:bg-dark/80 dark:text-gray-300',
            )}
          >
            <Download size={15} />
            <span>Firefox ({formatSizeKb(tool.firefox.sizeBytes)})</span>
          </a>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void copyText(getAbsoluteUrl(tool.chrome.downloadPath), 'link bản Chrome/Edge')}
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            >
              <Copy size={12} /> Copy link Chrome
            </button>
            <span>·</span>
            <button
              type="button"
              onClick={() => void copyText(getAbsoluteUrl(tool.firefox.downloadPath), 'link bản Firefox')}
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            >
              <Copy size={12} /> Copy link Firefox
            </button>
          </div>

          <details className="text-[11px]">
            <summary className="cursor-pointer select-none font-medium text-ink-muted hover:text-ink dark:hover:text-gray-200">
              SHA-256
            </summary>
            <div className="mt-1 space-y-1 font-mono text-[10px] text-ink-body dark:text-gray-300">
              <div>Chrome: {tool.chrome.sha256}</div>
              <div>Firefox: {tool.firefox.sha256}</div>
            </div>
          </details>
        </div>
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
            <span className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-2.5 text-emerald-700 dark:text-emerald-300">
              <Terminal size={22} />
            </span>
            <div>
              <h3 className="font-sans text-lg font-semibold text-ink dark:text-gray-100">{tool.name}</h3>
              <span className="mt-0.5 inline-block rounded-full bg-canvas-soft px-2 py-0.5 text-[11px] font-medium text-ink-muted dark:bg-dark">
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
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase',
                      mod.scope === 'new'
                        ? 'bg-primary/10 text-primary'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
                    )}
                  >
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
        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href={tool.archive.downloadPath}
            download={tool.archive.filename}
            className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 active:scale-95"
          >
            <Download size={15} />
            <span>Tải SonarQube Pull Tool (.zip · {formatSizeKb(tool.archive.sizeBytes)})</span>
          </a>

          <a
            href={tool.tokenUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-xl border border-hairline bg-canvas/80 px-4 py-2.5 text-xs font-semibold text-ink-body transition hover:border-emerald-500/60 hover:text-emerald-700 dark:border-gray-700 dark:bg-dark/80 dark:text-gray-200 dark:hover:text-emerald-300"
          >
            <ExternalLink size={14} />
            <span>Tạo SonarQube Token</span>
          </a>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] text-ink-muted">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void copyText(getAbsoluteUrl(tool.archive.downloadPath), 'link tải SonarQube Pull Tool')}
              className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline dark:text-emerald-300"
            >
              <Copy size={12} /> Copy link tải
            </button>
            <span>·</span>
            <span className="text-ink-muted">Tệp bên trong:</span>
            <div className="flex flex-wrap gap-1">
              {tool.archive.files.map((file) => (
                <code
                  key={file}
                  className="rounded border border-hairline/75 bg-canvas/70 px-1.5 py-0.5 font-mono text-[10px] text-ink-body dark:border-gray-800 dark:bg-dark/70 dark:text-gray-300"
                >
                  {file}
                </code>
              ))}
            </div>
          </div>

          <details className="text-[11px]">
            <summary className="cursor-pointer select-none font-medium text-ink-muted hover:text-ink dark:hover:text-gray-200">
              SHA-256
            </summary>
            <div className="mt-1 font-mono text-[10px] text-ink-body dark:text-gray-300">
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
