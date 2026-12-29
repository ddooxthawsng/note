export type NoteType = 'note' | 'list' | 'table' | 'sketch' | 'build'
export type SharePermission = 'view' | 'edit'
export type AccessRole = 'owner' | 'edit' | 'view' | 'none'

export interface NoteAttachment {
  id: string
  fileKey?: string
  fileName: string
  mimeType: string
  size: number
  url?: string
  manifest?: { fileName: string; mimeType: string; size: number } // legacy read-only compat
}

export interface NoteHistoryEntry {
  title: string
  content: string
  folderId: string | null
  tags: string[]
  type: NoteType
  wordCount: number
  color: string | null
  isShared?: boolean
  editedBy?: string | null
  updatedAt: number | null
  savedAt: number
}

/** Stored note shape (timestamps are epoch milliseconds). */
export interface NoteDoc {
  userId: string
  title: string
  content: string // Tiptap HTML
  contentTruncated?: boolean
  folderId: string | null
  tags: string[]
  isPinned: boolean
  isFavorite: boolean
  type: NoteType
  wordCount: number
  color: string | null
  isDeleted: boolean
  isShared?: boolean
  sharedWith?: string[]
  sharedPermissions?: Record<string, SharePermission>
  lastEditedBy?: string | null
  createdAt: number | null
  updatedAt: number | null
  deletedAt: number | null
  order?: number | null
  history?: NoteHistoryEntry[]
  attachments?: NoteAttachment[]
}

export interface NoteUpdateOptions {
  expectedUpdatedAt?: number | null
  forceOverwrite?: boolean
  forceHistorySnapshot?: boolean
  skipSingleNotify?: boolean
  notifyBuildTemplate?: boolean
  reason?: string
}

/** App-side note (id attached, timestamps normalized to millis). */
export interface Note extends NoteDoc {
  id: string
}

export type NewNoteInput = Partial<
  Pick<
    NoteDoc,
    'title' | 'content' | 'folderId' | 'tags' | 'type' | 'color' | 'attachments' | 'sharedWith' | 'sharedPermissions'
  >
>
