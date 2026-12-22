import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

export type { PDFDocumentProxy, PDFPageProxy }

export class PasswordProtected extends Error {
  constructor() {
    super('password_protected')
    this.name = 'PasswordProtected'
  }
}

/** Opens a PDF from memory. Scripts and forms inside it are never executed. */
export async function openPdf(file: Blob, password?: string): Promise<PDFDocumentProxy> {
  const task = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    password,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
    iccUrl: '/pdfjs/iccs/',
    enableXfa: false,
  })
  try {
    return await task.promise
  } catch (cause) {
    if ((cause as { name?: string }).name === 'PasswordException') throw new PasswordProtected()
    throw cause
  }
}

/** Text of one page, with the line breaks the layout implies. */
export async function pageText(page: PDFPageProxy): Promise<string> {
  const { items } = await page.getTextContent()
  let text = ''
  let lastY: number | null = null
  let lastEnd = 0
  for (const item of items) {
    if (!('str' in item)) continue
    const x = item.transform[4] as number
    const y = item.transform[5] as number
    const height = item.height || 10
    if (lastY !== null && Math.abs(y - lastY) > height * 0.5) {
      // A gap well beyond one line is a new paragraph.
      text += Math.abs(y - lastY) > height * 2.2 ? '\n\n' : '\n'
    } else if (lastY !== null && x - lastEnd > height * 0.15 && text && !/\s$/.test(text) && !/^\s/.test(item.str)) {
      text += ' '
    }
    text += item.str
    if (item.str) {
      lastY = y
      lastEnd = x + item.width
    }
  }
  return text.replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim()
}

const MAX_PIXELS = 12_000_000

/** Draws a page at the given scale, kept within a safe canvas size. */
export async function renderPage(page: PDFPageProxy, canvas: HTMLCanvasElement, scale: number): Promise<void> {
  const base = page.getViewport({ scale: 1 })
  const safe = Math.min(scale, Math.sqrt(MAX_PIXELS / (base.width * base.height)))
  const viewport = page.getViewport({ scale: safe })
  canvas.width = Math.floor(viewport.width)
  canvas.height = Math.floor(viewport.height)
  await page.render({ canvas, viewport }).promise
}
