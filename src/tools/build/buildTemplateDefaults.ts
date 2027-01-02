import {
  sanitizeEnvKey
} from './buildNoteParser.ts'
import type {
  EnvBadgeColor,
  ProjectKind,
  BuildConfigType,
  TemplateTabConfig,
  TemplateEnvironment,
  TemplateVariable,
  TemplateProjectEnv,
  TemplateComboBuild,
  TemplateProject,
  BuildTemplateSchema,
} from './buildTemplateSchema.ts'

export function defaultTabForKind(kind: ProjectKind): TemplateTabConfig {
  if (kind === 'fe') return { id: 'fe', label: 'Frontend', configType: 'docker-build', color: 'sky' }
  if (kind === 'be') return { id: 'be', label: 'Backend', configType: 'docker-build', color: 'purple' }
  if (kind === 'mobile') return { id: 'mobile', label: 'Mobile', configType: 'docker-build', color: 'rose' }
  if (kind === 'infra') return { id: 'infra', label: 'Infra / K8s', configType: 'k8s-ops', color: 'amber' }
  return { id: 'custom', label: 'Script', configType: 'script-runner', color: 'emerald' }
}


export function slugId(raw: string, fallback = 'item'): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned || fallback
}

export function ensureUniqueId(base: string, used: Set<string>): string {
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

export function ensureUniqueVarKey(base: string, used: Set<string>): string {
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
