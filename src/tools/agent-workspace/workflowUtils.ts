import type {
  AgentSpec,
  DefinitionRecord,
  TeamSpec,
  WorkflowSpec,
  WorkflowStepSpec,
} from './workspaceApi'

export interface WorkflowTemplate {
  id: string
  label: string
  readOnly: boolean
  description: string
  defaultMaxReworks: number
  defaultMaxActiveMinutes: number
  buildSteps: (presetId: string) => WorkflowStepSpec[]
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: 'analyze-only',
    label: 'Phân tích & Lập kế hoạch (chỉ đọc)',
    readOnly: true,
    description: 'Đọc repo, khoanh vùng file liên quan, đề xuất phương án tối giản và tiêu chí kiểm thử. Không sửa code.',
    defaultMaxReworks: 0,
    defaultMaxActiveMinutes: 30,
    buildSteps: () => [
      {
        id: 'plan',
        kind: 'agent',
        role: 'planner',
        out: 'plan',
        instruction: 'Đọc mã nguồn liên quan, xác định phạm vi file tối thiểu, liệt kê rủi ro và tiêu chí kiểm thử. Tuyệt đối không sửa file.',
      },
    ],
  },
  {
    id: 'code-review-audit',
    label: 'Rà soát Code & Diff (chỉ đọc)',
    readOnly: true,
    description: 'Kiểm tra độc lập lỗi logic, edge-case, hiệu năng và quy ước trên repo hoặc thay đổi hiện tại. Chỉ đọc.',
    defaultMaxReworks: 0,
    defaultMaxActiveMinutes: 20,
    buildSteps: () => [
      {
        id: 'review',
        kind: 'agent',
        role: 'planner',
        out: 'verdict',
        instruction: 'Rà soát lỗi logic, edge-case, regression và tính dễ bảo trì trên mã nguồn/diff hiện tại. Xuất JSON {verdict, summary}.',
      },
    ],
  },
  {
    id: 'security-audit',
    label: 'Kiểm toán Bảo mật OWASP (chỉ đọc)',
    readOnly: true,
    description: 'Quét bề mặt tấn công, phân quyền, xác thực, injection, rò rỉ secret và trust boundary. Chỉ đọc.',
    defaultMaxReworks: 0,
    defaultMaxActiveMinutes: 30,
    buildSteps: () => [
      {
        id: 'surface',
        kind: 'agent',
        role: 'planner',
        out: 'plan',
        instruction: 'Lập bản đồ đầu vào (API/auth/DB/file/CLI) và xác định các điểm nhạy cảm cần kiểm toán bảo mật.',
      },
      {
        id: 'audit',
        kind: 'agent',
        role: 'reviewer',
        out: 'verdict',
        instruction: 'Kiểm tra độc lập OWASP: auth/RBAC, injection, path traversal, rò rỉ secret, race condition. Xuất JSON {verdict, summary}.',
      },
    ],
  },
  {
    id: 'feature',
    label: 'Tính năng chuẩn (Spec-Driven)',
    readOnly: false,
    description: 'Phân tích spec tối giản → duyệt A1 → triển khai gọn → chạy test → review độc lập → chốt A2.',
    defaultMaxReworks: 2,
    defaultMaxActiveMinutes: 60,
    buildSteps: (presetId) => [
      {
        id: 'plan',
        kind: 'agent',
        role: 'planner',
        out: 'plan',
        instruction: 'Lập kế hoạch spec tối giản: file cần sửa, thay đổi hợp đồng (nếu có), và kế hoạch kiểm thử rõ ràng.',
      },
      { id: 'allow-edit', kind: 'approval', action: 'edit_workspace' },
      {
        id: 'edit',
        kind: 'agent',
        role: 'developer',
        out: 'candidate',
        instruction: 'Triển khai đúng theo kế hoạch đã duyệt, giữ diff nhỏ gọn, tái sử dụng helper sẵn có và không đụng ngoài phạm vi.',
      },
      { id: 'test', kind: 'test', presetId: presetId || 'unit', onFail: 'edit' },
      {
        id: 'review',
        kind: 'agent',
        role: 'reviewer',
        out: 'verdict',
        onReject: 'edit',
        instruction: 'Đối chiếu diff với mục tiêu, bằng chứng test, quy ước và bảo mật. Chỉ pass khi không còn lỗi nghiêm trọng.',
      },
      { id: 'accept', kind: 'approval', action: 'export_patch' },
      { id: 'export', kind: 'exportPatch' },
    ],
  },
  {
    id: 'bugfix',
    label: 'Sửa lỗi gốc (Root-Cause Bugfix)',
    readOnly: false,
    description: 'Truy nguyên nhân gốc trước → duyệt A1 → vá tối thiểu + regression test → review độc lập → chốt A2.',
    defaultMaxReworks: 2,
    defaultMaxActiveMinutes: 30,
    buildSteps: (presetId) => [
      {
        id: 'diagnose',
        kind: 'agent',
        role: 'planner',
        out: 'plan',
        instruction: 'Truy nguyên nhân gốc (root cause), cách tái hiện lỗi và đề xuất bản vá tối thiểu kèm regression test.',
      },
      { id: 'allow-edit', kind: 'approval', action: 'edit_workspace' },
      {
        id: 'fix',
        kind: 'agent',
        role: 'developer',
        out: 'candidate',
        instruction: 'Vá đúng nguyên nhân gốc với thay đổi nhỏ nhất và bổ sung regression test ngăn lỗi tái diễn.',
      },
      { id: 'test', kind: 'test', presetId: presetId || 'unit', onFail: 'fix' },
      {
        id: 'review',
        kind: 'agent',
        role: 'reviewer',
        out: 'verdict',
        onReject: 'fix',
        instruction: 'Xác nhận bản vá xử lý đúng nguyên nhân gốc, có regression test và không tạo tác dụng phụ.',
      },
      { id: 'accept', kind: 'approval', action: 'export_patch' },
      { id: 'export', kind: 'exportPatch' },
    ],
  },
  {
    id: 'tdd-feature',
    label: 'Phát triển hướng Test (TDD)',
    readOnly: false,
    description: 'Lập kịch bản Red-Green-Refactor → duyệt A1 → viết test trước rồi cài đặt vừa đủ để pass → review → chốt A2.',
    defaultMaxReworks: 2,
    defaultMaxActiveMinutes: 60,
    buildSteps: (presetId) => [
      {
        id: 'test-spec',
        kind: 'agent',
        role: 'planner',
        out: 'plan',
        instruction: 'Liệt kê các kịch bản test (happy path, edge-case, lỗi) theo chu trình Red-Green-Refactor trước khi code.',
      },
      { id: 'allow-edit', kind: 'approval', action: 'edit_workspace' },
      {
        id: 'tdd-impl',
        kind: 'agent',
        role: 'developer',
        out: 'candidate',
        instruction: 'Viết/cập nhật test thất bại trước (Red), sau đó viết mã tối thiểu để pass (Green) và dọn gọn (Refactor).',
      },
      { id: 'test', kind: 'test', presetId: presetId || 'unit', onFail: 'tdd-impl' },
      {
        id: 'review',
        kind: 'agent',
        role: 'reviewer',
        out: 'verdict',
        onReject: 'tdd-impl',
        instruction: 'Kiểm tra test phủ đủ edge-case, assert thực chất (không mock rỗng) và mã cài đặt tối giản.',
      },
      { id: 'accept', kind: 'approval', action: 'export_patch' },
      { id: 'export', kind: 'exportPatch' },
    ],
  },
  {
    id: 'refactor-safe',
    label: 'Tái cấu trúc an toàn (Refactor)',
    readOnly: false,
    description: 'Lập bản đồ phụ thuộc trước khi tách/dọn code → duyệt A1 → tái cấu trúc giữ nguyên hành vi → test & review → chốt A2.',
    defaultMaxReworks: 1,
    defaultMaxActiveMinutes: 45,
    buildSteps: (presetId) => [
      {
        id: 'impact-map',
        kind: 'agent',
        role: 'planner',
        out: 'plan',
        instruction: 'Lập bản đồ phụ thuộc và các caller bị ảnh hưởng. Xác định các bước refactor từng phần giữ nguyên hành vi.',
      },
      { id: 'allow-edit', kind: 'approval', action: 'edit_workspace' },
      {
        id: 'refactor',
        kind: 'agent',
        role: 'developer',
        out: 'candidate',
        instruction: 'Tái cấu trúc sạch, xóa trùng lặp/dead code, tuyệt đối không đổi hành vi hay hợp đồng API công khai.',
      },
      { id: 'test', kind: 'test', presetId: presetId || 'unit', onFail: 'refactor' },
      {
        id: 'review',
        kind: 'agent',
        role: 'reviewer',
        out: 'verdict',
        onReject: 'refactor',
        instruction: 'Đảm bảo diff thuần refactor, không thay đổi hành vi ngoài ý muốn và test xanh.',
      },
      { id: 'accept', kind: 'approval', action: 'export_patch' },
      { id: 'export', kind: 'exportPatch' },
    ],
  },
]

export interface CompatibilityResult {
  compatible: boolean
  issues: string[]
  requiredRoles: string[]
  hasWrite: boolean
  testPresetIds: string[]
}

export function isWorkflowReadOnly(wfSpec: WorkflowSpec | undefined): boolean {
  if (!wfSpec?.steps) return true
  return !wfSpec.steps.some((s) => s.kind === 'approval' && s.action === 'edit_workspace')
}

export function checkTeamWorkflowCompatibility(
  teamSpec: TeamSpec | undefined,
  wfSpec: WorkflowSpec | undefined,
  definitions: DefinitionRecord[],
): CompatibilityResult {
  const issues: string[] = []
  const requiredRolesSet = new Set<string>()
  const testPresetSet = new Set<string>()

  if (!wfSpec || !Array.isArray(wfSpec.steps)) {
    return { compatible: false, issues: ['Không tìm thấy cấu hình Workflow.'], requiredRoles: [], hasWrite: false, testPresetIds: [] }
  }
  if (!teamSpec || !Array.isArray(teamSpec.members)) {
    return { compatible: false, issues: ['Không tìm thấy cấu hình Đội Agent.'], requiredRoles: [], hasWrite: false, testPresetIds: [] }
  }

  const memberByRole = new Map(teamSpec.members.map((m) => [m.role, m]))
  let writeAgentId: string | null = null
  let hasWrite = false

  for (const step of wfSpec.steps) {
    if (step.kind === 'test' && step.presetId) testPresetSet.add(step.presetId)
    if (step.kind !== 'agent' || !step.role) continue
    requiredRolesSet.add(step.role)
    const member = memberByRole.get(step.role)
    if (!member) {
      issues.push(`Đội thiếu vai trò '${step.role}' mà workflow yêu cầu.`)
      continue
    }
    const agentDef = definitions.find(
      (d) => d.kind === 'agent' && d.id === member.agentId && d.version === member.agentVersion,
    )
    const agentSpec = agentDef?.spec as AgentSpec | undefined
    const effectiveWrite =
      member.maxAccess === 'workspace-write' && agentSpec?.maxAccess === 'workspace-write'
    if (effectiveWrite) {
      hasWrite = true
      writeAgentId = member.agentId
    } else if (hasWrite && step.out === 'verdict' && writeAgentId === member.agentId) {
      issues.push('Reviewer không được trùng Agent với Developer.')
    }
  }

  return {
    compatible: issues.length === 0,
    issues: Array.from(new Set(issues)),
    requiredRoles: Array.from(requiredRolesSet),
    hasWrite,
    testPresetIds: Array.from(testPresetSet),
  }
}
