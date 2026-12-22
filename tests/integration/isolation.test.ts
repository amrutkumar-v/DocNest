import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { addDocument, admin, anonClient, closeSql, createUser, isoInDays, removeUser, sql, type TestUser } from './helpers'

/** Everything Alice owns must be invisible and untouchable to Bob and to visitors. */
describe('cross-account isolation', () => {
  let alice: TestUser
  let bob: TestUser
  let doc: Record<string, any>
  let folderId: string
  let shareId: string
  let reminderId: string

  beforeAll(async () => {
    ;[alice, bob] = await Promise.all([createUser('alice'), createUser('bob')])
    const folder = await alice.client.from('folders').insert({ name: 'Private' }).select().single()
    folderId = folder.data!.id
    doc = await addDocument(alice, { title: 'Alice secret', row: { folder_id: folderId } })
    await alice.client.from('document_contents').insert({ document_id: doc.id, source: 'embedded', page_count: 1, pages: [{ n: 1, text: 'top secret passage' }] })
    shareId = (await alice.client.rpc('create_share', { p_document_id: doc.id, p_expires_at: isoInDays(1) })).data.id
    reminderId = (await alice.client.from('reminders').insert({ title: 'Mine', anchor_date: '2030-01-01', document_id: doc.id }).select().single()).data!.id
    await alice.client.rpc('create_api_token', { p_name: 'JARVIS', p_scopes: ['documents:read'], p_expires_at: isoInDays(1) })
    await alice.client.from('notification_preferences').upsert({ reminders_enabled: true, remind_days: [7] })
    await sql(`insert into public.notifications (user_id, type, title, dedupe_key) values ($1, 'reminder', 'x', 'iso-test')`, [alice.id])
  })
  afterAll(async () => {
    await Promise.all([removeUser(alice), removeUser(bob)])
    await closeSql()
  })

  const tables = ['documents', 'folders', 'document_versions', 'document_contents', 'activity_log', 'notification_preferences', 'reminders', 'notifications']

  it.each(tables)('%s: the owner sees rows, nobody else does', async (table) => {
    const own = await alice.client.from(table).select('*')
    expect(own.error).toBeNull()
    expect(own.data!.length).toBeGreaterThan(0)
    const other = await bob.client.from(table).select('*')
    expect(other.data!.filter((row) => row.user_id === alice.id)).toEqual([])
    const visitor = await anonClient().from(table).select('*')
    expect(visitor.error?.code).toBe('42501')
  })

  it.each(['document_shares', 'api_tokens'])('%s: metadata is owner-only and hashes are unreadable', async (table) => {
    expect((await alice.client.from(table).select('id')).data).toHaveLength(1)
    expect((await bob.client.from(table).select('id')).data).toEqual([])
    expect((await alice.client.from(table).select('token_hash')).error?.code).toBe('42501')
    expect((await anonClient().from(table).select('id')).error?.code).toBe('42501')
  })

  it('blocks writes to another account', async () => {
    expect((await bob.client.from('documents').update({ title: 'hacked' }).eq('id', doc.id).select()).data).toEqual([])
    expect((await bob.client.from('documents').delete().eq('id', doc.id).select()).data).toEqual([])
    expect((await bob.client.from('folders').update({ name: 'hacked' }).eq('id', folderId).select()).data).toEqual([])
    expect((await bob.client.from('reminders').delete().eq('id', reminderId).select()).data).toEqual([])
    expect((await bob.client.from('folders').insert({ name: 'x', user_id: alice.id })).error?.code).toBe('42501')
    expect((await bob.client.from('document_contents').upsert({ document_id: doc.id, user_id: bob.id, source: 'none' })).error).not.toBeNull()
    expect((await alice.client.from('documents').select('title').eq('id', doc.id).single()).data!.title).toBe('Alice secret')
  })

  it('blocks attaching to another account through foreign keys', async () => {
    const mine = await addDocument(bob)
    expect((await bob.client.from('documents').update({ folder_id: folderId }).eq('id', mine.id)).error?.code).toBe('23503')
    expect((await bob.client.from('folders').insert({ name: 'nested', parent_id: folderId })).error).not.toBeNull()
    expect((await bob.client.from('reminders').insert({ title: 'x', anchor_date: '2030-01-01', document_id: doc.id })).error?.code).toBe('23503')
  })

  it('cannot claim another account’s file with a forged path', async () => {
    const base = { title: 'x', file_name: 'x.pdf', mime_type: 'application/pdf', file_size: 1, category: 'Other' }
    expect((await bob.client.from('documents').insert({ ...base, storage_path: doc.storage_path })).error).not.toBeNull()
    expect((await bob.client.from('documents').insert({ ...base, storage_path: `${bob.id}/${randomUUID()}/none.pdf` })).error?.message).toBe('file_missing')
    expect((await bob.client.from('documents').update({ storage_path: doc.storage_path }).eq('id', doc.id)).error?.code).toBe('42501')
  })

  it('keeps storage objects private', async () => {
    const files = bob.client.storage.from('documents')
    expect((await files.download(doc.storage_path)).error).not.toBeNull()
    expect((await files.createSignedUrl(doc.storage_path, 60)).error).not.toBeNull()
    expect((await files.list(alice.id)).data).toEqual([])
    await files.remove([doc.storage_path])
    expect((await files.upload(`${alice.id}/${doc.id}/evil.pdf`, new Blob(['x'], { type: 'application/pdf' }))).error).not.toBeNull()
    expect((await files.copy(doc.storage_path, `${bob.id}/x/stolen.pdf`)).error).not.toBeNull()
    expect((await anonClient().storage.from('documents').download(doc.storage_path)).error).not.toBeNull()
    const publicUrl = anonClient().storage.from('documents').getPublicUrl(doc.storage_path).data.publicUrl
    expect((await fetch(publicUrl)).ok).toBe(false)
    expect((await alice.client.storage.from('documents').download(doc.storage_path)).error).toBeNull()
  })

  it('scopes every RPC to the caller', async () => {
    expect((await bob.client.rpc('search_documents', { p_query: 'secret' })).data).toEqual([])
    expect((await bob.client.rpc('find_similar_documents', { p_document_id: doc.id })).data).toEqual([])
    expect((await bob.client.rpc('create_share', { p_document_id: doc.id, p_expires_at: isoInDays(1) })).error?.message).toBe('document_not_found')
    expect((await bob.client.rpc('restore_document_version', { p_document_id: doc.id, p_version: 1 })).error?.message).toBe('document_not_found')
    expect((await bob.client.rpc('complete_reminder', { p_reminder_id: reminderId })).error?.message).toBe('reminder_not_found')
    await bob.client.rpc('revoke_share', { p_share_id: shareId })
    expect((await alice.client.from('document_shares').select('revoked_at').single()).data!.revoked_at).toBeNull()
  })

  it.each(['resolve_share', 'jarvis_call', 'consume_rate_limit', 'claim_email_batches', 'finish_email_batch'])(
    'refuses %s to signed-in users and visitors', async (name) => {
      const args: Record<string, object> = {
        resolve_share: { p_token: 'x' }, jarvis_call: { p_token: 'x', p_action: 'whoami' },
        consume_rate_limit: { p_key: 'x', p_limit: 1, p_window_seconds: 1 }, claim_email_batches: {},
        finish_email_batch: { p_batch_id: randomUUID(), p_ok: true },
      }
      expect((await bob.client.rpc(name, args[name])).error?.code).toBe('42501')
      expect((await anonClient().rpc(name, args[name])).error?.code).toBe('42501')
    })

  it('does not let users write the activity log, versions or notifications', async () => {
    expect((await bob.client.from('activity_log').insert({ action: 'fake' })).error?.code).toBe('42501')
    expect((await bob.client.from('document_versions').delete().eq('user_id', bob.id)).error?.code).toBe('42501')
    expect((await bob.client.from('notifications').insert({ title: 'x' })).error?.code).toBe('42501')
    expect((await bob.client.rpc('log_account_event', { p_action: 'anything' })).error?.message).toBe('unknown_action')
  })

  it('has RLS on every exposed table, a user filter on every policy, and no dangerous grants', async () => {
    expect(await sql(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`)).toEqual([])
    expect(await sql(`select tablename, policyname from pg_policies where schemaname = 'public' and permissive = 'PERMISSIVE'
      and coalesce(qual, '') || coalesce(with_check, '') not like '%auth.uid()%'`)).toEqual([])
    expect(await sql(`select table_name, privilege_type from information_schema.role_table_grants where table_schema = 'public'
      and (grantee = 'anon' or (grantee = 'authenticated' and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')))`)).toEqual([])
    // Definer functions must pin their search path.
    expect(await sql(`select proname from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace)
      and prosecdef and not coalesce(proconfig::text, '') like '%search_path%'`)).toEqual([])
    expect(await sql(`select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and has_function_privilege('anon', p.oid, 'execute')
      and p.prorettype <> 'trigger'::regtype`)).toEqual([])
  })

  it('leaves no trace of a deleted account', async () => {
    const temp = await createUser('temp')
    await addDocument(temp)
    await temp.client.from('folders').insert({ name: 'f' })
    expect((await admin.auth.admin.deleteUser(temp.id)).error).toBeNull()
    for (const table of tables) {
      expect(await sql(`select 1 from public.${table} where user_id = $1`, [temp.id]), table).toEqual([])
    }
  })
})
