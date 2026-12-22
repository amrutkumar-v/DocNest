import { strFromU8, strToU8, unzipSync, Zip, ZipDeflate, ZipPassThrough } from 'fflate'

import { db, unwrap } from '@/lib/db'
import type { Document } from '@/lib/documents'
import type { UploadDetails } from '@/lib/uploads'
import { createFolder, downloadFile, listFolders, listReminders, saveReminder, type Folder, type Reminder, type ReminderInput } from '@/lib/vault'

/**
 * Backups: one ZIP with every file as it is and an index in JSON.
 *
 * Built in the browser from the user's own access, so it needs no server and
 * can hold nothing the user could not open anyway.
 */

type VersionRow = { document_id: string; version_number: number; storage_path: string; file_name: string }
export type BackupIndex = {
  format: 'docnest-backup'
  version: 1
  exported_at: string
  folders: Folder[]
  documents: (Pick<Document, 'id' | 'title' | 'file_name' | 'mime_type' | 'category' | 'tags' | 'folder_id' | 'is_favorite' | 'notes' | 'expires_at' | 'remind_days' | 'created_at' | 'deleted_at'> & {
    file: string
    older_versions: string[]
  })[]
  reminders: ReminderInput[]
}

const PAGE = 500

/** Reads a whole table in pages; the API returns at most 1,000 rows at once. */
async function readAll<T>(table: string, columns: string): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    const page = unwrap(await db().from(table).select(columns).order('id').range(rows.length, rows.length + PAGE - 1)) as unknown as T[]
    rows.push(...page)
    if (page.length < PAGE) return rows
  }
}

export async function exportVault(onProgress: (done: number, total: number) => void, signal?: AbortSignal): Promise<{ blob: Blob; missing: string[] }> {
  const [documents, versions, folders, reminders] = await Promise.all([
    readAll<Document>('documents', 'id, title, file_name, storage_path, mime_type, category, tags, folder_id, is_favorite, notes, expires_at, remind_days, current_version, created_at, deleted_at'),
    readAll<VersionRow>('document_versions', 'id, document_id, version_number, storage_path, file_name'),
    listFolders(),
    listReminders(),
  ])

  const parts: Uint8Array<ArrayBuffer>[] = []
  let failure: Error | null = null
  const zip = new Zip((error, chunk) => {
    if (error) failure = error
    else parts.push(chunk as Uint8Array<ArrayBuffer>)
  })
  // Compact finished parts into blobs, which browsers may keep on disk.
  const blobs: Blob[] = []
  const settle = () => blobs.push(new Blob(parts.splice(0)))

  const missing: string[] = []
  const entries: BackupIndex['documents'] = []
  const total = documents.length + versions.filter((version) => documents.some((d) => d.id === version.document_id && d.current_version !== version.version_number)).length
  let done = 0
  const add = async (name: string, path: string, title: string) => {
    signal?.throwIfAborted()
    try {
      const bytes = new Uint8Array(await (await downloadFile(path)).arrayBuffer())
      const entry = new ZipPassThrough(name)
      zip.add(entry)
      entry.push(bytes, true)
      settle()
    } catch (cause) {
      if (signal?.aborted) throw cause
      missing.push(title)
    }
    if (failure) throw failure
    onProgress(++done, total)
  }

  for (const document of documents) {
    const file = `files/${document.id}/${document.file_name}`
    await add(file, document.storage_path, document.title)
    const older = versions.filter((version) => version.document_id === document.id && version.version_number !== document.current_version)
    const names = older.map((version) => `versions/${document.id}/${version.version_number}-${version.file_name}`)
    for (const [index, version] of older.entries()) await add(names[index], version.storage_path, `${document.title}, version ${version.version_number}`)
    const { storage_path: _path, current_version: _version, ...details } = document
    entries.push({ ...details, file, older_versions: names })
  }

  const index: BackupIndex = {
    format: 'docnest-backup', version: 1, exported_at: new Date().toISOString(), folders, documents: entries,
    reminders: reminders.filter((reminder) => reminder.status === 'active').map(toInput),
  }
  const entry = new ZipDeflate('docnest.json')
  zip.add(entry)
  entry.push(strToU8(JSON.stringify(index, null, 2)), true)
  zip.end()
  if (failure) throw failure
  settle()
  return { blob: new Blob(blobs, { type: 'application/zip' }), missing }
}

const toInput = (r: Reminder): ReminderInput => ({
  document_id: r.document_id, kind: r.kind, title: r.title, notes: r.notes, anchor_date: r.due_date, due_time: r.due_time,
  timezone: r.timezone, lead_days: r.lead_days, recurrence: r.recurrence, recurrence_interval: r.recurrence_interval,
})

export class InvalidBackup extends Error {}

/** Opens a backup without unpacking its files yet. */
export async function openBackup(file: Blob): Promise<{ index: BackupIndex; read: (name: string) => Uint8Array | null }> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const read = (name: string) => unzipSync(bytes, { filter: (entry) => entry.name === name && entry.originalSize <= 60 * 1024 * 1024 })[name] ?? null
  try {
    const raw = read('docnest.json')
    const index = JSON.parse(strFromU8(raw!)) as BackupIndex
    if (index.format !== 'docnest-backup' || !Array.isArray(index.documents) || !Array.isArray(index.folders)) throw new Error()
    return { index, read }
  } catch {
    throw new InvalidBackup()
  }
}

/** Recreates folders by path, reusing those that already exist. */
async function restoreFolders(folders: Folder[]): Promise<Map<string, string>> {
  const existing = await listFolders()
  const ids = new Map<string, string>()
  const pending = [...folders]
  while (pending.length) {
    const ready = pending.findIndex((folder) => !folder.parent_id || ids.has(folder.parent_id))
    // Left over: folders whose parent is not in the backup become top level.
    const [folder] = pending.splice(Math.max(ready, 0), 1)
    const parent = ids.get(folder.parent_id ?? '') ?? null
    const same = existing.find((other) => other.parent_id === parent && other.name.toLowerCase() === folder.name.toLowerCase())
    const target = same ?? (await createFolder(folder.name, parent))
    if (!same) existing.push(target)
    ids.set(folder.id, target.id)
  }
  return ids
}

/**
 * Adds a backup to the vault. Existing documents are never changed: files that
 * are already there show up as duplicates in the upload list.
 */
export async function importVault(
  backup: Awaited<ReturnType<typeof openBackup>>, addFile: (file: File, details: UploadDetails) => void,
): Promise<{ files: number; missing: number }> {
  const folders = await restoreFolders(backup.index.folders)
  let files = 0
  let missing = 0
  for (const document of backup.index.documents) {
    if (document.deleted_at) continue
    const bytes = backup.read(document.file)
    if (!bytes) {
      missing += 1
      continue
    }
    addFile(new File([bytes as Uint8Array<ArrayBuffer>], document.file_name, { type: document.mime_type }), {
      title: document.title, category: document.category, tags: document.tags, folderId: folders.get(document.folder_id ?? '') ?? null,
      expiresAt: document.expires_at, notes: document.notes, favorite: document.is_favorite,
    })
    files += 1
  }
  const current = await listReminders({ status: 'active' })
  for (const reminder of backup.index.reminders ?? []) {
    if (current.some((other) => other.title === reminder.title && other.due_date === reminder.anchor_date)) continue
    // Documents get new identities, so restored reminders stand on their own.
    await saveReminder({ ...reminder, document_id: null })
  }
  return { files, missing }
}
