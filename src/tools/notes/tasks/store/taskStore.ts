import { create } from 'zustand'
import type {
  Task,
  TaskGroupBy,
  TaskSmartFilter,
  TaskSortBy,
  TaskViewMode,
} from '@/tools/notes/tasks/types/task'
import { subscribeToTasks } from '@/tools/notes/tasks/services/taskService'

export type TaskFilter = 'all' | 'active' | 'completed'

interface TaskState {
  tasks: Task[]
  loading: boolean
  error: string | null
  filter: TaskFilter
  viewMode: TaskViewMode
  smartFilter: TaskSmartFilter
  sortBy: TaskSortBy
  groupBy: TaskGroupBy
  tagFilter: string | null
  selectedIds: Set<string>
  unsub: (() => void) | null
  setFilter: (filter: TaskFilter) => void
  setViewMode: (viewMode: TaskViewMode) => void
  setSmartFilter: (smartFilter: TaskSmartFilter) => void
  setSortBy: (sortBy: TaskSortBy) => void
  setGroupBy: (groupBy: TaskGroupBy) => void
  setTagFilter: (tag: string | null) => void
  toggleSelected: (taskId: string) => void
  selectAll: (taskIds: string[]) => void
  clearSelection: () => void
  removeTask: (taskId: string) => void
  subscribe: (userId: string) => void
  unsubscribe: () => void
}

export const useTaskStore = create<TaskState>((set, get) => ({
  tasks: [],
  loading: true,
  error: null,
  filter: 'all',
  viewMode: 'list',
  smartFilter: 'all',
  sortBy: 'custom',
  groupBy: 'schedule',
  tagFilter: null,
  selectedIds: new Set<string>(),
  unsub: null,
  setFilter: (filter) => set({ filter }),
  setViewMode: (viewMode) => set({ viewMode }),
  setSmartFilter: (smartFilter) => set({ smartFilter }),
  setSortBy: (sortBy) => set({ sortBy }),
  setGroupBy: (groupBy) => set({ groupBy }),
  setTagFilter: (tagFilter) => set({ tagFilter }),
  toggleSelected: (taskId) =>
    set((state) => {
      const next = new Set(state.selectedIds)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      return { selectedIds: next }
    }),
  selectAll: (taskIds) => set({ selectedIds: new Set(taskIds) }),
  clearSelection: () => set({ selectedIds: new Set<string>() }),
  removeTask: (taskId) =>
    set((state) => {
      const nextSelected = new Set(state.selectedIds)
      nextSelected.delete(taskId)
      return {
        tasks: state.tasks.filter((task) => task.id !== taskId),
        selectedIds: nextSelected,
      }
    }),
  subscribe: (userId) => {
    get().unsub?.()
    set({ loading: true, error: null })
    const unsub = subscribeToTasks(
      userId,
      (tasks) => set({ tasks, loading: false }),
      (err) => set({ error: err.message, loading: false }),
    )
    set({ unsub })
  },
  unsubscribe: () => {
    get().unsub?.()
    set({ unsub: null, tasks: [], loading: true, selectedIds: new Set<string>() })
  },
}))

/** Backward-compatible selector for legacy TaskFilter consumers. */
export function selectFilteredTasks(state: TaskState): Task[] {
  const { tasks, filter } = state
  if (filter === 'active') return tasks.filter((t) => !t.isCompleted)
  if (filter === 'completed') return tasks.filter((t) => t.isCompleted)
  return tasks
}
