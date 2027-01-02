import { useMemo, useState } from 'react'
import { Calendar, CheckSquare, Plus, Repeat } from 'lucide-react'
import toast from 'react-hot-toast'
import { Button, Input } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { cancelTaskNotification, scheduleTaskNotification } from '@/shared/utils/notifications'
import { createTask, reorderTasks, updateTask } from '@/tools/notes/tasks/services/taskService'
import type { Task, TaskStatus } from '@/tools/notes/tasks/types/task'
import {
  getSubtaskProgress,
  getTaskStatus,
  isTaskDueToday,
  isTaskOverdue,
} from '@/tools/notes/tasks/utils/taskHelpers'
import { formatDueLabel, PRIORITY_META } from '@/tools/notes/tasks/utils/taskDisplay'

interface TaskKanbanViewProps {
  userId: string
  tasks: Task[]
  onOpenDetail: (task: Task) => void
}

const COLUMNS: Array<{ status: TaskStatus; title: string; dotClass: string }> = [
  { status: 'todo', title: 'Cần làm', dotClass: 'bg-ink-muted' },
  { status: 'in_progress', title: 'Đang làm', dotClass: 'bg-status-info' },
  { status: 'done', title: 'Hoàn thành', dotClass: 'bg-status-ok' },
]

export default function TaskKanbanView({ userId, tasks, onOpenDetail }: TaskKanbanViewProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dragOverCol, setDragOverCol] = useState<TaskStatus | null>(null)
  const [dragOverCardId, setDragOverCardId] = useState<string | null>(null)
  const [addingCol, setAddingCol] = useState<TaskStatus | null>(null)
  const [quickTitle, setQuickTitle] = useState('')

  const grouped = useMemo(() => {
    const map: Record<TaskStatus, Task[]> = {
      todo: [],
      in_progress: [],
      done: [],
    }
    for (const t of tasks) {
      map[getTaskStatus(t)].push(t)
    }
    const sortByOrder = (a: Task, b: Task) => {
      const ao = typeof a.sortOrder === 'number' && Number.isFinite(a.sortOrder) ? a.sortOrder : null
      const bo = typeof b.sortOrder === 'number' && Number.isFinite(b.sortOrder) ? b.sortOrder : null
      if (ao !== null && bo !== null && ao !== bo) return ao - bo
      if (ao !== null && bo === null) return -1
      if (ao === null && bo !== null) return 1
      return (b.createdAt ?? 0) - (a.createdAt ?? 0)
    }
    map.todo.sort(sortByOrder)
    map.in_progress.sort(sortByOrder)
    map.done.sort(sortByOrder)
    return map
  }, [tasks])

  async function commitDrop(targetStatus: TaskStatus, beforeTaskId: string | null) {
    const activeDragId = draggingId
    setDraggingId(null)
    setDragOverCol(null)
    setDragOverCardId(null)
    if (!activeDragId) return
    if (beforeTaskId && activeDragId === beforeTaskId) return

    const dragged = tasks.find((t) => t.id === activeDragId)
    if (!dragged) return

    const sourceStatus = getTaskStatus(dragged)
    const targetList = grouped[targetStatus].filter((t) => t.id !== dragged.id)
    let insertIdx = targetList.length
    if (beforeTaskId) {
      const idx = targetList.findIndex((t) => t.id === beforeTaskId)
      if (idx >= 0) insertIdx = idx
    }
    targetList.splice(insertIdx, 0, dragged)
    const draggedSortOrder = (insertIdx + 1) * 1000

    const isCompletingRecurring =
      sourceStatus !== 'done' && targetStatus === 'done' && Boolean(dragged.recurrence)

    try {
      if (isCompletingRecurring) {
        const res = await updateTask(dragged.id, {
          status: 'done',
          isCompleted: true,
          sortOrder: draggedSortOrder,
        })
        await cancelTaskNotification(dragged.id)
        const otherItems: Array<{ id: string; status?: TaskStatus; sortOrder: number }> = []
        targetList.forEach((task, index) => {
          if (task.id === dragged.id) return
          otherItems.push({ id: task.id, status: targetStatus, sortOrder: (index + 1) * 1000 })
        })
        grouped[sourceStatus]
          .filter((t) => t.id !== dragged.id)
          .forEach((task, index) => {
            otherItems.push({ id: task.id, sortOrder: (index + 1) * 1000 })
          })
        if (otherItems.length > 0) {
          await reorderTasks(otherItems)
        }
        if (res.nextTask) {
          toast.success('Đã hoàn thành và tạo lịch lặp tiếp theo!')
        }
        return
      }

      const items: Array<{ id: string; status?: TaskStatus; sortOrder: number }> = targetList.map(
        (task, index) => ({
          id: task.id,
          status: targetStatus,
          sortOrder: (index + 1) * 1000,
        }),
      )

      if (sourceStatus !== targetStatus) {
        const sourceRemaining = grouped[sourceStatus].filter((t) => t.id !== dragged.id)
        sourceRemaining.forEach((task, index) => {
          items.push({
            id: task.id,
            sortOrder: (index + 1) * 1000,
          })
        })
      }

      await reorderTasks(items)

      if (sourceStatus !== 'done' && targetStatus === 'done') {
        await cancelTaskNotification(dragged.id)
      } else if (sourceStatus === 'done' && targetStatus !== 'done' && dragged.dueDate) {
        await scheduleTaskNotification(dragged.id, dragged.title, dragged.dueDate)
      }
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  async function handleQuickAdd(status: TaskStatus, e: React.FormEvent) {
    e.preventDefault()
    const clean = quickTitle.trim()
    if (!clean) return
    try {
      const maxOrder = grouped[status].reduce(
        (acc, t) => Math.max(acc, typeof t.sortOrder === 'number' ? t.sortOrder : 0),
        0,
      )
      await createTask(userId, {
        title: clean,
        status,
        isCompleted: status === 'done',
        sortOrder: maxOrder + 1000,
      })
      setQuickTitle('')
      setAddingCol(null)
      toast.success('Đã thêm công việc')
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      {COLUMNS.map((col) => {
        const colTasks = grouped[col.status]
        const isOver = dragOverCol === col.status
        return (
          <div
            key={col.status}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOverCol(col.status)
              setDragOverCardId(null)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDragOverCol((prev) => (prev === col.status ? null : prev))
                setDragOverCardId(null)
              }
            }}
            onDrop={(e) => {
              e.preventDefault()
              void commitDrop(col.status, null)
            }}
            className={cn(
              'flex min-h-[260px] flex-col rounded-xl border bg-rail p-3 transition-colors',
              isOver ? 'border-accent bg-accent-soft/30' : 'border-line',
            )}
          >
            {/* Column header */}
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className={cn('h-2 w-2 rounded-full', col.dotClass)} />
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink">
                  {col.title}
                </h3>
                <span className="rounded-full border border-line bg-panel px-1.5 py-0 font-mono text-[10px] tabular-nums text-ink-muted">
                  {colTasks.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setAddingCol((prev) => (prev === col.status ? null : col.status))
                  setQuickTitle('')
                }}
                aria-label={`Thêm việc vào ${col.title}`}
                className="rounded-md p-1 text-ink-muted transition hover:bg-panel hover:text-ink"
              >
                <Plus size={14} />
              </button>
            </div>

            {/* Cards */}
            <div className="flex flex-1 flex-col gap-2">
              {colTasks.map((task) => {
                const p = task.priority ?? 'medium'
                const sub = getSubtaskProgress(task.subtasks)
                const overdue = isTaskOverdue(task)
                const dueToday = !overdue && col.status !== 'done' && isTaskDueToday(task)
                const isCardOver = dragOverCardId === task.id && draggingId !== task.id

                return (
                  <div
                    key={task.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/plain', task.id)
                      e.dataTransfer.effectAllowed = 'move'
                      setDraggingId(task.id)
                    }}
                    onDragEnd={() => {
                      setDraggingId(null)
                      setDragOverCol(null)
                      setDragOverCardId(null)
                    }}
                    onDragOver={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setDragOverCol(col.status)
                      setDragOverCardId(task.id)
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      void commitDrop(col.status, task.id)
                    }}
                    onClick={() => onOpenDetail(task)}
                    className={cn(
                      'cursor-pointer rounded-lg border bg-panel p-3 transition-all hover:border-line-strong',
                      draggingId === task.id && 'opacity-45',
                      isCardOver ? 'border-accent ring-1 ring-accent/40' : 'border-line',
                    )}
                  >
                    <p
                      className={cn(
                        'break-words text-sm font-medium',
                        col.status === 'done' ? 'text-ink-muted line-through' : 'text-ink',
                      )}
                    >
                      {task.title}
                    </p>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold',
                          PRIORITY_META[p].badgeClass,
                        )}
                      >
                        <span className={cn('h-1.5 w-1.5 rounded-full', PRIORITY_META[p].dotClass)} />
                        {PRIORITY_META[p].shortLabel}
                      </span>

                      {task.dueDate && (
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 text-[10px] font-medium',
                            overdue
                              ? 'text-status-err'
                              : dueToday
                                ? 'text-status-warn'
                                : 'text-ink-muted',
                          )}
                        >
                          <Calendar size={10} />
                          {formatDueLabel(task.dueDate)}
                        </span>
                      )}

                      {sub.total > 0 && (
                        <span className="inline-flex items-center gap-0.5 font-mono text-[10px] tabular-nums text-ink-muted">
                          <CheckSquare size={10} />
                          {sub.done}/{sub.total}
                        </span>
                      )}

                      {task.recurrence && (
                        <Repeat size={10} className="text-accent-text" />
                      )}
                    </div>

                    {(task.tags ?? []).length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {(task.tags ?? []).slice(0, 3).map((tag) => (
                          <span
                            key={tag}
                            className="rounded border border-line bg-ground px-1.5 py-0 text-[10px] text-ink-muted"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}

              {colTasks.length === 0 && addingCol !== col.status && (
                <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-line py-8 text-xs text-ink-faint">
                  Kéo thẻ vào đây
                </div>
              )}
            </div>

            {/* Inline quick add per column */}
            {addingCol === col.status && (
              <form
                onSubmit={(e) => void handleQuickAdd(col.status, e)}
                className="mt-2.5 flex flex-col gap-2 rounded-lg border border-line bg-panel p-2"
              >
                <Input
                  autoFocus
                  value={quickTitle}
                  onChange={(e) => setQuickTitle(e.target.value)}
                  placeholder="Tên công việc..."
                  className="h-8 bg-ground text-xs"
                />
                <div className="flex justify-end gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setAddingCol(null)
                      setQuickTitle('')
                    }}
                  >
                    Hủy
                  </Button>
                  <Button type="submit" variant="primary" size="sm" disabled={!quickTitle.trim()}>
                    Thêm
                  </Button>
                </div>
              </form>
            )}
          </div>
        )
      })}
    </div>
  )
}
