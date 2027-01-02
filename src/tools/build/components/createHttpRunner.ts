import { type AgentK8sSourceRef as K8sLogSourceRef, type AgentTransport as K8sLogTransport } from '@/shared/agent/agentTransport'
import {
  type OnlinePcAgent,type ShellCommandPodTarget
} from '../buildApiClient'
import {
  compileCurlToPodHttpSpec,rewriteSelfServicePodHttpSpec,
  type PodHttpRequestSpec
} from '../podHttpValidator'
import { executePodHttpRequest } from '../podHttpClient'
import {
  maskSecretsInText,prepareCurlForMetadataCapture
} from '../curlParser'

interface Dependencies {
  k8sTransport: K8sLogTransport | null
  buildPodSourceRef: (pt: ShellCommandPodTarget) => K8sLogSourceRef | null
  activeRemoteAgent: OnlinePcAgent | null
  activeProfileName: string
  onRunCommand: (opts: { command: string; cwd: string; parseHttpMeta: boolean; maskedValues: string[]; signal?: AbortSignal; onOutputChunk?: (chunk: string) => void; onOutputComplete: (rawOutput: string, exitCode: number, durationMs: number, machineName: string) => void; }) => Promise<void>
  draftCwd: string
  defaultCwd: string
  streamedRawRef: React.MutableRefObject<string>
  setStreamedRaw: React.Dispatch<React.SetStateAction<string>>
}

export function createHttpRunner({
  k8sTransport,
  buildPodSourceRef,
  activeRemoteAgent,
  activeProfileName,
  onRunCommand,
  draftCwd,
  defaultCwd,
  streamedRawRef,
  setStreamedRaw,
}: Dependencies) {
  async function runSingleHttpRequest(opts: {
    curlCommand: string
    runInPod: boolean
    pt: ShellCommandPodTarget
    specOverride?: PodHttpRequestSpec
    maskedValues: string[]
    signal?: AbortSignal
  }): Promise<{
    rawOutput: string
    stderr: string
    exitCode: number
    durationMs: number
    machineName: string
    podName?: string
  }> {
    if (opts.runInPod) {
      if (!k8sTransport) throw new Error('Chưa kết nối PC Agent hoặc PC Online.')
      const sourceRef = buildPodSourceRef(opts.pt)
      if (!sourceRef) {
        throw new Error('Chưa chọn cấu hình K8s (Môi trường SIT/UAT) để gọi trong Pod.')
      }
      if (opts.pt.selectionMode === 'pod' ? !opts.pt.podName : !opts.pt.workload && !opts.pt.podName) {
        throw new Error('Hãy chọn Service/Workload hoặc Pod đích trước khi chạy.')
      }
      let spec = opts.specOverride
      if (!spec) {
        const compiled = compileCurlToPodHttpSpec(opts.curlCommand)
        if (!compiled.ok) throw new Error(compiled.errorVi)
        spec = compiled.spec
      }
      if (opts.pt.preferTool && !spec.preferTool) {
        spec = { ...spec, preferTool: opts.pt.preferTool }
      }
      const targetOpts = {
        ...(opts.pt.selectionMode === 'pod' && opts.pt.podName
          ? { pod: opts.pt.podName }
          : { workload: opts.pt.workload, pod: opts.pt.podName || undefined }),
        ...(opts.pt.container ? { container: opts.pt.container } : {}),
        maskedValues: opts.maskedValues,
      }
      const selfRewrite = rewriteSelfServicePodHttpSpec(spec, opts.pt)
      let res = await executePodHttpRequest(k8sTransport, sourceRef, {
        ...targetOpts,
        request: selfRewrite ? selfRewrite.rewrittenSpec : spec,
      })
      if (
        selfRewrite &&
        (res.exitCode === 7 || /Connection refused/i.test(`${res.stderr || ''}\n${res.rawOutput || ''}`))
      ) {
        res = await executePodHttpRequest(k8sTransport, sourceRef, {
          ...targetOpts,
          request: spec,
        })
      }
      return {
        rawOutput: res.rawOutput,
        stderr: res.stderr,
        exitCode: res.exitCode,
        durationMs: res.durationMs,
        machineName: activeRemoteAgent?.machineName ?? activeProfileName,
        podName: `${res.podName}${res.toolUsed ? ` · ${res.toolUsed}` : ''}`,
      }
    }

    // Run on PC Agent via existing handler
    let rawOut = ''
    let exitCode = 0
    let durationMs = 0
    let machineName = activeRemoteAgent?.machineName ?? activeProfileName
    await onRunCommand({
      command: prepareCurlForMetadataCapture(opts.curlCommand),
      cwd: (draftCwd || defaultCwd || '').trim(),
      parseHttpMeta: true,
      maskedValues: opts.maskedValues,
      signal: opts.signal,
      onOutputChunk: (chunk) => {
        const maskedChunk = maskSecretsInText(chunk, opts.maskedValues)
        if (streamedRawRef.current.length < 256 * 1024) {
          streamedRawRef.current += maskedChunk.slice(0, 256 * 1024 - streamedRawRef.current.length)
          setStreamedRaw(streamedRawRef.current)
        }
      },
      onOutputComplete: (o, code, dur, mach) => {
        rawOut = o
        exitCode = code
        durationMs = dur
        machineName = mach
      },
    })
    return { rawOutput: rawOut, stderr: '', exitCode, durationMs, machineName }
  }

  return runSingleHttpRequest
}
