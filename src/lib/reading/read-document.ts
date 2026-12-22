import { saveContents, type DocumentContents } from '@/lib/vault'
import { DOCX_MIME } from '@shared/file-type'
import { textSignature, type Page } from '@shared/text-analysis'

export type ReadProgress = { page: number; pages: number; step: 'reading' | 'recognising' }
export type ReadResult = Pick<DocumentContents, 'pages' | 'source' | 'ocr_confidence' | 'page_count'>

/** Recognition is slow; longer scans are read in part and say so. */
export const MAX_OCR_PAGES = 40
/** Fewer characters than this on a page means it is probably a picture. */
const MIN_PAGE_TEXT = 24
/** Below this, "recognised" text is mostly noise. */
const MIN_CONFIDENCE = 35
const MAX_CHARACTERS = 2_500_000

type Options = { signal?: AbortSignal; onProgress?: (progress: ReadProgress) => void }

async function readPdf(file: Blob, { signal, onProgress }: Options): Promise<ReadResult> {
  const { openPdf, pageText, renderPage } = await import('@/lib/reading/pdf')
  const pdf = await openPdf(file)
  try {
    const pages: Page[] = []
    const confidences: number[] = []
    let embedded = false
    for (let n = 1; n <= pdf.numPages; n++) {
      signal?.throwIfAborted()
      onProgress?.({ page: n, pages: pdf.numPages, step: 'reading' })
      const page = await pdf.getPage(n)
      const text = await pageText(page)
      if (text.length >= MIN_PAGE_TEXT) {
        embedded = true
        pages.push({ n, text })
      } else if (confidences.length < MAX_OCR_PAGES) {
        onProgress?.({ page: n, pages: pdf.numPages, step: 'recognising' })
        const canvas = document.createElement('canvas')
        // About 200 dpi, which recognition needs for normal print.
        await renderPage(page, canvas, 200 / 72)
        const { recognize } = await import('@/lib/reading/ocr')
        const result = await recognize(canvas)
        canvas.width = canvas.height = 0
        confidences.push(result.confidence)
        const usable = result.confidence >= MIN_CONFIDENCE ? result.text : ''
        const best = usable.length > text.length ? { n, text: usable, ocr: true } : { n, text }
        if (best.text) pages.push(best)
      } else if (text) {
        pages.push({ n, text })
      }
      page.cleanup()
    }
    const recognised = pages.some((page) => page.ocr)
    return {
      pages, page_count: pdf.numPages,
      source: recognised ? (embedded ? 'mixed' : 'ocr') : pages.length ? 'embedded' : 'none',
      ocr_confidence: recognised ? average(confidences) : null,
    }
  } finally {
    await pdf.loadingTask.destroy()
  }
}

async function readImage(file: Blob, { onProgress }: Options): Promise<ReadResult> {
  onProgress?.({ page: 1, pages: 1, step: 'recognising' })
  const { recognize } = await import('@/lib/reading/ocr')
  const { text, confidence } = await recognize(file)
  const usable = confidence >= MIN_CONFIDENCE && text.length > 2
  return {
    pages: usable ? [{ n: 1, text, ocr: true }] : [],
    page_count: 1, source: usable ? 'ocr' : 'none', ocr_confidence: usable ? Math.round(confidence * 10) / 10 : null,
  }
}

const average = (values: number[]) => Math.round((values.reduce((sum, v) => sum + v, 0) / values.length) * 10) / 10

/** Extracts a document's text on this device. Never makes text up: no text, no pages. */
export async function readDocument(file: Blob, mime: string, options: Options = {}): Promise<ReadResult> {
  const result = await (async (): Promise<ReadResult> => {
    if (mime === 'application/pdf') return readPdf(file, options)
    if (mime.startsWith('image/')) return readImage(file, options)
    const text = mime === DOCX_MIME
      ? (await import('@/lib/reading/docx')).docxText(new Uint8Array(await file.arrayBuffer()))
      : (await file.text()).trim()
    return { pages: text ? [{ n: 1, text }] : [], page_count: 1, source: text ? 'embedded' : 'none', ocr_confidence: null }
  })()

  let budget = MAX_CHARACTERS
  const pages = result.pages.flatMap((page) => {
    // Postgres cannot store NUL characters.
    const text = page.text.replaceAll('\u0000', '').slice(0, budget)
    budget -= text.length
    return text ? [{ ...page, text }] : []
  })
  return { ...result, pages }
}

// One document at a time: reading is heavy and should not freeze the device.
let queue: Promise<unknown> = Promise.resolve()

/** Reads a file and stores its text beside the document, in the user's own vault. */
export function readAndStore(
  target: { documentId: string; file: Blob; mime: string; version?: number }, options: Options = {},
): Promise<DocumentContents> {
  const job = queue.then(async () => {
    options.signal?.throwIfAborted()
    const result = await readDocument(target.file, target.mime, options)
    const contents: DocumentContents = {
      document_id: target.documentId, version_number: target.version ?? 1, ...result, signature: textSignature(result.pages),
    }
    await saveContents(contents)
    return contents
  })
  queue = job.catch(() => {})
  return job
}
