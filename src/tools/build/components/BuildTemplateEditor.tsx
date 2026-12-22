import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Loader2, Plus, Save, Trash2, Variable } from 'lucide-react'
import toast from 'react-hot-toast'
import TiptapEditor from '@/tools/notes/components/Editor/TiptapEditor'
import { countWords, updateNote } from '@/tools/notes/services/noteService'
import type { Note } from '@/tools/notes/types/note'
import { ApiError } from '@/shared/lib/apiClient'
import { confirmDialog } from '@/shared/utils/dialog'
import { cn } from '@/shared/utils/cn'
import {
  extractNoteEnvVars,
  patchNoteEnvVars,
  renameNoteEnvVarKey,
  type NoteEnvVar,
} from '../buildNoteParser'
import {
  createBeServiceSnippetHtml,
  createCustomBlockSnippetHtml,
  createFeServiceSnippetHtml,
} from '../buildTemplatePresets'
import BuildEnvSidebar from './BuildEnvSidebar'

interface BuildTemplateEditorProps {
  note: Note
  canEdit: boolean
  isOwner: boolean
  editorEmail: string | null
  onSaved: (updated: Note) => void
  onDelete?: () => void
}

const AUTOSAVE_MS = 1400

export default function BuildTemplateEditor({
  note,
  canEdit,
  isOwner,
  editorEmail,
  onSaved,
  onDelete,
}: BuildTemplateEditorProps) {
  const [title, setTitle] = useState(note.title || '')
  const [externalContent, setExternalContent] = useState(note.content || '')
  const [contentVersion, setContentVersion] = useState(0)
  const [envVars, setEnvVars] = useState<NoteEnvVar[]>(() => extractNoteEnvVars(note.content || ''))
  const [envSidebarOpen, setEnvSidebarOpen] = useState(true)
  const [isDirty, setIsDirty] = useState(false)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')

  const getHtmlRef = useRef<(() => string) | null>(null)
  const latestContentRef = useRef(note.content || '')
  const updatedAtRef = useRef<number | null>(note.updatedAt ?? null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const parseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const titleRef = useRef(title)
  titleRef.current = title
  const dirtyRef = useRef(false)
  dirtyRef.current = isDirty

  useEffect(() => {
    setTitle(note.title || '')
    setExternalContent(note.content || '')
    latestContentRef.current = note.content || ''
    updatedAtRef.current = note.updatedAt ?? null
    setContentVersion((v) => v + 1)
    setEnvVars(extractNoteEnvVars(note.content || ''))
    setIsDirty(false)
    setSaveState('idle')
  }, [note.id])

  // Sync external server updates when idle (e.g. after a Build auto-bumping versions!)
  useEffect(() => {
    if (dirtyRef.current) return
    if (note.updatedAt && updatedAtRef.current && note.updatedAt <= updatedAtRef.current) return
    if (note.content !== latestContentRef.current || note.title !== titleRef.current) {
      setTitle(note.title || '')
      setExternalContent(note.content || '')
      latestContentRef.current = note.content || ''
      updatedAtRef.current = note.updatedAt ?? null
      setContentVersion((v) => v + 1)
      setEnvVars(extractNoteEnvVars(note.content || ''))
    }
  }, [note.content, note.title, note.updatedAt])

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
      if (parseTimerRef.current) clearTimeout(parseTimerRef.current)
    }
  }, [])

  const readCurrentHtml = useCallback(() => {
    const live = getHtmlRef.current?.()
    if (typeof live === 'string') {
      latestContentRef.current = live
      return live
    }
    return latestContentRef.current
  }, [])

  const saveNow = useCallback(
    async (showToast = false) => {
      if (!canEdit) return
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      const nextTitle = titleRef.current.trim() || 'Untitled Build Template'
      const nextHtml = readCurrentHtml()
      setSaveState('saving')
      try {
        const saved = await updateNote(
          note.id,
          {
            title: nextTitle,
            content: nextHtml,
            wordCount: countWords(nextHtml),
            lastEditedBy: editorEmail,
          },
          {
            expectedUpdatedAt: updatedAtRef.current ?? undefined,
          },
        )
        if (saved) {
          updatedAtRef.current = saved.updatedAt ?? Date.now()
          onSaved(saved)
        }
        setIsDirty(false)
        setSaveState('saved')
        if (showToast) toast.success('Đã lưu template build!')
      } catch (err) {
        setSaveState('idle')
        if (err instanceof ApiError && err.status === 409) {
          toast.error('Template vừa được cập nhật từ phiên khác. Hãy bấm Làm mới trước khi lưu.')
        } else {
          toast.error(err instanceof Error ? err.message : 'Không thể lưu template')
        }
      }
    },
    [canEdit, editorEmail, note.id, onSaved, readCurrentHtml],
  )

  const scheduleAutosave = useCallback(() => {
    if (!canEdit) return
    setIsDirty(true)
    setSaveState('idle')
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      void saveNow(false)
    }, AUTOSAVE_MS)
  }, [canEdit, saveNow])

  const handleDocChange = useCallback(() => {
    scheduleAutosave()
    if (parseTimerRef.current) clearTimeout(parseTimerRef.current)
    parseTimerRef.current = setTimeout(() => {
      setEnvVars(extractNoteEnvVars(readCurrentHtml()))
    }, 250)
  }, [readCurrentHtml, scheduleAutosave])

  const applyHtmlMutation = useCallback(
    (nextHtml: string) => {
      latestContentRef.current = nextHtml
      setExternalContent(nextHtml)
      setContentVersion((v) => v + 1)
      setEnvVars(extractNoteEnvVars(nextHtml))
      scheduleAutosave()
    },
    [scheduleAutosave],
  )

  const handleEnvValueChange = useCallback(
    (key: string, nextValue: string) => {
      if (!canEdit) return
      const patched = patchNoteEnvVars(readCurrentHtml(), { [key]: nextValue })
      if (patched.changedCount === 0) return
      applyHtmlMutation(patched.html)
    },
    [applyHtmlMutation, canEdit, readCurrentHtml],
  )

  const handleEnvKeyRename = useCallback(
    (oldKey: string, newKey: string) => {
      if (!canEdit) return
      const renamed = renameNoteEnvVarKey(readCurrentHtml(), oldKey, newKey)
      if (renamed.changedCount === 0) return
      applyHtmlMutation(renamed.html)
      toast.success(`Đã đổi tên biến thành ${newKey}`)
    },
    [applyHtmlMutation, canEdit, readCurrentHtml],
  )

  const handleAppendSnippet = useCallback(
    (snippetHtml: string, label: string) => {
      if (!canEdit) return
      const current = readCurrentHtml()
      applyHtmlMutation(`${current}${snippetHtml}`)
      toast.success(`Đã chèn ${label}`)
    },
    [applyHtmlMutation, canEdit, readCurrentHtml],
  )

  async function handleDeleteTemplate() {
    if (!isOwner || !onDelete) return
    const ok = await confirmDialog(
      'Xoá template build?',
      `Xoá "${note.title}"? Template sẽ được chuyển vào thùng rác.`,
      'Xoá template',
    )
    if (ok) onDelete()
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-hairline/80 bg-canvas-card/85 shadow-sm backdrop-blur-xl dark:border-gray-800/80 dark:bg-dark-elevated/85">
      {/* Editor Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-3 dark:border-gray-800">
        <div className="flex min-w-[200px] flex-1 items-center gap-2">
          <input
            type="text"
            value={title}
            readOnly={!canEdit}
            onChange={(e) => {
              setTitle(e.target.value)
              scheduleAutosave()
            }}
            placeholder="Tên Build Template..."
            className="min-w-0 flex-1 rounded-lg border border-hairline bg-canvas px-3 py-1.5 font-serif text-lg text-ink outline-none focus:border-primary dark:border-gray-700 dark:bg-dark dark:text-gray-100"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {canEdit && (
            <button
              type="button"
              disabled={!isDirty || saveState === 'saving'}
              onClick={() => void saveNow(true)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition',
                isDirty
                  ? 'bg-primary text-white shadow-sm hover:bg-primary-hover'
                  : 'border border-hairline bg-canvas-soft text-ink-muted/70 dark:border-gray-700 dark:bg-dark',
              )}
            >
              {saveState === 'saving' ? (
                <Loader2 size={13} className="animate-spin" />
              ) : saveState === 'saved' && !isDirty ? (
                <Check size={13} className="text-success" />
              ) : (
                <Save size={13} />
              )}
              <span>{saveState === 'saved' && !isDirty ? 'Đã lưu' : 'Lưu Template'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setEnvSidebarOpen((v) => !v)}
            className={cn(
              'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition',
              envSidebarOpen
                ? 'border-primary/40 bg-primary/15 text-primary'
                : 'border-hairline bg-canvas-soft text-ink-muted hover:text-primary dark:border-gray-700 dark:bg-dark',
            )}
          >
            <Variable size={13} />
            <span>Env ({envVars.length})</span>
          </button>
          {isOwner && onDelete && (
            <button
              type="button"
              onClick={() => void handleDeleteTemplate()}
              className="rounded-lg border border-hairline bg-canvas-soft p-1.5 text-ink-muted transition hover:border-error/40 hover:text-error dark:border-gray-700 dark:bg-dark"
              title="Xoá template này"
            >
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Quick Insert Bar */}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-hairline/60 bg-canvas-soft/50 px-4 py-2 text-[11px] dark:border-gray-800 dark:bg-dark/40">
          <span className="mr-1 font-semibold uppercase tracking-wider text-ink-muted">Chèn nhanh:</span>
          <button
            type="button"
            onClick={() => handleAppendSnippet(createFeServiceSnippetHtml('NEW'), 'Service FE (SIT+UAT)')}
            className="inline-flex items-center gap-1 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-1 font-semibold text-sky-700 transition hover:bg-sky-500 hover:text-white dark:text-sky-300"
          >
            <Plus size={11} /> FE (SIT+UAT)
          </button>
          <button
            type="button"
            onClick={() => handleAppendSnippet(createBeServiceSnippetHtml('NEW'), 'Service BE (Multi-tag)')}
            className="inline-flex items-center gap-1 rounded-md border border-purple-500/30 bg-purple-500/10 px-2 py-1 font-semibold text-purple-700 transition hover:bg-purple-500 hover:text-white dark:text-purple-300"
          >
            <Plus size={11} /> BE (Multi-tag)
          </button>
          <button
            type="button"
            onClick={() => handleAppendSnippet(createCustomBlockSnippetHtml('Custom Deploy'), 'Khối lệnh tự do')}
            className="inline-flex items-center gap-1 rounded-md border border-teal-500/30 bg-teal-500/10 px-2 py-1 font-semibold text-teal-700 transition hover:bg-teal-600 hover:text-white dark:text-teal-300"
          >
            <Plus size={11} /> Khối lệnh tự do
          </button>
          <span className="ml-auto hidden text-ink-muted md:inline">
            Bôi đen biến trong khối copy rồi bấm nút <code className="rounded bg-primary/10 px-1 text-primary">#</code> để tạo biến Env dùng chung.
          </span>
        </div>
      )}

      {/* Split Editor + Right Env Sidebar */}
      <div className="flex min-h-[520px] flex-col lg:flex-row">
        <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6">
          <TiptapEditor
            content={externalContent}
            contentVersion={contentVersion}
            onDocChange={handleDocChange}
            getHtmlRef={getHtmlRef}
            editable={canEdit}
            enableBuildEnvTools={true}
          />
        </div>
        {envSidebarOpen && envVars.length > 0 && (
          <BuildEnvSidebar
            envVars={envVars}
            canEdit={canEdit}
            onUpdateValue={handleEnvValueChange}
            onRenameKey={handleEnvKeyRename}
            onClose={() => setEnvSidebarOpen(false)}
          />
        )}
      </div>
    </section>
  )
}
