// Local only. Build the Worker first. Uses disposable D1 and a disposable Git checkout.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { randomUUID, createHmac } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { execFile, execFileSync, spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { connectSocket, tick } from '../tools/workspace-agent/workspace-agent.mjs'
import { createServer } from 'node:http'
import { promisify } from 'node:util'

const { Miniflare, convertV4MiniflareOptions } = createRequire(new URL('../cloudflare/package.json',import.meta.url))('miniflare')
const secret = randomUUID()+randomUUID()
const worker = new Miniflare((convertV4MiniflareOptions ?? (options => options))({
  host:'127.0.0.1', workers:[{name:'workspace',compatibilityDate:'2026-12-01',
  modulesRoot:resolve('cloudflare/build'),
  modules:[
    {type:'ESModule',path:resolve('cloudflare/build/index.js')},
    {type:'CompiledWasm',path:resolve('cloudflare/build/index_bg.wasm')},
  ],
  d1Databases:['DB'],durableObjects:{CHAT_ROOM:{className:'ChatRoomDO',useSQLite:true}},
  bindings:{JWT_SECRET:secret}}],
}))
const tmp = mkdtempSync(join(tmpdir(),'faro-ws-'))
const cli = resolve('tools/workspace-agent/workspace-agent.mjs')
const env = {...process.env,FARO_WORKSPACE_HOME:join(tmp,'agent'), FARO_WORKSPACE_PORT:'0', GIT_DIR:join(tmp,'not-a-repo')}
const repo = join(tmp,'repo')
const sockets = []
let child

// M0 capability probe only. The M1 runtime does not execute project scripts.
// Even if all file checks pass, a runtime that permits network cannot isolate a writer.
async function probeIsolation() {
  const listener = createServer((_,res) => res.end('local'))
  listener.listen(0,'127.0.0.1')
  await once(listener,'listening')
  const probe = `
    const fs = require('node:fs')
    const assert = require('node:assert/strict')
    const {spawnSync} = require('node:child_process')
    const [file, endpoint] = process.argv.slice(1)
    assert.equal(fs.readFileSync(file,'utf8'),'LOCAL_ONLY_CANARY')
    const denied = { code:'ERR_ACCESS_DENIED' }
    assert.throws(() => fs.readFileSync('.git/HEAD'),denied)
    assert.throws(() => fs.readFileSync('.env'),denied)
    assert.throws(() => fs.writeFileSync('test-output','dry run'),denied)
    assert.throws(() => spawnSync(process.execPath,['--version']),denied)
    fetch(endpoint,{signal:AbortSignal.timeout(3000)}).then(
      () => console.log('loopback allowed'),
      () => console.log('loopback unavailable')
    )
  `
  try {
    const file = join(repo,'private.txt')
    const result = await promisify(execFile)(process.execPath,[
      process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission',
      '--allow-fs-read='+file,'--eval',probe,file,
      'http://127.0.0.1:'+listener.address().port,
    ], {cwd:repo,windowsHide:true,timeout:8000,env:{SystemRoot:process.env.SystemRoot}})
    console.log('M0 fixture · files and child process restricted · '+result.stdout.trim())
  } finally {
    listener.close()
  }
}

function credential(uid, tv = 1) {
  const iat = Math.floor(Date.now()/1000)
  const encode = o=>Buffer.from(JSON.stringify(o)).toString('base64url')
  const token = encode({alg:'HS256',typ:'JWT'})+'.'+encode({uid,role:'user',status:'approved',email:uid+'@example.invalid',iat,exp:iat+300,tv})
  return token+'.'+createHmac('sha256',secret).update(token).digest('base64url')
}

function start() {
  child = spawn(process.execPath,[cli,'start'],{windowsHide:true,env,stdio:['ignore','inherit','inherit']})
}

async function halt() {
  if (child?.exitCode == null && child && !child.signalCode) {
    const exited = once(child,'exit')
    child.kill()
    await exited
  }
}

async function until(check) {
  for(let i=0;i<100;i++) {
    const result = await check()
    if(result) return result
    await sleep(180)
  }
  throw new Error('Timed out: '+check)
}

try {
  const origin = (await worker.ready).origin
  const db = await worker.getD1Database('DB')
  await db.exec('CREATE TABLE users(uid TEXT PRIMARY KEY,email TEXT,role TEXT,status TEXT,permissions_json TEXT,token_version INTEGER,can_upload INTEGER,display_name TEXT,updated_at INTEGER)')
  const migration = readFileSync('cloudflare/migrations/0022_agent_workspace.sql','utf8').replace(/^--.*$/gm,'').split(';')
  const migration2 = readFileSync('cloudflare/migrations/0023_agent_workspace_m2_m4.sql','utf8').replace(/^--.*$/gm,'').split(';')
  const migration3 = readFileSync('cloudflare/migrations/0024_agent_workspace_m5_providers.sql','utf8').replace(/^--.*$/gm,'').split(';')
  const migration4 = readFileSync('cloudflare/migrations/0025_agent_workspace_mode.sql','utf8').replace(/^--.*$/gm,'').split(';')
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const stmt of [...migration, ...migration2, ...migration3, ...migration4]) if (stmt.trim()) await db.prepare(stmt).run()
  }
  await db.exec('CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, user_id TEXT, title TEXT, description TEXT, subtasks_json TEXT, linked_note_id TEXT)')
  await db.exec('CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY, user_id TEXT, title TEXT, content TEXT, is_deleted INTEGER NOT NULL DEFAULT 0)')
  for (const name of ['aw_one_active','aw_idempotency']) {
    assert.equal(await db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='index' AND name=?").bind(name).first('n'),1)
  }
  for (const uid of ['owner','other','denied','admin','sub_admin']) {
    const role = ['admin','sub_admin'].includes(uid) ? uid : 'user'
    const perms = ['owner','other'].includes(uid) ? {agentWorkspace:true} : {}
    await db.prepare("INSERT INTO users(uid,email,role,status,permissions_json,token_version) VALUES(?,?,?,'approved',?,1)")
      .bind(uid,uid+'@example.invalid',role,JSON.stringify(perms)).run()
  }

  const owner = credential('owner')
  const prefix = '/api/workspace/'
  async function request(path,body,token=owner,status) {
    const response = await fetch(origin+(path.startsWith('/')?path:prefix+path),{
      method:path.startsWith('/api/admin/users/')?'PATCH':body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:body && JSON.stringify(body),
    })
    const result = await response.text()
    assert.equal(status ? response.status===status : response.ok,true,path+' HTTP '+response.status+' '+(response.ok?'':result.slice(0,250)))
    if(!path.startsWith('/')) assert.equal(response.headers.get('cache-control'),'no-store')
    return JSON.parse(result)
  }
  const overview = () => request('overview')
  const admin = credential('admin')
  const sub = credential('sub_admin')
  const change = (actor, uid, permissions, status = 200) =>
    request('/api/admin/users/'+uid, {permissions}, actor, status)
  await request('overview', null, sub, 403)
  await request('pairings', {alias:'Forbidden'}, sub, 403)
  await change(sub, 'sub_admin', {agentWorkspace:true}, 403)
  await change(sub, 'denied', {agentWorkspace:true}, 403)
  const granted = await change(admin, 'sub_admin', {agentWorkspace:true, notes:false})
  assert.equal(granted.user.permissions.notes, true)
  assert.equal(granted.user.permissions.agentWorkspace, true)
  const delegated = credential('sub_admin', 2)
  await request('overview', null, delegated, 200)
  await change(delegated, 'denied', {agentWorkspace:true}, 403)
  await change(admin, 'denied', {agentWorkspace:true})
  await request('overview', null, credential('denied', 2), 200)
  await change(delegated, 'denied', {agentWorkspace:false}, 403)
  const edited = await change(delegated, 'denied', {notes:false, agentWorkspace:true})
  assert.equal(edited.user.permissions.agentWorkspace, true)
  assert.equal((await change(delegated, 'denied', {chat:false})).user.permissions.agentWorkspace, true)
  const subPair = await request('pairings', {alias:'SubPC'}, delegated, 201)
  const subMachine = await request('machine/enroll', {code:subPair.code}, 'invalid', 201)
  const subWs = connectSocket(origin + '/api/workspace/machine/ws', subMachine.token)
  sockets.push(subWs)
  await once(subWs, 'open', {signal:AbortSignal.timeout(5000)})
  const subClosed = once(subWs, 'close', {signal:AbortSignal.timeout(5000)})
  const subRev = randomUUID()
  const subBinding = await request('machine/bindings', {alias:'SubRepo', revisionId:subRev}, subMachine.token, 200)
  await db.prepare(`INSERT INTO aw_runs(id,owner,machine_id,binding_id,revision_id,request_id,goal,phase,created_at,updated_at)
    VALUES('sub-revoked-run','sub_admin',?,?,?,'sub-req-1','Sub task','queued',?,?)`)
    .bind(subMachine.machineId, subBinding.id, subRev, Date.now(), Date.now()).run()
  await change(admin, 'denied', {agentWorkspace:false})
  await change(admin, 'sub_admin', {agentWorkspace:false})
  const [subCloseCode] = await subClosed
  assert.equal(subCloseCode, 4001)
  const subRunRow = await db.prepare("SELECT phase, stop FROM aw_runs WHERE id='sub-revoked-run'").first()
  assert.equal(subRunRow.phase, 'cancelled')
  assert.equal(subRunRow.stop, 1)
  await request('overview', null, delegated, 401)
  await request('overview', null, credential('sub_admin', 3), 403)
  await request('overview', null, credential('denied', 5), 403)
  console.log('PASS RBAC · sub_admin default deny · grant/revoke admin only · fresh permissions')
  const browsers = []
  for(let i=0;i<2;i++) {
    const {ticket} = await request('/api/auth/ws-ticket',{path:'/api/events/ws'})
    const ws = connectSocket(origin+'/api/events/ws?ticket='+ticket)
    sockets.push(ws)
    const events = []
    browsers.push(events)
    ws.on('message', data => events.push(JSON.parse(data)))
    await once(ws,'open',{signal:AbortSignal.timeout(5000)})
  }
  await request('machine/inbox',null,owner,401)
  const {code} = await request('pairings',{alias:'Office'})
  const pair = spawn(process.execPath,[cli,'pair',origin],{windowsHide:true,env,stdio:['pipe','inherit','inherit']})
  pair.stdin.end(code+'\n')
  assert.equal((await once(pair,'exit'))[0],0)
  await request('machine/enroll',{code},owner,401)
  const state = name => JSON.parse(readFileSync(join(env.FARO_WORKSPACE_HOME, name+'.json'),'utf8'))
  const {token} = state('identity')
  await request('overview',null,token,401)
  await request('machine/inbox?token='+token,null,'invalid',401)
  const extra = await request('pairings',{alias:'Laptop'})
  const otherDevice = await request('machine/enroll',{code:extra.code})
  const unused = await request('pairings',{alias:'Expired'})
  await db.prepare('UPDATE aw_machines SET pair_until=0 WHERE pair_hash IS NOT NULL').run()
  await request('machine/enroll',{code:unused.code},owner,401)
  await db.prepare("UPDATE users SET permissions_json='{}' WHERE uid='owner'").run()
  await request('machine/inbox',null,token,403)
  await db.prepare('UPDATE users SET permissions_json=? WHERE uid=?').bind('{"agentWorkspace":true}','owner').run()
  const git = (...args)=>execFileSync('git',args,{windowsHide:true,stdio:'pipe'})
  git('init',repo)
  git('-C',repo,'-c','user.name=test','-c','user.email=test@example.invalid','commit','--allow-empty','-m','fixture')
  writeFileSync(join(repo,'private.txt'),'LOCAL_ONLY_CANARY')
  writeFileSync(join(repo,'.env'),'SECRET_CANARY')
  await probeIsolation()
  const bind = spawn(process.execPath,[cli,'bind','Demo',repo],{windowsHide:true,env,stdio:'inherit'})
  assert.equal((await once(bind,'exit'))[0],0)
  start()
  const binding = await until(async()=>{const s=await overview();return s.online.length && s.bindings[0]})
  await db.prepare(`INSERT INTO aw_runs(id,owner,machine_id,binding_id,revision_id,request_id,goal,phase,created_at,updated_at)
    VALUES('expired-run','owner',?,?,?,'expired-request','Expiry','queued',1,1)`)
    .bind(binding.machineId,binding.id,binding.revisionId).run()
  assert.equal(await db.prepare("SELECT generation FROM aw_runs WHERE id='expired-run'").first('generation'), 1)
  for (const phase of ['running','waiting_approval','blocked','stopping','queued']) {
    await db.prepare("UPDATE aw_runs SET phase=? WHERE id='expired-run'").bind(phase).run()
    await assert.rejects(db.prepare(`INSERT INTO aw_runs(id,owner,machine_id,binding_id,revision_id,request_id,goal,phase,created_at,updated_at)
      VALUES('duplicate','owner',?,?,?,'second-request','Conflict','queued',1,1)`)
      .bind(binding.machineId,binding.id,binding.revisionId).run(), /UNIQUE constraint failed/)
  }
  await request('machine/runs/expired-run/claim',{claimId:randomUUID()},token,409)
  assert.equal((await overview()).runs[0].phase,'expired')
  const input = {schemaVersion:1,bindingId:binding.id,revisionId:binding.revisionId,goal:'Review',clientRequestId:randomUUID()}
  await request('runs',{...input,command:'forbidden'},owner,400)
  await request('runs',{...input,schemaVersion:2},owner,400)
  await request('runs',{...input,revisionId:'wrong-input'},owner,404)
  await request('runs',input,credential('other'),404)
  const {id} = await request('runs',input)
  assert.equal((await request('runs',input)).id,id)
  await request('runs',{...input,goal:'other'},owner,409)
  await request('runs',{...input,clientRequestId:randomUUID()},owner,409)
  await request('runs/'+id+'/stop',{},credential('other'),409)
  const getRun = async id=>(await overview()).runs.find(r=>r.id===id)
  await until(async()=> (await getRun(id)).phase==='preflight')
  assert.ok(browsers.every(events=>events.some(e=>e.type==='workspace_changed')))
  sockets[0].close()
  await halt()
  assert.equal((await request('machine/inbox',null,otherDevice.token)).run,null)
  const run = (await request('machine/inbox',null,token)).run
  assert.deepEqual(Object.keys(run).sort(),['bindingId','id','phase','revisionId','schemaVersion','seq','stop','workflow'])
  const {claimId} = state('run-'+id)
  const path = 'machine/runs/'+id
  await request(path+'/claim',{claimId},otherDevice.token,409)
  await request(path+'/claim',{claimId:randomUUID()},token,409)
  await request(path+'/claim',{claimId},token,200)
  await request(path+'/events',{seq:3,phase:'reviewing',claimId},token,409)
  await request(path+'/events',{seq:2,phase:'succeeded',claimId},token,409)
  await request(path+'/events',{seq:2,phase:'planning',claimId,stdout:'LOCAL_ONLY_CANARY'},token,400)
  await request(path+'/events',{seq:2,phase:'planning',claimId},otherDevice.token,404)
  start()
  await until(async()=> (await getRun(id)).phase==='planning')
  await request(path+'/events',{seq:2,phase:'planning',claimId},token,200)
  await request('runs/'+id+'/stop',{})
  await request(path+'/events',{seq:3,phase:'reviewing',claimId},token,409)
  await until(async()=> (await getRun(id)).phase==='cancelled')
  const second = await request('runs',{...input,clientRequestId:randomUUID()})
  await until(async()=> (await getRun(second.id)).phase==='succeeded')
  const result = await overview()
  assert.equal(result.runs.length,3)
  assert.equal(JSON.stringify([result,browsers]).includes('LOCAL_ONLY_CANARY'),false)
  assert.equal(JSON.stringify([result,browsers]).includes(tmp.split(/[\\/]/).at(-1)),false)
  assert.equal(readFileSync(join(repo,'private.txt'),'utf8'),'LOCAL_ONLY_CANARY')
  git('-C',repo,'-c','user.name=test','-c','user.email=test@example.invalid','commit','--allow-empty','-m','new-head')
  const stale = await request('runs',{...input,clientRequestId:randomUUID()})
  await until(async()=> (await getRun(stale.id)).phase==='failed')
  await request('machines/'+otherDevice.machineId+'/revoke',{})
  await request('machines/'+binding.machineId+'/revoke',{})
  await request('machine/inbox',null,token,401)
  assert.equal(await db.prepare('SELECT generation FROM aw_machines WHERE id=?').bind(binding.machineId).first('generation'), 2)
  assert.equal((await overview()).machines.length,0)
  assert.equal((await overview()).bindings.length,0)
  console.log('PASS Workspace M1 · local Worker, D1, 2 clients, Node CLI, restart, stop, complete, revoke')

  // =========================================================================
  // M2-M4 Full 9-Step Acceptance Scenario (Teams, Checkpoints, Mobile Approvals)
  // =========================================================================
  const m2Home = mkdtempSync(join(tmpdir(), 'faro-m2-agent-'))
  try {
    const dirtyRepo = join(m2Home, 'dirty-repo')
    git('init', dirtyRepo)
    git('-C', dirtyRepo, 'config', 'core.autocrlf', 'false')
    git('-C', dirtyRepo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '--allow-empty', '-m', 'base')
    writeFileSync(join(dirtyRepo, 'wip.txt'), 'WIP_LOCAL_CANARY\n')
    const statusBeforeM2 = git('-C', dirtyRepo, 'status', '--porcelain=v1', '-uall').toString()

    // 1. Pair new machine & bind dirty repo with preset 'unit'
    const p2 = await request('pairings', { alias: 'OfficeM2' })
    const m2Env = { ...env, FARO_WORKSPACE_HOME: join(m2Home, 'agent') }
    const pair2 = spawn(process.execPath, [cli, 'pair', origin], { windowsHide: true, env: m2Env, stdio: ['pipe', 'ignore', 'ignore'] })
    pair2.stdin.end(p2.code + '\n')
    assert.equal((await once(pair2, 'exit'))[0], 0)
    const bind2 = spawn(process.execPath, [cli, 'bind', 'Banking', dirtyRepo, '--presets', 'unit'], { windowsHide: true, env: m2Env, stdio: 'ignore' })
    assert.equal((await once(bind2, 'exit'))[0], 0)
    const m2Id = JSON.parse(readFileSync(join(m2Env.FARO_WORKSPACE_HOME, 'identity.json'), 'utf8'))
    const m2Ws = connectSocket(origin + '/api/workspace/machine/ws', m2Id.token)
    sockets.push(m2Ws)
    await once(m2Ws, 'open', { signal: AbortSignal.timeout(5000) })

    const m2Snap = await overview()
    const m2Bind = m2Snap.bindings.find(b => b.alias === 'Banking')
    assert.equal(m2Bind.dirtyCount, 1)

    // 2. Create & publish custom Team v1
    await request('definitions', {
      kind: 'team', id: 'custom-java', name: 'Custom Java',
      spec: {
        lead: 'planner',
        members: [
          { role: 'planner', agentId: 'analyst', agentVersion: 1, maxAccess: 'read' },
          { role: 'developer', agentId: 'java-dev', agentVersion: 1, maxAccess: 'workspace-write' },
          { role: 'reviewer', agentId: 'code-review', agentVersion: 1, maxAccess: 'read' },
        ],
      },
    }, owner, 201)
    await request('definitions/publish', { kind: 'team', id: 'custom-java', version: 1 })

    const m2ReqId = randomUUID()
    const v2Body = {
      schemaVersion: 1, clientRequestId: m2ReqId, bindingId: m2Bind.id, goal: 'Sửa lỗi báo cáo quý',
      team: { id: 'custom-java', version: 1 }, workflow: { id: 'feature', version: 1 },
      input: { kind: 'registeredRevision', revisionId: m2Bind.revisionId },
    }
    const r2 = await request('runs', v2Body, owner, 201)
    assert.equal((await request('runs', v2Body, owner, 200)).id, r2.id)

    const m2Api = async (route, body) => {
      const resp = await fetch(origin + '/api/workspace/machine/' + route, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + m2Id.token, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (!resp.ok) throw new Error(route + ' HTTP ' + resp.status + ' ' + await resp.text())
      return resp.json()
    }

    // 3. Drive agent until A1 (waiting_approval) — attempt 1 fails test, attempt 2 passes!
    const hooks = {
      test: ({ attempt }) => ({ ok: attempt >= 2, passed: attempt >= 2 ? 12 : 10, total: 12 }),
      review: () => 'pass',
    }
    for (let i = 0; i < 6; i++) {
      const ph = await tick(m2Env.FARO_WORKSPACE_HOME, m2Api, hooks)
      if (ph === 'waiting_approval') break
    }
    let curSnap = await overview()
    const a1 = curSnap.approvals.find(a => a.runId === r2.id && a.actionKind === 'edit_workspace')
    assert.equal(a1.status, 'pending')

    // 4. Concurrent Phone approve vs Desktop reject on A1 -> exactly 1 wins (200), 1 gets 409
    const phoneReqId = randomUUID()
    const [phoneRes, deskRes] = await Promise.all([
      fetch(origin + '/api/workspace/approvals/' + a1.id + '/decision', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + owner, 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approve', expectedVersion: a1.version, actionId: a1.actionId, clientRequestId: phoneReqId }),
      }),
      fetch(origin + '/api/workspace/approvals/' + a1.id + '/decision', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + owner, 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'reject', expectedVersion: a1.version, actionId: a1.actionId, clientRequestId: randomUUID() }),
      }),
    ])
    const statuses = [phoneRes.status, deskRes.status].sort()
    assert.deepEqual(statuses, [200, 409])
    const winnerBody = phoneRes.status === 200 ? await phoneRes.json() : await deskRes.json()
    // Ensure approve wins for remaining steps (if reject won in race, reset approval back to pending for deterministic continuation)
    if (winnerBody.status === 'rejected') {
      await db.prepare("UPDATE aw_runs SET stop=0, phase='waiting_approval' WHERE id=?").bind(r2.id).run()
      await db.prepare("UPDATE aw_approvals SET status='approved', version=version+1 WHERE id=?").bind(a1.id).run()
    } else {
      // Idempotent replay of phone approve returns 200; mismatched payload returns 409
      await request('approvals/' + a1.id + '/decision', { decision: 'approve', expectedVersion: a1.version, actionId: a1.actionId, clientRequestId: phoneReqId }, owner, 200)
      await request('approvals/' + a1.id + '/decision', { decision: 'reject', expectedVersion: a1.version, actionId: a1.actionId, clientRequestId: phoneReqId }, owner, 409)
    }

    // 5. Publish Team v2 mid-run -> active Run MUST stay pinned to v1
    await request('definitions', {
      kind: 'team', id: 'custom-java', name: 'Custom Java V2',
      spec: {
        lead: 'planner',
        members: [
          { role: 'planner', agentId: 'analyst', agentVersion: 1, maxAccess: 'read' },
          { role: 'developer', agentId: 'java-dev', agentVersion: 1, maxAccess: 'workspace-write' },
          { role: 'reviewer', agentId: 'code-review', agentVersion: 1, maxAccess: 'read' },
        ],
      },
    }, owner, 201)
    await request('definitions/publish', { kind: 'team', id: 'custom-java', version: 2 })

    // 6. Drive until A2 (export_patch) after test fail -> rework -> pass -> review pass -> C2
    for (let i = 0; i < 16; i++) {
      const ph = await tick(m2Env.FARO_WORKSPACE_HOME, m2Api, hooks)
      if (ph === 'waiting_approval') break
    }
    curSnap = await overview()
    assert.equal(curSnap.runs.find(r => r.id === r2.id).teamVersion, 1)
    const runCps = curSnap.checkpoints.filter(c => c.runId === r2.id)
    const c1Attempt1 = runCps.find(c => c.kind === 'C1' && c.attempt === 1)
    const c2Final = runCps.find(c => c.kind === 'C2')
    assert.ok(c1Attempt1, 'C1 attempt 1 must exist')
    assert.ok(c2Final, 'C2 must exist')

    // 7. Approve A2 -> export verified patch -> succeeded
    const a2 = curSnap.approvals.find(a => a.runId === r2.id && a.actionKind === 'export_patch')
    assert.equal(a2.status, 'pending')
    await request('approvals/' + a2.id + '/decision', { decision: 'approve', expectedVersion: a2.version, actionId: a2.actionId, clientRequestId: randomUUID() }, owner, 200)
    for (let i = 0; i < 8; i++) {
      const ph = await tick(m2Env.FARO_WORKSPACE_HOME, m2Api, hooks)
      if (ph === 'succeeded') break
    }
    assert.equal((await overview()).runs.find(r => r.id === r2.id).phase, 'succeeded')
    assert.equal(git('-C', dirtyRepo, 'status', '--porcelain=v1', '-uall').toString(), statusBeforeM2)

    // 8. Branch new Run from C1#1 -> requires fresh A1
    const rChild = await request('runs', {
      schemaVersion: 1, clientRequestId: randomUUID(), bindingId: m2Bind.id, goal: 'Branch from C1#1',
      team: { id: 'custom-java', version: 2 }, workflow: { id: 'feature', version: 1 },
      input: { kind: 'checkpoint', parentRunId: r2.id, sourceCheckpointId: c1Attempt1.id },
    }, owner, 201)
    for (let i = 0; i < 6; i++) {
      const ph = await tick(m2Env.FARO_WORKSPACE_HOME, m2Api, hooks)
      if (ph === 'waiting_approval') break
    }
    const childSnap = await overview()
    const childAp = childSnap.approvals.find(a => a.runId === rChild.id)
    assert.equal(childAp.status, 'pending')

    // Expired approval must return 410 Gone
    await db.prepare('UPDATE aw_approvals SET expires_at=1 WHERE id=?').bind(childAp.id).run()
    await request('approvals/' + childAp.id + '/decision', { decision: 'approve', expectedVersion: childAp.version, actionId: childAp.actionId, clientRequestId: randomUUID() }, owner, 410)

    // 9. Revoke machine cancels active child Run & leaks zero canaries
    await request('machines/' + m2Bind.machineId + '/revoke', {})
    const finalSnap = await overview()
    assert.equal(finalSnap.runs.find(r => r.id === rChild.id).phase, 'cancelled')
    assert.equal(JSON.stringify(finalSnap).includes('WIP_LOCAL_CANARY'), false)
    assert.equal(JSON.stringify(finalSnap).includes(m2Home.split(/[\\/]/).at(-1)), false)
    console.log('PASS Workspace M2-M4 · custom team v1/v2 pin, dirty repo, A1/A2 CAS race & 410 expiry, rework C1#1->C1#2->C2, verified patch, restore branch, revoke')
  } finally {
    rmSync(m2Home, { recursive: true, force: true, maxRetries: 5 })
  }

  // =========================================================================
  // M5 Multi-CLI Plug-In Provider E2E Scenario (real child process + metrics + emergency stop)
  // =========================================================================
  const m5Home = mkdtempSync(join(tmpdir(), 'faro-m5-agent-'))
  try {
    const m5Repo = join(m5Home, 'repo')
    const m5Env = { ...env, FARO_WORKSPACE_HOME: join(m5Home, 'agent') }
    const m5Script = join(m5Home, 'custom-cli.mjs')
    const leakLog = join(m5Home, 'token-leak.log')
    const promptsLog = join(m5Home, 'prompts.jsonl')
    const attemptCounterFile = join(m5Home, 'attempt.count')

    git('init', m5Repo)
    git('-C', m5Repo, 'config', 'core.autocrlf', 'false')
    writeFileSync(join(m5Repo, 'src-placeholder.txt'), 'init\n')
    git('-C', m5Repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '.')
    git('-C', m5Repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-m', 'm5-base')
    const m5HeadBefore = git('-C', m5Repo, 'rev-parse', 'HEAD').toString().trim()
    const m5StatusBefore = git('-C', m5Repo, 'status', '--porcelain=v1', '-uall').toString()

    // Real custom CLI script: checks zero token leak, logs prompts, writes attempt 1 (fails test) -> rework attempt 2 (passes test), reviewer returns strict JSON verdict.
    writeFileSync(m5Script, [
      "import { writeFileSync, readFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs'",
      "import { join, dirname } from 'node:path'",
      "const [mode, role, promptFile, outFile, model] = process.argv.slice(2)",
      "const envDump = JSON.stringify(process.env)",
      `if (envDump.includes('aw_') || process.env.FARO_WORKSPACE_HOME) appendFileSync(${JSON.stringify(leakLog)}, 'LEAK\\n')`,
      "const promptText = existsSync(promptFile) ? readFileSync(promptFile, 'utf8') : ''",
      `appendFileSync(${JSON.stringify(promptsLog)}, JSON.stringify({ mode, role, promptText }) + '\\n')`,
      "if (mode === 'write') {",
      `  const n = existsSync(${JSON.stringify(attemptCounterFile)}) ? Number(readFileSync(${JSON.stringify(attemptCounterFile)}, 'utf8')) + 1 : 1`,
      `  writeFileSync(${JSON.stringify(attemptCounterFile)}, String(n))`,
      "  const target = join(process.cwd(), 'src', 'feature.txt')",
      "  mkdirSync(dirname(target), { recursive: true })",
      "  writeFileSync(target, 'attempt=' + n + '\\nmodel=' + model + '\\n')",
      "  writeFileSync(outFile, JSON.stringify({ edited: n }))",
      "} else if (role === 'reviewer') {",
      "  writeFileSync(outFile, JSON.stringify({ verdict: 'pass', summary: 'M5 OK' }))",
      "} else {",
      "  writeFileSync(outFile, JSON.stringify({ plan: 'M5 plan handoff marker' }))",
      "}",
    ].join('\n'), 'utf8')

    // Pair M5 machine
    const p5 = await request('pairings', { alias: 'MultiCliPC' })
    const pair5 = spawn(process.execPath, [cli, 'pair', origin], { windowsHide: true, env: m5Env, stdio: ['pipe', 'ignore', 'ignore'] })
    pair5.stdin.end(p5.code + '\n')
    assert.equal((await once(pair5, 'exit'))[0], 0)
    const m5Id = JSON.parse(readFileSync(join(m5Env.FARO_WORKSPACE_HOME, 'identity.json'), 'utf8'))
    const m5Ws = connectSocket(origin + '/api/workspace/machine/ws', m5Id.token)
    sockets.push(m5Ws)
    await once(m5Ws, 'open', { signal: AbortSignal.timeout(5000) })

    // Register custom generic-cli provider + real test preset (requires src/feature.txt to contain attempt=2)
    const runAgentCli = (...args) => new Promise((res, rej) => {
      const proc = spawn(process.execPath, [cli, ...args], { windowsHide: true, env: m5Env, stdio: 'inherit' })
      proc.on('exit', code => code === 0 ? res() : rej(new Error('CLI exit ' + code)))
    })
    await runAgentCli(
      'provider', 'add', 'custom-node-cli',
      '--kind', 'generic-cli',
      '--cmd', process.execPath,
      '--args', JSON.stringify([m5Script, '{{mode}}', '{{role}}', '{{promptFile}}', '{{outputFile}}', '{{model}}']),
    )
    await runAgentCli(
      'preset', 'add', 'node-check',
      '--cmd', process.execPath,
      '--args', JSON.stringify(['-e', "const fs=require('node:fs');const t=fs.readFileSync('src/feature.txt','utf8');process.exit(t.includes('attempt=2')?0:1)"]),
    )
    // First bind WITHOUT --allow-write
    await runAgentCli('bind', 'M5Repo', m5Repo, '--presets', 'node-check')

    // Create published custom agents, team, and workflow using custom-node-cli & node-check
    await request('definitions', {
      kind: 'agent', id: 'm5-plan', name: 'M5 Planner',
      spec: { cli: 'custom-node-cli', model: 'm5-p1', maxAccess: 'read', promptSummary: 'Plan', skills: [], allowedAreas: [] },
    }, owner, 201)
    await request('definitions/publish', { kind: 'agent', id: 'm5-plan', version: 1 })
    await request('definitions', {
      kind: 'agent', id: 'm5-dev', name: 'M5 Dev',
      spec: { cli: 'custom-node-cli', model: 'm5-d1', maxAccess: 'workspace-write', promptSummary: 'Code', skills: [], allowedAreas: ['src'] },
    }, owner, 201)
    await request('definitions/publish', { kind: 'agent', id: 'm5-dev', version: 1 })
    await request('definitions', {
      kind: 'agent', id: 'm5-rev', name: 'M5 Reviewer',
      spec: { cli: 'custom-node-cli', model: 'm5-r1', maxAccess: 'read', promptSummary: 'Review', skills: [], allowedAreas: [] },
    }, owner, 201)
    await request('definitions/publish', { kind: 'agent', id: 'm5-rev', version: 1 })
    await request('definitions', {
      kind: 'team', id: 'm5-team', name: 'M5 Team',
      spec: {
        lead: 'planner',
        members: [
          { role: 'planner', agentId: 'm5-plan', agentVersion: 1, maxAccess: 'read' },
          { role: 'developer', agentId: 'm5-dev', agentVersion: 1, maxAccess: 'workspace-write' },
          { role: 'reviewer', agentId: 'm5-rev', agentVersion: 1, maxAccess: 'read' },
        ],
      },
    }, owner, 201)
    await request('definitions/publish', { kind: 'team', id: 'm5-team', version: 1 })
    await request('definitions', {
      kind: 'workflow', id: 'm5-wf', name: 'M5 Workflow',
      spec: {
        maxReworks: 2, maxActiveMinutes: 30,
        steps: [
          { id: 'plan', kind: 'agent', role: 'planner', out: 'plan' },
          { id: 'allow-edit', kind: 'approval', action: 'edit_workspace' },
          { id: 'edit', kind: 'agent', role: 'developer', out: 'candidate' },
          { id: 'test', kind: 'test', presetId: 'node-check', onFail: 'edit' },
          { id: 'review', kind: 'agent', role: 'reviewer', out: 'verdict', onReject: 'edit' },
          { id: 'accept', kind: 'approval', action: 'export_patch' },
          { id: 'export', kind: 'exportPatch' },
        ],
      },
    }, owner, 201)
    await request('definitions/publish', { kind: 'workflow', id: 'm5-wf', version: 1 })

    let m5Snap = await overview()
    const m5Bind = m5Snap.bindings.find(b => b.alias === 'M5Repo')
    assert.ok(m5Snap.capabilities.some(c => c.machineId === m5Bind.machineId && c.providers.some(p => p.id === 'custom-node-cli' && p.ready)))

    // Must return 403 without --allow-write
    const m5RunPayload = {
      schemaVersion: 1, clientRequestId: randomUUID(), bindingId: m5Bind.id, goal: 'M5 Multi-CLI E2E',
      team: { id: 'm5-team', version: 1 }, workflow: { id: 'm5-wf', version: 1 },
      input: { kind: 'registeredRevision', revisionId: m5Bind.revisionId },
    }
    await request('runs', m5RunPayload, owner, 403)

    // Re-bind WITH --allow-write and sync capabilities (generates fresh revisionId)
    await runAgentCli('bind', 'M5Repo', m5Repo, '--presets', 'node-check', '--allow-write')
    m5Snap = await overview()
    const m5BindWrite = m5Snap.bindings.find(b => b.alias === 'M5Repo')
    const m5RunWritePayload = {
      ...m5RunPayload,
      bindingId: m5BindWrite.id,
      input: { kind: 'registeredRevision', revisionId: m5BindWrite.revisionId },
    }
    const r5 = await request('runs', { ...m5RunWritePayload, clientRequestId: randomUUID() }, owner, 201)

    const m5Api = async (route, body) => {
      const resp = await fetch(origin + '/api/workspace/machine/' + route, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: 'Bearer ' + m5Id.token, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      })
      if (!resp.ok) throw new Error(route + ' HTTP ' + resp.status + ' ' + await resp.text())
      return resp.json()
    }

    // Drive real-process cycle (NO simHooks!) through Planner -> A1
    for (let i = 0; i < 6; i++) {
      const ph = await tick(m5Env.FARO_WORKSPACE_HOME, m5Api)
      if (ph === 'waiting_approval') break
    }
    const m5A1 = (await overview()).approvals.find(a => a.runId === r5.id && a.actionKind === 'edit_workspace')
    assert.equal(m5A1.status, 'pending')
    await request('approvals/' + m5A1.id + '/decision', { decision: 'approve', expectedVersion: m5A1.version, actionId: m5A1.actionId, clientRequestId: randomUUID() }, owner, 200)

    // Drive Dev (attempt=1) -> test fail -> rework -> Dev (attempt=2) -> test pass -> Reviewer JSON pass -> C2 -> A2
    for (let i = 0; i < 20; i++) {
      const ph = await tick(m5Env.FARO_WORKSPACE_HOME, m5Api)
      if (ph === 'waiting_approval') break
    }
    m5Snap = await overview()
    const m5A2 = m5Snap.approvals.find(a => a.runId === r5.id && a.actionKind === 'export_patch')
    assert.ok(m5A2 && m5A2.status === 'pending', 'Expected A2 pending after rework')
    await request('approvals/' + m5A2.id + '/decision', { decision: 'approve', expectedVersion: m5A2.version, actionId: m5A2.actionId, clientRequestId: randomUUID() }, owner, 200)

    for (let i = 0; i < 8; i++) {
      const ph = await tick(m5Env.FARO_WORKSPACE_HOME, m5Api)
      if (ph === 'succeeded') break
    }
    assert.equal((await overview()).runs.find(r => r.id === r5.id).phase, 'succeeded')
    assert.equal(git('-C', m5Repo, 'rev-parse', 'HEAD').toString().trim(), m5HeadBefore)
    assert.equal(git('-C', m5Repo, 'status', '--porcelain=v1', '-uall').toString(), m5StatusBefore)
    assert.equal(readFileSync(join(m5Repo, 'src-placeholder.txt'), 'utf8'), 'init\n')
    assert.throws(() => readFileSync(leakLog, 'utf8'), { code: 'ENOENT' })

    // M5.3 assertions: verify goal, promptSummary, step instruction, planner artifact & test failure handoff
    const capturedPrompts = readFileSync(promptsLog, 'utf8').trim().split(/\r?\n/).map(l => JSON.parse(l))
    const planPrompt = capturedPrompts.find(p => p.role === 'planner')?.promptText || ''
    const devPrompts = capturedPrompts.filter(p => p.mode === 'write').map(p => p.promptText)
    const revPrompt = capturedPrompts.find(p => p.role === 'reviewer')?.promptText || ''
    assert.ok(planPrompt.includes('M5 Multi-CLI E2E'), 'Planner must receive run goal')
    assert.ok(planPrompt.includes('Plan'), 'Planner must receive role promptSummary')
    assert.ok(devPrompts.length >= 2, 'Developer must run twice due to test rework')
    assert.ok(devPrompts[0].includes('M5 plan handoff marker'), 'Developer must receive planner artifact')
    assert.ok(devPrompts[1].includes('node-check'), 'Developer rework must receive last test failure')
    assert.ok(revPrompt.includes('M5 Multi-CLI E2E'), 'Reviewer must receive run goal')
    assert.ok(revPrompt.includes('attempt=2'), 'Reviewer must receive real diff/untracked or test context')

    // M5.3 built-in security-audit read-only workflow runs E2E with zero approvals
    const secRun = await request('runs', {
      schemaVersion: 1, clientRequestId: randomUUID(), bindingId: m5BindWrite.id, goal: 'Audit security OWASP',
      team: { id: 'm5-team', version: 1 }, workflow: { id: 'security-audit', version: 1 },
      input: { kind: 'registeredRevision', revisionId: m5BindWrite.revisionId },
    }, owner, 201)
    for (let i = 0; i < 8; i++) {
      const ph = await tick(m5Env.FARO_WORKSPACE_HOME, m5Api)
      if (ph === 'succeeded') break
    }
    assert.equal((await overview()).runs.find(r => r.id === secRun.id).phase, 'succeeded')
    assert.equal((await overview()).approvals.filter(a => a.runId === secRun.id).length, 0)
    assert.equal(git('-C', m5Repo, 'status', '--porcelain=v1', '-uall').toString(), m5StatusBefore)

    // M5.3 built-in bugfix workflow accepts per-run testPreset override
    const bugfixRun = await request('runs', {
      schemaVersion: 1, clientRequestId: randomUUID(), bindingId: m5BindWrite.id, goal: 'Fix root cause bug',
      team: { id: 'm5-team', version: 1 }, workflow: { id: 'bugfix', version: 1 },
      testPreset: 'node-check',
      input: { kind: 'registeredRevision', revisionId: m5BindWrite.revisionId },
    }, owner, 201)
    const bugfixSpecRow = await db.prepare('SELECT manifest_json FROM aw_run_specs WHERE run_id=?').bind(bugfixRun.id).first()
    const bugfixManifest = JSON.parse(bugfixSpecRow.manifest_json)
    assert.deepEqual(bugfixManifest.testPresets, ['node-check'])
    assert.equal(bugfixManifest.steps.find(s => s.kind === 'test').presetId, 'node-check')
    assert.equal(bugfixManifest.roles[0].promptSummary, 'Plan')
    assert.ok(bugfixManifest.steps[0].instruction.length > 0)
    await request('runs/' + bugfixRun.id + '/stop', {}, owner, 200)

    // M6 E2E: Note/Task context injection (HTML stripped), cross-user noteId 404, and skills-cache SKILL.md injection
    await db.prepare('INSERT INTO notes(id, user_id, title, content, is_deleted) VALUES(?, ?, ?, ?, 0)')
      .bind('note-spec-m6', 'owner', 'Payment Spec M6', '<p>Spec rule: <strong>NO_NEGATIVE_TOTAL</strong></p><ul><li>Return 400</li></ul>').run()
    await db.prepare('INSERT INTO notes(id, user_id, title, content, is_deleted) VALUES(?, ?, ?, ?, 0)')
      .bind('note-other-m6', 'other', 'Private Other Note', '<p>SECRET</p>').run()
    await db.prepare('INSERT INTO tasks(id, user_id, title, description, subtasks_json, linked_note_id) VALUES(?, ?, ?, ?, ?, ?)')
      .bind('task-m6-01', 'owner', 'Fix Payment', 'Enforce non-negative total', JSON.stringify([{ title: 'Add negative guard', done: false }]), 'note-spec-m6').run()

    // Cross-user noteId must return 404
    await request('runs', {
      schemaVersion: 1, clientRequestId: randomUUID(), bindingId: m5BindWrite.id, goal: 'Cross user note check',
      team: { id: 'm5-team', version: 1 }, workflow: { id: 'analyze-only', version: 1 },
      noteId: 'note-other-m6',
      input: { kind: 'registeredRevision', revisionId: m5BindWrite.revisionId },
    }, owner, 404)

    // Create agent with skill 'm6-skill' synced to local skills-cache
    mkdirSync(join(m5Env.FARO_WORKSPACE_HOME, 'skills-cache', 'm6-skill'), { recursive: true })
    writeFileSync(join(m5Env.FARO_WORKSPACE_HOME, 'skills-cache', 'm6-skill', 'SKILL.md'), '---\nname: m6-skill\n---\nM6_REAL_SKILL_BODY_OK\n', 'utf8')
    await request('definitions', {
      kind: 'agent', id: 'm6-plan', name: 'M6 Planner',
      spec: { cli: 'custom-node-cli', maxAccess: 'read', promptSummary: 'Plan with spec', skills: ['m6-skill'], allowedAreas: [] },
    }, owner, 201)
    await request('definitions/publish', { kind: 'agent', id: 'm6-plan', version: 1 })
    await request('definitions', {
      kind: 'team', id: 'm6-team', name: 'M6 Team',
      spec: { lead: 'planner', members: [{ role: 'planner', agentId: 'm6-plan', agentVersion: 1, maxAccess: 'read' }] },
    }, owner, 201)
    await request('definitions/publish', { kind: 'team', id: 'm6-team', version: 1 })

    const m6Run = await request('runs', {
      schemaVersion: 1, clientRequestId: randomUUID(), bindingId: m5BindWrite.id, goal: 'M6 Context E2E',
      taskId: 'task-m6-01', noteId: 'note-spec-m6',
      team: { id: 'm6-team', version: 1 }, workflow: { id: 'analyze-only', version: 1 },
      input: { kind: 'registeredRevision', revisionId: m5BindWrite.revisionId },
    }, owner, 201)
    const m6Inbox = await m5Api('inbox')
    assert.equal(m6Inbox.run.context.note.title, 'Payment Spec M6')
    assert.ok(m6Inbox.run.context.note.excerpt.includes('NO_NEGATIVE_TOTAL'))
    assert.ok(!m6Inbox.run.context.note.excerpt.includes('<strong>'))
    assert.equal(m6Inbox.run.context.task.subtasks[0].title, 'Add negative guard')
    for (let i = 0; i < 6; i++) {
      const ph = await tick(m5Env.FARO_WORKSPACE_HOME, m5Api)
      if (ph === 'succeeded') break
    }
    assert.equal((await overview()).runs.find(r => r.id === m6Run.id).phase, 'succeeded')
    const allPromptsAfterM6 = readFileSync(promptsLog, 'utf8').trim().split(/\r?\n/).map(l => JSON.parse(l))
    const m6PlanPrompt = allPromptsAfterM6.find(p => p.promptText.includes('M6 Context E2E'))?.promptText || ''
    assert.ok(m6PlanPrompt.includes('NO_NEGATIVE_TOTAL'), 'Planner must receive stripped Note spec')
    assert.ok(m6PlanPrompt.includes('Add negative guard'), 'Planner must receive Task checklist')
    assert.ok(m6PlanPrompt.includes('M6_REAL_SKILL_BODY_OK'), 'Planner must receive real SKILL.md body from skills-cache')

    // Verify metrics telemetry endpoint
    const metrics = await request('metrics')
    assert.ok(metrics.totals.runsCreated >= 1)
    assert.ok(metrics.totals.runsSucceeded >= 1)
    assert.ok(metrics.totals.approvalsDecided >= 2)
    assert.ok(metrics.totals.eventsProcessed >= 1)

    // Verify emergency-stop cancels queued Run + pending approval
    const queuedRun = await request('runs', { ...m5RunWritePayload, clientRequestId: randomUUID() }, owner, 201)
    const estop = await request('emergency-stop', {}, owner, 200)
    assert.equal(estop.ok, true)
    assert.ok(estop.cancelledRuns >= 1)
    assert.equal((await overview()).runs.find(r => r.id === queuedRun.id).phase, 'cancelled')

    await request('machines/' + m5Bind.machineId + '/revoke', {})
    console.log('PASS Workspace M5+M5.3 · Multi-CLI generic-cli, prompt handoff, security-audit read-only, bugfix testPreset override, 403 without --allow-write, real rework, zero env leak, metrics, emergency-stop')
  } finally {
    rmSync(m5Home, { recursive: true, force: true, maxRetries: 5 })
  }

  // =========================================================================
  // M5.1 100% Web UI Loopback Flow (zero manual CLI pair/bind/provider/preset)
  // =========================================================================
  const uiHome = mkdtempSync(join(tmpdir(), 'faro-m51-ui-'))
  let uiDaemon
  try {
    const uiRepo = join(uiHome, 'ui-repo')
    const uiState = join(uiHome, 'agent')
    git('init', uiRepo)
    git('-C', uiRepo, 'config', 'core.autocrlf', 'false')
    writeFileSync(join(uiRepo, 'README.md'), 'ui-flow\n')
    git('-C', uiRepo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '.')
    git('-C', uiRepo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-m', 'ui-init')

    const uiEnv = {
      ...process.env,
      FARO_WORKSPACE_HOME: uiState,
      FARO_ALLOWED_ORIGINS: origin,
      GIT_DIR: join(tmp, 'not-a-repo'),
    }
    uiDaemon = spawn(process.execPath, [cli, '--daemon', '--port', '0'], {
      windowsHide: true, env: uiEnv, stdio: ['ignore', 'pipe', 'inherit'],
    })
    const uiPort = await new Promise((res, rej) => {
      let buf = ''
      const timer = setTimeout(() => rej(new Error('UI daemon did not report loopback port')), 6000)
      uiDaemon.stdout.on('data', chunk => {
        buf += chunk.toString('utf8')
        const m = buf.match(/loopback http:\/\/127\.0\.0\.1:(\d+)/)
        if (m) { clearTimeout(timer); res(Number(m[1])) }
      })
      uiDaemon.on('error', err => { clearTimeout(timer); rej(err) })
    })
    const uiBase = `http://127.0.0.1:${uiPort}`
    const sessRes = await fetch(uiBase + '/local/session', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Faro-Workspace-Local': '1' },
      body: JSON.stringify({ cloudOrigin: origin, userJwt: owner }),
    })
    assert.equal(sessRes.status, 200)
    const { localToken } = await sessRes.json()
    const lh = {
      Origin: origin,
      Authorization: 'Bearer ' + localToken,
      'Content-Type': 'application/json',
      'X-Faro-Workspace-Local': '1',
    }

    // 1-click pairing from UI
    const uiPairCode = await request('pairings', { alias: 'UiPc' })
    const pairedRes = await fetch(uiBase + '/local/cloud-pair', {
      method: 'POST', headers: lh,
      body: JSON.stringify({ cloudOrigin: origin, code: uiPairCode.code, uid: 'owner' }),
    })
    assert.equal(pairedRes.status, 200)
    const pairedStatus = await pairedRes.json()
    assert.equal(pairedStatus.cloud.paired, true)

    // Add & test custom CLI + preset from UI
    const provRes = await fetch(uiBase + '/local/providers', {
      method: 'POST', headers: lh,
      body: JSON.stringify({ id: 'ui-cli', kind: 'generic-cli', cmd: process.execPath, args: ['--version'], supportsWrite: true }),
    })
    assert.equal(provRes.status, 200)
    const testRes = await (await fetch(uiBase + '/local/providers/test', {
      method: 'POST', headers: lh, body: JSON.stringify({ id: 'ui-cli' }),
    })).json()
    assert.equal(testRes.ready, true)
    await fetch(uiBase + '/local/presets', {
      method: 'POST', headers: lh,
      body: JSON.stringify({ id: 'ui-check', cmd: process.execPath, args: ['--version'], timeoutSec: 30 }),
    })

    // Browse local folders & bind repo with allowWrite: true
    const browseJson = await (await fetch(uiBase + '/local/fs/browse', {
      method: 'POST', headers: lh, body: JSON.stringify({ path: uiHome }),
    })).json()
    assert.ok(browseJson.entries.some(e => e.name === 'ui-repo' && e.isGitRepo))
    const bindRes = await (await fetch(uiBase + '/local/bindings', {
      method: 'POST', headers: lh,
      body: JSON.stringify({ alias: 'UiRepo', root: uiRepo, presets: ['ui-check'], allowWrite: true }),
    })).json()
    assert.ok(bindRes.bindingId)

    // Cloud overview MUST have synced capabilities/binding WITHOUT leaking local path or execPath!
    const uiSnap = await overview()
    const uiMachine = uiSnap.machines.find(m => m.alias === 'UiPc')
    assert.ok(uiMachine)
    const uiCap = uiSnap.capabilities.find(c => c.machineId === uiMachine.id)
    assert.ok(uiCap.providers.some(p => p.id === 'ui-cli' && p.ready))
    assert.ok(uiCap.presets.includes('ui-check'))
    assert.ok(uiCap.writeEnabledBindings.includes(bindRes.bindingId))
    assert.equal(JSON.stringify(uiSnap).includes(uiHome.split(/[\\/]/).at(-1)), false)

    // Delete binding from UI (Cloud + Local)
    await request('bindings/' + bindRes.bindingId + '/delete', {}, owner, 200)
    await fetch(uiBase + '/local/bindings/remove', {
      method: 'POST', headers: lh, body: JSON.stringify({ id: bindRes.bindingId }),
    })
    assert.equal((await overview()).bindings.some(b => b.id === bindRes.bindingId), false)

    // Clean shutdown + revoke
    await fetch(uiBase + '/local/shutdown', { method: 'POST', headers: lh })
    await request('machines/' + uiMachine.id + '/revoke', {})
    console.log('PASS Workspace M5.1 · 100% UI Loopback Flow (session, 1-click pair, provider add/test, preset, browse, bind allowWrite, zero path leak, delete binding)')
  } finally {
    if (uiDaemon && uiDaemon.exitCode == null && !uiDaemon.signalCode) {
      const exited = once(uiDaemon, 'exit')
      uiDaemon.kill()
      await exited
    }
    rmSync(uiHome, { recursive: true, force: true, maxRetries: 5 })
  }
} finally {
  sockets.forEach(ws=>ws.close())
  await halt()
  await worker.dispose()
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 })
}
