import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { makePdf } from '../fixtures/files'
import { addDocument, closeSql, createUser, FUNCTIONS_URL, isoInDays, removeUser, sql, type TestUser } from './helpers'

const call = (body: unknown) => fetch(`${FUNCTIONS_URL}/share`, { method: 'POST', headers: { 'cf-connecting-ip': '192.0.2.10', 'x-forwarded-for': crypto.randomUUID() }, body: JSON.stringify(body) })
const status = async (body: unknown) => {
  const response = await call(body)
  return [response.status, ((await response.json()) as { status: string }).status]
}

describe('secure sharing', () => {
  let user: TestUser
  let doc: Record<string, any>
  const bytes = makePdf([['Shared synthetic page']])

  beforeAll(async () => {
    user = await createUser('share')
    doc = await addDocument(user, { title: 'Shared file', bytes })
  })
  afterAll(async () => { await removeUser(user); await closeSql() })
  beforeEach(() => sql(`delete from private.rate_limits where key like 'share:%'`))

  const share = async (options: object = {}) => {
    const { data, error } = await user.client.rpc('create_share', { p_document_id: doc.id, p_expires_at: isoInDays(1), ...options })
    if (error) throw error
    return data as { id: string; token: string }
  }

  it('streams the file without an account and never reveals the storage path', async () => {
    const { token } = await share()
    const check = await (await call({ token, action: 'check' })).json()
    expect(check).toMatchObject({ status: 'ok', title: 'Shared file', allow_download: true })
    expect(JSON.stringify(check)).not.toContain(user.id)
    const opened = await call({ token, action: 'open' })
    expect(opened.status).toBe(200)
    expect(opened.headers.get('content-type')).toBe('application/pdf')
    expect(opened.headers.get('cache-control')).toBe('no-store')
    expect(decodeURIComponent(opened.headers.get('x-document')!)).not.toContain(user.id)
    expect(Buffer.from(await opened.arrayBuffer()).equals(Buffer.from(bytes))).toBe(true)
  })

  it('stops on the next request after revocation', async () => {
    const { id, token } = await share()
    expect((await call({ token, action: 'open' })).status).toBe(200)
    await user.client.rpc('revoke_share', { p_share_id: id })
    expect(await status({ token, action: 'open' })).toEqual([404, 'unavailable'])
    expect(await status({ token, action: 'check' })).toEqual([404, 'unavailable'])
  })

  it('expires, limits views under a race, and looks the same as a wrong link', async () => {
    const expired = await share()
    await sql(`update public.document_shares set expires_at = now() - interval '1 second' where id = $1`, [expired.id])
    expect(await status({ token: expired.token, action: 'open' })).toEqual([404, 'unavailable'])
    const limited = await share({ p_max_views: 2 })
    const results = await Promise.all(Array.from({ length: 5 }, () => call({ token: limited.token, action: 'open' })))
    expect(results.filter((r) => r.status === 200)).toHaveLength(2)
    expect(await status({ token: 'f'.repeat(64), action: 'open' })).toEqual([404, 'unavailable'])
    expect(await status({ token: "' or 1=1", action: 'open' })).toEqual([404, 'unavailable'])
  })

  it('asks for the passcode before saying anything, and locks after ten wrong tries', async () => {
    const { id, token } = await share({ p_passcode: 'orchid-7' })
    const asked = await call({ token, action: 'check' })
    expect(await asked.json()).toEqual({ status: 'passcode_required' })
    expect(await status({ token, passcode: 'nope', action: 'open' })).toEqual([401, 'passcode_wrong'])
    expect((await call({ token, passcode: 'orchid-7', action: 'open' })).status).toBe(200)
    for (let i = 0; i < 10; i++) await call({ token, passcode: `guess-${i}`, action: 'open' })
    expect(await status({ token, passcode: 'orchid-7', action: 'open' })).toEqual([404, 'unavailable'])
    expect((await user.client.from('document_shares').select('revoked_at').eq('id', id).single()).data!.revoked_at).not.toBeNull()
    expect((await user.client.from('activity_log').select('action').eq('action', 'share.locked')).data).toHaveLength(1)
  })

  it('closes when the document is binned, and stays closed after restore', async () => {
    const { token } = await share()
    await user.client.from('documents').update({ deleted_at: new Date().toISOString() }).eq('id', doc.id)
    expect(await status({ token, action: 'open' })).toEqual([404, 'unavailable'])
    await user.client.from('documents').update({ deleted_at: null }).eq('id', doc.id)
    expect(await status({ token, action: 'open' })).toEqual([404, 'unavailable'])
  })

  it('refuses to pass on a file that lies about its type', async () => {
    const fake = await addDocument(user, { title: 'Fake', bytes: new TextEncoder().encode('<html><script>alert(1)</script></html>') as Uint8Array<ArrayBuffer> })
    const { data } = await user.client.rpc('create_share', { p_document_id: fake.id, p_expires_at: isoInDays(1) })
    expect((await call({ token: data.token, action: 'open' })).status).toBe(404)
  })

  it('validates options and limits request rate', async () => {
    const make = (options: object) => user.client.rpc('create_share', { p_document_id: doc.id, p_expires_at: isoInDays(1), ...options })
    expect((await make({ p_expires_at: isoInDays(-1) })).error?.message).toBe('invalid_expiry')
    expect((await make({ p_expires_at: isoInDays(800) })).error?.message).toBe('invalid_expiry')
    expect((await make({ p_passcode: '12' })).error?.message).toBe('invalid_passcode')
    const codes: number[] = []
    for (let i = 0; i < 7; i++) codes.push(...(await Promise.all(Array.from({ length: 10 }, () => call({ token: 'e'.repeat(64) })))).map((r) => r.status))
    expect(codes.filter((code) => code === 404)).toHaveLength(60)
    expect(codes.filter((code) => code === 429)).toHaveLength(10)
  })
})
