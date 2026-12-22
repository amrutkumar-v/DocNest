import { createWorker, type ImageLike, type Worker } from 'tesseract.js'

/**
 * Text recognition on this device. The engine and its English model are served
 * by DocNest; images are never sent anywhere.
 */

let worker: Promise<Worker> | null = null
let idle: ReturnType<typeof setTimeout> | undefined

function getWorker(): Promise<Worker> {
  worker ??= createWorker('eng', 1, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr',
    langPath: '/ocr',
    // A blob worker would need a looser content security policy.
    workerBlobURL: false,
    errorHandler: () => {},
  }).catch((cause: unknown) => {
    worker = null
    throw cause
  })
  return worker
}

export async function recognize(image: ImageLike): Promise<{ text: string; confidence: number }> {
  clearTimeout(idle)
  try {
    const { data } = await (await getWorker()).recognize(image)
    return { text: data.text.trim(), confidence: data.confidence }
  } finally {
    // The engine holds a lot of memory; let it go when the queue is empty.
    clearTimeout(idle)
    idle = setTimeout(() => {
      void worker?.then((w) => w.terminate()).catch(() => {})
      worker = null
    }, 60_000)
  }
}
