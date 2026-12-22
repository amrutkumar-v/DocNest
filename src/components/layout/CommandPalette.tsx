import { CornerDownLeft, FileText, Search } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { Snippet } from '@/components/vault/Snippet'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useDebounced } from '@/hooks/useDebounced'
import { useDocumentList } from '@/hooks/useVault'
import { NAV_ITEMS } from '@/lib/constants'
import { NAV_ICONS } from '@/lib/icons'
import { readView, toFilters } from '@/lib/search'
import { cn } from '@/lib/utils'

type CommandPaletteProps = { open: boolean; onOpenChange: (open: boolean) => void; onUpload: () => void }
type Entry = { key: string; label: string; detail?: string | null; icon: typeof FileText; run: () => void }

/** Search across titles, tags and contents, or jump to any page. */
export function CommandPalette({ open, onOpenChange, onUpload }: CommandPaletteProps) {
  const navigate = useNavigate()
  const listId = useId()
  const [text, setText] = useState('')
  const [active, setActive] = useState(0)
  const query = useDebounced(text.trim(), 180)
  const { filters, understood } = toFilters({ ...readView(new URLSearchParams()), q: query })
  const { data: found = [], isFetching } = useDocumentList(filters, 8, open && query.length > 0)
  const documents = query ? found : []

  useEffect(() => {
    if (open) setText('')
  }, [open])
  useEffect(() => setActive(0), [text])

  const go = (to: string) => () => void navigate(to)
  const matches = (label: string) => label.toLowerCase().includes(text.trim().toLowerCase())
  const entries: Entry[] = [
    ...documents.map((document) => ({
      key: document.id, label: document.title, detail: document.snippet ?? `${document.category} · ${document.file_name}`, icon: FileText,
      run: go(`/documents/${document.id}${document.snippet_page ? `?page=${document.snippet_page}` : ''}`),
    })),
    ...(query ? [{ key: 'all', label: `See all results for “${query}”`, icon: Search, run: go(`/documents?q=${encodeURIComponent(query)}`) }] : []),
    ...(matches('Add documents') ? [{ key: 'upload', label: 'Add documents', icon: NAV_ICONS.documents, run: onUpload }] : []),
    ...NAV_ITEMS.filter((item) => matches(item.label)).map((item) => ({ key: item.to, label: item.label, icon: NAV_ICONS[item.icon], run: go(item.to) })),
  ]

  function choose(entry: Entry | undefined) {
    if (!entry) return
    onOpenChange(false)
    entry.run()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[12vh] max-w-xl translate-y-0 gap-0 p-0 sm:p-0 data-[state=closed]:animate-overlay-out data-[state=open]:animate-overlay-in">
        <DialogTitle className="sr-only">Search everything</DialogTitle>
        <DialogDescription className="sr-only">Type to search, use the arrow keys to choose, and press Enter to open.</DialogDescription>
        <div className="flex items-center gap-3 border-b border-border pr-14 pl-4">
          <Search aria-hidden="true" className="size-4 shrink-0 text-subtle-foreground" />
          <input
            role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={entries[active] ? `${listId}-${active}` : undefined}
            aria-label="Search everything" autoFocus autoComplete="off" value={text}
            placeholder="Try “insurance expiring this year”"
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                setActive((active + (event.key === 'ArrowDown' ? 1 : entries.length - 1)) % Math.max(1, entries.length))
              } else if (event.key === 'Enter') {
                event.preventDefault()
                choose(entries[active])
              }
            }}
            className="h-14 w-full bg-transparent text-[0.9375rem] outline-none placeholder:text-subtle-foreground"
          />
        </div>
        {understood.length ? <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">Understood as: {understood.join(' · ')}</p> : null}
        <ul id={listId} role="listbox" aria-label="Results" className="max-h-[55vh] overflow-y-auto p-2">
          {entries.map((entry, index) => (
            <li
              key={entry.key} id={`${listId}-${index}`} role="option" aria-selected={index === active}
              onMouseMove={() => setActive(index)} onClick={() => choose(entry)}
              ref={(node) => { if (index === active) node?.scrollIntoView?.({ block: 'nearest' }) }}
              className={cn('flex cursor-pointer items-center gap-3 rounded-control px-3 py-2', index === active && 'bg-surface-muted')}
            >
              <entry.icon aria-hidden="true" className="size-4 shrink-0 text-subtle-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{entry.label}</span>
                {entry.detail ? <span className="block truncate text-xs text-muted-foreground"><Snippet text={entry.detail} /></span> : null}
              </span>
              {index === active ? <CornerDownLeft aria-hidden="true" className="size-3.5 text-subtle-foreground" /> : null}
            </li>
          ))}
        </ul>
        <p role="status" className="border-t border-border px-4 py-2 text-xs text-subtle-foreground">
          {isFetching && query ? 'Searching…' : query && !documents.length ? 'No documents match.' : 'Searches titles, tags, notes and the text inside documents.'}
        </p>
      </DialogContent>
    </Dialog>
  )
}
