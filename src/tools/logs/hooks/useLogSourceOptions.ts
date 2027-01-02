import type { CloudK8sConfigMeta } from '@/tools/build/buildApiClient'
import { isBuildTemplateNote } from '@/tools/build/buildNoteParser'
import type { UseLogK8sStreamParams } from './useLogK8sStream'
import { useMemo } from 'react'
import type { SelectOption } from '@/shared/components/CustomSelect'
import {
  type K8sPickerHistoryStore
} from '../k8sPickerHistory'

interface Options {
  configOptions: { value: string; label: string; }[]
  k8sHistory: K8sPickerHistoryStore
  envCountsByConfig: Record<string, number>
  resolvedNamespace: string
  namespaces: string[]
  recentNamespaces: string[]
}

export function useLogSourceOptions({
  configOptions,
  k8sHistory,
  envCountsByConfig,
  resolvedNamespace,
  namespaces,
  recentNamespaces,
}: Options) {
  const groupedConfigOptions: SelectOption[] = useMemo(() => {
    if (configOptions.length === 0) {
      return [{ label: 'Chưa có cấu hình K8s', value: '', disabled: true }]
    }
    const recentSet = new Set(k8sHistory.recentConfigIds)
    const recentItems: SelectOption[] = []
    const otherItems: SelectOption[] = []
    for (const cfg of configOptions) {
      const envCount = envCountsByConfig[cfg.value]
      const item: SelectOption = {
        value: cfg.value,
        label: cfg.label,
        meta: typeof envCount === 'number' ? `${envCount} env` : undefined,
        keywords: cfg.value,
        group: recentSet.has(cfg.value) ? 'Gần đây' : 'Tất cả cấu hình',
      }
      if (recentSet.has(cfg.value)) recentItems.push(item)
      else otherItems.push(item)
    }
    recentItems.sort(
      (a, b) => k8sHistory.recentConfigIds.indexOf(a.value) - k8sHistory.recentConfigIds.indexOf(b.value),
    )
    return [...recentItems, ...otherItems]
  }, [configOptions, envCountsByConfig, k8sHistory.recentConfigIds])
  const groupedNamespaceOptions: SelectOption[] = useMemo(() => {
    const allLabel = resolvedNamespace ? `Mặc định (${resolvedNamespace})` : 'Tất cả Namespace'
    const allOption: SelectOption = {
      value: '',
      label: allLabel,
      keywords: resolvedNamespace ? `default mac dinh all ${resolvedNamespace}` : 'all tat ca default',
    }
    const uniqueNs = Array.from(new Set(namespaces))
    const recentSet = new Set(recentNamespaces)
    const recentItems: SelectOption[] = []
    const otherItems: SelectOption[] = []
    for (const ns of uniqueNs) {
      const item: SelectOption = {
        value: ns,
        label: ns,
        group: recentSet.has(ns) ? 'Gần đây' : 'Tất cả Namespace',
      }
      if (recentSet.has(ns)) recentItems.push(item)
      else otherItems.push(item)
    }
    recentItems.sort((a, b) => recentNamespaces.indexOf(a.value) - recentNamespaces.indexOf(b.value))
    return [allOption, ...recentItems, ...otherItems]
  }, [namespaces, recentNamespaces, resolvedNamespace])

  return {
    groupedConfigOptions,
    groupedNamespaceOptions,
  }
}

export function useLogConfigOptions(
  k8sConfigs: CloudK8sConfigMeta[],
  storeNotes: UseLogK8sStreamParams['storeNotes'],
  selectedConfigId: string,
) {
  const configOptions = useMemo(() => {
    const ids = Array.from(new Set(k8sConfigs.map((c) => c.configId)))
    const noteMap = new Map(
      storeNotes.filter((n) => isBuildTemplateNote(n)).map((n) => [n.id, n.title || n.id]),
    )
    return ids.map((id) => ({
      value: id,
      label: noteMap.get(id) || `Config ${id.slice(0, 8)}`,
    }))
  }, [k8sConfigs, storeNotes])

  const envCountsByConfig = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const c of k8sConfigs) {
      counts[c.configId] = (counts[c.configId] ?? 0) + 1
    }
    return counts
  }, [k8sConfigs])

  const configLabelById = useMemo(() => {
    const map: Record<string, string> = {}
    for (const o of configOptions) map[o.value] = o.label
    return map
  }, [configOptions])

  const envOptions = useMemo(
    () => k8sConfigs.filter((c) => c.configId === selectedConfigId),
    [k8sConfigs, selectedConfigId],
  )

  return { configOptions, envCountsByConfig, configLabelById, envOptions }
}
