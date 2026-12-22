import type { SupabaseClient } from '@supabase/supabase-js'

import { supabase } from '@/lib/supabase'

/** The Supabase client, for code that only runs once the app is configured. */
export function db(): SupabaseClient {
  if (!supabase) throw new Error('DocNest is not connected to Supabase.')
  return supabase
}

/** Returns the data of a Supabase response, or throws its error. */
export function unwrap<T>(response: { data: T; error: unknown }): NonNullable<T> {
  if (response.error) throw response.error
  return response.data as NonNullable<T>
}

type ErrorLike = { message?: string; code?: string; status?: number; statusCode?: string | number; name?: string }

const MESSAGES: Record<string, string> = {
  document_not_found: 'This document no longer exists.',
  document_in_trash: 'This document is in the recycle bin. Restore it first.',
  file_missing: 'The uploaded file could not be found. Please upload it again.',
  folder_cycle: 'A folder cannot be moved into itself.',
  folder_too_deep: 'Folders can be nested up to 10 levels deep.',
  too_many_tags: 'A document can have up to 20 tags.',
  tag_too_long: 'Tags can be up to 40 characters long.',
  version_in_use: 'The current version cannot be deleted. Restore another version first.',
  version_not_found: 'That version no longer exists.',
  invalid_expiry: 'Choose an expiry date within the next year.',
  invalid_passcode: 'A passcode needs 4 to 72 characters.',
  too_many_shares: 'You have reached the limit of 200 active links. Revoke some first.',
  too_many_tokens: 'You have reached the limit of 10 active tokens. Revoke one first.',
  reminder_not_found: 'This reminder was already completed or removed.',
  invalid_timezone: 'That time zone is not recognised.',
  mfa_required: 'Confirm your second factor to continue.',
  not_authenticated: 'Your session has ended. Please sign in again.',
}

export function isNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  const { message = '', name = '' } = (error ?? {}) as ErrorLike
  return name === 'AuthRetryableFetchError' || /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(message)
}

/** Explains a failure in the user's terms. Raw server text is never shown. */
export function describeError(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const { message = '', code = '', statusCode, status } = (error ?? {}) as ErrorLike
  if (MESSAGES[message]) return MESSAGES[message]
  if (isNetworkError(error)) return 'You appear to be offline. Check your connection and try again.'
  if (code === '23505') return 'Something with that name already exists here.'
  if (code === '42501' && /row-level security/i.test(message) && /objects/i.test(message)) return 'There is not enough storage left for this file.'
  if (Number(statusCode ?? status) === 413) return 'This file is too large.'
  if (Number(statusCode ?? status) === 429) return 'Too many attempts. Wait a moment and try again.'
  return fallback
}
