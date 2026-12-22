// Supabase Edge Function: public access to a shared document.
//
// POST { token, passcode?, action: "check" | "open" }
//   check → is a passcode needed? Reveals nothing else until it is correct.
//   open  → counts one view and streams the file itself.
//
// The file is streamed rather than handed out as a signed URL, so revoking a
// link takes effect on the very next request. The token travels in the request
// body and in the link's #fragment, which keeps it out of server access logs.

import { createClient } from 'npm:@supabase/supabase-js@2'

import { detectMime } from '../_shared/file-type.ts'
import { callerKey, CORS_HEADERS, json } from '../_shared/http.ts'

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

const reply = (body: unknown, status = 200) => json(body, status, CORS_HEADERS)

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS })
  if (req.method !== 'POST') return reply({ status: 'method_not_allowed' }, 405)

  const { data: allowed, error: limitError } = await admin.rpc('consume_rate_limit', {
    p_key: `share:${await callerKey(req)}`,
    p_limit: 60,
    p_window_seconds: 300,
  })
  // Fail closed: without the limiter, passcodes could be guessed freely.
  if (limitError) return reply({ status: 'error' }, 503)
  if (!allowed) return reply({ status: 'rate_limited' }, 429)

  let body: { token?: unknown; passcode?: unknown; action?: unknown }
  try {
    body = await req.json()
  } catch {
    return reply({ status: 'bad_request' }, 400)
  }
  if (typeof body.token !== 'string' || !/^[0-9a-f]{64}$/.test(body.token)) return reply({ status: 'unavailable' }, 404)
  const passcode = typeof body.passcode === 'string' ? body.passcode.slice(0, 72) : null
  const open = body.action === 'open'

  const { data: share, error } = await admin.rpc('resolve_share', { p_token: body.token, p_passcode: passcode, p_open: open })
  if (error) return reply({ status: 'error' }, 500)
  if (share.status === 'unavailable') return reply({ status: 'unavailable' }, 404)
  if (share.status !== 'ok') return reply({ status: share.status }, 401)

  const { storage_path: storagePath, status: _status, ...details } = share
  if (!open) return reply({ status: 'ok', ...details })

  const { data: file, error: fileError } = await admin.storage.from('documents').download(storagePath)
  if (fileError || !file) return reply({ status: 'error' }, 502)

  // Never pass on something that is not what it claims to be.
  const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer())
  const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 65536)).arrayBuffer())
  const actual = detectMime(head, details.file_name, tail)
  if (!actual) return reply({ status: 'unavailable' }, 404)

  return new Response(file.stream(), {
    headers: {
      ...CORS_HEADERS,
      'content-type': actual,
      'content-length': String(file.size),
      'content-disposition': `attachment; filename="${details.file_name.replace(/[^\w.-]/g, '_')}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-document': encodeURIComponent(JSON.stringify({ ...details, mime_type: actual })),
    },
  })
})
