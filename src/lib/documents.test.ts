import { vi, describe, it, expect } from 'vitest'
import { getDocuments, type Document } from './documents'

describe('getDocuments', () => {
  it('returns documents ordered by created_at desc', async () => {
    const documents: Document[] = []
    const orderMock = vi.fn().mockResolvedValue({ data: documents, error: null })
    const eqMock = vi.fn().mockReturnValue({ order: orderMock })
    const selectMock = vi.fn().mockReturnValue({ eq: eqMock })
    const mockSupabase = {
      from: vi.fn().mockReturnValue({ select: selectMock }),
    } as any

    const result = await getDocuments(mockSupabase, 'user-1')

    expect(mockSupabase.from).toHaveBeenCalledWith('documents')
    expect(selectMock).toHaveBeenCalledWith('*')
    expect(eqMock).toHaveBeenCalledWith('user_id', 'user-1')
    expect(orderMock).toHaveBeenCalledWith('created_at', { ascending: false })
    expect(result).toEqual(documents)
  })

  it('throws if there is an error', async () => {
    const orderMock = vi.fn().mockResolvedValue({ data: null, error: { message: 'db error' } })
    const eqMock = vi.fn().mockReturnValue({ order: orderMock })
    const selectMock = vi.fn().mockReturnValue({ eq: eqMock })
    const mockSupabase = {
      from: vi.fn().mockReturnValue({ select: selectMock }),
    } as any

    await expect(getDocuments(mockSupabase, 'user-1')).rejects.toThrow('db error')
  })
})

describe('validateDocumentTitle', () => {
  it('rejects blank and over-long titles', async () => {
    const { validateDocumentTitle, MAX_TITLE_LENGTH } = await import('@/lib/documents')
    expect(validateDocumentTitle('   ')).toMatch(/enter a document title/i)
    expect(validateDocumentTitle('x'.repeat(MAX_TITLE_LENGTH + 1))).toMatch(/or fewer/i)
    expect(validateDocumentTitle('Passport')).toBeNull()
  })
})

describe('sanitizeFilename hardening', () => {
  it('cannot produce a path segment, hidden file or empty name', async () => {
    const { sanitizeFilename } = await import('@/lib/documents')
    expect(sanitizeFilename('../../etc/passwd')).not.toContain('/')
    expect(sanitizeFilename('...hidden.pdf').startsWith('.')).toBe(false)
    expect(sanitizeFilename('')).toBe('document')
  })
})

describe('updateDocument', () => {
  it('leaves the expiry untouched when only the title changes', async () => {
    const { updateDocument } = await import('@/lib/documents')
    const update = vi.fn()
    const chain = {
      update: (patch: unknown) => {
        update(patch)
        return chain
      },
      eq: () => chain,
      select: () => chain,
      single: async () => ({ data: { id: 'd1' }, error: null }),
    }
    const client = { from: () => chain } as unknown as Parameters<typeof updateDocument>[0]

    await updateDocument(client, 'u1', 'd1', { title: ' New ' })
    expect(update).toHaveBeenLastCalledWith({ title: 'New' })

    await updateDocument(client, 'u1', 'd1', { expires_at: null })
    expect(update).toHaveBeenLastCalledWith({ expires_at: null })
  })
})
