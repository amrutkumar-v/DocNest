import type { ComponentProps } from 'react'

import { Select } from '@/components/ui/select'
import { useFolders } from '@/hooks/useVault'
import { buildFolderTree, flattenFolders } from '@/lib/folders'

type FolderSelectProps = Omit<ComponentProps<typeof Select>, 'value' | 'onChange' | 'children'> & {
  value: string | null
  onChange: (folderId: string | null) => void
  /** Left out together with everything inside it, e.g. the folder being moved. */
  exclude?: string
  rootLabel?: string
}

export function FolderSelect({ value, onChange, exclude, rootLabel = 'No folder', ...props }: FolderSelectProps) {
  const { data: folders = [] } = useFolders()
  const prune = (nodes: ReturnType<typeof buildFolderTree>): ReturnType<typeof buildFolderTree> =>
    nodes.filter((node) => node.id !== exclude).map((node) => ({ ...node, children: prune(node.children) }))

  return (
    <Select value={value ?? ''} onChange={(event) => onChange(event.target.value || null)} {...props}>
      <option value="">{rootLabel}</option>
      {flattenFolders(prune(buildFolderTree(folders))).map((folder) => (
        <option key={folder.id} value={folder.id}>
          {folder.path}
        </option>
      ))}
    </Select>
  )
}
