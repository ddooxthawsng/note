import {
  buildAgentAuthHeaders as buildAuthHeaders, normalizeAgentUrl,
  parseAgentHttpErrorText as parseAgentError
} from '@/shared/agent/agentTransport'
import {
  type K8sEnvConfig
} from './buildProfiles'
import { splitImageRef, type K8sDiscoveredImage } from './k8sVersionCheck'
import type {
  BuildAgentConfig,
} from './localBuildAgentClient.ts'

function compareDottedVersionTags(a: string, b: string): number | null {
  const left = a.trim().replace(/^v/i, '')
  const right = b.trim().replace(/^v/i, '')
  if (!/^\d+(?:\.\d+)*$/.test(left) || !/^\d+(?:\.\d+)*$/.test(right)) return null
  const pa = left.split('.').map((n) => Number.parseInt(n, 10))
  const pb = right.split('.').map((n) => Number.parseInt(n, 10))
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i += 1) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na > nb) return 1
    if (na < nb) return -1
  }
  return 0
}

function classifyBrowserK8sSync(currentImage: string, targetImage: string): 'already-synced' | 'cluster-ahead' | 'patch' | 'repo-mismatch' {
  const curRef = splitImageRef(currentImage)
  const tgtRef = splitImageRef(targetImage)
  if (!tgtRef) return 'repo-mismatch'
  if (curRef?.repo && tgtRef.repo && curRef.repo.toLowerCase() !== tgtRef.repo.toLowerCase()) return 'repo-mismatch'
  if (curRef && curRef.image === tgtRef.image) return 'already-synced'
  if (curRef?.tag && tgtRef.tag) {
    const cmp = compareDottedVersionTags(curRef.tag, tgtRef.tag)
    if (cmp === 0) return 'already-synced'
    if (cmp !== null && cmp > 0) return 'cluster-ahead'
  }
  return 'patch'
}


export interface K8sCollectResponse {
  ok: boolean
  detectedSourceType: 'kubeconfig' | 'manifest' | 'web-api' | 'web-file'
  transport?: 'direct-api' | 'kubectl' | 'manifest' | 'web-api' | 'web-file'
  resolvedPath: string
  contexts?: string[]
  images: K8sDiscoveredImage[]
}

export interface K8sSetImageRequest {
  workload: string
  namespace?: string
  container?: string
  image: string
}

export interface K8sSetImageResponse {
  ok: boolean
  alreadySynced?: boolean
  syncState?: 'updated' | 'already-synced' | 'cluster-ahead'
  transport: string
  workload: string
  namespace: string
  container: string
  image: string
}


export async function collectK8sImages(
  config: Pick<BuildAgentConfig, 'agentUrl' | 'token'>,
  req: K8sEnvConfig,
): Promise<K8sCollectResponse> {
  const url = `${normalizeAgentUrl(config.agentUrl)}/api/k8s/collect`
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 30000)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: buildAuthHeaders(config.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        sourceType: req.sourceType,
        path: req.path,
        ...(req.context ? { context: req.context } : {}),
        ...(req.namespace ? { namespace: req.namespace } : {}),
        ...(req.fileContent ? { fileContent: req.fileContent } : {}),
        ...(req.fileName ? { fileName: req.fileName } : {}),
      }),
      signal: controller.signal,
    })
    if (!res.ok) {
      if (res.status === 404) {
        throw new Error(
          'Local Agent đang chạy phiên bản cũ (chưa có API /api/k8s/collect). Hãy vào tab Agent → tải & chạy lại "Cài 1-click Windows (.bat)" (hoặc khởi động lại node public/tool-build-agent.mjs) để cập nhật.',
        )
      }
      const errMsg = await parseAgentError(res)
      if (res.status === 400 && req.fileContent && !req.path && errMsg.includes('Thiếu đường dẫn')) {
        throw new Error(
          'Local Agent đang ở phiên bản cũ (chưa hỗ trợ đọc file kubeconfig lưu trực tiếp). Hãy cập nhật Agent lên v1.4.0 bằng file .bat 1-click.',
        )
      }
      throw new Error(errMsg)
    }
    return (await res.json()) as K8sCollectResponse
  } finally {
    window.clearTimeout(timeout)
  }
}

export async function collectK8sImagesFromWebApi(req: K8sEnvConfig): Promise<K8sCollectResponse> {
  const baseUrl = req.path.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error('URL K8s API phải bắt đầu bằng http:// hoặc https:// (vd: https://k8s-api.example.com:6443).')
  }
  const ns = (req.namespace || '').trim()
  const nsSegment = ns ? `namespaces/${encodeURIComponent(ns)}/` : ''
  const resources: Array<{ name: string; kind: string }> = [
    { name: 'deployments', kind: 'Deployment' },
    { name: 'statefulsets', kind: 'StatefulSet' },
    { name: 'daemonsets', kind: 'DaemonSet' },
  ]
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (req.token && req.token.trim()) {
    headers.Authorization = `Bearer ${req.token.trim()}`
  }

  const images: K8sDiscoveredImage[] = []
  const seen = new Set<string>()
  const errors: string[] = []
  let succeeded = 0
  let sawNetworkError = false

  const results = await Promise.allSettled(
    resources.map(async (r) => {
      const controller = new AbortController()
      const timer = window.setTimeout(() => controller.abort(), 15000)
      try {
        const res = await fetch(`${baseUrl}/apis/apps/v1/${nsSegment}${r.name}`, {
          method: 'GET',
          headers,
          signal: controller.signal,
        })
        if (!res.ok) {
          const text = await res.text().catch(() => '')
          throw new Error(`HTTP ${res.status}: ${text.slice(0, 180)}`)
        }
        return (await res.json()) as {
          items?: Array<{
            kind?: string
            metadata?: { name?: string; namespace?: string }
            spec?: {
              template?: {
                spec?: {
                  containers?: Array<{ name?: string; image?: string }>
                  initContainers?: Array<{ name?: string; image?: string }>
                }
              }
            }
          }>
        }
      } catch (err) {
        if (err instanceof TypeError) sawNetworkError = true
        throw err
      } finally {
        window.clearTimeout(timer)
      }
    }),
  )

  results.forEach((result, idx) => {
    if (result.status !== 'fulfilled') {
      const msg = result.reason instanceof Error ? result.reason.message : String(result.reason)
      errors.push(`${resources[idx].name}: ${msg}`)
      return
    }
    succeeded += 1
    const items = Array.isArray(result.value?.items) ? result.value.items : []
    for (const item of items) {
      const kind = item.kind || resources[idx].kind
      const name = item.metadata?.name || ''
      const itemNs = item.metadata?.namespace || ns
      const workload = kind && name ? `${kind}/${name}` : name
      const spec = item.spec?.template?.spec
      const containers = [
        ...(Array.isArray(spec?.containers) ? spec.containers : []),
        ...(Array.isArray(spec?.initContainers) ? spec.initContainers : []),
      ]
      for (const c of containers) {
        if (!c.image) continue
        const ref = splitImageRef(c.image)
        if (!ref) continue
        const key = `${ref.image}|${workload}|${itemNs}|${c.name || ''}`
        if (seen.has(key)) continue
        seen.add(key)
        images.push({
          image: ref.image,
          repo: ref.repo,
          tag: ref.tag,
          ...(workload ? { workload } : {}),
          ...(itemNs ? { namespace: itemNs } : {}),
          ...(c.name ? { container: c.name } : {}),
        })
      }
    }
  })

  if (succeeded === 0) {
    if (sawNetworkError) {
      throw new Error(
        'Trình duyệt không thể gọi trực tiếp K8s API (bị chặn CORS, SSL tự ký hoặc mạng nội bộ VPN). Hãy chuyển sang chế độ Local Agent (tự chạy ẩn, không cần mở terminal).',
      )
    }
    throw new Error(`Không lấy được dữ liệu từ Web K8s API: ${errors.join('; ').slice(0, 360)}`)
  }

  return {
    ok: true,
    detectedSourceType: 'web-api',
    transport: 'web-api',
    resolvedPath: baseUrl,
    images,
  }
}

export async function updateK8sWorkloadImage(
  agentConfig: Pick<BuildAgentConfig, 'agentUrl' | 'token'>,
  envCfg: K8sEnvConfig,
  target: K8sSetImageRequest,
): Promise<K8sSetImageResponse> {
  if (envCfg.sourceType === 'web-api') {
    const baseUrl = envCfg.path.trim().replace(/\/+$/, '')
    const parts = target.workload.trim().split('/')
    if (parts.length !== 2) {
      throw new Error(`Workload không hợp lệ: ${target.workload}`)
    }
    const rawKind = parts[0].toLowerCase()
    const name = parts[1].trim()
    const plural =
      rawKind === 'deployment' || rawKind === 'deployments' || rawKind === 'deploy'
        ? 'deployments'
        : rawKind === 'statefulset' || rawKind === 'statefulsets' || rawKind === 'sts'
          ? 'statefulsets'
          : rawKind === 'daemonset' || rawKind === 'daemonsets' || rawKind === 'ds'
            ? 'daemonsets'
            : ''
    if (!plural) {
      throw new Error(`Không hỗ trợ loại workload: ${parts[0]}`)
    }
    const ns = (target.namespace || envCfg.namespace || 'default').trim()
    const resourceUrl = `${baseUrl}/apis/apps/v1/namespaces/${encodeURIComponent(ns)}/${plural}/${encodeURIComponent(name)}`
    const authHeaders: Record<string, string> = { Accept: 'application/json' }
    if (envCfg.token && envCfg.token.trim()) {
      authHeaders.Authorization = `Bearer ${envCfg.token.trim()}`
    }

    let containerName = (target.container || '').trim()
    const webController = new AbortController()
    const webTimer = window.setTimeout(() => webController.abort(), 15000)
    try {
      const getRes = await fetch(resourceUrl, {
        method: 'GET',
        headers: authHeaders,
        signal: webController.signal,
      })
      if (!getRes.ok) {
        throw new Error(`HTTP ${getRes.status} khi đọc ${target.workload}`)
      }
      const existing = (await getRes.json()) as {
        spec?: {
          template?: {
            spec?: {
              containers?: Array<{ name?: string; image?: string }>
              initContainers?: Array<{ name?: string; image?: string }>
            }
          }
        }
      }
      const containers = Array.isArray(existing?.spec?.template?.spec?.containers)
        ? existing.spec!.template!.spec!.containers!
        : []
      const initContainers = Array.isArray(existing?.spec?.template?.spec?.initContainers)
        ? existing.spec!.template!.spec!.initContainers!
        : []

      let listKey: 'containers' | 'initContainers' = 'containers'
      let containerIdx = -1
      if (containerName) {
        containerIdx = containers.findIndex((c) => c?.name === containerName)
        if (containerIdx < 0) {
          containerIdx = initContainers.findIndex((c) => c?.name === containerName)
          if (containerIdx >= 0) listKey = 'initContainers'
        }
        if (containerIdx < 0) {
          throw new Error(`Không tìm thấy container "${containerName}" trong ${target.workload} — huỷ để bảo toàn cấu trúc pod.`)
        }
      } else if (containers.length === 1) {
        containerIdx = 0
      } else if (containers.length > 1) {
        throw new Error(`${target.workload} có ${containers.length} container. Hãy chỉ định rõ tên container để không sửa nhầm sidecar.`)
      } else {
        throw new Error(`Không tìm thấy container trong ${target.workload}`)
      }

      const found = (listKey === 'initContainers' ? initContainers : containers)[containerIdx]
      containerName = String(found.name || '')
      const currentImage = typeof found.image === 'string' ? found.image : ''
      const outcome = classifyBrowserK8sSync(currentImage, target.image)
      if (outcome === 'repo-mismatch') {
        const currentRef = splitImageRef(currentImage)
        const newRef = splitImageRef(target.image)
        throw new Error(`Chỉ cho phép đổi tag/version cùng repository (hiện tại: ${currentRef?.repo || currentImage}, mới: ${newRef?.repo || target.image}).`)
      }
      if (outcome === 'already-synced' || outcome === 'cluster-ahead') {
        return {
          ok: true,
          alreadySynced: true,
          syncState: outcome,
          transport: 'web-api',
          workload: target.workload,
          namespace: target.namespace || 'default',
          container: containerName,
          image: currentImage,
        }
      }

      const patchRes = await fetch(resourceUrl, {
        method: 'PATCH',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/json-patch+json',
        },
        body: JSON.stringify([
          { op: 'test', path: `/spec/template/spec/${listKey}/${containerIdx}/name`, value: containerName },
          { op: 'test', path: `/spec/template/spec/${listKey}/${containerIdx}/image`, value: currentImage },
          { op: 'replace', path: `/spec/template/spec/${listKey}/${containerIdx}/image`, value: target.image },
        ]),
        signal: webController.signal,
      })
      if (!patchRes.ok) {
        if (patchRes.status === 409 || patchRes.status === 422) {
          const retryGet = await fetch(resourceUrl, {
            method: 'GET',
            headers: authHeaders,
            signal: webController.signal,
          })
          if (retryGet.ok) {
            const retryObj = (await retryGet.json()) as {
              spec?: { template?: { spec?: { containers?: Array<{ name?: string; image?: string }>; initContainers?: Array<{ name?: string; image?: string }> } } }
            }
            const retryList = listKey === 'initContainers' ? retryObj?.spec?.template?.spec?.initContainers : retryObj?.spec?.template?.spec?.containers
            const retryMatch = Array.isArray(retryList) ? retryList.find((c) => c?.name === containerName) : undefined
            const latestImage = typeof retryMatch?.image === 'string' ? retryMatch.image : ''
            const retryOutcome = classifyBrowserK8sSync(latestImage, target.image)
            if (retryOutcome === 'already-synced' || retryOutcome === 'cluster-ahead') {
              return {
                ok: true,
                alreadySynced: true,
                syncState: retryOutcome,
                transport: 'web-api',
                workload: target.workload,
                namespace: target.namespace || 'default',
                container: containerName,
                image: latestImage,
              }
            }
          }
        }
        const text = await patchRes.text().catch(() => '')
        throw new Error(`K8s PATCH HTTP ${patchRes.status}: ${text.slice(0, 200)}`)
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('K8s API timeout sau 15s — kiểm tra lại mạng/VPN rồi thử lại.')
      }
      if (err instanceof TypeError) {
        throw new Error(
          'Trình duyệt không thể PATCH trực tiếp K8s API (CORS/SSL tự ký/VPN). Hãy chuyển sang Local Agent.',
        )
      }
      throw err
    } finally {
      window.clearTimeout(webTimer)
    }

    return {
      ok: true,
      transport: 'web-api',
      workload: target.workload,
      namespace: ns,
      container: containerName,
      image: target.image,
    }
  }

  const url = `${normalizeAgentUrl(agentConfig.agentUrl)}/api/k8s/set-image`
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 30000)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: buildAuthHeaders(agentConfig.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        path: envCfg.path,
        ...(envCfg.fileContent ? { fileContent: envCfg.fileContent } : {}),
        ...(envCfg.fileName ? { fileName: envCfg.fileName } : {}),
        context: envCfg.context,
        namespace: target.namespace || envCfg.namespace,
        workload: target.workload,
        container: target.container,
        image: target.image,
      }),
      signal: controller.signal,
    })
    if (!res.ok) {
      if (res.status === 404) {
        throw new Error(
          'Local Agent đang chạy phiên bản cũ (chưa có API /api/k8s/set-image). Hãy cập nhật Agent lên v1.4.0.',
        )
      }
      const errMsg = await parseAgentError(res)
      if (res.status === 400 && envCfg.fileContent && !envCfg.path && errMsg.includes('Thiếu đường dẫn')) {
        throw new Error(
          'Local Agent đang ở phiên bản cũ (chưa hỗ trợ cập nhật từ file kubeconfig lưu trực tiếp). Hãy cập nhật Agent lên v1.4.0.',
        )
      }
      throw new Error(errMsg)
    }
    return (await res.json()) as K8sSetImageResponse
  } finally {
    window.clearTimeout(timeout)
  }
}
