import { apiRequest, getAuthToken } from '@/shared/lib/apiClient'
import {
  enqueueOp,
  getFreshSnapshot,
  getSnapshot,
  isOfflineLikeError,
  notifyDataChanged,
  onDataChanged,
  setSnapshot,
} from '@/shared/lib/localCache'
import { waitForActiveBootstrap } from '@/shared/services/authService'
import type { Task, TaskDoc, NewTaskInput } from '@/tools/notes/tasks/types/task'

const POLL_INTERVAL_MS = 600_000
const VISIBILITY_COOLDOWN_MS = 120_000
let activeUserId: string | null = null

function tasksCacheKey(userId: string): string {
  return `tasks:${userId}`
}

/** Live subscription to a user's tasks, newest first. */
export function subscribeToTasks(
  userId: string,
  cb: (tasks: Task[]) => void,
  onError?: (err: Error) => void,
): () => void {
  activeUserId = userId
  let stopped = false
  let lastFetchedAt = 0
  const cacheKey = tasksCacheKey(userId)

  const refresh = async (force = false) => {
    if (stopped || !getAuthToken()) return
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    if (!force && lastFetchedAt > 0 && Date.now() - lastFetchedAt < 5_000) return
    try {
      const res = await apiRequest<{ tasks: Task[] }>('/api/tasks')
      if (stopped) return
      lastFetchedAt = Date.now()
      const tasks = res.tasks ?? []
      void setSnapshot(cacheKey, tasks)
      cb(tasks)
    } catch (err) {
      if (stopped || isOfflineLikeError(err)) return
      onError?.(err as Error)
    }
  }

  void getFreshSnapshot<Task[]>(cacheKey, 20_000).then(async (fresh) => {
    if (stopped) return
    if (fresh) {
      lastFetchedAt = Date.now()
      cb(fresh)
      return
    }
    const cached = await getSnapshot<Task[]>(cacheKey)
    if (!stopped && cached) cb(cached)
    const boot = await waitForActiveBootstrap()
    if (stopped) return
    if (boot && Array.isArray(boot.tasks)) {
      lastFetchedAt = Date.now()
      cb(boot.tasks)
      return
    }
    void refresh(true)
  })

  const unsubEvent = onDataChanged('tasks', () => {
    void getFreshSnapshot<Task[]>(cacheKey, 5_000).then((fresh) => {
      if (stopped) return
      if (fresh) {
        lastFetchedAt = Date.now()
        cb(fresh)
        return
      }
      void refresh(true)
    })
  })
  const handleVisibility = () => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      Date.now() - lastFetchedAt >= VISIBILITY_COOLDOWN_MS
    ) {
      void refresh()
    }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility)
  }
  const timer = setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState === 'visible') {
      void refresh()
    }
  }, POLL_INTERVAL_MS)

  return () => {
    stopped = true
    unsubEvent()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility)
    }
    clearInterval(timer)
  }
}

export async function createTask(userId: string, input: NewTaskInput): Promise<string> {
  activeUserId = userId
  const id = crypto.randomUUID()
  const now = Date.now()
  const body = {
    id,
    title: input.title,
    isCompleted: false,
    dueDate: input.dueDate ?? null,
    priority: input.priority ?? ('medium' as const),
  }
  const optimistic: Task = {
    ...body,
    userId,
    createdAt: now,
    updatedAt: now,
  }

  const cacheKey = tasksCacheKey(userId)
  const cached = (await getSnapshot<Task[]>(cacheKey)) ?? []
  await setSnapshot(cacheKey, [optimistic, ...cached])
  notifyDataChanged('tasks')

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueueOp({ channel: 'tasks', method: 'POST', path: '/api/tasks', body, tempId: id })
    return id
  }

  try {
    const res = await apiRequest<{ task?: Task | null }>('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    if (res.task) {
      const current = (await getSnapshot<Task[]>(cacheKey)) ?? []
      await setSnapshot(
        cacheKey,
        current.map((t) => (t.id === id ? res.task! : t)),
      )
      notifyDataChanged('tasks')
      return res.task.id
    }
    return id
  } catch (err) {
    if (isOfflineLikeError(err)) {
      await enqueueOp({ channel: 'tasks', method: 'POST', path: '/api/tasks', body, tempId: id })
      return id
    }
    throw err
  }
}

export async function updateTask(
  taskId: string,
  patch: Partial<Pick<TaskDoc, 'title' | 'dueDate' | 'priority' | 'isCompleted'>>,
): Promise<void> {
  const now = Date.now()
  if (activeUserId) {
    const cacheKey = tasksCacheKey(activeUserId)
    const list = (await getSnapshot<Task[]>(cacheKey)) ?? []
    await setSnapshot(
      cacheKey,
      list.map((t) => (t.id === taskId ? { ...t, ...patch, updatedAt: now } : t)),
    )
    notifyDataChanged('tasks')
  }

  const path = `/api/tasks/${encodeURIComponent(taskId)}`
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueueOp({ channel: 'tasks', method: 'PATCH', path, body: patch })
    return
  }

  try {
    await apiRequest(path, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
    notifyDataChanged('tasks')
  } catch (err) {
    if (isOfflineLikeError(err)) {
      await enqueueOp({ channel: 'tasks', method: 'PATCH', path, body: patch })
      return
    }
    throw err
  }
}

export async function toggleTaskCompletion(taskId: string, isCompleted: boolean): Promise<void> {
  await updateTask(taskId, { isCompleted })
}

export async function deleteTask(taskId: string): Promise<void> {
  if (activeUserId) {
    const cacheKey = tasksCacheKey(activeUserId)
    const list = (await getSnapshot<Task[]>(cacheKey)) ?? []
    await setSnapshot(
      cacheKey,
      list.filter((t) => t.id !== taskId),
    )
    notifyDataChanged('tasks')
  }

  const path = `/api/tasks/${encodeURIComponent(taskId)}`
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueueOp({ channel: 'tasks', method: 'DELETE', path })
    return
  }

  try {
    await apiRequest(path, { method: 'DELETE' })
    notifyDataChanged('tasks')
  } catch (err) {
    if (isOfflineLikeError(err)) {
      await enqueueOp({ channel: 'tasks', method: 'DELETE', path })
      return
    }
    throw err
  }
}
