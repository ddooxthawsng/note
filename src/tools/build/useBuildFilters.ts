import { useEffect, useMemo, useState } from 'react'
import {
  isVisibleOnHome, resolveProjectTabId,
  resolveSchemaTabs, type BuildTemplateSchema
} from './buildTemplateSchema'

interface Options {
  schema: BuildTemplateSchema
}

export function useBuildFilters({ schema }: Options) {
  const [kindFilter, setKindFilter] = useState<string>('all')
  const [groupFilter, setGroupFilter] = useState<string>('ALL')
  const [selectedSetupProjectId, setSelectedSetupProjectId] = useState('')
  const [searchQuery, setSearchQuery] = useState('')

  const schemaTabs = useMemo(() => resolveSchemaTabs(schema), [schema])
  const tabMap = useMemo(() => new Map(schemaTabs.map((t) => [t.id, t])), [schemaTabs])
  const homeTabs = useMemo(() => schemaTabs.filter(isVisibleOnHome), [schemaTabs])
  const homeProjects = useMemo(
    () =>
      schema.projects.filter((p) => {
        if (!isVisibleOnHome(p)) return false
        const tab = tabMap.get(resolveProjectTabId(p, schemaTabs))
        return tab ? isVisibleOnHome(tab) : true
      }),
    [schema.projects, schemaTabs, tabMap],
  )
  const hiddenHomeCount = schema.projects.length - homeProjects.length
  const moduleGroups = useMemo(
    () => Array.from(new Set(homeProjects.map((p) => p.group).filter(Boolean))),
    [homeProjects],
  )
  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return homeProjects.filter((p) => {
      if (kindFilter !== 'all' && resolveProjectTabId(p, schemaTabs) !== kindFilter) return false
      if (groupFilter !== 'ALL' && p.group !== groupFilter) return false
      if (q && !p.name.toLowerCase().includes(q) && !p.group.toLowerCase().includes(q) && !p.relativePath.toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [homeProjects, schemaTabs, kindFilter, groupFilter, searchQuery])

  const feProjects = useMemo(() => schema.projects.filter((p) => p.kind === 'fe'), [schema.projects])
  useEffect(() => {
    if (!selectedSetupProjectId && (feProjects[0] || schema.projects[0])) {
      setSelectedSetupProjectId((feProjects[0] || schema.projects[0]).id)
    }
  }, [feProjects, schema.projects, selectedSetupProjectId])

  const visibleSetupItems = useMemo(
    () => schema.setupItems.filter(isVisibleOnHome),
    [schema.setupItems],
  )

  return {
    setKindFilter, setGroupFilter, homeProjects, visibleSetupItems, kindFilter, homeTabs,
    schemaTabs, moduleGroups, groupFilter, searchQuery, setSearchQuery, filteredProjects,
    hiddenHomeCount, tabMap, feProjects, selectedSetupProjectId, setSelectedSetupProjectId,
  }
}
