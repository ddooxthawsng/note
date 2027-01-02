export type TaskPriority = 'low' | 'medium' | 'high'
export type TaskStatus = 'todo' | 'in_progress' | 'done'
export type TaskRecurrence = 'daily' | 'weekly' | 'monthly'
export type TaskViewMode = 'list' | 'kanban' | 'calendar'
export type TaskSortBy = 'custom' | 'dueDate' | 'priority' | 'createdAt'
export type TaskGroupBy = 'schedule' | 'priority' | 'none'
export type TaskSmartFilter = 'all' | 'today' | 'overdue' | 'upcoming' | 'in_progress' | 'completed'

export interface TaskSubtask {
  id: string
  title: string
  done: boolean
}

export type TaskBatchAction =
  | 'complete'
  | 'reopen'
  | 'set_status'
  | 'set_priority'
  | 'set_due_date'
  | 'add_tag'
  | 'delete'

/** Shape of a task stored in D1. */
export interface TaskDoc {
  userId: string
  title: string
  isCompleted: boolean
  status?: TaskStatus
  description?: string
  subtasks?: TaskSubtask[]
  tags?: string[]
  dueDate: string | null // ISO Date string (YYYY-MM-DD or YYYY-MM-DDTHH:mm) or null
  priority?: TaskPriority
  recurrence?: TaskRecurrence | null
  linkedNoteId?: string | null
  sortOrder?: number | null
  completedAt?: number | null
  createdAt: number | null
  updatedAt: number | null
}

/** Client-side Task with normalized timestamps. */
export interface Task extends TaskDoc {
  id: string
}

export type NewTaskInput = Pick<TaskDoc, 'title'> &
  Partial<
    Pick<
      TaskDoc,
      | 'dueDate'
      | 'priority'
      | 'status'
      | 'isCompleted'
      | 'description'
      | 'subtasks'
      | 'tags'
      | 'recurrence'
      | 'linkedNoteId'
      | 'sortOrder'
    >
  >

export type TaskUpdatePatch = Partial<
  Pick<
    TaskDoc,
    | 'title'
    | 'dueDate'
    | 'priority'
    | 'status'
    | 'isCompleted'
    | 'description'
    | 'subtasks'
    | 'tags'
    | 'recurrence'
    | 'linkedNoteId'
    | 'sortOrder'
  >
>
