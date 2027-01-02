import { useNavigate } from 'react-router-dom'
import {
  Calendar,
  CheckCircle2,
  CheckSquare,
  Circle,
  Clock,
  FileText,
  Flag,
  Play,
  Repeat,
  Timer,
} from 'lucide-react'
import { Badge } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { useUiStore } from '@/shared/store/uiStore'
import { useNoteStore } from '@/tools/notes/store/noteStore'
import type { Task, TaskGroupBy, TaskStatus } from '@/tools/notes/tasks/types/task'
import {
  getSubtaskProgress,
  getTaskStatus,
  groupTasks,
  isTaskDueToday,
  isTaskOverdue,
} from '@/tools/notes/tasks/utils/taskHelpers'
import {
  formatDueLabel,
  PRIORITY_META,
  RECURRENCE_META,
} from '@/tools/notes/tasks/utils/taskDisplay'

interface TaskListViewProps {
  tasks: Task[]
  groupBy: TaskGroupBy
  selectedIds: Set<string>
  onToggleSelected: (taskId: string) => void
  onToggleComplete: (task: Task) => void
  onStatusChange: (task: Task, status: TaskStatus) => void
  onOpenDetail: (task: Task, startFocus?: boolean) => void
}

const GROUP_ACCENT: Record<string, string> = {
  overdue: 'text-status-err',
  today: 'text-status-warn',
  upcoming: 'text-status-info',
  high: 'text-status-err',
  medium: 'text-status-warn',
  low: 'text-status-info',
  done: 'text-status-ok',
}

export default function TaskListView({
  tasks,
  groupBy,
  selectedIds,
  onToggleSelected,
  onToggleComplete,
  onStatusChange,
  onOpenDetail,
}: TaskListViewProps) {
  const navigate = useNavigate()
  const notes = useNoteStore((s) => s.notes)
  const noteTitleById = new Map(notes.map((n) => [n.id, n.title || 'Ghi chú chưa đặt tên']))

  const groups = groupTasks(tasks, groupBy)

  function openLinkedNote(noteId: string, e: React.MouseEvent) {
    e.stopPropagation()
    useUiStore.getState().setEditingNoteId(noteId)
    navigate('/tools/notes')
  }

  return (
    <div className="flex flex-col gap-5">
      {groups.map((group) => (
        <section key={group.id} className="flex flex-col gap-2">
          {groupBy !== 'none' && (
            <div className="flex items-center gap-2 px-1">
              <h2
                className={cn(
                  'text-xs font-semibold uppercase tracking-wide text-ink-muted',
                  GROUP_ACCENT[group.id],
                )}
              >
                {group.label}
              </h2>
              <span className="font-mono text-[11px] tabular-nums text-ink-faint">
                {group.tasks.length}
              </span>
              <div className="h-px flex-1 bg-line" />
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            {group.tasks.map((task) => {
              const status = getTaskStatus(task)
              const isDone = status === 'done'
              const isInProgress = status === 'in_progress'
              const p = task.priority ?? 'medium'
              const selected = selectedIds.has(task.id)
              const overdue = isTaskOverdue(task)
              const dueToday = !overdue && !isDone && isTaskDueToday(task)
              const subProgress = getSubtaskProgress(task.subtasks)
              const linkedNoteTitle = task.linkedNoteId
                ? noteTitleById.get(task.linkedNoteId) ?? 'Ghi chú liên kết'
                : null

              return (
                <div
                  key={task.id}
                  onClick={() => onOpenDetail(task)}
                  className={cn(
                    'group flex cursor-pointer items-start gap-2.5 rounded-xl border bg-panel px-3 py-2.5 transition-colors hover:border-line-strong',
                    selected ? 'border-accent bg-accent-soft/25' : 'border-line',
                    isDone && 'opacity-70',
                  )}
                >
                  {/* Selection checkbox */}
                  <input
                    type="checkbox"
                    checked={selected}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => onToggleSelected(task.id)}
                    aria-label={`Chọn công việc ${task.title}`}
                    className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-line-strong accent-[oklch(var(--accent-lch))]"
                  />

                  {/* Status toggle */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onToggleComplete(task)
                    }}
                    aria-label={isDone ? 'Đánh dấu chưa hoàn thành' : 'Đánh dấu hoàn thành'}
                    className="mt-0.5 shrink-0 text-ink-muted transition hover:text-accent-text"
                  >
                    {isDone ? (
                      <CheckCircle2 size={18} className="text-status-ok" />
                    ) : isInProgress ? (
                      <Clock size={18} className="text-status-info" />
                    ) : (
                      <Circle size={18} />
                    )}
                  </button>

                  {/* Body */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'break-words text-sm font-medium',
                          isDone ? 'text-ink-muted line-through' : 'text-ink',
                        )}
                      >
                        {task.title}
                      </span>
                      {isInProgress && (
                        <Badge className="border-status-info/30 bg-status-info/15 text-[10px] text-status-info">
                          Đang làm
                        </Badge>
                      )}
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                          PRIORITY_META[p].badgeClass,
                        )}
                      >
                        <Flag size={10} />
                        {PRIORITY_META[p].label}
                      </span>

                      {task.dueDate && (
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium',
                            overdue
                              ? 'border-status-err/40 bg-status-err/15 text-status-err'
                              : dueToday
                                ? 'border-status-warn/40 bg-status-warn/15 text-status-warn'
                                : isDone
                                  ? 'border-line bg-subtle text-ink-muted'
                                  : 'border-line bg-ground text-ink-body',
                          )}
                        >
                          <Calendar size={10} />
                          {overdue ? 'Quá hạn: ' : dueToday ? 'Hôm nay: ' : ''}
                          {formatDueLabel(task.dueDate)}
                        </span>
                      )}

                      {subProgress.total > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-line bg-subtle px-2 py-0.5 font-mono text-[10px] tabular-nums text-ink-body">
                          <CheckSquare size={10} className="text-ink-muted" />
                          {subProgress.done}/{subProgress.total}
                        </span>
                      )}

                      {task.recurrence && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent-text">
                          <Repeat size={10} />
                          {RECURRENCE_META[task.recurrence]}
                        </span>
                      )}

                      {(task.tags ?? []).map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md border border-line bg-ground px-1.5 py-0.5 text-[10px] text-ink-muted"
                        >
                          #{tag}
                        </span>
                      ))}

                      {linkedNoteTitle && task.linkedNoteId && (
                        <button
                          type="button"
                          onClick={(e) => openLinkedNote(task.linkedNoteId!, e)}
                          className="inline-flex max-w-[180px] items-center gap-1 rounded-md border border-brass/30 bg-brass-soft px-1.5 py-0.5 text-[10px] font-medium text-ink transition hover:border-brass/60"
                          title={`Mở ghi chú: ${linkedNoteTitle}`}
                        >
                          <FileText size={10} className="shrink-0 text-brass" />
                          <span className="truncate">{linkedNoteTitle}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Quick actions */}
                  <div className="flex shrink-0 items-center gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                    {status === 'todo' && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          onStatusChange(task, 'in_progress')
                        }}
                        title="Bắt đầu làm"
                        aria-label="Bắt đầu làm"
                        className="rounded-md p-1.5 text-ink-muted transition hover:bg-status-info/15 hover:text-status-info"
                      >
                        <Play size={14} />
                      </button>
                    )}
                    {!isDone && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          onOpenDetail(task, true)
                        }}
                        title="Bắt đầu Pomodoro Focus"
                        aria-label="Bắt đầu Pomodoro Focus"
                        className="rounded-md p-1.5 text-ink-muted transition hover:bg-accent-soft hover:text-accent-text"
                      >
                        <Timer size={14} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
