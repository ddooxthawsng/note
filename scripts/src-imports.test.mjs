import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import ts from 'typescript'

test('src has no cycles through static runtime imports', () => {
  const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile)
  assert.ifError(config.error)
  const { options, fileNames } = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd())
  const program = ts.createProgram(fileNames, options)
  const checker = program.getTypeChecker()
  const graph = new Map()
  for (const file of program.getSourceFiles()) {
    const name = path.relative('src', file.fileName)
    if (file.isDeclarationFile || name.startsWith('..') || path.isAbsolute(name)) continue
    const deps = []
    for (const entry of file.statements) {
      if (!ts.isImportDeclaration(entry) && !ts.isExportDeclaration(entry)) continue
      if (!entry.moduleSpecifier || entry.isTypeOnly || entry.importClause?.isTypeOnly) continue
      const bindings = entry.importClause?.namedBindings ?? entry.exportClause
      if (!entry.importClause?.name && bindings?.elements?.length && bindings.elements.every(e => e.isTypeOnly)) continue
      const target = checker.getSymbolAtLocation(entry.moduleSpecifier)?.declarations?.[0]
      if (target && ts.isSourceFile(target)) deps.push(path.relative('src', target.fileName))
    }
    graph.set(name, deps)
  }
  assert.ok(graph.has(path.join('shared', 'services', 'authService.ts')))
  const visited = new Set()
  const stack = []
  function visit(name) {
    if (stack.includes(name)) assert.fail([...stack.slice(stack.indexOf(name)), name].join(' -> '))
    if (visited.has(name)) return
    visited.add(name)
    stack.push(name)
    for (const dep of graph.get(name) ?? []) visit(dep)
    stack.pop()
  }
  for (const name of graph.keys()) visit(name)
})
