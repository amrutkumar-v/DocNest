// Supabase Edge Function: sends queued reminder emails.
//
// Which reminders are due is decided in Postgres (`private.generate_notifications`,
// run by pg_cron). This function only drains the outbox: it claims one digest per
// user, sends it through Resend, and reports the result. Failed digests are retried
// with growing delays; the batch id doubles as the idempotency key, so a retry after
// a crash cannot reach the user twice.
//
// Required secrets (supabase secrets set ...):
//   REMINDERS_CRON_SECRET  shared secret expected in the `x-cron-secret` header
//   RESEND_API_KEY         API key for https://resend.com
//   REMINDER_FROM_EMAIL    verified sender, e.g. "DocNest <reminders@yourdomain.com>"
//   APP_URL                public URL of the deployed app, used in the email link
// Optional:
//   EMAIL_API_URL          Resend-compatible endpoint (used by the local tests)

import { createClient } from 'npm:@supabase/supabase-js@2'

import { json, timingSafeEqual } from '../_shared/http.ts'

type Item = { title: string; body: string | null; type: string; document_id: string | null }
type Batch = { batch_id: string; email: string; items: Item[] }

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function render(items: Item[], appUrl: string): { subject: string; html: string; text: string } {
  const rows = items
    .map((item) => `<tr><td style="padding:10px 12px;border-bottom:1px solid #e5e7eb"><strong>${escapeHtml(item.title)}</strong><br><span style="color:#6b7280;font-size:13px">${escapeHtml(item.body ?? '')}</span></td></tr>`)
    .join('')
  const link = appUrl ? `<p><a href="${escapeHtml(appUrl)}/reminders" style="color:#2f4ac4">Open DocNest</a></p>` : ''
  // Header injection is impossible in JSON, but line breaks would look broken.
  const first = items[0].title.replace(/\s+/g, ' ').slice(0, 120)
  return {
    subject: items.length === 1 ? `Reminder: ${first}` : `${items.length} DocNest reminders`,
    html:
      `<div style="font-family:system-ui,sans-serif;color:#111827;max-width:560px"><h2 style="margin:0 0 12px">Your reminders</h2>` +
      `<table style="border-collapse:collapse;width:100%">${rows}</table>${link}` +
      `<p style="color:#6b7280;font-size:12px">Change or stop these emails in DocNest → Settings → Notifications.</p></div>`,
    text: items.map((item) => `${item.title}\n${item.body ?? ''}`).join('\n\n') + (appUrl ? `\n\n${appUrl}/reminders` : ''),
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  const cronSecret = Deno.env.get('REMINDERS_CRON_SECRET')
  if (!cronSecret || !timingSafeEqual(req.headers.get('x-cron-secret') ?? '', cronSecret)) {
    return json({ error: 'unauthorized' }, 401)
  }

  const apiKey = Deno.env.get('RESEND_API_KEY')
  const from = Deno.env.get('REMINDER_FROM_EMAIL')
  if (!apiKey || !from) return json({ error: 'email_not_configured' }, 500)
  const endpoint = Deno.env.get('EMAIL_API_URL') ?? 'https://api.resend.com/emails'
  const appUrl = (Deno.env.get('APP_URL') ?? '').replace(/\/+$/, '')

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const { data, error } = await admin.rpc('claim_email_batches', { p_limit: 50 })
  if (error) return json({ error: 'claim_failed' }, 500)

  let sent = 0
  let failed = 0
  for (const batch of data as Batch[]) {
    let problem: string | null = null
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': batch.batch_id },
        body: JSON.stringify({ from, to: [batch.email], ...render(batch.items, appUrl) }),
        signal: AbortSignal.timeout(15_000),
      })
      if (!response.ok) problem = `HTTP ${response.status}`
      await response.body?.cancel()
    } catch (cause) {
      problem = cause instanceof Error ? cause.name : 'network error'
    }
    await admin.rpc('finish_email_batch', { p_batch_id: batch.batch_id, p_ok: problem === null, p_error: problem })
    if (problem) failed += 1
    else sent += 1
  }
  return json({ sent, failed })
})
