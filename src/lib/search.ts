import type { DocumentFilters, SortOrder } from '@/lib/vault'
import { parseQuery } from '@shared/query-parser'

/** What the Documents page shows, as kept in its address. */
export type VaultView = {
  q: string
  folder: string | null
  category: string
  tag: string
  type: string
  expiry: string
  favorite: boolean
  sort: SortOrder | ''
}

export function readView(params: URLSearchParams): VaultView {
  const get = (name: string) => params.get(name) ?? ''
  return {
    q: get('q'), folder: params.get('folder'), category: get('category'), tag: get('tag'), type: get('type'),
    expiry: get('expiry'), favorite: get('favorite') === '1', sort: get('sort') as VaultView['sort'],
  }
}

export function writeView(view: VaultView): URLSearchParams {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(view)) {
    if (value) params.set(name, value === true ? '1' : String(value))
  }
  return params
}

/**
 * Search filters for a view. The typed text may contain plain-language filters;
 * a choice made in a menu always wins over one that was only understood.
 */
export function toFilters(view: VaultView): { filters: DocumentFilters; understood: string[] } {
  const parsed = parseQuery(view.q)
  const filters: DocumentFilters = {
    query: parsed.text,
    folder: view.folder,
    category: view.category || parsed.category,
    tags: view.tag ? [view.tag] : parsed.tags,
    fileType: view.type || parsed.fileType,
    expiry: view.expiry || parsed.expiry,
    favorite: view.favorite || parsed.favorite || undefined,
    expiresFrom: view.expiry ? undefined : parsed.expiresFrom,
    expiresTo: view.expiry ? undefined : parsed.expiresTo,
    addedFrom: parsed.addedFrom,
    addedTo: parsed.addedTo,
    sort: view.sort || (parsed.text ? 'relevance' : parsed.sort) || 'newest',
  }
  return { filters, understood: view.q ? parsed.understood : [] }
}
