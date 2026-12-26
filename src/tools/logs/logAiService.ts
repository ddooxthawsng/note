import { callGemini, type AiProvider } from '@/shared/utils/ai'
import {
  LOG_ANALYZER_SYSTEM_PROMPT,
  parseAiDiagnosisResponse,
} from './logPromptBuilder'
import { redactSensitiveLogText } from './logRedactor'
import type { AiLogDiagnosis } from './types'

const RECENT_STORAGE_PREFIX = 'tool_logs_recent_analyses_v1:'
const MAX_RECENT_ITEMS = 15
const MAX_RECENT_BYTES = 200 * 1024

export interface FollowUpMessage {
  role: 'user' | 'assistant'
  content: string
}

export async function analyzeLogsWithAi(params: {
  promptText: string
  redactedCount: number
  sourceLabel: string
  provider?: AiProvider
  model?: string
}): Promise<AiLogDiagnosis> {
  const provider = params.provider ?? 'cloudflare'
  const model = params.model ?? '@cf/meta/llama-3.1-8b-instruct-fast'
  const raw = await callGemini(LOG_ANALYZER_SYSTEM_PROMPT, params.promptText, {
    provider,
    model,
    maxTokens: 1800,
    temperature: 0.15,
  })
  return parseAiDiagnosisResponse(raw, {
    provider,
    model,
    sourceLabel: params.sourceLabel,
    redactedCount: params.redactedCount,
  })
}

export async function askLogFollowUp(params: {
  diagnosis: AiLogDiagnosis
  redactedContext: string
  history: FollowUpMessage[]
  question: string
  provider?: AiProvider
  model?: string
}): Promise<string> {
  const safeQuestion = redactSensitiveLogText(params.question).redactedText
  const systemPrompt = `Bạn là Senior SRE tiếp tục hỗ trợ điều tra sự cố dựa trên chẩn đoán trước đó và trích đoạn log đã ẩn secret. Trả lời bằng tiếng Việt súc tích, thực chiến.`
  const historyBlock = params.history
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'User' : 'AI'}: ${m.content}`)
    .join('\n\n')
  const userContent = [
    `## CHẨN ĐOÁN HIỆN TẠI\n[${params.diagnosis.severity.toUpperCase()}] ${params.diagnosis.title}\nRoot cause: ${params.diagnosis.rootCause}`,
    `## NGỮ CẢNH LOG (đã ẩn secret)\n${params.redactedContext.slice(0, 8000)}`,
    historyBlock ? `## HỘI THOẠI TRƯỚC ĐÓ\n${historyBlock}` : '',
    `## CÂU HỎI TIẾP THEO\n${safeQuestion}`,
  ]
    .filter(Boolean)
    .join('\n\n')

  return callGemini(systemPrompt, userContent, {
    provider: params.provider,
    model: params.model,
    maxTokens: 1200,
    temperature: 0.2,
  })
}

function getStorageKey(uid?: string | null): string {
  return `${RECENT_STORAGE_PREFIX}${(uid || 'anon').trim()}`
}

export function loadRecentLogAnalyses(uid?: string | null): AiLogDiagnosis[] {
  if (typeof globalThis.localStorage === 'undefined') return []
  try {
    const raw = globalThis.localStorage.getItem(getStorageKey(uid))
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((x): x is AiLogDiagnosis => Boolean(x && typeof x === 'object' && typeof (x as AiLogDiagnosis).id === 'string'))
      .slice(0, MAX_RECENT_ITEMS)
  } catch {
    return []
  }
}

export function saveRecentLogAnalysis(
  uid: string | null | undefined,
  item: AiLogDiagnosis,
): AiLogDiagnosis[] {
  const existing = loadRecentLogAnalyses(uid)
  const sanitizedItem: AiLogDiagnosis = {
    ...item,
    rootCause: redactSensitiveLogText(item.rootCause).redactedText.slice(0, 2000),
    evidence: item.evidence.map((e) => redactSensitiveLogText(e).redactedText.slice(0, 400)),
    ...(item.rawMarkdown
      ? { rawMarkdown: redactSensitiveLogText(item.rawMarkdown).redactedText.slice(0, 4000) }
      : {}),
  }
  const next = [sanitizedItem, ...existing.filter((e) => e.id !== item.id)].slice(0, MAX_RECENT_ITEMS)
  while (next.length > 1 && JSON.stringify(next).length > MAX_RECENT_BYTES) {
    next.pop()
  }
  if (typeof globalThis.localStorage !== 'undefined') {
    try {
      globalThis.localStorage.setItem(getStorageKey(uid), JSON.stringify(next))
    } catch {
      // ignore quota / private mode
    }
  }
  return next
}
