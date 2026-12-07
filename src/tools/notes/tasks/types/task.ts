export type TaskPriority = 'low' | 'medium' | 'high'

/** Shape of a task stored in D1. */
export interface TaskDoc {
  userId: string
  title: string
  isCompleted: boolean
  dueDate: string | null // ISO Date string (YYYY-MM-DD or YYYY-MM-DDTHH:mm) or null
  priority?: TaskPriority
  createdAt: number | null
  updatedAt: number | null
}

/** Client-side Task with normalized timestamps. */
export interface Task extends TaskDoc {
  id: string
}

export type NewTaskInput = Pick<TaskDoc, 'title'> & Partial<Pick<TaskDoc, 'dueDate' | 'priority'>>
