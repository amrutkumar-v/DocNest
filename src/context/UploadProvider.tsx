import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'

import { DropOverlay } from '@/components/uploads/DropOverlay'
import { UploadDialog, type UploadPreset } from '@/components/uploads/UploadDialog'
import { UploadTray } from '@/components/uploads/UploadTray'
import { UploadContext } from '@/context/upload-context'
import { useAuth } from '@/hooks/useAuth'
import { refreshVault } from '@/hooks/useVault'
import { createUploadQueue } from '@/lib/upload-service'
import { isActive, type UploadQueue } from '@/lib/uploads'
import { removeOrphanedFiles } from '@/lib/vault'

/** Owns the upload queue, its dialog and its progress tray for the whole app. */
export function UploadProvider({ children }: { children: ReactNode }) {
  const { user, mfaRequired } = useAuth()
  const client = useQueryClient()
  const userId = mfaRequired ? undefined : user?.id
  const [queue, setQueue] = useState<UploadQueue | null>(null)
  const [preset, setPreset] = useState<UploadPreset | null>(null)

  useEffect(() => {
    if (!userId) return
    const next = createUploadQueue(userId, () => void refreshVault(client))
    setQueue(next)
    const resume = () => next.resumeWaiting()
    const warn = (event: BeforeUnloadEvent) => {
      if (next.getSnapshot().some(isActive)) event.preventDefault()
    }
    window.addEventListener('online', resume)
    window.addEventListener('beforeunload', warn)
    // Housekeeping, well after the first screen has loaded.
    const tidy = setTimeout(() => void removeOrphanedFiles().catch(() => {}), 20_000)
    return () => {
      clearTimeout(tidy)
      window.removeEventListener('online', resume)
      window.removeEventListener('beforeunload', warn)
      next.dispose()
      setQueue(null)
      setPreset(null)
    }
  }, [userId, client])

  const openUpload = useCallback((next: UploadPreset = {}) => setPreset(next), [])
  const value = useMemo(() => ({ queue, openUpload }), [queue, openUpload])

  return (
    <UploadContext value={value}>
      {children}
      {queue ? (
        <>
          <DropOverlay onFiles={(files, folderId) => setPreset({ files, folderId })} disabled={preset !== null} />
          <UploadDialog preset={preset} onClose={() => setPreset(null)} queue={queue} />
          <UploadTray />
        </>
      ) : null}
    </UploadContext>
  )
}
