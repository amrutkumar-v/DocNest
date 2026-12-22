// Supabase Edge Function: DocNest API for a personal assistant (JARVIS).
//
// Authentication: `Authorization: Bearer dn_…`, a token the user creates and
// revokes in DocNest → Settings. Every request is executed by the `jarvis_call`
// database function, which verifies the token and its scope and then switches to
// the owner's own database identity, so RLS applies exactly as it does in the
// app. There is deliberately no way to delete, share or download through here.
//
// Reference: docs/JARVIS_API.md

import { createClient } from 'npm:@supabase/supabase-js@2'

import { detectMime, MAX_FILE_BYTES, safeFileName } from '../_shared/file-type.ts'
import { callerKey, json, sha256Hex } from '../_shared/http.ts'
import { parseQuery } from '../_shared/query-parser.ts'
import { extractDates, extractDetails, summarize, titleFromFileName, type Page } from '../_shared/text-analysis.ts'

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
})

class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function translate(error: { message: string; details?: string | null; code?: string }): ApiError {
  switch (error.message) {
    case 'token_invalid': return new ApiError(401, 'token_invalid', 'The access token is missing, expired or revoked.')
    case 'scope_missing': return new ApiError(403, 'scope_missing', `This token does not have the "${error.details}" permission.`)
    case 'rate_limited': return new ApiError(429, 'rate_limited', 'Too many requests. Wait a minute and try again.')
    case 'not_found': return new ApiError(404, 'not_found', 'No such item in this vault.')
  }
  // Constraint and cast failures are the caller's input, not our fault.
  if (/^(22|23)/.test(error.code ?? '')) return new ApiError(422, 'invalid_input', 'One of the values was not accepted.')
  return new ApiError(500, 'internal', 'Something went wrong.')
}

async function call<T = unknown>(token: string, action: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await admin.rpc('jarvis_call', { p_token: token, p_action: action, p_args: args })
  if (error) throw translate(error)
  return data as T
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'bad_request', 'Expected a JSON object.')
  return body as Record<string, unknown>
}

/** Only known fields go through, so a typo is reported rather than ignored. */
function pick(body: Record<string, unknown>, allowed: string[]): Record<string, unknown> {
  const unknown = Object.keys(body).filter((key) => !allowed.includes(key))
  if (unknown.length) throw new ApiError(422, 'unknown_field', `Unknown field: ${unknown.join(', ')}.`)
  return body
}

async function upload(req: Request, token: string): Promise<unknown> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_FILE_BYTES + 65536) {
    throw new ApiError(413, 'too_large', 'Files can be at most 50 MB.')
  }
  const account = await call<{ user_id: string; used: number; quota: number }>(token, 'authorize_upload')

  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File) || file.size === 0) throw new ApiError(400, 'file_missing', 'Send the document as the "file" part of a multipart form.')
  if (file.size > MAX_FILE_BYTES) throw new ApiError(413, 'too_large', 'Files can be at most 50 MB.')
  if (account.used + file.size > account.quota) throw new ApiError(413, 'quota_exceeded', 'There is not enough storage left.')

  const bytes = new Uint8Array(await file.arrayBuffer())
  const mime = detectMime(bytes.subarray(0, 65536), file.name, bytes.subarray(Math.max(0, bytes.length - 65536)))
  if (!mime) throw new ApiError(415, 'unsupported_type', 'Supported: PDF, PNG, JPEG, WebP, DOCX, TXT, CSV and Markdown.')

  const field = (name: string) => {
    const value = form!.get(name)
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
  }
  const id = crypto.randomUUID()
  // The path comes from the verified token, never from the request.
  const path = `${account.user_id}/${id}/${safeFileName(file.name)}`
  const { error } = await admin.storage.from('documents').upload(path, bytes, { contentType: mime, upsert: false })
  if (error) throw new ApiError(502, 'storage_failed', 'The file could not be stored. Try again.')
  try {
    return await call(token, 'create_document', {
      id, storage_path: path, file_name: safeFileName(file.name), mime_type: mime, file_size: file.size,
      content_hash: await sha256Hex(bytes),
      title: field('title') ?? titleFromFileName(file.name),
      category: field('category') ?? 'Other',
      folder_id: field('folder_id'), expires_at: field('expires_at'),
      tags: field('tags')?.split(',').map((tag) => tag.trim()).filter(Boolean) ?? [],
    })
  } catch (cause) {
    await admin.storage.from('documents').remove([path])
    throw cause
  }
}

async function summary(token: string, id: string): Promise<unknown> {
  const doc = await call<{ title: string; source: string | null; ocr_confidence: number | null; pages: Page[] }>(token, 'content', { id })
  if (!doc.pages.length) {
    throw new ApiError(409, 'text_not_ready', 'This document has not been read yet. Open it in DocNest and choose “Read document”.')
  }
  return {
    id, title: doc.title,
    method: 'extractive',
    note: 'Sentences are quoted from the document. Dates are detected automatically and should be checked.',
    source: doc.source, ocr_confidence: doc.ocr_confidence,
    summary: summarize(doc.pages, 5),
    dates: extractDates(doc.pages).slice(0, 10),
    details: extractDetails(doc.pages).slice(0, 10),
  }
}

const REMINDER_FIELDS = ['document_id', 'kind', 'title', 'notes', 'date', 'time', 'timezone', 'lead_days', 'recurrence', 'recurrence_interval']

async function route(req: Request): Promise<{ body: unknown; status?: number }> {
  const url = new URL(req.url)
  const path = url.pathname.replace(/^.*\/jarvis-api/, '').replace(/\/+$/, '') || '/'
  const token = /^Bearer\s+(dn_[0-9a-f]{64})$/i.exec(req.headers.get('authorization') ?? '')?.[1]
  if (!token) {
    // Unauthenticated guessing is limited by address; real tokens have their own limit.
    const { data: allowed } = await admin.rpc('consume_rate_limit', { p_key: `jarvis:${await callerKey(req)}`, p_limit: 30, p_window_seconds: 60 })
    if (!allowed) throw new ApiError(429, 'rate_limited', 'Too many requests.')
    throw new ApiError(401, 'token_invalid', 'Send a DocNest access token as "Authorization: Bearer dn_…".')
  }

  const query = url.searchParams
  const integer = (name: string, fallback: number) => {
    const value = Number(query.get(name) ?? fallback)
    if (!Number.isInteger(value) || value < 0) throw new ApiError(422, 'invalid_input', `"${name}" must be a whole number.`)
    return value
  }
  const key = `${req.method} ${path}`
  const id = /^\/v1\/documents\/([^/]+)(\/summary)?$/.exec(path)
  if (id && !UUID.test(id[1])) throw new ApiError(404, 'not_found', 'No such item in this vault.')

  if (key === 'GET /v1/me') return { body: await call(token, 'whoami') }
  if (key === 'GET /v1/documents') {
    const parsed = parseQuery(query.get('q') ?? '')
    const result = await call<Record<string, unknown>>(token, 'search', {
      query: parsed.text || null, category: query.get('category') ?? parsed.category, folder_id: query.get('folder_id'),
      tags: query.get('tag') ? [query.get('tag')!.toLowerCase()] : parsed.tags, favorite: parsed.favorite, file_type: parsed.fileType,
      expiry: query.get('expiry') ?? parsed.expiry, expires_from: parsed.expiresFrom, expires_to: parsed.expiresTo,
      added_from: parsed.addedFrom, added_to: parsed.addedTo, sort: parsed.text ? 'relevance' : parsed.sort,
      limit: integer('limit', 20), offset: integer('offset', 0),
    })
    return { body: { ...result, understood: parsed.understood } }
  }
  if (key === 'POST /v1/documents') return { body: await upload(req, token), status: 201 }
  if (id && req.method === 'GET') return { body: id[2] ? await summary(token, id[1]) : await call(token, 'document', { id: id[1] }) }
  if (id && !id[2] && req.method === 'PATCH') {
    const body = pick(await readJson(req), ['title', 'category', 'folder_id', 'tags', 'is_favorite', 'expires_at'])
    return { body: await call(token, 'organize', { ...body, id: id[1] }) }
  }
  if (key === 'GET /v1/expiring') {
    return { body: { documents: await call(token, 'expiring', { days: integer('days', 30), include_overdue: query.get('overdue') !== 'false' }) } }
  }
  if (key === 'GET /v1/folders') return { body: { folders: await call(token, 'folders') } }
  if (key === 'POST /v1/folders') return { body: await call(token, 'create_folder', pick(await readJson(req), ['name', 'parent_id'])), status: 201 }
  if (key === 'GET /v1/reminders') return { body: { reminders: await call(token, 'reminders') } }
  if (key === 'POST /v1/reminders') return { body: await call(token, 'create_reminder', pick(await readJson(req), REMINDER_FIELDS)), status: 201 }
  throw new ApiError(404, 'unknown_route', `There is no ${key}.`)
}

Deno.serve(async (req) => {
  try {
    const { body, status } = await route(req)
    return json(body, status)
  } catch (cause) {
    if (cause instanceof ApiError) return json({ error: { code: cause.code, message: cause.message } }, cause.status)
    console.error('jarvis-api', cause instanceof Error ? cause.name : 'unknown')
    return json({ error: { code: 'internal', message: 'Something went wrong.' } }, 500)
  }
})
