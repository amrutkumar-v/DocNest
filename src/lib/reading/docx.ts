import { unzipSync, strFromU8 } from 'fflate'

/** A .docx is a ZIP; refuse to inflate one that would not fit in memory. */
const MAX_XML_BYTES = 40 * 1024 * 1024

/** Plain text of a Word document: paragraphs, tabs, line breaks, table cells. */
export function docxText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, {
    filter: (file) => {
      if (file.name !== 'word/document.xml') return false
      if (file.originalSize > MAX_XML_BYTES) throw new Error('document_too_large')
      return true
    },
  })
  const xml = files['word/document.xml']
  if (!xml) return ''
  // Parsed as inert XML: entities are not fetched and nothing is executed.
  const root = new DOMParser().parseFromString(strFromU8(xml), 'application/xml')
  if (root.querySelector('parsererror')) return ''

  const lines: string[] = []
  for (const paragraph of Array.from(root.getElementsByTagName('w:p'))) {
    let line = ''
    for (const node of Array.from(paragraph.getElementsByTagName('*'))) {
      if (node.nodeName === 'w:t') line += node.textContent ?? ''
      else if (node.nodeName === 'w:tab') line += '\t'
      else if (node.nodeName === 'w:br') line += '\n'
    }
    lines.push(line.trim())
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
