import { ChevronDown, CircleAlert, CircleCheck, CloudOff, Copy, Loader, RotateCw, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { useUploadItems, useUploads } from '@/context/upload-context'
import { isActive, type UploadItem } from '@/lib/uploads'
import { cn, formatBytes, pluralize } from '@/lib/utils'

function statusText(item: UploadItem): string {
  switch (item.status) {
    case 'queued': return 'Waiting for its turn'
    case 'checking': return 'Checking the file'
    case 'duplicate': return item.duplicateOf?.deleted_at ? `Same file is in the recycle bin: ${item.duplicateOf.title}` : `Already in your vault: ${item.duplicateOf?.title}`
    case 'uploading': return `${Math.round(item.progress * 100)}% of ${formatBytes(item.file.size)}`
    case 'waiting': return 'Paused. Continues when the connection is back'
    case 'saving': return 'Saving'
    case 'reading': return 'Stored. Reading its text'
    case 'done': return 'Added'
    case 'failed': return item.error ?? 'The upload failed.'
    case 'cancelled': return 'Cancelled'
  }
}

function StatusIcon({ item }: { item: UploadItem }) {
  if (item.status === 'done') return <CircleCheck className="size-4 text-success" />
  if (item.status === 'failed') return <CircleAlert className="size-4 text-destructive" />
  if (item.status === 'duplicate') return <Copy className="size-4 text-warning" />
  if (item.status === 'waiting') return <CloudOff className="size-4 text-warning" />
  if (item.status === 'cancelled') return <X className="size-4 text-subtle-foreground" />
  return <Loader className="size-4 animate-spin text-brand" />
}

/** Progress of every upload, with cancel, retry and duplicate decisions. */
export function UploadTray() {
  const { queue } = useUploads()
  const items = useUploadItems()
  const [collapsed, setCollapsed] = useState(false)
  if (!queue || !items.length) return null

  const active = items.filter(isActive).length
  const problems = items.filter((item) => item.status === 'failed' || item.status === 'duplicate').length
  const heading = active
    ? `Uploading ${pluralize(active, 'file')}`
    : problems ? `${pluralize(problems, 'file')} need${problems === 1 ? 's' : ''} attention` : 'Uploads finished'

  return (
    <section
      aria-label="Uploads"
      className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+4.75rem)] z-40 overflow-hidden rounded-panel border border-border bg-surface shadow-popover sm:left-auto sm:w-96 lg:right-6 lg:bottom-6"
    >
      <header className="flex items-center gap-1 border-b border-border py-1.5 pr-1.5 pl-4">
        <h2 role="status" className="min-w-0 flex-1 truncate text-sm font-semibold">{heading}</h2>
        <Button variant="ghost" size="icon-sm" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
          <ChevronDown aria-hidden="true" className={cn('transition-transform duration-[140ms]', collapsed && 'rotate-180')} />
          <span className="sr-only">{collapsed ? 'Show uploads' : 'Hide uploads'}</span>
        </Button>
        {!active ? (
          <Button variant="ghost" size="icon-sm" onClick={() => items.forEach((item) => queue.dismiss(item.id))}>
            <X aria-hidden="true" />
            <span className="sr-only">Close uploads</span>
          </Button>
        ) : null}
      </header>

      {!collapsed ? (
        <ul className="max-h-72 divide-y divide-border overflow-y-auto">
          {items.map((item) => (
            <li key={item.id} className="px-4 py-2.5">
              <div className="flex items-start gap-3">
                <span aria-hidden="true" className="mt-0.5"><StatusIcon item={item} /></span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[0.8125rem] font-medium" title={item.file.name}>{item.file.name}</p>
                  <p className={cn('mt-0.5 text-xs text-pretty', item.status === 'failed' ? 'text-destructive' : 'text-muted-foreground')}>{statusText(item)}</p>
                </div>
                {item.status === 'done' && item.documentId ? (
                  <Button asChild variant="ghost" size="sm" className="-my-1.5">
                    <Link to={`/documents/${item.documentId}`}>Open</Link>
                  </Button>
                ) : null}
                {item.status === 'failed' && item.retryable ? (
                  <Button variant="ghost" size="icon-sm" className="-my-1.5" onClick={() => queue.retry(item.id)}>
                    <RotateCw aria-hidden="true" />
                    <span className="sr-only">Retry {item.file.name}</span>
                  </Button>
                ) : null}
                {item.status !== 'reading' && item.status !== 'saving' && item.status !== 'done' ? (
                  <Button variant="ghost" size="icon-sm" className="-my-1.5 -mr-1.5" onClick={() => (isActive(item) ? queue.cancel(item.id) : queue.dismiss(item.id))}>
                    <X aria-hidden="true" />
                    <span className="sr-only">{isActive(item) ? 'Cancel' : 'Dismiss'} {item.file.name}</span>
                  </Button>
                ) : null}
              </div>
              {item.status === 'uploading' ? (
                <div
                  role="progressbar" aria-label={`Uploading ${item.file.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(item.progress * 100)}
                  className="mt-2 h-1 overflow-hidden rounded-full bg-surface-muted"
                >
                  <div className="h-full rounded-full bg-brand transition-[width] duration-200" style={{ width: `${item.progress * 100}%` }} />
                </div>
              ) : null}
              {item.status === 'duplicate' && item.duplicateOf ? (
                <div className="mt-2 flex gap-2 pl-7">
                  <Button asChild size="sm">
                    <Link to={item.duplicateOf.deleted_at ? '/trash' : `/documents/${item.duplicateOf.id}`} onClick={() => queue.dismiss(item.id)}>
                      {item.duplicateOf.deleted_at ? 'Open recycle bin' : 'Open existing'}
                    </Link>
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => queue.keepBoth(item.id)}>Keep both</Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
