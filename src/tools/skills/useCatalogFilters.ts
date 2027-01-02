import { useMemo, useState } from 'react'
import {
  SKILL_CATEGORIES, type SkillItem
} from './types'

interface Options {
  exportedSkills: SkillItem[]
}

export function useCatalogFilters({ exportedSkills }: Options) {
  const [search, setSearch] = useState('')
  const [treeFilter, setTreeFilter] = useState('')
  const [activeDomain, setActiveDomain] = useState<string>('All')

  const domainCounts = useMemo(() => {
    const counts = new Map<string, number>()
    counts.set('All', exportedSkills.length)
    for (const cat of SKILL_CATEGORIES) counts.set(cat, 0)
    for (const s of exportedSkills) {
      counts.set(s.category, (counts.get(s.category) ?? 0) + 1)
    }
    return counts
  }, [exportedSkills])

  const visibleDomains = useMemo(
    () => SKILL_CATEGORIES.filter((cat) => (domainCounts.get(cat) ?? 0) > 0),
    [domainCounts],
  )

  const filteredSkills = useMemo(() => {
    const q = search.trim().toLowerCase()
    return exportedSkills.filter((skill) => {
      if (activeDomain !== 'All' && skill.category !== activeDomain) {
        return false
      }
      if (!q) return true
      const triggerText = (skill.trigger || skill.description).toLowerCase()
      return (
        skill.name.toLowerCase().includes(q) ||
        skill.slug.toLowerCase().includes(q) ||
        skill.category.toLowerCase().includes(q) ||
        (skill.stack?.toLowerCase().includes(q) ?? false) ||
        triggerText.includes(q) ||
        skill.repoUrl.toLowerCase().includes(q) ||
        skill.tags.some((t) => t.toLowerCase().includes(q))
      )
    })
  }, [exportedSkills, search, activeDomain])

  const groupedFilteredSkills = useMemo(() => {
    const ordered: string[] = [...SKILL_CATEGORIES]
    for (const s of filteredSkills) {
      if (!ordered.includes(s.category)) ordered.push(s.category)
    }
    return ordered
      .map((category) => ({
        category,
        items: filteredSkills.filter((s) => s.category === category),
      }))
      .filter((g) => g.items.length > 0)
  }, [filteredSkills])

  return {
    treeFilter, setActiveDomain, activeDomain, visibleDomains, domainCounts, search,
    setSearch, setTreeFilter, groupedFilteredSkills,
  }
}
