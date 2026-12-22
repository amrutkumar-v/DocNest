import { db, isNetworkError, unwrap } from '@/lib/db'
import { getDeviceSettings } from '@/lib/device-settings'
import { sampleFile, sha256OfFile, transferFile } from '@/lib/transfer'
import { UploadQueue, type NewDocument, type ResumeRecord } from '@/lib/uploads'
import { findByHash, getStorageUsage } from '@/lib/vault'

/** Remembers unfinished uploads across reloads. Holds no file contents. */
function resumeStore(userId: string) {
  const key = `docnest-uploads:${userId}`
  const read = (): Record<string, ResumeRecord> => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, ResumeRecord>
    } catch {
      return {}
    }
  }
  return {
    get: (hash: string) => read()[hash] as ResumeRecord | undefined,
    set: (hash: string, record: ResumeRecord | null) => {
      const all = Object.fromEntries(Object.entries(read()).filter(([, r]) => Date.now() - r.at < 86_400_000))
      if (record) all[hash] = record
      else delete all[hash]
      try {
        localStorage.setItem(key, JSON.stringify(all))
      } catch {
        /* Without storage, uploads still resume until the tab closes. */
      }
    },
  }
}

/** Stores the document's record and returns its version number. */
async function saveRecord(userId: string, document: NewDocument): Promise<number> {
  const { details } = document
  if (details.versionOf) {
    const { data, error } = await db().rpc('add_document_version', {
      p_document_id: details.versionOf.id, p_storage_path: document.path, p_file_name: document.fileName,
      p_content_hash: document.hash, p_note: details.versionOf.note?.trim() || null,
    })
    if (error) throw error
    return (data as { current_version: number }).current_version
  }
  const { error } = await db().from('documents').insert({
    id: document.id, user_id: userId, title: document.title.slice(0, 200), file_name: document.fileName,
    storage_path: document.path, mime_type: document.mime, file_size: document.size, content_hash: document.hash,
    category: details.category ?? 'Other', tags: details.tags ?? [], folder_id: details.folderId ?? null,
    expires_at: details.expiresAt ?? null, notes: details.notes ?? null, is_favorite: details.favorite ?? false,
  })
  // A lost response followed by a retry finds its own row: that is success.
  if (error?.code === '23505') {
    const { data } = await db().from('documents').select('id').eq('id', document.id).maybeSingle()
    if (data) return 1
  }
  if (error) throw error
  return 1
}

export function createUploadQueue(userId: string, onChange: () => void): UploadQueue {
  return new UploadQueue({
    userId,
    hash: sha256OfFile,
    sample: sampleFile,
    findDuplicate: findByHash,
    remainingBytes: async () => {
      const { used, quota } = await getStorageUsage()
      return quota - used
    },
    transfer: transferFile,
    save: async (document) => {
      // The file is already uploaded, so a brief hiccup here is worth waiting out.
      for (let attempt = 0; ; attempt++) {
        try {
          document.version = await saveRecord(userId, document)
          return
        } catch (cause) {
          if (!isNetworkError(cause) || attempt === 3 || !navigator.onLine) throw cause
          await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt))
        }
      }
    },
    discard: async (path) => void unwrap(await db().storage.from('documents').remove([path])),
    afterSave: async (document, file) => {
      if (!getDeviceSettings().autoRead) return
      const { readAndStore } = await import('@/lib/reading/read-document')
      await readAndStore({ documentId: document.id, file, mime: document.mime, version: document.version })
    },
    onChange,
    resume: resumeStore(userId),
  })
}
