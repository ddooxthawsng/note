import { useMemo, useState } from 'react'
import {
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Edit3,
  Flag,
  ListTodo,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react'
import { formatTaskDueDate, isDatePast, isDateToday, parseIsoDate } from '@/shared/utils/format'
import toast from 'react-hot-toast'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { useTaskStore, selectFilteredTasks, type TaskFilter } from '@/tools/notes/tasks/store/taskStore'
import { createTask, deleteTask, toggleTaskCompletion, updateTask } from '@/tools/notes/tasks/services/taskService'
import type { Task, TaskPriority } from '@/tools/notes/tasks/types/task'
import { cancelTaskNotification, scheduleTaskNotification } from '@/shared/utils/notifications'
import { askGeminiToParseTasks } from '@/shared/utils/ai'
import { cn } from '@/shared/utils/cn'
import CustomSelect from '@/shared/components/CustomSelect'

const PRIORITY_STYLES: Record<TaskPriority, { label: string; badge: string }> = {
  high: { label: 'High', badge: 'bg-status-err/15 text-status-err border-status-err/30' },
  medium: { label: 'Medium', badge: 'bg-status-warn/15 text-status-warn border-status-warn/30' },
  low: { label: 'Low', badge: 'bg-accent/10 text-accent-text border-accent/25' },
}

export default function TasksPage() {
  const { user } = useAuth()
  const allTasks = useTaskStore((s) => s.tasks)
  const tasks = useTaskStore(selectFilteredTasks)
  const loading = useTaskStore((s) => s.loading)
  const filter = useTaskStore((s) => s.filter)
  const setFilter = useTaskStore((s) => s.setFilter)
  const removeTask = useTaskStore((s) => s.removeTask)

  const [title, setTitle] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [priority, setPriority] = useState<TaskPriority>('medium')
  const [adding, setAdding] = useState(false)
  const [search, setSearch] = useState('')
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | 'all'>('all')

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editDueDate, setEditDueDate] = useState('')
  const [editPriority, setEditPriority] = useState<TaskPriority>('medium')

  // AI Task Builder States
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiGenerating, setAiGenerating] = useState(false)
  const [showAiBuilder, setShowAiBuilder] = useState(false)

  const stats = useMemo(() => {
    const total = allTasks.length
    const completed = allTasks.filter((t) => t.isCompleted).length
    const active = total - completed
    const overdue = allTasks.filter((t) => !t.isCompleted && t.dueDate && isDatePast(parseIsoDate(t.dueDate))).length
    const pct = total ? Math.round((completed / total) * 100) : 0
    return { total, completed, active, overdue, pct }
  }, [allTasks])

  const visibleTasks = useMemo(() => {
    const q = search.trim().toLowerCase()
    return tasks.filter((t) => {
      if (priorityFilter !== 'all' && (t.priority ?? 'medium') !== priorityFilter) return false
      if (q && !t.title.toLowerCase().includes(q)) return false
      return true
    })
  }, [tasks, search, priorityFilter])

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!user) return
    if (!title.trim()) {
      return toast.error('Task title cannot be empty')
    }

    setAdding(true)
    try {
      const taskId = await createTask(user.uid, {
        title: title.trim(),
        dueDate: dueDate || null,
        priority,
      })
      if (dueDate) {
        await scheduleTaskNotification(taskId, title.trim(), dueDate)
      }
      toast.success('Task created!')
      setTitle('')
      setDueDate('')
      setPriority('medium')
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setAdding(false)
    }
  }

  async function handleAiGenerate() {
    if (!user || !aiPrompt.trim()) return
    setAiGenerating(true)
    try {
      const parsedTasks = await askGeminiToParseTasks(aiPrompt.trim())
      if (parsedTasks.length === 0) {
        toast.error('AI could not identify any tasks. Try rephrasing.')
        return
      }

      let createdCount = 0
      for (const t of parsedTasks) {
        const taskId = await createTask(user.uid, {
          title: t.title,
          dueDate: t.dueDate,
          priority: 'medium',
        })
        if (t.dueDate) {
          await scheduleTaskNotification(taskId, t.title, t.dueDate)
        }
        createdCount++
      }

      toast.success(`Successfully created ${createdCount} tasks using AI!`)
      setAiPrompt('')
      setShowAiBuilder(false)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setAiGenerating(false)
    }
  }

  async function handleToggle(taskId: string, currentStatus: boolean) {
    try {
      await toggleTaskCompletion(taskId, !currentStatus)
      if (!currentStatus) {
        await cancelTaskNotification(taskId)
      } else {
        const task = allTasks.find((t) => t.id === taskId)
        if (task?.dueDate) {
          await scheduleTaskNotification(taskId, task.title, task.dueDate)
        }
      }
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  function startEdit(task: Task) {
    setEditingId(task.id)
    setEditTitle(task.title)
    setEditDueDate(task.dueDate ?? '')
    setEditPriority(task.priority ?? 'medium')
  }

  async function saveEdit(taskId: string) {
    if (!editTitle.trim()) {
      toast.error('Task title cannot be empty')
      return
    }
    try {
      await updateTask(taskId, {
        title: editTitle.trim(),
        dueDate: editDueDate || null,
        priority: editPriority,
      })
      setEditingId(null)
      toast.success('Task updated')
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  async function handleDelete(task: Task) {
    if (!user || task.userId !== user.uid) {
      toast.error('Cannot delete task: owner mismatch')
      return
    }

    try {
      await deleteTask(task.id)
      removeTask(task.id)
      await cancelTaskNotification(task.id)
      toast.success('Task deleted')
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  async function handleClearCompleted() {
    const completed = allTasks.filter((t) => t.isCompleted)
    if (!completed.length) return
    try {
      await Promise.all(
        completed.map(async (t) => {
          await deleteTask(t.id)
          removeTask(t.id)
          await cancelTaskNotification(t.id)
        }),
      )
      toast.success(`Cleared ${completed.length} completed task(s)`)
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  async function handleCopyTask(text: string) {
    await navigator.clipboard.writeText(text)
    toast.success('Copied task!')
  }

  function getDueDateBadge(dateStr: string | null, isCompleted: boolean) {
    if (!dateStr) return null
    const date = parseIsoDate(dateStr)
    const isOverdue = isDatePast(date) && !isCompleted

    let label = ''
    try {
      label = formatTaskDueDate(date, dateStr.includes('T'))
    } catch {
      label = dateStr
    }

    if (isOverdue) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-status-err text-white px-2.5 py-0.5 text-[11px] font-semibold animate-pulse shadow-sm">
          <Calendar size={11} />
          Overdue: {label}
        </span>
      )
    }

    if (isDateToday(date) && !isCompleted) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-status-warn/20 text-status-warn px-2.5 py-0.5 text-[11px] font-semibold border border-status-warn/30">
          <Calendar size={11} />
          Today: {label}
        </span>
      )
    }

    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium',
          isCompleted ? 'bg-rail text-ink-muted' : 'bg-accent/10 text-accent-text',
        )}
      >
        <Calendar size={11} />
        Due: {label}
      </span>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 pb-24 sm:p-6 md:pb-8 animate-fade-in-up">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        {/* Header + Stats */}
        <div className="rounded-2xl border border-line bg-panel p-4 sm:p-5 shadow-sm">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
            <div>
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">Tasks</h1>
              <p className="text-sm text-ink-muted">
                {stats.active} active · {stats.completed} completed
                {stats.overdue > 0 ? ` · ${stats.overdue} overdue` : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1 rounded-xl border border-line bg-ground p-1">
                {(['all', 'active', 'completed'] as TaskFilter[]).map((f) => (
                  <button
                    key={f}
                    onClick={() => {
                      setFilter(f)
                      useUserPrefsStore.getState().patchPrefs('notes', { taskFilter: f })
                    }}
                    className={cn(
                      'rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all capitalize',
                      filter === f
                        ? 'bg-accent text-white shadow-sm'
                        : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    {f}
                  </button>
                ))}
              </div>
              {stats.completed > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearCompleted()}
                  className="rounded-xl border border-line bg-ground px-3 py-2 text-xs font-semibold text-ink-muted transition hover:border-status-err/40 hover:text-status-err"
                >
                  Clear completed ({stats.completed})
                </button>
              )}
            </div>
          </div>

          {/* Progress bar */}
          <div className="mt-4">
            <div className="mb-1 flex items-center justify-between text-xs text-ink-muted">
              <span>Completion progress</span>
              <span className="font-semibold text-ink">{stats.pct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-rail">
              <div
                className="h-full rounded-full bg-accent transition-all duration-500"
                style={{ width: `${stats.pct}%` }}
              />
            </div>
          </div>
        </div>

        {/* AI Task Builder Toggle & Accordion */}
        <div>
          <button
            type="button"
            onClick={() => setShowAiBuilder(!showAiBuilder)}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent-text hover:text-accent-text-hover transition-colors"
          >
            <Sparkles size={16} />
            {showAiBuilder ? 'Hide AI Task Builder' : 'Try AI Task Builder (Natural Language)'}
          </button>

          {showAiBuilder && (
            <div className="mt-3 rounded-2xl border border-dashed border-accent/40 bg-accent/5 p-4 shadow-sm animate-slide-down">
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold text-accent-text">
                <Sparkles size={15} /> AI Task Builder
              </h3>
              <p className="mb-3 text-xs text-ink-muted">
                Type a prompt (e.g. "Design logo today at 3pm, review code tomorrow at 10am"). AI will parse and create tasks automatically.
              </p>
              <div className="flex flex-col gap-3">
                <div className="relative">
                  <textarea
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder="Tell AI what tasks you want to create..."
                    rows={3}
                    className="w-full rounded-xl border border-line bg-ground px-4 py-2.5 text-sm outline-none focus:border-accent"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleAiGenerate}
                    disabled={aiGenerating || !aiPrompt.trim()}
                    className="flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-accent-hover active:scale-95 disabled:opacity-50"
                  >
                    {aiGenerating ? <Loader2 size={16} className="animate-spin" /> : <Wand2 size={16} />}
                    {aiGenerating ? 'Parsing & Creating...' : 'Generate Tasks'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Add Task Form */}
        <form
          onSubmit={handleCreate}
          className="flex flex-col gap-2.5 rounded-2xl border border-line bg-panel p-3.5 shadow-sm md:flex-row md:items-center"
        >
          <div className="relative flex-1">
            <input
              type="text"
              placeholder="What needs to be done?"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border border-line bg-ground px-4 py-2.5 text-sm outline-none focus:border-accent"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <CustomSelect
              value={priority}
              onChange={(val) => setPriority(val as TaskPriority)}
              ariaLabel="Priority"
              options={[
                { value: 'high', label: '🔴 High' },
                { value: 'medium', label: '🟡 Medium' },
                { value: 'low', label: '🔵 Low' },
              ]}
              className="min-w-[125px]"
            />
            <input
              type="datetime-local"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="rounded-xl border border-line bg-ground px-3 py-2 text-sm outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={adding || !title.trim()}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-accent-hover active:scale-95 disabled:opacity-50"
            >
              {adding ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
              Add
            </button>
          </div>
        </form>

        {/* Search & Priority Filter Bar */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-md">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks..."
              className="w-full rounded-xl border border-line bg-ground py-2 pl-9 pr-3 text-sm outline-none focus:border-accent"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'high', 'medium', 'low'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPriorityFilter(p)}
                className={cn(
                  'rounded-lg border px-2.5 py-1 text-xs font-semibold capitalize transition',
                  priorityFilter === p
                    ? 'border-accent bg-accent/15 text-accent-text'
                    : 'border-line bg-ground text-ink-muted hover:text-ink',
                )}
              >
                {p === 'all' ? 'All priorities' : p}
              </button>
            ))}
          </div>
        </div>

        {/* Task List */}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-12 text-ink-muted">
            <Loader2 className="mb-2 animate-spin text-accent-text" size={28} />
            Loading tasks...
          </div>
        ) : visibleTasks.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-panel py-16 text-center text-ink-muted">
            <ListTodo size={44} className="mb-3 text-ink-muted/30" />
            <h3 className="font-semibold text-ink">No tasks found</h3>
            <p className="mt-1 text-sm">Create a task above or let AI generate a checklist for you.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {visibleTasks.map((task) => {
              const p = task.priority ?? 'medium'
              const isEditing = editingId === task.id
              return (
                <div
                  key={task.id}
                  className={cn(
                    'group flex flex-col gap-3 rounded-2xl border border-line bg-panel p-3.5 transition-all duration-200 hover:border-accent/40 hover:shadow-md sm:flex-row sm:items-center sm:justify-between',
                    task.isCompleted && 'opacity-65',
                  )}
                >
                  {isEditing ? (
                    <div className="flex flex-1 flex-wrap items-center gap-2">
                      <input
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="min-w-[180px] flex-1 rounded-lg border border-accent bg-ground px-3 py-1.5 text-sm outline-none"
                        autoFocus
                      />
                      <CustomSelect
                        size="sm"
                        value={editPriority}
                        onChange={(val) => setEditPriority(val as TaskPriority)}
                        ariaLabel="Edit priority"
                        options={[
                          { value: 'high', label: '🔴 High' },
                          { value: 'medium', label: '🟡 Medium' },
                          { value: 'low', label: '🔵 Low' },
                        ]}
                      />
                      <input
                        type="datetime-local"
                        value={editDueDate}
                        onChange={(e) => setEditDueDate(e.target.value)}
                        className="rounded-lg border border-line bg-ground px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => void saveEdit(task.id)}
                        className="rounded-lg bg-accent p-2 text-white hover:bg-accent-hover"
                        title="Save"
                      >
                        <Check size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg border border-line p-2 text-ink-muted hover:text-ink"
                        title="Cancel"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <button
                          onClick={() => handleToggle(task.id, task.isCompleted)}
                          className="mt-0.5 shrink-0 text-ink-muted transition hover:text-accent-text active:scale-90"
                          aria-label={task.isCompleted ? 'Mark incomplete' : 'Mark complete'}
                        >
                          {task.isCompleted ? (
                            <CheckCircle2 size={21} className="text-status-ok" />
                          ) : (
                            <Circle size={21} />
                          )}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p
                              className={cn(
                                'break-words text-sm font-medium transition-all',
                                task.isCompleted ? 'line-through text-ink-muted' : 'text-ink',
                              )}
                            >
                              {task.title}
                            </p>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold', PRIORITY_STYLES[p].badge)}>
                              <Flag size={10} /> {PRIORITY_STYLES[p].label}
                            </span>
                            {getDueDateBadge(task.dueDate, task.isCompleted)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => void handleCopyTask(task.title)}
                          title="Copy task text"
                          className="rounded-lg p-1.5 text-ink-muted hover:bg-rail hover:text-accent-text"
                        >
                          <Copy size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(task)}
                          title="Edit task"
                          className="rounded-lg p-1.5 text-ink-muted hover:bg-rail hover:text-accent-text"
                        >
                          <Edit3 size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(task)}
                          title="Delete task"
                          className="rounded-lg p-1.5 text-ink-muted hover:bg-status-err/10 hover:text-status-err"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
