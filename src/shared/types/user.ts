import type { UserPermissions } from '@/shared/utils/permissions'
import type { UserAccountPreferences } from '@/shared/store/userPrefsHelpers'

export interface AppUser {
  uid: string
  email: string | null
  displayName: string | null
  photoURL: string | null
  role?: 'admin' | 'user'
  status?: 'pending' | 'approved' | 'rejected'
  canUpload?: boolean
  permissions?: UserPermissions
  geminiApiKey?: string | null
  hasGeminiApiKey?: boolean
  preferences?: UserAccountPreferences
  preferencesUpdatedAt?: number
  mustChangePassword?: boolean
}

export interface UserProfile {
  email: string
  displayName: string
  photoURL: string
  bio: string
  theme: 'light' | 'dark'
  language: string
  createdAt: number | null
  updatedAt: number | null
}
