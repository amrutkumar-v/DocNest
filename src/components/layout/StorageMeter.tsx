import { useStorageUsage } from '@/hooks/useVault'
import { cn, formatBytes } from '@/lib/utils'

/** How much of the account's storage is used, including versions and the bin. */
export function StorageMeter({ className }: { className?: string }) {
  const { data } = useStorageUsage()
  if (!data) return null
  const share = Math.min(1, data.used / data.quota)
  return (
    <div className={className}>
      <div
        role="meter" aria-label="Storage used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}
        className="h-1.5 overflow-hidden rounded-full bg-surface-muted"
      >
        <div className={cn('h-full rounded-full', share > 0.9 ? 'bg-destructive' : share > 0.75 ? 'bg-warning' : 'bg-brand')} style={{ width: `${Math.max(share * 100, data.used ? 1.5 : 0)}%` }} />
      </div>
      <p className="mt-1.5 text-xs text-subtle-foreground">{formatBytes(data.used)} of {formatBytes(data.quota)} used</p>
    </div>
  )
}
