import { createHmac, randomUUID } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import pg from 'pg'

import { makePdf } from '../fixtures/files'

const env = (name: string) => {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is missing. Run "npm run db:env" with the local stack running.`)
  return value
}

export const API_URL = env('VITE_SUPABASE_URL')
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(API_URL)) throw new Error('Integration tests only run against a local stack.')
export const ANON_KEY = env('VITE_SUPABASE_ANON_KEY')
export const MAILPIT_URL = env('TEST_MAILPIT_URL')
export const FUNCTIONS_URL = `${API_URL}/functions/v1`

const options = { auth: { persistSession: false, autoRefreshToken: false } }
export const anonClient = () => createClient(API_URL, ANON_KEY, options)
export const admin = createClient(API_URL, env('TEST_SERVICE_ROLE_KEY'), options)

export type TestUser = { id: string; email: string; password: string; client: SupabaseClient }

export async function createUser(name = 'user'): Promise<TestUser> {
  const email = `${name}-${randomUUID().slice(0, 8)}@example.test`
  const password = `Test-${randomUUID()}`
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (error) throw error
  const client = anonClient()
  const signedIn = await client.auth.signInWithPassword({ email, password })
  if (signedIn.error) throw signedIn.error
  return { id: data.user.id, email, password, client }
}

export const removeUser = (user: TestUser) => admin.auth.admin.deleteUser(user.id)

export async function accessToken(user: TestUser): Promise<string> {
  const { data } = await user.client.auth.getSession()
  return data.session!.access_token
}

type DocumentOptions = { title?: string; lines?: string[][]; bytes?: Uint8Array<ArrayBuffer>; fileName?: string; mime?: string; row?: Record<string, unknown> }

export async function addDocument(user: TestUser, options: DocumentOptions = {}) {
  const id = randomUUID()
  const fileName = options.fileName ?? 'sample.pdf'
  const path = `${user.id}/${id}/${fileName}`
  const bytes = options.bytes ?? makePdf(options.lines ?? [[options.title ?? 'Sample']])
  const mime = options.mime ?? 'application/pdf'
  const upload = await user.client.storage.from('documents').upload(path, new Blob([bytes], { type: mime }), { contentType: mime })
  if (upload.error) throw upload.error
  const { data, error } = await user.client
    .from('documents')
    .insert({ id, title: options.title ?? 'Sample', file_name: fileName, storage_path: path, mime_type: mime, file_size: 1, category: 'Other', ...options.row })
    .select()
    .single()
  if (error) throw error
  return data
}

let pool: pg.Pool | undefined
/** Direct SQL as the database owner, for scheduler time travel and setup. */
export async function sql<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values: unknown[] = []): Promise<T[]> {
  pool ??= new pg.Pool({ connectionString: env('TEST_DB_URL'), max: 3 })
  return (await pool.query<T>(text, values)).rows
}
/** Runs statements on one connection and always rolls back. */
export async function inTransaction<T>(body: (query: (text: string, values?: unknown[]) => Promise<any[]>) => Promise<T>): Promise<T> {
  pool ??= new pg.Pool({ connectionString: env('TEST_DB_URL'), max: 3 })
  const client = await pool.connect()
  try {
    await client.query('begin')
    return await body(async (text, values) => (await client.query(text, values)).rows)
  } finally {
    await client.query('rollback')
    client.release()
  }
}
export async function closeSql() {
  await pool?.end()
  pool = undefined
}

export const isoInDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

/** Six-digit code for a TOTP secret (RFC 6238), as an authenticator app would show. */
export function totp(secret: string, at = Date.now()): string {
  const bits = [...secret.replace(/=+$/, '')].map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)))
  const mac = createHmac('sha1', key).update(counter).digest()
  const offset = mac[19] & 15
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** Newest message for an address, from the local mail catcher. */
export async function latestMail(to: string): Promise<{ Subject: string; Text: string; HTML: string }> {
  for (let i = 0; i < 40; i++) {
    const found = await (await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}&limit=1`)).json()
    if (found.messages?.[0]) return (await fetch(`${MAILPIT_URL}/api/v1/message/${found.messages[0].ID}`)).json()
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`No mail for ${to}`)
}
