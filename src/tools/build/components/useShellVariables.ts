import { useMemo, useState } from 'react'
import {
  type CloudSharedEnvItem
} from '../buildApiClient'
import {
  extractCurlMethod,
  extractCurlUrl, resolveCommandVariables
} from '../curlParser'
import { SECRET_KEY_RE } from './shellTemplates'
import type { VarMeta } from './shellTemplates'
import type { useShellDraft } from './useShellDraft'

interface Options {
  sharedEnv: CloudSharedEnvItem[]
  profileEnvVars: Record<string, string>
  pathEnvMap: Record<string, string>
  templateVars: Record<string, string>
  mode: "all" | "shell-only" | "api-only"
  effectiveEnvFilter: "ALL" | "sit" | "uat"
  draft: Pick<ReturnType<typeof useShellDraft>,
    'targetMode' | 'podTarget' | 'varTab' | 'draftCommand'
    | 'draftKind'
  >
}

export function useShellVariables({ sharedEnv, profileEnvVars, pathEnvMap, templateVars, mode, effectiveEnvFilter, draft }: Options) {
  const {
    targetMode, podTarget, varTab, draftCommand, draftKind
  } = draft
  const [showAllEnvVars, setShowAllEnvVars] = useState(false)

  // Merge all 4 variable sources with exact precedence:
  // sharedEnv (lowest) < profileEnvVars < pathEnvMap < templateVars (highest)
  const { varMetaList, mergedVars, secretKeySet, secretValues } = useMemo(() => {
    const map = new Map<string, VarMeta>()
    const secrets = new Set<string>()
    const rawSecretValues: string[] = []

    for (const item of sharedEnv) {
      if (item.isSecret && item.envValue.length >= 3) {
        rawSecretValues.push(item.envValue)
      }
      map.set(item.envKey, {
        key: item.envKey,
        value: item.envValue,
        source: 'shared',
        isSecret: item.isSecret,
      })
    }
    for (const [k, v] of Object.entries(profileEnvVars)) {
      const isSecret = SECRET_KEY_RE.test(k)
      if (isSecret && v.length >= 3) rawSecretValues.push(v)
      map.set(k, { key: k, value: v, source: 'profile', isSecret })
    }
    for (const [k, v] of Object.entries(pathEnvMap)) {
      map.set(k, { key: k, value: v, source: 'path', isSecret: false })
    }
    for (const [k, v] of Object.entries(templateVars)) {
      map.set(k, { key: k, value: v, source: 'template', isSecret: false })
    }

    const vars: Record<string, string> = {}
    const list: VarMeta[] = []
    for (const meta of map.values()) {
      vars[meta.key] = meta.value
      list.push(meta)
      if (meta.isSecret) secrets.add(meta.key)
    }

    return {
      varMetaList: list,
      mergedVars: vars,
      secretKeySet: secrets,
      secretValues: Array.from(new Set(rawSecretValues)),
    }
  }, [pathEnvMap, profileEnvVars, sharedEnv, templateVars])

  const activeEnvForVars =
    mode === 'api-only' && targetMode === 'pod'
      ? (podTarget.envId || '').trim().toLowerCase()
      : effectiveEnvFilter !== 'ALL'
        ? effectiveEnvFilter
        : ''

  const filteredVars = useMemo(() => {
    const bySource =
      varTab === 'all'
        ? varMetaList
        : varTab === 'shared'
          ? varMetaList.filter((v) => v.source === 'shared' || v.source === 'profile')
          : varTab === 'template'
            ? varMetaList.filter((v) => v.source === 'template')
            : varMetaList.filter((v) => v.source === 'path')
    if (mode !== 'api-only' || showAllEnvVars) return bySource
    if (activeEnvForVars === 'sit') {
      return bySource.filter((v) => !/_UAT$/i.test(v.key))
    }
    if (activeEnvForVars === 'uat') {
      return bySource.filter((v) => !/_SIT$/i.test(v.key))
    }
    return bySource
  }, [activeEnvForVars, mode, showAllEnvVars, varMetaList, varTab])

  const varCounts = useMemo(
    () => ({
      all: varMetaList.length,
      shared: varMetaList.filter((v) => v.source === 'shared' || v.source === 'profile').length,
      template: varMetaList.filter((v) => v.source === 'template').length,
      path: varMetaList.filter((v) => v.source === 'path').length,
    }),
    [varMetaList],
  )

  const resolvedPreview = useMemo(
    () => resolveCommandVariables(draftCommand, mergedVars, secretKeySet, secretValues),
    [draftCommand, mergedVars, secretKeySet, secretValues],
  )

  const curlSummary = useMemo(() => {
    if (draftKind !== 'curl' || !draftCommand.trim()) return null
    return {
      method: extractCurlMethod(draftCommand),
      url: extractCurlUrl(draftCommand),
    }
  }, [draftCommand, draftKind])

  return {
    varCounts, mergedVars, secretValues, secretKeySet, resolvedPreview, varMetaList,
    filteredVars, activeEnvForVars, setShowAllEnvVars, showAllEnvVars, curlSummary,
  }
}
