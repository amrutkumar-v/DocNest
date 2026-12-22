import { CloudOff } from 'lucide-react'
import { useSyncExternalStore } from 'react'

const subscribe = (listener: () => void) => {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}
export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine)

export function OfflineBanner() {
  if (useOnline()) return null
  return (
    <p role="status" className="flex items-center justify-center gap-2 bg-warning-subtle px-4 py-2 text-center text-[0.8125rem] text-warning-foreground">
      <CloudOff aria-hidden="true" className="size-4 shrink-0" />
      You are offline. Uploads continue when the connection is back.
    </p>
  )
}
