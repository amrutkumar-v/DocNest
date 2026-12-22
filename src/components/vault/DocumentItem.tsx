import { FileSearch, Star } from 'lucide-react'
import { memo } from 'react'
import { Link } from 'react-router-dom'

import { ExpiryBadge } from '@/components/documents/ExpiryBadge'
import { FileTypeIcon } from '@/components/documents/FileTypeIcon'
import { DocumentMenu } from '@/components/vault/DocumentMenu'
import { Snippet } from '@/components/vault/Snippet'
import type { DocumentHit } from '@/lib/documents'
import { cn, formatBytes, formatDate } from '@/lib/utils'

type DocumentItemProps = {
  document: DocumentHit
  view: 'grid' | 'list'
  selected: boolean
  onSelect: (id: string, selected: boolean) => void
}

/** One document in the vault, as a card or as a row. */
export const DocumentItem = memo(function DocumentItem({ document, view, selected, onSelect }: DocumentItemProps) {
  const target = `/documents/${document.id}${document.snippet_page ? `?page=${document.snippet_page}` : ''}`
  const checkbox = (
    // The label widens the touch target around a normal-sized checkbox.
    <label className="relative z-10 -m-2 flex size-9 shrink-0 cursor-pointer items-center justify-center">
      <input
        type="checkbox" checked={selected} onChange={(event) => onSelect(document.id, event.target.checked)}
        className="size-4 accent-brand"
      />
      <span className="sr-only">Select {document.title}</span>
    </label>
  )
  const title = (
    <h3 className={cn('min-w-0 text-sm font-semibold tracking-tight', view === 'list' ? 'truncate' : 'line-clamp-2 break-words')}>
      {/* Stretched over the whole item, so anywhere is a way in. */}
      <Link to={target} title={document.title} className="after:absolute after:inset-0 after:rounded-panel">{document.title}</Link>
    </h3>
  )
  const star = document.is_favorite ? (
    <span className="shrink-0"><Star aria-hidden="true" className="size-3.5 fill-warning text-warning" /><span className="sr-only">Favourite</span></span>
  ) : null
  const snippet = document.snippet ? (
    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
      <FileSearch aria-hidden="true" className="mr-1 inline size-3.5 align-[-0.2em]" />
      {document.snippet_page ? <span className="font-medium">Page {document.snippet_page}: </span> : null}
      <Snippet text={document.snippet} />
    </p>
  ) : null

  if (view === 'list') {
    return (
      <li
        className={cn(
          'relative flex items-center gap-3 px-4 py-2.5 transition-colors duration-[140ms] [contain-intrinsic-size:auto_3.75rem] [content-visibility:auto]',
          selected ? 'bg-brand-subtle' : 'hover:bg-surface-hover',
        )}
      >
        {checkbox}
        <FileTypeIcon document={document} className="size-9" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">{title}{star}</div>
          {snippet ?? <p className="mt-0.5 truncate text-xs text-muted-foreground">{[document.category, ...document.tags].join(' · ')}</p>}
        </div>
        {document.expires_at ? <span className="hidden sm:block"><ExpiryBadge expiresAt={document.expires_at} /></span> : null}
        <span className="hidden w-16 shrink-0 text-right text-xs text-subtle-foreground tabular-nums md:block">{formatBytes(document.file_size)}</span>
        <span className="hidden w-24 shrink-0 text-right text-xs text-subtle-foreground md:block">{formatDate(document.created_at)}</span>
        <DocumentMenu document={document} className="relative z-10 -mr-2" />
      </li>
    )
  }

  return (
    <li
      className={cn(
        'relative flex min-w-0 flex-col rounded-panel border bg-surface p-4 shadow-card transition-[border-color,box-shadow] duration-[140ms] hover:shadow-raised',
        '[contain-intrinsic-size:auto_9rem] [content-visibility:auto]',
        selected ? 'border-brand ring-1 ring-brand' : 'border-border hover:border-border-strong',
      )}
    >
      <div className="flex items-start gap-3">
        <FileTypeIcon document={document} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">{title}{star}</div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{document.category} · {formatBytes(document.file_size)} · {formatDate(document.created_at)}</p>
        </div>
        <DocumentMenu document={document} className="relative z-10 -mt-1.5 -mr-1.5" />
      </div>
      {snippet}
      <div className="mt-auto flex items-center gap-2 pt-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <ExpiryBadge expiresAt={document.expires_at} />
          {document.tags.slice(0, 2).map((tag) => (
            <span key={tag} className="max-w-28 truncate rounded-full border border-border px-2 py-0.5 text-2xs text-muted-foreground">{tag}</span>
          ))}
          {document.tags.length > 2 ? <span className="text-2xs text-subtle-foreground">+{document.tags.length - 2}</span> : null}
        </div>
        {checkbox}
      </div>
    </li>
  )
})
