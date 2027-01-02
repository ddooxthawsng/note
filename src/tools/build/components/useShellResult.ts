import { useRef, useState } from 'react'
import {
  type ParsedCurlOutput
} from '../curlParser'

export function useShellResult() {
  const abortControllerRef = useRef<AbortController | null>(null)
  const streamedRawRef = useRef('')
  const [running, setRunning] = useState(false)
  const [streamedRaw, setStreamedRaw] = useState('')
  const [stepTimeline, setStepTimeline] = useState<
    Array<{ step: number; label: string; status: string; durationMs: number; ok: boolean }>
  >([])
  const [lastStderr, setLastStderr] = useState('')
  const [lastPodLabel, setLastPodLabel] = useState<string | null>(null)
  const [responseTab, setResponseTab] = useState<'body' | 'headers' | 'raw' | 'stderr' | 'history'>('body')
  const [wrapOutput, setWrapOutput] = useState(true)
  const [lastRaw, setLastRaw] = useState('')
  const [lastParsed, setLastParsed] = useState<ParsedCurlOutput | null>(null)
  const [lastExitCode, setLastExitCode] = useState<number | null>(null)
  const [lastKind, setLastKind] = useState<'curl' | 'shell' | null>(null)
  const [lastDurationMs, setLastDurationMs] = useState<number | null>(null)
  const [lastMachineName, setLastMachineName] = useState<string | null>(null)
  const [selectedHistoryIdx, setSelectedHistoryIdx] = useState<number | null>(null)
  function clearResult() {
    streamedRawRef.current = ''
    setLastRaw('')
    setStreamedRaw('')
    setLastParsed(null)
    setLastExitCode(null)
    setLastKind(null)
    setLastDurationMs(null)
    setLastMachineName(null)
    setLastStderr('')
    setLastPodLabel(null)
    setStepTimeline([])
    setSelectedHistoryIdx(null)
  }
  function handleStopRun() {
    abortControllerRef.current?.abort()
    abortControllerRef.current = null
  }

  return {
    abortControllerRef,
    setSelectedHistoryIdx,
    lastKind,
    running,
    streamedRaw,
    lastRaw,
    lastParsed,
    lastExitCode,
    clearResult,
    streamedRawRef,
    setStreamedRaw,
    setLastKind,
    setLastParsed,
    setLastExitCode,
    setLastDurationMs,
    setLastMachineName,
    setLastStderr,
    setLastPodLabel,
    setLastRaw,
    setStepTimeline,
    setResponseTab,
    setRunning,
    handleStopRun,
    lastStderr,
    lastDurationMs,
    lastPodLabel,
    lastMachineName,
    responseTab,
    stepTimeline,
    wrapOutput,
    setWrapOutput,
    selectedHistoryIdx,
  }
}
