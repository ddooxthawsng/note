import type { AgentSpec, TeamSpec } from './workspaceApi'

export interface GithubAgentRoleTemplate {
  role: 'planner' | 'developer' | 'reviewer'
  agentId: string
  agentName: string
  maxAccess: 'read' | 'workspace-write'
  promptSummary: string
  skills: string[]
  allowedAreas: string[]
}

export interface GithubAgentTeamPreset {
  id: string
  teamId: string
  teamName: string
  sourceRepo: string
  sourceUrl: string
  badge: string
  summary: string
  roles: [GithubAgentRoleTemplate, GithubAgentRoleTemplate, GithubAgentRoleTemplate]
}

export interface GithubSearchRepo {
  id: number
  full_name: string
  html_url: string
  description: string | null
  stargazers_count: number
  language: string | null
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function toSafeSlug(raw: string, maxLen = 40): string {
  const cleaned = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '')
  return cleaned && SLUG_RE.test(cleaned) ? cleaned : 'custom'
}

export const GITHUB_AGENT_TEAM_CATALOG: GithubAgentTeamPreset[] = [
  {
    id: 'voltagent-claude',
    teamId: 'voltagent-fullstack-team',
    teamName: 'Full-Stack Subagent Squad',
    sourceRepo: 'VoltAgent/awesome-claude-code-subagents',
    sourceUrl: 'https://github.com/VoltAgent/awesome-claude-code-subagents',
    badge: 'Claude / Multi',
    summary: 'Lấy cảm hứng từ 100+ subagents: kiến trúc sư lập kế hoạch, full-stack dev thực thi tối giản, security reviewer kiểm duyệt độc lập.',
    roles: [
      {
        role: 'planner',
        agentId: 'va-architect',
        agentName: 'VoltAgent Architect',
        maxAccess: 'read',
        promptSummary: 'Phân rã yêu cầu full-stack, chốt API contract và ranh giới file tối thiểu trước khi sửa.',
        skills: ['karpathy-guidelines', 'api-design', 'hexagonal-architecture'],
        allowedAreas: [],
      },
      {
        role: 'developer',
        agentId: 'va-fullstack-dev',
        agentName: 'VoltAgent Fullstack Dev',
        maxAccess: 'workspace-write',
        promptSummary: 'Triển khai đúng hợp đồng đã duyệt bằng TypeScript sạch, kèm unit test và không thêm abstraction thừa.',
        skills: ['typescript-patterns', 'react-testing', 'karpathy-guidelines'],
        allowedAreas: ['src'],
      },
      {
        role: 'reviewer',
        agentId: 'va-security-rev',
        agentName: 'VoltAgent Security Reviewer',
        maxAccess: 'read',
        promptSummary: 'Đánh giá độc lập diff, lỗ hổng bảo mật, code thừa và bằng chứng kiểm thử trước khi xuất patch.',
        skills: ['security-review', 'deslop-please'],
        allowedAreas: [],
      },
    ],
  },
  {
    id: 'voltagent-codex',
    teamId: 'voltagent-codex-team',
    teamName: 'Codex Spec & Verify Squad',
    sourceRepo: 'VoltAgent/awesome-codex-subagents',
    sourceUrl: 'https://github.com/VoltAgent/awesome-codex-subagents',
    badge: 'Codex CLI',
    summary: 'Mô hình subagent .toml của Codex: chốt spec rõ ràng, chỉnh sửa gọn nhẹ và chỉ chốt xong khi có bằng chứng test thật.',
    roles: [
      {
        role: 'planner',
        agentId: 'vc-spec-planner',
        agentName: 'Codex Spec Planner',
        maxAccess: 'read',
        promptSummary: 'Viết đặc tả ngắn gọn, xác định rõ phạm vi, edge cases và lệnh kiểm thử nghiệm thu.',
        skills: ['spec-kit', 'karpathy-guidelines'],
        allowedAreas: [],
      },
      {
        role: 'developer',
        agentId: 'vc-codex-dev',
        agentName: 'Codex Builder',
        maxAccess: 'workspace-write',
        promptSummary: 'Chỉnh sửa gọn gàng trong phạm vi đã cấp, tái sử dụng helper sẵn có và tránh sửa lan man.',
        skills: ['karpathy-guidelines', 'deslop-please'],
        allowedAreas: ['src'],
      },
      {
        role: 'reviewer',
        agentId: 'vc-codex-verifier',
        agentName: 'Codex Verifier',
        maxAccess: 'read',
        promptSummary: 'Rà soát bảo mật và xác minh kết quả build/test thực tế trước khi duyệt C2/A2.',
        skills: ['security-review', 'verification-before-completion'],
        allowedAreas: [],
      },
    ],
  },
  {
    id: 'agency-agents',
    teamId: 'agency-engineering-team',
    teamName: 'Agency Engineering Dream Team',
    sourceRepo: 'msitarzewski/agency-agents',
    sourceUrl: 'https://github.com/msitarzewski/agency-agents',
    badge: 'Personas',
    summary: 'Bộ persona kỹ thuật phân vai rõ rệt từ Agency Agents: Product/Spec Lead → Software Engineer → QA/Security Gatekeeper.',
    roles: [
      {
        role: 'planner',
        agentId: 'ag-spec-lead',
        agentName: 'Agency Spec Lead',
        maxAccess: 'read',
        promptSummary: 'Chốt yêu cầu sản phẩm, contract đầu vào/đầu ra và tiêu chí chấp nhận rõ ràng.',
        skills: ['spec-kit', 'contract-first'],
        allowedAreas: [],
      },
      {
        role: 'developer',
        agentId: 'ag-software-eng',
        agentName: 'Agency Software Engineer',
        maxAccess: 'workspace-write',
        promptSummary: 'Hiện thực hóa giải pháp sạch sẽ theo contract, giữ kiến trúc nhất quán và dễ bảo trì.',
        skills: ['karpathy-guidelines', 'typescript-patterns'],
        allowedAreas: ['src'],
      },
      {
        role: 'reviewer',
        agentId: 'ag-qa-reviewer',
        agentName: 'Agency QA & Security',
        maxAccess: 'read',
        promptSummary: 'Phản biện độc lập edge case, độ phủ test và rủi ro bảo mật trước khi nhận bản sửa.',
        skills: ['security-review', 'react-testing'],
        allowedAreas: [],
      },
    ],
  },
  {
    id: 'wshobson-agents',
    teamId: 'wshobson-java-team',
    teamName: 'Wshobson Spring & API Squad',
    sourceRepo: 'wshobson/agents',
    sourceUrl: 'https://github.com/wshobson/agents',
    badge: 'Java / Backend',
    summary: 'Thiết kế theo plugin đa công cụ wshobson/agents tối ưu cho dự án Backend Java Spring Boot, JPA và REST API.',
    roles: [
      {
        role: 'planner',
        agentId: 'ws-api-architect',
        agentName: 'API & Domain Architect',
        maxAccess: 'read',
        promptSummary: 'Thiết kế ranh giới hexagonal, DTO contract và phương án migration an toàn cho backend.',
        skills: ['hexagonal-architecture', 'api-design'],
        allowedAreas: [],
      },
      {
        role: 'developer',
        agentId: 'ws-spring-dev',
        agentName: 'Spring Boot Developer',
        maxAccess: 'workspace-write',
        promptSummary: 'Triển khai service/repository Java Spring Boot & JPA chuẩn convention, không sửa lan ngoài scope.',
        skills: ['java-springboot', 'java-hibernate-jpa'],
        allowedAreas: ['src'],
      },
      {
        role: 'reviewer',
        agentId: 'ws-spring-sec',
        agentName: 'Spring Security Auditor',
        maxAccess: 'read',
        promptSummary: 'Kiểm toán phân quyền, validation đầu vào, query N+1/SQL và lỗ hổng Spring Security.',
        skills: ['springboot-security', 'security-review'],
        allowedAreas: [],
      },
    ],
  },
  {
    id: 'bmad-method',
    teamId: 'bmad-agile-team',
    teamName: 'BMAD Agile AI Squad',
    sourceRepo: 'bmad-code-org/BMAD-METHOD',
    sourceUrl: 'https://github.com/bmad-code-org/BMAD-METHOD',
    badge: 'Agile / TDD',
    summary: 'Quy trình BMAD có kỷ luật: lập kế hoạch theo slice → thực thi theo TDD → tinh gọn và kiểm duyệt độc lập.',
    roles: [
      {
        role: 'planner',
        agentId: 'bmad-planner',
        agentName: 'BMAD Facilitator',
        maxAccess: 'read',
        promptSummary: 'Chuyển yêu cầu thành kế hoạch slice rõ ràng kèm tiêu chí kiểm chứng và rủi ro cần tránh.',
        skills: ['spec-kit', 'writing-plans', 'karpathy-guidelines'],
        allowedAreas: [],
      },
      {
        role: 'developer',
        agentId: 'bmad-tdd-dev',
        agentName: 'BMAD TDD Developer',
        maxAccess: 'workspace-write',
        promptSummary: 'Viết test kiểm chứng trước rồi cài đặt code tối giản đạt test trong bản clone cô lập.',
        skills: ['superpowers-tdd', 'karpathy-guidelines'],
        allowedAreas: ['src'],
      },
      {
        role: 'reviewer',
        agentId: 'bmad-reviewer',
        agentName: 'BMAD Quality Gate',
        maxAccess: 'read',
        promptSummary: 'Soi diff độc lập theo tiêu chí bảo mật, sự tối giản và đầy đủ bằng chứng nghiệm thu.',
        skills: ['security-review', 'deslop-please'],
        allowedAreas: [],
      },
    ],
  },
  {
    id: 'aws-codex-team',
    teamId: 'aws-spec-devops-team',
    teamName: 'AWS Spec-Driven Squad',
    sourceRepo: 'aws-samples/sample-codex-agent-team',
    sourceUrl: 'https://github.com/aws-samples/sample-codex-agent-team',
    badge: 'Spec-Driven',
    summary: 'Mẫu đội ngũ từ AWS Samples: phối hợp hướng đặc tả (spec-driven) kèm vòng lặp kiểm chứng trước khi xuất bản vá.',
    roles: [
      {
        role: 'planner',
        agentId: 'aws-spec-lead',
        agentName: 'Spec-Driven Lead',
        maxAccess: 'read',
        promptSummary: 'Phân tích kiến trúc, chốt contract API và kịch bản kiểm chứng không gây gián đoạn.',
        skills: ['spec-kit', 'api-design'],
        allowedAreas: [],
      },
      {
        role: 'developer',
        agentId: 'aws-impl-dev',
        agentName: 'Implementation Engineer',
        maxAccess: 'workspace-write',
        promptSummary: 'Thực hiện thay đổi tối giản bám sát spec, giữ sạch cấu trúc module và xử lý lỗi rõ ràng.',
        skills: ['karpathy-guidelines', 'typescript-patterns'],
        allowedAreas: ['src'],
      },
      {
        role: 'reviewer',
        agentId: 'aws-ops-reviewer',
        agentName: 'Reliability Reviewer',
        maxAccess: 'read',
        promptSummary: 'Kiểm tra an toàn, độ tin cậy, rollback và bằng chứng verify trước khi phê duyệt xuất patch.',
        skills: ['security-review', 'verification-before-completion'],
        allowedAreas: [],
      },
    ],
  },
]

export function buildCustomGithubTeamPreset(repo: GithubSearchRepo): GithubAgentTeamPreset {
  const shortName = repo.full_name.split('/').pop() || repo.full_name
  const slug = toSafeSlug(shortName, 28)
  const desc = (repo.description || `Đội Agent nhập từ ${repo.full_name}`).trim().slice(0, 180)
  const isJava = (repo.language || '').toLowerCase() === 'java'
  const devSkills = isJava
    ? ['java-springboot', 'karpathy-guidelines']
    : ['karpathy-guidelines', 'typescript-patterns']
  return {
    id: `gh-${slug}`,
    teamId: `gh-${slug}-team`,
    teamName: shortName.slice(0, 50),
    sourceRepo: repo.full_name,
    sourceUrl: repo.html_url,
    badge: repo.language || 'GitHub',
    summary: desc,
    roles: [
      {
        role: 'planner',
        agentId: `gh-${slug}-plan`,
        agentName: `${shortName.slice(0, 24)} Planner`,
        maxAccess: 'read',
        promptSummary: `Phân tích yêu cầu theo phong cách ${repo.full_name} và chốt phạm vi sửa đổi tối thiểu.`,
        skills: ['spec-kit', 'karpathy-guidelines'],
        allowedAreas: [],
      },
      {
        role: 'developer',
        agentId: `gh-${slug}-dev`,
        agentName: `${shortName.slice(0, 24)} Dev`,
        maxAccess: 'workspace-write',
        promptSummary: `Thực hiện thay đổi tối giản trong bản clone cô lập theo kế hoạch đã duyệt (${repo.full_name}).`,
        skills: devSkills,
        allowedAreas: ['src'],
      },
      {
        role: 'reviewer',
        agentId: `gh-${slug}-rev`,
        agentName: `${shortName.slice(0, 24)} Reviewer`,
        maxAccess: 'read',
        promptSummary: 'Kiểm tra độc lập diff, bảo mật và bằng chứng test trước khi cho phép xuất patch.',
        skills: ['security-review', 'verification-before-completion'],
        allowedAreas: [],
      },
    ],
  }
}

export async function searchGithubAgentRepos(
  rawQuery: string,
  signal?: AbortSignal,
): Promise<GithubSearchRepo[]> {
  const cleaned = rawQuery.trim()
  const q = cleaned
    ? `${cleaned} agent team OR subagents`
    : 'claude codex subagents agent team'
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=6`
  const res = await fetch(url, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: signal ?? AbortSignal.timeout(10_000),
  })
  if (res.status === 403 || res.status === 429) {
    throw new Error('GitHub API đang giới hạn tần suất (rate limit). Hãy thử lại sau ít phút hoặc dùng 6 đội tuyển chọn sẵn.')
  }
  if (!res.ok) {
    throw new Error(`Không tìm được trên GitHub (HTTP ${res.status}).`)
  }
  const data = (await res.json()) as { items?: GithubSearchRepo[] }
  return Array.isArray(data.items)
    ? data.items.filter(
        (item) =>
          typeof item?.full_name === 'string' &&
          typeof item?.html_url === 'string' &&
          item.html_url.startsWith('https://github.com/'),
      )
    : []
}

export interface GithubTeamApiClient {
  saveDefinition: (body: {
    kind: 'agent' | 'team'
    id: string
    version?: number
    name: string
    spec: AgentSpec | TeamSpec
  }) => Promise<{ kind: string; id: string; version: number; state: string }>
  publishDefinition: (body: {
    kind: 'agent' | 'team'
    id: string
    version: number
  }) => Promise<{ kind: string; id: string; version: number; state: string }>
}

export async function installGithubTeamPreset(
  preset: GithubAgentTeamPreset,
  options: {
    cli: string
    model?: string
    api: GithubTeamApiClient
    resolveNextVersion?: (kind: 'agent' | 'team', id: string) => number
  },
): Promise<{ teamId: string; version: number; queued?: boolean }> {
  const { api, resolveNextVersion } = options
  const cli = options.cli.trim() || 'sim'
  const model = options.model?.trim()
  const members = []
  let queued = false

  for (const role of preset.roles) {
    const spec: AgentSpec = {
      cli,
      ...(model ? { model } : {}),
      maxAccess: role.maxAccess,
      promptSummary: role.promptSummary.slice(0, 500),
      skills: role.skills.slice(0, 8),
      allowedAreas: role.maxAccess === 'workspace-write' ? role.allowedAreas : [],
    }
    const version = resolveNextVersion ? resolveNextVersion('agent', role.agentId) : undefined
    const saved = await api.saveDefinition({
      kind: 'agent',
      id: role.agentId,
      ...(version !== undefined ? { version } : {}),
      name: role.agentName.slice(0, 60),
      spec,
    })
    if ((saved as { queued?: boolean }).queued) queued = true
    const pub = await api.publishDefinition({
      kind: 'agent',
      id: role.agentId,
      version: saved.version,
    })
    if ((pub as { queued?: boolean }).queued) queued = true
    members.push({
      role: role.role,
      agentId: role.agentId,
      agentVersion: saved.version,
      maxAccess: role.maxAccess,
    })
  }

  const teamSpec: TeamSpec = {
    lead: 'planner',
    members,
  }
  const teamVersion = resolveNextVersion ? resolveNextVersion('team', preset.teamId) : undefined
  const savedTeam = await api.saveDefinition({
    kind: 'team',
    id: preset.teamId,
    ...(teamVersion !== undefined ? { version: teamVersion } : {}),
    name: preset.teamName.slice(0, 60),
    spec: teamSpec,
  })
  if ((savedTeam as { queued?: boolean }).queued) queued = true
  const pubTeam = await api.publishDefinition({
    kind: 'team',
    id: preset.teamId,
    version: savedTeam.version,
  })
  if ((pubTeam as { queued?: boolean }).queued) queued = true
  return { teamId: preset.teamId, version: savedTeam.version, ...(queued ? { queued: true } : {}) }
}
