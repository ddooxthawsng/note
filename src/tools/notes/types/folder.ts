import type { Timestamp } from 'firebase/firestore'
import type { SharePermission } from '@/tools/notes/types/note'

/** Shape of a folder stored in Firestore. */
export interface FolderDoc {
  userId: string
  ownerEmail?: string | null
  name: string
  parentId: string | null
  order?: number | null
  sharedWith?: string[]
  sharedPermissions?: Record<string, SharePermission>
  createdAt: Timestamp | null
}

/** Client-side Folder with normalized timestamps. */
export interface Folder extends Omit<FolderDoc, 'createdAt'> {
  id: string
  createdAt: number | null
  order: number | null
  sharedWith?: string[]
  sharedPermissions?: Record<string, SharePermission>
  ownerEmail?: string | null
}
