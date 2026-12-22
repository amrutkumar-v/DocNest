import { safeFileName, MAX_FILE_BYTES } from '@shared/file-type'
import { CATEGORIES } from '@shared/text-analysis'

/** Document records and the pure helpers that describe and validate them. */

export type Document = {
  id: string
  user_id: string
  title: string
  file_name: string
  storage_path: string
  mime_type: string
  file_size: number
  category: string
  tags: string[]
  folder_id: string | null
  is_favorite: boolean
  notes: string | null
  expires_at: string | null
  /** Days before expiry to be reminded; `null` follows the account setting. */
  remind_days: number[] | null
  content_hash: string | null
  current_version: number
  deleted_at: string | null
  last_opened_at: string | null
  created_at: string
  updated_at: string
}

/** A row of `search_documents`: a document plus what the search found in it. */
export type DocumentHit = Document & {
  has_text: boolean
  snippet: string | null
  snippet_page: number | null
  total_count: number
}

export type DocumentPatch = Partial<
  Pick<Document, 'title' | 'category' | 'tags' | 'folder_id' | 'is_favorite' | 'notes' | 'expires_at' | 'remind_days'>
>

export const DOCUMENT_CATEGORIES = CATEGORIES
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number]

export const MAX_DOCUMENT_SIZE = MAX_FILE_BYTES
export const ACCEPTED_EXTENSIONS = '.pdf,.png,.jpg,.jpeg,.webp,.docx,.txt,.csv,.md'
export const SUPPORTED_FORMATS_LABEL = 'PDF, images, Word (.docx), text, CSV and Markdown'

export const sanitizeFilename = safeFileName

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

/** Last moment of a picked calendar day, in local time. */
export function endOfDayIso(day: string): string | null {
  return day ? new Date(`${day}T23:59:59`).toISOString() : null
}

/** `YYYY-MM-DD` in local time, for date inputs. */
export function toDateInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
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
