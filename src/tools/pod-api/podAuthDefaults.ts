import {
  type ApiTokenRequestConfig,
  type CloudApiTokenPreset,type ShellCommandPodTarget
} from '@/tools/build/buildApiClient'
import type { TokenPresetDraft } from '@/tools/build/components/ApiTokenPresetBar'


export const DEFAULT_TOKEN_HEADERS: Array<{ key: string; value: string }> = [
  { key: 'Authorization', value: 'Basic {{BASIC_AUTH}}' },
  { key: 'Content-Type', value: 'application/x-www-form-urlencoded' },
  { key: 'Accept', value: 'application/json' },
]

export const DEFAULT_TOKEN_CONFIG: ApiTokenRequestConfig = {
  method: 'POST',
  url: '{{IAM_K8S_URL_SIT}}/oauth2/token',
  placement: 'iam-basic',
  headers: DEFAULT_TOKEN_HEADERS,
  bodyTemplate: 'grant_type=client_credentials&audience={{APP_RECV}}',
  tokenJsonPath: 'access_token',
  injectHeaderName: 'Authorization',
  injectPrefix: 'Bearer ',
  executeTarget: 'same',
  insecure: false,
}

export const PLACEMENT_TEMPLATES: Record<
  'iam-basic' | 'form' | 'json' | 'headers',
  { label: string; shortDesc: string; patch: Partial<ApiTokenRequestConfig> }
> = {
  'iam-basic': {
    label: 'IAM Viettel (Basic)',
    shortDesc: '-u AppGửi:Secret + audience=AppNhận',
    patch: {
      placement: 'iam-basic',
      method: 'POST',
      headers: [
        { key: 'Authorization', value: 'Basic {{BASIC_AUTH}}' },
        { key: 'Content-Type', value: 'application/x-www-form-urlencoded' },
        { key: 'Accept', value: 'application/json' },
      ],
      bodyTemplate: 'grant_type=client_credentials&audience={{APP_RECV}}',
      tokenJsonPath: 'access_token',
    },
  },
  form: {
    label: 'OAuth2 Form',
    shortDesc: 'client_id & client_secret trong body',
    patch: {
      placement: 'form',
      method: 'POST',
      headers: [{ key: 'Content-Type', value: 'application/x-www-form-urlencoded' }],
      bodyTemplate:
        'client_id={{APP_SEND}}&client_secret={{APP_SECRET}}&audience={{APP_RECV}}&grant_type=client_credentials',
    },
  },
  json: {
    label: 'JSON Body',
    shortDesc: 'Gửi JSON senderApp / receiverApp / secret',
    patch: {
      placement: 'json',
      method: 'POST',
      headers: [{ key: 'Content-Type', value: 'application/json' }],
      bodyTemplate: '{"senderApp":"{{APP_SEND}}","receiverApp":"{{APP_RECV}}","secret":"{{APP_SECRET}}"}',
    },
  },
  headers: {
    label: 'Custom Headers',
    shortDesc: 'X-Sender-App / X-Receiver-App / X-App-Secret',
    patch: {
      placement: 'headers',
      method: 'POST',
      headers: [
        { key: 'X-Sender-App', value: '{{APP_SEND}}' },
        { key: 'X-Receiver-App', value: '{{APP_RECV}}' },
        { key: 'X-App-Secret', value: '{{APP_SECRET}}' },
      ],
      bodyTemplate: '',
    },
  },
}

export const PLACEMENT_BADGE_LABEL: Record<string, string> = {
  'iam-basic': 'IAM Basic',
  form: 'OAuth2 Form',
  json: 'JSON Body',
  headers: 'Headers',
  custom: 'Tuỳ chỉnh',
}

export function buildDefaultPodTarget(activeTemplateId: string, env: 'sit' | 'uat' = 'sit'): ShellCommandPodTarget {
  return {
    configId: activeTemplateId,
    envId: env,
    namespace: 'spec-finance-asset',
    selectionMode: 'workload',
    workload: 'Deployment/qlts-service',
    podName: '',
    container: '',
    preferTool: 'auto',
  }
}

export function formatExpiryLabel(expiresAtMs: number | null): { text: string; expired: boolean } | null {
  if (!expiresAtMs) return null
  const diffMs = expiresAtMs - Date.now()
  const absMin = Math.round(Math.abs(diffMs) / 60_000)
  const dateStr = new Date(expiresAtMs).toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    day: '2-digit',
    month: '2-digit',
  })
  if (diffMs <= 0) {
    return { text: `Đã hết hạn (${dateStr})`, expired: true }
  }
  if (absMin < 60) {
    return { text: `Còn ~${Math.max(1, absMin)} phút (đến ${dateStr})`, expired: false }
  }
  const hrs = Math.floor(absMin / 60)
  const mins = absMin % 60
  return {
    text: `Còn ~${hrs}h${mins > 0 ? ` ${mins}p` : ''} (đến ${dateStr})`,
    expired: false,
  }
}

export function presetToDraft(preset: CloudApiTokenPreset): TokenPresetDraft {
  return {
    id: preset.id,
    scope: preset.scope,
    name: preset.name,
    senderApp: preset.senderApp,
    receiverApp: preset.receiverApp,
    secret: preset.secret || '',
    config: {
      ...DEFAULT_TOKEN_CONFIG,
      ...(preset.config || {}),
      headers: Array.isArray(preset.config?.headers)
        ? preset.config.headers.map((h) => ({ ...h }))
        : DEFAULT_TOKEN_HEADERS.map((h) => ({ ...h })),
    },
  }
}

export function serializeDraftForDirty(d: TokenPresetDraft): string {
  return JSON.stringify({
    scope: d.scope,
    name: d.name,
    senderApp: d.senderApp,
    receiverApp: d.receiverApp,
    secret: d.secret,
    method: d.config.method,
    url: d.config.url,
    placement: d.config.placement,
    headers: d.config.headers || [],
    bodyTemplate: d.config.bodyTemplate || '',
    tokenJsonPath: d.config.tokenJsonPath || '',
    injectHeaderName: d.config.injectHeaderName || 'Authorization',
    injectPrefix: d.config.injectPrefix ?? 'Bearer ',
    executeTarget: d.config.executeTarget || 'same',
    insecure: Boolean(d.config.insecure),
  })
}
