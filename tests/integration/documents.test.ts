import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as tus from 'tus-js-client'

import { textSignature } from '@shared/text-analysis'
import { INSURANCE_PAGES, makeLargePdf, makePdf } from '../fixtures/files'
import { accessToken, addDocument, ANON_KEY, API_URL, closeSql, createUser, isoInDays, removeUser, sql, type TestUser } from './helpers'

describe('document lifecycle', () => {
  let user: TestUser
  beforeAll(async () => { user = await createUser('docs') })
  afterAll(async () => { await removeUser(user); await closeSql() })

  const reload = async (id: string) => (await user.client.from('documents').select('*').eq('id', id).single()).data!
  const search = async (args: object) => (await user.client.rpc('search_documents', args)).data as any[]

  it('records the real size and type from storage, not the client’s claim', async () => {
    const bytes = makePdf([['Size check']])
    const doc = await addDocument(user, { title: '  Size check  ', bytes, row: { file_size: 999999, mime_type: 'image/png' } })
    expect(doc).toMatchObject({ file_size: bytes.length, mime_type: 'application/pdf', title: 'Size check', current_version: 1 })
  })

  it('normalises tags and enforces limits', async () => {
    const doc = await addDocument(user, { row: { tags: [' Car ', 'car', 'CAR', '', 'Renewal'] } })
    expect(doc.tags).toEqual(['car', 'renewal'])
    const many = Array.from({ length: 21 }, (_, i) => `t${i}`)
    expect((await user.client.from('documents').update({ tags: many }).eq('id', doc.id)).error?.message).toBe('too_many_tags')
    expect((await user.client.from('documents').update({ category: 'Nonsense' }).eq('id', doc.id)).error?.code).toBe('23514')
  })

  it('nests folders, refuses loops, and keeps documents when a folder goes', async () => {
    const add = async (name: string, parent_id: string | null = null) =>
      (await user.client.from('folders').insert({ name, parent_id }).select().single()).data!
    const top = await add('House')
    const mid = await add('Bills', top.id)
    const low = await add('2026', mid.id)
    expect((await user.client.from('folders').insert({ name: ' house ' })).error?.code).toBe('23505')
    expect((await user.client.from('folders').update({ parent_id: low.id }).eq('id', top.id)).error?.message).toBe('folder_cycle')
    const doc = await addDocument(user, { row: { folder_id: low.id } })
    expect(await search({ p_folder: low.id })).toHaveLength(1)
    await user.client.from('folders').delete().eq('id', top.id)
    expect((await reload(doc.id)).folder_id).toBeNull()
  })

  it('survives concurrent folder moves without forming a loop', async () => {
    const ids = await Promise.all(['Loop A', 'Loop B'].map(async (name) => (await user.client.from('folders').insert({ name }).select().single()).data!.id))
    const results = await Promise.all([
      user.client.from('folders').update({ parent_id: ids[1] }).eq('id', ids[0]),
      user.client.from('folders').update({ parent_id: ids[0] }).eq('id', ids[1]),
    ])
    expect(results.filter((r) => r.error)).toHaveLength(1)
  })

  it('keeps, restores and removes versions', async () => {
    const doc = await addDocument(user, { title: 'Contract' })
    await user.client.from('document_contents').insert({ document_id: doc.id, source: 'embedded', pages: [{ n: 1, text: 'old text' }] })
    const path = `${user.id}/${doc.id}/${randomUUID()}-contract.pdf`
    const bytes = makePdf([['Second version']])
    await user.client.storage.from('documents').upload(path, new Blob([bytes], { type: 'application/pdf' }))
    const args = { p_document_id: doc.id, p_storage_path: path, p_file_name: 'contract.pdf', p_note: 'Signed' }
    const [first, retry] = await Promise.all([user.client.rpc('add_document_version', args), user.client.rpc('add_document_version', args)])
    expect(first.error ?? retry.error).toBeNull()
    const versions = await user.client.from('document_versions').select('version_number, note').eq('document_id', doc.id).order('version_number')
    expect(versions.data).toEqual([{ version_number: 1, note: null }, { version_number: 2, note: 'Signed' }])
    expect(await reload(doc.id)).toMatchObject({ current_version: 2, file_size: bytes.length, storage_path: path })
    // Text read from version 1 must not answer questions about version 2.
    expect((await user.client.from('document_contents').select('*').eq('document_id', doc.id)).data).toEqual([])

    expect((await user.client.rpc('delete_document_version', { p_document_id: doc.id, p_version: 2 })).error?.message).toBe('version_in_use')
    await user.client.rpc('restore_document_version', { p_document_id: doc.id, p_version: 1 })
    expect(await reload(doc.id)).toMatchObject({ current_version: 1, storage_path: doc.storage_path })
    expect((await user.client.rpc('delete_document_version', { p_document_id: doc.id, p_version: 2 })).data).toBe(path)
  })

  it('bins, restores and deletes, closing share links on the way', async () => {
    const doc = await addDocument(user, { title: 'Trash me' })
    await user.client.rpc('create_share', { p_document_id: doc.id, p_expires_at: isoInDays(2) })
    await user.client.from('documents').update({ deleted_at: new Date().toISOString() }).eq('id', doc.id)
    expect((await search({ p_query: 'Trash me' }))).toEqual([])
    expect((await search({ p_query: 'Trash me', p_trashed: true }))).toHaveLength(1)
    await user.client.from('documents').update({ deleted_at: null }).eq('id', doc.id)
    const share = await user.client.from('document_shares').select('revoked_at').eq('document_id', doc.id).single()
    expect(share.data!.revoked_at).not.toBeNull()
    expect((await user.client.from('documents').delete().eq('id', doc.id)).error).toBeNull()
    const log = await user.client.from('activity_log').select('action').contains('detail', { title: 'Trash me' }).order('id')
    expect(log.data!.map((row) => row.action)).toEqual(['document.added', 'share.created', 'document.trashed', 'document.restored', 'document.deleted'])
  })

  it('searches inside documents and points at the page', async () => {
    const doc = await addDocument(user, { title: 'Car cover', row: { category: 'Insurance', expires_at: '2027-03-31T23:59:59Z' } })
    const pages = INSURANCE_PAGES.map((lines, i) => ({ n: i + 1, text: lines.join('\n') }))
    expect((await user.client.from('document_contents').insert({ document_id: doc.id, source: 'embedded', page_count: 2, pages })).error).toBeNull()
    const [hit] = await search({ p_query: 'deductible', p_sort: 'relevance' })
    expect(hit).toMatchObject({ id: doc.id, snippet_page: 2, has_text: true })
    expect(hit.snippet).toContain('⟦deductible⟧')
    expect(await search({ p_query: 'deduct' })).toHaveLength(1) // still typing
    expect(await search({ p_query: 'cover accident' })).toHaveLength(1) // title + page 2
    expect(await search({ p_query: 'unicorn' })).toEqual([])
    expect(await search({ p_query: `'; drop table documents; --` })).toEqual([])
    expect(await search({ p_query: '100% _' })).toEqual([])
    expect(await search({ p_category: 'Insurance', p_expires_from: '2027-03-01', p_expires_to: '2027-04-01' })).toHaveLength(1)
  })

  it('finds numbers written with dashes and slashes, the way they appear on the paper', async () => {
    const doc = await addDocument(user, { title: 'Reference numbers' })
    const pages = [{ n: 1, text: 'Policy number TEST-000-111\nIssued 01/02/2027\nAccount AB-4471' }]
    await user.client.from('document_contents').insert({ document_id: doc.id, source: 'embedded', pages })
    for (const query of ['TEST-000-111', 'test-000', '01/02/2027', 'AB-4471', 'test 000 111']) {
      const hits = await search({ p_query: query })
      expect(hits.map((h: { id: string }) => h.id), query).toContain(doc.id)
    }
    expect((await search({ p_query: 'TEST-000-999' })).map((h: { id: string }) => h.id)).not.toContain(doc.id)
  })

  it('finds exact and near duplicates, and not unrelated text', async () => {
    const words = (seed: string) => Array.from({ length: 120 }, (_, i) => `${seed}${i * 7 % 31} clause${i}`).join(' ')
    const add = async (title: string, text: string, hash: string) => {
      const doc = await addDocument(user, { title, row: { content_hash: hash } })
      const pages = [{ n: 1, text }]
      await user.client.from('document_contents').insert({ document_id: doc.id, source: 'embedded', pages, signature: textSignature(pages) })
      return doc
    }
    const original = await add('Lease', words('lease'), 'a'.repeat(64))
    await add('Lease copy', words('lease'), 'a'.repeat(64))
    await add('Lease edited', `${words('lease')} with one added sentence at the end`, 'b'.repeat(64))
    await add('Recipe', words('recipe').replace(/clause/g, 'step'), 'c'.repeat(64))
    const { data } = await user.client.rpc('find_similar_documents', { p_document_id: original.id })
    expect(data!.map((row: any) => [row.title, row.kind])).toEqual([['Lease copy', 'exact'], ['Lease edited', 'near']])
  })

  it('enforces the storage quota', async () => {
    const small = await createUser('quota')
    try {
      await addDocument(small)
      await sql('insert into private.user_limits values ($1, 100)', [small.id])
      await expect(addDocument(small)).rejects.toThrow(/row-level security/i)
      const usage = await small.client.rpc('storage_usage')
      expect(usage.data).toMatchObject({ quota: 100 })
      expect(usage.data.used).toBeGreaterThan(100)
    } finally { await removeUser(small) }
  })

  it('lists files left without a record, but only old ones', async () => {
    const path = `${user.id}/${randomUUID()}/lost.pdf`
    await user.client.storage.from('documents').upload(path, new Blob([makePdf([['x']])], { type: 'application/pdf' }))
    expect((await user.client.rpc('list_orphaned_files')).data).not.toContain(path)
    await sql(`update storage.objects set created_at = now() - interval '2 days' where name = $1`, [path])
    expect((await user.client.rpc('list_orphaned_files')).data).toEqual([path])
  })

  it('refuses unsupported types and files over 50 MB', async () => {
    const files = user.client.storage.from('documents')
    expect((await files.upload(`${user.id}/x/page.html`, new Blob(['<script>'], { type: 'text/html' }))).error?.message).toMatch(/mime type/i)
    expect((await files.upload(`${user.id}/x/big.pdf`, new Blob([new Uint8Array(51 * 1024 * 1024)], { type: 'application/pdf' }))).error).not.toBeNull()
  })

  it('resumes a large upload after the connection drops', async () => {
    const bytes = makeLargePdf(20 * 1024 * 1024)
    const id = randomUUID()
    const path = `${user.id}/${id}/large.pdf`
    const token = await accessToken(user)
    const requests: number[] = []
    const start = (uploadUrl?: string, stopAt?: number) => new Promise<{ url: string; finished: boolean }>((resolve, reject) => {
      const upload = new tus.Upload(Buffer.from(bytes), {
        endpoint: `${API_URL}/storage/v1/upload/resumable`, uploadUrl: uploadUrl ?? null, chunkSize: 6 * 1024 * 1024, retryDelays: null,
        headers: { authorization: `Bearer ${token}`, apikey: ANON_KEY }, uploadSize: bytes.length,
        metadata: { bucketName: 'documents', objectName: path, contentType: 'application/pdf' },
        onError: reject,
        onChunkComplete: (_size, accepted) => {
          requests.push(accepted)
          if (stopAt && accepted >= stopAt) void upload.abort().then(() => resolve({ url: upload.url!, finished: false }))
        },
        onSuccess: () => resolve({ url: upload.url!, finished: true }),
      })
      upload.start()
    })
    const broken = await start(undefined, 6 * 1024 * 1024)
    expect(broken.finished).toBe(false)
    const before = requests.length
    expect((await start(broken.url)).finished).toBe(true)
    expect(requests[before]).toBeGreaterThan(6 * 1024 * 1024) // carried on, did not start over
    const { data } = await user.client.storage.from('documents').download(path)
    expect(Buffer.from(await data!.arrayBuffer()).equals(Buffer.from(bytes))).toBe(true)
  })

  it('stays quick with a large collection', async () => {
    const heavy = await createUser('heavy')
    try {
      // One implicit transaction, so other suites never see the check switched off.
      await sql(`alter table public.documents disable trigger documents_verify_file;
        insert into public.documents (user_id, title, file_name, storage_path, mime_type, file_size, category, tags)
        select '${heavy.id}', 'Document ' || i, 'f' || i || '.pdf', '${heavy.id}/' || i || '/f.pdf', 'application/pdf', 1000, 'Finance', array['tag' || i % 20]
        from generate_series(1, 5000) i;
        alter table public.documents enable trigger documents_verify_file;`)
      await sql(`insert into public.document_contents (document_id, user_id, source, pages)
        select id, user_id, 'embedded', jsonb_build_array(jsonb_build_object('n', 1, 'text', repeat('statement balance transfer ', 60) || title))
        from public.documents where user_id = $1`, [heavy.id])
      const timed = async (args: object) => {
        const start = performance.now()
        const { data, error } = await heavy.client.rpc('search_documents', args)
        expect(error).toBeNull()
        return { ms: performance.now() - start, data: data as any[] }
      }
      const list = await timed({ p_limit: 24 })
      expect(list.data[0].total_count).toBe(5000)
      const find = await timed({ p_query: 'document 4321', p_sort: 'relevance', p_limit: 24 })
      expect(find.data[0].title).toBe('Document 4321')
      console.log(`5,000 documents: list ${list.ms.toFixed(0)} ms, search ${find.ms.toFixed(0)} ms`)
      expect(list.ms).toBeLessThan(750)
      expect(find.ms).toBeLessThan(750)
    } finally {
      await removeUser(heavy)
    }
  }, 60_000)
})
