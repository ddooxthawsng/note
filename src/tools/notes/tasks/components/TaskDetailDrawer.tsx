import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Calendar,
  Copy,
  ExternalLink,
  FilePlus2,
  FileText,
  Save,
  Tag,
  Trash2,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import {
  Button,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  Textarea,
} from '@/shared/ui'
import CustomSelect from '@/shared/components/CustomSelect'
import { confirmDialog } from '@/shared/utils/dialog'
import { escapeHtml } from '@/shared/utils/format'
import { useUiStore } from '@/shared/store/uiStore'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import { createNote } from '@/tools/notes/services/noteService'
import { deleteTask, duplicateTask, updateTask } from '@/tools/notes/tasks/services/taskService'
import { cancelTaskNotification, scheduleTaskNotification } from '@/shared/utils/notifications'
import type {
  Task,
  TaskPriority,
  TaskRecurrence,
  TaskStatus,
  TaskSubtask,
} from '@/tools/notes/tasks/types/task'
import {
  getTaskStatus,
  normalizeTagInput,
  presetToDateTimeLocal,
  splitTextWithLinks,
  toDateTimeLocalValue,
} from '@/tools/notes/tasks/utils/taskHelpers'
import TaskFocusTimer, {
  POMODORO_BREAK_SECONDS,
  POMODORO_WORK_SECONDS,
} from '@/tools/notes/tasks/components/TaskFocusTimer'
import TaskSubtasksSection from '@/tools/notes/tasks/components/TaskSubtasksSection'

interface TaskDetailDrawerProps {
  task: Task | null
  userId: string
  autoStartFocus?: boolean
  onClose: () => void
  onDeleted?: (taskId: string) => void
}

export default function TaskDetailDrawer({
  task,
  userId,
  autoStartFocus = false,
  onClose,
  onDeleted,
}: TaskDetailDrawerProps) {
  const navigate = useNavigate()
  const notes = useNoteStore((s) => s.notes)

  const [title, setTitle] = useState('')
  const [status, setStatus] = useState<TaskStatus>('todo')
  const [priority, setPriority] = useState<TaskPriority>('medium')
  const [dueDate, setDueDate] = useState('')
  const [recurrence, setRecurrence] = useState<TaskRecurrence | ''>('')
  const [tags, setTags] = useState<string[]>([])
  const [tagInput, setTagInput] = useState('')
  const [description, setDescription] = useState('')
  const [subtasks, setSubtasks] = useState<TaskSubtask[]>([])
  const [linkedNoteId, setLinkedNoteId] = useState('')
  const [saving, setSaving] = useState(false)

  const [timerMode, setTimerMode] = useState<'work' | 'break'>('work')
  const [secondsLeft, setSecondsLeft] = useState(POMODORO_WORK_SECONDS)
  const [timerRunning, setTimerRunning] = useState(false)

  useEffect(() => {
    if (!task) {
      setTimerRunning(false)
      return
    }
    const nextStatus = getTaskStatus(task)
    setTitle(task.title)
    setStatus(nextStatus)
    setPriority(task.priority ?? 'medium')
    setDueDate(toDateTimeLocalValue(task.dueDate))
    setRecurrence(task.recurrence ?? '')
    setTags(task.tags ?? [])
    setTagInput('')
    setDescription(task.description ?? '')
    setSubtasks(task.subtasks ?? [])
    setLinkedNoteId(task.linkedNoteId ?? '')
    setTimerMode('work')
    setSecondsLeft(POMODORO_WORK_SECONDS)
    if (autoStartFocus && nextStatus !== 'done') {
      setTimerRunning(true)
      if (nextStatus === 'todo') {
        setStatus('in_progress')
        void updateTask(task.id, { status: 'in_progress' }).catch((err) => {
          toast.error((err as Error).message)
        })
      }
    } else {
      setTimerRunning(false)
    }
  }, [task?.id, autoStartFocus])

  const noteOptions = useMemo(
    () => [
      { value: '', label: 'Không liên kết ghi chú' },
      ...notes
        .filter((n) => !n.isDeleted)
        .map((n) => ({ value: n.id, label: n.title || 'Ghi chú chưa đặt tên' })),
    ],
    [notes],
  )

  const descSegments = useMemo(() => splitTextWithLinks(description), [description])
  const hasDescLink = descSegments.some((s) => s.kind === 'link')

  if (!task) {
    return (
      <Sheet open={false} onOpenChange={() => onClose()}>
        <SheetContent side="right">
          <SheetTitle className="sr-only">Chi tiết công việc</SheetTitle>
        </SheetContent>
      </Sheet>
    )
  }

  async function handleSave() {
    if (!task) return
    const cleanTitle = title.trim()
    if (!cleanTitle) {
      toast.error('Tên công việc không được để trống')
      return
    }
    const pendingTag = normalizeTagInput(tagInput)
    const finalTags =
      pendingTag && !tags.includes(pendingTag) && tags.length < 20
        ? [...tags, pendingTag]
        : tags
    if (pendingTag) {
      setTags(finalTags)
      setTagInput('')
    }

    setSaving(true)
    try {
      const res = await updateTask(task.id, {
        title: cleanTitle,
        status,
        isCompleted: status === 'done',
        priority,
        dueDate: dueDate || null,
        recurrence: recurrence || null,
        tags: finalTags,
        description,
        subtasks,
        linkedNoteId: linkedNoteId || null,
      })
      if (status === 'done' || !dueDate) {
        await cancelTaskNotification(task.id)
      } else {
        await scheduleTaskNotification(task.id, cleanTitle, dueDate)
      }
      toast.success(
        res.nextTask ? 'Đã hoàn thành và tạo lịch lặp tiếp theo!' : 'Đã lưu thay đổi',
      )
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  function addTag() {
    const clean = normalizeTagInput(tagInput)
    if (!clean) return
    setTags((prev) => (prev.includes(clean) || prev.length >= 20 ? prev : [...prev, clean]))
    setTagInput('')
  }

  async function handleToggleTimer() {
    if (!task) return
    const nextRunning = !timerRunning
    setTimerRunning(nextRunning)
    if (nextRunning && status === 'todo') {
      setStatus('in_progress')
      try {
        await updateTask(task.id, { status: 'in_progress' })
      } catch (err) {
        toast.error((err as Error).message)
      }
    }
  }

  function openLinkedNote() {
    if (!linkedNoteId) return
    useUiStore.getState().setEditingNoteId(linkedNoteId)
    onClose()
    navigate('/tools/notes')
  }

  async function handleCreateNoteFromTask() {
    if (!task) return
    try {
      const checklistHtml =
        subtasks.length > 0
          ? `<h3>Checklist</h3><ul>${subtasks
              .map((s) => `<li>${s.done ? '✅' : '⬜'} ${escapeHtml(s.title)}</li>`)
              .join('')}</ul>`
          : ''
      const bodyHtml = `<p>${escapeHtml(description || 'Ghi chú được tạo từ công việc.')}</p>${checklistHtml}`
      const noteId = await createNote(userId, {
        title: title.trim() || task.title,
        content: bodyHtml,
        tags: [...tags],
      })
      setLinkedNoteId(noteId)
      await updateTask(task.id, { linkedNoteId: noteId })
      toast.success('Đã tạo ghi chú mới và liên kết với công việc')
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  async function handleDuplicate() {
    if (!task) return
    try {
      await duplicateTask(userId, {
        ...task,
        title: title.trim() || task.title,
        description,
        subtasks,
        tags,
        priority,
        dueDate: dueDate || null,
        recurrence: recurrence || null,
        linkedNoteId: linkedNoteId || null,
      })
      toast.success('Đã nhân bản công việc')
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  async function handleDelete() {
    if (!task) return
    const ok = await confirmDialog(
      'Xóa công việc này?',
      `Bạn chắc chắn muốn xóa "${task.title}"?`,
      'Xóa',
    )
    if (!ok) return
    try {
      await deleteTask(task.id)
      await cancelTaskNotification(task.id)
      onDeleted?.(task.id)
      onClose()
      toast.success('Đã xóa công việc')
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  return (
    <Sheet open={true} onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetContent side="right" className="sm:max-w-[500px]">
        <div className="shrink-0 border-b border-line px-4 py-3 pr-12">
          <SheetTitle>Chi tiết công việc</SheetTitle>
          <SheetDescription className="truncate">
            Chỉnh sửa trạng thái, checklist, ghi chú liên kết &amp; Pomodoro
          </SheetDescription>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
          <div>
            <label className="mb-1 block text-[11px] font-semibold uppercase text-ink-muted">
              Tên công việc
            </label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} className="bg-ground font-medium" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase text-ink-muted">
                Trạng thái
              </label>
              <CustomSelect
                size="sm"
                value={status}
                onChange={(val) => setStatus(val as TaskStatus)}
                ariaLabel="Trạng thái công việc"
                options={[
                  { value: 'todo', label: 'Cần làm' },
                  { value: 'in_progress', label: 'Đang làm' },
                  { value: 'done', label: 'Hoàn thành' },
                ]}
                className="w-full"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase text-ink-muted">
                Ưu tiên
              </label>
              <CustomSelect
                size="sm"
                value={priority}
                onChange={(val) => setPriority(val as TaskPriority)}
                ariaLabel="Mức độ ưu tiên"
                options={[
                  { value: 'high', label: 'Cao' },
                  { value: 'medium', label: 'Trung bình' },
                  { value: 'low', label: 'Thấp' },
                ]}
                className="w-full"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-ink-muted">
                  Hạn hoàn thành
                </label>
                <input
                  type="datetime-local"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="h-8 w-full rounded-md border border-line bg-ground px-2.5 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-ink-muted">
                  Lặp lại
                </label>
                <CustomSelect
                  size="sm"
                  value={recurrence}
                  onChange={(val) => setRecurrence(val as TaskRecurrence | '')}
                  ariaLabel="Lặp lại công việc"
                  options={[
                    { value: '', label: 'Không lặp' },
                    { value: 'daily', label: 'Hàng ngày' },
                    { value: 'weekly', label: 'Hàng tuần' },
                    { value: 'monthly', label: 'Hàng tháng' },
                  ]}
                  className="w-full"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Calendar size={12} className="text-ink-muted" />
              {(
                [
                  { id: 'today', label: 'Hôm nay' },
                  { id: 'tomorrow', label: 'Ngày mai' },
                  { id: 'nextWeek', label: 'Tuần sau' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setDueDate(presetToDateTimeLocal(p.id))}
                  className="rounded-md border border-line bg-ground px-2 py-0.5 text-[11px] text-ink-body hover:border-accent/40 hover:text-accent-text"
                >
                  {p.label}
                </button>
              ))}
              {dueDate && (
                <button
                  type="button"
                  onClick={() => setDueDate('')}
                  className="rounded-md border border-line bg-ground px-2 py-0.5 text-[11px] text-ink-muted hover:text-status-err"
                >
                  Xóa hạn
                </button>
              )}
            </div>
          </div>

          <TaskFocusTimer
            mode={timerMode}
            secondsLeft={secondsLeft}
            running={timerRunning}
            onModeChange={(nextMode) => {
              setTimerRunning(false)
              setTimerMode(nextMode)
              setSecondsLeft(nextMode === 'work' ? POMODORO_WORK_SECONDS : POMODORO_BREAK_SECONDS)
            }}
            onSecondsChange={setSecondsLeft}
            onToggleRunning={() => void handleToggleTimer()}
            onReset={() => {
              setTimerRunning(false)
              setSecondsLeft(timerMode === 'work' ? POMODORO_WORK_SECONDS : POMODORO_BREAK_SECONDS)
            }}
          />

          <div>
            <label className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase text-ink-muted">
              <Tag size={11} /> Nhãn
            </label>
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-ground p-2">
              {tags.map((t) => (
                <span
                  key={t}
                  className="inline-flex items-center gap-1 rounded-md border border-line bg-panel px-2 py-0.5 text-xs text-ink-body"
                >
                  #{t}
                  <button
                    type="button"
                    onClick={() => setTags((prev) => prev.filter((item) => item !== t))}
                    aria-label={`Xóa nhãn ${t}`}
                    className="text-ink-muted hover:text-status-err"
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
              <input
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault()
                    addTag()
                  }
                }}
                onBlur={() => {
                  if (tagInput.trim()) addTag()
                }}
                placeholder="Thêm nhãn (Enter)..."
                className="min-w-[120px] flex-1 bg-transparent text-xs text-ink outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold uppercase text-ink-muted">
              Mô tả
            </label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              placeholder="Ghi chú chi tiết, dán liên kết https://..."
              className="bg-ground text-xs"
            />
            {hasDescLink && (
              <div className="mt-1.5 rounded-md border border-line bg-subtle/60 px-2.5 py-1.5 text-xs leading-relaxed text-ink-body">
                {descSegments.map((seg, i) =>
                  seg.kind === 'link' && seg.href ? (
                    <a
                      key={i}
                      href={seg.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-0.5 break-all text-accent-text underline underline-offset-2 hover:opacity-80"
                    >
                      {seg.value}
                      <ExternalLink size={10} />
                    </a>
                  ) : (
                    <span key={i}>{seg.value}</span>
                  ),
                )}
              </div>
            )}
          </div>

          <TaskSubtasksSection subtasks={subtasks} onChange={setSubtasks} />

          <div className="space-y-2">
            <label className="flex items-center gap-1 text-[11px] font-semibold uppercase text-ink-muted">
              <FileText size={11} /> Ghi chú liên kết
            </label>
            <CustomSelect
              size="sm"
              searchable
              value={linkedNoteId}
              onChange={setLinkedNoteId}
              ariaLabel="Chọn ghi chú liên kết"
              options={noteOptions}
              className="w-full"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              {linkedNoteId && (
                <Button type="button" variant="outline" size="sm" onClick={openLinkedNote}>
                  <ExternalLink size={13} />
                  Mở ghi chú
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" onClick={() => void handleCreateNoteFromTask()}>
                <FilePlus2 size={13} />
                Tạo ghi chú mới từ Task
              </Button>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-rail px-4 py-3">
          <div className="flex items-center gap-1.5">
            <Button type="button" variant="outline" size="sm" onClick={() => void handleDuplicate()}>
              <Copy size={13} />
              Nhân bản
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleDelete()}
              className="border-status-err/30 text-status-err hover:bg-status-err/10"
            >
              <Trash2 size={13} />
              Xóa
            </Button>
          </div>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={saving || !title.trim()}
            onClick={() => void handleSave()}
          >
            <Save size={13} />
            {saving ? 'Đang lưu...' : 'Lưu'}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
