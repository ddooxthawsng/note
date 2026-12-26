import { escapeHtml } from '../../shared/utils/format.ts'
import { isFrameworkStackLine } from './logParser.ts'
import { redactSensitiveLogText } from './logRedactor.ts'
import type {
  AiLogDiagnosis,
  ErrorCluster,
  LogEntry,
  LogSourceMeta,
  RedactionResult,
} from './types.ts'

export const MAX_AI_LOG_CONTEXT_CHARS = 14_000

export const LOG_ANALYZER_SYSTEM_PROMPT = `Bạn là Senior SRE / Java Spring Boot / Oracle / Kubernetes Debugger.
Nhiệm vụ: Phân tích K8s pod logs, Warning events và stack trace đã được ẩn secret, xác định đúng ROOT CAUSE sâu nhất (không dừng ở wrapper exception như NestedServletException).
Trả lời bằng TIẾNG VIỆT rõ ràng, súc tích, thực chiến.
BẮT BUỘC trả về JSON hợp lệ theo schema sau (không kèm lời mở đầu ngoài JSON):
{
  "severity": "critical" | "high" | "medium" | "low",
  "category": "OOM" | "Database/Oracle" | "Network/Timeout" | "Auth/Config" | "NullPointer/Bug" | "Kubernetes/Probe" | "Dependency" | "Other",
  "title": "Tiêu đề ngắn gọn <= 90 ký tự",
  "rootCause": "Giải thích rõ nguyên nhân gốc và cơ chế gây lỗi",
  "evidence": ["Bằng chứng cụ thể từ dòng log / mã ORA / K8s event / file:line"],
  "fixSteps": ["Bước khắc phục cụ thể, ưu tiên từ xử lý nhanh đến sửa triệt để"],
  "verifyCommands": ["Lệnh kubectl / curl / SQL kiểm chứng sau khi sửa"],
  "codePatch": "Gợi ý đoạn code hoặc config YAML sửa (rỗng nếu không cần)"
}`

function compressEntryForAi(entry: LogEntry, appPackagePrefixes: string[] = []): string {
  const header = [
    `[L${entry.lineStart}${entry.timestamp ? ` ${entry.timestamp}` : ''}]`,
    entry.level,
    entry.logger ? `(${entry.logger})` : '',
    entry.message,
  ]
    .filter(Boolean)
    .join(' ')

  if (entry.stackLines.length === 0) return header
  const kept: string[] = []
  let folded = 0
  for (const line of entry.stackLines) {
    if (isFrameworkStackLine(line, appPackagePrefixes)) {
      folded += 1
      continue
    }
    if (folded > 0) {
      kept.push(`  ... (${folded} framework frames folded)`)
      folded = 0
    }
    kept.push(line)
    if (kept.length >= 24) {
      kept.push('  ... (stack truncated)')
      break
    }
  }
  if (folded > 0) kept.push(`  ... (${folded} framework frames folded)`)
  return `${header}\n${kept.join('\n')}`
}

export function buildAiLogContextPayload(params: {
  entries: LogEntry[]
  clusters: ErrorCluster[]
  focusClusterFingerprint?: string | null
  focusEntryId?: number | null
  sourceMeta?: LogSourceMeta
  userQuestion?: string
  appPackagePrefixes?: string[]
}): {
  promptText: string
  redaction: RedactionResult
  includedClusters: number
  includedContextLines: number
} {
  const {
    entries,
    clusters,
    focusClusterFingerprint,
    focusEntryId,
    sourceMeta,
    userQuestion,
    appPackagePrefixes = [],
  } = params

  const sections: string[] = []

  // 1. Metadata & K8s Warning Events
  if (sourceMeta) {
    const metaLines: string[] = [`Nguồn log: ${sourceMeta.label} (${sourceMeta.mode})`]
    if (sourceMeta.namespace) metaLines.push(`Namespace: ${sourceMeta.namespace}`)
    if (sourceMeta.pod) metaLines.push(`Pod: ${sourceMeta.pod}`)
    if (sourceMeta.container) metaLines.push(`Container: ${sourceMeta.container}`)
    if (sourceMeta.image) metaLines.push(`Image: ${sourceMeta.image}`)
    if (sourceMeta.podStatus) metaLines.push(`Status: ${sourceMeta.podStatus}`)
    if (typeof sourceMeta.restarts === 'number') metaLines.push(`Restarts: ${sourceMeta.restarts}`)
    if (sourceMeta.lastTerminationReason) {
      metaLines.push(`LastTerminationReason: ${sourceMeta.lastTerminationReason}`)
    }
    if (sourceMeta.events && sourceMeta.events.length > 0) {
      const importantEvents = sourceMeta.events
        .filter((e) => e.type === 'Warning' || /OOM|BackOff|Unhealthy|Failed|Killing/i.test(e.reason))
        .slice(0, 8)
      const listToShow = importantEvents.length > 0 ? importantEvents : sourceMeta.events.slice(0, 5)
      metaLines.push('K8s Events:')
      for (const ev of listToShow) {
        metaLines.push(`- [${ev.type}] ${ev.reason} (x${ev.count}): ${ev.message}`)
      }
    }
    sections.push(`## METADATA & K8S EVENTS\n${metaLines.join('\n')}`)
  }

  // 2. Top error clusters (or focused cluster)
  const targetClusters = focusClusterFingerprint
    ? clusters.filter((c) => c.fingerprint === focusClusterFingerprint)
    : clusters.slice(0, 5)
  if (targetClusters.length > 0) {
    const clusterLines: string[] = []
    for (let i = 0; i < targetClusters.length; i += 1) {
      const c = targetClusters[i]
      const sampleEntry = entries.find((e) => e.id === c.sampleEntryId)
      clusterLines.push(
        `### Cluster #${i + 1}: [${c.level}] x${c.count} — ${c.title}`,
      )
      if (c.oraCodes.length > 0) clusterLines.push(`Mã Oracle: ${c.oraCodes.join(', ')}`)
      if (c.httpStatuses.length > 0) clusterLines.push(`HTTP: ${c.httpStatuses.join(', ')}`)
      if (c.topAppFrame) clusterLines.push(`Vị trí app frame: ${c.topAppFrame}`)
      if (sampleEntry && sampleEntry.exceptionChain.length > 0) {
        clusterLines.push(`Chuỗi exception: ${sampleEntry.exceptionChain.join(' -> ')}`)
      }
      clusterLines.push(
        sampleEntry ? compressEntryForAi(sampleEntry, appPackagePrefixes) : c.sampleRaw.slice(0, 1200),
      )
    }
    sections.push(`## TOP ERROR CLUSTERS\n${clusterLines.join('\n\n')}`)
  }

  // 3. ±10 surrounding context lines around focused entry / primary error
  let anchorIdx = -1
  if (focusEntryId != null) {
    anchorIdx = entries.findIndex((e) => e.id === focusEntryId)
  }
  if (anchorIdx < 0 && targetClusters.length > 0) {
    anchorIdx = entries.findIndex((e) => e.id === targetClusters[0].sampleEntryId)
  }
  if (anchorIdx < 0) {
    anchorIdx = entries.findIndex((e) => e.level === 'FATAL' || e.level === 'ERROR')
  }

  let includedContextLines = 0
  if (anchorIdx >= 0) {
    const start = Math.max(0, anchorIdx - 10)
    const end = Math.min(entries.length, anchorIdx + 11)
    const ctxEntries = entries.slice(start, end)
    includedContextLines = ctxEntries.length
    const ctxText = ctxEntries
      .map((e) => compressEntryForAi(e, appPackagePrefixes).slice(0, 600))
      .join('\n')
    sections.push(`## SURROUNDING CONTEXT (±10 entries)\n${ctxText}`)
  } else if (entries.length > 0) {
    const tailEntries = entries.slice(-30)
    includedContextLines = tailEntries.length
    const ctxText = tailEntries
      .map((e) => compressEntryForAi(e, appPackagePrefixes).slice(0, 400))
      .join('\n')
    sections.push(`## RECENT LOG TAIL\n${ctxText}`)
  }

  // 4. User focus question
  if (userQuestion && userQuestion.trim()) {
    sections.push(`## CÂU HỎI TRỌNG TÂM\n${userQuestion.trim()}`)
  }

  const rawJoined = sections.join('\n\n')
  const redaction = redactSensitiveLogText(rawJoined)
  let promptText = redaction.redactedText
  if (promptText.length > MAX_AI_LOG_CONTEXT_CHARS) {
    promptText = `${promptText.slice(0, MAX_AI_LOG_CONTEXT_CHARS - 80)}\n\n... [Đã rút gọn để đảm bảo giới hạn ${MAX_AI_LOG_CONTEXT_CHARS} ký tự gửi AI]`
  }

  return {
    promptText,
    redaction,
    includedClusters: targetClusters.length,
    includedContextLines,
  }
}

function normalizeSeverity(raw: unknown): AiLogDiagnosis['severity'] {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (s === 'critical' || s === 'high' || s === 'medium' || s === 'low') return s
  return 'medium'
}

function toStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
    .filter(Boolean)
}

export function parseAiDiagnosisResponse(
  rawText: string,
  meta: { model: string; provider: string; sourceLabel: string; redactedCount: number },
): AiLogDiagnosis {
  const cleaned = String(rawText || '').trim()
  const id = `diag_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const base = {
    id,
    createdAt: Date.now(),
    model: meta.model,
    provider: meta.provider,
    sourceLabel: meta.sourceLabel,
    redactedCount: meta.redactedCount,
  }

  // Try extracting fenced JSON or raw JSON object
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenceMatch ? fenceMatch[1].trim() : cleaned
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>
      if (parsed && typeof parsed === 'object' && (parsed.rootCause || parsed.title)) {
        return {
          ...base,
          severity: normalizeSeverity(parsed.severity),
          category:
            typeof parsed.category === 'string' && parsed.category.trim()
              ? parsed.category.trim()
              : 'Other',
          title:
            typeof parsed.title === 'string' && parsed.title.trim()
              ? parsed.title.trim().slice(0, 120)
              : 'Chẩn đoán lỗi K8s / Log',
          rootCause:
            typeof parsed.rootCause === 'string' ? parsed.rootCause.trim() : 'Không xác định.',
          evidence: toStringArray(parsed.evidence),
          fixSteps: toStringArray(parsed.fixSteps),
          verifyCommands: toStringArray(parsed.verifyCommands),
          ...(typeof parsed.codePatch === 'string' && parsed.codePatch.trim()
            ? { codePatch: parsed.codePatch.trim() }
            : {}),
        }
      }
    } catch {
      // Fallback to markdown display below
    }
  }

  return {
    ...base,
    severity: 'medium',
    category: 'Other',
    title: 'Phân tích AI (Markdown)',
    rootCause: cleaned.slice(0, 400) || 'AI không trả về nội dung.',
    evidence: [],
    fixSteps: [],
    verifyCommands: [],
    rawMarkdown: cleaned,
  }
}

export function formatDiagnosisToNoteHtml(
  diagnosis: AiLogDiagnosis,
  sourceMeta?: LogSourceMeta,
  redactedSample?: string,
): string {
  const parts: string[] = []
  parts.push(`<h2>[${escapeHtml(diagnosis.severity.toUpperCase())}] ${escapeHtml(diagnosis.title)}</h2>`)
  const metaItems: string[] = [
    `<strong>Phân loại:</strong> ${escapeHtml(diagnosis.category)}`,
    `<strong>Model:</strong> ${escapeHtml(diagnosis.provider)} / ${escapeHtml(diagnosis.model)}`,
    `<strong>Thời gian:</strong> ${escapeHtml(new Date(diagnosis.createdAt).toLocaleString('vi-VN'))}`,
  ]
  if (sourceMeta?.label) metaItems.push(`<strong>Nguồn:</strong> ${escapeHtml(sourceMeta.label)}`)
  if (sourceMeta?.namespace) metaItems.push(`<strong>Namespace:</strong> ${escapeHtml(sourceMeta.namespace)}`)
  if (sourceMeta?.pod) metaItems.push(`<strong>Pod:</strong> ${escapeHtml(sourceMeta.pod)}`)
  if (sourceMeta?.container) metaItems.push(`<strong>Container:</strong> ${escapeHtml(sourceMeta.container)}`)
  if (diagnosis.redactedCount > 0) {
    metaItems.push(`<strong>Bảo mật:</strong> Đã ẩn ${diagnosis.redactedCount} secret`)
  }
  parts.push(`<p>${metaItems.join(' · ')}</p>`)

  if (diagnosis.rawMarkdown) {
    parts.push(`<h3>Nội dung phân tích</h3><pre><code>${escapeHtml(diagnosis.rawMarkdown)}</code></pre>`)
  } else {
    parts.push(`<h3>Nguyên nhân gốc (Root Cause)</h3><p>${escapeHtml(diagnosis.rootCause)}</p>`)
    if (diagnosis.evidence.length > 0) {
      parts.push(
        `<h3>Bằng chứng</h3><ul>${diagnosis.evidence.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>`,
      )
    }
    if (diagnosis.fixSteps.length > 0) {
      parts.push(
        `<h3>Các bước khắc phục</h3><ol>${diagnosis.fixSteps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>`,
      )
    }
    if (diagnosis.verifyCommands.length > 0) {
      parts.push(
        `<h3>Lệnh kiểm chứng</h3><pre><code>${escapeHtml(diagnosis.verifyCommands.join('\n'))}</code></pre>`,
      )
    }
    if (diagnosis.codePatch) {
      parts.push(`<h3>Gợi ý patch / config</h3><pre><code>${escapeHtml(diagnosis.codePatch)}</code></pre>`)
    }
  }

  if (redactedSample && redactedSample.trim()) {
    parts.push(
      `<h3>Trích đoạn log (đã ẩn secret)</h3><pre><code>${escapeHtml(redactedSample.slice(0, 4000))}</code></pre>`,
    )
  }
  return parts.join('\n')
}

export function formatDiagnosisToJiraMarkdown(
  diagnosis: AiLogDiagnosis,
  sourceMeta?: LogSourceMeta,
  redactedSample?: string,
): string {
  const lines: string[] = []
  lines.push(`### [${diagnosis.severity.toUpperCase()}] ${diagnosis.title}`)
  lines.push(`- **Loại lỗi:** ${diagnosis.category}`)
  if (sourceMeta?.pod) {
    lines.push(
      `- **Pod:** \`${sourceMeta.namespace || 'default'}/${sourceMeta.pod}\`${sourceMeta.container ? ` (container: \`${sourceMeta.container}\`)` : ''}`,
    )
  } else if (sourceMeta?.label) {
    lines.push(`- **Nguồn:** ${sourceMeta.label}`)
  }
  lines.push(`- **AI:** ${diagnosis.provider} / \`${diagnosis.model}\``)

  if (diagnosis.rawMarkdown) {
    lines.push('', diagnosis.rawMarkdown)
  } else {
    lines.push('', '**Nguyên nhân gốc:**', diagnosis.rootCause)
    if (diagnosis.evidence.length > 0) {
      lines.push('', '**Bằng chứng:**', ...diagnosis.evidence.map((e) => `- ${e}`))
    }
    if (diagnosis.fixSteps.length > 0) {
      lines.push('', '**Hướng khắc phục:**', ...diagnosis.fixSteps.map((s, i) => `${i + 1}. ${s}`))
    }
    if (diagnosis.verifyCommands.length > 0) {
      lines.push('', '**Lệnh kiểm chứng:**', '```bash', ...diagnosis.verifyCommands, '```')
    }
    if (diagnosis.codePatch) {
      lines.push('', '**Gợi ý patch / config:**', '```', diagnosis.codePatch, '```')
    }
  }

  if (redactedSample && redactedSample.trim()) {
    lines.push('', '**Trích đoạn log (đã ẩn secret):**', '```text', redactedSample.slice(0, 2000), '```')
  }
  return lines.join('\n')
}
