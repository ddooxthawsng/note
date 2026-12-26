import type { GeneratedStackFile } from './types'

export interface TreeFolderNode {
  name: string
  path: string
  children: Map<string, TreeFolderNode>
  files: Array<{ label: string; fullPath: string }>
}

function ensureFolder(
  parent: TreeFolderNode,
  name: string,
  fullPath: string,
): TreeFolderNode {
  let node = parent.children.get(name)
  if (!node) {
    node = {
      name,
      path: fullPath,
      children: new Map(),
      files: [],
    }
    parent.children.set(name, node)
  }
  return node
}

export function buildNestedTree(
  files: GeneratedStackFile[],
  rootName: string,
): TreeFolderNode {
  const root: TreeFolderNode = {
    name: rootName,
    path: '',
    children: new Map(),
    files: [],
  }

  for (const file of files) {
    const parts = file.path.split('/')
    const fileName = parts.pop()
    if (!fileName) continue
    let curr = root
    let currPath = ''
    for (const seg of parts) {
      currPath = currPath ? `${currPath}/${seg}` : seg
      curr = ensureFolder(curr, seg, currPath)
    }
    curr.files.push({ label: fileName, fullPath: file.path })
  }

  return root
}

export function countTreeFiles(node: TreeFolderNode): number {
  let total = node.files.length
  for (const child of node.children.values()) {
    total += countTreeFiles(child)
  }
  return total
}
