import { useEffect, useState } from 'react'

import { Field } from '@/components/Field'
import { FolderSelect } from '@/components/FolderSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAction } from '@/hooks/useVault'
import { pluralize } from '@/lib/utils'
import { updateDocuments } from '@/lib/vault'

type MoveDialogProps = { open: boolean; onOpenChange: (open: boolean) => void; ids: string[]; current?: string | null; onMoved?: () => void }

export function MoveDialog({ open, onOpenChange, ids, current = null, onMoved }: MoveDialogProps) {
  const [folderId, setFolderId] = useState<string | null>(current)
  useEffect(() => {
    if (open) setFolderId(current)
  }, [open, current])
  const { run, busy } = useAction(updateDocuments, {
    success: (_, moved) => ({ title: `${pluralize(moved.length, 'document')} moved` }),
    onSuccess: () => {
      onOpenChange(false)
      onMoved?.()
    },
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Move to folder</DialogTitle>
          <DialogDescription>{pluralize(ids.length, 'document')} selected.</DialogDescription>
        </DialogHeader>
        <Field label="Folder">{(control) => <FolderSelect {...control} value={folderId} onChange={setFolderId} />}</Field>
        <DialogFooter>
          <DialogClose asChild><Button>Cancel</Button></DialogClose>
          <Button variant="primary" disabled={busy} onClick={() => void run(ids, { folder_id: folderId })}>Move</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
