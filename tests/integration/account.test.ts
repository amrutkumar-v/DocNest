import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'

import { accessToken, addDocument, admin, ANON_KEY, API_URL, anonClient, closeSql, createUser, FUNCTIONS_URL, isoInDays, latestMail, removeUser, sql, totp } from './helpers'

const linkIn = (mail: { Text: string; HTML: string }) => /https?:\/\/[^\s"<>)]+\/verify\?[^\s"<>)]+/.exec(mail.HTML.replace(/&amp;/g, '&'))![0]
const deleteAccount = (token: string, body: unknown = { confirm: 'DELETE' }) =>
  fetch(`${FUNCTIONS_URL}/delete-account`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) })

describe('accounts and sessions', () => {
  afterAll(closeSql)

  it('needs a confirmed address and a decent password', async () => {
    const email = `new-${randomUUID().slice(0, 8)}@example.test`
    const password = `Test-${randomUUID()}`
    expect((await anonClient().auth.signUp({ email, password: 'short1' })).error?.code).toBe('weak_password')
    const created = await anonClient().auth.signUp({ email, password })
    expect(created.error).toBeNull()
    expect(created.data.session).toBeNull()
    expect((await anonClient().auth.signInWithPassword({ email, password })).error?.code).toBe('email_not_confirmed')
    const confirmed = await fetch(linkIn(await latestMail(email)), { redirect: 'manual' })
    expect(confirmed.status).toBe(303)
    expect((await anonClient().auth.signInWithPassword({ email, password })).error).toBeNull()
    await admin.auth.admin.deleteUser(created.data.user!.id)
  })

  it('does not reveal whether an address has an account', async () => {
    const user = await createUser('exists')
    const [known, unknown] = await Promise.all([user.email, `nobody-${randomUUID()}@example.test`].map((email) => anonClient().auth.resetPasswordForEmail(email)))
    expect([known.error, unknown.error]).toEqual([null, null])
    const again = await anonClient().auth.signUp({ email: user.email, password: `Test-${randomUUID()}` })
    expect(again.error).toBeNull()
    expect(again.data.user?.identities).toEqual([])
    await removeUser(user)
  })

  it('recovers an account by email and changes the password', async () => {
    const user = await createUser('forgot')
    await anonClient().auth.resetPasswordForEmail(user.email)
    const response = await fetch(linkIn(await latestMail(user.email)), { redirect: 'manual' })
    const fragment = new URLSearchParams(new URL(response.headers.get('location')!).hash.slice(1))
    const recovering = anonClient()
    await recovering.auth.setSession({ access_token: fragment.get('access_token')!, refresh_token: fragment.get('refresh_token')! })
    const password = `Test-${randomUUID()}`
    expect((await recovering.auth.updateUser({ password })).error).toBeNull()
    expect((await anonClient().auth.signInWithPassword({ email: user.email, password: user.password })).error).not.toBeNull()
    expect((await anonClient().auth.signInWithPassword({ email: user.email, password })).error).toBeNull()
    await removeUser(user)
  })

  it('locks every table, file and function until the second factor is given', async () => {
    const user = await createUser('mfa')
    const doc = await addDocument(user, { title: 'Guarded' })
    const enrolled = await user.client.auth.mfa.enroll({ factorType: 'totp' })
    expect(enrolled.error).toBeNull()
    const { id: factorId, totp: { secret } } = enrolled.data as any
    // An unfinished enrolment must not lock anyone out.
    expect((await user.client.from('documents').select('id')).data).toHaveLength(1)
    expect((await user.client.auth.mfa.challengeAndVerify({ factorId, code: totp(secret) })).error).toBeNull()
    expect((await user.client.from('documents').select('id')).data).toHaveLength(1)

    const thief = anonClient() // knows the password only
    await thief.auth.signInWithPassword({ email: user.email, password: user.password })
    for (const table of ['documents', 'folders', 'document_versions', 'document_contents', 'document_shares', 'activity_log', 'api_tokens', 'reminders', 'notifications', 'notification_preferences']) {
      expect((await thief.from(table).select('id:user_id')).data, table).toEqual([])
    }
    expect((await thief.from('folders').insert({ name: 'x' })).error?.code).toBe('42501')
    expect((await thief.storage.from('documents').download(doc.storage_path)).error).not.toBeNull()
    expect((await thief.storage.from('documents').upload(`${user.id}/x/y.pdf`, new Blob(['%PDF-'], { type: 'application/pdf' }))).error).not.toBeNull()
    expect((await thief.rpc('create_api_token', { p_name: 'x', p_scopes: ['documents:read'], p_expires_at: isoInDays(1) })).error?.message).toBe('mfa_required')
    expect((await thief.rpc('create_share', { p_document_id: doc.id, p_expires_at: isoInDays(1) })).error?.message).toBe('mfa_required')
    expect((await thief.auth.mfa.unenroll({ factorId })).error).not.toBeNull()
    const refused = await deleteAccount((await thief.auth.getSession()).data.session!.access_token)
    expect([refused.status, await refused.json()]).toEqual([403, { error: 'mfa_required' }])

    // A code cannot be used twice, so step to the next one.
    const verified = await thief.auth.mfa.challengeAndVerify({ factorId, code: totp(secret, Date.now() + 30_000) })
    expect(verified.error).toBeNull()
    expect((await thief.from('documents').select('id')).data).toHaveLength(1)
    await removeUser(user)
  })

  it('lists sessions and ends one from another device', async () => {
    const user = await createUser('sessions')
    const phone = anonClient()
    await phone.auth.signInWithPassword({ email: user.email, password: user.password })
    const { data } = await user.client.rpc('list_my_sessions')
    expect(data).toHaveLength(2)
    expect(data!.filter((s: any) => s.is_current)).toHaveLength(1)
    await user.client.rpc('revoke_my_session', { p_session_id: data!.find((s: any) => !s.is_current).id })
    expect((await phone.auth.refreshSession()).error).not.toBeNull()
    expect((await phone.auth.getUser()).error).not.toBeNull()
    await removeUser(user)
  })

  it('cuts off an ended session at once, though its access token has not expired', async () => {
    const user = await createUser('ended')
    const doc = await addDocument(user)
    const stale = await accessToken(user)
    const phone = anonClient()
    await phone.auth.signInWithPassword({ email: user.email, password: user.password })
    const headers = { apikey: ANON_KEY, authorization: `Bearer ${stale}`, 'content-type': 'application/json' }
    const read = async () => (await fetch(`${API_URL}/rest/v1/documents?select=id`, { headers })).json()
    const file = () => fetch(`${API_URL}/storage/v1/object/authenticated/documents/${doc.storage_path}`, { headers })
    expect(await read()).toHaveLength(1)
    expect((await file()).ok).toBe(true)

    await phone.auth.signOut({ scope: 'others' })

    expect(await read()).toEqual([])
    expect((await file()).ok).toBe(false)
    const rpc = await fetch(`${API_URL}/rest/v1/rpc/create_share`, { method: 'POST', headers, body: JSON.stringify({ p_document_id: doc.id, p_expires_at: isoInDays(1) }) })
    expect(rpc.ok).toBe(false)
    const upload = await fetch(`${API_URL}/storage/v1/object/documents/${user.id}/${randomUUID()}/late.pdf`, { method: 'POST', headers: { ...headers, 'content-type': 'application/pdf' }, body: '%PDF-1.4' })
    expect(upload.ok).toBe(false)
    // The session that did the ending carries on.
    expect((await phone.from('documents').select('id')).data).toHaveLength(1)
    await removeUser(user)
  })

  it('deletes an account, its files and its links, but only on purpose', async () => {
    const user = await createUser('leaving')
    const doc = await addDocument(user)
    const share = (await user.client.rpc('create_share', { p_document_id: doc.id, p_expires_at: isoInDays(1) })).data
    const token = await accessToken(user)
    expect((await deleteAccount('nonsense')).status).toBe(401)
    expect((await deleteAccount(token, {})).status).toBe(400)
    expect((await deleteAccount(token)).status).toBe(200)
    expect(await sql(`select 1 from storage.objects where name like $1`, [`${user.id}/%`])).toEqual([])
    expect(await sql('select 1 from auth.users where id = $1', [user.id])).toEqual([])
    expect((await fetch(`${FUNCTIONS_URL}/share`, { method: 'POST', headers: { 'cf-connecting-ip': '192.0.2.20' }, body: JSON.stringify({ token: share.token, action: 'open' }) })).status).toBe(404)
    expect((await user.client.auth.signInWithPassword({ email: user.email, password: user.password })).error).not.toBeNull()
  })

  it('keeps signed links short-lived', async () => {
    const user = await createUser('signed')
    const doc = await addDocument(user)
    const { data } = await user.client.storage.from('documents').createSignedUrl(doc.storage_path, 2)
    expect((await fetch(data!.signedUrl)).status).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, 3200))
    expect((await fetch(data!.signedUrl)).ok).toBe(false)
    expect((await fetch(data!.signedUrl.replace(doc.id, randomUUID()))).ok).toBe(false)
    await removeUser(user)
  })
})
