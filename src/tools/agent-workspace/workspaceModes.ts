export type WorkspaceMode = 'direct' | 'worktree' | 'isolated-clone'

export interface WorkspaceModeMeta {
  id: WorkspaceMode
  shortLabel: string
  title: string
  badgeVariant: 'success' | 'info' | 'default'
  recommended?: boolean
  summary: string
  whereRuns: string
  originImpact: string
  output: string
}

export const WORKSPACE_MODES: WorkspaceModeMeta[] = [
  {
    id: 'direct',
    shortLabel: 'Trực tiếp',
    title: 'Trực tiếp trên nhánh đang đứng',
    badgeVariant: 'success',
    recommended: true,
    summary: 'Nhanh nhất: sửa thẳng trong repo thật, tận dụng sẵn node_modules / target và xem diff live trong IDE.',
    whereRuns: 'Thư mục repo gốc (nhánh hiện tại)',
    originImpact: 'Sửa trực tiếp sau khi bạn duyệt cổng A1 (có chụp mốc đối chiếu C0/C1/C2)',
    output: 'Thay đổi sẵn trên nhánh đang đứng — mở IDE review & commit',
  },
  {
    id: 'worktree',
    shortLabel: 'Worktree',
    title: 'Tạo nhánh Git Worktree riêng',
    badgeVariant: 'info',
    summary: 'Nhẹ & tách biệt: tạo nhánh faro/<runId> riêng, không chạm file đang sửa dở ở thư mục chính.',
    whereRuns: 'Thư mục Worktree riêng (nhánh mới faro/...)',
    originImpact: 'Không chạm working copy đang mở',
    output: 'Nhánh Git mới sẵn sàng để git merge / tạo PR',
  },
  {
    id: 'isolated-clone',
    shortLabel: 'Cô lập',
    title: 'Bản sao cô lập + Xuất .patch',
    badgeVariant: 'default',
    summary: 'An toàn tuyệt đối: tách rời hoàn toàn .git gốc, chỉ xuất tệp .patch đã kiểm chứng.',
    whereRuns: 'Bản clone độc lập (~/.faro/workspace/runs/...)',
    originImpact: '0% rủi ro chạm repo và metadata .git gốc',
    output: 'Tệp .patch cục bộ (tự kiểm tra git apply --check)',
  },
]

export const WORKSPACE_MODE_MAP: Record<WorkspaceMode, WorkspaceModeMeta> = {
  direct: WORKSPACE_MODES[0],
  worktree: WORKSPACE_MODES[1],
  'isolated-clone': WORKSPACE_MODES[2],
}

export function resolveWorkspaceMode(raw?: string | null): WorkspaceMode {
  if (raw === 'direct' || raw === 'worktree' || raw === 'isolated-clone') return raw
  return 'isolated-clone'
}
