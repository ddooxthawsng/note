import type { SharePermission } from '@/tools/notes/types/note'

/** Shape of a folder stored in D1. */
export interface FolderDoc {
  userId: string
  ownerEmail?: string | null
  name: string
  parentId: string | null
  order?: number | null
  sharedWith?: string[]
  sharedPermissions?: Record<string, SharePermission>
  createdAt: number | null
}

/** Client-side Folder with normalized timestamps. */
export interface Folder extends FolderDoc {
  id: string
  order: number | null
}
