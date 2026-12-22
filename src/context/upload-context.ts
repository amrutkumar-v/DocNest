import { createContext, useContext, useSyncExternalStore } from 'react'

import type { UploadItem, UploadQueue } from '@/lib/uploads'

export type UploadContextValue = {
  queue: UploadQueue | null
  /** Opens the shared dialog, optionally with files and a folder already chosen. */
  openUpload: (preset?: { files?: File[]; folderId?: string | null }) => void
}

export const UploadContext = createContext<UploadContextValue | null>(null)

/** Lets any component add documents without passing props through the shell. */
export function useUploads(): UploadContextValue {
  const context = useContext(UploadContext)
  if (!context) throw new Error('useUploads must be used inside an UploadProvider')
  return context
}

const NOTHING: readonly UploadItem[] = []
const subscribeToNothing = () => () => {}

export function useUploadItems(): readonly UploadItem[] {
  const { queue } = useUploads()
  return useSyncExternalStore(queue?.subscribe ?? subscribeToNothing, queue?.getSnapshot ?? (() => NOTHING))
}
