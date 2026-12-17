import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Document records and the Supabase calls that read and write them.
 *
 * The `documents` table is private to its owner through Row Level Security, so
 * every query is scoped by `user_id` and no document is ever fetched for
 * another account.
 */

export type Document = {
  id: string
  user_id: string
  title: string
  file_name: string
  storage_path: string
  mime_type: string
  file_size: number
  category: string
  expires_at: string | null
  created_at: string
  updated_at: string
}

export type DocumentInput = {
  title: string
  category: string
  expires_at?: string | null
}

/** Must stay in sync with the category labels shown on the Categories page. */
export const DOCUMENT_CATEGORIES = [
  'Identity',
  'Vehicle',
  'Education',
  'Finance',
  'Medical',
  'Insurance',
  'Personal',
  'Other',
] as const

export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number]

export const DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
] as const

export const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024 // 10 MB

/** Storage bucket that holds every uploaded file. */
const STORAGE_BUCKET = 'documents'

/**
 * Reduces a client-supplied file name to a safe storage key component.
 *
 * Strips directory separators and anything outside the allowed character set,
 * so a name can never escape the user's storage prefix.
 */
export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^\.+/, '')
    .slice(-120)
  return cleaned || 'document'
}

export type ExpiryStatus = 'no-expiry' | 'active' | 'expiring-soon' | 'expired'

/** Documents inside this window are surfaced as needing attention. */
export const EXPIRY_WARNING_DAYS = 30

export function getExpiryStatus(expiresAt: string | null): ExpiryStatus {
  if (!expiresAt) return 'no-expiry'

  const diffDays = (new Date(expiresAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000)

  if (diffDays < 0) return 'expired'
  if (diffDays <= EXPIRY_WARNING_DAYS) return 'expiring-soon'
  return 'active'
}

/** Plain-language expiry description, e.g. "Expires in 12 days". */
export function getExpiryLabel(expiresAt: string | null): string {
  if (!expiresAt) return 'No expiry date'

  // Whole calendar days in local time, so "Expires in 5 days" matches the date
  // the user picked regardless of the time of day.
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diffDays = Math.round(
    (startOfDay(new Date(expiresAt)) - startOfDay(new Date())) / (24 * 60 * 60 * 1000),
  )

  if (diffDays < 0) {
    const days = Math.abs(diffDays)
    return `Expired ${days} ${days === 1 ? 'day' : 'days'} ago`
  }
  if (diffDays === 0) return 'Expires today'
  if (diffDays === 1) return 'Expires tomorrow'
  if (diffDays <= EXPIRY_WARNING_DAYS) return `Expires in ${diffDays} days`

  return `Expires ${new Date(expiresAt).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })}`
}

export async function getDocuments(
  supabase: SupabaseClient,
  userId: string,
): Promise<Document[]> {
  const { data, error } = await supabase
    .from('documents')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })

  if (error) throw error
  return (data as Document[]) || []
}

/**
 * Uploads a file and records its metadata.
 *
 * The storage object is written first and removed again if the row insert
 * fails, so a failed upload never leaves an orphaned file behind.
 */
export async function createDocument(
  supabase: SupabaseClient,
  userId: string,
  file: File,
  input: DocumentInput,
): Promise<Document> {
  const fileError = validateDocumentFile(file)
  if (fileError) throw new Error(fileError)
  const titleError = validateDocumentTitle(input.title)
  if (titleError) throw new Error(titleError)
  if (!DOCUMENT_CATEGORIES.includes(input.category as DocumentCategory)) {
    throw new Error('Unknown category.')
  }

  const documentId = crypto.randomUUID()
  const safeName = sanitizeFilename(file.name)
  const storagePath = `${userId}/${documentId}/${safeName}`

  const { error: uploadError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(storagePath, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || 'application/octet-stream',
    })

  if (uploadError) throw uploadError

  const { data, error: insertError } = await supabase
    .from('documents')
    .insert({
      id: documentId,
      user_id: userId,
      title: input.title.trim(),
      file_name: safeName,
      storage_path: storagePath,
      mime_type: file.type || 'application/octet-stream',
      file_size: file.size,
      category: input.category,
      expires_at: input.expires_at ?? null,
    })
    .select()
    .single()

  if (insertError) {
    // Best-effort cleanup so storage and the table stay in step.
    await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]).catch(() => {})
    throw insertError
  }

  return data as Document
}

/** Partial update, scoped to the owner. Pass `null` to clear the expiry date. */
export async function updateDocument(
  supabase: SupabaseClient,
  userId: string,
  documentId: string,
  updates: Partial<Pick<DocumentInput, 'title' | 'category' | 'expires_at'>>,
): Promise<Document> {
  const patch: Record<string, unknown> = {}
  if (updates.title !== undefined) patch.title = updates.title.trim()
  if (updates.category !== undefined) patch.category = updates.category
  // `undefined` leaves the expiry untouched; `null` clears it.
  if (updates.expires_at !== undefined) patch.expires_at = updates.expires_at

  const { data, error } = await supabase
    .from('documents')
    .update(patch)
    .eq('id', documentId)
    .eq('user_id', userId)
    .select()
    .single()

  if (error) throw error
  return data as Document
}

/**
 * Short-lived download URL for a stored file.
 *
 * Public buckets are not used: every read is a signed link that expires.
 */
export async function getDocumentSignedUrl(
  supabase: SupabaseClient,
  storagePath: string,
  expiresIn = 10 * 60, // 10 minutes
  options?: { download?: string },
): Promise<string> {
  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(
      storagePath,
      expiresIn,
      // Storage sets Content-Disposition: attachment, so the browser saves the
      // file instead of opening it (the `download` attribute is ignored for
      // cross-origin links).
      options?.download ? { download: options.download } : undefined,
    )

  if (error || !data?.signedUrl) throw error ?? new Error('No signed URL returned')
  return data.signedUrl
}

/**
 * Removes a document and its file.
 *
 * Storage is deleted first: if that fails the row is kept, so the record
 * cannot point at a file that no longer exists.
 */
export async function deleteDocument(
  supabase: SupabaseClient,
  document: Document,
): Promise<void> {
  const { error: storageError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .remove([document.storage_path])

  if (storageError) throw storageError

  const { error: dbError } = await supabase
    .from('documents')
    .delete()
    .eq('id', document.id)
    .eq('user_id', document.user_id)

  if (dbError) throw dbError
}

/** Client-side upload validation. Returns a message, or `null` when valid. */
export function validateDocumentFile(file: File | null): string | null {
  if (!file) return 'Please select a file to upload.'

  if (file.size === 0) return 'This file is empty.'

  if (file.size > MAX_DOCUMENT_SIZE) {
    return 'File is too large. Maximum size is 10 MB.'
  }

  if (!DOCUMENT_MIME_TYPES.includes(file.type as (typeof DOCUMENT_MIME_TYPES)[number])) {
    return "This file type isn't supported. Please upload a PDF or image (PNG, JPG, JPEG, WEBP)."
  }

  return null
}

export const MAX_TITLE_LENGTH = 200

/** Client-side title validation. Returns a message, or `null` when valid. */
export function validateDocumentTitle(title: string): string | null {
  const trimmed = title.trim()
  if (!trimmed) return 'Please enter a document title.'
  if (trimmed.length > MAX_TITLE_LENGTH) {
    return `Title must be ${MAX_TITLE_LENGTH} characters or fewer.`
  }
  return null
}

/** Client-side expiry validation. Returns a message, or `null` when valid. */
export function validateExpiryDate(expiresAt: string | null | undefined): string | null {
  if (!expiresAt) return null

  if (Number.isNaN(new Date(expiresAt).getTime())) {
    return 'Invalid expiry date.'
  }

  return null
}
