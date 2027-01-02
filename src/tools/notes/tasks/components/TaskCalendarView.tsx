import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import toast from 'react-hot-toast'
import { Button, Input } from '@/shared/ui'
import { cn } from '@/shared/utils/cn'
import { createTask } from '@/tools/notes/tasks/services/taskService'
import type { Task } from '@/tools/notes/tasks/types/task'
import { buildCalendarMonthGrid, getTaskStatus } from '@/tools/notes/tasks/utils/taskHelpers'
import { PRIORITY_META } from '@/tools/notes/tasks/utils/taskDisplay'

interface TaskCalendarViewProps {
  userId: string
  tasks: Task[]
  onOpenDetail: (task: Task) => void
}

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
const MONTH_NAMES = [
  'Tháng 1',
  'Tháng 2',
  'Tháng 3',
  'Tháng 4',
  'Tháng 5',
  'Tháng 6',
  'Tháng 7',
  'Tháng 8',
  'Tháng 9',
  'Tháng 10',
  'Tháng 11',
  'Tháng 12',
]

export default function TaskCalendarView({ userId, tasks, onOpenDetail }: TaskCalendarViewProps) {
  const now = new Date()
  const [viewYear, setViewYear] = useState(now.getFullYear())
  const [viewMonth, setViewMonth] = useState(now.getMonth())
  const [quickAddDate, setQuickAddDate] = useState<string | null>(null)
  const [quickTitle, setQuickTitle] = useState('')

  const cells = useMemo(
    () => buildCalendarMonthGrid(viewYear, viewMonth, tasks, new Date()),
    [viewYear, viewMonth, tasks],
  )

  function goPrev() {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1)
      setViewMonth(11)
    } else {
      setViewMonth((m) => m - 1)
    }
  }

  function goNext() {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1)
      setViewMonth(0)
    } else {
      setViewMonth((m) => m + 1)
    }
  }

  function goToday() {
    const t = new Date()
    setViewYear(t.getFullYear())
    setViewMonth(t.getMonth())
  }

  async function handleQuickAdd(e: React.FormEvent) {
    e.preventDefault()
    if (!quickAddDate || !quickTitle.trim()) return
    try {
      await createTask(userId, {
        title: quickTitle.trim(),
        dueDate: `${quickAddDate}T18:00`,
        priority: 'medium',
      })
      toast.success(`Đã thêm công việc ngày ${quickAddDate}`)
      setQuickTitle('')
      setQuickAddDate(null)
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-3 sm:p-4">
      {/* Calendar Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold text-ink">
            {MONTH_NAMES[viewMonth]} {viewYear}
          </h2>
          <Button type="button" variant="outline" size="sm" onClick={goToday}>
            Hôm nay
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button type="button" variant="outline" size="sm" onClick={goPrev} aria-label="Tháng trước">
            <ChevronLeft size={14} />
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={goNext} aria-label="Tháng sau">
            <ChevronRight size={14} />
          </Button>
        </div>
      </div>

      {/* Inline quick add bar when a day is selected */}
      {quickAddDate && (
        <form
          onSubmit={(e) => void handleQuickAdd(e)}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-accent/35 bg-accent-soft/30 px-3 py-2"
        >
          <span className="font-mono text-xs font-medium text-accent-text">{quickAddDate}</span>
          <Input
            autoFocus
            value={quickTitle}
            onChange={(e) => setQuickTitle(e.target.value)}
            placeholder="Nhập công việc cho ngày này..."
            className="h-8 min-w-[180px] flex-1 bg-ground text-xs"
          />
          <Button type="submit" variant="primary" size="sm" disabled={!quickTitle.trim()}>
            Thêm
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setQuickAddDate(null)
              setQuickTitle('')
            }}
          >
            Hủy
          </Button>
        </form>
      )}

      {/* Grid */}
      <div className="overflow-x-auto">
        <div className="min-w-[680px]">
          <div className="grid grid-cols-7 border-b border-line pb-2 text-center text-[11px] font-semibold uppercase text-ink-muted">
            {WEEKDAYS.map((day) => (
              <div key={day}>{day}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-px bg-line">
            {cells.map((cell) => {
              const selectedDay = quickAddDate === cell.dateKey
              return (
                <div
                  key={cell.dateKey}
                  onClick={() => {
                    setQuickAddDate(cell.dateKey)
                    setQuickTitle('')
                  }}
                  className={cn(
                    'group flex min-h-[104px] cursor-pointer flex-col gap-1 p-1.5 transition-colors',
                    cell.inCurrentMonth ? 'bg-panel hover:bg-subtle/60' : 'bg-rail/70 hover:bg-subtle/60',
                    selectedDay && 'ring-1 ring-inset ring-accent',
                  )}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={cn(
                        'inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 font-mono text-[11px] tabular-nums',
                        cell.isToday
                          ? 'bg-accent font-semibold text-white'
                          : cell.inCurrentMonth
                            ? 'text-ink-body'
                            : 'text-ink-faint',
                      )}
                    >
                      {cell.day}
                    </span>
                    <Plus
                      size={12}
                      className="text-ink-muted opacity-0 transition-opacity group-hover:opacity-100"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    {cell.tasks.slice(0, 4).map((task) => {
                      const p = task.priority ?? 'medium'
                      const isDone = getTaskStatus(task) === 'done'
                      return (
                        <button
                          key={task.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            onOpenDetail(task)
                          }}
                          className={cn(
                            'w-full truncate rounded border px-1.5 py-0.5 text-left text-[10px] font-medium transition',
                            isDone
                              ? 'border-line bg-subtle text-ink-muted line-through'
                              : PRIORITY_META[p].chipClass,
                          )}
                          title={task.title}
                        >
                          {task.title}
                        </button>
                      )
                    })}
                    {cell.tasks.length > 4 && (
                      <span className="px-1 font-mono text-[10px] tabular-nums text-ink-muted">
                        +{cell.tasks.length - 4} nữa
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
