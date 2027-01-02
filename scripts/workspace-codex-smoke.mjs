// Optional M0 capability probe. Test home, no credentials, no real model, no tools.
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'

function deferred() {
  const result = {}
  result.promise = new Promise((resolve, reject) => Object.assign(result, { resolve, reject }))
  return result
}

const home = mkdtempSync(join(tmpdir(), 'faro-stdio-'))
const reached = deferred()
const model = createServer(async (req, res) => {
  if (req.method !== 'POST' || !req.url.endsWith('/responses')) {
    res.writeHead(404).end()
    return
  }
  let input = ''
  for await (const chunk of req) input += chunk
  // Hold this request open until turn/interrupt.
  res.writeHead(200, {'Content-Type':'text/event-stream'})
  res.flushHeaders()
  reached.resolve(input)
})
model.listen(0, '127.0.0.1')
await once(model, 'listening')
const origin = 'http://127.0.0.1:' + model.address().port + '/v1'
writeFileSync(join(home,'config.toml'), `
model = "gpt-5"
model_provider = "localfixture"
approval_policy = "never"
sandbox_mode = "read-only"
developer_instructions = "FARO_INSTRUCTION_CANARY"
[features]
plugins = false
[model_providers.localfixture]
name = "localfixture"
base_url = "${origin}"
wire_api = "responses"
[analytics]
enabled = false
`)
const env = { CODEX_HOME:home, HOME:home, USERPROFILE:home, OPENAI_BASE_URL:origin }
for (const key of ['PATH','SystemRoot','WINDIR','TEMP','TMP','PATHEXT']) env[key] = process.env[key]
const child = spawn(process.argv[2] || 'codex', ['app-server','--stdio'], {
  cwd:home,env,windowsHide:true,stdio:['pipe','pipe','ignore'],
})
const calls = new Map()
const complete = deferred()
let sequence = 0
const lines = createInterface({input:child.stdout})
lines.on('line', line => {
  const event = JSON.parse(line)
  if (event.method === 'turn/completed') complete.resolve(event.params.turn.status)
  const call = calls.get(event.id)
  if (!call || event.method) return
  if (event.error) call.reject(new Error(event.error.message))
  else call.resolve(event.result)
  calls.delete(event.id)
})
function rpc(method,params) {
  const id = ++sequence
  const result = deferred()
  calls.set(id,result)
  child.stdin.write(JSON.stringify({method,id,params})+'\n')
  return result.promise
}
async function probe() {
  const info = await rpc('initialize',{clientInfo:{name:'faro_probe',version:'1.0.0'}})
  assert.ok(info.userAgent)
  child.stdin.write('{"method":"initialized"}\n')
  const thread = await rpc('thread/start',{cwd:home,ephemeral:true,sandbox:'read-only',approvalPolicy:'never',modelProvider:'localfixture'})
  assert.equal(thread.modelProvider,'localfixture')
  assert.equal(thread.sandbox.type,'readOnly')
  const threadId = thread.thread.id
  const {turn} = await rpc('turn/start',{threadId,input:[{type:'text',text:'FARO_TASK_CANARY'}]})
  const payload = await reached.promise
  assert.ok(payload.includes('FARO_TASK_CANARY') && payload.includes('FARO_INSTRUCTION_CANARY'))
  await rpc('turn/interrupt',{threadId,turnId:turn.id})
  assert.equal(await complete.promise,'interrupted')
  console.log('PASS Codex stdio · ephemeral thread, readOnly, local provider, instructions, interrupt')
}
let timer
try {
  await Promise.race([probe(),new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(new Error('Timed out at RPC '+sequence)),18000)
    child.once('error',reject)
    child.once('exit',code=>reject(new Error('Codex exited: '+code)))
  })])
} finally {
  clearTimeout(timer)
  lines.close()
  if (child.pid && child.exitCode === null) {
    const exit = once(child,'exit')
    child.stdin.end()
    const timeout = setTimeout(() => child.kill(), 3000)
    await exit
    clearTimeout(timeout)
  }
  model.closeAllConnections()
  model.close()
  for (let attempt = 0; ; attempt++) {
    try { rmSync(home, { recursive: true, force: true }); break }
    catch (error) {
      if (error.code !== 'EPERM' || attempt >= 8) throw error
      await delay(250)
    }
  }
}
