import { FileUp } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

type DropOverlayProps = { onFiles: (files: File[], folderId: string | null) => void; disabled: boolean }

const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false

/** Accepts files dropped anywhere in the window, not just on a small target. */
export function DropOverlay({ onFiles, disabled }: DropOverlayProps) {
  const [visible, setVisible] = useState(false)
  const depth = useRef(0)

  useEffect(() => {
    if (disabled) return
    const enter = (event: DragEvent) => {
      if (!carriesFiles(event)) return
      depth.current += 1
      setVisible(true)
    }
    const leave = (event: DragEvent) => {
      if (!carriesFiles(event)) return
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) setVisible(false)
    }
    // Without this the browser would navigate away to the dropped file.
    const over = (event: DragEvent) => carriesFiles(event) && event.preventDefault()
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event)) return
      event.preventDefault()
      depth.current = 0
      setVisible(false)
      const files = Array.from(event.dataTransfer?.files ?? [])
      if (files.length) onFiles(files, new URLSearchParams(window.location.search).get('folder'))
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [onFiles, disabled])

  if (!visible || disabled) return null
  return (
    <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-6 backdrop-blur-sm">
      <div className="flex flex-col items-center rounded-panel border-2 border-dashed border-brand bg-surface px-12 py-10 text-center shadow-popover">
        <FileUp aria-hidden="true" className="size-8 text-brand" />
        <p className="mt-3 text-base font-semibold">Drop to add to your vault</p>
      </div>
    </div>
  )
}
