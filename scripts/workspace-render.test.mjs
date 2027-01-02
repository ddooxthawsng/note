import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { resolve } from 'node:path'

test('Workspace renders first use, project setup, active and stopping states', async () => {
  const server = await createServer({
    configFile: false, appType:'custom', envFile:false,
    resolve: { alias:{ '@':resolve('src') } },
    server:{middlewareMode:true, hmr:false, watch:null},
    esbuild:{jsx:'automatic'},
    optimizeDeps:{noDiscovery:true},
  })
  try {
    const { Runs, Projects, TeamsWorkflowsTab, ApprovalsTab } = await server.ssrLoadModule('/src/tools/agent-workspace/AgentWorkspacePage.tsx')
    const data = { runs: [], bindings: [], machines: [], online: [], definitions: [], checkpoints: [], approvals: [], capabilities: [], serverNow: 1_700_000_000_000 }
    const render = (component, extra = {}) => renderToStaticMarkup(createElement(component, { data, disabled: false, ...extra }))
    assert.match(render(Runs), /Thiết lập máy/)
    assert.match(render(Projects), /workspace-agent\.mjs pair/)

    data.machines.push({ id: 'm', alias: 'Office' })
    data.bindings.push({ id: 'b', alias: 'Git project', machineId: 'm', dirtyCount: 3, presets: ['unit'] })
    assert.match(render(Runs), /ngoại tuyến/)
    assert.match(render(Runs), /3 tệp đang sửa dở/)

    data.online.push('m')
    const run = { id: 'abc12345', machineId: 'm', project: 'Git project', machine: 'Office', goal: 'Review <private>', updatedAt: 1, phase: 'planning', seq: 2, stop: 0 }
    data.runs.push(run)
    assert.match(render(Runs), /Review &lt;private&gt;/)
    assert.match(render(Runs), /Lập kế hoạch/)
    run.stop = 1
    assert.match(render(Runs), /Đã yêu cầu dừng/)

    // M5 capabilities in Projects tab
    data.capabilities.push({
      machineId: 'm',
      agentVersion: 'm5',
      providers: [
        { id: 'sim', kind: 'sim', ready: true, supportsWrite: true },
        { id: 'custom-aider', kind: 'generic-cli', ready: true, supportsWrite: true },
      ],
      presets: ['unit', 'node-check'],
      writeEnabledBindings: ['b'],
      updatedAt: data.serverNow,
    })
    const projectsHtml = render(Projects)
    assert.match(projectsHtml, /custom-aider/)
    assert.match(projectsHtml, /provider add/)
    assert.match(projectsHtml, /Ghi CLI: Bật/)
    assert.match(projectsHtml, /Bộ cài 1-click Windows/)

    // M2/M5 Teams & Workflows tab
    data.definitions.push(
      { kind: 'agent', id: 'analyst', version: 1, name: 'Analyst', state: 'published', builtIn: true, spec: { cli: 'custom-aider', model: 'sonnet-4', maxAccess: 'read', promptSummary: 'Plan', skills: ['karpathy-guidelines'], allowedAreas: [] }, updatedAt: 0 },
      { kind: 'team', id: 'java-review', version: 1, name: 'Java Review', state: 'published', builtIn: true, spec: { lead: 'planner', members: [{ role: 'planner', agentId: 'analyst', agentVersion: 1, maxAccess: 'read' }] }, updatedAt: 0 },
      { kind: 'workflow', id: 'feature', version: 1, name: 'Feature', state: 'published', builtIn: true, spec: { maxReworks: 2, maxActiveMinutes: 60, steps: [{ id: 'plan', kind: 'agent', role: 'planner' }] }, updatedAt: 0 },
    )
    const teamsHtml = render(TeamsWorkflowsTab)
    assert.match(teamsHtml, /Java Review/)
    assert.match(teamsHtml, /Đội Agent/)
    assert.match(teamsHtml, /custom-aider · sonnet-4/)
    assert.match(teamsHtml, /VoltAgent\/awesome-claude-code-subagents/)
    assert.match(teamsHtml, /msitarzewski\/agency-agents/)
    assert.match(teamsHtml, /bmad-code-org\/BMAD-METHOD/)

    // M5.2 explicit workspace mode selector on RunsTab
    const runsV2Html = render(Runs)
    assert.match(runsV2Html, /Chế độ làm việc trên máy/)
    assert.match(runsV2Html, /Trực tiếp/)
    assert.match(runsV2Html, /Worktree/)
    assert.match(runsV2Html, /Tóm tắt tác động/)

    // M4 Mobile Approvals tab (A1 + A2)
    data.approvals.push({
      id: 'ap-1', runId: 'abc12345', machineId: 'm', bindingId: 'b', machine: 'Office', project: 'Git project',
      runGoal: 'Sửa báo cáo quý', stepId: 'accept', attempt: 2, actionKind: 'export_patch', actionId: 'act-1',
      checkpointId: 'cp-2', checkpointDigest: 'abcdef0123456789',
      scope: { changedFiles: 3, additions: 42, deletions: 18, testsPassed: 128, testsTotal: 128, reviewVerdict: 'pass' },
      status: 'pending', version: 1, expiresAt: data.serverNow + 600_000, createdAt: data.serverNow, updatedAt: data.serverNow,
    })
    const apHtml = render(ApprovalsTab)
    assert.match(apHtml, /Nhận bản sửa \(xuất patch trên Office\)/)
    assert.match(apHtml, /128\/128 đạt/)
    assert.match(apHtml, /Tạo patch trên Office/)
  } finally {
    await server.close()
  }
})
