import { rollup } from 'rollup'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = new URL('../tools/workspace-agent/', import.meta.url)
const target = new URL('workspace-agent.mjs', root)
const bundle = await rollup({
  input: fileURLToPath(new URL('src/cli.mjs', root)),
  external: id => id.startsWith('node:'),
  onwarn(warning) { throw new Error(warning.message) },
})
try {
  const { output: [chunk] } = await bundle.generate({
    format: 'es',
    inlineDynamicImports: true,
    banner: '#!/usr/bin/env node\n// FARO Workspace Agent. Generated from src/ by npm run agent:build.',
  })
  const code = chunk.code.replaceAll('\r\n', '\n')
  if (process.argv.includes('--check')) {
    if ((await readFile(target, 'utf8')).replaceAll('\r\n', '\n') !== code) {
      throw new Error('Workspace Agent is stale. Run npm run agent:build.')
    }
  } else {
    await writeFile(target, code)
  }
} finally {
  await bundle.close()
}
