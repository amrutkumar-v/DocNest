import { describeError, isNetworkError } from '@/lib/db'
import { SUPPORTED_FORMATS_LABEL } from '@/lib/documents'
import { UploadCancelled, type TransferOptions } from '@/lib/transfer'
import { detectMime, MAX_FILE_BYTES, safeFileName, type SupportedMime } from '@shared/file-type'
import { titleFromFileName } from '@shared/text-analysis'

/**
 * The upload queue.
 *
 * Lives outside React so uploads keep going while the user moves around, and
 * takes its side effects as arguments so every path can be tested without a
 * network: rejected files, duplicates, dropped connections, retries, cancels.
 */

export type UploadStatus =
  | 'queued' | 'checking' | 'duplicate' | 'uploading' | 'waiting' | 'saving' | 'reading' | 'done' | 'failed' | 'cancelled'

export type UploadDetails = {
  title?: string
  category?: string
  tags?: string[]
  folderId?: string | null
  expiresAt?: string | null
  notes?: string | null
  favorite?: boolean
  /** Set to add the file as a new version of an existing document. */
  versionOf?: { id: string; note?: string }
}

export type UploadItem = {
  id: string
  file: File
  status: UploadStatus
  /** 0–1, for the transfer itself. */
  progress: number
  details: UploadDetails
  error?: string
  retryable?: boolean
  documentId?: string
  duplicateOf?: { id: string; title: string; deleted_at: string | null }
}

export type NewDocument = {
  id: string
  path: string
  fileName: string
  mime: SupportedMime
  size: number
  hash: string
  details: UploadDetails
  title: string
  /** Known once the document is saved. */
  version?: number
}

export type ResumeRecord = { documentId: string; path: string; url: string; at: number }

export type UploadDeps = {
  userId: string
  hash: (file: Blob) => Promise<string>
  sample: (file: Blob) => Promise<{ head: Uint8Array; tail: Uint8Array }>
  findDuplicate: (hash: string) => Promise<UploadItem['duplicateOf'] | null>
  remainingBytes: () => Promise<number>
  transfer: (options: TransferOptions) => Promise<void>
  save: (document: NewDocument) => Promise<void>
  discard: (path: string) => Promise<void>
  /** Runs after a document is stored; may read its text. */
  afterSave: (document: NewDocument, file: File) => Promise<void>
  onChange: () => void
  resume: { get: (hash: string) => ResumeRecord | undefined; set: (hash: string, record: ResumeRecord | null) => void }
}

const PARALLEL = 3
/** Unfinished uploads are kept by the server for a day. */
const RESUME_WINDOW = 23 * 60 * 60 * 1000
const RECHECK_DELAY = 15_000

const ACTIVE: UploadStatus[] = ['queued', 'checking', 'uploading', 'waiting', 'saving']
export const isActive = (item: UploadItem) => ACTIVE.includes(item.status)

class Rejected extends Error {}

export class UploadQueue {
  private items: readonly UploadItem[] = []
  private readonly listeners = new Set<() => void>()
  private readonly controllers = new Map<string, AbortController>()
  private readonly keepDuplicates = new Set<string>()
  /** Identity of each file's document, fixed on the first attempt. */
  private readonly prepared = new Map<string, NewDocument>()
  /** Content being uploaded right now, so one batch cannot add a file twice. */
  private readonly inFlight = new Map<string, NewDocument>()

  private readonly deps: UploadDeps

  constructor(deps: UploadDeps) {
    this.deps = deps
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  getSnapshot = () => this.items

  add(files: Iterable<File>, details: UploadDetails = {}): string[] {
    const added = Array.from(files, (file): UploadItem => ({
      id: crypto.randomUUID(), file, status: 'queued', progress: 0, details,
    }))
    this.publish([...added, ...this.items])
    this.pump()
    return added.map((item) => item.id)
  }

  cancel(id: string) {
    this.controllers.get(id)?.abort()
    const item = this.find(id)
    if (item && (item.status === 'queued' || item.status === 'waiting' || item.status === 'duplicate')) this.patch(id, { status: 'cancelled' })
  }

  retry(id: string) {
    this.patch(id, { status: 'queued', error: undefined, progress: 0 })
    this.pump()
  }

  /** Upload even though the same file is already in the vault. */
  keepBoth(id: string) {
    this.keepDuplicates.add(id)
    this.retry(id)
  }

  dismiss(id: string) {
    this.cancel(id)
    this.prepared.delete(id)
    this.publish(this.items.filter((item) => item.id !== id))
  }

  clearFinished() {
    this.publish(this.items.filter((item) => !['done', 'cancelled'].includes(item.status)))
  }

  /** Called when the connection is back. */
  resumeWaiting() {
    this.items.filter((item) => item.status === 'waiting').forEach((item) => this.patch(item.id, { status: 'queued' }))
    this.pump()
  }

  /** Stops everything, e.g. when the user signs out. */
  dispose() {
    this.controllers.forEach((controller) => controller.abort())
    this.publish([])
    this.listeners.clear()
  }

  private find = (id: string) => this.items.find((item) => item.id === id)
  private publish(items: readonly UploadItem[]) {
    this.items = items
    this.listeners.forEach((listener) => listener())
  }
  private patch(id: string, change: Partial<UploadItem>) {
    this.publish(this.items.map((item) => (item.id === id ? { ...item, ...change } : item)))
  }

  private pump() {
    // Oldest first; new items are put at the top of the list.
    const waiting = this.items.filter((item) => item.status === 'queued').reverse()
    for (const item of waiting) {
      if (this.controllers.size >= PARALLEL) return
      const controller = new AbortController()
      this.controllers.set(item.id, controller)
      this.patch(item.id, { status: 'checking' })
      void this.run(item, controller.signal).finally(() => {
        this.controllers.delete(item.id)
        this.pump()
      })
    }
  }

  private async prepare(item: UploadItem): Promise<NewDocument> {
    const existing = this.prepared.get(item.id)
    if (existing) return existing
    const { file, details } = item
    if (file.size === 0) throw new Rejected('This file is empty.')
    if (file.size > MAX_FILE_BYTES) throw new Rejected('This file is larger than 50 MB.')
    const { head, tail } = await this.deps.sample(file)
    const mime = detectMime(head, file.name, tail)
    if (!mime) throw new Rejected(`This file type isn’t supported, or the file is damaged. DocNest stores ${SUPPORTED_FORMATS_LABEL}.`)
    if (file.size > (await this.deps.remainingBytes())) throw new Rejected('There is not enough storage left. Empty the recycle bin or remove old versions.')

    const hash = await this.deps.hash(file)
    const fileName = safeFileName(file.name)
    const id = details.versionOf?.id ?? crypto.randomUUID()
    // Versions sit beside each other in the document's own folder.
    const path = `${this.deps.userId}/${id}/${details.versionOf ? `${crypto.randomUUID().slice(0, 8)}-` : ''}${fileName}`
    const document: NewDocument = {
      id, path, fileName, mime, size: file.size, hash, details, title: details.title?.trim() || titleFromFileName(file.name),
    }
    const unfinished = details.versionOf || this.inFlight.has(hash) ? undefined : this.deps.resume.get(hash)
    if (unfinished && Date.now() - unfinished.at < RESUME_WINDOW) {
      document.id = unfinished.documentId
      document.path = unfinished.path
    }
    this.prepared.set(item.id, document)
    return document
  }

  private async run(item: UploadItem, signal: AbortSignal): Promise<void> {
    const { deps } = this
    let document: NewDocument | undefined
    let stored = false
    try {
      document = await this.prepare(item)
      if (signal.aborted) throw new UploadCancelled()
      // Claimed before anything is awaited, so two copies cannot both go ahead.
      const twin = this.inFlight.get(document.hash)
      if (!twin) this.inFlight.set(document.hash, document)
      if (!item.details.versionOf && !this.keepDuplicates.has(item.id)) {
        const duplicate = twin && twin !== document
          ? { id: twin.id, title: twin.title, deleted_at: null }
          : await deps.findDuplicate(document.hash)
        if (duplicate) {
          // Keeping both later needs an identity of its own.
          this.prepared.delete(item.id)
          return this.patch(item.id, { status: 'duplicate', duplicateOf: duplicate })
        }
      }

      const { hash, id, path } = document
      const previous = deps.resume.get(hash)
      this.patch(item.id, { status: 'uploading' })
      await deps.transfer({
        file: item.file, path, mime: document.mime, signal,
        resumeUrl: previous?.path === path ? previous.url : undefined,
        onProgress: (progress) => this.patch(item.id, { progress }),
        onStarted: (url) => deps.resume.set(hash, { documentId: id, path, url, at: Date.now() }),
      })
      stored = true
      this.patch(item.id, { status: 'saving', progress: 1 })
      await deps.save(document)
      deps.resume.set(hash, null)
    } catch (cause) {
      return await this.fail(item, cause, document, stored)
    } finally {
      if (document && this.inFlight.get(document.hash) === document) this.inFlight.delete(document.hash)
    }

    this.patch(item.id, { status: 'reading', documentId: document.id })
    deps.onChange()
    // The document is safe by now; reading it is a bonus that may fail quietly.
    await deps.afterSave(document, item.file).catch(() => {})
    this.patch(item.id, { status: 'done' })
    deps.onChange()
  }

  private async fail(item: UploadItem, cause: unknown, document: NewDocument | undefined, stored: boolean) {
    if (cause instanceof UploadCancelled) {
      if (document) {
        this.deps.resume.set(document.hash, null)
        this.prepared.delete(item.id)
      }
      return this.patch(item.id, { status: 'cancelled', progress: 0 })
    }
    if (cause instanceof Rejected) return this.patch(item.id, { status: 'failed', error: cause.message, retryable: false })
    if (isNetworkError(cause)) {
      this.patch(item.id, { status: 'waiting' })
      // The browser reports a lost connection, but not an unreachable server.
      setTimeout(() => this.find(item.id)?.status === 'waiting' && this.resumeWaiting(), RECHECK_DELAY)
      return
    }
    if (stored && document) {
      // The file arrived but its record was refused; do not keep a stray file.
      await this.deps.discard(document.path).catch(() => {})
      this.deps.resume.set(document.hash, null)
      this.prepared.delete(item.id)
    }
    this.patch(item.id, {
      status: 'failed', retryable: true,
      error: describeError(cause, 'The upload did not finish. Try again to continue where it stopped.'),
    })
  }
}
