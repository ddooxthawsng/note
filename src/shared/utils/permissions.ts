import type { AppUser } from '@/shared/types/user'

export type FeaturePermissionKey =
  | 'notes'
  | 'chat'
  | 'skills'
  | 'storage'
  | 'storageUpload'
  | 'windowsSync'
  | 'githubTrending'
  | 'ai'
  | 'aiCodeEditor'
  | 'aiRanking'
  | 'telegramStorage'
  | 'docToMarkdown'
  | 'buildTool'

export type UserPermissions = Record<FeaturePermissionKey, boolean>

export interface FeaturePermissionMeta {
  key: FeaturePermissionKey
  label: string
  description: string
}

export const FEATURE_PERMISSION_META: FeaturePermissionMeta[] = [
  {
    key: 'notes',
    label: 'Notes',
    description: 'Tạo, chỉnh sửa và quản lý ghi chú, thư mục và công việc',
  },
  {
    key: 'chat',
    label: 'Chat Realtime',
    description: 'Nhắn tin và chia sẻ tệp nhanh theo thời gian thực',
  },
  {
    key: 'skills',
    label: 'Skills Builder',
    description: 'Quản lý, xem trước và xuất Agent Skills',
  },
  {
    key: 'storage',
    label: 'Xem Kho lưu trữ',
    description: 'Duyệt, xem trước và tải xuống tệp trong Kho lưu trữ',
  },
  {
    key: 'storageUpload',
    label: 'Upload & Sửa Kho',
    description: 'Tải tệp lên, tạo thư mục và xóa tệp trong Kho lưu trữ',
  },
  {
    key: 'windowsSync',
    label: 'Đồng bộ Windows',
    description: 'Đồng bộ thư mục máy tính Windows với Kho lưu trữ',
  },
  {
    key: 'githubTrending',
    label: 'GitHub Trending',
    description: 'Khám phá repository nổi bật hàng ngày trên GitHub',
  },
  {
    key: 'ai',
    label: 'Trợ lý AI',
    description: 'Chat AI, định dạng ghi chú và tìm kiếm thông minh bằng AI',
  },
  {
    key: 'aiCodeEditor',
    label: 'AI Code Editor',
    description: 'Cho phép AI đọc và sửa code trực tiếp trong thư mục Windows đang đồng bộ',
  },
  {
    key: 'aiRanking',
    label: 'Bảng xếp hạng AI Model',
    description: 'Xem bảng xếp hạng model AI (Free/Trả phí) và phân loại khả năng',
  },
  {
    key: 'telegramStorage',
    label: 'Telegram Fallback (>X MB)',
    description: 'Tải lên và lưu tệp dung lượng lớn qua kênh Telegram Private fallback',
  },
  {
    key: 'docToMarkdown',
    label: 'Document to Markdown',
    description: 'Chuyển đổi PDF, Word, Excel, PowerPoint, HTML, ZIP sang Markdown',
  },
  {
    key: 'buildTool',
    label: 'Build Tool',
    description: 'Chạy build/deploy local, quản lý cấu hình build và check/update K8s',
  },
]

export const ALL_PERMISSIONS_TRUE: UserPermissions = {
  notes: true,
  chat: true,
  skills: true,
  storage: true,
  storageUpload: true,
  windowsSync: true,
  githubTrending: true,
  ai: true,
  aiCodeEditor: true,
  aiRanking: true,
  telegramStorage: true,
  docToMarkdown: true,
  buildTool: true,
}

export const VIEW_ONLY_PERMISSIONS: UserPermissions = {
  notes: true,
  chat: true,
  skills: true,
  storage: true,
  storageUpload: false,
  windowsSync: false,
  githubTrending: true,
  ai: true,
  aiCodeEditor: false,
  aiRanking: true,
  telegramStorage: false,
  docToMarkdown: true,
  buildTool: false,
}

const ALL_PERMISSIONS_FALSE: UserPermissions = {
  notes: false,
  chat: false,
  skills: false,
  storage: false,
  storageUpload: false,
  windowsSync: false,
  githubTrending: false,
  ai: false,
  aiCodeEditor: false,
  aiRanking: false,
  telegramStorage: false,
  docToMarkdown: false,
  buildTool: false,
}

type PermissionSubject =
  | Pick<AppUser, 'role' | 'canUpload' | 'permissions'>
  | {
      role?: 'admin' | 'user'
      canUpload?: boolean
      permissions?: Partial<UserPermissions> | null
    }
  | null
  | undefined

export function resolveUserPermissions(user: PermissionSubject): UserPermissions {
  if (!user) return { ...ALL_PERMISSIONS_FALSE }
  if (user.role === 'admin') return { ...ALL_PERMISSIONS_TRUE }

  const raw = user.permissions ?? undefined
  const fallbackUpload = Boolean(user.canUpload)

  return {
    notes: typeof raw?.notes === 'boolean' ? raw.notes : true,
    chat: typeof raw?.chat === 'boolean' ? raw.chat : true,
    skills: typeof raw?.skills === 'boolean' ? raw.skills : true,
    storage: typeof raw?.storage === 'boolean' ? raw.storage : true,
    storageUpload: typeof raw?.storageUpload === 'boolean' ? raw.storageUpload : fallbackUpload,
    windowsSync: typeof raw?.windowsSync === 'boolean' ? raw.windowsSync : fallbackUpload,
    githubTrending: typeof raw?.githubTrending === 'boolean' ? raw.githubTrending : true,
    ai: typeof raw?.ai === 'boolean' ? raw.ai : true,
    aiCodeEditor: typeof raw?.aiCodeEditor === 'boolean' ? raw.aiCodeEditor : fallbackUpload,
    aiRanking: typeof raw?.aiRanking === 'boolean' ? raw.aiRanking : true,
    telegramStorage: typeof raw?.telegramStorage === 'boolean' ? raw.telegramStorage : fallbackUpload,
    docToMarkdown: typeof raw?.docToMarkdown === 'boolean' ? raw.docToMarkdown : true,
    buildTool: typeof raw?.buildTool === 'boolean' ? raw.buildTool : false,
  }
}

export function hasFeaturePermission(user: PermissionSubject, key: FeaturePermissionKey): boolean {
  return resolveUserPermissions(user)[key]
}
