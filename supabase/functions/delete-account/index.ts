// Supabase Edge Function: permanently delete the caller's own account.
//
// POST { confirm: "DELETE" } with the user's access token. Requires a sign-in
// within the last ten minutes, and the second factor when one is enrolled.
// Files go first: if that fails the account is kept, so nothing is orphaned.

import { createClient } from 'npm:@supabase/supabase-js@2'

import { CORS_HEADERS, json } from '../_shared/http.ts'

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

const RECENT_SECONDS = 10 * 60
const reply = (body: unknown, status = 200) => json(body, status, CORS_HEADERS)

type Claims = { sub?: string; aal?: string; amr?: { method: string; timestamp: number }[] }

function readClaims(token: string): Claims {
  const payload = token.split('.')[1] ?? ''
  return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))
}

async function removeFolder(prefix: string): Promise<void> {
  // Objects are stored as <user>/<document>/<file>; list one level at a time.
  for (;;) {
    const { data, error } = await admin.storage.from('documents').list(prefix, { limit: 100 })
    if (error) throw error
    if (!data.length) return
    const files = data.filter((entry) => entry.id !== null).map((entry) => `${prefix}/${entry.name}`)
    for (const entry of data) if (entry.id === null) await removeFolder(`${prefix}/${entry.name}`)
    if (files.length) {
      const { error: removeError } = await admin.storage.from('documents').remove(files)
      if (removeError) throw removeError
    }
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })
  if (req.method !== 'POST') return reply({ error: 'method_not_allowed' }, 405)

  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  // Verified by Supabase Auth, which also rejects revoked sessions. The claims
  // are only read after that.
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data.user) return reply({ error: 'unauthorized' }, 401)
  const user = data.user
  const claims = readClaims(token)

  const hasFactor = (user.factors ?? []).some((factor) => factor.status === 'verified')
  if (hasFactor && claims.aal !== 'aal2') return reply({ error: 'mfa_required' }, 403)

  const signedInAt = Math.max(0, ...(claims.amr ?? []).map((entry) => entry.timestamp))
  if (Date.now() / 1000 - signedInAt > RECENT_SECONDS) return reply({ error: 'reauthentication_required' }, 403)

  const body = await req.json().catch(() => ({}))
  if (body?.confirm !== 'DELETE') return reply({ error: 'confirmation_required' }, 400)

  try {
    await removeFolder(user.id)
  } catch {
    return reply({ error: 'files_not_removed' }, 502)
  }
  const { error: deleteError } = await admin.auth.admin.deleteUser(user.id)
  if (deleteError) return reply({ error: 'account_not_removed' }, 502)
  return reply({ deleted: true })
})
