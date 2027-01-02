import { useMemo } from 'react'
import {
  type BuildTemplateSchema, type TemplateProject, type TemplateVariable
} from '../buildTemplateSchema'
import {
  buildProfilePathEnvEntries, type BuildMachineProfile
} from '../localBuildAgentClient'


interface Options {
  varSearch: string
  activeExpandedProject: TemplateProject | null
  draft: BuildTemplateSchema
  varScopeMode: "all" | "active"
  activeProfile: BuildMachineProfile | undefined
}

export function useTemplateVariables({ varSearch, activeExpandedProject, draft, varScopeMode, activeProfile }: Options) {
  const groupedVariables = useMemo(() => {
    const q = varSearch.trim().toLowerCase()
    const activeEnvVarKeys = new Set(
      activeExpandedProject?.envs.map((pe) => pe.versionVarKey).filter(Boolean) ?? [],
    )
    const filtered = draft.variables.filter((v) => {
      if (varScopeMode === 'active' && activeExpandedProject) {
        const belongsToActive =
          v.projectId === activeExpandedProject.id ||
          !v.projectId ||
          activeEnvVarKeys.has(v.key)
        if (!belongsToActive) return false
      }
      if (q) {
        const hay = `${v.key} ${v.value} ${v.prefix || ''}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    const globals: TemplateVariable[] = []
    const byProject = new Map<string, TemplateVariable[]>()
    for (const v of filtered) {
      if (!v.projectId) {
        globals.push(v)
        continue
      }
      const list = byProject.get(v.projectId) ?? []
      list.push(v)
      byProject.set(v.projectId, list)
    }

    const groups: Array<{ id: string; label: string; isGlobal: boolean; items: TemplateVariable[] }> = []
    if (globals.length > 0) {
      groups.push({ id: '__global__', label: 'Biến dùng chung (Global)', isGlobal: true, items: globals })
    }
    const projectMap = new Map(draft.projects.map((p) => [p.id, p]))
    for (const [pid, items] of byProject.entries()) {
      const proj = projectMap.get(pid)
      groups.push({
        id: pid,
        label: proj ? `${proj.name}${proj.group ? ` · ${proj.group}` : ''}` : pid,
        isGlobal: false,
        items,
      })
    }
    return { totalShown: filtered.length, groups }
  }, [activeExpandedProject, draft.projects, draft.variables, varScopeMode, varSearch])

  const overrideCount = activeProfile ? Object.keys(activeProfile.pathOverrides ?? {}).length : 0
  const editorPathEnvEntries = useMemo(
    () => (activeProfile ? buildProfilePathEnvEntries(activeProfile, draft.projects) : []),
    [activeProfile, draft.projects],
  )
  const projectPathEnvMap = useMemo(() => {
    const map = new Map<string, (typeof editorPathEnvEntries)[number]>()
    for (const entry of editorPathEnvEntries) {
      if (entry.projectId) map.set(entry.projectId, entry)
    }
    return map
  }, [editorPathEnvEntries])
  const visiblePathEnvEntries = useMemo(() => {
    const q = varSearch.trim().toLowerCase()
    return editorPathEnvEntries.filter((entry) => {
      if (varScopeMode === 'active' && activeExpandedProject) {
        if (entry.scope !== 'workspace-root' && entry.projectId !== activeExpandedProject.id) {
          return false
        }
      }
      if (q) {
        const hay = `${entry.key} ${entry.projectName || ''} ${entry.resolvedPath}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [activeExpandedProject, editorPathEnvEntries, varScopeMode, varSearch])

  return { overrideCount, projectPathEnvMap, groupedVariables, visiblePathEnvEntries }
}
