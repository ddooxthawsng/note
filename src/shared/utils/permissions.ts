import type { AppUser } from '@/shared/types/user'

export type UserRole = 'admin' | 'sub_admin' | 'user'

export type FeaturePermissionKey =
  | 'notes'
  | 'chat'
  | 'skills'
  | 'storage'
  | 'storageUpload'
  | 'windowsSync'
  | 'ai'
  | 'aiCodeEditor'
  | 'aiRanking'
  | 'telegramStorage'
  | 'docToMarkdown'
  | 'buildTool'
  | 'agentWorkspace'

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
  {
    key: 'agentWorkspace',
    label: 'Agent Workspace',
    description: 'Ghép máy và theo dõi phiên mô phỏng chỉ đọc trong dự án cá nhân',
  },
]

export const ALL_PERMISSIONS_TRUE: UserPermissions = {
  notes: true,
  chat: true,
  skills: true,
  storage: true,
  storageUpload: true,
  windowsSync: true,
  ai: true,
  aiCodeEditor: true,
  aiRanking: true,
  telegramStorage: true,
  docToMarkdown: true,
  buildTool: true,
  agentWorkspace: true,
}

export const VIEW_ONLY_PERMISSIONS: UserPermissions = {
  notes: true,
  chat: true,
  skills: true,
  storage: true,
  storageUpload: false,
  windowsSync: false,
  ai: true,
  aiCodeEditor: false,
  aiRanking: true,
  telegramStorage: false,
  docToMarkdown: true,
  buildTool: false,
  agentWorkspace: false,
}

const ALL_PERMISSIONS_FALSE: UserPermissions = {
  notes: false,
  chat: false,
  skills: false,
  storage: false,
  storageUpload: false,
  windowsSync: false,
  ai: false,
  aiCodeEditor: false,
  aiRanking: false,
  telegramStorage: false,
  docToMarkdown: false,
  buildTool: false,
  agentWorkspace: false,
}

type PermissionSubject =
  | Pick<AppUser, 'role' | 'canUpload' | 'permissions'>
  | {
      role?: UserRole | string
      canUpload?: boolean
      permissions?: Partial<UserPermissions> | null
    }
  | null
  | undefined

export function isSuperAdmin(user: Pick<AppUser, 'role'> | { role?: string } | null | undefined): boolean {
  return user?.role === 'admin'
}

export function isSubAdmin(user: Pick<AppUser, 'role'> | { role?: string } | null | undefined): boolean {
  return user?.role === 'sub_admin'
}

export function isStaffAdmin(user: Pick<AppUser, 'role'> | { role?: string } | null | undefined): boolean {
  return user?.role === 'admin' || user?.role === 'sub_admin'
}

export function canAssignRoles(actor: Pick<AppUser, 'role'> | { role?: string } | null | undefined): boolean {
  return isSuperAdmin(actor)
}

export function canManageTargetUser(
  actor: Pick<AppUser, 'role'> | { role?: string } | null | undefined,
  target: Pick<AppUser, 'role'> | { role?: string } | null | undefined,
): boolean {
  if (isSuperAdmin(actor)) return true
  if (isSubAdmin(actor)) {
    const targetRole = target?.role ?? 'user'
    return targetRole === 'user'
  }
  return false
}

export function canEditPermission(actor: PermissionSubject, target: PermissionSubject, key: FeaturePermissionKey) {
  if (!target || isSuperAdmin(target)) return false
  if (key === 'agentWorkspace') return isSuperAdmin(actor)
  return isStaffAdmin(actor) && !isSubAdmin(target)
}

export function permissionPatch(actor: PermissionSubject, target: PermissionSubject, changes: Partial<UserPermissions>) {
  const patch: Partial<UserPermissions> = {}
  for (const { key } of FEATURE_PERMISSION_META) {
    if (typeof changes[key] === 'boolean' && canEditPermission(actor, target, key)) patch[key] = changes[key]
  }
  return patch
}

export function resolveUserPermissions(user: PermissionSubject): UserPermissions {
  if (!user) return { ...ALL_PERMISSIONS_FALSE }
  if (isSuperAdmin(user)) return { ...ALL_PERMISSIONS_TRUE }

  const raw = user.permissions ?? undefined
  if (isSubAdmin(user)) return { ...ALL_PERMISSIONS_TRUE, agentWorkspace: raw?.agentWorkspace === true }
  const fallbackUpload = Boolean(user.canUpload)

  return {
    notes: typeof raw?.notes === 'boolean' ? raw.notes : true,
    chat: typeof raw?.chat === 'boolean' ? raw.chat : true,
    skills: typeof raw?.skills === 'boolean' ? raw.skills : true,
    storage: typeof raw?.storage === 'boolean' ? raw.storage : true,
    storageUpload: typeof raw?.storageUpload === 'boolean' ? raw.storageUpload : fallbackUpload,
    windowsSync: typeof raw?.windowsSync === 'boolean' ? raw.windowsSync : fallbackUpload,
    ai: typeof raw?.ai === 'boolean' ? raw.ai : true,
    aiCodeEditor: typeof raw?.aiCodeEditor === 'boolean' ? raw.aiCodeEditor : fallbackUpload,
    aiRanking: typeof raw?.aiRanking === 'boolean' ? raw.aiRanking : true,
    telegramStorage: typeof raw?.telegramStorage === 'boolean' ? raw.telegramStorage : fallbackUpload,
    docToMarkdown: typeof raw?.docToMarkdown === 'boolean' ? raw.docToMarkdown : true,
    buildTool: typeof raw?.buildTool === 'boolean' ? raw.buildTool : false,
    agentWorkspace: raw?.agentWorkspace === true,
  }
}

export function hasFeaturePermission(user: PermissionSubject, key: FeaturePermissionKey): boolean {
  return resolveUserPermissions(user)[key]
}
