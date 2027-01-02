import { useMemo, useState } from 'react'
import {
  CalendarDays, KanbanSquare, List, ListTodo, Loader2, Search, Trash2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { Button, EmptyState, Tabs, TabsList, TabsTrigger } from '@/shared/ui'
import CustomSelect from '@/shared/components/CustomSelect'
import { useAuth } from '@/shared/hooks/useAuth'
import { useUserPrefsStore } from '@/shared/store/userPrefsStore'
import { confirmDialog } from '@/shared/utils/dialog'
import { cancelTaskNotification, scheduleTaskNotification } from '@/shared/utils/notifications'
import { cn } from '@/shared/utils/cn'
import { useTaskStore } from '@/tools/notes/tasks/store/taskStore'
import { batchUpdateTasks, updateTask } from '@/tools/notes/tasks/services/taskService'
import type {
  Task, TaskGroupBy, TaskPriority, TaskSmartFilter, TaskSortBy, TaskStatus, TaskViewMode,
} from '@/tools/notes/tasks/types/task'
import {
  collectAllTaskTags, filterTasks, getTaskStatus, isTaskDueToday,
  isTaskOverdue, isTaskUpcoming, sortTasks,
} from '@/tools/notes/tasks/utils/taskHelpers'
import TaskQuickAdd from '@/tools/notes/tasks/components/TaskQuickAdd'
import TaskBulkBar from '@/tools/notes/tasks/components/TaskBulkBar'
import TaskListView from '@/tools/notes/tasks/components/TaskListView'
import TaskKanbanView from '@/tools/notes/tasks/components/TaskKanbanView'
import TaskCalendarView from '@/tools/notes/tasks/components/TaskCalendarView'
import TaskDetailDrawer from '@/tools/notes/tasks/components/TaskDetailDrawer'

export default function TasksPage() {
  const { user } = useAuth()
  const allTasks = useTaskStore((s) => s.tasks)
  const loading = useTaskStore((s) => s.loading)
  const viewMode = useTaskStore((s) => s.viewMode)
  const smartFilter = useTaskStore((s) => s.smartFilter)
  const sortBy = useTaskStore((s) => s.sortBy)
  const groupBy = useTaskStore((s) => s.groupBy)
  const tagFilter = useTaskStore((s) => s.tagFilter)
  const selectedIds = useTaskStore((s) => s.selectedIds)

  const setFilter = useTaskStore((s) => s.setFilter)
  const setViewMode = useTaskStore((s) => s.setViewMode)
  const setSmartFilter = useTaskStore((s) => s.setSmartFilter)
  const setSortBy = useTaskStore((s) => s.setSortBy)
  const setGroupBy = useTaskStore((s) => s.setGroupBy)
  const setTagFilter = useTaskStore((s) => s.setTagFilter)
  const toggleSelected = useTaskStore((s) => s.toggleSelected)
  const selectAll = useTaskStore((s) => s.selectAll)
  const clearSelection = useTaskStore((s) => s.clearSelection)
  const removeTask = useTaskStore((s) => s.removeTask)

  const [search, setSearch] = useState('')
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | 'all'>('all')
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null)
  const [autoStartFocus, setAutoStartFocus] = useState(false)

  const stats = useMemo(() => {
    const now = new Date()
    let completed = 0
    let inProgress = 0
    let overdue = 0
    let today = 0
    let upcoming = 0
    for (const t of allTasks) {
      const st = getTaskStatus(t)
      if (st === 'done') {
        completed += 1
        continue
      }
      if (st === 'in_progress') inProgress += 1
      if (isTaskOverdue(t, now)) overdue += 1
      if (isTaskDueToday(t, now)) today += 1
      if (isTaskUpcoming(t, now)) upcoming += 1
    }
    const total = allTasks.length
    const active = total - completed
    const pct = total > 0 ? Math.round((completed / total) * 100) : 0
    return { total, completed, active, inProgress, overdue, today, upcoming, pct }
  }, [allTasks])

  const allTags = useMemo(() => collectAllTaskTags(allTasks), [allTasks])

  const visibleTasks = useMemo(() => {
    const filtered = filterTasks(allTasks, {
      smartFilter,
      search,
      priority: priorityFilter,
      tag: tagFilter,
    })
    return sortTasks(filtered, sortBy)
  }, [allTasks, smartFilter, search, priorityFilter, tagFilter, sortBy])

  const activeTask = useMemo(
    () => (activeTaskId ? allTasks.find((t) => t.id === activeTaskId) ?? null : null),
    [allTasks, activeTaskId],
  )

  function handleViewModeChange(next: string) {
    const mode = next as TaskViewMode
    setViewMode(mode)
    useUserPrefsStore.getState().patchPrefs('notes', { taskViewMode: mode })
  }

  function handleSortChange(next: string) {
    const value = next as TaskSortBy
    setSortBy(value)
    useUserPrefsStore.getState().patchPrefs('notes', { taskSortBy: value })
  }

  function handleGroupChange(next: string) {
    const value = next as TaskGroupBy
    setGroupBy(value)
    useUserPrefsStore.getState().patchPrefs('notes', { taskGroupBy: value })
  }

  function handleSmartFilterClick(next: TaskSmartFilter) {
    setSmartFilter(next)
    const legacyFilter =
      next === 'all' ? 'all' : next === 'completed' ? 'completed' : 'active'
    setFilter(legacyFilter)
    useUserPrefsStore.getState().patchPrefs('notes', { taskFilter: legacyFilter })
  }

  async function handleToggleComplete(task: Task) {
    const currentlyDone = getTaskStatus(task) === 'done'
    const nextDone = !currentlyDone
    try {
      const res = await updateTask(task.id, {
        isCompleted: nextDone,
        status: nextDone ? 'done' : 'todo',
      })
      if (nextDone) {
        await cancelTaskNotification(task.id)
        if (res.nextTask) {
          toast.success('Đã hoàn thành và tạo lịch lặp tiếp theo!')
        }
      } else if (task.dueDate) {
        await scheduleTaskNotification(task.id, task.title, task.dueDate)
      }
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  async function handleStatusChange(task: Task, status: TaskStatus) {
    try {
      const res = await updateTask(task.id, { status, isCompleted: status === 'done' })
      if (status === 'done') {
        await cancelTaskNotification(task.id)
        if (res.nextTask) {
          toast.success('Đã hoàn thành và tạo lịch lặp tiếp theo!')
        }
      }
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  async function handleClearCompleted() {
    const completedIds = allTasks
      .filter((t) => getTaskStatus(t) === 'done')
      .map((t) => t.id)
    if (completedIds.length === 0) return
    const ok = await confirmDialog(
      `Dọn dẹp ${completedIds.length} công việc đã xong?`,
      'Tất cả công việc đã hoàn thành sẽ bị xóa vĩnh viễn.',
      'Xóa tất cả',
    )
    if (!ok) return
    try {
      await batchUpdateTasks('delete', completedIds)
      await Promise.all(completedIds.map((id) => cancelTaskNotification(id)))
      clearSelection()
      toast.success(`Đã xóa ${completedIds.length} công việc đã hoàn thành`)
    } catch (err) {
      toast.error((err as Error).message)
    }
  }

  function handleOpenDetail(task: Task, startFocus = false) {
    setAutoStartFocus(startFocus)
    setActiveTaskId(task.id)
  }

  const smartFilterOptions: Array<{ id: TaskSmartFilter; label: string; count: number }> = [
    { id: 'all', label: 'Tất cả', count: stats.total },
    { id: 'today', label: 'Hôm nay', count: stats.today },
    { id: 'overdue', label: 'Quá hạn', count: stats.overdue },
    { id: 'upcoming', label: 'Sắp tới', count: stats.upcoming },
    { id: 'in_progress', label: 'Đang làm', count: stats.inProgress },
    { id: 'completed', label: 'Hoàn thành', count: stats.completed },
  ]

  return (
    <div className="flex-1 overflow-y-auto p-4 pb-24 sm:p-6 md:pb-8">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        {/* Header & Stats */}
        <header className="rounded-xl border border-line bg-panel p-4">
          <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
            <div>
              <h1 className="font-display text-2xl font-semibold tracking-wide text-ink sm:text-3xl">
                Tasks
              </h1>
              <p className="mt-0.5 text-xs text-ink-muted">
                {stats.active} đang mở · {stats.inProgress} đang làm · {stats.completed} hoàn thành
                {stats.overdue > 0 ? ` · ${stats.overdue} quá hạn` : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Tabs value={viewMode} onValueChange={handleViewModeChange}>
                <TabsList layoutId="tasks-view-tabs" activeValue={viewMode}>
                  <TabsTrigger value="list">
                    <List size={14} /> Danh sách
                  </TabsTrigger>
                  <TabsTrigger value="kanban">
                    <KanbanSquare size={14} /> Kanban
                  </TabsTrigger>
                  <TabsTrigger value="calendar">
                    <CalendarDays size={14} /> Lịch
                  </TabsTrigger>
                </TabsList>
              </Tabs>

              {stats.completed > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleClearCompleted()}
                >
                  <Trash2 size={13} />
                  Dọn đã xong ({stats.completed})
                </Button>
              )}
            </div>
          </div>

          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between text-[11px] text-ink-muted">
              <span>Tiến độ hoàn thành</span>
              <span className="font-mono font-semibold tabular-nums text-ink">{stats.pct}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
              <div
                className="h-full rounded-full bg-accent transition-all duration-300"
                style={{ width: `${stats.pct}%` }}
              />
            </div>
          </div>
        </header>

        {/* Smart Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {smartFilterOptions.map((item) => {
            const active = smartFilter === item.id
            const isOverdueAlert = item.id === 'overdue' && item.count > 0 && !active
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSmartFilterClick(item.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  active
                    ? 'border-accent bg-accent text-white'
                    : isOverdueAlert
                      ? 'border-status-err/40 bg-status-err/10 text-status-err hover:bg-status-err/15'
                      : 'border-line bg-panel text-ink-body hover:border-line-strong hover:text-ink',
                )}
              >
                {item.label}
                <span
                  className={cn(
                    'font-mono text-[10px] tabular-nums',
                    active ? 'text-white/85' : 'text-ink-muted',
                  )}
                >
                  {item.count}
                </span>
              </button>
            )
          })}
        </div>

        {/* Quick Add + AI Task Builder */}
        {user && <TaskQuickAdd userId={user.uid} />}

        {/* Search, Priority, Tag, Sort & Group Controls */}
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1 max-w-sm">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted"
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm tiêu đề, mô tả, nhãn, bước con..."
                className="h-8 w-full rounded-md border border-line bg-panel pl-8 pr-3 text-xs text-ink outline-none focus:border-accent"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {(['all', 'high', 'medium', 'low'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPriorityFilter(p)}
                  className={cn(
                    'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                    priorityFilter === p
                      ? 'border-accent/40 bg-accent-soft text-accent-text'
                      : 'border-line bg-panel text-ink-muted hover:text-ink',
                  )}
                >
                  {p === 'all' ? 'Mọi ưu tiên' : p === 'high' ? 'Cao' : p === 'medium' ? 'TB' : 'Thấp'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {allTags.length > 0 && (
              <CustomSelect
                size="sm"
                searchable
                value={tagFilter ?? ''}
                onChange={(val) => setTagFilter(val || null)}
                ariaLabel="Lọc theo nhãn"
                options={[
                  { value: '', label: 'Tất cả nhãn' },
                  ...allTags.map((t) => ({
                    value: t.tag,
                    label: `#${t.tag}`,
                    meta: String(t.count),
                  })),
                ]}
                className="min-w-[125px]"
              />
            )}

            <CustomSelect
              size="sm"
              value={sortBy}
              onChange={handleSortChange}
              ariaLabel="Sắp xếp công việc"
              options={[
                { value: 'custom', label: 'Thứ tự tùy chỉnh' },
                { value: 'dueDate', label: 'Theo hạn chót' },
                { value: 'priority', label: 'Theo ưu tiên' },
                { value: 'createdAt', label: 'Mới tạo nhất' },
              ]}
              className="min-w-[140px]"
            />

            {viewMode === 'list' && (
              <CustomSelect
                size="sm"
                value={groupBy}
                onChange={handleGroupChange}
                ariaLabel="Nhóm công việc"
                options={[
                  { value: 'schedule', label: 'Nhóm: Lịch' },
                  { value: 'priority', label: 'Nhóm: Ưu tiên' },
                  { value: 'none', label: 'Không nhóm' },
                ]}
                className="min-w-[125px]"
              />
            )}
          </div>
        </div>

        {/* Bulk Action Bar */}
        {viewMode === 'list' && (
          <TaskBulkBar
            selectedIds={selectedIds}
            totalVisibleCount={visibleTasks.length}
            onClear={clearSelection}
            onSelectAllVisible={() => selectAll(visibleTasks.map((t) => t.id))}
          />
        )}

        {/* Main Content View */}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-14 text-xs text-ink-muted">
            <Loader2 size={24} className="mb-2 animate-spin text-accent-text" />
            Đang tải công việc...
          </div>
        ) : viewMode === 'kanban' && user ? (
          <TaskKanbanView
            userId={user.uid}
            tasks={visibleTasks}
            onOpenDetail={(task) => handleOpenDetail(task)}
          />
        ) : viewMode === 'calendar' && user ? (
          <TaskCalendarView
            userId={user.uid}
            tasks={visibleTasks}
            onOpenDetail={(task) => handleOpenDetail(task)}
          />
        ) : visibleTasks.length === 0 ? (
          <EmptyState
            icon={<ListTodo size={28} />}
            title="Không tìm thấy công việc"
            description="Thử thay đổi bộ lọc, tạo công việc mới ở trên hoặc dùng AI Task Builder."
          />
        ) : (
          <TaskListView
            tasks={visibleTasks}
            groupBy={groupBy}
            selectedIds={selectedIds}
            onToggleSelected={toggleSelected}
            onToggleComplete={(task) => void handleToggleComplete(task)}
            onStatusChange={(task, st) => void handleStatusChange(task, st)}
            onOpenDetail={handleOpenDetail}
          />
        )}
      </div>

      {/* Task Detail Drawer */}
      {user && (
        <TaskDetailDrawer
          task={activeTask}
          userId={user.uid}
          autoStartFocus={autoStartFocus}
          onClose={() => {
            setActiveTaskId(null)
            setAutoStartFocus(false)
          }}
          onDeleted={(taskId) => removeTask(taskId)}
        />
      )}
    </div>
  )
}
