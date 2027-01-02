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
import type {
  NewTaskInput,
  Task,
  TaskBatchAction,
  TaskPriority,
  TaskStatus,
  TaskUpdatePatch,
} from '@/tools/notes/tasks/types/task'

const POLL_INTERVAL_MS = 600_000
const VISIBILITY_COOLDOWN_MS = 120_000
const MAX_BATCH_IDS = 200
let activeUserId: string | null = null

function tasksCacheKey(userId: string): string {
  return `tasks:${userId}`
}

function normalizeStatusPatch(patch: TaskUpdatePatch, existing?: Task): TaskUpdatePatch {
  if (patch.status !== undefined) {
    return {
      ...patch,
      isCompleted: patch.status === 'done',
    }
  }
  if (patch.isCompleted !== undefined) {
    const nextStatus: TaskStatus = patch.isCompleted
      ? 'done'
      : existing?.status === 'in_progress'
        ? 'in_progress'
        : 'todo'
    return {
      ...patch,
      status: nextStatus,
    }
  }
  return patch
}

/** Live subscription to a user's tasks. */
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
  const status: TaskStatus = input.isCompleted
    ? 'done'
    : input.status === 'in_progress'
      ? 'in_progress'
      : 'todo'
  const isCompleted = status === 'done'
  const body = {
    id,
    title: input.title,
    isCompleted,
    status,
    description: input.description ?? '',
    subtasks: input.subtasks ?? [],
    tags: input.tags ?? [],
    dueDate: input.dueDate ?? null,
    priority: input.priority ?? ('medium' as const),
    recurrence: input.recurrence ?? null,
    linkedNoteId: input.linkedNoteId ?? null,
    sortOrder: input.sortOrder ?? null,
  }
  const optimistic: Task = {
    ...body,
    userId,
    completedAt: isCompleted ? now : null,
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
  rawPatch: TaskUpdatePatch,
): Promise<{ task?: Task | null; nextTask?: Task | null }> {
  const now = Date.now()
  let patch = rawPatch
  let previousSnapshot: Task[] | null = null
  const cacheKey = activeUserId ? tasksCacheKey(activeUserId) : null

  if (cacheKey) {
    const list = (await getSnapshot<Task[]>(cacheKey)) ?? []
    previousSnapshot = list
    const existing = list.find((t) => t.id === taskId)
    patch = normalizeStatusPatch(rawPatch, existing)
    const completedAtPatch =
      patch.isCompleted === true
        ? { completedAt: existing?.completedAt ?? now }
        : patch.isCompleted === false
          ? { completedAt: null }
          : {}
    await setSnapshot(
      cacheKey,
      list.map((t) =>
        t.id === taskId ? { ...t, ...patch, ...completedAtPatch, updatedAt: now } : t,
      ),
    )
    notifyDataChanged('tasks')
  } else {
    patch = normalizeStatusPatch(rawPatch)
  }

  const path = `/api/tasks/${encodeURIComponent(taskId)}`
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueueOp({ channel: 'tasks', method: 'PATCH', path, body: patch })
    return {}
  }

  try {
    const res = await apiRequest<{ task?: Task | null; nextTask?: Task | null }>(path, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
    if (cacheKey && (res.task || res.nextTask)) {
      const list = (await getSnapshot<Task[]>(cacheKey)) ?? []
      let nextList = res.task ? list.map((t) => (t.id === taskId ? res.task! : t)) : list
      if (res.nextTask && !nextList.some((t) => t.id === res.nextTask!.id)) {
        nextList = [res.nextTask, ...nextList]
      }
      await setSnapshot(cacheKey, nextList)
    }
    notifyDataChanged('tasks')
    return res
  } catch (err) {
    if (isOfflineLikeError(err)) {
      await enqueueOp({ channel: 'tasks', method: 'PATCH', path, body: patch })
      return {}
    }
    if (cacheKey && previousSnapshot) {
      await setSnapshot(cacheKey, previousSnapshot)
      notifyDataChanged('tasks')
    }
    throw err
  }
}

export async function duplicateTask(userId: string, task: Task): Promise<string> {
  const subtasks = (task.subtasks ?? []).map((st) => ({
    id: crypto.randomUUID(),
    title: st.title,
    done: false,
  }))
  return createTask(userId, {
    title: `${task.title} (bản sao)`,
    description: task.description ?? '',
    dueDate: task.dueDate ?? null,
    priority: task.priority ?? 'medium',
    status: 'todo',
    isCompleted: false,
    subtasks,
    tags: [...(task.tags ?? [])],
    recurrence: task.recurrence ?? null,
    linkedNoteId: task.linkedNoteId ?? null,
  })
}

export async function batchUpdateTasks(
  action: TaskBatchAction,
  ids: string[],
  payload?: {
    status?: TaskStatus
    priority?: TaskPriority
    dueDate?: string | null
    tag?: string
  },
): Promise<void> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)))
  if (uniqueIds.length === 0) return

  const idSet = new Set(uniqueIds)
  const now = Date.now()
  let previousSnapshot: Task[] | null = null
  const cacheKey = activeUserId ? tasksCacheKey(activeUserId) : null

  if (cacheKey) {
    const list = (await getSnapshot<Task[]>(cacheKey)) ?? []
    previousSnapshot = list
    let nextList: Task[] = list
    if (action === 'delete') {
      nextList = list.filter((t) => !idSet.has(t.id))
    } else if (action === 'complete') {
      nextList = list.map((t) =>
        idSet.has(t.id)
          ? { ...t, status: 'done', isCompleted: true, completedAt: t.completedAt ?? now, updatedAt: now }
          : t,
      )
    } else if (action === 'reopen') {
      nextList = list.map((t) =>
        idSet.has(t.id)
          ? { ...t, status: 'todo', isCompleted: false, completedAt: null, updatedAt: now }
          : t,
      )
    } else if (action === 'set_status' && payload?.status) {
      const done = payload.status === 'done'
      nextList = list.map((t) =>
        idSet.has(t.id)
          ? {
              ...t,
              status: payload.status,
              isCompleted: done,
              completedAt: done ? t.completedAt ?? now : null,
              updatedAt: now,
            }
          : t,
      )
    } else if (action === 'set_priority' && payload?.priority) {
      nextList = list.map((t) =>
        idSet.has(t.id) ? { ...t, priority: payload.priority, updatedAt: now } : t,
      )
    } else if (action === 'set_due_date') {
      nextList = list.map((t) =>
        idSet.has(t.id) ? { ...t, dueDate: payload?.dueDate ?? null, updatedAt: now } : t,
      )
    } else if (action === 'add_tag' && payload?.tag) {
      const tag = payload.tag.trim().toLowerCase().slice(0, 40)
      nextList = list.map((t) => {
        if (!idSet.has(t.id)) return t
        const existing = t.tags ?? []
        if (existing.includes(tag) || existing.length >= 20) return t
        return { ...t, tags: [...existing, tag], updatedAt: now }
      })
    }
    await setSnapshot(cacheKey, nextList)
    notifyDataChanged('tasks')
  }

  const chunks: string[][] = []
  for (let i = 0; i < uniqueIds.length; i += MAX_BATCH_IDS) {
    chunks.push(uniqueIds.slice(i, i + MAX_BATCH_IDS))
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    for (const chunk of chunks) {
      await enqueueOp({
        channel: 'tasks',
        method: 'POST',
        path: '/api/tasks/batch',
        body: { action, ids: chunk, ...payload },
      })
    }
    return
  }

  try {
    for (const chunk of chunks) {
      await apiRequest('/api/tasks/batch', {
        method: 'POST',
        body: JSON.stringify({ action, ids: chunk, ...payload }),
      })
    }
    notifyDataChanged('tasks')
  } catch (err) {
    if (isOfflineLikeError(err)) {
      for (const chunk of chunks) {
        await enqueueOp({
          channel: 'tasks',
          method: 'POST',
          path: '/api/tasks/batch',
          body: { action, ids: chunk, ...payload },
        })
      }
      return
    }
    if (cacheKey && previousSnapshot) {
      await setSnapshot(cacheKey, previousSnapshot)
      notifyDataChanged('tasks')
    }
    throw err
  }
}

export async function reorderTasks(
  items: Array<{ id: string; status?: TaskStatus; sortOrder: number }>,
): Promise<void> {
  if (items.length === 0) return
  const now = Date.now()
  let previousSnapshot: Task[] | null = null
  const cacheKey = activeUserId ? tasksCacheKey(activeUserId) : null

  if (cacheKey) {
    const list = (await getSnapshot<Task[]>(cacheKey)) ?? []
    previousSnapshot = list
    const itemMap = new Map(items.map((it) => [it.id, it]))
    const nextList = list.map((t) => {
      const upd = itemMap.get(t.id)
      if (!upd) return t
      const nextStatus = upd.status ?? t.status ?? (t.isCompleted ? 'done' : 'todo')
      const done = nextStatus === 'done'
      return {
        ...t,
        status: nextStatus,
        isCompleted: done,
        completedAt: done ? t.completedAt ?? now : null,
        sortOrder: upd.sortOrder,
        updatedAt: now,
      }
    })
    await setSnapshot(cacheKey, nextList)
    notifyDataChanged('tasks')
  }

  const body = { items }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    await enqueueOp({ channel: 'tasks', method: 'POST', path: '/api/tasks/reorder', body })
    return
  }

  try {
    await apiRequest('/api/tasks/reorder', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    notifyDataChanged('tasks')
  } catch (err) {
    if (isOfflineLikeError(err)) {
      await enqueueOp({ channel: 'tasks', method: 'POST', path: '/api/tasks/reorder', body })
      return
    }
    if (cacheKey && previousSnapshot) {
      await setSnapshot(cacheKey, previousSnapshot)
      notifyDataChanged('tasks')
    }
    throw err
  }
}

export async function deleteTask(taskId: string): Promise<void> {
  let previousSnapshot: Task[] | null = null
  const cacheKey = activeUserId ? tasksCacheKey(activeUserId) : null

  if (cacheKey) {
    const list = (await getSnapshot<Task[]>(cacheKey)) ?? []
    previousSnapshot = list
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
    if (cacheKey && previousSnapshot) {
      await setSnapshot(cacheKey, previousSnapshot)
      notifyDataChanged('tasks')
    }
    throw err
  }
}
