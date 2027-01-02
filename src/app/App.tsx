import { Suspense, lazy, useEffect } from 'react'
import { Routes, Route, Navigate, Link, useParams } from 'react-router-dom'
import { ArrowLeft, ShieldAlert } from 'lucide-react'
import { useAuthInit, useAuth } from '@/shared/hooks/useAuth'
import { useNetworkStore } from '@/shared/store/networkStore'
import {
  FEATURE_PERMISSION_META,
  hasFeaturePermission,
  isStaffAdmin,
  isSuperAdmin,
  type FeaturePermissionKey,
} from '@/shared/utils/permissions'
import ProtectedRoute from '@/shared/components/ProtectedRoute'
import { GlobalDialogHost, Skeleton, TooltipProvider } from '@/shared/ui'
import { MotionProvider } from '@/shared/motion'
import AppLayout from '@/app/layout/AppLayout'
import ToolsDashboardPage from '@/app/pages/ToolsDashboardPage'
import LoginPage from '@/features/auth/pages/LoginPage'
import SignupPage from '@/features/auth/pages/SignupPage'
import ForgotPasswordPage from '@/features/auth/pages/ForgotPasswordPage'

import {
  loadAiChatToolPage,
  loadBuildToolPage,
  loadAgentWorkspacePage,
  loadChatToolPage,
  loadDocumentToMarkdownPage,
  loadDownloadAppPage,
  loadJiraToolsPage,
  loadLogAnalyzerPage,
  loadNotesPage,
  loadNotesToolLayout,
  loadPodApiToolPage,
  loadSettingsPage,
  loadShareNotePage,
  loadSkillsToolPage,
  loadStorageToolPage,
  loadTasksPage,
  loadTrashPage,
} from '@/app/navigation/routePrefetch'

const NotesToolLayout = lazy(loadNotesToolLayout)
const NotesPage = lazy(loadNotesPage)
const TrashPage = lazy(loadTrashPage)
const TasksPage = lazy(loadTasksPage)
const SettingsPage = lazy(loadSettingsPage)
const DownloadAppPage = lazy(loadDownloadAppPage)
const ShareNotePage = lazy(loadShareNotePage)
const StorageToolPage = lazy(loadStorageToolPage)
const SkillsToolPage = lazy(loadSkillsToolPage)
const ChatToolPage = lazy(loadChatToolPage)
const AiChatToolPage = lazy(loadAiChatToolPage)
const DocumentToMarkdownPage = lazy(loadDocumentToMarkdownPage)
const JiraToolsPage = lazy(loadJiraToolsPage)
const BuildToolPage = lazy(loadBuildToolPage)
const AgentWorkspacePage = lazy(loadAgentWorkspacePage)
const PodApiToolPage = lazy(loadPodApiToolPage)
const LogAnalyzerPage = lazy(loadLogAnalyzerPage)

function RouteFallback() {
  return (
    <div className="flex flex-1 flex-col gap-4 p-4 sm:p-6">
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-8 w-24" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
      </div>
      <Skeleton className="h-48 rounded-xl" />
    </div>
  )
}

/** Redirect already-authenticated users away from auth pages. */
function PublicOnly({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  if (loading) return null
  return user ? <Navigate to="/" replace /> : <>{children}</>
}

function FeatureGuard({
  feature,
  anyOf,
  label,
  children,
}: {
  feature?: FeaturePermissionKey
  anyOf?: FeaturePermissionKey[]
  label?: string
  children: React.ReactNode
}) {
  const { user, loading } = useAuth()
  if (loading) return null
  const allowed = anyOf
    ? anyOf.some((key) => hasFeaturePermission(user, key))
    : feature
      ? hasFeaturePermission(user, feature)
      : true
  if (!allowed) {
    const metaLabel = (key: FeaturePermissionKey) =>
      FEATURE_PERMISSION_META.find((item) => item.key === key)?.label ?? key
    const description = anyOf ? (
      <>
        Chức năng <strong>{label ?? anyOf.map(metaLabel).join(' / ')}</strong> yêu cầu một trong các quyền:{' '}
        {anyOf.map((key, idx) => (
          <span key={key}>
            {idx > 0 ? ' hoặc ' : ''}
            <strong>{metaLabel(key)}</strong>
          </span>
        ))}
        . Vui lòng liên hệ Admin để được cấp quyền.
      </>
    ) : (
      <>
        Chức năng <strong>{label ?? (feature ? metaLabel(feature) : '')}</strong> hiện đang bị khóa đối với tài khoản của bạn. Vui lòng liên hệ Admin để được cấp quyền.
      </>
    )
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border border-line bg-panel p-6 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-lg bg-status-warn-soft text-status-warn">
            <ShieldAlert size={22} />
          </div>
          <h2 className="text-base font-semibold text-ink">
            Bạn chưa được Admin cấp quyền sử dụng chức năng này
          </h2>
          <p className="mt-2 text-sm text-ink-muted">{description}</p>
          <Link
            to="/"
            className="mt-5 inline-flex h-9 items-center justify-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-accent-ink transition-colors hover:bg-accent-hover"
          >
            <ArrowLeft size={16} />
            Quay lại Dashboard
          </Link>
        </div>
      </div>
    )
  }
  return <>{children}</>
}

function LegacyFolderRedirect() {
  const { folderId } = useParams<{ folderId: string }>()
  return <Navigate to={`/tools/notes/folder/${folderId}`} replace />
}

export default function App() {
  useAuthInit()
  const { user } = useAuth()
  useEffect(() => useNetworkStore.getState().init(), [])

  return (
    <MotionProvider>
      <TooltipProvider delayDuration={300}>
        <Suspense fallback={<RouteFallback />}>
        <Routes>
        <Route path="/login" element={<PublicOnly><LoginPage /></PublicOnly>} />
        <Route path="/signup" element={<PublicOnly><SignupPage /></PublicOnly>} />
        <Route
          path="/forgot-password"
          element={<PublicOnly><ForgotPasswordPage /></PublicOnly>}
        />
        <Route path="/share/:noteId" element={<ShareNotePage />} />

        <Route
          element={
            <ProtectedRoute>
              <AppLayout />
            </ProtectedRoute>
          }
        >
          <Route path="/" element={<ToolsDashboardPage />} />
          <Route
            path="/tools/notes"
            element={
              <FeatureGuard feature="notes">
                <NotesToolLayout />
              </FeatureGuard>
            }
          >
            <Route index element={<NotesPage />} />
            <Route path="folder/:folderId" element={<NotesPage />} />
            <Route path="favorites" element={<NotesPage favoritesOnly />} />
            <Route path="tasks" element={<TasksPage />} />
            <Route path="trash" element={<TrashPage />} />
          </Route>
          <Route
            path="/tools/storage"
            element={
              <FeatureGuard feature="storage">
                <StorageToolPage />
              </FeatureGuard>
            }
          />
          <Route path="/tools/telegram" element={<Navigate to="/tools/storage" replace />} />
          <Route
            path="/tools/skills"
            element={
              <FeatureGuard feature="skills">
                <SkillsToolPage />
              </FeatureGuard>
            }
          />
          <Route
            path="/tools/chat"
            element={
              <FeatureGuard feature="chat">
                <ChatToolPage />
              </FeatureGuard>
            }
          />
          <Route
            path="/tools/ai"
            element={
              <FeatureGuard feature="ai">
                <AiChatToolPage />
              </FeatureGuard>
            }
          />
          <Route
            path="/tools/markdown"
            element={
              <FeatureGuard feature="docToMarkdown">
                <DocumentToMarkdownPage />
              </FeatureGuard>
            }
          />
          <Route path="/tools/tasks" element={<Navigate to="/tools/notes/tasks" replace />} />
          <Route path="/folder/:folderId" element={<LegacyFolderRedirect />} />
          <Route path="/favorites" element={<Navigate to="/tools/notes/favorites" replace />} />
          <Route path="/tasks" element={<Navigate to="/tools/notes/tasks" replace />} />
          <Route path="/trash" element={<Navigate to="/tools/notes/trash" replace />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/tools/jira" element={<JiraToolsPage />} />
          <Route
            path="/tools/agent-workspace/*"
            element={
              <FeatureGuard feature="agentWorkspace">
                <AgentWorkspacePage />
              </FeatureGuard>
            }
          />
          <Route
            path="/tools/build"
            element={
              <FeatureGuard feature="buildTool">
                <BuildToolPage />
              </FeatureGuard>
            }
          />
          <Route
            path="/tools/pod-api"
            element={
              <FeatureGuard feature="buildTool">
                <PodApiToolPage />
              </FeatureGuard>
            }
          />
          <Route
            path="/tools/logs"
            element={
              <FeatureGuard anyOf={['ai', 'buildTool']} label="K8s Log & Trace AI">
                <LogAnalyzerPage />
              </FeatureGuard>
            }
          />
          <Route path="/download" element={<DownloadAppPage />} />
          <Route
            path="/users"
            element={
              isStaffAdmin(user) ? (
                <Navigate to="/settings?tab=users" replace />
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
          <Route
            path="/admin/cloudflare"
            element={
              isSuperAdmin(user) ? (
                <Navigate to="/settings?tab=cloudflare" replace />
              ) : (
                <Navigate to="/" replace />
              )
            }
          />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      <GlobalDialogHost />
      </TooltipProvider>
    </MotionProvider>
  )
}
