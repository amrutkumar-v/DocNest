import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { INSURANCE_PAGES, makePdf } from '../fixtures/files'
import { addDocument, closeSql, createUser, FUNCTIONS_URL, inTransaction, isoInDays, removeUser, sql, type TestUser } from './helpers'

const ALL = ['documents:read', 'documents:content', 'documents:write', 'documents:organize', 'reminders:read', 'reminders:write']

describe('JARVIS API', () => {
  let owner: TestUser
  let other: TestUser
  let full: string
  let doc: Record<string, any>
  let foreign: Record<string, any>

  const mint = async (user: TestUser, scopes: string[]) => {
    const { data, error } = await user.client.rpc('create_api_token', { p_name: 'JARVIS', p_scopes: scopes, p_expires_at: isoInDays(30) })
    if (error) throw error
    return data as { id: string; token: string }
  }
  const api = async (token: string | null, path: string, init: RequestInit = {}) => {
    const response = await fetch(`${FUNCTIONS_URL}/jarvis-api/v1${path}`, { ...init, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...init.headers } })
    return { status: response.status, body: (await response.json()) as any }
  }
  const send = (token: string, method: string, path: string, body: unknown) => api(token, path, { method, body: JSON.stringify(body) })

  beforeAll(async () => {
    ;[owner, other] = await Promise.all([createUser('jarvis'), createUser('stranger')])
    full = (await mint(owner, ALL)).token
    doc = await addDocument(owner, { title: 'Car insurance', row: { category: 'Insurance', expires_at: isoInDays(12), tags: ['car'] } })
    const pages = INSURANCE_PAGES.map((lines, i) => ({ n: i + 1, text: lines.join('\n') }))
    await owner.client.from('document_contents').insert({ document_id: doc.id, source: 'embedded', page_count: 2, pages })
    foreign = await addDocument(other, { title: 'Car insurance of a stranger', row: { expires_at: isoInDays(5) } })
  })
  afterAll(async () => { await Promise.all([removeUser(owner), removeUser(other)]); await closeSql() })

  it('needs a valid, live token', async () => {
    expect((await api(null, '/me')).status).toBe(401)
    expect((await api(`dn_${'0'.repeat(64)}`, '/me')).status).toBe(401)
    const temporary = await mint(owner, ['documents:read'])
    expect((await api(temporary.token, '/me')).status).toBe(200)
    await owner.client.rpc('revoke_api_token', { p_token_id: temporary.id })
    expect((await api(temporary.token, '/me')).status).toBe(401)
    const old = await mint(owner, ['documents:read'])
    await sql(`update public.api_tokens set expires_at = now() - interval '1 second' where id = $1`, [old.id])
    expect((await api(old.token, '/documents')).status).toBe(401)
  })

  it('sees only the owner’s documents', async () => {
    const found = await api(full, '/documents?q=car')
    expect(found.body.documents.map((d: any) => d.id)).toEqual([doc.id])
    expect(JSON.stringify(found.body)).not.toMatch(/storage_path|content_hash/)
    expect((await api(full, `/documents/${foreign.id}`)).status).toBe(404)
    expect((await api(full, `/documents/${foreign.id}/summary`)).status).toBe(404)
    expect((await send(full, 'PATCH', `/documents/${foreign.id}`, { title: 'stolen' })).status).toBe(404)
    expect((await send(full, 'POST', '/reminders', { title: 'x', date: '2031-01-01', document_id: foreign.id })).status).toBe(422)
    expect((await api(full, '/expiring?days=30')).body.documents.map((d: any) => d.id)).toEqual([doc.id])
  })

  it('quotes contents only to a token that may read them', async () => {
    const finder = (await mint(owner, ['documents:read'])).token
    const [allowed, limited] = await Promise.all([api(full, '/documents?q=deductible'), api(finder, '/documents?q=deductible')])
    expect(allowed.body.documents[0]).toMatchObject({ id: doc.id, snippet_page: 2, snippet: expect.stringContaining('$ 250') })
    expect(limited.body.documents[0].id).toBe(doc.id)
    expect(JSON.stringify(limited.body)).not.toMatch(/snippet|250/)
  })

  it('runs under the owner’s RLS identity, not the service role', async () => {
    // After the call, the same transaction is still whoever the function became.
    const { before, after } = await inTransaction(async (query) => {
      await query('set local role service_role')
      const [service] = await query('select count(distinct user_id)::int as owners from public.documents where user_id = any($1)', [[owner.id, other.id]])
      await query(`select public.jarvis_call($1, 'search')`, [full])
      const [identity] = await query('select current_user::text as role, auth.uid()::text as uid, (select array_agg(distinct user_id::text) from public.documents) as owners')
      return { before: service, after: identity }
    })
    expect(before).toEqual({ owners: 2 })
    expect(after).toEqual({ role: 'authenticated', uid: owner.id, owners: [owner.id] })
  })

  it('enforces each scope', async () => {
    const { token } = await mint(owner, ['documents:read'])
    expect((await api(token, '/documents')).status).toBe(200)
    const denied = await Promise.all([
      api(token, `/documents/${doc.id}/summary`), send(token, 'PATCH', `/documents/${doc.id}`, { title: 'x' }),
      send(token, 'POST', '/folders', { name: 'x' }), send(token, 'POST', '/reminders', { title: 'x', date: '2031-01-01' }),
      api(token, '/reminders'), api(token, '/documents', { method: 'POST', body: new FormData() }),
    ])
    expect(denied.map((r) => [r.status, r.body.error.code])).toEqual(Array(6).fill([403, 'scope_missing']))
    expect((await owner.client.rpc('create_api_token', { p_name: 'x', p_scopes: ['admin'], p_expires_at: isoInDays(1) })).error?.code).toBe('23514')
  })

  it('has no way to delete, share or download', async () => {
    for (const [method, path] of [['DELETE', `/documents/${doc.id}`], ['GET', `/documents/${doc.id}/file`], ['POST', `/documents/${doc.id}/share`]]) {
      expect((await api(full, path, { method })).status, `${method} ${path}`).toBe(404)
    }
  })

  it('understands plain-language questions about dates and types', async () => {
    const { body } = await api(full, `/documents?q=${encodeURIComponent('insurance expiring soon')}`)
    expect(body.documents.map((d: any) => d.id)).toEqual([doc.id])
    expect(body.understood.length).toBeGreaterThan(0)
    expect((await api(full, `/documents?q=${encodeURIComponent('expired documents')}`)).body.documents).toEqual([])
  })

  it('quotes its summary from the document and says when there is no text', async () => {
    const { body } = await api(full, `/documents/${doc.id}/summary`)
    const text = INSURANCE_PAGES.flat().join(' ')
    expect(body.summary.length).toBeGreaterThan(0)
    for (const point of body.summary) expect(text).toContain(point.text.replace(/\s+/g, ' '))
    expect(body.dates.map((d: any) => d.iso ?? d.date)).toContain('2027-03-31')
    const unread = await addDocument(owner, { title: 'Unread' })
    expect((await api(full, `/documents/${unread.id}/summary`)).body.error.code).toBe('text_not_ready')
  })

  it('uploads into the owner’s folder, checking the real type', async () => {
    const form = (name: string, bytes: Uint8Array<ArrayBuffer>, type = 'application/pdf') => {
      const data = new FormData()
      data.set('file', new File([bytes], name, { type }))
      data.set('tags', 'Bills, 2031')
      return data
    }
    const ok = await api(full, '/documents', { method: 'POST', body: form('../../evil name.pdf', makePdf([['Bill']])) })
    expect(ok.status).toBe(201)
    const row = (await owner.client.from('documents').select('*').eq('id', ok.body.id).single()).data!
    expect(row.storage_path.startsWith(`${owner.id}/${row.id}/`)).toBe(true)
    expect(row.storage_path).not.toContain('..')
    expect(row.tags).toEqual(['bills', '2031'])
    const fake = await api(full, '/documents', { method: 'POST', body: form('invoice.pdf', new TextEncoder().encode('MZ\u0000 program') as Uint8Array<ArrayBuffer>) })
    expect([fake.status, fake.body.error.code]).toEqual([415, 'unsupported_type'])
    const log = await owner.client.from('activity_log').select('actor').eq('document_id', row.id)
    expect(log.data).toEqual([{ actor: 'jarvis' }])
  })

  it('organizes and creates folders and reminders, and reports typos', async () => {
    const folder = await send(full, 'POST', '/folders', { name: 'Car' })
    expect(folder.status).toBe(201)
    const moved = await send(full, 'PATCH', `/documents/${doc.id}`, { folder_id: folder.body.id, is_favorite: true })
    expect(moved.body).toMatchObject({ folder_id: folder.body.id, is_favorite: true, title: 'Car insurance' })
    expect((await send(full, 'PATCH', `/documents/${doc.id}`, { user_id: other.id })).body.error.code).toBe('unknown_field')
    const reminder = await send(full, 'POST', '/reminders', { title: 'Renew cover', date: '2031-03-01', lead_days: [7, 1], timezone: 'Asia/Kolkata', document_id: doc.id })
    expect(reminder.status).toBe(201)
    expect((await api(full, '/reminders')).body.reminders.map((r: any) => r.title)).toEqual(['Renew cover'])
    expect((await send(full, 'POST', '/reminders', { title: 'Bad', date: 'someday' })).status).toBe(422)
    expect((await send(full, 'POST', '/reminders', { title: 'No date' })).status).toBe(422)
  })

  it('limits each token to 120 requests a minute', async () => {
    const { id, token } = await mint(owner, ['documents:read'])
    await sql(`update private.rate_limits set hits = 119 where key = $1`, [`token:${id}`])
    await api(token, '/me')
    await sql(`update private.rate_limits set hits = 120 where key = $1`, [`token:${id}`])
    expect((await api(token, '/me')).status).toBe(429)
  })
})
