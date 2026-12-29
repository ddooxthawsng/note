import {
  Blocks,
  FileCode2,
  FileSearch,
  Flame,
  Globe,
  HardDrive,
  MessageSquareText,
  NotebookPen,
  Puzzle,
  Smartphone,
  Sparkles,
  Terminal,
  type LucideIcon,
} from 'lucide-react'
import type { AppUser } from '@/shared/types/user'
import { hasFeaturePermission, type FeaturePermissionKey } from '@/shared/utils/permissions'
import type { ToolId } from './workspaceNavModel'

export interface ToolDefinition {
  id: ToolId
  title: string
  desktopLabel: string
  mobileLabel: string
  description: string
  ctaLabel: string
  href: string
  icon: LucideIcon
  feature?: FeaturePermissionKey
  anyFeature?: FeaturePermissionKey[]
}

export const TOOLS_REGISTRY: readonly ToolDefinition[] = [
  {
    id: 'notes',
    title: 'Notes',
    desktopLabel: 'Notes',
    mobileLabel: 'Notes',
    description: 'Notes, folders, tasks, favorites, real-time sharing & 30-version history.',
    ctaLabel: 'Open Notes',
    href: '/tools/notes',
    icon: NotebookPen,
    feature: 'notes',
  },
  {
    id: 'chat',
    title: 'Realtime Chat',
    desktopLabel: 'Chat',
    mobileLabel: 'Chat',
    description:
      'Realtime Quick Drop & group chat with Ctrl+V / drag-drop fast file transfer (R2 + Kho lưu trữ).',
    ctaLabel: 'Open Chat',
    href: '/tools/chat',
    icon: MessageSquareText,
    feature: 'chat',
  },
  {
    id: 'ai',
    title: 'AI',
    desktopLabel: 'AI',
    mobileLabel: 'AI',
    description:
      'Trò chuyện với AI, phân tích ảnh dán & tìm kiếm thông minh trong Notes, Skills, Kho lưu trữ.',
    ctaLabel: 'Mở AI',
    href: '/tools/ai',
    icon: Sparkles,
    feature: 'ai',
  },
  {
    id: 'markdown',
    title: 'Document to Markdown',
    desktopLabel: 'Doc → MD',
    mobileLabel: 'Doc→MD',
    description:
      'Chuyển đổi PDF, DOCX, PPTX, XLSX, XLS, CSV, HTML, XML, ZIP sang Markdown trên Cloudflare Workers AI & Rust WASM.',
    ctaLabel: 'Mở Doc → MD',
    href: '/tools/markdown',
    icon: FileCode2,
    feature: 'docToMarkdown',
  },
  {
    id: 'skills',
    title: 'Static Coding Skills Vault',
    desktopLabel: 'Skills',
    mobileLabel: 'Skills',
    description:
      'Kho lưu trữ file tĩnh top coding skills kèm Wiki router mô tả trigger ngắn gọn (khớp là gọi), hỗ trợ xuất .zip hoặc thư mục.',
    ctaLabel: 'Open Skills Vault',
    href: '/tools/skills',
    icon: Blocks,
    feature: 'skills',
  },
  {
    id: 'storage',
    title: 'Kho lưu trữ',
    desktopLabel: 'Kho lưu trữ',
    mobileLabel: 'Kho',
    description:
      'Cloudflare Storage, xem dung lượng còn lại, phân quyền upload & đồng bộ thư mục Windows.',
    ctaLabel: 'Mở Kho lưu trữ',
    href: '/tools/storage',
    icon: HardDrive,
    feature: 'storage',
  },
  {
    id: 'trending',
    title: 'GitHub Trending',
    desktopLabel: 'GitHub Trending',
    mobileLabel: 'Trending',
    description:
      'Theo dõi các repository GitHub nổi bật theo ngày/tuần, lọc ngôn ngữ & tìm ý tưởng mới.',
    ctaLabel: 'Mở Trending',
    href: '/tools/trending',
    icon: Flame,
    feature: 'githubTrending',
  },
  {
    id: 'jira',
    title: 'Dev Toolkit (Jira & Sonar)',
    desktopLabel: 'Dev Toolkit',
    mobileLabel: 'Toolkit',
    description:
      'Kho tiện ích tải về gồm Extension trình duyệt cho Jira / DPM Workhub (Chrome, Edge, Firefox) và CLI Tool kéo báo cáo SonarQube về Markdown/JSON.',
    ctaLabel: 'Mở Dev Toolkit',
    href: '/tools/jira',
    icon: Puzzle,
  },
  {
    id: 'build',
    title: 'Build Tool',
    desktopLabel: 'Build Tool',
    mobileLabel: 'Build',
    description:
      'Chạy docker build/push qua terminal local (SIT / UAT / Cả 2) và tự cập nhật version về Note Env dùng chung.',
    ctaLabel: 'Mở Build Tool',
    href: '/tools/build',
    icon: Terminal,
    feature: 'buildTool',
  },
  {
    id: 'podApi',
    title: 'Pod API (K8s S2S & cURL)',
    desktopLabel: 'Pod API',
    mobileLabel: 'Pod API',
    description:
      'Gọi trực tiếp HTTP/cURL từ bên trong Pod K8s (HTTP-only an toàn), tự lấy IAM S2S Token, xem JSON Tree & lưu kho API dự án.',
    ctaLabel: 'Mở Pod API',
    href: '/tools/pod-api',
    icon: Globe,
    feature: 'buildTool',
  },
  {
    id: 'logs',
    title: 'K8s Log & Trace AI',
    desktopLabel: 'Log AI',
    mobileLabel: 'Logs',
    description:
      'Đọc live kubectl logs / dán stack trace Java & Oracle, ẩn secret tự động, gom cụm lỗi trùng & chẩn đoán AI.',
    ctaLabel: 'Mở Log AI',
    href: '/tools/logs',
    icon: FileSearch,
    anyFeature: ['ai', 'buildTool'],
  },
  {
    id: 'android',
    title: 'Android App',
    desktopLabel: 'Android',
    mobileLabel: 'APK',
    description: 'Tải file cài đặt Android APK phiên bản mới nhất với đầy đủ tính năng đồng bộ.',
    ctaLabel: 'Download APK',
    href: '/download',
    icon: Smartphone,
  },
]

export const TOOLS_BY_ID: Record<ToolId, ToolDefinition> = TOOLS_REGISTRY.reduce(
  (acc, tool) => {
    acc[tool.id] = tool
    return acc
  },
  {} as Record<ToolId, ToolDefinition>,
)

export function isToolPermitted(
  user: AppUser | null | undefined,
  tool: ToolDefinition,
): boolean {
  if (tool.feature && !hasFeaturePermission(user, tool.feature)) return false
  if (tool.anyFeature && !tool.anyFeature.some((f) => hasFeaturePermission(user, f))) return false
  return true
}

export function getPermittedToolIds(user: AppUser | null | undefined): Set<ToolId> {
  const result = new Set<ToolId>()
  for (const tool of TOOLS_REGISTRY) {
    if (isToolPermitted(user, tool)) {
      result.add(tool.id)
    }
  }
  return result
}
