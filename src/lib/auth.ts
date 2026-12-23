import type { User } from '@supabase/supabase-js'

import { db, isNetworkError } from '@/lib/db'
import { supabaseAnonKey, supabaseUrl } from '@/lib/supabase'

export const MIN_PASSWORD_LENGTH = 10

type Claims = { aal?: string; session_id?: string; amr?: { method: string; timestamp: number }[] }

/** Reads a token's claims for display decisions only. The server verifies them. */
export function readClaims(token: string | undefined): Claims {
  try {
    const payload = token?.split('.')[1] ?? ''
    return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as Claims
  } catch {
    return {}
  }
}

export const hasVerifiedFactor = (user: User | null) => (user?.factors ?? []).some((factor) => factor.status === 'verified')

/** What is wrong with a new password, or `null`. The server applies the same rule. */
export function validatePassword(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`
  if (!/[a-z]/i.test(password) || !/\d/.test(password)) return 'Include at least one letter and one number.'
  return null
}

export function describeAuthError(error: unknown): string {
  const { code = '', status } = (error ?? {}) as { code?: string; status?: number }
  if (isNetworkError(error)) return 'You appear to be offline. Check your connection and try again.'
  switch (code) {
    case 'invalid_credentials': return 'That email and password do not match.'
    case 'email_not_confirmed': return 'Confirm your email address first. Check your inbox for the link we sent.'
    case 'weak_password': return 'That password is too easy to guess. Choose a longer, less common one.'
    case 'same_password': return 'Choose a password you have not used here before.'
    case 'signup_disabled': return 'New accounts cannot be created right now.'
    case 'email_address_invalid': return 'That email address does not look right.'
    case 'email_address_not_authorized': return 'DocNest cannot send email to this address yet. Ask whoever runs it to finish the email setup.'
    case 'over_email_send_rate_limit': return 'Too many emails have been sent. Try again in an hour.'
    case 'mfa_verification_failed':
    case 'mfa_challenge_expired': return 'That code is not correct or has expired. Try the newest one.'
    case 'otp_expired': return 'That code has expired. Request a new one.'
  }
  if (status === 429) return 'Too many attempts. Wait a minute and try again.'
  return 'Something went wrong. Please try again.'
}

export async function signInWithPassword(email: string, password: string): Promise<void> {
  const { error } = await db().auth.signInWithPassword({ email, password })
  if (error) throw error
}

/** Resolves the same way whether or not the address already has an account. */
export async function signUp(name: string, email: string, password: string): Promise<{ signedIn: boolean }> {
  const { data, error } = await db().auth.signUp({
    email, password,
    options: { emailRedirectTo: `${window.location.origin}/`, data: name ? { full_name: name } : undefined },
  })
  if (error && error.code !== 'user_already_exists' && error.code !== 'email_exists') throw error
  return { signedIn: Boolean(data?.session) }
}

export async function sendPasswordReset(email: string): Promise<void> {
  const { error } = await db().auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` })
  if (error) throw error
}

export async function resendConfirmation(email: string): Promise<void> {
  const { error } = await db().auth.resend({ type: 'signup', email, options: { emailRedirectTo: `${window.location.origin}/` } })
  if (error) throw error
}

export type AuthProviders = { google: boolean; email: boolean; signup: boolean }

/** Which sign-in methods the project offers, so no button leads to an error. */
export async function getAuthProviders(): Promise<AuthProviders> {
  const response = await fetch(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: supabaseAnonKey ?? '' } })
  if (!response.ok) throw new Error('settings_unavailable')
  const settings = (await response.json()) as { external?: Record<string, boolean>; disable_signup?: boolean }
  return { google: settings.external?.google === true, email: settings.external?.email !== false, signup: !settings.disable_signup }
}

// ---------------------------------------------------------------------------
// Confirming it is really the owner, before sensitive changes
// ---------------------------------------------------------------------------

/** How this account can prove itself again without leaving the page. */
export function identityMethod(user: User | null): 'code' | 'password' | 'none' {
  if (hasVerifiedFactor(user)) return 'code'
  const providers = (user?.app_metadata.providers as string[] | undefined) ?? [user?.app_metadata.provider]
  return providers.includes('email') ? 'password' : 'none'
}

/** Checks a password or authenticator code. Also renews the sign-in time. */
export async function confirmIdentity(user: User, secret: string): Promise<void> {
  if (hasVerifiedFactor(user)) return verifyCode(user, secret)
  await signInWithPassword(user.email ?? '', secret)
}

/** Accepts a code from any of the account's authenticator apps. */
export async function verifyCode(user: User, code: string): Promise<void> {
  let failure: unknown = new Error('no_factor')
  for (const factor of (user.factors ?? []).filter((f) => f.status === 'verified' && f.factor_type === 'totp')) {
    const { error } = await db().auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() })
    if (!error) return
    failure = error
  }
  throw failure
}

export type AccountDeletion = 'deleted' | 'reauthenticate' | 'failed'

export async function deleteAccount(): Promise<AccountDeletion> {
  const { error } = await db().functions.invoke('delete-account', { body: { confirm: 'DELETE' } })
  if (!error) return 'deleted'
  const reply = (await (error as { context?: Response }).context?.json?.().catch(() => null)) as { error?: string } | null
  return reply?.error === 'reauthentication_required' || reply?.error === 'mfa_required' ? 'reauthenticate' : 'failed'
}
