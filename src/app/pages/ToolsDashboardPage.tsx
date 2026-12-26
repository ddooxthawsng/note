import type { MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Blocks,
  Cpu,
  Database,
  FileCode2,
  FileSearch,
  Flame,
  HardDrive,
  MessageSquareText,
  NotebookPen,
  Puzzle,
  Smartphone,
  Sparkles,
  Terminal,
} from 'lucide-react'
import { cn } from '@/shared/utils/cn'
import { useAuth } from '@/shared/hooks/useAuth'
import { hasFeaturePermission, type FeaturePermissionKey } from '@/shared/utils/permissions'

interface DashboardToolDef {
  title: string
  description: string
  href: string
  icon: typeof NotebookPen
  label: string
  feature?: FeaturePermissionKey
  anyFeature?: FeaturePermissionKey[]
}

const TOOLS: DashboardToolDef[] = [
  {
    title: 'Notes',
    description: 'Notes, folders, tasks, favorites, real-time sharing & 30-version history.',
    href: '/tools/notes',
    icon: NotebookPen,
    label: 'Open Notes',
    feature: 'notes',
  },
  {
    title: 'Realtime Chat',
    description: 'Realtime Quick Drop & group chat with Ctrl+V / drag-drop fast file transfer (R2 + Kho lưu trữ).',
    href: '/tools/chat',
    icon: MessageSquareText,
    label: 'Open Chat',
    feature: 'chat',
  },
  {
    title: 'AI',
    description: 'Trò chuyện với AI, phân tích ảnh dán & tìm kiếm thông minh trong Notes, Skills, Kho lưu trữ.',
    href: '/tools/ai',
    icon: Sparkles,
    label: 'Mở AI',
    feature: 'ai',
  },
  {
    title: 'Document to Markdown',
    description: 'Chuyển đổi PDF, DOCX, PPTX, XLSX, XLS, CSV, HTML, XML, ZIP sang Markdown trên Cloudflare Workers AI & Rust WASM.',
    href: '/tools/markdown',
    icon: FileCode2,
    label: 'Mở Doc → MD',
    feature: 'docToMarkdown',
  },
  {
    title: 'Static Coding Skills Vault',
    description: 'Kho lưu trữ file tĩnh top coding skills kèm Wiki router mô tả trigger ngắn gọn (khớp là gọi), hỗ trợ xuất .zip hoặc thư mục.',
    href: '/tools/skills',
    icon: Blocks,
    label: 'Open Skills Vault',
    feature: 'skills',
  },
  {
    title: 'Kho lưu trữ',
    description: 'Cloudflare Storage, xem dung lượng còn lại, phân quyền upload & đồng bộ thư mục Windows.',
    href: '/tools/storage',
    icon: HardDrive,
    label: 'Mở Kho lưu trữ',
    feature: 'storage',
  },
  {
    title: 'GitHub Trending',
    description: 'Theo dõi các repository GitHub nổi bật theo ngày/tuần, lọc ngôn ngữ & tìm ý tưởng mới.',
    href: '/tools/trending',
    icon: Flame,
    label: 'Mở Trending',
    feature: 'githubTrending',
  },
  {
    title: 'Jira & Workhub Tools',
    description: 'Bộ extension Jira Full Exporter & Bulk Updater hỗ trợ Chrome, Edge và Firefox kèm hướng dẫn đầy đủ.',
    href: '/tools/jira',
    icon: Puzzle,
    label: 'Mở Jira Tools',
  },
  {
    title: 'Build Tool',
    description: 'Chạy docker build/push qua terminal local (SIT / UAT / Cả 2) và tự cập nhật version về Note Env dùng chung.',
    href: '/tools/build',
    icon: Terminal,
    label: 'Mở Build Tool',
    feature: 'buildTool',
  },
  {
    title: 'K8s Log & Trace AI',
    description: 'Đọc live kubectl logs / dán stack trace Java & Oracle, ẩn secret tự động, gom cụm lỗi trùng & chẩn đoán AI.',
    href: '/tools/logs',
    icon: FileSearch,
    label: 'Mở Log AI',
    anyFeature: ['ai', 'buildTool'],
  },
  {
    title: 'Android App',
    description: 'Tải file cài đặt Android APK phiên bản mới nhất với đầy đủ tính năng đồng bộ.',
    href: '/download',
    icon: Smartphone,
    label: 'Download APK',
  },
]

const STAGGER_CLASSES = [
  'animate-stagger-1',
  'animate-stagger-2',
  'animate-stagger-3',
  'animate-stagger-4',
  'animate-stagger-5',
  'animate-stagger-6',
]

export default function ToolsDashboardPage() {
  const { user } = useAuth()
  const visibleTools = TOOLS.filter(
    (tool) =>
      (!tool.feature || hasFeaturePermission(user, tool.feature)) &&
      (!tool.anyFeature || tool.anyFeature.some((f) => hasFeaturePermission(user, f))),
  )

  return (
    <div className="w-full flex-1 overflow-y-auto p-4 sm:p-6 animate-fade-in-up">
      <div className="flex w-full flex-col gap-6">
        <div className="glass-card-pro rounded-2xl border border-hairline/80 bg-canvas-card/75 p-5 sm:p-7 backdrop-blur-xl shadow-sm dark:border-gray-800/80 dark:bg-dark-elevated/75">
          <div className="flex flex-wrap items-center gap-2">
            <span className="animate-badge-pulse inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
              <Sparkles size={12} className="animate-shimmer-glow" />
              3D Workspace
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-accent-teal/30 bg-accent-teal/10 px-2.5 py-1 text-[11px] font-medium text-accent-teal">
              <Database size={12} />
              Cloudflare D1 + Durable Objects
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-canvas/70 px-2.5 py-1 text-[11px] font-medium text-ink-muted dark:border-gray-700 dark:bg-dark/60 dark:text-gray-300">
              <Cpu size={12} />
              Rust/WASM
            </span>
          </div>
          <h1 className="mt-2.5 text-3xl sm:text-4xl font-serif font-normal text-ink dark:text-gray-100">Dashboard</h1>
          <p className="mt-1.5 text-sm text-ink-muted">
            Collaborative notes, Cloudflare R2 &amp; Kho lưu trữ, Agent Skills Builder, GitHub Trending, and Realtime Chat.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visibleTools.map((tool, index) => (
            <ToolCard
              key={tool.href}
              staggerClass={STAGGER_CLASSES[index % STAGGER_CLASSES.length]}
              description={tool.description}
              href={tool.href}
              icon={tool.icon}
              label={tool.label}
              title={tool.title}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

function ToolCard({
  description,
  href,
  icon: Icon,
  label,
  staggerClass,
  title,
}: {
  description: string
  href: string
  icon: typeof NotebookPen
  label: string
  staggerClass?: string
  title: string
}) {
  function handleMouseMove(e: MouseEvent<HTMLElement>) {
    const card = e.currentTarget
    const rect = card.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const px = x / Math.max(1, rect.width) - 0.5
    const py = y / Math.max(1, rect.height) - 0.5
    card.style.setProperty('--mx', `${x.toFixed(1)}px`)
    card.style.setProperty('--my', `${y.toFixed(1)}px`)
    card.style.setProperty('--rx', `${(-py * 5.5).toFixed(2)}deg`)
    card.style.setProperty('--ry', `${(px * 6.5).toFixed(2)}deg`)
  }

  function handleMouseLeave(e: MouseEvent<HTMLElement>) {
    const card = e.currentTarget
    card.style.setProperty('--rx', '0deg')
    card.style.setProperty('--ry', '0deg')
  }

  return (
    <section
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={cn(
        'glass-card-pro group rounded-2xl border border-hairline/80 bg-canvas-card/80 p-5 backdrop-blur-xl hover:border-primary/50 hover:shadow-xl dark:border-gray-800/80 dark:bg-dark-elevated/80',
        staggerClass,
      )}
    >
      <div className="relative z-10 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3.5">
          <span className="rounded-xl border border-primary/25 bg-primary/10 p-2.5 text-primary transition-transform duration-300 group-hover:scale-110">
            <Icon size={22} />
          </span>
          <div>
            <h2 className="font-sans text-lg font-semibold text-ink dark:text-gray-100">{title}</h2>
            <p className="mt-0.5 text-sm text-ink-muted">{description}</p>
          </div>
        </div>
        <Link
          to={href}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-primary-hover active:scale-95"
        >
          {label}
          <ArrowRight size={16} />
        </Link>
      </div>
    </section>
  )
}
