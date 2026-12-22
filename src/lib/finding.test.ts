import { describe, expect, it } from 'vitest'

import { buildFolderTree, flattenFolders, folderTrail } from '@/lib/folders'
import { readView, toFilters, writeView } from '@/lib/search'
import type { Folder } from '@/lib/vault'
import { detectMime, DOCX_MIME, safeFileName } from '@shared/file-type'
import { parseQuery } from '@shared/query-parser'

const NOW = new Date(2026, 11, 22, 10)
const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('en-CA') : undefined)

describe('plain-language search', () => {
  it('turns a sentence into filters', () => {
    const parsed = parseQuery('insurance papers expiring next month', NOW)
    expect(parsed.category).toBe('Insurance')
    expect([day(parsed.expiresFrom), day(parsed.expiresTo)]).toEqual(['2027-01-01', '2027-01-31'])
    expect(parsed.text).toBe('')
    expect(parsed.understood).toHaveLength(2)
  })

  it.each([
    ['documents that expired last year', '2025-01-01', '2025-12-31'],
    ['expiring within 2 weeks', '2026-12-22', '2027-01-05'],
    ['expires in march', '2027-03-01', '2027-03-31'],
  ])('%s', (query, from, to) => {
    const parsed = parseQuery(query, NOW)
    expect([day(parsed.expiresFrom), day(parsed.expiresTo)]).toEqual([from, to])
  })

  it('keeps what it does not understand as search words', () => {
    expect(parseQuery('landlord deposit', NOW)).toMatchObject({ text: 'landlord deposit', understood: [] })
    expect(parseQuery('pdf about marmalade', NOW)).toMatchObject({ fileType: 'pdf', text: expect.stringContaining('marmalade') })
  })

  it('lets a menu choice win over the typed words', () => {
    const view = { ...readView(new URLSearchParams('q=insurance pdf')), category: 'Finance' }
    expect(toFilters(view).filters).toMatchObject({ category: 'Finance', fileType: 'pdf' })
  })

  it('survives the trip through the address bar', () => {
    const view = readView(new URLSearchParams('q=a%26b&folder=f1&favorite=1&sort=oldest'))
    expect(readView(writeView(view))).toEqual(view)
    expect(writeView(readView(new URLSearchParams())).toString()).toBe('')
  })
})

describe('folders', () => {
  const folder = (id: string, name: string, parent_id: string | null = null) => ({ id, name, parent_id }) as Folder
  const all = [folder('b', 'Folder 10'), folder('a', 'Folder 2'), folder('c', 'Inner', 'a'), folder('d', 'Lost', 'gone')]

  it('nests, sorts by number, and keeps folders whose parent is missing', () => {
    expect(flattenFolders(buildFolderTree(all)).map((node) => node.path)).toEqual(['Folder 2', 'Folder 2 / Inner', 'Folder 10', 'Lost'])
    expect(folderTrail(all, 'c').map((node) => node.name)).toEqual(['Folder 2', 'Inner'])
  })

  it('does not hang on a loop', () => {
    expect(folderTrail([folder('x', 'X', 'y'), folder('y', 'Y', 'x')], 'x')).toHaveLength(2)
  })
})

describe('file types come from content, not names', () => {
  const bytes = (text: string) => new TextEncoder().encode(text)

  it.each([
    ['%PDF-1.7', 'renamed.txt', 'application/pdf'],
    ['MZ\u0000\u0002', 'invoice.pdf', null],
    ['<svg onload=alert(1)>', 'logo.svg', null],
    ['<html>', 'page.html', null],
    ['a,b\n1,2', 'table.csv', 'text/csv'],
    ['PK\u0003\u0004 word/document.xml', 'letter.docx', DOCX_MIME],
    ['PK\u0003\u0004 word/document.xml word/vbaProject.bin', 'macro.docx', null],
    ['PK\u0003\u0004 anything', 'archive.docx', null],
    ['text \u0000 with binary', 'notes.txt', null],
  ])('%j named %s', (content, name, expected) => expect(detectMime(bytes(content), name)).toBe(expected))

  it.each(['../../etc/passwd', '..\\..\\windows\\x.pdf', 'a/../../b.pdf', '....pdf', 'na\u0000me.pdf'])('makes %j safe to store', (name) => {
    expect(safeFileName(name)).toMatch(/^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/)
    expect(safeFileName(name)).not.toContain('..')
  })
})
