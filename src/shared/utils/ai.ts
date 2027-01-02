import { apiRequest } from '@/shared/lib/apiClient'
import { getFreshSnapshot, setSnapshot } from '@/shared/lib/localCache'

export type AiProvider =
  | 'cloudflare'
  | 'gemini'
  | 'groq'
  | 'openrouter'
  | 'cerebras'
  | 'mistral'
  | 'nvidia'

export type AiModality = 'chat' | 'image' | 'video' | 'audio'

export interface AiProviderMeta {
  id: AiProvider
  title: string
  badge: string
  desc: string
  needsKey: boolean
  freeNote: string
}

export const AI_PROVIDER_LIST: AiProviderMeta[] = [
  {
    id: 'cloudflare',
    title: 'Cloudflare Workers AI',
    badge: 'Miễn phí · Mặc định',
    desc: 'Chạy trực tiếp trên hạ tầng Cloudflare (10,000 neurons/ngày), không cần API key.',
    needsKey: false,
    freeNote: '0đ · Tích hợp sẵn',
  },
  {
    id: 'gemini',
    title: 'Google Gemini (AI Studio)',
    badge: 'Free Tier · Đa phương thức',
    desc: 'Hỗ trợ Chat, Ảnh, Video & Audio trên Gemini Flash/Pro với giới hạn miễn phí rộng rãi.',
    needsKey: true,
    freeNote: 'Free RPM · Chat/Ảnh/Video/Audio',
  },
  {
    id: 'groq',
    title: 'Groq Cloud',
    badge: 'Free Tier · Siêu tốc',
    desc: 'Chạy Llama, Qwen & Whisper Audio cực nhanh trên LPU với hạn mức free mỗi ngày.',
    needsKey: true,
    freeNote: 'Free Tier · Rất nhanh',
  },
  {
    id: 'openrouter',
    title: 'OpenRouter',
    badge: 'Free :free + Paid',
    desc: 'Router đa model (DeepSeek R1, Qwen, Llama :free và Claude/GPT nếu nạp credit).',
    needsKey: true,
    freeNote: 'Có nhiều model :free',
  },
  {
    id: 'cerebras',
    title: 'Cerebras Inference',
    badge: 'Free Tier · ~2000 tok/s',
    desc: 'Tốc độ sinh code & suy luận cực nhanh với gói token miễn phí hàng ngày.',
    needsKey: true,
    freeNote: 'Free Tier · Code nhanh',
  },
  {
    id: 'mistral',
    title: 'Mistral AI',
    badge: 'Free Experiment Tier',
    desc: 'Hỗ trợ Mistral Small, Codestral & Pixtral (đọc ảnh) với gói miễn phí Experiment.',
    needsKey: true,
    freeNote: 'Free Tier · Chat/Ảnh',
  },
  {
    id: 'nvidia',
    title: 'NVIDIA NIM',
    badge: 'Free Developer Credits',
    desc: 'Kho model DeepSeek R1, Llama, Nemotron, Vision chạy trên GPU NVIDIA.',
    needsKey: true,
    freeNote: 'Free Test Credits',
  },
]

export interface AiConfig {
  provider: AiProvider
  model: string
  apiKey?: string | null
  providerKeys?: Partial<Record<AiProvider, string>>
  hasApiKey?: boolean
  hasKeyByProvider?: Partial<Record<AiProvider, boolean>>
  enabledModels?: AiModelInfo[]
  updatedBy?: string | null
  updatedAt?: number | null
}

export interface AiModelInfo {
  id: string
  label: string
  provider: AiProvider
  free: boolean
  modalities: AiModality[]
  contextWindow?: number
}

export interface AiRankingEntry {
  rank: number
  id: string
  name: string
  provider: AiProvider
  isFree: boolean
  modalities: AiModality[]
  contextWindow: string
  overallScore: number
  codingScore: number
  reasoningScore: number
  visionScore: number
  speedLabel: string
  summary: string
}

export interface AiQuotaStatus {
  dayKey: string
  usedNeurons: number
  limitNeurons: number
  requestsToday: number
  usedPercent: number
  warnPercent: number
  blockPercent: number
  status: 'ok' | 'warn' | 'blocked'
}

export interface AiRetentionConfig {
  autoDeleteHours: number
  trashRetentionDays: number
  archiveToTelegram: boolean
}

export interface AiSessionSummary {
  id: string
  title: string
  model: string
  isTrashed: boolean
  trashedAt?: number | null
  telegramArchived?: boolean
  createdAt: number
  updatedAt: number
}

export interface AiStoredMessageDto {
  id: string
  role: 'user' | 'assistant'
  content: string
  model?: string | null
  sources?: AiSearchSource[]
  hasImages?: boolean
  createdAt: number
}

export const FREE_AI_MODELS = [
  '@cf/meta/llama-3.1-8b-instruct-fast',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/qwen/qwen2.5-coder-32b-instruct',
  '@cf/google/gemma-3-12b-it',
] as const

export const FREE_AI_MODEL_OPTIONS: Array<{
  value: string
  label: string
  provider: AiProvider
  free: boolean
  modalities: AiModality[]
}> = [
  {
    value: '@cf/meta/llama-3.1-8b-instruct-fast',
    label: 'Llama 3.1 8B Fast',
    provider: 'cloudflare',
    free: true,
    modalities: ['chat'],
  },
  {
    value: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    label: 'Llama 3.3 70B FP8',
    provider: 'cloudflare',
    free: true,
    modalities: ['chat'],
  },
  {
    value: '@cf/qwen/qwen2.5-coder-32b-instruct',
    label: 'Qwen 2.5 Coder 32B',
    provider: 'cloudflare',
    free: true,
    modalities: ['chat'],
  },
  {
    value: '@cf/google/gemma-3-12b-it',
    label: 'Gemma 3 12B IT',
    provider: 'cloudflare',
    free: true,
    modalities: ['chat', 'image'],
  },
]

export interface AiChatImage {
  mimeType: string
  dataBase64: string
}

export interface AiChatMessage {
  role: 'user' | 'assistant' | 'system'
  content: string
  images?: AiChatImage[]
}

export interface AiSearchSource {
  kind: 'note' | 'skill' | 'file' | string
  id: string
  title: string
  snippet: string
  reason?: string
  folderId?: string | null
  updatedAt?: number
}

export interface AiChatResult {
  sessionId?: string
  text: string
  provider: string
  model: string
  sources: AiSearchSource[]
  quota?: AiQuotaStatus
}

export interface AiSearchMatch {
  kind: 'note' | 'skill' | 'file' | string
  id: string
  title: string
  snippet: string
  reason: string
  folderId?: string | null
  updatedAt?: number
}

export interface AiSearchResult {
  answer: string
  matches: AiSearchMatch[]
  provider: string
  model: string
}

interface AiConfigApiResponse {
  docId?: string
  data?: Partial<AiConfig> | null
  provider?: AiProvider
  model?: string
  apiKey?: string | null
  providerKeys?: Partial<Record<AiProvider, string>>
  hasApiKey?: boolean
  hasExternalKey?: boolean
  hasKeyByProvider?: Partial<Record<AiProvider, boolean>>
  enabledModels?: AiModelInfo[]
  updatedBy?: string | null
  updatedAt?: number | null
}

const VALID_MODALITIES = new Set<AiModality>(['chat', 'image', 'video', 'audio'])

export function sanitizeEnabledModels(list?: AiModelInfo[] | null): AiModelInfo[] {
  if (!Array.isArray(list)) return []
  const out: AiModelInfo[] = []
  const seen = new Set<string>()
  for (const item of list) {
    if (!item || typeof item.id !== 'string') continue
    const id = item.id.trim()
    if (!id) continue
    const provider: AiProvider = VALID_PROVIDERS.has(item.provider) ? item.provider : 'cloudflare'
    const key = `${provider}::${id}`
    if (seen.has(key)) continue
    seen.add(key)
    const mods = Array.isArray(item.modalities)
      ? item.modalities.filter((m): m is AiModality => VALID_MODALITIES.has(m))
      : []
    out.push({
      id,
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : id,
      provider,
      free: typeof item.free === 'boolean' ? item.free : provider !== 'openrouter' || id.includes(':free'),
      modalities: mods.length > 0 ? mods : ['chat'],
      ...(typeof item.contextWindow === 'number' ? { contextWindow: item.contextWindow } : {}),
    })
  }
  return out
}

const VALID_PROVIDERS = new Set<AiProvider>([
  'cloudflare',
  'gemini',
  'groq',
  'openrouter',
  'cerebras',
  'mistral',
  'nvidia',
])

function normalizeAiConfig(res?: AiConfigApiResponse | null): AiConfig {
  const raw = res?.data ?? res
  const candProv = raw?.provider as AiProvider | undefined
  const provider: AiProvider = candProv && VALID_PROVIDERS.has(candProv) ? candProv : 'cloudflare'
  const model =
    typeof raw?.model === 'string' && raw.model.trim().length > 0
      ? raw.model.trim()
      : FREE_AI_MODELS[0]
  const apiKey = typeof raw?.apiKey === 'string' ? raw.apiKey : null
  const providerKeys = raw?.providerKeys ?? undefined
  const hasKeyFromMap = providerKeys
    ? Object.values(providerKeys).some((v) => typeof v === 'string' && v.trim().length > 0)
    : false

  const enabledModels = sanitizeEnabledModels(raw?.enabledModels ?? res?.enabledModels)

  return {
    provider,
    model,
    apiKey,
    providerKeys,
    hasApiKey: Boolean(raw?.hasApiKey ?? res?.hasExternalKey ?? apiKey ?? hasKeyFromMap),
    hasKeyByProvider: raw?.hasKeyByProvider ?? res?.hasKeyByProvider,
    enabledModels,
    updatedBy: res?.updatedBy ?? raw?.updatedBy ?? null,
    updatedAt: res?.updatedAt ?? raw?.updatedAt ?? null,
  }
}

function stripHtmlCodeFence(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:html)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
}

export async function getAiConfig(): Promise<AiConfig> {
  const [cfgRes, summaryRes] = await Promise.all([
    apiRequest<AiConfigApiResponse>('/api/config/ai'),
    apiRequest<AiConfigApiResponse>('/api/ai/config').catch(() => undefined),
  ])
  return normalizeAiConfig({
    ...cfgRes,
    hasExternalKey: summaryRes?.hasExternalKey,
    hasKeyByProvider: summaryRes?.hasKeyByProvider,
    enabledModels: cfgRes.data?.enabledModels ?? summaryRes?.enabledModels,
  })
}

export async function saveAiConfig(payload: Partial<AiConfig>): Promise<AiConfig> {
  const cleanProviderKeys: Partial<Record<AiProvider, string>> = {}
  if (payload.providerKeys) {
    for (const [k, v] of Object.entries(payload.providerKeys)) {
      if (typeof v === 'string' && v.trim().length > 0 && VALID_PROVIDERS.has(k as AiProvider)) {
        cleanProviderKeys[k as AiProvider] = v.trim()
      }
    }
  }
  const cleanBody = {
    provider: payload.provider ?? 'cloudflare',
    model: payload.model?.trim() || FREE_AI_MODELS[0],
    apiKey: payload.apiKey?.trim() ? payload.apiKey.trim() : null,
    providerKeys: cleanProviderKeys,
    ...(payload.enabledModels !== undefined
      ? { enabledModels: sanitizeEnabledModels(payload.enabledModels) }
      : {}),
  }
  const res = await apiRequest<AiConfigApiResponse>('/api/config/ai', {
    method: 'PUT',
    body: JSON.stringify(cleanBody),
  })
  return normalizeAiConfig(res)
}

export interface TestAiModelResult {
  ok: boolean
  provider: AiProvider
  model: string
  latencyMs: number
  reply?: string
  error?: string
}

export async function testAiModel(payload: {
  provider: AiProvider
  model: string
  apiKey?: string
}): Promise<TestAiModelResult> {
  return apiRequest<TestAiModelResult>('/api/ai/test-model', {
    method: 'POST',
    body: JSON.stringify({
      provider: payload.provider,
      model: payload.model.trim(),
      ...(payload.apiKey?.trim() ? { apiKey: payload.apiKey.trim() } : {}),
    }),
  })
}

export async function fetchProviderModels(
  provider: AiProvider,
  apiKey?: string,
): Promise<AiModelInfo[]> {
  const res = await apiRequest<{ models?: AiModelInfo[] }>('/api/ai/models', {
    method: 'POST',
    body: JSON.stringify({ provider, ...(apiKey?.trim() ? { apiKey: apiKey.trim() } : {}) }),
  })
  return Array.isArray(res.models) ? res.models : []
}

export async function fetchAiRanking(): Promise<AiRankingEntry[]> {
  const cacheKey = 'ai_model_ranking_v1'
  const cached = await getFreshSnapshot<AiRankingEntry[]>(cacheKey, 5 * 60 * 1000)
  if (cached && cached.length > 0) return cached
  const res = await apiRequest<{ models?: AiRankingEntry[] }>('/api/ai/ranking')
  const list = Array.isArray(res.models) ? res.models : []
  if (list.length > 0) {
    void setSnapshot(cacheKey, list)
  }
  return list
}

export async function fetchAiQuota(): Promise<AiQuotaStatus> {
  const res = await apiRequest<{ quota: AiQuotaStatus }>('/api/ai/quota')
  return res.quota
}

export async function getAiRetentionConfig(): Promise<AiRetentionConfig> {
  const res = await apiRequest<{ retention: AiRetentionConfig }>('/api/ai/retention')
  return res.retention
}

export async function saveAiRetentionConfig(cfg: AiRetentionConfig): Promise<AiRetentionConfig> {
  const res = await apiRequest<{ retention: AiRetentionConfig }>('/api/ai/retention', {
    method: 'PUT',
    body: JSON.stringify(cfg),
  })
  return res.retention
}

export async function listAiSessions(): Promise<{
  active: AiSessionSummary[]
  trashed: AiSessionSummary[]
  retention: AiRetentionConfig
  quota: AiQuotaStatus
}> {
  return apiRequest('/api/ai/sessions')
}

export async function getAiSessionMessages(
  sessionId: string,
): Promise<{ session: AiSessionSummary; messages: AiStoredMessageDto[] }> {
  return apiRequest(`/api/ai/sessions/${encodeURIComponent(sessionId)}/messages`)
}

export async function trashAiSession(sessionId: string): Promise<void> {
  await apiRequest(`/api/ai/sessions/${encodeURIComponent(sessionId)}/trash`, {
    method: 'POST',
  })
}

export async function restoreAiSession(sessionId: string): Promise<void> {
  await apiRequest(`/api/ai/sessions/${encodeURIComponent(sessionId)}/restore`, {
    method: 'POST',
  })
}

export async function deleteAiSessionPermanently(sessionId: string): Promise<void> {
  await apiRequest(`/api/ai/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  })
}

export async function callGemini(
  systemPrompt: string,
  userContent: string,
  options?: { provider?: AiProvider; model?: string; maxTokens?: number; temperature?: number },
): Promise<string> {
  const res = await apiRequest<{
    text?: string
    result?: string
    output?: string
    response?: string
  }>('/api/ai/generate', {
    method: 'POST',
    body: JSON.stringify({
      systemPrompt,
      userContent,
      provider: options?.provider,
      model: options?.model,
      maxTokens: options?.maxTokens,
      temperature: options?.temperature ?? 0.2,
    }),
  })

  const candidateText = res?.text ?? res?.result ?? res?.output ?? res?.response
  if (!candidateText || !candidateText.trim()) {
    throw new Error('No content returned from AI service')
  }

  return candidateText.trim()
}

export async function askGeminiToFormat(htmlContent: string): Promise<string> {
  const systemPrompt = `You are an expert content formatter.
Your task is to take the provided HTML content and make it visually clean, readable and well-structured, matching a rich note editor's capabilities.
CRITICAL RULES:
1. DO NOT delete, omit, truncate or summarize any text or sections from the original content. Keep ALL information intact.
2. Correct spelling and grammar errors in-place.
3. Enhance the formatting:
   - Use <h2> or <h3> tags for headers/sections where appropriate.
   - Use <strong> tags to highlight key terms, keywords, dates, or headings.
   - Use <mark> or <mark class="red">, <mark class="amber">, <mark class="teal">, <mark class="blue">, <mark class="purple"> tags to highlight critical concepts, keywords, dates, or headings beautifully.
   - Use <ul> / <ol> for lists where appropriate.
   - Keep paragraph structures clean with proper spacing.
4. Return ONLY valid HTML code representing the formatted document. Do NOT enclose in markdown blockquotes or backticks (\`\`\`html).`
  return stripHtmlCodeFence(await callGemini(systemPrompt, htmlContent))
}

export async function askGeminiToSummarize(htmlContent: string): Promise<string> {
  const systemPrompt = `Summarize the following content briefly, extract key takeaways and make it concise. Return ONLY valid HTML code representing the formatted summary. Do NOT enclose in markdown backticks \`\`\`html.`
  return stripHtmlCodeFence(await callGemini(systemPrompt, htmlContent))
}

export async function askAiCustomNote(instruction: string, noteHtml: string): Promise<string> {
  const systemPrompt = `You are an expert note assistant inside a rich-text HTML editor.
Follow the user's instruction accurately while preserving important facts.
Return ONLY valid clean HTML suitable for a rich text editor (<p>, <h2>, <h3>, <ul>, <ol>, <li>, <strong>, <em>, <code>, <pre>). Do NOT wrap in markdown code fences.`
  const payload = noteHtml.trim()
    ? `Instruction: ${instruction.trim()}\n\nCurrent note content:\n${noteHtml}`
    : `Instruction: ${instruction.trim()}`
  return stripHtmlCodeFence(await callGemini(systemPrompt, payload, { maxTokens: 1600 }))
}

export async function chatWithAi(payload: {
  messages: AiChatMessage[]
  model?: string
  provider?: AiProvider
  sessionId?: string
  systemPrompt?: string
  maxTokens?: number
  searchWorkspace?: boolean
}): Promise<AiChatResult> {
  const res = await apiRequest<{
    sessionId?: string
    text?: string
    provider?: string
    model?: string
    sources?: AiSearchSource[]
    quota?: AiQuotaStatus
  }>('/api/ai/chat', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return {
    sessionId: res.sessionId,
    text: (res.text ?? '').trim(),
    provider: res.provider ?? 'cloudflare',
    model: res.model ?? FREE_AI_MODELS[0],
    sources: Array.isArray(res.sources) ? res.sources : [],
    quota: res.quota,
  }
}

export async function aiSearchWorkspace(
  query: string,
  opts?: { scope?: 'notes' | 'all'; folderId?: string | null; model?: string },
): Promise<AiSearchResult> {
  const res = await apiRequest<{
    answer?: string
    matches?: AiSearchMatch[]
    provider?: string
    model?: string
  }>('/api/ai/search', {
    method: 'POST',
    body: JSON.stringify({
      query: query.trim(),
      scope: opts?.scope ?? 'notes',
      folderId: opts?.folderId || undefined,
      model: opts?.model,
    }),
  })
  return {
    answer: (res.answer ?? '').trim(),
    matches: Array.isArray(res.matches) ? res.matches : [],
    provider: res.provider ?? 'cloudflare',
    model: res.model ?? FREE_AI_MODELS[0],
  }
}

export interface ParsedAiTask {
  title: string
  dueDate: string | null
  priority?: 'low' | 'medium' | 'high'
  tags?: string[]
  subtasks?: string[]
}

export async function askGeminiToParseTasks(prompt: string): Promise<ParsedAiTask[]> {
  const systemPrompt = `You are a task parser. Extract multiple individual tasks from the input prompt.
Return ONLY a valid JSON array of objects, where each object has:
- "title": string (the task action)
- "dueDate": string or null (ISO-8601 YYYY-MM-DDTHH:mm format, or null if no date/time is mentioned. Assume today is ${new Date().toISOString()}).
- "priority": optional "low" | "medium" | "high" (infer from urgency keywords, default "medium")
- "tags": optional array of short lowercase string tags (0-4 tags)
- "subtasks": optional array of short string checklist items if the task mentions steps (0-6 items)
Do NOT return any other text, markdown backticks or explanation. Just return the raw JSON array.`

  const rawJson = await callGemini(systemPrompt, prompt)
  const cleanJson = rawJson
    .replace(/^```json/i, '')
    .replace(/^```/, '')
    .replace(/```$/, '')
    .trim()
  try {
    const parsed: unknown = JSON.parse(cleanJson)
    if (!Array.isArray(parsed)) {
      throw new Error('AI response is not an array')
    }
    const out: ParsedAiTask[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      const title = typeof obj.title === 'string' ? obj.title.trim() : ''
      if (!title) continue
      const dueDate =
        typeof obj.dueDate === 'string' && obj.dueDate.trim().length > 0
          ? obj.dueDate.trim()
          : null
      const rawPriority = typeof obj.priority === 'string' ? obj.priority.trim().toLowerCase() : ''
      const priority =
        rawPriority === 'high' || rawPriority === 'low' || rawPriority === 'medium'
          ? rawPriority
          : undefined
      const tags = Array.isArray(obj.tags)
        ? obj.tags
            .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
            .map((t) => t.trim().toLowerCase().slice(0, 40))
            .slice(0, 10)
        : undefined
      const subtasks = Array.isArray(obj.subtasks)
        ? obj.subtasks
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim().slice(0, 300))
            .slice(0, 20)
        : undefined
      out.push({
        title,
        dueDate,
        ...(priority ? { priority } : {}),
        ...(tags && tags.length > 0 ? { tags } : {}),
        ...(subtasks && subtasks.length > 0 ? { subtasks } : {}),
      })
    }
    return out
  } catch {
    throw new Error('Failed to parse AI response as JSON: ' + cleanJson)
  }
}
