import { RotateCcw, Trash2 } from 'lucide-react'
import { useState } from 'react'

import { ConfirmDialog } from '@/components/ConfirmDialog'
import { FileTypeIcon } from '@/components/documents/FileTypeIcon'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DocumentRowSkeleton } from '@/components/ui/skeleton'
import { usePageTitle } from '@/hooks/usePageTitle'
import { useAction, useDocumentSearch } from '@/hooks/useVault'
import { formatBytes, formatDate, pluralize } from '@/lib/utils'
import { deleteForever, restoreDocuments, searchDocuments } from '@/lib/vault'

const FILTERS = { trashed: true } as const

/** Deletes in batches, so a full bin does not become one enormous request. */
async function emptyBin(): Promise<number> {
  let removed = 0
  for (;;) {
    const batch = await searchDocuments(FILTERS, 0, 50)
    if (!batch.length) return removed
    await deleteForever(batch.map((document) => document.id))
    removed += batch.length
  }
}

/** Deleted documents. Nothing leaves the bin on its own. */
export default function Trash() {
  usePageTitle('Recycle bin')
  const { data, isPending, isError, refetch, hasNextPage, fetchNextPage } = useDocumentSearch(FILTERS)
  const documents = data?.pages.flat() ?? []
  const [deleting, setDeleting] = useState<{ id: string; title: string } | 'all' | null>(null)
  const close = () => setDeleting(null)
  const { run: restore, busy: restoring } = useAction(restoreDocuments, { success: 'Restored' })
  const { run: remove, busy: removing } = useAction(deleteForever, { success: 'Deleted for good', error: 'It could not be deleted. Nothing was lost; try again.', onSuccess: close })
  const { run: empty, busy: emptying } = useAction(emptyBin, { success: (count) => ({ title: `${pluralize(count, 'document')} deleted for good` }), onSuccess: close })

  return (
    <div className="space-y-6">
      <PageHeader
        title="Recycle bin" description="Deleted documents stay here until you remove them. They still count toward your storage."
        actions={documents.length ? <Button variant="danger-ghost" onClick={() => setDeleting('all')}><Trash2 aria-hidden="true" />Empty recycle bin</Button> : null}
      />
      <Card className="overflow-hidden">
        {isPending ? <><DocumentRowSkeleton /><DocumentRowSkeleton /></> : isError ? (
          <ErrorState title="The recycle bin could not be loaded" description="Check your connection and try again." onRetry={() => void refetch()} className="border-0" />
        ) : !documents.length ? (
          <EmptyState icon={Trash2} title="The recycle bin is empty" description="Documents you delete can be restored from here." />
        ) : (
          <ul aria-label="Deleted documents" className="divide-y divide-border">
            {documents.map((document) => (
              <li key={document.id} className="flex items-center gap-3 px-4 py-3">
                <FileTypeIcon document={document} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" title={document.title}>{document.title}</p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">Deleted {document.deleted_at ? formatDate(document.deleted_at).toLowerCase() : ''} · {formatBytes(document.file_size)}</p>
                </div>
                <Button size="sm" disabled={restoring} onClick={() => void restore([document.id])}><RotateCcw aria-hidden="true" />Restore<span className="sr-only"> {document.title}</span></Button>
                <Button variant="danger-ghost" size="icon-sm" onClick={() => setDeleting(document)}><Trash2 aria-hidden="true" /><span className="sr-only">Delete {document.title} for good</span></Button>
              </li>
            ))}
          </ul>
        )}
        {hasNextPage ? <div className="flex justify-center border-t border-border p-3"><Button size="sm" onClick={() => void fetchNextPage()}>Show more</Button></div> : null}
      </Card>
      <ConfirmDialog
        open={deleting !== null} onOpenChange={(open) => !open && close()}
        title={deleting === 'all' ? 'Empty the recycle bin?' : `Delete “${deleting?.title}” for good?`}
        description="The files and all their versions are removed. This cannot be undone." confirmLabel={deleting === 'all' ? 'Empty recycle bin' : 'Delete for good'}
        busy={removing || emptying} onConfirm={() => (deleting === 'all' ? void empty() : deleting && void remove([deleting.id]))}
      />
    </div>
  )
}
