import { ChevronRight, FolderInput, LayoutGrid, List, MessageCircleQuestion, Search, SearchX, Star, Tag, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { AddDocumentButton } from '@/components/AddDocumentButton'
import { AskDialog } from '@/components/document/AskPanel'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu'
import { Select } from '@/components/ui/select'
import { DocumentCardSkeleton, LoadingLabel } from '@/components/ui/skeleton'
import { DocumentItem } from '@/components/vault/DocumentItem'
import { useTrash } from '@/components/vault/DocumentMenu'
import { FolderPanel } from '@/components/vault/FolderPanel'
import { MoveDialog } from '@/components/vault/MoveDialog'
import { useDebounced } from '@/hooks/useDebounced'
import { usePageTitle } from '@/hooks/usePageTitle'
import { useShortcuts } from '@/hooks/useShortcuts'
import { useAction, useDocumentSearch, useFolders, useVaultStats } from '@/hooks/useVault'
import { setDeviceSettings, useDeviceSettings } from '@/lib/device-settings'
import { DOCUMENT_CATEGORIES } from '@/lib/documents'
import { folderTrail } from '@/lib/folders'
import { VaultEmptyIcon } from '@/lib/icons'
import { readView, toFilters, writeView, type VaultView } from '@/lib/search'
import { cn, pluralize } from '@/lib/utils'
import { updateDocuments } from '@/lib/vault'

const SORTS = [
  ['newest', 'Newest first'], ['oldest', 'Oldest first'], ['name-asc', 'Name A to Z'], ['name-desc', 'Name Z to A'],
  ['expiry', 'Expiring first'], ['opened', 'Recently opened'], ['largest', 'Largest first'],
] as const

/** The vault: everything the user has stored, with folders, search and filters. */
export default function Documents() {
  usePageTitle('Documents')
  const [params, setParams] = useSearchParams()
  const view = readView(params)
  const { view: layout } = useDeviceSettings()
  const { data: folders = [] } = useFolders()
  const { data: stats } = useVaultStats()
  const searchBox = useRef<HTMLInputElement>(null)

  const [text, setText] = useState(view.q)
  const settled = useDebounced(text)
  // The address holds the state, so back, reload and bookmarks all work.
  const change = useCallback(
    (patch: Partial<VaultView>) => setParams((current) => writeView({ ...readView(current), ...patch }), { replace: true }),
    [setParams],
  )
  const inAddress = view.q
  const latestText = useRef(text)
  latestText.current = text
  useEffect(() => {
    if (settled.trim() !== readView(new URLSearchParams(window.location.search)).q && settled === latestText.current) change({ q: settled.trim() })
  }, [settled, change])
  useEffect(() => {
    // Changed from elsewhere, e.g. the command palette.
    if (inAddress !== latestText.current.trim()) setText(inAddress)
  }, [inAddress])

  const { filters, understood } = toFilters(view)
  const search = useDocumentSearch(filters)
  const documents = search.data?.pages.flat() ?? []
  const total = documents[0]?.total_count ?? 0
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = search

  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [moving, setMoving] = useState(false)
  const [asking, setAsking] = useState(false)
  const filterKey = params.toString()
  useEffect(() => setSelected(new Set()), [filterKey])
  const select = useCallback((id: string, on: boolean) => setSelected((previous) => {
    const next = new Set(previous)
    if (on) next.add(id)
    else next.delete(id)
    return next
  }), [])
  const clear = () => setSelected(new Set())
  const chosen = documents.filter((document) => selected.has(document.id))
  const ids = chosen.map((document) => document.id)
  const { run: trash } = useTrash(clear)
  const { run: update } = useAction(updateDocuments, {
    success: (_, updated) => ({ title: `${pluralize(updated.length, 'document')} updated` }),
  })

  useShortcuts({
    '/': () => searchBox.current?.focus(),
    v: () => setDeviceSettings({ view: layout === 'grid' ? 'list' : 'grid' }),
  })

  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = sentinel.current
    if (!node || !hasNextPage || isFetchingNextPage || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && void fetchNextPage(), { rootMargin: '600px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])

  const trail = folderTrail(folders, view.folder)
  const filtering = Boolean(view.q || view.category || view.tag || view.type || view.expiry || view.favorite)
  const resetFilters = () => {
    setText('')
    change({ q: '', category: '', tag: '', type: '', expiry: '', favorite: false })
  }
  const allSelected = documents.length > 0 && ids.length === documents.length

  return (
    <div className="space-y-6">
      <PageHeader
        title="Documents"
        description="Search, filter and manage everything in your vault."
        actions={<AddDocumentButton folderId={view.folder} className="hidden sm:inline-flex" />}
      />

      <div className="grid items-start gap-5 xl:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="xl:sticky xl:top-20"><FolderPanel current={view.folder} onOpen={(folder) => change({ folder })} /></div>

        <div className="min-w-0 space-y-3">
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle-foreground" />
              <Input
                ref={searchBox} type="search" aria-label="Search documents" placeholder="Search, or try “medical from last year”"
                value={text} onChange={(event) => setText(event.target.value)}
                className="px-9 [&::-webkit-search-cancel-button]:hidden"
              />
              {text ? (
                <button type="button" onClick={() => setText('')} className="absolute top-1/2 right-1 flex size-8 -translate-y-1/2 items-center justify-center text-subtle-foreground hover:text-foreground">
                  <X aria-hidden="true" className="size-4" /><span className="sr-only">Clear search</span>
                </button>
              ) : null}
            </div>
            <div role="group" aria-label="Layout" className="flex rounded-control border border-border bg-surface p-0.5 shadow-xs">
              {([['grid', LayoutGrid, 'Grid'], ['list', List, 'List']] as const).map(([value, Icon, label]) => (
                <button
                  key={value} type="button" aria-pressed={layout === value} onClick={() => setDeviceSettings({ view: value })}
                  className={cn('flex size-[2.125rem] items-center justify-center rounded-[0.4375rem]', layout === value ? 'bg-surface-muted text-foreground' : 'text-subtle-foreground hover:text-foreground')}
                >
                  <Icon aria-hidden="true" className="size-4" /><span className="sr-only">{label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 sm:mx-0 sm:flex-wrap sm:px-0">
            <Select aria-label="Category" className="w-36 shrink-0" value={view.category} onChange={(event) => change({ category: event.target.value })}>
              <option value="">All categories</option>
              {DOCUMENT_CATEGORIES.map((name) => <option key={name}>{name}</option>)}
            </Select>
            <Select aria-label="Expiry" className="w-36 shrink-0" value={view.expiry} onChange={(event) => change({ expiry: event.target.value })}>
              <option value="">Any expiry</option>
              <option value="soon">Within 30 days</option>
              <option value="expired">Expired</option>
              <option value="valid">Later than 30 days</option>
              <option value="none">No expiry date</option>
            </Select>
            <Select aria-label="File type" className="w-32 shrink-0" value={view.type} onChange={(event) => change({ type: event.target.value })}>
              <option value="">Any type</option>
              <option value="pdf">PDF</option>
              <option value="image">Images</option>
              <option value="text">Text and Word</option>
            </Select>
            {stats?.tags.length ? (
              <Select aria-label="Tag" className="w-32 shrink-0" value={view.tag} onChange={(event) => change({ tag: event.target.value })}>
                <option value="">Any tag</option>
                {stats.tags.map(({ tag, count }) => <option key={tag} value={tag}>{tag} ({count})</option>)}
              </Select>
            ) : null}
            <Button aria-pressed={view.favorite} className={cn(view.favorite && 'border-brand-border bg-brand-subtle text-brand-subtle-foreground')} onClick={() => change({ favorite: !view.favorite })}>
              <Star aria-hidden="true" className={cn(view.favorite && 'fill-current')} />Favourites
            </Button>
          </div>

          {understood.length ? (
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              Understood as:
              {understood.map((part) => <span key={part} className="rounded-full bg-brand-subtle px-2 py-0.5 font-medium text-brand-subtle-foreground">{part}</span>)}
            </p>
          ) : null}

          {trail.length ? (
            <nav aria-label="Folder path" className="flex flex-wrap items-center gap-1 text-[0.8125rem]">
              <button type="button" onClick={() => change({ folder: null })} className="py-1 text-muted-foreground hover:text-foreground">All documents</button>
              {trail.map((folder, index) => (
                <span key={folder.id} className="flex items-center gap-1">
                  <ChevronRight aria-hidden="true" className="size-3.5 text-subtle-foreground" />
                  <button
                    type="button" aria-current={index === trail.length - 1 ? 'page' : undefined} onClick={() => change({ folder: folder.id })}
                    className={cn('py-1', index === trail.length - 1 ? 'font-medium' : 'text-muted-foreground hover:text-foreground')}
                  >
                    {folder.name}
                  </button>
                </span>
              ))}
            </nav>
          ) : null}

          <div className={cn('flex min-h-10 flex-wrap items-center gap-2', ids.length && 'sticky top-16 z-20 rounded-control border border-border bg-surface px-3 py-1.5 shadow-raised')}>
            {documents.length ? (
              <label className="flex cursor-pointer items-center gap-2.5 py-1 text-[0.8125rem] text-muted-foreground">
                <input
                  type="checkbox" aria-label="Select everything shown" className="size-4 accent-brand" checked={allSelected}
                  ref={(node) => { if (node) node.indeterminate = ids.length > 0 && !allSelected }}
                  onChange={(event) => setSelected(new Set(event.target.checked ? documents.map((document) => document.id) : []))}
                />
                <span role="status">{ids.length ? `${ids.length} selected` : pluralize(total, 'document')}</span>
              </label>
            ) : null}
            {ids.length ? (
              <div className="ml-auto flex flex-wrap gap-1">
                <Button variant="ghost" size="sm" onClick={() => setMoving(true)}><FolderInput aria-hidden="true" />Move</Button>
                <Menu>
                  <MenuTrigger asChild><Button variant="ghost" size="sm"><Tag aria-hidden="true" />Category</Button></MenuTrigger>
                  <MenuContent>
                    {DOCUMENT_CATEGORIES.map((category) => <MenuItem key={category} onSelect={() => void update(ids, { category })}>{category}</MenuItem>)}
                  </MenuContent>
                </Menu>
                <Button variant="ghost" size="sm" onClick={() => void update(ids, { is_favorite: !chosen.every((document) => document.is_favorite) })}><Star aria-hidden="true" />Favourite</Button>
                <Button variant="ghost" size="sm" onClick={() => setAsking(true)}><MessageCircleQuestion aria-hidden="true" />Ask</Button>
                <Button variant="danger-ghost" size="sm" onClick={() => void trash(ids)}><Trash2 aria-hidden="true" />Delete</Button>
                <Button variant="ghost" size="icon-sm" onClick={clear}><X aria-hidden="true" /><span className="sr-only">Clear selection</span></Button>
              </div>
            ) : (
              <div className="ml-auto">
                <Select aria-label="Sort by" className="w-40" value={view.sort} onChange={(event) => change({ sort: event.target.value as VaultView['sort'] })}>
                  <option value="">{view.q ? 'Best match' : 'Newest first'}</option>
                  {SORTS.filter(([id]) => view.q || id !== 'newest').map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </Select>
              </div>
            )}
          </div>

          {search.isPending ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <LoadingLabel>Loading your documents</LoadingLabel>
              {Array.from({ length: 6 }, (_, index) => <DocumentCardSkeleton key={index} />)}
            </div>
          ) : search.isError && !documents.length ? (
            <ErrorState title="Your documents could not be loaded" description="Check your connection and try again. Nothing in your vault has changed." onRetry={() => void search.refetch()} />
          ) : !documents.length ? (
            <div className="rounded-panel border border-border bg-surface shadow-card">
              {filtering ? (
                <EmptyState icon={SearchX} title="No matching documents" description="Try fewer words, or remove a filter." action={<Button onClick={resetFilters}>Clear search and filters</Button>} />
              ) : view.folder ? (
                <EmptyState icon={VaultEmptyIcon} title="This folder is empty" description="Add a document here, or move one in from its menu." action={<AddDocumentButton folderId={view.folder} label="Add to this folder" />} />
              ) : (
                <EmptyState icon={VaultEmptyIcon} title="No documents yet" description="Drop files anywhere in this window, or choose them from your device." action={<AddDocumentButton label="Add your first document" />} />
              )}
            </div>
          ) : (
            <ul
              aria-label="Documents" aria-busy={search.isPlaceholderData}
              className={cn(
                'transition-opacity duration-[140ms]', search.isPlaceholderData && 'opacity-60',
                layout === 'grid' ? 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3' : 'divide-y divide-border overflow-hidden rounded-panel border border-border bg-surface shadow-card',
              )}
            >
              {documents.map((document) => <DocumentItem key={document.id} document={document} view={layout} selected={selected.has(document.id)} onSelect={select} />)}
            </ul>
          )}

          <div ref={sentinel} className="flex justify-center py-2">
            {hasNextPage ? (
              <Button disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>{isFetchingNextPage ? 'Loading…' : `Show more (${total - documents.length} left)`}</Button>
            ) : null}
          </div>
        </div>
      </div>

      <MoveDialog open={moving} onOpenChange={setMoving} ids={ids} onMoved={clear} />
      <AskDialog open={asking} onOpenChange={setAsking} documents={chosen} />
    </div>
  )
}
