import { useCallback, useMemo } from 'react'
import toast from 'react-hot-toast'
import {
  computeNextVersion, incrementNumericString
} from './buildNoteParser'
import {
  resolveTemplateVariablesMap
} from './buildTemplateSchema'
import {
  buildProfilePathEnvEntries,
  buildProfilePathEnvMap
} from './localBuildAgentClient'
import {
  type CloudK8sConfigMeta,
  type CloudSharedEnvItem
} from './buildApiClient'
import {
  compareSchemaWithK8sImages, type K8sDiscoveredImage,
  type K8sDriftItem, type RecentBuildRecord
} from './k8sVersionCheck'
import { type PlannedVarInfo } from './components/BuildTargetCard'
import type { useBuildStore } from './useBuildStore'
import type { useBuildTemplate } from './useBuildTemplate'

interface Options {
  cloudSharedEnv: CloudSharedEnvItem[]
  k8sImagesByEnv: Record<string, K8sDiscoveredImage[]>
  recentBuilds: Record<string, RecentBuildRecord>
  cloudK8sConfigs: CloudK8sConfigMeta[]
  profiles: Pick<ReturnType<typeof useBuildStore>,
    'storeState' | 'effectiveProfile'
    | 'activeNoteId'
  >
  template: Pick<ReturnType<typeof useBuildTemplate>,
    'schema' | 'varOverrides'
    | 'templateCurrentVarsRef'
  >
}

export function useBuildVars({ cloudSharedEnv, k8sImagesByEnv, recentBuilds, cloudK8sConfigs, profiles, template }: Options) {
  const {
    storeState, effectiveProfile, activeNoteId
  } = profiles
  const {
    schema, varOverrides, templateCurrentVarsRef
  } = template
  const plannedVarsMap = useMemo<Record<string, PlannedVarInfo>>(() => {
    const out: Record<string, PlannedVarInfo> = {}
    for (const v of schema.variables) {
      const hasOverride = varOverrides[v.key] !== undefined
      if (v.isNumeric) {
        const computed = computeNextVersion(v.value, storeState.versionStrategy)
        const buildValue = hasOverride ? varOverrides[v.key] : computed.buildVersion
        const savedValue = hasOverride
          ? storeState.versionStrategy === 'bump-then-build'
            ? varOverrides[v.key]
            : incrementNumericString(varOverrides[v.key], 1) ?? varOverrides[v.key]
          : computed.savedVersion
        out[v.key] = {
          key: v.key,
          prefix: v.prefix || '',
          currentValue: v.value,
          buildValue,
          savedValue,
          isNumeric: true,
        }
      } else {
        const val = hasOverride ? varOverrides[v.key] : v.value
        out[v.key] = {
          key: v.key,
          prefix: v.prefix || '',
          currentValue: v.value,
          buildValue: val,
          savedValue: val,
          isNumeric: false,
        }
      }
    }
    return out
  }, [schema.variables, storeState.versionStrategy, varOverrides])

  const profilePathEnvEntries = useMemo(
    () => buildProfilePathEnvEntries(effectiveProfile, schema.projects),
    [effectiveProfile, schema.projects],
  )
  const profilePathEnvMap = useMemo(
    () => buildProfilePathEnvMap(profilePathEnvEntries),
    [profilePathEnvEntries],
  )
  const sharedEnvMap = useMemo(() => {
    const map: Record<string, string> = {}
    for (const item of cloudSharedEnv) {
      if (item.isSecret && !item.envValue) continue
      map[item.envKey] = item.envValue
    }
    return map
  }, [cloudSharedEnv])

  const effectiveTerminalEnvVars = useMemo(
    () => ({
      ...sharedEnvMap,
      ...profilePathEnvMap,
      ...(effectiveProfile.envVars ?? {}),
    }),
    [effectiveProfile.envVars, profilePathEnvMap, sharedEnvMap],
  )

  const resolvedBuildVars = useMemo(() => {
    const base = resolveTemplateVariablesMap(schema)
    const plannedOverrides: Record<string, string> = {}
    for (const [key, info] of Object.entries(plannedVarsMap)) {
      plannedOverrides[key] = info.buildValue
    }
    return {
      ...sharedEnvMap,
      ...base,
      ...profilePathEnvMap,
      ...(effectiveProfile.envVars ?? {}),
      ...plannedOverrides,
    }
  }, [effectiveProfile.envVars, plannedVarsMap, profilePathEnvMap, schema, sharedEnvMap])

  // Compare K8s tags against SAVED template vars (never bumped build vars!)
  const templateCurrentVars = useMemo(() => resolveTemplateVariablesMap(schema), [schema])
  templateCurrentVarsRef.current = templateCurrentVars
  const k8sDriftItems = useMemo(
    () =>
      compareSchemaWithK8sImages(schema, templateCurrentVars, k8sImagesByEnv, {
        recentBuilds,
      }),
    [k8sImagesByEnv, recentBuilds, schema, templateCurrentVars],
  )
  const k8sDriftByProject = useMemo(() => {
    const map: Record<string, Record<string, K8sDriftItem>> = {}
    for (const item of k8sDriftItems) {
      if (!map[item.projectId]) map[item.projectId] = {}
      map[item.projectId][item.envId] = item
    }
    return map
  }, [k8sDriftItems])
  const k8sDiffCount = useMemo(
    () =>
      k8sDriftItems.filter(
        (i) =>
          i.status === 'k8s-ahead' ||
          i.status === 'pending-deploy' ||
          i.status === 'template-ahead' ||
          i.status === 'diff',
      ).length,
    [k8sDriftItems],
  )
  const cloudK8sByEnv = useMemo(() => {
    const map: Record<string, CloudK8sConfigMeta> = {}
    for (const c of cloudK8sConfigs) {
      if (c.configId === activeNoteId) map[c.envId] = c
    }
    return map
  }, [activeNoteId, cloudK8sConfigs])

  const hasUnpinnedK8sEnv = useMemo(
    () =>
      schema.environments.some((e) => {
        const cfg = effectiveProfile.k8sConfigs?.[e.id]
        const cloud = cloudK8sByEnv[e.id]
        return !(cfg?.fileContent || '').trim() && !(cfg?.path || '').trim() && !cloud?.hasContent
      }),
    [cloudK8sByEnv, effectiveProfile.k8sConfigs, schema.environments],
  )

  const copyTextStable = useCallback(async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(`Đã copy ${label}!`)
    } catch {
      toast.error('Không thể copy tự động')
    }
  }, [])

  return {
    cloudK8sByEnv, templateCurrentVars, copyTextStable, effectiveTerminalEnvVars,
    k8sDriftByProject, plannedVarsMap, resolvedBuildVars, profilePathEnvMap, k8sDiffCount,
    hasUnpinnedK8sEnv, profilePathEnvEntries, k8sDriftItems,
  }
}
