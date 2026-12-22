import * as tus from 'tus-js-client'

import { db } from '@/lib/db'
import { supabaseAnonKey, supabaseUrl } from '@/lib/supabase'

/** Chunk size required by Supabase's resumable endpoint. */
const CHUNK_SIZE = 6 * 1024 * 1024

export class UploadCancelled extends Error {
  constructor() {
    super('cancelled')
    this.name = 'UploadCancelled'
  }
}

export type TransferOptions = {
  file: Blob
  path: string
  mime: string
  signal: AbortSignal
  /** Address of an upload that was started before, to carry on with it. */
  resumeUrl?: string
  onProgress: (fraction: number) => void
  /** Called as soon as the upload can be resumed from elsewhere. */
  onStarted?: (url: string) => void
}

/**
 * Sends a file in resumable chunks.
 *
 * Short interruptions are retried in place. A longer one rejects, and calling
 * again with `resumeUrl` continues from the last chunk the server has.
 */
export async function transferFile(options: TransferOptions): Promise<void> {
  const { file, path, mime, signal, resumeUrl, onProgress, onStarted } = options
  if (signal.aborted) throw new UploadCancelled()

  await new Promise<void>((resolve, reject) => {
    const upload = new tus.Upload(file, {
      endpoint: `${supabaseUrl}/storage/v1/upload/resumable`,
      uploadUrl: resumeUrl ?? null,
      chunkSize: CHUNK_SIZE,
      retryDelays: [0, 1000, 3000, 6000],
      uploadDataDuringCreation: true,
      storeFingerprintForResuming: false,
      metadata: { bucketName: 'documents', objectName: path, contentType: mime, cacheControl: '3600' },
      // Read for every request: a long upload can outlive one access token.
      onBeforeRequest: async (request) => {
        const { data } = await db().auth.getSession()
        request.setHeader('Authorization', `Bearer ${data.session?.access_token ?? ''}`)
        request.setHeader('apikey', supabaseAnonKey ?? '')
      },
      onShouldRetry: (error) => {
        const status = error.originalResponse?.getStatus() ?? 0
        // Offline is handled by the queue, which waits for the connection.
        return navigator.onLine && (status === 0 || status === 409 || status === 423 || status >= 500)
      },
      onUploadUrlAvailable: () => upload.url && onStarted?.(upload.url),
      onProgress: (sent, total) => onProgress(total ? sent / total : 0),
      onSuccess: () => finish(resolve),
      onError: (error) => finish(() => reject(error)),
    })
    const abort = () => {
      // Tells the server to drop the partial file as well.
      void upload.abort(true).catch(() => {})
      finish(() => reject(new UploadCancelled()))
    }
    const finish = (settle: () => void) => {
      signal.removeEventListener('abort', abort)
      settle()
    }
    signal.addEventListener('abort', abort)
    upload.start()
  })
}

export async function sha256OfFile(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const SAMPLE = 64 * 1024
/** First and last part of a file, which is all that type detection needs. */
export async function sampleFile(file: Blob): Promise<{ head: Uint8Array; tail: Uint8Array }> {
  const [head, tail] = await Promise.all([
    file.slice(0, SAMPLE).arrayBuffer(),
    file.slice(Math.max(0, file.size - SAMPLE)).arrayBuffer(),
  ])
  return { head: new Uint8Array(head), tail: new Uint8Array(tail) }
}
