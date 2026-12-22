import { ChevronRight, Ellipsis, Folder as FolderIcon, FolderOpen, FolderPlus, Pencil, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Field } from '@/components/Field'
import { FolderSelect } from '@/components/FolderSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu'
import { useAction, useFolders, useVaultStats } from '@/hooks/useVault'
import { buildFolderTree, folderTrail, type FolderNode } from '@/lib/folders'
import { cn } from '@/lib/utils'
import { createFolder, deleteFolder, updateFolder, type Folder } from '@/lib/vault'

type Editing = { folder?: Folder; parentId: string | null }

/** Creates a folder, or renames and moves an existing one. */
function FolderDialog({ editing, onClose, onCreated }: { editing: Editing; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState(editing.folder?.name ?? '')
  const [parentId, setParentId] = useState(editing.parentId)
  const { run, busy } = useAction(
    async (): Promise<Folder | null> => {
      if (!editing.folder) return createFolder(name.trim(), parentId)
      await updateFolder(editing.folder.id, { name: name.trim(), parent_id: parentId })
      return null
    },
    {
      success: editing.folder ? 'Folder saved' : 'Folder created', error: 'The folder could not be saved.',
      onSuccess: (created) => {
        onClose()
        if (created) onCreated(created.id)
      },
    },
  )

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing.folder ? 'Edit folder' : 'New folder'}</DialogTitle>
          <DialogDescription className="sr-only">Name the folder and choose where it belongs.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event: FormEvent) => {
            event.preventDefault()
            if (name.trim()) void run()
          }}
        >
          <Field label="Name">
            {(control) => <Input {...control} value={name} maxLength={100} required autoFocus onChange={(event) => setName(event.target.value)} />}
          </Field>
          <Field label="Inside">
            {(control) => <FolderSelect {...control} value={parentId} onChange={setParentId} exclude={editing.folder?.id} rootLabel="Top level" />}
          </Field>
          <DialogFooter>
            <DialogClose asChild><Button>Cancel</Button></DialogClose>
            <Button type="submit" variant="primary" disabled={busy || !name.trim()}>{editing.folder ? 'Save' : 'Create folder'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type FolderPanelProps = { current: string | null; onOpen: (id: string | null) => void }

/** The folder tree beside the vault. Folders open down to the current one. */
export function FolderPanel({ current, onOpen }: FolderPanelProps) {
  const { data: folders = [] } = useFolders()
  const { data: stats } = useVaultStats()
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<Editing | null>(null)
  const [deleting, setDeleting] = useState<Folder | null>(null)
  const { run: remove, busy } = useAction(deleteFolder, {
    success: 'Folder deleted', error: 'The folder could not be deleted.',
    onSuccess: (_, id) => {
      setDeleting(null)
      if (id === current) onOpen(null)
    },
  })

  const trail = new Set(folderTrail(folders, current).slice(0, -1).map((folder) => folder.id))
  const toggle = (id: string) => setOpen((previous) => {
    const next = new Set(previous)
    if (!next.delete(id)) next.add(id)
    return next
  })

  const renderNode = (node: FolderNode) => {
    const expanded = open.has(node.id) || trail.has(node.id)
    const active = node.id === current
    const count = stats?.by_folder[node.id] ?? 0
    return (
      <li key={node.id}>
        <div className={cn('group flex items-center rounded-control', active ? 'bg-brand-subtle text-brand-subtle-foreground' : 'hover:bg-surface-muted')} style={{ paddingLeft: `${Math.min(node.depth, 5) * 0.875}rem` }}>
          {node.children.length ? (
            <button type="button" aria-expanded={expanded} onClick={() => toggle(node.id)} className="flex size-8 shrink-0 items-center justify-center text-subtle-foreground">
              <ChevronRight aria-hidden="true" className={cn('size-3.5 transition-transform duration-[140ms]', expanded && 'rotate-90')} />
              <span className="sr-only">{expanded ? 'Close' : 'Open'} {node.name}</span>
            </button>
          ) : <span className="w-8 shrink-0" />}
          <button type="button" aria-current={active || undefined} onClick={() => onOpen(node.id)} className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left text-[0.8125rem] font-medium">
            {active ? <FolderOpen aria-hidden="true" className="size-4 shrink-0" /> : <FolderIcon aria-hidden="true" className="size-4 shrink-0 text-subtle-foreground" />}
            <span className="truncate" title={node.name}>{node.name}</span>
            {count ? <span className="ml-auto text-xs font-normal tabular-nums opacity-75">{count}</span> : null}
          </button>
          <Menu>
            <MenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" className="size-8">
                <Ellipsis aria-hidden="true" />
                <span className="sr-only">Actions for folder {node.name}</span>
              </Button>
            </MenuTrigger>
            <MenuContent>
              <MenuItem onSelect={() => setEditing({ parentId: node.id })}><FolderPlus aria-hidden="true" />New folder inside</MenuItem>
              <MenuItem onSelect={() => setEditing({ folder: node, parentId: node.parent_id })}><Pencil aria-hidden="true" />Rename or move</MenuItem>
              <MenuItem tone="danger" onSelect={() => setDeleting(node)}><Trash2 aria-hidden="true" />Delete folder</MenuItem>
            </MenuContent>
          </Menu>
        </div>
        {expanded && node.children.length ? <ul>{node.children.map(renderNode)}</ul> : null}
      </li>
    )
  }

  return (
    <nav aria-label="Folders" className="rounded-panel border border-border bg-surface p-2 shadow-card">
      <div className="flex items-center justify-between pl-2">
        <h2 className="text-[0.8125rem] font-semibold">Folders</h2>
        <Button variant="ghost" size="icon-sm" onClick={() => setEditing({ parentId: current })}>
          <FolderPlus aria-hidden="true" />
          <span className="sr-only">New folder</span>
        </Button>
      </div>
      {folders.length ? (
        <ul className="max-h-[60vh] overflow-y-auto">{buildFolderTree(folders).map(renderNode)}</ul>
      ) : (
        <p className="px-2 pb-2 text-xs leading-relaxed text-muted-foreground">Group documents your own way, for example by person or by year.</p>
      )}
      {editing ? <FolderDialog editing={editing} onClose={() => setEditing(null)} onCreated={onOpen} /> : null}
      <ConfirmDialog
        open={deleting !== null} onOpenChange={(next) => !next && setDeleting(null)}
        title={`Delete “${deleting?.name}”?`} description="Folders inside it are deleted too. Your documents are kept and move out of the folder."
        confirmLabel="Delete folder" busy={busy} onConfirm={() => deleting && void remove(deleting.id)}
      />
    </nav>
  )
}
