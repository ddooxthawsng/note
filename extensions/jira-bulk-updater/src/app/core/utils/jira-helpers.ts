import {
  BudgetRuleConfig,
  DescriptionRuleConfig,
  DpmSearchFilterPayload,
  DuplicateTitleRuleConfig,
  ExtractedJqlResult,
  JiraFieldMeta,
  JiraIssueRaw,
  PlannedIssueUpdate,
  TimeSpentOperator
} from '../models/jira.models';

/**
 * Extracts either a JQL query or a Jira saved filter ID from a full Jira URL
 * or raw JQL text.
 */
export function extractJqlOrFilter(input: string): ExtractedJqlResult {
  const trimmed = input.trim();
  if (!trimmed) {
    return { kind: 'empty', value: '' };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const jqlParam = url.searchParams.get('jql');
      if (jqlParam && jqlParam.trim()) {
        return { kind: 'jql', value: jqlParam.trim() };
      }

      const filterParam = url.searchParams.get('filter');
      if (filterParam && filterParam.trim()) {
        return { kind: 'filter', value: filterParam.trim() };
      }

      const pathMatch = url.pathname.match(/\/issues\/?\?filter=(\d+)/i);
      if (pathMatch?.[1]) {
        return { kind: 'filter', value: pathMatch[1] };
      }

      return { kind: 'empty', value: '' };
    } catch {
      return { kind: 'jql', value: trimmed };
    }
  }

  const filterOnlyMatch = trimmed.match(/^filter\s*=\s*(\d+)$/i);
  if (filterOnlyMatch?.[1]) {
    return { kind: 'filter', value: filterOnlyMatch[1] };
  }

  return { kind: 'jql', value: trimmed };
}

/**
 * Parses a numeric value entered with either comma or dot decimal separator
 * (e.g. "0,38" -> 0.38, "0.4" -> 0.4). Rejects malformed multi-separator strings.
 */
export function parseLocaleNumber(input: unknown): number | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : null;
  }

  if (typeof input !== 'string') {
    return null;
  }

  let cleaned = input.trim().replace(/\s+/g, '');
  if (!cleaned) {
    return null;
  }

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (hasComma && hasDot) {
    // Disambiguate grouping vs decimal based on whichever separator appears last.
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      cleaned = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = cleaned.split(',');
    if (parts.length > 2) {
      return null;
    }
    cleaned = cleaned.replace(',', '.');
  } else if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length > 2) {
      return null;
    }
  }

  if (!/^[+-]?\d+(\.\d+)?$/.test(cleaned)) {
    return null;
  }

  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function numbersEqual(a: number, b: number, epsilon = 1e-6): boolean {
  return Math.abs(a - b) <= epsilon;
}

export function extractRawFieldText(rawValue: unknown): string {
  if (rawValue === null || rawValue === undefined) {
    return '';
  }

  if (typeof rawValue === 'number' || typeof rawValue === 'string' || typeof rawValue === 'boolean') {
    return String(rawValue);
  }

  if (typeof rawValue === 'object') {
    const record = rawValue as Record<string, unknown>;
    if (typeof record['value'] === 'string') {
      return record['value'];
    }
    if (typeof record['name'] === 'string') {
      return record['name'];
    }
  }

  return '';
}

export function formatDisplayValue(rawValue: unknown): string {
  const text = extractRawFieldText(rawValue).trim();
  return text ? text : '—';
}

export function matchesNumericOrStringValue(rawValue: unknown, expectedInput: string): boolean {
  const expectedTrimmed = expectedInput.trim();
  if (!expectedTrimmed) {
    return rawValue === null || rawValue === undefined || extractRawFieldText(rawValue).trim() === '';
  }

  const rawText = extractRawFieldText(rawValue).trim();
  if (!rawText) {
    return false;
  }

  const expectedNum = parseLocaleNumber(expectedTrimmed);
  const rawNum = parseLocaleNumber(rawText);
  if (expectedNum !== null && rawNum !== null) {
    return numbersEqual(rawNum, expectedNum);
  }

  return rawText.toLowerCase() === expectedTrimmed.toLowerCase();
}

/**
 * Serializes a target field value into the JSON shape expected by Jira REST API v2
 * based on field metadata schema and any existing field value shape.
 */
export function serializeFieldValue(
  targetInput: string,
  fieldMeta: JiraFieldMeta | undefined,
  existingRawValue: unknown
): unknown {
  const trimmed = targetInput.trim();
  const schemaType = fieldMeta?.schema?.type?.toLowerCase();
  const schemaCustom = fieldMeta?.schema?.custom?.toLowerCase() ?? '';

  const looksNumericSchema =
    schemaType === 'number' ||
    schemaCustom.includes('float') ||
    schemaCustom.includes('number');

  if (looksNumericSchema || typeof existingRawValue === 'number') {
    const parsed = parseLocaleNumber(trimmed);
    if (parsed !== null) {
      return parsed;
    }
  }

  if (
    schemaType === 'option' ||
    (existingRawValue !== null &&
      typeof existingRawValue === 'object' &&
      'value' in (existingRawValue as Record<string, unknown>))
  ) {
    return { value: trimmed };
  }

  if (schemaType === 'string' || typeof existingRawValue === 'string') {
    return trimmed;
  }

  // Fallback when fieldMeta is missing: preserve decimal number if target parses cleanly.
  const fallbackNum = parseLocaleNumber(trimmed);
  return fallbackNum !== null ? fallbackNum : trimmed;
}

export function matchesTimeSpent(
  timespentSeconds: number | null | undefined,
  operator: TimeSpentOperator,
  targetHours: number
): boolean {
  if (operator === 'any') {
    return true;
  }

  if (typeof timespentSeconds !== 'number' || !Number.isFinite(timespentSeconds)) {
    return false;
  }

  if (!Number.isFinite(targetHours) || targetHours < 0) {
    return false;
  }

  const targetSeconds = Math.round(targetHours * 3600);
  switch (operator) {
    case 'eq':
      return Math.abs(timespentSeconds - targetSeconds) <= 1;
    case 'gte':
      return timespentSeconds >= targetSeconds;
    case 'lte':
      return timespentSeconds <= targetSeconds;
  }
}

export function formatDurationSeconds(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return '0h';
  }

  const hours = seconds / 3600;
  if (Math.abs(hours - Math.round(hours)) < 1e-6) {
    return `${Math.round(hours)}h`;
  }

  return `${Number(hours.toFixed(2))}h`;
}

export function getEditMetaGroupKey(issue: JiraIssueRaw): string {
  const projectKey = issue.fields.project?.key ?? 'UNKNOWN_PROJECT';
  const issuetypeName = issue.fields.issuetype?.name ?? 'UNKNOWN_TYPE';
  const statusName = issue.fields.status?.name ?? 'UNKNOWN_STATUS';
  return `${projectKey}::${issuetypeName}::${statusName}`;
}

/**
 * Picks the most likely Budget custom field ID by inspecting field names,
 * schema types, and matching values inside the fetched issues.
 */
export function detectBestBudgetField(
  fields: readonly JiraFieldMeta[],
  issues: readonly JiraIssueRaw[],
  expectedValue = '0,38'
): string {
  const candidates = fields.filter((f) => {
    const schemaType = f.schema?.type?.toLowerCase();
    return (
      f.custom &&
      (schemaType === 'number' ||
        schemaType === 'string' ||
        schemaType === 'option' ||
        f.name.toLowerCase().includes('budget'))
    );
  });

  if (candidates.length === 0) {
    return '';
  }

  let bestId = '';
  let bestScore = -1;

  for (const field of candidates) {
    let score = 0;
    const lowerName = field.name.trim().toLowerCase();
    if (lowerName === 'budget') {
      score += 100;
    } else if (lowerName.includes('budget')) {
      score += 60;
    } else if (lowerName.includes('ngân sách') || lowerName.includes('man-day') || lowerName.includes('effort')) {
      score += 25;
    }

    if (field.schema?.type?.toLowerCase() === 'number') {
      score += 15;
    }

    let matchCount = 0;
    let nonEmptyCount = 0;
    for (const issue of issues) {
      const raw = issue.fields[field.id];
      if (raw !== null && raw !== undefined && extractRawFieldText(raw).trim() !== '') {
        nonEmptyCount++;
      }
      if (matchesNumericOrStringValue(raw, expectedValue)) {
        matchCount++;
      }
    }

    score += Math.min(matchCount, 20) * 10;
    score += Math.min(nonEmptyCount, 10);

    if (score > bestScore) {
      bestScore = score;
      bestId = field.id;
    }
  }

  return bestId;
}

export function parsePoolItems(poolText: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const rawLine of poolText.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/\s+/g, ' ');
    if (!line) {
      continue;
    }
    const key = line.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(line);
    }
  }

  return result;
}

export function normalizeSummaryKey(summary: string): string {
  return summary.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Separates consecutive leading bracketed tags such as "[DEV] [Key]" from the rest
 * of the issue summary so prefix conventions can be preserved cleanly.
 */
export function extractLeadingBracketTags(summary: string): { tags: string; body: string } {
  const trimmed = summary.trim();
  const match = trimmed.match(/^((?:\[[^\]]+\]\s*)+)(.*)$/);
  if (!match) {
    return { tags: '', body: trimmed };
  }

  return {
    tags: match[1].trim().replace(/\s+/g, ' '),
    body: match[2].trim()
  };
}

export function formatGeneratedSummary(
  issue: { key: string; summary: string },
  poolItem: string,
  config: Pick<DuplicateTitleRuleConfig, 'formatMode' | 'middlePrefix' | 'customTemplate'>
): string {
  const cleanPoolItem = poolItem.trim();
  const cleanMiddle = config.middlePrefix.trim();
  const { tags } = extractLeadingBracketTags(issue.summary);

  switch (config.formatMode) {
    case 'preserve_leading_tags': {
      const segments = [tags, cleanMiddle, cleanPoolItem].filter((s) => s.length > 0);
      return segments.join(' ');
    }
    case 'append_to_original': {
      const base = issue.summary.trim();
      const suffix = [cleanMiddle, cleanPoolItem].filter((s) => s.length > 0).join(' ');
      return base ? `${base} - ${suffix}` : suffix;
    }
    case 'replace_all': {
      return [cleanMiddle, cleanPoolItem].filter((s) => s.length > 0).join(' ');
    }
    case 'custom_template': {
      const template = config.customTemplate.trim() || '{tags} {item}';
      return template
        .replace(/\{tags\}/g, tags)
        .replace(/\{item\}/g, cleanPoolItem)
        .replace(/\{old\}/g, issue.summary.trim())
        .replace(/\{key\}/g, issue.key)
        .replace(/\s+/g, ' ')
        .trim();
    }
  }
}

export function shuffleArray<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const temp = copy[i];
    copy[i] = copy[j];
    copy[j] = temp;
  }
  return copy;
}

function makeUniqueSummary(candidate: string, usedNormalizedSummaries: Set<string>): string {
  const clean = candidate.trim().replace(/\s+/g, ' ');
  if (!usedNormalizedSummaries.has(normalizeSummaryKey(clean))) {
    return clean;
  }

  let suffix = 2;
  while (suffix < 10000) {
    const nextCandidate = `${clean} (${suffix})`;
    if (!usedNormalizedSummaries.has(normalizeSummaryKey(nextCandidate))) {
      return nextCandidate;
    }
    suffix++;
  }

  return `${clean} (${Date.now()})`;
}

const DEFAULT_DISABLED_DESCRIPTION_CONFIG: DescriptionRuleConfig = {
  enabled: false,
  mode: 'sync_sections',
  applyScope: 'all_issues',
  nameStrategy: 'action_and_feature',
  customNameTemplate: '{action} {feature}',
  findText: '',
  replaceText: '{mappedName}',
  fullTemplate: '',
  fallbackToTemplateIfEmpty: false
};

const WIKI_SECTION_HEADING_RE =
  /^\s*(?:h[1-6]\.\s*)?(?:\*{1,2})?\s*(?:Requirement|Scope|Technical\s+Solution|Output|Acceptance\s+Criteria|Trước\s+cập\s+nhật|Sau\s+cập\s+nhật)\s*(?:\*{1,2})?\s*:?\s*(?:\*{1,2})?\s*$/i;

const REQUIREMENT_LINE_RE =
  /^(\s*(?:h[1-6]\.\s*)?(?:\*{1,2}\s*)?Requirement\b(?:\s*\*{1,2})?\s*:?\s*(?:\*{1,2})?)(.*)$/i;

const CHUC_NANG_LINE_RE =
  /^(\s*(?:[*•\-]+\s*)?(?:\*{1,2})?Chức\s+năng(?:\*{1,2})?\s*:\s*(?:\*{1,2})?)(.*)$/i;

const TRUOC_CAP_NHAT_LINE_RE =
  /^(\s*(?:[*•\-]+\s*)?(?:\*{1,2})?Trước\s+cập\s+nhật(?:\*{1,2})?\s*:?\s*(?:\*{1,2})?)(.*)$/i;

const SAU_CAP_NHAT_LINE_RE =
  /^\s*(?:[*•\-]+\s*)?(?:\*{1,2})?Sau\s+cập\s+nhật(?:\*{1,2})?\s*:\s*(?:\*{1,2})?(.*)$/i;

export function normalizeDescriptionForCompare(text: string): string {
  return text.replace(/\r\n/g, '\n').trimEnd();
}

export function isHtmlDescription(text: string): boolean {
  return /<[a-zA-Z][^>]*>/.test(text);
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function unwrapJwtToken(raw: string | null | undefined): string {
  if (typeof raw !== 'string') {
    return '';
  }
  let trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'string') {
        trimmed = parsed.trim();
      }
    } catch {
      trimmed = trimmed.slice(1, -1).trim();
    }
  }
  if (/^Bearer\s+/i.test(trimmed)) {
    trimmed = trimmed.replace(/^Bearer\s+/i, '').trim();
  }
  return trimmed;
}

/**
 * Decodes the `exp` claim of a JWT token in milliseconds, or null if absent/invalid.
 */
export function extractJwtExpMs(token: string): number | null {
  const clean = unwrapJwtToken(token);
  const parts = clean.split('.');
  if (parts.length !== 3 || !parts[1]) {
    return null;
  }

  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (base64.length % 4)) % 4;
    const padded = base64 + '='.repeat(padLen);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const jsonText = new TextDecoder('utf-8').decode(bytes);
    const payload = JSON.parse(jsonText) as Record<string, unknown>;
    if (typeof payload['exp'] === 'number' && Number.isFinite(payload['exp'])) {
      return payload['exp'] * 1000;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Validates that a string looks like a non-expired JWT (3 segments, header starts
 * with `eyJ`, and `exp` is at least 5 seconds in the future when present).
 */
export function isJwtTokenUsable(
  token: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  const clean = unwrapJwtToken(token);
  if (!clean) {
    return false;
  }
  const parts = clean.split('.');
  if (parts.length !== 3 || !parts[0].startsWith('eyJ') || !parts[1] || !parts[2]) {
    return false;
  }

  const expMs = extractJwtExpMs(clean);
  if (expMs === null) {
    return true;
  }
  return expMs > nowMs + 5000;
}

function parseIntListParam(values: string[]): number[] {
  const result: number[] = [];
  for (const val of values) {
    for (const part of val.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) {
        continue;
      }
      const num = Number(trimmed);
      if (Number.isInteger(num) && num > 0) {
        result.push(num);
      }
    }
  }
  return Array.from(new Set(result));
}

function parseStringListParam(values: string[]): string[] {
  const result: string[] = [];
  for (const val of values) {
    for (const part of val.split(',')) {
      const trimmed = part.trim();
      if (trimmed) {
        result.push(trimmed);
      }
    }
  }
  return Array.from(new Set(result));
}

function createBaseDpmFilterPayload(): DpmSearchFilterPayload {
  return {
    keyword: null,
    projectIds: [],
    issueTypeIds: [],
    issueTypeLevels: [],
    statusCategories: [],
    statusIds: [],
    assigneeUsernames: [],
    assigneeCurrentUser: false,
    reporterUsernames: [],
    priorities: [],
    componentIds: [],
    fixVersionIds: [],
    sprintIds: [],
    epicIds: [],
    parentIds: [],
    noSprint: false,
    conditions: [],
    sortField: 'updated',
    sortOrder: 'desc',
    columns: [
      'key',
      'type',
      'summary',
      'status',
      'assignee',
      'priority',
      'start_date',
      'end_date',
      'budget',
      'sprint',
      'due',
      'updated'
    ],
    page: 1,
    size: 100
  };
}

/**
 * Parses a DPM Workhub URL (e.g. ?issueTypeIds=6&assigneeCurrentUser=true),
 * raw query string, or JSON filter body into the POST payload expected by
 * `/api/v1/vtit-workhub/issue-search/filter`.
 */
export function parseDpmFilterFromInput(input: string): DpmSearchFilterPayload {
  const base = createBaseDpmFilterPayload();
  const trimmed = input.trim();
  if (!trimmed) {
    return base;
  }

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<DpmSearchFilterPayload>;
      return {
        ...base,
        ...parsed,
        page: typeof parsed.page === 'number' && parsed.page >= 1 ? parsed.page : 1,
        size: typeof parsed.size === 'number' && parsed.size > 0 ? parsed.size : 100
      };
    } catch {
      return base;
    }
  }

  let params: URLSearchParams;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      params = new URL(trimmed).searchParams;
    } catch {
      return base;
    }
  } else {
    const queryPart = trimmed.includes('?') ? trimmed.slice(trimmed.indexOf('?') + 1) : trimmed;
    params = new URLSearchParams(queryPart);
  }

  const projectIds = parseIntListParam(params.getAll('projectIds'));
  const issueTypeIds = parseIntListParam(params.getAll('issueTypeIds'));
  const statusIds = parseIntListParam(params.getAll('statusIds'));
  const componentIds = parseIntListParam(params.getAll('componentIds'));
  const fixVersionIds = parseIntListParam(params.getAll('fixVersionIds'));
  const sprintIds = parseIntListParam(params.getAll('sprintIds'));
  const epicIds = parseIntListParam(params.getAll('epicIds'));
  const parentIds = parseIntListParam(params.getAll('parentIds'));

  const issueTypeLevels = parseStringListParam(params.getAll('issueTypeLevels'));
  const statusCategories = parseStringListParam(params.getAll('statusCategories'));
  const assigneeUsernames = parseStringListParam(params.getAll('assigneeUsernames'));
  const reporterUsernames = parseStringListParam(params.getAll('reporterUsernames'));
  const priorities = parseStringListParam(params.getAll('priorities'));

  const keyword = params.get('keyword')?.trim() || null;
  const sortField = params.get('sortField')?.trim() || base.sortField;
  const sortOrder = params.get('sortOrder')?.trim() || base.sortOrder;

  const assigneeCurrentUser = params.get('assigneeCurrentUser') === 'true';
  const noSprint = params.get('noSprint') === 'true';

  return {
    ...base,
    keyword,
    projectIds,
    issueTypeIds,
    issueTypeLevels,
    statusCategories,
    statusIds,
    assigneeUsernames,
    assigneeCurrentUser,
    reporterUsernames,
    priorities,
    componentIds,
    fixVersionIds,
    sprintIds,
    epicIds,
    parentIds,
    noSprint,
    sortField,
    sortOrder
  };
}

/**
 * Normalizes a DPM Workhub `issue-search/filter` item into the shared JiraIssueRaw shape.
 * Preserves `description: undefined` when omitted by the list API so on-demand detail
 * loading knows whether description has been fetched.
 */
export function mapDpmSearchItemToIssueRaw(item: Record<string, unknown>): JiraIssueRaw {
  const issueTypeObj =
    item['issueType'] && typeof item['issueType'] === 'object'
      ? (item['issueType'] as Record<string, unknown>)
      : null;
  const statusObj =
    item['status'] && typeof item['status'] === 'object'
      ? (item['status'] as Record<string, unknown>)
      : null;

  const timeSpentHours =
    typeof item['timeSpentHours'] === 'number' && Number.isFinite(item['timeSpentHours'])
      ? item['timeSpentHours']
      : null;

  const fields: JiraIssueRaw['fields'] = {
    summary: String(item['summary'] ?? ''),
    timespent: timeSpentHours !== null ? Math.round(timeSpentHours * 3600) : null,
    endDate: typeof item['endDate'] === 'string' ? item['endDate'] : null,
    status: {
      id: statusObj?.['id'] != null ? String(statusObj['id']) : undefined,
      name: String(statusObj?.['name'] ?? 'Unknown')
    },
    issuetype: {
      id: issueTypeObj?.['id'] != null ? String(issueTypeObj['id']) : undefined,
      name: String(issueTypeObj?.['name'] ?? 'Sub-task')
    },
    project: {
      id: item['projectId'] != null ? String(item['projectId']) : undefined,
      key: String(item['projectKey'] ?? ''),
      name: typeof item['projectName'] === 'string' ? item['projectName'] : undefined
    },
    'SYSTEM:BUDGET_MM': item['budgetMm'] ?? null
  };

  if ('description' in item && item['description'] !== undefined) {
    fields.description = item['description'] === null ? '' : String(item['description']);
  }

  const customFields = item['customFields'];
  if (customFields && typeof customFields === 'object') {
    for (const [key, value] of Object.entries(customFields as Record<string, unknown>)) {
      const normalizedKey = key.startsWith('CUSTOM:') || key.startsWith('SYSTEM:') ? key : `CUSTOM:${key}`;
      fields[normalizedKey] = value;
    }
  }

  return {
    id: String(item['id'] ?? ''),
    key: String(item['issueKey'] ?? ''),
    fields
  };
}

/**
 * Converts a generic fields payload map (used by buildUpdatePayload) into the
 * `{ fieldKey, value }[]` array expected by DPM Workhub `PUT /issues/{id}/update`.
 */
export function buildDpmUpdateValues(
  fieldsPayload: Record<string, unknown>
): Array<{ fieldKey: string; value: unknown }> {
  const values: Array<{ fieldKey: string; value: unknown }> = [];

  for (const [key, value] of Object.entries(fieldsPayload)) {
    if (key === 'summary') {
      values.push({ fieldKey: 'SYSTEM:SUMMARY', value });
    } else if (key === 'description') {
      const strVal = typeof value === 'string' ? value : '';
      values.push({ fieldKey: 'SYSTEM:DESCRIPTION', value: strVal.trim() ? strVal : null });
    } else {
      values.push({ fieldKey: key, value });
    }
  }

  return values;
}

function detectLineEnding(text: string): '\r\n' | '\n' {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function replaceLineContentPreservingBullet(line: string, mappedName: string): string {
  const bulletMatch = line.match(/^(\s*(?:\*+|[-•]+)\s+)(.*)$/);
  if (bulletMatch) {
    return `${bulletMatch[1]}${mappedName}`;
  }
  const indentMatch = line.match(/^(\s*)(.*)$/);
  const indent = indentMatch?.[1] ?? '';
  return `${indent}${mappedName}`;
}

function isAnySectionHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) {
    return false;
  }
  if (WIKI_SECTION_HEADING_RE.test(trimmed)) {
    return true;
  }
  if (/^h[1-6]\.\s+/i.test(trimmed)) {
    return true;
  }
  return /^\*[^*\s][^*]*:\*$/.test(trimmed);
}

/**
 * Extracts a concise task/feature name from an issue summary based on the configured
 * naming strategy and known feature pool items.
 */
export function extractMappedTaskName(
  effectiveSummary: string,
  issueKey: string,
  poolItems: readonly string[],
  config: Pick<DescriptionRuleConfig, 'nameStrategy' | 'customNameTemplate'>
): string {
  const { tags, body } = extractLeadingBracketTags(effectiveSummary);
  const cleanBody = body.trim().replace(/\s+/g, ' ');
  const lowerBody = cleanBody.toLowerCase();

  let matchedFeature = '';
  let matchedIndex = -1;

  const sortedPool = [...poolItems]
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .sort((a, b) => b.length - a.length);

  for (const item of sortedPool) {
    const idx = lowerBody.indexOf(item.toLowerCase());
    if (idx !== -1) {
      matchedFeature = cleanBody.slice(idx, idx + item.length).trim();
      matchedIndex = idx;
      break;
    }
  }

  let action = '';
  const feature = matchedFeature || cleanBody;

  if (matchedFeature && matchedIndex > 0) {
    const prefix = cleanBody.slice(0, matchedIndex).trim();
    action = prefix ? prefix.split(/\s+/)[0] : '';
  }

  switch (config.nameStrategy) {
    case 'action_and_feature':
      return [action, feature].filter((s) => s.length > 0).join(' ').trim();
    case 'body_without_tags':
      return cleanBody;
    case 'feature_only':
      return feature;
    case 'custom_name_template': {
      const template = config.customNameTemplate.trim() || '{action} {feature}';
      return template
        .replace(/\{action\}/g, action)
        .replace(/\{feature\}/g, feature)
        .replace(/\{body\}/g, cleanBody)
        .replace(/\{summary\}/g, effectiveSummary.trim())
        .replace(/\{tags\}/g, tags)
        .replace(/\{key\}/g, issueKey)
        .replace(/\s+/g, ' ')
        .trim();
    }
  }
}

/**
 * Extracts HTML lines/lists belonging to the "Sau cập nhật:" block so GitLab commit links
 * are preserved intact when regenerating full HTML description templates.
 */
export function extractHtmlAfterUpdateBlock(originalHtml: string): string {
  const sauRe = /Sau\s+cập\s+nhật\s*:?\s*(?:<\/(?:strong|b|span|em|p|h[1-6]|div)>\s*)*/i;
  const match = sauRe.exec(originalHtml);
  if (match) {
    const startIdx = match.index + match[0].length;
    const afterSlice = originalHtml.slice(startIdx);
    const nextSectionMatch = afterSlice.match(
      /<(?:p|div|h[1-6])\b[^>]*>\s*(?:<(?:strong|b|span|em)\b[^>]*>\s*)*(?:Acceptance\s+Criteria|Requirement|Scope|Technical\s+Solution|Output)\b/i
    );
    const rawBlock = (
      nextSectionMatch?.index !== undefined ? afterSlice.slice(0, nextSectionMatch.index) : afterSlice
    ).trim();

    if (rawBlock) {
      return rawBlock;
    }
  }

  const linkMatches = originalHtml.match(/<a\b[^>]*href=["']https?:\/\/[^"']+["'][^>]*>[\s\S]*?<\/a>/gi);
  if (linkMatches && linkMatches.length > 0) {
    return `<ul>${linkMatches.map((a) => `<li>${a}</li>`).join('')}</ul>`;
  }

  const plainUrls = originalHtml.match(/https?:\/\/[^\s<"']+/gi);
  if (plainUrls && plainUrls.length > 0) {
    return `<ul>${plainUrls.map((u) => `<li><a href="${escapeHtml(u)}">${escapeHtml(u)}</a></li>`).join('')}</ul>`;
  }

  return '<ul><li>(Chưa cập nhật)</li></ul>';
}

/**
 * Updates only the 3 task-name slots in a sanitized HTML description (DPM Workhub)
 * while preserving all other HTML markup and commit links (Sau cập nhật) verbatim.
 */
export function syncHtmlDescriptionSections(
  originalHtml: string,
  mappedName: string
): { nextDescription: string; changedSlots: string[]; matchedAnySlot: boolean } {
  const cleanName = mappedName.trim();
  if (!cleanName || !originalHtml.trim()) {
    return {
      nextDescription: originalHtml,
      changedSlots: [],
      matchedAnySlot: false
    };
  }

  const safeName = escapeHtml(cleanName);
  let working = originalHtml;
  const changedSlots = new Set<string>();
  let matchedAnySlot = false;

  // 1. Requirement slot (inline with <br>/space or next <p>/<li> block before Scope).
  const reqInlineRe =
    /(<(?:p|div|h[1-6]|li)\b[^>]*>\s*(?:<(?:strong|b|em|span)\b[^>]*>\s*)*Requirement(?:\s*<\/(?:strong|b|em|span)>)*\s*:?\s*(?:<\/(?:strong|b|em|span)>\s*)*(?:<br\s*\/?>\s*|\s+))([\s\S]*?)(<\/(?:p|div|h[1-6]|li)>)/i;
  const reqInlineMatch = reqInlineRe.exec(working);
  if (reqInlineMatch && reqInlineMatch[2].replace(/<[^>]+>/g, '').trim().length > 0) {
    matchedAnySlot = true;
    if (reqInlineMatch[2].trim() !== safeName) {
      working =
        working.slice(0, reqInlineMatch.index) +
        reqInlineMatch[1] +
        safeName +
        reqInlineMatch[3] +
        working.slice(reqInlineMatch.index + reqInlineMatch[0].length);
      changedSlots.add('Requirement');
    }
  } else {
    const reqHeadingRe =
      /<(?:p|div|h[1-6])\b[^>]*>\s*(?:<(?:strong|b|em|span)\b[^>]*>\s*)*Requirement(?:\s*<\/(?:strong|b|em|span)>)*\s*:?\s*(?:<\/(?:strong|b|em|span)>\s*)*<\/(?:p|div|h[1-6])>/i;
    const reqHeadingMatch = reqHeadingRe.exec(working);
    if (reqHeadingMatch) {
      matchedAnySlot = true;
      const afterStart = reqHeadingMatch.index + reqHeadingMatch[0].length;
      const afterSlice = working.slice(afterStart);
      const nextBlockRe = /^\s*(<(?:p|div|ul|ol)\b[^>]*>[\s\S]*?<\/(?:p|div|ul|ol)>)/i;
      const nextBlock = nextBlockRe.exec(afterSlice);
      if (nextBlock && !/\b(?:Scope|Technical\s+Solution|Output|Acceptance\s+Criteria)\b/i.test(nextBlock[1])) {
        const blockHtml = nextBlock[1];
        const innerReplaceRe = /^(\s*<(?:ul|ol)\b[^>]*>\s*<li\b[^>]*>)([\s\S]*?)(<\/li>[\s\S]*$)/i;
        const listInner = innerReplaceRe.exec(blockHtml);
        let updatedBlock = blockHtml;
        if (listInner) {
          if (listInner[2].trim() !== safeName) {
            updatedBlock = `${listInner[1]}${safeName}${listInner[3]}`;
          }
        } else {
          const pInnerRe = /^(\s*<(?:p|div)\b[^>]*>)([\s\S]*?)(<\/(?:p|div)>\s*)$/i;
          const pInner = pInnerRe.exec(blockHtml);
          if (pInner && pInner[2].trim() !== safeName) {
            updatedBlock = `${pInner[1]}${safeName}${pInner[3]}`;
          }
        }
        if (updatedBlock !== blockHtml) {
          working =
            working.slice(0, afterStart) +
            afterSlice.slice(0, nextBlock.index) +
            nextBlock[0].replace(blockHtml, updatedBlock) +
            afterSlice.slice(nextBlock.index + nextBlock[0].length);
          changedSlots.add('Requirement');
        }
      }
    }
  }

  // 2. Scope -> "Chức năng:" slot.
  const chucNangRe =
    /(<(li|p|div)\b[^>]*>(?:\s*<(?:strong|b|em|span)\b[^>]*>)*\s*Chức\s+năng(?:\s*<\/(?:strong|b|em|span)>)*\s*:\s*(?:<\/(?:strong|b|em|span)>\s*)?)([\s\S]*?)(<\/\2>)/i;
  const chucNangMatch = chucNangRe.exec(working);
  if (chucNangMatch) {
    matchedAnySlot = true;
    const prefix = chucNangMatch[1].endsWith(' ') ? chucNangMatch[1] : `${chucNangMatch[1]} `;
    if (chucNangMatch[3].trim() !== safeName || prefix !== chucNangMatch[1]) {
      working =
        working.slice(0, chucNangMatch.index) +
        prefix +
        safeName +
        chucNangMatch[4] +
        working.slice(chucNangMatch.index + chucNangMatch[0].length);
      changedSlots.add('Chức năng');
    }
  }

  // 3. Output -> "Trước cập nhật:" slot (strictly restricted before "Sau cập nhật").
  const sauIndexMatch = /Sau\s+cập\s+nhật/i.exec(working);
  const boundaryIdx = sauIndexMatch ? sauIndexMatch.index : working.length;
  const beforeSlice = working.slice(0, boundaryIdx);
  const afterBoundary = working.slice(boundaryIdx);

  const truocInlineRe =
    /(<(?:p|div|li)\b[^>]*>(?:\s*<(?:strong|b|em|span)\b[^>]*>)*\s*Trước\s+cập\s+nhật(?:\s*<\/(?:strong|b|em|span)>)*\s*:\s*(?:<\/(?:strong|b|em|span)>\s*)*(?:<br\s*\/?>\s*|\s+))([\s\S]*?)(<\/(?:p|div|li)>)/i;
  const truocInlineMatch = truocInlineRe.exec(beforeSlice);
  let nextBeforeSlice = beforeSlice;

  if (truocInlineMatch && truocInlineMatch[2].replace(/<[^>]+>/g, '').trim().length > 0) {
    matchedAnySlot = true;
    if (truocInlineMatch[2].trim() !== safeName) {
      nextBeforeSlice =
        beforeSlice.slice(0, truocInlineMatch.index) +
        truocInlineMatch[1] +
        safeName +
        truocInlineMatch[3] +
        beforeSlice.slice(truocInlineMatch.index + truocInlineMatch[0].length);
      changedSlots.add('Trước cập nhật');
    }
  } else {
    const truocHeadingRe =
      /<(?:p|div|h[1-6])\b[^>]*>(?:\s*<(?:strong|b|em|span)\b[^>]*>)*\s*Trước\s+cập\s+nhật(?:\s*<\/(?:strong|b|em|span)>)*\s*:?\s*(?:<\/(?:strong|b|em|span)>\s*)*<\/(?:p|div|h[1-6])>/i;
    const truocHeadingMatch = truocHeadingRe.exec(beforeSlice);
    if (truocHeadingMatch) {
      matchedAnySlot = true;
      const tailStart = truocHeadingMatch.index + truocHeadingMatch[0].length;
      const tail = beforeSlice.slice(tailStart);
      const firstLiOrP = /(<(?:li|p|div)\b[^>]*>)([\s\S]*?)(<\/(?:li|p|div)>)/i.exec(tail);
      if (firstLiOrP && firstLiOrP[2].trim() !== safeName) {
        const updatedTail =
          tail.slice(0, firstLiOrP.index) +
          firstLiOrP[1] +
          safeName +
          firstLiOrP[3] +
          tail.slice(firstLiOrP.index + firstLiOrP[0].length);
        nextBeforeSlice = beforeSlice.slice(0, tailStart) + updatedTail;
        changedSlots.add('Trước cập nhật');
      }
    }
  }

  working = nextBeforeSlice + afterBoundary;

  return {
    nextDescription: working,
    changedSlots: Array.from(changedSlots),
    matchedAnySlot
  };
}

/**
 * Extracts lines belonging to the "Sau cập nhật:" block so commit URLs and output
 * notes are preserved intact when regenerating full description templates.
 */
export function extractAfterUpdateBlock(originalDescription: string): string {
  if (isHtmlDescription(originalDescription)) {
    return extractHtmlAfterUpdateBlock(originalDescription);
  }
  const eol = detectLineEnding(originalDescription);
  const lines = originalDescription.replace(/\r\n/g, '\n').split('\n');

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(SAU_CAP_NHAT_LINE_RE);
    if (!match) {
      continue;
    }

    const collected: string[] = [];
    const inlineRem = match[1].trim();
    if (inlineRem) {
      collected.push(`* ${inlineRem.replace(/^[*•\-]+\s*/, '')}`);
    }

    for (let j = i + 1; j < lines.length; j++) {
      const candidate = lines[j];
      if (isAnySectionHeading(candidate)) {
        break;
      }
      collected.push(candidate);
    }

    while (collected.length > 0 && collected[collected.length - 1].trim() === '') {
      collected.pop();
    }

    const block = collected.join(eol).trim();
    if (block) {
      return block;
    }
  }

  // Fallback: preserve any standalone URL lines if "Sau cập nhật:" heading wasn't found.
  const urlLines = lines
    .map((l) => l.trim())
    .filter((l) => /https?:\/\/\S+/i.test(l))
    .map((l) => (l.startsWith('*') || l.startsWith('-') ? l : `* ${l}`));

  if (urlLines.length > 0) {
    return urlLines.join(eol);
  }

  return '* (Chưa cập nhật)';
}

/**
 * Updates only the 3 task-name slots in a Jira Wiki Markup description
 * (Requirement, Scope -> Chức năng, Output -> Trước cập nhật) while preserving
 * all other sections and commit links (Sau cập nhật) verbatim.
 */
export function syncViettelDescriptionSections(
  originalDescription: string,
  mappedName: string
): { nextDescription: string; changedSlots: string[]; matchedAnySlot: boolean } {
  if (isHtmlDescription(originalDescription)) {
    return syncHtmlDescriptionSections(originalDescription, mappedName);
  }
  const cleanName = mappedName.trim();
  if (!cleanName || !originalDescription.trim()) {
    return {
      nextDescription: originalDescription,
      changedSlots: [],
      matchedAnySlot: false
    };
  }

  const eol = detectLineEnding(originalDescription);
  const lines = originalDescription.replace(/\r\n/g, '\n').split('\n');
  const changedSlots = new Set<string>();
  let matchedAnySlot = false;

  // 1. Update Requirement section (inline or first non-empty body line before next heading).
  for (let i = 0; i < lines.length; i++) {
    const reqMatch = lines[i].match(REQUIREMENT_LINE_RE);
    if (!reqMatch) {
      continue;
    }

    matchedAnySlot = true;
    const prefix = reqMatch[1].trimEnd();
    const inlineText = reqMatch[2].trim();
    if (inlineText.length > 0) {
      const updated = `${prefix} ${cleanName}`;
      if (lines[i] !== updated) {
        lines[i] = updated;
        changedSlots.add('Requirement');
      }
      break;
    }

    let bodyLineIdx = -1;
    for (let j = i + 1; j < lines.length; j++) {
      const candidate = lines[j].trim();
      if (!candidate) {
        continue;
      }
      if (isAnySectionHeading(candidate)) {
        break;
      }
      bodyLineIdx = j;
      break;
    }

    if (bodyLineIdx !== -1) {
      const updated = replaceLineContentPreservingBullet(lines[bodyLineIdx], cleanName);
      if (lines[bodyLineIdx] !== updated) {
        lines[bodyLineIdx] = updated;
        changedSlots.add('Requirement');
      }
    } else {
      lines.splice(i + 1, 0, cleanName);
      changedSlots.add('Requirement');
    }
    break;
  }

  // 2. Update "Chức năng:" bullet inside Scope.
  for (let i = 0; i < lines.length; i++) {
    const fnMatch = lines[i].match(CHUC_NANG_LINE_RE);
    if (!fnMatch) {
      continue;
    }

    matchedAnySlot = true;
    const prefix = fnMatch[1].trimEnd();
    const updated = `${prefix} ${cleanName}`;
    if (lines[i] !== updated) {
      lines[i] = updated;
      changedSlots.add('Chức năng');
    }
    break;
  }

  // 3. Update "Trước cập nhật:" section without touching "Sau cập nhật:".
  for (let i = 0; i < lines.length; i++) {
    const beforeMatch = lines[i].match(TRUOC_CAP_NHAT_LINE_RE);
    if (!beforeMatch) {
      continue;
    }

    matchedAnySlot = true;
    const prefix = beforeMatch[1].trimEnd();
    const inlineText = beforeMatch[2].trim();
    if (inlineText.length > 0) {
      const updated = `${prefix} ${cleanName}`;
      if (lines[i] !== updated) {
        lines[i] = updated;
        changedSlots.add('Trước cập nhật');
      }
      break;
    }

    let bodyLineIdx = -1;
    for (let j = i + 1; j < lines.length; j++) {
      const candidate = lines[j].trim();
      if (!candidate) {
        continue;
      }
      if (SAU_CAP_NHAT_LINE_RE.test(candidate) || isAnySectionHeading(candidate)) {
        break;
      }
      bodyLineIdx = j;
      break;
    }

    if (bodyLineIdx !== -1) {
      const existing = lines[bodyLineIdx];
      const hasBullet = /^\s*(?:\*+|[-•]+)\s+/.test(existing);
      const updated = hasBullet
        ? replaceLineContentPreservingBullet(existing, cleanName)
        : `* ${cleanName}`;
      if (existing !== updated) {
        lines[bodyLineIdx] = updated;
        changedSlots.add('Trước cập nhật');
      }
    } else {
      lines.splice(i + 1, 0, `* ${cleanName}`);
      changedSlots.add('Trước cập nhật');
    }
    break;
  }

  return {
    nextDescription: lines.join(eol),
    changedSlots: Array.from(changedSlots),
    matchedAnySlot
  };
}

function renderDescriptionTemplate(
  template: string,
  params: {
    mappedName: string;
    summary: string;
    key: string;
    afterUpdate: string;
  },
  eol: '\r\n' | '\n'
): string {
  return template
    .replace(/\r\n/g, '\n')
    .replace(/\{mappedName\}/g, params.mappedName)
    .replace(/\{summary\}/g, params.summary)
    .replace(/\{key\}/g, params.key)
    .replace(/\{afterUpdate\}/g, params.afterUpdate)
    .split('\n')
    .join(eol);
}

/**
 * Computes the proposed Description value for an issue according to Rule 3 configuration.
 */
export function computeProposedDescription(
  originalDescription: string,
  effectiveSummary: string,
  issueKey: string,
  poolItems: readonly string[],
  config: DescriptionRuleConfig
): {
  mappedTaskName: string;
  proposedDescription: string;
  changed: boolean;
  changedSlots: string[];
} {
  const mappedTaskName = extractMappedTaskName(effectiveSummary, issueKey, poolItems, config);
  const eol = detectLineEnding(originalDescription || config.fullTemplate);

  if (!config.enabled) {
    return {
      mappedTaskName,
      proposedDescription: originalDescription,
      changed: false,
      changedSlots: []
    };
  }

  if (config.mode === 'sync_sections') {
    if (!originalDescription.trim()) {
      if (!config.fallbackToTemplateIfEmpty || !config.fullTemplate.trim()) {
        return {
          mappedTaskName,
          proposedDescription: originalDescription,
          changed: false,
          changedSlots: []
        };
      }

      const rendered = renderDescriptionTemplate(
        config.fullTemplate,
        {
          mappedName: isHtmlDescription(config.fullTemplate)
            ? escapeHtml(mappedTaskName)
            : mappedTaskName,
          summary: isHtmlDescription(config.fullTemplate)
            ? escapeHtml(effectiveSummary.trim())
            : effectiveSummary.trim(),
          key: issueKey,
          afterUpdate: isHtmlDescription(config.fullTemplate)
            ? '<ul><li>(Chưa cập nhật)</li></ul>'
            : '* (Chưa cập nhật)'
        },
        eol
      );

      const changed =
        normalizeDescriptionForCompare(rendered) !==
        normalizeDescriptionForCompare(originalDescription);
      return {
        mappedTaskName,
        proposedDescription: rendered,
        changed,
        changedSlots: changed ? ['Tạo từ mẫu'] : []
      };
    }

    const synced = syncViettelDescriptionSections(originalDescription, mappedTaskName);
    const changed =
      normalizeDescriptionForCompare(synced.nextDescription) !==
      normalizeDescriptionForCompare(originalDescription);
    return {
      mappedTaskName,
      proposedDescription: synced.nextDescription,
      changed,
      changedSlots: changed ? synced.changedSlots : []
    };
  }

  if (config.mode === 'find_replace') {
    const findStr = config.findText;
    if (!findStr || !originalDescription.includes(findStr)) {
      return {
        mappedTaskName,
        proposedDescription: originalDescription,
        changed: false,
        changedSlots: []
      };
    }

    const replacement = config.replaceText
      .replace(/\{mappedName\}/g, mappedTaskName)
      .replace(/\{summary\}/g, effectiveSummary.trim())
      .replace(/\{key\}/g, issueKey);

    const nextDescription = originalDescription.split(findStr).join(replacement);
    const changed =
      normalizeDescriptionForCompare(nextDescription) !==
      normalizeDescriptionForCompare(originalDescription);
    return {
      mappedTaskName,
      proposedDescription: nextDescription,
      changed,
      changedSlots: changed ? ['Thay thế text'] : []
    };
  }

  // full_template mode
  if (!config.fullTemplate.trim()) {
    return {
      mappedTaskName,
      proposedDescription: originalDescription,
      changed: false,
      changedSlots: []
    };
  }

  const afterUpdate = extractAfterUpdateBlock(originalDescription);
  const useHtmlEscaping = isHtmlDescription(config.fullTemplate);
  const rendered = renderDescriptionTemplate(
    config.fullTemplate,
    {
      mappedName: useHtmlEscaping ? escapeHtml(mappedTaskName) : mappedTaskName,
      summary: useHtmlEscaping ? escapeHtml(effectiveSummary.trim()) : effectiveSummary.trim(),
      key: issueKey,
      afterUpdate
    },
    eol
  );
  const changed =
    normalizeDescriptionForCompare(rendered) !==
    normalizeDescriptionForCompare(originalDescription);

  return {
    mappedTaskName,
    proposedDescription: rendered,
    changed,
    changedSlots: changed ? ['Template đầy đủ'] : []
  };
}

/**
 * Computes the dry-run update plan combining Budget update, Duplicate Title
 * regeneration, and Description mapping/synchronization.
 */
export function planBulkUpdates(
  issues: readonly JiraIssueRaw[],
  fieldsMeta: readonly JiraFieldMeta[],
  budgetConfig: BudgetRuleConfig,
  titleConfig: DuplicateTitleRuleConfig,
  editMetaByGroup: ReadonlyMap<string, ReadonlySet<string>>,
  rng: () => number = Math.random,
  descriptionConfig: DescriptionRuleConfig = DEFAULT_DISABLED_DESCRIPTION_CONFIG
): PlannedIssueUpdate[] {
  const budgetFieldMeta = fieldsMeta.find((f) => f.id === budgetConfig.budgetFieldId);

  // 1. Group issues by normalized summary to detect duplicates accurately.
  const groupsBySummary = new Map<string, JiraIssueRaw[]>();
  for (const issue of issues) {
    const norm = normalizeSummaryKey(issue.fields.summary ?? '');
    const list = groupsBySummary.get(norm);
    if (list) {
      list.push(issue);
    } else {
      groupsBySummary.set(norm, [issue]);
    }
  }

  // Track which issues will get renamed and reserve untouched summaries against collisions.
  const renameTargetByKey = new Map<string, { groupSize: number; dupIndex: number }>();
  const usedNormalizedSummaries = new Set<string>();

  for (const [normSummary, group] of groupsBySummary.entries()) {
    const groupSize = group.length;
    if (groupSize < 2) {
      if (normSummary) {
        usedNormalizedSummaries.add(normSummary);
      }
      continue;
    }

    if (!titleConfig.enabled) {
      if (normSummary) {
        usedNormalizedSummaries.add(normSummary);
      }
      continue;
    }

    // Keep index 0 untouched when renameAllInDuplicateGroup is false.
    const startIndex = titleConfig.renameAllInDuplicateGroup ? 0 : 1;
    if (startIndex === 1 && normSummary) {
      usedNormalizedSummaries.add(normSummary);
    }

    for (let i = startIndex; i < group.length; i++) {
      renameTargetByKey.set(group[i].key, { groupSize, dupIndex: i + 1 });
    }
  }

  // 2. Prepare shuffled title pool without replacement.
  const poolItems = parsePoolItems(titleConfig.poolText);
  let shuffledPool = shuffleArray(poolItems, rng);
  let poolCursor = 0;

  const drawNextUniqueSummary = (issue: JiraIssueRaw): string | null => {
    if (poolItems.length === 0) {
      return null;
    }

    // First try unused candidates from the current shuffled pass without suffixes.
    for (let attempts = 0; attempts < shuffledPool.length; attempts++) {
      if (poolCursor >= shuffledPool.length) {
        shuffledPool = shuffleArray(poolItems, rng);
        poolCursor = 0;
      }

      const poolItem = shuffledPool[poolCursor++];
      const formatted = formatGeneratedSummary(
        { key: issue.key, summary: issue.fields.summary ?? '' },
        poolItem,
        titleConfig
      );
      const norm = normalizeSummaryKey(formatted);
      if (formatted && !usedNormalizedSummaries.has(norm)) {
        usedNormalizedSummaries.add(norm);
        return formatted;
      }
    }

    // If every pool item already collides with an existing title, disambiguate with (2), (3)...
    if (poolCursor >= shuffledPool.length) {
      shuffledPool = shuffleArray(poolItems, rng);
      poolCursor = 0;
    }
    const fallbackItem = shuffledPool[poolCursor++];
    const formatted = formatGeneratedSummary(
      { key: issue.key, summary: issue.fields.summary ?? '' },
      fallbackItem,
      titleConfig
    );
    const unique = makeUniqueSummary(formatted, usedNormalizedSummaries);
    usedNormalizedSummaries.add(normalizeSummaryKey(unique));
    return unique;
  };

  // 3. Build per-issue update rows preserving Jira search result order.
  return issues.map((issue) => {
    const originalSummary = issue.fields.summary ?? '';
    const normSummary = normalizeSummaryKey(originalSummary);
    const group = groupsBySummary.get(normSummary) ?? [issue];
    const dupGroupSize = group.length;
    const dupIndex = group.findIndex((g) => g.key === issue.key) + 1;
    const isDuplicateTitle = dupGroupSize >= 2;

    const currentBudgetRaw = budgetConfig.budgetFieldId
      ? issue.fields[budgetConfig.budgetFieldId]
      : undefined;
    const currentBudgetDisplay = formatDisplayValue(currentBudgetRaw);

    const budgetMatched =
      budgetConfig.enabled &&
      Boolean(budgetConfig.budgetFieldId) &&
      matchesTimeSpent(
        issue.fields.timespent,
        budgetConfig.timeSpentOperator,
        budgetConfig.timeSpentHours
      ) &&
      matchesNumericOrStringValue(currentBudgetRaw, budgetConfig.currentBudgetValue) &&
      budgetConfig.targetBudgetValue.trim().length > 0 &&
      !matchesNumericOrStringValue(currentBudgetRaw, budgetConfig.targetBudgetValue);

    const proposedBudgetPayload = budgetMatched
      ? serializeFieldValue(budgetConfig.targetBudgetValue, budgetFieldMeta, currentBudgetRaw)
      : undefined;
    const proposedBudgetDisplay = budgetMatched
      ? formatDisplayValue(proposedBudgetPayload)
      : currentBudgetDisplay;

    const renameMeta = renameTargetByKey.get(issue.key);
    let proposedSummary = originalSummary;
    let willUpdateSummary = false;

    if (renameMeta) {
      const nextSummary = drawNextUniqueSummary(issue);
      if (nextSummary && normalizeSummaryKey(nextSummary) !== normSummary) {
        proposedSummary = nextSummary;
        willUpdateSummary = true;
      }
    }

    const descriptionLoaded = issue.fields.description !== undefined;
    const originalDescription =
      typeof issue.fields.description === 'string' ? issue.fields.description : '';
    const effectiveSummary = willUpdateSummary ? proposedSummary : originalSummary;
    const shouldEvalDesc =
      descriptionConfig.enabled &&
      (descriptionLoaded || descriptionConfig.mode === 'full_template') &&
      (descriptionConfig.applyScope === 'all_issues' || willUpdateSummary);

    const descResult = shouldEvalDesc
      ? computeProposedDescription(
          originalDescription,
          effectiveSummary,
          issue.key,
          poolItems,
          descriptionConfig
        )
      : {
          mappedTaskName: extractMappedTaskName(
            effectiveSummary,
            issue.key,
            poolItems,
            descriptionConfig
          ),
          proposedDescription: originalDescription,
          changed: false,
          changedSlots: [] as string[]
        };

    const groupKey = getEditMetaGroupKey(issue);
    const editableFields = editMetaByGroup.get(groupKey);

    let editableBudget = true;
    let editableSummary = true;
    let editableDescription = true;
    const warnings: string[] = [];

    if (editableFields) {
      if (budgetMatched && budgetConfig.budgetFieldId && !editableFields.has(budgetConfig.budgetFieldId)) {
        editableBudget = false;
        warnings.push(`Field "${budgetFieldMeta?.name ?? budgetConfig.budgetFieldId}" không cho sửa ở trạng thái ${issue.fields.status?.name ?? 'này'}`);
      }
      if (willUpdateSummary && !editableFields.has('summary')) {
        editableSummary = false;
        warnings.push(`Tiêu đề (Summary) bị khóa sửa ở trạng thái ${issue.fields.status?.name ?? 'này'}`);
      }
      if (descResult.changed && !editableFields.has('description')) {
        editableDescription = false;
        warnings.push(`Description bị khóa sửa ở trạng thái ${issue.fields.status?.name ?? 'này'}`);
      }
    }

    const hasActionableChange =
      (budgetMatched && editableBudget) ||
      (willUpdateSummary && editableSummary) ||
      (descResult.changed && editableDescription);

    return {
      key: issue.key,
      issueId: issue.id,
      statusName: issue.fields.status?.name ?? 'Unknown',
      projectKey: issue.fields.project?.key ?? '',
      issuetypeName: issue.fields.issuetype?.name ?? '',
      endDate: typeof issue.fields.endDate === 'string' ? issue.fields.endDate : null,
      timespentSeconds: issue.fields.timespent ?? null,
      timespentDisplay: formatDurationSeconds(issue.fields.timespent),
      originalSummary,
      duplicateGroupSize: dupGroupSize,
      duplicateIndex: dupIndex,
      isDuplicateTitle,
      currentBudgetRaw,
      currentBudgetDisplay,
      willUpdateBudget: budgetMatched,
      proposedBudgetDisplay,
      proposedBudgetPayload,
      willUpdateSummary,
      proposedSummary,
      manualSummaryOverride: null,
      originalDescription,
      descriptionLoaded,
      mappedTaskName: descResult.mappedTaskName,
      willUpdateDescription: descResult.changed,
      proposedDescription: descResult.proposedDescription,
      manualDescriptionOverride: null,
      descriptionChangedSlots: descResult.changedSlots,
      editableBudget,
      editableSummary,
      editableDescription,
      editWarning: warnings.length > 0 ? warnings.join('; ') : null,
      selected: hasActionableChange,
      execStatus: 'idle',
      execError: null
    };
  });
}

/**
 * Returns the effective summary string taking manual inline edits into account.
 */
export function getEffectiveSummary(item: Pick<PlannedIssueUpdate, 'proposedSummary' | 'manualSummaryOverride'>): string {
  return (item.manualSummaryOverride ?? item.proposedSummary).trim();
}

/**
 * Returns the effective description string taking manual inline edits into account.
 */
export function getEffectiveDescription(
  item: Pick<PlannedIssueUpdate, 'proposedDescription' | 'manualDescriptionOverride'>
): string {
  return item.manualDescriptionOverride ?? item.proposedDescription;
}

/**
 * Builds the `fields` object for PUT /rest/api/2/issue/{key}, combining
 * Budget, Summary, and Description updates into a single atomic payload.
 */
export function buildUpdatePayload(
  item: PlannedIssueUpdate,
  budgetFieldId: string
): Record<string, unknown> {
  const fields: Record<string, unknown> = {};

  if (item.willUpdateBudget && item.editableBudget && budgetFieldId) {
    fields[budgetFieldId] = item.proposedBudgetPayload;
  }

  const effectiveSummary = getEffectiveSummary(item);
  const summaryChanged =
    effectiveSummary.length > 0 &&
    normalizeSummaryKey(effectiveSummary) !== normalizeSummaryKey(item.originalSummary);

  if ((item.willUpdateSummary || item.manualSummaryOverride !== null) && item.editableSummary && summaryChanged) {
    fields['summary'] = effectiveSummary;
  }

  const effectiveDescription = getEffectiveDescription(item);
  const descriptionChanged =
    normalizeDescriptionForCompare(effectiveDescription) !==
    normalizeDescriptionForCompare(item.originalDescription);

  if (
    (item.willUpdateDescription || item.manualDescriptionOverride !== null) &&
    item.editableDescription &&
    descriptionChanged
  ) {
    fields['description'] = effectiveDescription;
  }

  return fields;
}
