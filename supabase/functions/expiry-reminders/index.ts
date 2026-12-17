// Supabase Edge Function: daily expiry reminders.
//
// Invoked once a day by pg_cron (see supabase/setup/schedule_expiry_reminders.sql).
// For every user with reminders enabled it finds documents whose expiry crosses
// one of the user's reminder thresholds, sends a single digest email through
// Resend, and records each reminder in `reminder_log` so it is never sent twice.
//
// Required secrets (supabase secrets set ...):
//   REMINDERS_CRON_SECRET  shared secret expected in the `x-cron-secret` header
//   RESEND_API_KEY         API key for https://resend.com
//   REMINDER_FROM_EMAIL    verified sender, e.g. "DocNest <reminders@yourdomain.com>"
//   APP_URL                public URL of the deployed app, used in the email link
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.

import { createClient } from 'npm:@supabase/supabase-js@2'

type DocumentRow = {
  id: string
  user_id: string
  title: string
  category: string
  expires_at: string
}

type PreferenceRow = {
  user_id: string
  reminders_enabled: boolean
  remind_days: number[]
}

type Due = { document: DocumentRow; daysLeft: number; threshold: number }

const DAY_MS = 24 * 60 * 60 * 1000
const DEFAULT_DAYS = [30, 7, 1]
const MAX_WINDOW_DAYS = 365

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const x = enc.encode(a)
  const y = enc.encode(b)
  if (x.length !== y.length) return false
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  )
}

function describe(daysLeft: number): string {
  if (daysLeft <= 0) return 'expires today'
  if (daysLeft === 1) return 'expires tomorrow'
  return `expires in ${daysLeft} days`
}

/** The tightest threshold the document has crossed, or null if none. */
export function dueThreshold(daysLeft: number, thresholds: number[]): number | null {
  const crossed = thresholds.filter((t) => daysLeft <= t)
  return crossed.length ? Math.min(...crossed) : null
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  const cronSecret = Deno.env.get('REMINDERS_CRON_SECRET')
  const provided = req.headers.get('x-cron-secret') ?? ''
  if (!cronSecret || !timingSafeEqual(provided, cronSecret)) {
    return json({ error: 'unauthorized' }, 401)
  }

  const resendKey = Deno.env.get('RESEND_API_KEY')
  const fromEmail = Deno.env.get('REMINDER_FROM_EMAIL')
  const appUrl = Deno.env.get('APP_URL') ?? ''
  if (!resendKey || !fromEmail) return json({ error: 'email_not_configured' }, 500)

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  )

  const now = Date.now()
  const startOfToday = new Date(new Date(now).toISOString().slice(0, 10)).getTime()
  const windowEnd = new Date(now + (MAX_WINDOW_DAYS + 1) * DAY_MS).toISOString()

  const { data: documents, error: docError } = await admin
    .from('documents')
    .select('id, user_id, title, category, expires_at')
    .not('expires_at', 'is', null)
    .gte('expires_at', new Date(startOfToday).toISOString())
    .lte('expires_at', windowEnd)
  if (docError) return json({ error: 'query_failed' }, 500)
  if (!documents?.length) return json({ sent: 0, users: 0 })

  const userIds = [...new Set(documents.map((d) => d.user_id))]

  const { data: prefs } = await admin
    .from('notification_preferences')
    .select('user_id, reminders_enabled, remind_days')
    .in('user_id', userIds)
  const prefByUser = new Map((prefs as PreferenceRow[] | null ?? []).map((p) => [p.user_id, p]))

  const { data: sentRows } = await admin
    .from('reminder_log')
    .select('document_id, days_before, expires_at')
    .in('document_id', documents.map((d) => d.id))
  const sent = new Set(
    (sentRows ?? []).map(
      (r) => `${r.document_id}|${r.days_before}|${new Date(r.expires_at).getTime()}`,
    ),
  )

  const dueByUser = new Map<string, Due[]>()
  for (const document of documents as DocumentRow[]) {
    const pref = prefByUser.get(document.user_id)
    if (pref && !pref.reminders_enabled) continue
    const thresholds = pref?.remind_days?.length ? pref.remind_days : DEFAULT_DAYS

    const daysLeft = Math.ceil((new Date(document.expires_at).getTime() - now) / DAY_MS)
    const threshold = dueThreshold(daysLeft, thresholds)
    if (threshold === null) continue
    if (sent.has(`${document.id}|${threshold}|${new Date(document.expires_at).getTime()}`)) continue

    const list = dueByUser.get(document.user_id) ?? []
    list.push({ document, daysLeft, threshold })
    dueByUser.set(document.user_id, list)
  }

  let sentCount = 0
  const failures: string[] = []

  for (const [userId, items] of dueByUser) {
    const { data: userData } = await admin.auth.admin.getUserById(userId)
    const email = userData?.user?.email
    if (!email) continue

    items.sort((a, b) => a.daysLeft - b.daysLeft)
    const rows = items
      .map(
        ({ document, daysLeft }) =>
          `<tr><td style="padding:8px 12px;border-bottom:1px solid #e5e7eb"><strong>${escapeHtml(document.title)}</strong><br><span style="color:#6b7280;font-size:13px">${escapeHtml(document.category)}</span></td>` +
          `<td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;white-space:nowrap">${describe(daysLeft)}<br><span style="color:#6b7280;font-size:13px">${new Date(document.expires_at).toUTCString().slice(0, 16)}</span></td></tr>`,
      )
      .join('')
    const link = appUrl
      ? `<p><a href="${escapeHtml(appUrl)}/documents" style="color:#4f46e5">Open your vault</a></p>`
      : ''
    const subject =
      items.length === 1
        ? `Reminder: ${items[0].document.title} ${describe(items[0].daysLeft)}`
        : `Reminder: ${items.length} documents expire soon`

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: fromEmail,
        to: [email],
        subject,
        html:
          `<div style="font-family:system-ui,sans-serif;color:#111827;max-width:560px">` +
          `<h2 style="margin:0 0 12px">Documents expiring soon</h2>` +
          `<p>These documents in your DocNest vault need attention:</p>` +
          `<table style="border-collapse:collapse;width:100%">${rows}</table>${link}` +
          `<p style="color:#6b7280;font-size:12px">You can change reminder settings in DocNest → Settings → Notifications.</p></div>`,
      }),
    })

    if (!response.ok) {
      failures.push(userId)
      continue
    }

    const { error: logError } = await admin.from('reminder_log').upsert(
      items.map(({ document, threshold }) => ({
        document_id: document.id,
        user_id: userId,
        days_before: threshold,
        expires_at: document.expires_at,
      })),
      { onConflict: 'document_id,days_before,expires_at', ignoreDuplicates: true },
    )
    if (logError) failures.push(userId)
    sentCount += items.length
  }

  return json({ sent: sentCount, users: dueByUser.size, failed: failures.length })
})
