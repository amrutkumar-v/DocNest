import type { Folder } from '@/lib/vault'

export type FolderNode = Folder & { depth: number; path: string; children: FolderNode[] }

/** Nested folders. One whose parent is missing is shown at the top level. */
export function buildFolderTree(folders: readonly Folder[]): FolderNode[] {
  const nodes = new Map(folders.map((folder) => [folder.id, { ...folder, depth: 0, path: folder.name, children: [] } as FolderNode]))
  const roots: FolderNode[] = []
  for (const node of nodes.values()) (nodes.get(node.parent_id ?? '')?.children ?? roots).push(node)
  const settle = (level: FolderNode[], depth: number, prefix: string) => {
    level.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    for (const node of level) {
      node.depth = depth
      node.path = prefix ? `${prefix} / ${node.name}` : node.name
      settle(node.children, depth + 1, node.path)
    }
  }
  settle(roots, 0, '')
  return roots
}

/** The tree as a list, parents before children, for pickers. */
export function flattenFolders(tree: readonly FolderNode[]): FolderNode[] {
  return tree.flatMap((node) => [node, ...flattenFolders(node.children)])
}

/** From the top level down to the folder itself. */
export function folderTrail(folders: readonly Folder[], id: string | null | undefined): Folder[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const trail: Folder[] = []
  for (let current = byId.get(id ?? ''); current && !trail.includes(current); current = byId.get(current.parent_id ?? '')) trail.unshift(current)
  return trail
}
