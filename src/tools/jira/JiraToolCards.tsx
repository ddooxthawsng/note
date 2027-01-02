import {
  CheckCircle2,
  ChevronDown,Copy,
  Download,
  ExternalLink,
  FileArchive,
  FolderTree,
  GitBranch,ShieldCheck,
  Terminal,
  Wrench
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
  DropdownMenuTrigger
} from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import {
  type BrowserTarget,
  type CliToolDef,
  type GuideStep,type JiraToolDef
} from './jiraToolsData'


function formatSizeKb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  return `${(kb / 1024).toFixed(2)} MB`
}

export async function copyText(text: string, label: string) {
  const ok = await copyTextToClipboard(text)
  if (ok) toast.success(`Đã copy ${label}!`)
  else toast.error('Không thể copy vào clipboard.')
}

export function ToolDownloadCard({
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

export function CliToolDownloadCard({ tool }: { tool: CliToolDef }) {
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

export function OutputTreeCard({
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

export function StepList({ steps }: { steps: GuideStep[] }) {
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
