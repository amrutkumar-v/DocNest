/**
 * File type detection from content.
 *
 * Shared by the browser and the Edge Functions. The declared type of an upload
 * is only a claim; what a file really is comes from its first bytes.
 */

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export const SUPPORTED_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/csv',
  'text/markdown',
  DOCX_MIME,
] as const

export type SupportedMime = (typeof SUPPORTED_MIME_TYPES)[number]

export const MAX_FILE_BYTES = 50 * 1024 * 1024

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
  bytes.length >= offset + signature.length && signature.every((value, i) => bytes[offset + i] === value)

function includesAscii(bytes: Uint8Array, needle: string): boolean {
  const codes = Array.from(needle, (c) => c.charCodeAt(0))
  outer: for (let i = 0; i <= bytes.length - codes.length; i++) {
    for (let j = 0; j < codes.length; j++) if (bytes[i + j] !== codes[j]) continue outer
    return true
  }
  return false
}

function looksLikeText(bytes: Uint8Array): boolean {
  for (const byte of bytes) {
    // Control characters other than tab, newlines and form feed mean binary.
    if (byte < 9 || (byte > 13 && byte < 32) || byte === 127) return false
  }
  try {
    // `stream` tolerates a multi-byte character cut off by the sample.
    new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true })
    return true
  } catch {
    return false
  }
}

/**
 * Real type of a file, or `null` when it is not one DocNest stores.
 *
 * `head` should be the first 64 KB; `tail` the last 64 KB, which is where a ZIP
 * keeps its directory.
 */
export function detectMime(head: Uint8Array, fileName: string, tail: Uint8Array = head): SupportedMime | null {
  if (startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf'
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith(head, [0x52, 0x49, 0x46, 0x46]) && startsWith(head, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp'

  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04])) {
    const has = (name: string) => includesAscii(head, name) || includesAscii(tail, name)
    // A macro-enabled document is refused even when renamed to .docx.
    if (has('word/document.xml') && !has('vbaProject.bin')) return DOCX_MIME
    return null
  }

  const extension = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase()
  if (extension && ['txt', 'csv', 'md', 'markdown'].includes(extension) && looksLikeText(head)) {
    if (extension === 'csv') return 'text/csv'
    return extension === 'txt' ? 'text/plain' : 'text/markdown'
  }
  return null
}

/** Reduces a client-supplied name to a safe storage key component. */
export function safeFileName(name: string): string {
  const cleaned = (name.split(/[\\/]/).pop() ?? '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+/, '')
    .slice(-120)
  return cleaned || 'document'
}
