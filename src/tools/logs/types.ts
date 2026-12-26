export type LogLevel = 'FATAL' | 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE' | 'UNKNOWN'

export interface K8sContainerStatusDto {
  name: string
  image: string
  ready: boolean
  restartCount: number
  state: 'running' | 'waiting' | 'terminated' | 'unknown' | string
  reason: string
  exitCode: number | null
  lastTerminationReason: string
  lastExitCode: number | null
}

export interface K8sPodSummary {
  name: string
  namespace: string
  phase: string
  podIP: string
  nodeName: string
  createdAt: string
  ageSec: number
  ownerWorkload: string
  readyCount: number
  totalContainers: number
  restarts: number
  statusReason: string
  containers: K8sContainerStatusDto[]
  initContainers: K8sContainerStatusDto[]
}

export interface K8sPodEventDto {
  type: 'Normal' | 'Warning' | string
  reason: string
  message: string
  count: number
  firstTimestamp: string
  lastTimestamp: string
  sourceComponent: string
}

export interface LogEntry {
  id: number
  lineStart: number
  lineEnd: number
  timestamp?: string
  k8sTimestamp?: string
  level: LogLevel
  logger?: string
  thread?: string
  message: string
  stackLines: string[]
  rawText: string
  isNoise: boolean
  noiseReason?: string
  fingerprint?: string
  rootException?: string
  exceptionChain: string[]
  oraCodes: string[]
  httpStatuses: number[]
  appFrames: string[]
}

export interface ErrorCluster {
  fingerprint: string
  count: number
  level: 'FATAL' | 'ERROR' | 'WARN'
  title: string
  rootException?: string
  sampleEntryId: number
  entryIds: number[]
  firstTimestamp?: string
  lastTimestamp?: string
  oraCodes: string[]
  httpStatuses: number[]
  topAppFrame?: string
  sampleRaw: string
}

export interface RedactionResult {
  redactedText: string
  redactedCount: number
  countsByType: Record<string, number>
}

export interface AiLogDiagnosis {
  id: string
  createdAt: number
  severity: 'critical' | 'high' | 'medium' | 'low'
  category: string
  title: string
  rootCause: string
  evidence: string[]
  fixSteps: string[]
  verifyCommands: string[]
  codePatch?: string
  rawMarkdown?: string
  model: string
  provider: string
  sourceLabel: string
  redactedCount: number
}

export interface LogSourceMeta {
  mode: 'paste' | 'k8s'
  label: string
  configId?: string
  envId?: string
  namespace?: string
  pod?: string
  container?: string
  image?: string
  podStatus?: string
  restarts?: number
  lastTerminationReason?: string
  events?: K8sPodEventDto[]
}

export interface LogFilterState {
  levels: Set<LogLevel>
  search: string
  useRegex: boolean
  hideNoise: boolean
  onlyClusterFingerprint?: string | null
}
