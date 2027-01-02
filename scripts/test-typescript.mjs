// Node 20 test runner only. The standalone Workspace Agent never imports this file.
import * as modules from 'node:module'
import { isMainThread } from 'node:worker_threads'
import { readFile } from 'node:fs/promises'

if (isMainThread && !process.features.typescript) modules.register(import.meta.url)

// Build Hub tests also mock module aliases. Node 20 runs loader hooks on a worker.
let aliases = {}
let sequence = 0
export function mockModules(mapping) {
  if (modules.registerHooks) {
    aliases = mapping
    return modules.registerHooks({ resolve })
  }
  const { port1, port2 } = new MessageChannel()
  modules.register(import.meta.url + '?mock=' + ++sequence, {
    data: { mapping, port: port2 }, transferList: [port2],
  })
  return { deregister: () => port1.close() }
}

export function initialize(data) {
  if (!data) return
  aliases = data.mapping
  data.port.once('close', () => { aliases = {} })
  data.port.unref()
}

export function resolve(specifier, context, nextResolve) {
  if (Object.hasOwn(aliases, specifier)) return { shortCircuit: true, url: aliases[specifier] }
  return nextResolve(specifier, context)
}

export async function load(url, context, nextLoad) {
  if (!url.startsWith('file:') || !new URL(url).pathname.endsWith('.ts')) return nextLoad(url, context)
  const ts = await import('typescript')
  const { outputText } = ts.transpileModule(await readFile(new URL(url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  })
  return { format: 'module', shortCircuit: true, source: outputText }
}
