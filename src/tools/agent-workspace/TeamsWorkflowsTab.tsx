import { useMemo, useState } from 'react'
import { AlertTriangle, Bot, CheckCircle2, Plus, Send, ShieldCheck, Users, Workflow } from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '@/shared/components/CustomSelect'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Textarea,
} from '@/shared/ui'
import { STATIC_SKILLS_MANIFEST } from '@/tools/skills/staticSkillsManifest.generated'
import { GithubTeamsCatalogPanel } from './GithubTeamsCatalogPanel'
import {
  workspaceApi,
  type AgentSpec,
  type DefinitionRecord,
  type Snapshot,
  type TeamMemberSpec,
  type TeamSpec,
  type WorkflowSpec,
} from './workspaceApi'
import { isWorkflowReadOnly, WORKFLOW_TEMPLATES } from './workflowUtils'
import { nextDefinitionVersion, runOrQueueWorkspaceMutation } from './workspaceOffline'

interface Props {
  data: Snapshot
  disabled: boolean
  submit: (fn: () => Promise<void>) => Promise<void>
}

const slugify = (raw: string) =>
  raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)

export function TeamsWorkflowsTab({ data, disabled, submit }: Props) {
  const definitions = data.definitions ?? []
  const agents = useMemo(() => definitions.filter((d) => d.kind === 'agent'), [definitions])
  const teams = useMemo(() => definitions.filter((d) => d.kind === 'team'), [definitions])
  const workflows = useMemo(() => definitions.filter((d) => d.kind === 'workflow'), [definitions])

  const publishedAgents = useMemo(
    () => agents.filter((a) => a.state === 'published'),
    [agents],
  )

  const [agentOpen, setAgentOpen] = useState(false)
  const [agentName, setAgentName] = useState('')
  const [agentId, setAgentId] = useState('')
  const [agentCliSelect, setAgentCliSelect] = useState('sim')
  const [agentCliCustom, setAgentCliCustom] = useState('')
  const [agentModel, setAgentModel] = useState('')
  const [agentAccess, setAgentAccess] = useState<'read' | 'workspace-write'>('read')
  const [agentPrompt, setAgentPrompt] = useState('')
  const [agentAreas, setAgentAreas] = useState('src')
  const [agentSkills, setAgentSkills] = useState<string[]>(['karpathy-guidelines'])

  const [teamOpen, setTeamOpen] = useState(false)
  const [teamName, setTeamName] = useState('')
  const [teamId, setTeamId] = useState('')
  const [plannerKey, setPlannerKey] = useState('analyst@1')
  const [devKey, setDevKey] = useState('java-dev@1')
  const [reviewerKey, setReviewerKey] = useState('code-review@1')

  const [wfOpen, setWfOpen] = useState(false)
  const [wfName, setWfName] = useState('')
  const [wfId, setWfId] = useState('')
  const [wfBase, setWfBase] = useState('feature')
  const [wfReworks, setWfReworks] = useState('2')
  const [wfMinutes, setWfMinutes] = useState('60')
  const [wfPreset, setWfPreset] = useState('unit')
  const selectedWfTemplate = WORKFLOW_TEMPLATES.find((t) => t.id === wfBase) ?? WORKFLOW_TEMPLATES[3]

  const [checkBindingId, setCheckBindingId] = useState('')
  const selectedBinding = data.bindings.find((b) => b.id === checkBindingId) ?? data.bindings[0]
  const selectedCaps = (data.capabilities ?? []).find((c) => c.machineId === selectedBinding?.machineId)

  const cliOptions = useMemo(() => {
    const slugSet = new Set(['sim', 'codex', 'claude', 'gemini'])
    for (const c of data.capabilities ?? []) {
      for (const p of c.providers) slugSet.add(p.id)
    }
    return [
      ...Array.from(slugSet).map((id) => ({
        value: id,
        label: id === 'sim' ? 'sim (mô phỏng)' : id,
      })),
      { value: '__custom__', label: 'Khác (nhập slug)' },
    ]
  }, [data.capabilities])

  const resolvedCli = agentCliSelect === '__custom__' ? slugify(agentCliCustom) : agentCliSelect

  const skillConflicts = useMemo(() => {
    const warnings: string[] = []
    for (const slug of agentSkills) {
      const meta = STATIC_SKILLS_MANIFEST.find((s) => s.slug === slug)
      for (const c of meta?.conflictsWith ?? []) {
        if (agentSkills.includes(c)) warnings.push(`${slug} xung đột ${c}`)
      }
    }
    return Array.from(new Set(warnings))
  }, [agentSkills])

  const agentOptions = publishedAgents.map((a) => ({
    value: `${a.id}@${a.version}`,
    label: `${a.name} v${a.version}`,
    badge: (a.spec as AgentSpec).maxAccess === 'workspace-write' ? 'Ghi' : 'Đọc',
  }))

  const toggleSkill = (slug: string) => {
    setAgentSkills((prev) =>
      prev.includes(slug) ? prev.filter((x) => x !== slug) : prev.length < 8 ? [...prev, slug] : prev,
    )
  }

  const parseRef = (val: string) => {
    const [id, v] = val.split('@')
    return { id, version: Number(v) || 1 }
  }

  const publishItem = (item: DefinitionRecord) =>
    submit(async () => {
      const payload = { kind: item.kind, id: item.id, version: item.version }
      const outcome = await runOrQueueWorkspaceMutation({
        online: typeof navigator === 'undefined' || navigator.onLine,
        action: () => workspaceApi.publishDefinition(payload),
        fallbackOp: { method: 'POST', path: '/api/workspace/definitions/publish', body: payload },
      })
      toast.success(
        outcome.queued
          ? `Đã xếp hàng xuất bản ${item.name} v${item.version} (chờ có mạng)`
          : `Đã xuất bản ${item.name} v${item.version}`,
      )
    })

  const stateBadge = (d: DefinitionRecord) => {
    if (d.builtIn) return <Badge variant="default">Mẫu mặc định</Badge>
    if (d.state === 'published') return <Badge variant="success">Đã xuất bản</Badge>
    return <Badge variant="warning">Bản nháp</Badge>
  }

  return (
    <div className="space-y-4">
      <GithubTeamsCatalogPanel data={data} disabled={disabled} submit={submit} />

      <div className="grid items-start gap-4 lg:grid-cols-3">
        {/* Teams */}
        <section className="min-w-0 rounded-xl border border-line bg-panel">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Users size={16} className="text-accent-text" /> Đội Agent
            </h2>
            <Button size="sm" variant="outline" disabled={disabled} onClick={() => setTeamOpen(true)}>
              <Plus size={14} /> Tạo đội
            </Button>
          </div>
          <div className="divide-y divide-line">
            {teams.map((t) => {
              const spec = t.spec as TeamSpec
              return (
                <div key={`${t.id}@${t.version}`} className="space-y-2 p-4 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm text-ink">{t.name}</strong>
                    <Badge variant="info">v{t.version}</Badge>
                    {stateBadge(t)}
                  </div>
                  <p className="font-mono text-[11px] text-ink-muted">{t.id}</p>
                  <ul className="space-y-1 text-ink-body">
                    {(spec.members ?? []).map((m) => (
                      <li key={m.role} className="flex items-center justify-between gap-2">
                        <span>{m.role} → <span className="font-mono">{m.agentId}@v{m.agentVersion}</span></span>
                        <Badge variant={m.maxAccess === 'workspace-write' ? 'warning' : 'default'}>
                          {m.maxAccess === 'workspace-write' ? 'Ghi' : 'Đọc'}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                  {t.state === 'draft' && (
                    <Button size="sm" variant="primary" disabled={disabled} onClick={() => void publishItem(t)}>
                      <Send size={12} /> Xuất bản
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
        </section>

        {/* Agents */}
        <section className="min-w-0 rounded-xl border border-line bg-panel">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Bot size={16} className="text-accent-text" /> Thư viện Agent
            </h2>
            <Button size="sm" variant="outline" disabled={disabled} onClick={() => setAgentOpen(true)}>
              <Plus size={14} /> Tạo Agent
            </Button>
          </div>
          <div className="divide-y divide-line">
            {agents.map((a) => {
              const spec = a.spec as AgentSpec
              return (
                <div key={`${a.id}@${a.version}`} className="space-y-2 p-4 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm text-ink">{a.name}</strong>
                    <Badge variant="info">v{a.version}</Badge>
                    {stateBadge(a)}
                  </div>
                  <p className="text-ink-muted">{spec.promptSummary || 'Chưa có mô tả vai trò.'}</p>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant="info">{spec.cli || 'sim'}{spec.model ? ` · ${spec.model}` : ''}</Badge>
                    <Badge variant={spec.maxAccess === 'workspace-write' ? 'warning' : 'default'}>
                      {spec.maxAccess === 'workspace-write' ? 'Ghi workspace' : 'Chỉ đọc'}
                    </Badge>
                    {(spec.skills ?? []).map((sk) => (
                      <Badge key={sk} variant="default">{sk}</Badge>
                    ))}
                  </div>
                  {a.state === 'draft' && (
                    <Button size="sm" variant="primary" disabled={disabled} onClick={() => void publishItem(a)}>
                      <Send size={12} /> Xuất bản
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
        </section>

        {/* Workflows */}
        <section className="min-w-0 rounded-xl border border-line bg-panel">
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Workflow size={16} className="text-accent-text" /> Mẫu Workflow
            </h2>
            <Button size="sm" variant="outline" disabled={disabled} onClick={() => setWfOpen(true)}>
              <Plus size={14} /> Tạo mới
            </Button>
          </div>
          <div className="divide-y divide-line">
            {workflows.map((w) => {
              const spec = w.spec as WorkflowSpec
              const readOnly = isWorkflowReadOnly(spec)
              return (
                <div key={`${w.id}@${w.version}`} className="space-y-2 p-4 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm text-ink">{w.name}</strong>
                    <Badge variant="info">v{w.version}</Badge>
                    <Badge variant={readOnly ? 'success' : 'warning'}>{readOnly ? 'Chỉ đọc' : 'Có ghi (A1/A2)'}</Badge>
                    {stateBadge(w)}
                  </div>
                  {spec.description && (
                    <p className="leading-5 text-ink-body">{spec.description}</p>
                  )}
                  <p className="text-ink-muted">
                    Tối đa {spec.maxReworks} lần sửa lại · {spec.maxActiveMinutes} phút hoạt động
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {(spec.steps ?? []).map((s) => (
                      <Badge key={s.id} variant={s.kind === 'approval' ? 'warning' : 'default'}>
                        {s.kind === 'approval' ? `Duyệt: ${s.action}` : s.id}
                      </Badge>
                    ))}
                  </div>
                  {w.state === 'draft' && (
                    <Button size="sm" variant="primary" disabled={disabled} onClick={() => void publishItem(w)}>
                      <Send size={12} /> Xuất bản
                    </Button>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      </div>

      {/* Preflight check against paired machine */}
      <section className="rounded-xl border border-line bg-panel p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-status-ok" />
            <strong className="text-sm text-ink">Kiểm tra tương thích trên máy</strong>
          </div>
          {data.bindings.length > 0 && (
            <CustomSelect
              ariaLabel="Chọn dự án kiểm tra"
              value={selectedBinding?.id ?? ''}
              options={data.bindings.map((b) => ({
                value: b.id,
                label: `${b.alias} · ${data.machines.find((m) => m.id === b.machineId)?.alias ?? ''}`,
                badge: data.online.includes(b.machineId) ? 'Online' : 'Offline',
              }))}
              onChange={setCheckBindingId}
              className="w-64"
            />
          )}
        </div>
        {selectedBinding ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-ink-body">
            <span className="inline-flex items-center gap-1">
              <CheckCircle2 size={14} className={data.online.includes(selectedBinding.machineId) ? 'text-status-ok' : 'text-ink-muted'} />
              {data.online.includes(selectedBinding.machineId) ? 'Máy trực tuyến' : 'Máy ngoại tuyến'}
            </span>
            <span>
              Providers:{' '}
              {selectedCaps
                ? selectedCaps.providers
                    .map((p) => `${p.id}${p.ready ? '' : ' (thiếu)'}`)
                    .join(', ')
                : selectedBinding.cliReady === false
                  ? 'Thiếu'
                  : 'Chưa đồng bộ capabilities'}
            </span>
            <span>
              Quyền ghi CLI:{' '}
              {selectedCaps?.writeEnabledBindings.includes(selectedBinding.id)
                ? 'Đã bật (--allow-write)'
                : 'Tắt (chỉ cho phép sim hoặc read)'}
            </span>
            <span>Preset test: {(selectedBinding.presets ?? ['unit']).join(', ')}</span>
            {(selectedBinding.dirtyCount ?? 0) > 0 && (
              <span className="inline-flex items-center gap-1 text-status-warn">
                <AlertTriangle size={14} /> {selectedBinding.dirtyCount} tệp sửa dở (bị loại khỏi đầu vào)
              </span>
            )}
          </div>
        ) : (
          <p className="mt-2 text-ink-muted">Ghép máy và đăng ký dự án tại tab Máy & dự án để kiểm tra preset và trạng thái CLI.</p>
        )}
      </section>

      {/* Agent Dialog */}
      <Dialog open={agentOpen} onOpenChange={setAgentOpen}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>Tạo phiên bản Agent mới</DialogTitle>
            <DialogDescription>Lưu bản nháp và xuất bản thành snapshot bất biến (không ghi đè AGENTS.md local).</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 overflow-y-auto px-5 py-4 text-sm">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs font-medium text-ink">
                Tên hiển thị
                <Input value={agentName} onChange={(e) => { setAgentName(e.target.value); if (!agentId) setAgentId(slugify(e.target.value)) }} placeholder="Spring Security Reviewer" />
              </label>
              <label className="space-y-1 text-xs font-medium text-ink">
                Mã slug
                <Input value={agentId} onChange={(e) => setAgentId(slugify(e.target.value))} placeholder="spring-sec-review" />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1 text-xs font-medium text-ink">
                <p>CLI Provider</p>
                <CustomSelect
                  ariaLabel="CLI Provider"
                  value={agentCliSelect}
                  onChange={setAgentCliSelect}
                  options={cliOptions}
                  className="w-full"
                />
              </div>
              <label className="space-y-1 text-xs font-medium text-ink">
                Model (tùy chọn)
                <Input value={agentModel} onChange={(e) => setAgentModel(e.target.value)} maxLength={80} placeholder="vd: gpt-5-codex, sonnet" />
              </label>
            </div>
            {agentCliSelect === '__custom__' && (
              <label className="block space-y-1 text-xs font-medium text-ink">
                Slug CLI tùy chỉnh (khớp với lệnh provider add trên máy)
                <Input value={agentCliCustom} onChange={(e) => setAgentCliCustom(slugify(e.target.value))} placeholder="vd: aider, opencode, qwen" />
              </label>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1 text-xs font-medium text-ink">
                <p>Quyền tối đa</p>
                <CustomSelect
                  ariaLabel="Quyền tối đa của Agent"
                  value={agentAccess}
                  onChange={(v) => setAgentAccess(v as 'read' | 'workspace-write')}
                  options={[
                    { value: 'read', label: 'Chỉ đọc (Planner / Reviewer)' },
                    { value: 'workspace-write', label: 'Ghi workspace (Developer)' },
                  ]}
                  className="w-full"
                />
              </div>
              <label className="space-y-1 text-xs font-medium text-ink">
                Thư mục được phép sửa (cách nhau dấu phẩy)
                <Input value={agentAreas} onChange={(e) => setAgentAreas(e.target.value)} placeholder="src, tests" disabled={agentAccess === 'read'} />
              </label>
            </div>
            <label className="block space-y-1 text-xs font-medium text-ink">
              Tóm tắt hướng dẫn vai trò (tối đa 500 ký tự)
              <Textarea rows={3} maxLength={500} value={agentPrompt} onChange={(e) => setAgentPrompt(e.target.value)} placeholder="Không nhập mã nguồn hoặc secret." />
            </label>
            <div className="space-y-1.5 text-xs">
              <p className="font-medium text-ink">Skills gắn từ FARO Vault ({agentSkills.length}/8)</p>
              <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-line bg-ground p-2">
                {STATIC_SKILLS_MANIFEST.slice(0, 18).map((s) => {
                  const activeSkill = agentSkills.includes(s.slug)
                  return (
                    <button
                      key={s.slug}
                      type="button"
                      onClick={() => toggleSkill(s.slug)}
                      className={`rounded-full border px-2.5 py-1 text-[11px] transition ${activeSkill ? 'border-accent bg-accent/15 text-accent-text' : 'border-line bg-panel text-ink-body hover:bg-rail'}`}
                    >
                      {s.slug}
                    </button>
                  )
                })}
              </div>
              {skillConflicts.length > 0 && (
                <p className="text-status-warn">Cảnh báo xung đột: {skillConflicts.join('; ')}</p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAgentOpen(false)}>Đóng</Button>
            <Button
              variant="primary"
              disabled={disabled || !agentName.trim() || !agentId.trim() || !resolvedCli}
              onClick={() => void submit(async () => {
                const spec: AgentSpec = {
                  cli: resolvedCli,
                  ...(agentModel.trim() ? { model: agentModel.trim() } : {}),
                  maxAccess: agentAccess,
                  promptSummary: agentPrompt.trim(),
                  skills: agentSkills,
                  allowedAreas: agentAccess === 'workspace-write'
                    ? agentAreas.split(',').map((s) => s.trim()).filter(Boolean)
                    : [],
                }
                const version = nextDefinitionVersion(data, 'agent', agentId)
                const body = { kind: 'agent' as const, id: agentId, version, name: agentName.trim(), spec }
                const outcome = await runOrQueueWorkspaceMutation({
                  online: typeof navigator === 'undefined' || navigator.onLine,
                  action: () => workspaceApi.saveDefinition(body),
                  fallbackOp: { method: 'POST', path: '/api/workspace/definitions', body },
                })
                const savedVer = outcome.queued ? version : outcome.result.version
                toast.success(
                  outcome.queued
                    ? `Đã lưu nháp offline ${agentName} v${savedVer} (chờ có mạng)`
                    : `Đã lưu nháp ${agentName} v${savedVer}`,
                )
                setAgentOpen(false)
                setAgentName('')
                setAgentId('')
                setAgentModel('')
                setAgentCliCustom('')
                setAgentCliSelect('sim')
              })}
            >
              Lưu nháp
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Team Dialog */}
      <Dialog open={teamOpen} onOpenChange={setTeamOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Tạo đội Agent mới</DialogTitle>
            <DialogDescription>Phân vai Planner, Developer và Reviewer độc lập từ các Agent đã xuất bản.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-5 py-4 text-xs">
            <label className="block space-y-1 font-medium text-ink">
              Tên đội
              <Input value={teamName} onChange={(e) => { setTeamName(e.target.value); if (!teamId) setTeamId(slugify(e.target.value)) }} placeholder="Java Feature Team" />
            </label>
            <label className="block space-y-1 font-medium text-ink">
              Mã slug
              <Input value={teamId} onChange={(e) => setTeamId(slugify(e.target.value))} placeholder="java-feature-team" />
            </label>
            <div className="space-y-1"><p className="font-medium text-ink">Planner (Chỉ đọc)</p><CustomSelect ariaLabel="Planner" value={plannerKey} options={agentOptions} onChange={setPlannerKey} className="w-full" /></div>
            <div className="space-y-1"><p className="font-medium text-ink">Developer (Ghi workspace)</p><CustomSelect ariaLabel="Developer" value={devKey} options={agentOptions} onChange={setDevKey} className="w-full" /></div>
            <div className="space-y-1"><p className="font-medium text-ink">Reviewer độc lập (Chỉ đọc)</p><CustomSelect ariaLabel="Reviewer" value={reviewerKey} options={agentOptions} onChange={setReviewerKey} className="w-full" /></div>
            {parseRef(devKey).id === parseRef(reviewerKey).id && (
              <p className="text-status-warn">Cảnh báo: Reviewer không nên trùng Agent với Developer.</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTeamOpen(false)}>Đóng</Button>
            <Button
              variant="primary"
              disabled={disabled || !teamName.trim() || !teamId.trim()}
              onClick={() => void submit(async () => {
                const p = parseRef(plannerKey)
                const d = parseRef(devKey)
                const r = parseRef(reviewerKey)
                const members: TeamMemberSpec[] = [
                  { role: 'planner', agentId: p.id, agentVersion: p.version, maxAccess: 'read' },
                  { role: 'developer', agentId: d.id, agentVersion: d.version, maxAccess: 'workspace-write' },
                  { role: 'reviewer', agentId: r.id, agentVersion: r.version, maxAccess: 'read' },
                ]
                const spec: TeamSpec = { lead: 'planner', members }
                const version = nextDefinitionVersion(data, 'team', teamId)
                const body = { kind: 'team' as const, id: teamId, version, name: teamName.trim(), spec }
                const outcome = await runOrQueueWorkspaceMutation({
                  online: typeof navigator === 'undefined' || navigator.onLine,
                  action: () => workspaceApi.saveDefinition(body),
                  fallbackOp: { method: 'POST', path: '/api/workspace/definitions', body },
                })
                const savedVer = outcome.queued ? version : outcome.result.version
                toast.success(
                  outcome.queued
                    ? `Đã lưu nháp offline ${teamName} v${savedVer} (chờ có mạng)`
                    : `Đã lưu nháp ${teamName} v${savedVer}`,
                )
                setTeamOpen(false)
                setTeamName('')
                setTeamId('')
              })}
            >
              Lưu nháp
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Workflow Dialog */}
      <Dialog open={wfOpen} onOpenChange={setWfOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Tạo cấu hình Workflow theo mẫu</DialogTitle>
            <DialogDescription>V1 khóa các cổng duyệt bắt buộc A1/A2 và bước test trước khi xuất patch.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 px-5 py-4 text-xs">
            <label className="block space-y-1 font-medium text-ink">
              Tên workflow
              <Input value={wfName} onChange={(e) => { setWfName(e.target.value); if (!wfId) setWfId(slugify(e.target.value)) }} placeholder="Feature Fast" />
            </label>
            <label className="block space-y-1 font-medium text-ink">
              Mã slug
              <Input value={wfId} onChange={(e) => setWfId(slugify(e.target.value))} placeholder="feature-fast" />
            </label>
            <div className="space-y-1">
              <p className="font-medium text-ink">Mẫu nền ({WORKFLOW_TEMPLATES.length} mẫu chuẩn)</p>
              <CustomSelect
                ariaLabel="Mẫu workflow"
                value={wfBase}
                onChange={(v) => {
                  setWfBase(v)
                  const tpl = WORKFLOW_TEMPLATES.find((t) => t.id === v)
                  if (tpl) {
                    setWfReworks(String(tpl.defaultMaxReworks))
                    setWfMinutes(String(tpl.defaultMaxActiveMinutes))
                  }
                }}
                options={WORKFLOW_TEMPLATES.map((t) => ({
                  value: t.id,
                  label: t.label,
                  badge: t.readOnly ? 'Đọc' : 'Ghi',
                }))}
                className="w-full"
              />
              <p className="pt-1 text-[11px] leading-4 text-ink-muted">{selectedWfTemplate.description}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1 font-medium text-ink">
                Sửa lại (0–2)
                <Input
                  type="number"
                  min={0}
                  max={2}
                  disabled={selectedWfTemplate.readOnly}
                  value={wfReworks}
                  onChange={(e) => setWfReworks(e.target.value)}
                />
              </label>
              <label className="space-y-1 font-medium text-ink">
                Phút tối đa
                <Input type="number" min={5} max={120} value={wfMinutes} onChange={(e) => setWfMinutes(e.target.value)} />
              </label>
              <label className="space-y-1 font-medium text-ink">
                Test preset
                <Input
                  disabled={selectedWfTemplate.readOnly}
                  value={wfPreset}
                  onChange={(e) => setWfPreset(slugify(e.target.value) || 'unit')}
                />
              </label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWfOpen(false)}>Đóng</Button>
            <Button
              variant="primary"
              disabled={disabled || !wfName.trim() || !wfId.trim()}
              onClick={() => void submit(async () => {
                const maxReworks = selectedWfTemplate.readOnly
                  ? 0
                  : Math.max(0, Math.min(2, Number(wfReworks) || 0))
                const maxActiveMinutes = Math.max(5, Math.min(120, Number(wfMinutes) || selectedWfTemplate.defaultMaxActiveMinutes))
                const spec: WorkflowSpec = {
                  description: selectedWfTemplate.description,
                  maxReworks,
                  maxActiveMinutes,
                  steps: selectedWfTemplate.buildSteps(wfPreset || 'unit'),
                }
                const version = nextDefinitionVersion(data, 'workflow', wfId)
                const body = { kind: 'workflow' as const, id: wfId, version, name: wfName.trim(), spec }
                const outcome = await runOrQueueWorkspaceMutation({
                  online: typeof navigator === 'undefined' || navigator.onLine,
                  action: () => workspaceApi.saveDefinition(body),
                  fallbackOp: { method: 'POST', path: '/api/workspace/definitions', body },
                })
                const savedVer = outcome.queued ? version : outcome.result.version
                toast.success(
                  outcome.queued
                    ? `Đã lưu nháp offline ${wfName} v${savedVer} (chờ có mạng)`
                    : `Đã lưu nháp ${wfName} v${savedVer}`,
                )
                setWfOpen(false)
                setWfName('')
                setWfId('')
              })}
            >
              Lưu nháp
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
