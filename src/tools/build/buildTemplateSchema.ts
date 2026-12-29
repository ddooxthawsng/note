import {
  buildStepsForTarget,
  parseBuildNote,
  sanitizeEnvKey,
  type BuildCommandStep,
} from './buildNoteParser.ts'

export type EnvBadgeColor = 'amber' | 'teal' | 'sky' | 'purple' | 'emerald' | 'rose'
export type ProjectKind = 'fe' | 'be' | 'mobile' | 'infra' | 'custom'
export type BuildConfigType = 'docker-build' | 'script-runner' | 'one-time-setup' | 'k8s-ops'

export interface TemplateTabConfig {
  id: string
  label: string
  configType: BuildConfigType
  color: EnvBadgeColor
  showOnHome?: boolean
}

export interface TemplateEnvironment {
  id: string
  label: string
  color: EnvBadgeColor
}

export interface TemplateVariable {
  key: string
  value: string
  isNumeric: boolean
  label?: string
  prefix?: string
  projectId?: string
  envId?: string
}

export interface TemplateProjectEnv {
  envId: string
  versionVarKey?: string
  commands: string[]
}

export interface TemplateComboStep {
  id: string
  label: string
  command: string
  completesEnvId?: string
}

export interface TemplateComboBuild {
  id: string
  label: string
  envIds: string[]
  mode: 'sequential' | 'custom-steps'
  steps: TemplateComboStep[]
}

export interface TemplateProject {
  id: string
  name: string
  group: string
  kind: ProjectKind
  tabId?: string
  configType?: BuildConfigType
  showOnHome?: boolean
  relativePath: string
  envs: TemplateProjectEnv[]
  combos: TemplateComboBuild[]
}

export interface TemplateSetupItem {
  id: string
  name: string
  cwdMode: 'root' | 'pick-fe' | 'pick-project'
  commands: string[]
  maskSecrets: boolean
  showOnHome?: boolean
}

export function isVisibleOnHome(item: { showOnHome?: boolean }): boolean {
  return item.showOnHome !== false
}

export interface BuildTemplateSchema {
  schemaVersion: 1 | 2
  linkedNoteId?: string
  versionStrategy?: 'bump-then-build' | 'build-then-bump'
  tabs?: TemplateTabConfig[]
  environments: TemplateEnvironment[]
  variables: TemplateVariable[]
  setupItems: TemplateSetupItem[]
  projects: TemplateProject[]
}

const VALID_CONFIG_TYPES: BuildConfigType[] = [
  'docker-build',
  'script-runner',
  'one-time-setup',
  'k8s-ops',
]

function isValidConfigType(raw: unknown): raw is BuildConfigType {
  return typeof raw === 'string' && VALID_CONFIG_TYPES.includes(raw as BuildConfigType)
}

function defaultTabForKind(kind: ProjectKind): TemplateTabConfig {
  if (kind === 'fe') return { id: 'fe', label: 'Frontend', configType: 'docker-build', color: 'sky' }
  if (kind === 'be') return { id: 'be', label: 'Backend', configType: 'docker-build', color: 'purple' }
  if (kind === 'mobile') return { id: 'mobile', label: 'Mobile', configType: 'docker-build', color: 'rose' }
  if (kind === 'infra') return { id: 'infra', label: 'Infra / K8s', configType: 'k8s-ops', color: 'amber' }
  return { id: 'custom', label: 'Script', configType: 'script-runner', color: 'emerald' }
}

export function resolveSchemaTabs(schema: BuildTemplateSchema): TemplateTabConfig[] {
  if (Array.isArray(schema.tabs) && schema.tabs.length > 0) {
    return schema.tabs
  }
  const seen = new Set<string>()
  const derived: TemplateTabConfig[] = []
  for (const p of schema.projects) {
    const tab = defaultTabForKind(p.kind)
    if (!seen.has(tab.id)) {
      seen.add(tab.id)
      derived.push(tab)
    }
  }
  return derived
}

export function resolveProjectTabId(
  project: TemplateProject,
  tabs: TemplateTabConfig[],
): string {
  if (project.tabId && tabs.some((t) => t.id === project.tabId)) {
    return project.tabId
  }
  const kindTab = tabs.find((t) => t.id === project.kind)
  if (kindTab) return kindTab.id
  return tabs[0]?.id || project.kind
}

export function resolveProjectConfigType(
  project: TemplateProject,
  tabs: TemplateTabConfig[],
): BuildConfigType {
  if (project.configType) return project.configType
  const tabId = resolveProjectTabId(project, tabs)
  const tab = tabs.find((t) => t.id === tabId)
  if (tab) return tab.configType
  return defaultTabForKind(project.kind).configType
}

export const ENV_BADGE_COLORS: EnvBadgeColor[] = ['amber', 'teal', 'sky', 'purple', 'emerald', 'rose']

export function replaceAllLiteral(input: string, needle: string, replacement: string): string {
  if (!needle) return input
  return input.split(needle).join(replacement)
}

function slugId(raw: string, fallback = 'item'): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || fallback
}

function ensureUniqueId(base: string, used: Set<string>): string {
  const clean = slugId(base, 'item')
  if (!used.has(clean)) {
    used.add(clean)
    return clean
  }
  let counter = 2
  while (used.has(`${clean}-${counter}`)) counter += 1
  const next = `${clean}-${counter}`
  used.add(next)
  return next
}

function ensureUniqueVarKey(base: string, used: Set<string>): string {
  const clean = sanitizeEnvKey(base) || 'VAR'
  if (!used.has(clean)) {
    used.add(clean)
    return clean
  }
  let counter = 2
  while (used.has(`${clean}_${counter}`)) counter += 1
  const next = `${clean}_${counter}`
  used.add(next)
  return next
}

export function isStructuredTemplateContent(content: string): boolean {
  const trimmed = (content || '').trim()
  if (!trimmed.startsWith('{')) return false
  return trimmed.includes('"schemaVersion"') && trimmed.includes('"projects"')
}

export function parseStructuredTemplateJson(content: string): BuildTemplateSchema | null {
  const trimmed = (content || '').trim()
  if (!trimmed.startsWith('{')) return null
  try {
    const raw = JSON.parse(trimmed) as Partial<BuildTemplateSchema> | null
    if (!raw || typeof raw !== 'object' || (raw.schemaVersion !== 1 && raw.schemaVersion !== 2) || !Array.isArray(raw.projects)) {
      return null
    }
    const tabs: TemplateTabConfig[] | undefined = Array.isArray(raw.tabs)
      ? raw.tabs
          .filter((t): t is TemplateTabConfig => Boolean(t && typeof t.id === 'string' && t.id.trim()))
          .map((t) => ({
            id: slugId(t.id),
            label: typeof t.label === 'string' && t.label.trim() ? t.label.trim() : t.id.toUpperCase(),
            configType: isValidConfigType(t.configType) ? t.configType : 'docker-build',
            color: ENV_BADGE_COLORS.includes(t.color) ? t.color : 'sky',
            ...(t.showOnHome === false ? { showOnHome: false } : {}),
          }))
      : undefined
    const environments: TemplateEnvironment[] = Array.isArray(raw.environments)
      ? raw.environments
          .filter((e): e is TemplateEnvironment => Boolean(e && typeof e.id === 'string' && e.id.trim()))
          .map((e) => ({
            id: slugId(e.id),
            label: typeof e.label === 'string' && e.label.trim() ? e.label.trim() : e.id.toUpperCase(),
            color: ENV_BADGE_COLORS.includes(e.color) ? e.color : 'sky',
          }))
      : []

    const variables: TemplateVariable[] = Array.isArray(raw.variables)
      ? raw.variables
          .filter((v): v is TemplateVariable => Boolean(v && typeof v.key === 'string' && v.key.trim()))
          .map((v) => ({
            key: sanitizeEnvKey(v.key) || v.key.trim(),
            value: typeof v.value === 'string' ? v.value : String(v.value ?? ''),
            isNumeric: typeof v.isNumeric === 'boolean' ? v.isNumeric : /^-?\d+$/.test(String(v.value ?? '').trim()),
            ...(typeof v.label === 'string' && v.label.trim() ? { label: v.label.trim() } : {}),
            ...(typeof v.prefix === 'string' && v.prefix ? { prefix: v.prefix } : {}),
            ...(typeof v.projectId === 'string' && v.projectId.trim() ? { projectId: v.projectId.trim() } : {}),
            ...(typeof v.envId === 'string' && v.envId.trim() ? { envId: slugId(v.envId) } : {}),
          }))
      : []

    const setupItems: TemplateSetupItem[] = Array.isArray(raw.setupItems)
      ? raw.setupItems
          .filter((s): s is TemplateSetupItem => Boolean(s && typeof s.name === 'string'))
          .map((s, idx) => ({
            id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `setup-${idx + 1}`,
            name: s.name.trim() || `Setup ${idx + 1}`,
            cwdMode: s.cwdMode === 'pick-fe' || s.cwdMode === 'pick-project' ? s.cwdMode : 'root',
            commands: Array.isArray(s.commands) ? s.commands.map((c) => String(c)) : [],
            maskSecrets: Boolean(s.maskSecrets),
            ...(s.showOnHome === false ? { showOnHome: false } : {}),
          }))
      : []

    const projects: TemplateProject[] = raw.projects
      .filter((p): p is TemplateProject => Boolean(p && typeof p.name === 'string'))
      .map((p, idx) => ({
        id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : slugId(p.name, `project-${idx + 1}`),
        name: p.name.trim() || `Project ${idx + 1}`,
        group: typeof p.group === 'string' ? p.group.trim() : '',
        kind:
          p.kind === 'fe' || p.kind === 'be' || p.kind === 'mobile' || p.kind === 'infra' || p.kind === 'custom'
            ? p.kind
            : 'custom',
        ...(typeof p.tabId === 'string' && p.tabId.trim() ? { tabId: slugId(p.tabId) } : {}),
        ...(isValidConfigType(p.configType) ? { configType: p.configType } : {}),
        ...(p.showOnHome === false ? { showOnHome: false } : {}),
        relativePath: typeof p.relativePath === 'string' ? p.relativePath.trim() : '',
        envs: Array.isArray(p.envs)
          ? p.envs
              .filter((e): e is TemplateProjectEnv => Boolean(e && typeof e.envId === 'string' && e.envId.trim()))
              .map((e) => ({
                envId: slugId(e.envId),
                ...(typeof e.versionVarKey === 'string' && e.versionVarKey.trim()
                  ? { versionVarKey: sanitizeEnvKey(e.versionVarKey) }
                  : {}),
                commands: Array.isArray(e.commands) ? e.commands.map((c) => String(c)) : [],
              }))
          : [],
        combos: Array.isArray(p.combos)
          ? p.combos
              .filter((c): c is TemplateComboBuild => Boolean(c && typeof c.label === 'string'))
              .map((c, cIdx) => ({
                id: typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `combo-${cIdx + 1}`,
                label: c.label.trim() || `Combo ${cIdx + 1}`,
                envIds: Array.isArray(c.envIds) ? c.envIds.map((id) => slugId(String(id))) : [],
                mode: c.mode === 'custom-steps' ? 'custom-steps' : 'sequential',
                steps: Array.isArray(c.steps)
                  ? c.steps.map((st, sIdx) => ({
                      id: typeof st.id === 'string' && st.id.trim() ? st.id.trim() : `step-${sIdx + 1}`,
                      label: typeof st.label === 'string' && st.label.trim() ? st.label.trim() : `Step ${sIdx + 1}`,
                      command: typeof st.command === 'string' ? st.command : '',
                      ...(typeof st.completesEnvId === 'string' && st.completesEnvId.trim()
                        ? { completesEnvId: slugId(st.completesEnvId) }
                        : {}),
                    }))
                  : [],
              }))
          : [],
      }))

    return {
      schemaVersion: raw.schemaVersion === 2 ? 2 : 1,
      ...(typeof raw.linkedNoteId === 'string' && raw.linkedNoteId.trim()
        ? { linkedNoteId: raw.linkedNoteId.trim() }
        : {}),
      ...(raw.versionStrategy === 'build-then-bump' || raw.versionStrategy === 'bump-then-build'
        ? { versionStrategy: raw.versionStrategy }
        : {}),
      ...(tabs && tabs.length > 0 ? { tabs } : {}),
      environments,
      variables,
      setupItems,
      projects,
    }
  } catch {
    return null
  }
}

export function serializeBuildTemplateSchema(schema: BuildTemplateSchema): string {
  return JSON.stringify(schema, null, 2)
}

export function convertLegacyHtmlToSchema(html: string, linkedNoteId?: string): BuildTemplateSchema {
  const parsed = parseBuildNote(html)
  const hasSit = parsed.targets.some((t) => Boolean(t.sit))
  const hasUat = parsed.targets.some((t) => Boolean(t.uat))

  const environments: TemplateEnvironment[] = []
  if (hasSit || parsed.targets.some((t) => t.targetKind === 'docker-dual')) {
    environments.push({ id: 'sit', label: 'SIT', color: 'amber' })
  }
  if (hasUat || parsed.targets.some((t) => t.targetKind === 'docker-dual')) {
    environments.push({ id: 'uat', label: 'UAT', color: 'teal' })
  }

  const usedProjectIds = new Set<string>()
  const usedVarKeys = new Set<string>()
  const variables: TemplateVariable[] = []
  const projects: TemplateProject[] = []

  for (const target of parsed.targets) {
    const projectId = ensureUniqueId(target.name || target.relativePath || `project-${target.blockIndex + 1}`, usedProjectIds)
    const kind: ProjectKind = target.kind === 'fe' ? 'fe' : target.kind === 'be' ? 'be' : 'custom'

    if (target.targetKind === 'docker-dual') {
      const envs: TemplateProjectEnv[] = []
      const envVarKeyByEnv: Record<string, string> = {}

      for (const envName of ['sit', 'uat'] as const) {
        const spec = envName === 'sit' ? target.sit : target.uat
        if (!spec) continue
        const desiredKey = spec.envKey || `${target.name}_${envName}`.toUpperCase()
        const varKey = ensureUniqueVarKey(desiredKey, usedVarKeys)
        envVarKeyByEnv[envName] = varKey
        variables.push({
          key: varKey,
          value: spec.currentVersion || '1',
          isNumeric: /^-?\d+$/.test((spec.currentVersion || '1').trim()),
          prefix: spec.tagPrefix || undefined,
          projectId,
          envId: envName,
        })
        const cmds: string[] = []
        if (spec.buildCmdTemplate) {
          cmds.push(replaceAllLiteral(spec.buildCmdTemplate, '{{VERSION}}', `{{${varKey}}}`))
        }
        if (spec.pushCmdTemplate) {
          cmds.push(replaceAllLiteral(spec.pushCmdTemplate, '{{VERSION}}', `{{${varKey}}}`))
        }
        envs.push({
          envId: envName,
          versionVarKey: varKey,
          commands: cmds,
        })
      }

      const combos: TemplateComboBuild[] = []
      if (target.sit && target.uat) {
        if (target.hasDualSingleBuild && target.dualBuildCmdTemplate) {
          const rawDualSteps = buildStepsForTarget(target, 'both', {
            sit: `{{${envVarKeyByEnv.sit}}}`,
            uat: `{{${envVarKeyByEnv.uat}}}`,
          })
          combos.push({
            id: `${projectId}-sit-uat`,
            label: 'Build SIT + UAT',
            envIds: ['sit', 'uat'],
            mode: 'custom-steps',
            steps: rawDualSteps.map((step, idx) => ({
              id: `${projectId}-dual-step-${idx + 1}`,
              label:
                step.completesEnv === 'sit'
                  ? 'Push SIT'
                  : step.completesEnv === 'uat'
                    ? 'Push UAT'
                    : 'Build Multi-tag (SIT+UAT)',
              command: step.command,
              ...(step.completesEnv ? { completesEnvId: step.completesEnv } : {}),
            })),
          })
        } else {
          combos.push({
            id: `${projectId}-sit-uat`,
            label: 'Build SIT + UAT',
            envIds: ['sit', 'uat'],
            mode: 'sequential',
            steps: [],
          })
        }
      }

      projects.push({
        id: projectId,
        name: target.name,
        group: target.moduleGroup || 'GENERAL',
        kind,
        tabId: kind,
        configType: kind === 'fe' || kind === 'be' ? 'docker-build' : 'script-runner',
        relativePath: target.relativePath,
        envs,
        combos,
      })
    } else {
      // Custom script block
      const varKeyMap: Record<string, string> = {}
      let firstNumericKey: string | undefined
      for (const envVar of target.envVars) {
        const varKey = ensureUniqueVarKey(envVar.key, usedVarKeys)
        varKeyMap[envVar.key] = varKey
        if (!firstNumericKey && envVar.isNumeric) firstNumericKey = varKey
        variables.push({
          key: varKey,
          value: envVar.value,
          isNumeric: envVar.isNumeric,
          prefix: envVar.prefix || undefined,
          projectId,
          envId: 'default',
        })
      }
      if (!environments.some((e) => e.id === 'default')) {
        environments.push({ id: 'default', label: 'RUN', color: 'emerald' })
      }
      const commands = target.customCommandLines.map((line) => {
        let next = line
        for (const [oldKey, newKey] of Object.entries(varKeyMap)) {
          next = replaceAllLiteral(next, `{{ENV:${oldKey}}}`, `{{${newKey}}}`)
        }
        return next
      })
      projects.push({
        id: projectId,
        name: target.name,
        group: target.moduleGroup || 'CUSTOM',
        kind: 'custom',
        tabId: 'custom',
        configType: 'script-runner',
        relativePath: target.relativePath,
        envs: [
          {
            envId: 'default',
            ...(firstNumericKey ? { versionVarKey: firstNumericKey } : {}),
            commands,
          },
        ],
        combos: [],
      })
    }
  }

  const setupItems: TemplateSetupItem[] = parsed.setupBlocks.map((b, idx) => ({
    id: b.id || `setup-${idx + 1}`,
    name: b.title || `Setup ${idx + 1}`,
    cwdMode: /submodule/i.test(b.command) ? 'pick-fe' : 'root',
    commands: b.command
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean),
    maskSecrets: b.isSecretLogin,
  }))

  const derivedTabs: TemplateTabConfig[] = []
  const seenTabIds = new Set<string>()
  for (const p of projects) {
    const defTab = defaultTabForKind(p.kind)
    if (!seenTabIds.has(defTab.id)) {
      seenTabIds.add(defTab.id)
      derivedTabs.push(defTab)
    }
  }

  return {
    schemaVersion: 1,
    ...(linkedNoteId ? { linkedNoteId } : {}),
    ...(derivedTabs.length > 0 ? { tabs: derivedTabs } : {}),
    environments,
    variables,
    setupItems,
    projects,
  }
}

export function loadTemplateSchemaFromContent(
  content: string,
  noteId?: string,
): { schema: BuildTemplateSchema; isStructured: boolean } {
  const structured = parseStructuredTemplateJson(content)
  if (structured) {
    return { schema: structured, isStructured: true }
  }
  return {
    schema: convertLegacyHtmlToSchema(content, noteId),
    isStructured: false,
  }
}

export function resolveTemplateVariablesMap(
  schema: BuildTemplateSchema,
  overrides: Record<string, string> = {},
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const v of schema.variables) {
    out[v.key] = overrides[v.key] !== undefined ? overrides[v.key] : v.value
  }
  for (const [k, val] of Object.entries(overrides)) {
    if (!(k in out)) out[k] = val
  }
  return out
}

export function interpolateCommandVars(command: string, varsMap: Record<string, string>): string {
  let out = command
  for (const [key, value] of Object.entries(varsMap)) {
    out = replaceAllLiteral(out, `{{${key}}}`, value)
  }
  return out
}

export function buildStepsForSchemaEnv(
  _schema: BuildTemplateSchema,
  project: TemplateProject,
  envId: string,
  varsMap: Record<string, string>,
): BuildCommandStep[] {
  const envSpec = project.envs.find((e) => e.envId === envId)
  if (!envSpec) return []
  const lines = envSpec.commands.map((c) => c.trim()).filter(Boolean)
  return lines.map((line, idx) => {
    const interpolated = interpolateCommandVars(line, varsMap)
    const isLast = idx === lines.length - 1
    return {
      id: `${project.id}-${envId}-step-${idx + 1}`,
      label: interpolated.length > 44 ? `${interpolated.slice(0, 44)}…` : interpolated,
      command: interpolated,
      ...(isLast ? { completesEnv: envId } : {}),
    }
  })
}

export function buildStepsForSchemaCombo(
  schema: BuildTemplateSchema,
  project: TemplateProject,
  combo: TemplateComboBuild,
  varsMap: Record<string, string>,
): BuildCommandStep[] {
  if (combo.mode === 'custom-steps' && combo.steps.length > 0) {
    return combo.steps
      .filter((s) => s.command.trim().length > 0)
      .map((s, idx) => ({
        id: s.id || `${combo.id}-step-${idx + 1}`,
        label: s.label.trim() || `Step ${idx + 1}`,
        command: interpolateCommandVars(s.command.trim(), varsMap),
        ...(s.completesEnvId ? { completesEnv: s.completesEnvId } : {}),
      }))
  }

  const out: BuildCommandStep[] = []
  for (const envId of combo.envIds) {
    const envSteps = buildStepsForSchemaEnv(schema, project, envId, varsMap)
    out.push(...envSteps)
  }
  return out
}

export function patchSchemaVariables(
  schema: BuildTemplateSchema,
  updates: Record<string, string>,
): { schema: BuildTemplateSchema; changedCount: number } {
  const keys = Object.keys(updates)
  if (keys.length === 0) return { schema, changedCount: 0 }
  let changedCount = 0
  const variables = schema.variables.map((v) => {
    if (!(v.key in updates)) return v
    const nextVal = updates[v.key]
    if (nextVal === v.value) return v
    changedCount += 1
    return {
      ...v,
      value: nextVal,
      isNumeric: /^-?\d+$/.test(nextVal.trim()),
    }
  })
  return changedCount > 0 ? { schema: { ...schema, variables }, changedCount } : { schema, changedCount: 0 }
}

export function renameSchemaVariable(
  schema: BuildTemplateSchema,
  oldKey: string,
  rawNewKey: string,
): { schema: BuildTemplateSchema; changedCount: number } {
  const newKey = sanitizeEnvKey(rawNewKey)
  if (!oldKey || !newKey || oldKey === newKey) return { schema, changedCount: 0 }
  if (schema.variables.some((v) => v.key === newKey)) {
    throw new Error(`Biến "${newKey}" đã tồn tại trong template.`)
  }
  const oldToken = `{{${oldKey}}}`
  const newToken = `{{${newKey}}}`
  let changedCount = 0

  const variables = schema.variables.map((v) => {
    if (v.key !== oldKey) return v
    changedCount += 1
    return { ...v, key: newKey }
  })
  if (changedCount === 0) return { schema, changedCount: 0 }

  const setupItems = schema.setupItems.map((s) => ({
    ...s,
    commands: s.commands.map((c) => replaceAllLiteral(c, oldToken, newToken)),
  }))

  const projects = schema.projects.map((p) => ({
    ...p,
    envs: p.envs.map((e) => ({
      ...e,
      ...(e.versionVarKey === oldKey ? { versionVarKey: newKey } : {}),
      commands: e.commands.map((c) => replaceAllLiteral(c, oldToken, newToken)),
    })),
    combos: p.combos.map((c) => ({
      ...c,
      steps: c.steps.map((st) => ({
        ...st,
        command: replaceAllLiteral(st.command, oldToken, newToken),
      })),
    })),
  }))

  return {
    schema: { ...schema, variables, setupItems, projects },
    changedCount,
  }
}

export function createStarterSchema(preset: 'dual-docker' | 'blank', name = 'PROJECT'): BuildTemplateSchema {
  if (preset === 'blank') {
    return {
      schemaVersion: 1,
      environments: [
        { id: 'sit', label: 'SIT', color: 'amber' },
        { id: 'uat', label: 'UAT', color: 'teal' },
      ],
      variables: [],
      setupItems: [],
      projects: [],
    }
  }

  const slug = slugId(name, 'demo')
  const keyBase = sanitizeEnvKey(name) || 'DEMO'
  return {
    schemaVersion: 2,
    tabs: [
      { id: 'fe', label: 'Frontend', configType: 'docker-build', color: 'sky' },
      { id: 'be', label: 'Backend', configType: 'docker-build', color: 'purple' },
    ],
    environments: [
      { id: 'sit', label: 'SIT', color: 'amber' },
      { id: 'uat', label: 'UAT', color: 'teal' },
    ],
    variables: [
      { key: 'REGISTRY', value: 'cr1.example.com', isNumeric: false, label: 'Docker Registry' },
      { key: `${keyBase}_FE_SIT`, value: '1', isNumeric: true, prefix: '1.0.', projectId: `fe-${slug}`, envId: 'sit' },
      { key: `${keyBase}_FE_UAT`, value: '1', isNumeric: true, prefix: '1.0.', projectId: `fe-${slug}`, envId: 'uat' },
      { key: `${keyBase}_BE_SIT`, value: '1', isNumeric: true, prefix: '1.0.', projectId: `be-${slug}`, envId: 'sit' },
      { key: `${keyBase}_BE_UAT`, value: '1', isNumeric: true, prefix: '1.0.', projectId: `be-${slug}`, envId: 'uat' },
    ],
    setupItems: [
      {
        id: 'docker-login',
        name: 'Docker Login (SIT + UAT)',
        cwdMode: 'root',
        commands: [
          'mkdir -p "$HOME/.docker-sit" "$HOME/.docker-uat"',
          'printf \'{"auths":{},"credHelpers":{"{{REGISTRY}}":""}}\\n\' > "$HOME/.docker-sit/config.json"',
          'printf \'{"auths":{},"credHelpers":{"{{REGISTRY}}":""}}\\n\' > "$HOME/.docker-uat/config.json"',
          'echo "YOUR_SIT_PASSWORD" | docker --config "$HOME/.docker-sit" login {{REGISTRY}} -u sit_user --password-stdin',
          'echo "YOUR_UAT_PASSWORD" | docker --config "$HOME/.docker-uat" login {{REGISTRY}} -u uat_user --password-stdin',
        ],
        maskSecrets: true,
      },
    ],
    projects: [
      {
        id: `fe-${slug}`,
        name: `FE ${name}`,
        group: keyBase,
        kind: 'fe',
        tabId: 'fe',
        configType: 'docker-build',
        relativePath: `${slug}-fe`,
        envs: [
          {
            envId: 'sit',
            versionVarKey: `${keyBase}_FE_SIT`,
            commands: [
              `docker build --platform linux/amd64 --build-arg BUILD_ENV=sit -t {{REGISTRY}}/sit/${slug}-fe:1.0.{{${keyBase}_FE_SIT}} .`,
              `docker --config "$HOME/.docker-sit" push {{REGISTRY}}/sit/${slug}-fe:1.0.{{${keyBase}_FE_SIT}}`,
            ],
          },
          {
            envId: 'uat',
            versionVarKey: `${keyBase}_FE_UAT`,
            commands: [
              `docker build --platform linux/amd64 --build-arg BUILD_ENV=uat -t {{REGISTRY}}/uat/${slug}-fe:1.0.{{${keyBase}_FE_UAT}} .`,
              `docker --config "$HOME/.docker-uat" push {{REGISTRY}}/uat/${slug}-fe:1.0.{{${keyBase}_FE_UAT}}`,
            ],
          },
        ],
        combos: [
          { id: `fe-${slug}-both`, label: 'Build SIT + UAT', envIds: ['sit', 'uat'], mode: 'sequential', steps: [] },
        ],
      },
      {
        id: `be-${slug}`,
        name: `BE ${name}`,
        group: keyBase,
        kind: 'be',
        tabId: 'be',
        configType: 'docker-build',
        relativePath: `BE/${slug}`,
        envs: [
          {
            envId: 'sit',
            versionVarKey: `${keyBase}_BE_SIT`,
            commands: [
              `docker build --platform linux/amd64 --secret "id=maven_settings,src=$HOME/.m2/settings.xml" -t {{REGISTRY}}/sit/${slug}-service:1.0.{{${keyBase}_BE_SIT}} .`,
              `docker --config "$HOME/.docker-sit" push {{REGISTRY}}/sit/${slug}-service:1.0.{{${keyBase}_BE_SIT}}`,
            ],
          },
          {
            envId: 'uat',
            versionVarKey: `${keyBase}_BE_UAT`,
            commands: [
              `docker build --platform linux/amd64 --secret "id=maven_settings,src=$HOME/.m2/settings.xml" -t {{REGISTRY}}/uat/${slug}-service:1.0.{{${keyBase}_BE_UAT}} .`,
              `docker --config "$HOME/.docker-uat" push {{REGISTRY}}/uat/${slug}-service:1.0.{{${keyBase}_BE_UAT}}`,
            ],
          },
        ],
        combos: [
          {
            id: `be-${slug}-both`,
            label: 'Build SIT + UAT',
            envIds: ['sit', 'uat'],
            mode: 'custom-steps',
            steps: [
              {
                id: `be-${slug}-dual-build`,
                label: 'Build Multi-tag (SIT+UAT)',
                command: `docker build --platform linux/amd64 --secret "id=maven_settings,src=$HOME/.m2/settings.xml" -t {{REGISTRY}}/sit/${slug}-service:1.0.{{${keyBase}_BE_SIT}} -t {{REGISTRY}}/uat/${slug}-service:1.0.{{${keyBase}_BE_UAT}} .`,
              },
              {
                id: `be-${slug}-dual-push-sit`,
                label: 'Push SIT',
                command: `docker --config "$HOME/.docker-sit" push {{REGISTRY}}/sit/${slug}-service:1.0.{{${keyBase}_BE_SIT}}`,
                completesEnvId: 'sit',
              },
              {
                id: `be-${slug}-dual-push-uat`,
                label: 'Push UAT',
                command: `docker --config "$HOME/.docker-uat" push {{REGISTRY}}/uat/${slug}-service:1.0.{{${keyBase}_BE_UAT}}`,
                completesEnvId: 'uat',
              },
            ],
          },
        ],
      },
    ],
  }
}

export function createEmptyProject(
  kind: ProjectKind,
  environments: TemplateEnvironment[],
  existingIds: string[],
  existingVarKeys: string[] = [],
  opts?: { tabId?: string; configType?: BuildConfigType },
): { project: TemplateProject; newVars: TemplateVariable[] } {
  const usedIds = new Set(existingIds)
  const usedVars = new Set(existingVarKeys)
  const configType = opts?.configType ?? defaultTabForKind(kind).configType
  const tabId = opts?.tabId ?? kind
  const baseName =
    configType === 'script-runner'
      ? `Script ${existingIds.length + 1}`
      : configType === 'k8s-ops'
        ? `K8s Ops ${existingIds.length + 1}`
        : kind === 'fe'
          ? 'FE Service'
          : kind === 'be'
            ? 'BE Service'
            : `Service ${existingIds.length + 1}`
  const id = ensureUniqueId(baseName, usedIds)
  const varPrefix = sanitizeEnvKey(id)
  const newVars: TemplateVariable[] = []
  const envs: TemplateProjectEnv[] = []

  const seedEnvs = environments.length > 0 ? environments : [{ id: 'sit', label: 'SIT', color: 'amber' as EnvBadgeColor }]
  if (configType === 'script-runner') {
    const firstEnv = seedEnvs[0]
    envs.push({
      envId: firstEnv.id,
      commands: [`echo "Running ${baseName}..."`],
    })
  } else {
    for (const env of seedEnvs) {
      const varKey = ensureUniqueVarKey(`${varPrefix}_${env.id}`, usedVars)
      newVars.push({
        key: varKey,
        value: '1',
        isNumeric: true,
        prefix: '1.0.',
        projectId: id,
        envId: env.id,
      })
      const commands =
        kind === 'fe'
          ? [
              `docker build --platform linux/amd64 --build-arg BUILD_ENV=${env.id} -t cr1.example.com/${env.id}/${id}:1.0.{{${varKey}}} .`,
              `docker --config "$HOME/.docker-${env.id}" push cr1.example.com/${env.id}/${id}:1.0.{{${varKey}}}`,
            ]
          : kind === 'be'
            ? [
                `docker build --platform linux/amd64 --secret "id=maven_settings,src=$HOME/.m2/settings.xml" -t cr1.example.com/${env.id}/${id}:1.0.{{${varKey}}} .`,
                `docker --config "$HOME/.docker-${env.id}" push cr1.example.com/${env.id}/${id}:1.0.{{${varKey}}}`,
              ]
            : [`echo "Deploying ${id} (${env.label}) version {{${varKey}}}"`]

      envs.push({ envId: env.id, versionVarKey: varKey, commands })
    }
  }

  const combos: TemplateComboBuild[] = []
  if (configType === 'docker-build' && seedEnvs.length >= 2) {
    const first = seedEnvs[0]
    const second = seedEnvs[1]
    if (kind === 'be') {
      combos.push({
        id: `${id}-combo`,
        label: `Build ${first.label} + ${second.label}`,
        envIds: [first.id, second.id],
        mode: 'custom-steps',
        steps: [
          {
            id: `${id}-combo-build`,
            label: `Build Multi-tag (${first.label}+${second.label})`,
            command: `docker build --platform linux/amd64 --secret "id=maven_settings,src=$HOME/.m2/settings.xml" -t cr1.example.com/${first.id}/${id}:1.0.{{${newVars[0].key}}} -t cr1.example.com/${second.id}/${id}:1.0.{{${newVars[1].key}}} .`,
          },
          {
            id: `${id}-combo-push-1`,
            label: `Push ${first.label}`,
            command: `docker --config "$HOME/.docker-${first.id}" push cr1.example.com/${first.id}/${id}:1.0.{{${newVars[0].key}}}`,
            completesEnvId: first.id,
          },
          {
            id: `${id}-combo-push-2`,
            label: `Push ${second.label}`,
            command: `docker --config "$HOME/.docker-${second.id}" push cr1.example.com/${second.id}/${id}:1.0.{{${newVars[1].key}}}`,
            completesEnvId: second.id,
          },
        ],
      })
    } else {
      combos.push({
        id: `${id}-combo`,
        label: `Build ${first.label} + ${second.label}`,
        envIds: [first.id, second.id],
        mode: 'sequential',
        steps: [],
      })
    }
  }

  return {
    project: {
      id,
      name: baseName,
      group: 'GENERAL',
      kind,
      tabId,
      configType,
      relativePath: kind === 'be' ? `BE/${id}` : id,
      envs,
      combos,
    },
    newVars,
  }
}
