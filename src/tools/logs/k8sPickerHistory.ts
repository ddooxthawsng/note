import type { K8sPodSummary } from './types.ts'

export const STORAGE_KEY_PREFIX = 'tool_logs_k8s_history_v1:'
export const MAX_RECENT_TARGETS = 8
export const MAX_RECENT_CONFIGS = 5
export const MAX_RECENT_NAMESPACES = 6
export const MAX_PINNED_WORKLOADS = 40
export const DEFAULT_PINNED_POD_WORKLOADS: readonly string[] = [
  'qldmtc',
  'qldmtc-fe',
  'qldtxdcb',
  'qldtxdcb-fe',
  'qlksgtc',
  'qlksgtc-fe',
  'qlnvkhsk',
  'qlnvkhsk-fe',
]

export interface RecentK8sLogTarget {
  id: string
  configId: string
  configLabel: string
  envId: string
  namespace: string
  podName: string
  workload: string
  container: string
  usedAt: number
}

export interface LastK8sPickerState {
  sourceMode?: 'paste' | 'k8s'
  configId: string
  envId: string
  namespace: string
  podName: string
  workload: string
  container: string
  tailLines: number
  sinceSeconds: number
  previous: boolean
  updatedAt: number
}

export interface K8sPickerHistoryStore {
  lastState: LastK8sPickerState | null
  recentTargets: RecentK8sLogTarget[]
  recentConfigIds: string[]
  recentNamespacesByKey: Record<string, string[]>
  pinnedWorkloads: string[]
  showOnlyPinnedPods: boolean
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

function resolveStorage(custom?: Partial<StorageLike>): Partial<StorageLike> | null {
  if (custom) return custom
  if (typeof globalThis.localStorage !== 'undefined') return globalThis.localStorage
  return null
}

function getStorageKey(uid?: string | null): string {
  return `${STORAGE_KEY_PREFIX}${(uid || 'anon').trim()}`
}

export function createEmptyK8sPickerHistory(): K8sPickerHistoryStore {
  return {
    lastState: null,
    recentTargets: [],
    recentConfigIds: [],
    recentNamespacesByKey: {},
    pinnedWorkloads: [...DEFAULT_PINNED_POD_WORKLOADS],
    showOnlyPinnedPods: true,
  }
}

export function normalizePinWorkload(raw: string): string {
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) return ''
  const slashIdx = trimmed.lastIndexOf('/')
  return slashIdx >= 0 ? trimmed.slice(slashIdx + 1).trim() : trimmed
}

export function extractPodPinKey(pod: Pick<K8sPodSummary, 'name' | 'ownerWorkload'>): string {
  if (pod.ownerWorkload?.trim()) {
    return normalizePinWorkload(pod.ownerWorkload)
  }
  const lowerName = (pod.name || '').trim().toLowerCase()
  const rsMatch = lowerName.match(/^(.+)-[a-f0-9]{8,10}-[a-z0-9]{5}$/i)
  if (rsMatch && rsMatch[1]) return rsMatch[1]
  const stsMatch = lowerName.match(/^(.+)-\d+$/)
  if (stsMatch && stsMatch[1]) return stsMatch[1]
  return lowerName
}

export function doesPodMatchPin(
  pod: Pick<K8sPodSummary, 'name' | 'ownerWorkload'>,
  pinKey: string,
): boolean {
  const normalizedPin = normalizePinWorkload(pinKey)
  if (!normalizedPin) return false
  const podKey = extractPodPinKey(pod)
  return podKey === normalizedPin || podKey === `deployment-${normalizedPin}`
}

export function findPinRank(
  pod: Pick<K8sPodSummary, 'name' | 'ownerWorkload'>,
  pinnedWorkloads: readonly string[],
): number {
  for (let i = 0; i < pinnedWorkloads.length; i += 1) {
    if (doesPodMatchPin(pod, pinnedWorkloads[i])) return i
  }
  return -1
}

export function matchPodsForPin(pods: K8sPodSummary[], pinKey: string): K8sPodSummary[] {
  return pods.filter((pod) => doesPodMatchPin(pod, pinKey))
}

export function makeEnvHistoryKey(configId: string, envId: string): string {
  return `${configId.trim()}::${envId.trim()}`
}

export function makeRecentTargetId(target: {
  configId: string
  envId: string
  namespace?: string
  workload?: string
  podName?: string
  container?: string
}): string {
  const ns = (target.namespace || '').trim()
  const keyName = ((target.workload || target.podName || '').trim()).toLowerCase()
  const container = (target.container || '').trim()
  return `${target.configId.trim()}::${target.envId.trim()}::${ns}::${keyName}::${container}`
}

function bumpUnique(list: string[], value: string, max: number): string[] {
  const trimmed = value.trim()
  if (!trimmed) return list.slice(0, max)
  return [trimmed, ...list.filter((item) => item !== trimmed)].slice(0, max)
}

function sanitizeLastState(raw: unknown): LastK8sPickerState | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const tailLines = typeof r.tailLines === 'number' && Number.isFinite(r.tailLines) && r.tailLines > 0 ? r.tailLines : 500
  const sinceSeconds = typeof r.sinceSeconds === 'number' && Number.isFinite(r.sinceSeconds) && r.sinceSeconds >= 0 ? r.sinceSeconds : 0
  return {
    sourceMode: r.sourceMode === 'k8s' || r.sourceMode === 'paste' ? r.sourceMode : undefined,
    configId: typeof r.configId === 'string' ? r.configId : '',
    envId: typeof r.envId === 'string' ? r.envId : '',
    namespace: typeof r.namespace === 'string' ? r.namespace : '',
    podName: typeof r.podName === 'string' ? r.podName : '',
    workload: typeof r.workload === 'string' ? r.workload : '',
    container: typeof r.container === 'string' ? r.container : '',
    tailLines,
    sinceSeconds,
    previous: Boolean(r.previous),
    updatedAt: typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : Date.now(),
  }
}

function sanitizeTarget(raw: unknown): RecentK8sLogTarget | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.configId !== 'string' || !r.configId.trim()) return null
  if (typeof r.envId !== 'string' || !r.envId.trim()) return null
  const podName = typeof r.podName === 'string' ? r.podName.trim() : ''
  const workload = typeof r.workload === 'string' ? r.workload.trim() : ''
  if (!podName && !workload) return null
  const namespace = typeof r.namespace === 'string' ? r.namespace.trim() : ''
  const container = typeof r.container === 'string' ? r.container.trim() : ''
  const id =
    typeof r.id === 'string' && r.id.trim()
      ? r.id.trim()
      : makeRecentTargetId({ configId: r.configId, envId: r.envId, namespace, workload, podName, container })
  return {
    id,
    configId: r.configId.trim(),
    configLabel: typeof r.configLabel === 'string' && r.configLabel.trim() ? r.configLabel.trim() : `Config ${r.configId.trim().slice(0, 8)}`,
    envId: r.envId.trim(),
    namespace,
    podName,
    workload,
    container,
    usedAt: typeof r.usedAt === 'number' && Number.isFinite(r.usedAt) ? r.usedAt : 0,
  }
}

function persistHistory(
  uid: string | null | undefined,
  store: K8sPickerHistoryStore,
  storage?: Partial<StorageLike>,
): void {
  const s = resolveStorage(storage)
  if (!s?.setItem) return
  try {
    s.setItem(getStorageKey(uid), JSON.stringify(store))
  } catch {
    // ignore quota / private mode
  }
}

export function loadK8sPickerHistory(
  uid?: string | null,
  storage?: Pick<Storage, 'getItem'>,
): K8sPickerHistoryStore {
  const s = resolveStorage(storage)
  if (!s?.getItem) return createEmptyK8sPickerHistory()
  try {
    const raw = s.getItem(getStorageKey(uid))
    if (!raw) return createEmptyK8sPickerHistory()
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return createEmptyK8sPickerHistory()
    const obj = parsed as Record<string, unknown>

    const recentTargets: RecentK8sLogTarget[] = []
    const seenIds = new Set<string>()
    if (Array.isArray(obj.recentTargets)) {
      for (const item of obj.recentTargets) {
        const clean = sanitizeTarget(item)
        if (clean && !seenIds.has(clean.id)) {
          seenIds.add(clean.id)
          recentTargets.push(clean)
          if (recentTargets.length >= MAX_RECENT_TARGETS) break
        }
      }
    }

    const recentConfigIds: string[] = []
    if (Array.isArray(obj.recentConfigIds)) {
      for (const c of obj.recentConfigIds) {
        if (typeof c === 'string' && c.trim() && !recentConfigIds.includes(c.trim())) {
          recentConfigIds.push(c.trim())
          if (recentConfigIds.length >= MAX_RECENT_CONFIGS) break
        }
      }
    }

    const recentNamespacesByKey: Record<string, string[]> = {}
    if (obj.recentNamespacesByKey && typeof obj.recentNamespacesByKey === 'object') {
      for (const [k, v] of Object.entries(obj.recentNamespacesByKey as Record<string, unknown>)) {
        if (!Array.isArray(v)) continue
        const cleanList: string[] = []
        for (const ns of v) {
          if (typeof ns === 'string' && ns.trim() && !cleanList.includes(ns.trim())) {
            cleanList.push(ns.trim())
            if (cleanList.length >= MAX_RECENT_NAMESPACES) break
          }
        }
        if (cleanList.length > 0) recentNamespacesByKey[k] = cleanList
      }
    }

    let pinnedWorkloads: string[]
    if (Array.isArray(obj.pinnedWorkloads)) {
      pinnedWorkloads = []
      const seenPins = new Set<string>()
      for (const item of obj.pinnedWorkloads) {
        if (typeof item !== 'string') continue
        const normalized = normalizePinWorkload(item)
        if (normalized && !seenPins.has(normalized)) {
          seenPins.add(normalized)
          pinnedWorkloads.push(normalized)
          if (pinnedWorkloads.length >= MAX_PINNED_WORKLOADS) break
        }
      }
    } else if (obj.pinnedWorkloads === undefined) {
      pinnedWorkloads = [...DEFAULT_PINNED_POD_WORKLOADS]
    } else {
      pinnedWorkloads = [...DEFAULT_PINNED_POD_WORKLOADS]
    }

    const showOnlyPinnedPods =
      typeof obj.showOnlyPinnedPods === 'boolean' ? obj.showOnlyPinnedPods : true

    return {
      lastState: sanitizeLastState(obj.lastState),
      recentTargets,
      recentConfigIds,
      recentNamespacesByKey,
      pinnedWorkloads,
      showOnlyPinnedPods,
    }
  } catch {
    return createEmptyK8sPickerHistory()
  }
}

export function saveLastK8sPickerState(
  uid: string | null | undefined,
  patch: Partial<LastK8sPickerState>,
  storage?: StorageLike,
): K8sPickerHistoryStore {
  const current = loadK8sPickerHistory(uid, storage)
  const base: LastK8sPickerState = current.lastState ?? {
    configId: '',
    envId: '',
    namespace: '',
    podName: '',
    workload: '',
    container: '',
    tailLines: 500,
    sinceSeconds: 0,
    previous: false,
    updatedAt: Date.now(),
  }

  const nextLast: LastK8sPickerState = {
    ...base,
    ...patch,
    updatedAt: patch.updatedAt ?? Date.now(),
  }

  const nextConfigIds = nextLast.configId
    ? bumpUnique(current.recentConfigIds, nextLast.configId, MAX_RECENT_CONFIGS)
    : current.recentConfigIds

  let nextNsByKey = current.recentNamespacesByKey
  if (nextLast.configId && nextLast.envId && nextLast.namespace.trim()) {
    const key = makeEnvHistoryKey(nextLast.configId, nextLast.envId)
    nextNsByKey = {
      ...current.recentNamespacesByKey,
      [key]: bumpUnique(current.recentNamespacesByKey[key] ?? [], nextLast.namespace, MAX_RECENT_NAMESPACES),
    }
  }

  const nextStore: K8sPickerHistoryStore = {
    ...current,
    lastState: nextLast,
    recentConfigIds: nextConfigIds,
    recentNamespacesByKey: nextNsByKey,
  }
  persistHistory(uid, nextStore, storage)
  return nextStore
}

export function recordRecentK8sTarget(
  uid: string | null | undefined,
  input: Omit<RecentK8sLogTarget, 'id' | 'usedAt'> & { usedAt?: number },
  storage?: StorageLike,
): K8sPickerHistoryStore {
  const current = loadK8sPickerHistory(uid, storage)
  const configId = input.configId.trim()
  const envId = input.envId.trim()
  const namespace = (input.namespace || '').trim()
  const podName = (input.podName || '').trim()
  const workload = (input.workload || '').trim()
  const container = (input.container || '').trim()
  if (!configId || !envId || (!podName && !workload)) {
    return current
  }

  const usedAt = input.usedAt ?? Date.now()
  const id = makeRecentTargetId({ configId, envId, namespace, workload, podName, container })
  const entry: RecentK8sLogTarget = {
    id,
    configId,
    configLabel: input.configLabel.trim() || `Config ${configId.slice(0, 8)}`,
    envId,
    namespace,
    podName,
    workload,
    container,
    usedAt,
  }

  const nextTargets = [entry, ...current.recentTargets.filter((t) => t.id !== id)].slice(0, MAX_RECENT_TARGETS)
  const nextConfigIds = bumpUnique(current.recentConfigIds, configId, MAX_RECENT_CONFIGS)
  let nextNsByKey = current.recentNamespacesByKey
  if (namespace) {
    const key = makeEnvHistoryKey(configId, envId)
    nextNsByKey = {
      ...current.recentNamespacesByKey,
      [key]: bumpUnique(current.recentNamespacesByKey[key] ?? [], namespace, MAX_RECENT_NAMESPACES),
    }
  }

  const prevLast = current.lastState
  const nextLast: LastK8sPickerState = {
    sourceMode: prevLast?.sourceMode ?? 'k8s',
    configId,
    envId,
    namespace,
    podName,
    workload,
    container,
    tailLines: prevLast?.tailLines ?? 500,
    sinceSeconds: prevLast?.sinceSeconds ?? 0,
    previous: prevLast?.previous ?? false,
    updatedAt: usedAt,
  }

  const nextStore: K8sPickerHistoryStore = {
    lastState: nextLast,
    recentTargets: nextTargets,
    recentConfigIds: nextConfigIds,
    recentNamespacesByKey: nextNsByKey,
    pinnedWorkloads: current.pinnedWorkloads,
    showOnlyPinnedPods: current.showOnlyPinnedPods,
  }
  persistHistory(uid, nextStore, storage)
  return nextStore
}

export function removeRecentK8sTarget(
  uid: string | null | undefined,
  targetId: string,
  storage?: StorageLike,
): K8sPickerHistoryStore {
  const current = loadK8sPickerHistory(uid, storage)
  const nextStore: K8sPickerHistoryStore = {
    ...current,
    recentTargets: current.recentTargets.filter((t) => t.id !== targetId),
  }
  persistHistory(uid, nextStore, storage)
  return nextStore
}

export function clearRecentK8sTargets(
  uid: string | null | undefined,
  storage?: StorageLike,
): K8sPickerHistoryStore {
  const current = loadK8sPickerHistory(uid, storage)
  const nextStore: K8sPickerHistoryStore = {
    ...current,
    recentTargets: [],
  }
  persistHistory(uid, nextStore, storage)
  return nextStore
}

export function togglePinnedWorkload(
  uid: string | null | undefined,
  workload: string,
  storage?: StorageLike,
): K8sPickerHistoryStore {
  const current = loadK8sPickerHistory(uid, storage)
  const normalized = normalizePinWorkload(workload)
  if (!normalized) return current
  const exists = current.pinnedWorkloads.includes(normalized)
  const nextPinned = exists
    ? current.pinnedWorkloads.filter((w) => w !== normalized)
    : [...current.pinnedWorkloads, normalized].slice(0, MAX_PINNED_WORKLOADS)
  const nextStore: K8sPickerHistoryStore = {
    ...current,
    pinnedWorkloads: nextPinned,
  }
  persistHistory(uid, nextStore, storage)
  return nextStore
}

export function addPinnedWorkload(
  uid: string | null | undefined,
  workload: string,
  storage?: StorageLike,
): K8sPickerHistoryStore {
  const current = loadK8sPickerHistory(uid, storage)
  const normalized = normalizePinWorkload(workload)
  if (!normalized || current.pinnedWorkloads.includes(normalized)) return current
  const nextStore: K8sPickerHistoryStore = {
    ...current,
    pinnedWorkloads: [...current.pinnedWorkloads, normalized].slice(0, MAX_PINNED_WORKLOADS),
  }
  persistHistory(uid, nextStore, storage)
  return nextStore
}

export function removePinnedWorkload(
  uid: string | null | undefined,
  workload: string,
  storage?: StorageLike,
): K8sPickerHistoryStore {
  const current = loadK8sPickerHistory(uid, storage)
  const normalized = normalizePinWorkload(workload)
  if (!normalized) return current
  const nextStore: K8sPickerHistoryStore = {
    ...current,
    pinnedWorkloads: current.pinnedWorkloads.filter((w) => w !== normalized),
  }
  persistHistory(uid, nextStore, storage)
  return nextStore
}

export function resetPinnedWorkloadsToDefault(
  uid: string | null | undefined,
  storage?: StorageLike,
): K8sPickerHistoryStore {
  const current = loadK8sPickerHistory(uid, storage)
  const nextStore: K8sPickerHistoryStore = {
    ...current,
    pinnedWorkloads: [...DEFAULT_PINNED_POD_WORKLOADS],
  }
  persistHistory(uid, nextStore, storage)
  return nextStore
}

export function setShowOnlyPinnedPods(
  uid: string | null | undefined,
  showOnlyPinnedPods: boolean,
  storage?: StorageLike,
): K8sPickerHistoryStore {
  const current = loadK8sPickerHistory(uid, storage)
  const nextStore: K8sPickerHistoryStore = {
    ...current,
    showOnlyPinnedPods,
  }
  persistHistory(uid, nextStore, storage)
  return nextStore
}

export function resolvePreferredPod(
  pods: K8sPodSummary[],
  hint: {
    podName?: string
    workload?: string
    recentPodNames?: string[]
    recentWorkloads?: string[]
    pinnedWorkloads?: readonly string[]
  },
): { pod: K8sPodSummary | null; matchedBy: 'exact' | 'workload' | 'recent' | 'pinned' | 'first' | 'none' } {
  if (pods.length === 0) {
    return { pod: null, matchedBy: 'none' }
  }

  const targetPod = hint.podName?.trim()
  if (targetPod) {
    const exact = pods.find((p) => p.name === targetPod)
    if (exact) return { pod: exact, matchedBy: 'exact' }
  }

  const targetWl = hint.workload?.trim().toLowerCase()
  if (targetWl) {
    const exactWl = pods.find((p) => (p.ownerWorkload || '').toLowerCase() === targetWl)
    if (exactWl) return { pod: exactWl, matchedBy: 'workload' }

    const wlBase = targetWl.split('/').pop() || targetWl
    if (wlBase) {
      const baseMatch = pods.find(
        (p) =>
          (p.ownerWorkload || '').toLowerCase().includes(wlBase) ||
          p.name.toLowerCase().startsWith(`${wlBase}-`) ||
          p.name.toLowerCase().includes(wlBase),
      )
      if (baseMatch) return { pod: baseMatch, matchedBy: 'workload' }
    }
  }

  if (hint.recentPodNames?.length) {
    for (const rPod of hint.recentPodNames) {
      const hit = pods.find((p) => p.name === rPod)
      if (hit) return { pod: hit, matchedBy: 'recent' }
    }
  }

  if (hint.recentWorkloads?.length) {
    for (const rWl of hint.recentWorkloads) {
      const rWlLower = rWl.trim().toLowerCase()
      if (!rWlLower) continue
      const hit = pods.find((p) => (p.ownerWorkload || '').toLowerCase() === rWlLower)
      if (hit) return { pod: hit, matchedBy: 'recent' }
    }
  }

  if (hint.pinnedWorkloads?.length) {
    for (const pin of hint.pinnedWorkloads) {
      const hit = pods.find((p) => doesPodMatchPin(p, pin))
      if (hit) return { pod: hit, matchedBy: 'pinned' }
    }
  }

  return { pod: pods[0], matchedBy: 'first' }
}

export function isUnhealthyPod(pod: K8sPodSummary): boolean {
  const reason = (pod.statusReason || '').toLowerCase()
  if (reason !== 'running' && reason !== 'completed') return true
  if (pod.readyCount < pod.totalContainers) return true
  if (pod.restarts > 0) return true
  const allContainers = [...(pod.initContainers || []), ...(pod.containers || [])]
  return allContainers.some((c) => Boolean(c.lastTerminationReason))
}

export function formatPodAge(ageSec: number): string {
  if (!Number.isFinite(ageSec) || ageSec < 0) return '—'
  if (ageSec < 60) return `${Math.floor(ageSec)}s`
  if (ageSec < 3600) return `${Math.floor(ageSec / 60)}m`
  if (ageSec < 86_400) return `${Math.floor(ageSec / 3600)}h`
  return `${Math.floor(ageSec / 86_400)}d`
}

export function formatRelativeTimeVi(ts: number, now = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000))
  if (diffSec < 60) return 'vừa xong'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}p trước`
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}g trước`
  return `${Math.floor(diffSec / 86_400)} ngày trước`
}
