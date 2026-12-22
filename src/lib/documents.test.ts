import { describe, it, expect } from 'vitest'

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

describe('getExpiryLabel', () => {
  it('counts whole calendar days, independent of the time of day', async () => {
    const { getExpiryLabel } = await import('@/lib/documents')
    const at = (days: number, hour: number) => {
      const d = new Date()
      d.setDate(d.getDate() + days)
      d.setHours(hour, 59, 59, 0)
      return d.toISOString()
    }
    expect(getExpiryLabel(at(5, 23))).toBe('Expires in 5 days')
    expect(getExpiryLabel(at(1, 0))).toBe('Expires tomorrow')
    expect(getExpiryLabel(at(-2, 23))).toBe('Expired 2 days ago')
  })
})
