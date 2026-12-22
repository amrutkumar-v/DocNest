import { Copy, Download, Ellipsis, FolderInput, Link2, Pencil, Star, StarOff, Trash2 } from 'lucide-react'
import { useState } from 'react'

import { DetailsForm } from '@/components/vault/DetailsForm'
import { MoveDialog } from '@/components/vault/MoveDialog'
import { ShareDialog } from '@/components/vault/ShareDialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@/components/ui/menu'
import { useAction } from '@/hooks/useVault'
import type { Document } from '@/lib/documents'
import { pluralize } from '@/lib/utils'
import { downloadFile, duplicateDocument, restoreDocuments, saveBlob, trashDocuments, updateDocuments } from '@/lib/vault'

/** Moves documents to the recycle bin, with a way straight back. */
export function useTrash(onTrashed?: () => void) {
  const { run: restore } = useAction(restoreDocuments, { success: 'Restored' })
  return useAction(trashDocuments, {
    success: (_, ids) => ({ title: `${pluralize(ids.length, 'document')} moved to the recycle bin`, action: { label: 'Undo', onClick: () => void restore(ids) } }),
    onSuccess: onTrashed,
  })
}

/** Saves the current file to the device. */
export const useDownload = () =>
  useAction(async (file: { storage_path: string; file_name: string }) => saveBlob(await downloadFile(file.storage_path), file.file_name), {
    error: 'The file could not be downloaded.',
  })

type DocumentMenuProps = { document: Document; onTrashed?: () => void; onDuplicated?: (copy: Document) => void; className?: string }

/** Every action on one document, in the same place everywhere. */
export function DocumentMenu({ document, onTrashed, onDuplicated, className }: DocumentMenuProps) {
  const [dialog, setDialog] = useState<'edit' | 'move' | 'share' | null>(null)
  const close = () => setDialog(null)
  const { run: trash } = useTrash(onTrashed)
  const { run: download } = useDownload()
  const { run: update } = useAction(updateDocuments)
  const { run: duplicate } = useAction(duplicateDocument, {
    success: 'Copy created', error: 'The document could not be copied.', onSuccess: onDuplicated,
  })

  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" className={className}>
            <Ellipsis aria-hidden="true" />
            <span className="sr-only">Actions for {document.title}</span>
          </Button>
        </MenuTrigger>
        {/* A dialog opened from here takes focus, so the menu must not take it back. */}
        <MenuContent onCloseAutoFocus={(event) => dialog && event.preventDefault()}>
          <MenuItem onSelect={() => setDialog('edit')}><Pencil aria-hidden="true" />Edit details</MenuItem>
          <MenuItem onSelect={() => setDialog('move')}><FolderInput aria-hidden="true" />Move to folder</MenuItem>
          <MenuItem onSelect={() => setDialog('share')}><Link2 aria-hidden="true" />Share</MenuItem>
          <MenuItem onSelect={() => void update([document.id], { is_favorite: !document.is_favorite })}>
            {document.is_favorite ? <StarOff aria-hidden="true" /> : <Star aria-hidden="true" />}
            {document.is_favorite ? 'Remove from favourites' : 'Add to favourites'}
          </MenuItem>
          <MenuItem onSelect={() => void download(document)}><Download aria-hidden="true" />Download</MenuItem>
          <MenuItem onSelect={() => void duplicate(document)}><Copy aria-hidden="true" />Duplicate</MenuItem>
          <MenuSeparator />
          <MenuItem tone="danger" onSelect={() => void trash([document.id])}><Trash2 aria-hidden="true" />Move to recycle bin</MenuItem>
        </MenuContent>
      </Menu>

      <Dialog open={dialog === 'edit'} onOpenChange={(open) => !open && close()}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit details</DialogTitle>
            <DialogDescription className="truncate">{document.file_name}</DialogDescription>
          </DialogHeader>
          <DetailsForm document={document} onSaved={close} cancel={<DialogClose asChild><Button>Cancel</Button></DialogClose>} />
        </DialogContent>
      </Dialog>
      <MoveDialog open={dialog === 'move'} onOpenChange={(open) => !open && close()} ids={[document.id]} current={document.folder_id} />
      <ShareDialog open={dialog === 'share'} onOpenChange={(open) => !open && close()} document={document} />
    </>
  )
}
