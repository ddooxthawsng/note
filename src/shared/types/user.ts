import type { UserPermissions, UserRole } from '@/shared/utils/permissions'
import type { UserAccountPreferences } from '@/shared/store/userPrefsHelpers'

export type { UserRole }

export interface AppUser {
  uid: string
  email: string | null
  displayName: string | null
  photoURL: string | null
  role?: UserRole
  status?: 'pending' | 'approved' | 'rejected'
  canUpload?: boolean
  permissions?: UserPermissions
  geminiApiKey?: string | null
  hasGeminiApiKey?: boolean
  preferences?: UserAccountPreferences
  preferencesUpdatedAt?: number
  mustChangePassword?: boolean
}
