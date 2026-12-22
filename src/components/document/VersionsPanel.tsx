import { Download, FileUp, RotateCcw, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'

import { ConfirmDialog } from '@/components/ConfirmDialog'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { useDownload } from '@/components/vault/DocumentMenu'
import { useUploads } from '@/context/upload-context'
import { useAction, useVersions } from '@/hooks/useVault'
import { ACCEPTED_EXTENSIONS, type Document } from '@/lib/documents'
import { cn, formatBytes, formatDateTime } from '@/lib/utils'
import { deleteVersion, restoreVersion } from '@/lib/vault'

export function VersionsPanel({ document }: { document: Document }) {
  const inputId = useId()
  const { queue } = useUploads()
  const { data: versions = [] } = useVersions(document.id)
  const { run: download } = useDownload()
  const { run: restore, busy: restoring } = useAction(restoreVersion, { success: (_, __, version) => ({ title: `Version ${version} is current again` }) })
  const [deleting, setDeleting] = useState<number | null>(null)
  const { run: remove, busy: removing } = useAction(deleteVersion, { success: 'Version deleted', onSuccess: () => setDeleting(null) })

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Older files are kept when you upload a new one.</p>
        <label htmlFor={inputId} className={cn(buttonVariants({ size: 'sm' }), 'cursor-pointer focus-within:ring-[3px] focus-within:ring-brand/30')}>
          <FileUp aria-hidden="true" />Upload new version
          <input
            id={inputId} type="file" accept={ACCEPTED_EXTENSIONS} className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) queue?.add([file], { versionOf: { id: document.id } })
              event.target.value = ''
            }}
          />
        </label>
      </div>
      <ul className="divide-y divide-border rounded-control border border-border">
        {versions.map((version) => {
          const current = version.version_number === document.current_version
          return (
            <li key={version.id} className="flex items-center gap-2 p-3">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium">Version {version.version_number}{current ? <Badge tone="brand">Current</Badge> : null}</p>
                <p className="mt-0.5 truncate text-xs text-muted-foreground" title={version.file_name}>{formatDateTime(version.created_at)} · {formatBytes(version.file_size)} · {version.file_name}</p>
                {version.note ? <p className="mt-0.5 text-xs">{version.note}</p> : null}
              </div>
              <Button variant="ghost" size="icon-sm" onClick={() => void download(version)}><Download aria-hidden="true" /><span className="sr-only">Download version {version.version_number}</span></Button>
              {!current ? (
                <>
                  <Button variant="ghost" size="icon-sm" disabled={restoring} onClick={() => void restore(document.id, version.version_number)}><RotateCcw aria-hidden="true" /><span className="sr-only">Make version {version.version_number} current</span></Button>
                  <Button variant="danger-ghost" size="icon-sm" onClick={() => setDeleting(version.version_number)}><Trash2 aria-hidden="true" /><span className="sr-only">Delete version {version.version_number}</span></Button>
                </>
              ) : null}
            </li>
          )
        })}
      </ul>
      <ConfirmDialog
        open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)} title={`Delete version ${deleting}?`}
        description="This file is removed for good. Other versions stay." confirmLabel="Delete version" busy={removing}
        onConfirm={() => deleting !== null && void remove(document.id, deleting)}
      />
    </div>
  )
}
