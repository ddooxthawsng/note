export const loadNotesToolLayout = () => import('@/tools/notes/NotesToolLayout')
export const loadNotesPage = () => import('@/tools/notes/pages/NotesPage')
export const loadFavoritesPage = () => import('@/tools/notes/pages/FavoritesPage')
export const loadTrashPage = () => import('@/tools/notes/pages/TrashPage')
export const loadTasksPage = () => import('@/tools/notes/tasks/pages/TasksPage')
export const loadCloudflareMonitorPage = () => import('@/app/pages/CloudflareMonitorPage')
export const loadSettingsPage = () => import('@/app/pages/SettingsPage')
export const loadUserManagementPage = () => import('@/app/pages/UserManagementPage')
export const loadDownloadAppPage = () => import('@/app/pages/DownloadAppPage')
export const loadShareNotePage = () => import('@/tools/notes/pages/ShareNotePage')
export const loadStorageToolPage = () => import('@/tools/storage/StorageToolPage')
export const loadSkillsToolPage = () => import('@/tools/skills/SkillsToolPage')
export const loadChatToolPage = () => import('@/tools/chat/ChatToolPage')
export const loadTrendingToolPage = () => import('@/tools/trending/TrendingToolPage')
export const loadAiChatToolPage = () => import('@/tools/ai/AiChatToolPage')
export const loadDocumentToMarkdownPage = () => import('@/tools/markdown/DocumentToMarkdownPage')
export const loadJiraToolsPage = () => import('@/tools/jira/JiraToolsPage')
export const loadBuildToolPage = () => import('@/tools/build/BuildToolPage')
export const loadPodApiToolPage = () => import('@/tools/pod-api/PodApiToolPage')
export const loadLogAnalyzerPage = () => import('@/tools/logs/LogAnalyzerPage')

const ROUTE_PREFETCHERS: Array<{ prefix: string; loaders: Array<() => Promise<unknown>> }> = [
  { prefix: '/tools/notes', loaders: [loadNotesToolLayout, loadNotesPage] },
  { prefix: '/tools/build', loaders: [loadBuildToolPage] },
  { prefix: '/tools/pod-api', loaders: [loadPodApiToolPage] },
  { prefix: '/tools/logs', loaders: [loadLogAnalyzerPage] },
  { prefix: '/tools/chat', loaders: [loadChatToolPage] },
  { prefix: '/tools/storage', loaders: [loadStorageToolPage] },
  { prefix: '/tools/ai', loaders: [loadAiChatToolPage] },
  { prefix: '/tools/skills', loaders: [loadSkillsToolPage] },
  { prefix: '/tools/trending', loaders: [loadTrendingToolPage] },
  { prefix: '/tools/markdown', loaders: [loadDocumentToMarkdownPage] },
  { prefix: '/tools/jira', loaders: [loadJiraToolsPage] },
  { prefix: '/settings', loaders: [loadSettingsPage] },
  { prefix: '/admin/users', loaders: [loadUserManagementPage] },
  { prefix: '/admin/cloudflare', loaders: [loadCloudflareMonitorPage] },
  { prefix: '/download', loaders: [loadDownloadAppPage] },
]

const prefetchedPrefixes = new Set<string>()

export function prefetchRoute(href: string): void {
  if (!href) return
  const clean = href.split('?')[0]
  const entry = ROUTE_PREFETCHERS.find(
    (item) => clean === item.prefix || clean.startsWith(`${item.prefix}/`),
  )
  if (!entry || prefetchedPrefixes.has(entry.prefix)) return
  prefetchedPrefixes.add(entry.prefix)
  for (const loader of entry.loaders) {
    void loader().catch(() => {
      prefetchedPrefixes.delete(entry.prefix)
    })
  }
}
