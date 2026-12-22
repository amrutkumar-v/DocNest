import { db, unwrap } from '@/lib/db'
import type { Document, DocumentHit, DocumentPatch } from '@/lib/documents'
import type { Page } from '@shared/text-analysis'

/**
 * Every read and write of the vault.
 *
 * No query filters by user: Row Level Security does, in one place, for all of
 * them. The integration suite in `tests/integration` proves that it holds.
 */

const BUCKET = 'documents'

const DOCUMENT_COLUMNS =
  'id, user_id, title, file_name, storage_path, mime_type, file_size, category, tags, folder_id, is_favorite, notes, ' +
  'expires_at, remind_days, content_hash, current_version, deleted_at, last_opened_at, created_at, updated_at'

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

export type SortOrder = 'newest' | 'oldest' | 'name-asc' | 'name-desc' | 'expiry' | 'largest' | 'opened' | 'relevance'

export type DocumentFilters = {
  query?: string
  folder?: string | null
  unfiled?: boolean
  category?: string
  tags?: string[]
  favorite?: boolean
  fileType?: string
  expiry?: string
  expiresFrom?: string
  expiresTo?: string
  addedFrom?: string
  addedTo?: string
  trashed?: boolean
  sort?: SortOrder
}

export const PAGE_SIZE = 30

export async function searchDocuments(filters: DocumentFilters, offset = 0, limit = PAGE_SIZE): Promise<DocumentHit[]> {
  return unwrap(
    await db().rpc('search_documents', {
      p_query: filters.query || null,
      p_folder: filters.folder || null,
      p_unfiled: filters.unfiled ?? false,
      p_category: filters.category || null,
      p_tags: filters.tags?.length ? filters.tags : null,
      p_favorite: filters.favorite ?? null,
      p_file_type: filters.fileType || null,
      p_expiry: filters.expiry || null,
      p_expires_from: filters.expiresFrom ?? null,
      p_expires_to: filters.expiresTo ?? null,
      p_added_from: filters.addedFrom ?? null,
      p_added_to: filters.addedTo ?? null,
      p_trashed: filters.trashed ?? false,
      p_sort: filters.sort ?? 'newest',
      p_limit: limit,
      p_offset: offset,
    }),
  ) as DocumentHit[]
}

/** The full row of one document, or `null` when it does not exist (any more). */
export async function getDocument(id: string): Promise<Document | null> {
  const { data, error } = await db().from('documents').select(DOCUMENT_COLUMNS).eq('id', id).maybeSingle()
  if (error) throw error
  return data as unknown as Document | null
}

export async function updateDocuments(ids: string[], patch: DocumentPatch): Promise<void> {
  unwrap(await db().from('documents').update(patch).in('id', ids).select('id'))
}

export async function markOpened(id: string): Promise<void> {
  await db().from('documents').update({ last_opened_at: new Date().toISOString() }).eq('id', id)
}

export async function trashDocuments(ids: string[]): Promise<void> {
  unwrap(await db().from('documents').update({ deleted_at: new Date().toISOString() }).in('id', ids).select('id'))
}

export async function restoreDocuments(ids: string[]): Promise<void> {
  unwrap(await db().from('documents').update({ deleted_at: null }).in('id', ids).select('id'))
}

/**
 * Permanently removes documents with every version.
 *
 * Files go first: if that fails the records stay, so nothing is ever listed
 * that cannot be opened and no file is left behind unnoticed.
 */
export async function deleteForever(ids: string[]): Promise<void> {
  const [versions, documents] = await Promise.all([
    db().from('document_versions').select('storage_path').in('document_id', ids),
    db().from('documents').select('storage_path').in('id', ids),
  ])
  const paths = new Set([...unwrap(versions), ...unwrap(documents)].map((row) => row.storage_path as string))
  if (paths.size) {
    const { error } = await db().storage.from(BUCKET).remove([...paths])
    if (error) throw error
  }
  unwrap(await db().from('documents').delete().in('id', ids).select('id'))
}

/** Copies the file and its details. The copy starts its own version history. */
export async function duplicateDocument(source: Document): Promise<Document> {
  const id = crypto.randomUUID()
  const path = `${source.user_id}/${id}/${source.file_name}`
  const { error } = await db().storage.from(BUCKET).copy(source.storage_path, path)
  if (error) throw error
  try {
    const copy = unwrap(
      await db().from('documents').insert({
        id, title: `${source.title} (copy)`.slice(0, 200), file_name: source.file_name, storage_path: path,
        mime_type: source.mime_type, file_size: source.file_size, category: source.category, tags: source.tags,
        folder_id: source.folder_id, notes: source.notes, expires_at: source.expires_at, content_hash: source.content_hash,
      }).select(DOCUMENT_COLUMNS).single(),
    ) as unknown as Document
    const contents = await getContents(source.id)
    if (contents) await saveContents({ ...contents, document_id: id, version_number: 1 })
    return copy
  } catch (cause) {
    await db().storage.from(BUCKET).remove([path])
    throw cause
  }
}

export async function findByHash(hash: string): Promise<{ id: string; title: string; deleted_at: string | null } | null> {
  const { data, error } = await db().from('documents').select('id, title, deleted_at').eq('content_hash', hash)
    .order('created_at').limit(1).maybeSingle()
  if (error) throw error
  return data
}

export async function downloadFile(path: string): Promise<Blob> {
  return unwrap(await db().storage.from(BUCKET).download(path))
}

/** Saves a file to the device under its original name. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

// ---------------------------------------------------------------------------
// Statistics and housekeeping
// ---------------------------------------------------------------------------

export type VaultStats = {
  documents: number
  favorites: number
  expiring: number
  overdue: number
  added_30d: number
  unread_text: number
  trashed: number
  by_category: Record<string, number>
  by_folder: Record<string, number>
  tags: { tag: string; count: number }[]
  bytes_current: number
  bytes_trash: number
  bytes_versions: number
}

export const getVaultStats = async () => unwrap(await db().rpc('vault_stats')) as VaultStats
export const getStorageUsage = async () => unwrap(await db().rpc('storage_usage')) as { used: number; quota: number }

/** Deletes files an interrupted upload left behind more than a day ago. */
export async function removeOrphanedFiles(): Promise<number> {
  const paths = unwrap(await db().rpc('list_orphaned_files')) as string[]
  if (paths.length) unwrap(await db().storage.from(BUCKET).remove(paths))
  return paths.length
}

// ---------------------------------------------------------------------------
// Folders
// ---------------------------------------------------------------------------

export type Folder = { id: string; name: string; parent_id: string | null }

export async function listFolders(): Promise<Folder[]> {
  return unwrap(await db().from('folders').select('id, name, parent_id').order('name')) as Folder[]
}
export async function createFolder(name: string, parentId: string | null): Promise<Folder> {
  return unwrap(await db().from('folders').insert({ name, parent_id: parentId }).select('id, name, parent_id').single()) as Folder
}
export async function updateFolder(id: string, patch: Partial<Pick<Folder, 'name' | 'parent_id'>>): Promise<void> {
  unwrap(await db().from('folders').update(patch).eq('id', id).select('id'))
}
export async function deleteFolder(id: string): Promise<void> {
  unwrap(await db().from('folders').delete().eq('id', id).select('id'))
}

// ---------------------------------------------------------------------------
// Versions and extracted text
// ---------------------------------------------------------------------------

export type DocumentVersion = {
  id: string
  version_number: number
  storage_path: string
  file_name: string
  mime_type: string
  file_size: number
  note: string | null
  created_at: string
}

export async function listVersions(documentId: string): Promise<DocumentVersion[]> {
  return unwrap(
    await db().from('document_versions').select('id, version_number, storage_path, file_name, mime_type, file_size, note, created_at')
      .eq('document_id', documentId).order('version_number', { ascending: false }),
  ) as DocumentVersion[]
}
export async function restoreVersion(documentId: string, version: number): Promise<void> {
  const { error } = await db().rpc('restore_document_version', { p_document_id: documentId, p_version: version })
  if (error) throw error
}
export async function deleteVersion(documentId: string, version: number): Promise<void> {
  const path = unwrap(await db().rpc('delete_document_version', { p_document_id: documentId, p_version: version })) as string
  await db().storage.from(BUCKET).remove([path])
}

export type DocumentContents = {
  document_id: string
  version_number: number
  source: 'embedded' | 'ocr' | 'mixed' | 'none'
  ocr_confidence: number | null
  page_count: number
  pages: Page[]
  signature: number[] | null
}

export async function getContents(documentId: string): Promise<DocumentContents | null> {
  const { data, error } = await db().from('document_contents')
    .select('document_id, version_number, source, ocr_confidence, page_count, pages, signature')
    .eq('document_id', documentId).maybeSingle()
  if (error) throw error
  return data as DocumentContents | null
}
export async function saveContents(contents: DocumentContents): Promise<void> {
  const { error } = await db().from('document_contents').upsert(contents, { onConflict: 'document_id' })
  if (error) throw error
}
export async function deleteContents(documentId: string): Promise<void> {
  const { error } = await db().from('document_contents').delete().eq('document_id', documentId)
  if (error) throw error
}

export type SimilarDocument = { id: string; title: string; kind: 'exact' | 'near'; similarity: number }
export async function findSimilar(documentId: string): Promise<SimilarDocument[]> {
  return unwrap(await db().rpc('find_similar_documents', { p_document_id: documentId })) as SimilarDocument[]
}

// ---------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------

export type ActivityEntry = {
  id: number
  document_id: string | null
  action: string
  actor: 'user' | 'jarvis' | 'visitor' | 'system'
  detail: Record<string, unknown>
  created_at: string
}

export async function listActivity(options: { documentId?: string; before?: number; limit?: number } = {}): Promise<ActivityEntry[]> {
  let query = db().from('activity_log').select('id, document_id, action, actor, detail, created_at')
  if (options.documentId) query = query.eq('document_id', options.documentId)
  if (options.before) query = query.lt('id', options.before)
  return unwrap(await query.order('id', { ascending: false }).limit(options.limit ?? 40)) as ActivityEntry[]
}
export async function logAccountEvent(action: string): Promise<void> {
  await db().rpc('log_account_event', { p_action: action })
}

// ---------------------------------------------------------------------------
// Sharing
// ---------------------------------------------------------------------------

export type Share = {
  id: string
  document_id: string
  label: string | null
  allow_download: boolean
  max_views: number | null
  view_count: number
  expires_at: string
  revoked_at: string | null
  last_viewed_at: string | null
  created_at: string
  documents?: { title: string } | null
}
export type NewShare = { documentId: string; expiresAt: string; allowDownload: boolean; maxViews: number | null; passcode: string; label: string }

const SHARE_COLUMNS = 'id, document_id, label, allow_download, max_views, view_count, expires_at, revoked_at, last_viewed_at, created_at'

export async function listShares(documentId?: string): Promise<Share[]> {
  let query = db().from('document_shares').select(`${SHARE_COLUMNS}, documents(title)`)
  if (documentId) query = query.eq('document_id', documentId)
  return unwrap(await query.order('created_at', { ascending: false }).limit(200)) as unknown as Share[]
}

/** The link is returned once and never stored: DocNest only keeps its hash. */
export async function createShare(input: NewShare): Promise<string> {
  const { token } = unwrap(
    await db().rpc('create_share', {
      p_document_id: input.documentId, p_expires_at: input.expiresAt, p_allow_download: input.allowDownload,
      p_max_views: input.maxViews, p_passcode: input.passcode || null, p_label: input.label || null,
    }),
  ) as { token: string }
  // A fragment never reaches a web server, so the key stays out of access logs.
  return `${window.location.origin}/s#${token}`
}
export async function revokeShare(id: string): Promise<void> {
  const { error } = await db().rpc('revoke_share', { p_share_id: id })
  if (error) throw error
}
export function shareState(share: Share): 'active' | 'revoked' | 'expired' | 'used up' {
  if (share.revoked_at) return 'revoked'
  if (new Date(share.expires_at).getTime() <= Date.now()) return 'expired'
  if (share.max_views !== null && share.view_count >= share.max_views) return 'used up'
  return 'active'
}

// ---------------------------------------------------------------------------
// Reminders and notifications
// ---------------------------------------------------------------------------

export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'
export type Reminder = {
  id: string
  document_id: string | null
  kind: 'custom' | 'renewal'
  title: string
  notes: string | null
  anchor_date: string
  due_time: string
  timezone: string
  lead_days: number[]
  recurrence: Recurrence
  recurrence_interval: number
  status: 'active' | 'completed'
  due_date: string
  next_fire_at: string | null
  completed_at: string | null
  documents?: { title: string } | null
}
export type ReminderInput = Pick<
  Reminder,
  'document_id' | 'kind' | 'title' | 'notes' | 'anchor_date' | 'due_time' | 'timezone' | 'lead_days' | 'recurrence' | 'recurrence_interval'
>

export async function listReminders(options: { documentId?: string; status?: Reminder['status'] } = {}): Promise<Reminder[]> {
  let query = db().from('reminders').select('*, documents(title)')
  if (options.documentId) query = query.eq('document_id', options.documentId)
  if (options.status) query = query.eq('status', options.status)
  return unwrap(await query.order('due_date', { ascending: options.status !== 'completed' }).limit(500)) as Reminder[]
}
export async function saveReminder(input: ReminderInput, id?: string): Promise<void> {
  const table = db().from('reminders')
  unwrap(await (id ? table.update(input).eq('id', id) : table.insert(input)).select('id'))
}
export async function completeReminder(id: string): Promise<Reminder> {
  return unwrap(await db().rpc('complete_reminder', { p_reminder_id: id })) as Reminder
}
export async function reopenReminder(id: string): Promise<void> {
  unwrap(await db().from('reminders').update({ status: 'active' }).eq('id', id).select('id'))
}
export async function deleteReminder(id: string): Promise<void> {
  unwrap(await db().from('reminders').delete().eq('id', id).select('id'))
}

export type Notification = {
  id: string
  type: 'expiry' | 'overdue' | 'reminder'
  title: string
  body: string | null
  document_id: string | null
  read_at: string | null
  created_at: string
}
export async function listNotifications(): Promise<Notification[]> {
  return unwrap(
    await db().from('notifications').select('id, type, title, body, document_id, read_at, created_at')
      .order('created_at', { ascending: false }).limit(50),
  ) as Notification[]
}
export async function markNotificationsRead(ids: string[]): Promise<void> {
  if (!ids.length) return
  unwrap(await db().from('notifications').update({ read_at: new Date().toISOString() }).in('id', ids).select('id'))
}

// ---------------------------------------------------------------------------
// Assistant tokens and sessions
// ---------------------------------------------------------------------------

export const TOKEN_SCOPES = [
  { id: 'documents:read', label: 'Find documents', hint: 'Search, titles, categories, expiry dates and folders' },
  { id: 'documents:content', label: 'Read contents', hint: 'Summaries and the text inside documents' },
  { id: 'documents:write', label: 'Add documents', hint: 'Upload new files into your vault' },
  { id: 'documents:organize', label: 'Organise', hint: 'Rename, move, tag and create folders' },
  { id: 'reminders:read', label: 'See reminders', hint: 'List upcoming reminders' },
  { id: 'reminders:write', label: 'Create reminders', hint: 'Add new reminders' },
] as const

export type ApiToken = {
  id: string
  name: string
  token_prefix: string
  scopes: string[]
  expires_at: string
  revoked_at: string | null
  last_used_at: string | null
  created_at: string
}
export async function listTokens(): Promise<ApiToken[]> {
  return unwrap(
    await db().from('api_tokens').select('id, name, token_prefix, scopes, expires_at, revoked_at, last_used_at, created_at')
      .order('created_at', { ascending: false }),
  ) as ApiToken[]
}
export async function createToken(name: string, scopes: string[], expiresAt: string): Promise<string> {
  return (unwrap(await db().rpc('create_api_token', { p_name: name, p_scopes: scopes, p_expires_at: expiresAt })) as { token: string }).token
}
export async function revokeToken(id: string): Promise<void> {
  const { error } = await db().rpc('revoke_api_token', { p_token_id: id })
  if (error) throw error
}

export type SessionInfo = { id: string; created_at: string; last_active_at: string; user_agent: string | null; is_current: boolean }
export const listSessions = async () => unwrap(await db().rpc('list_my_sessions')) as SessionInfo[]
export async function endSession(id: string): Promise<void> {
  const { error } = await db().rpc('revoke_my_session', { p_session_id: id })
  if (error) throw error
}
