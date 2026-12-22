import { History } from 'lucide-react'
import { Link } from 'react-router-dom'

import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useActivity } from '@/hooks/useVault'
import { formatDateTime } from '@/lib/utils'
import type { ActivityEntry } from '@/lib/vault'

const text = (value: unknown) => (typeof value === 'string' ? value : '')

/** One line about what happened, without the document's name. */
export function describeActivity({ action, detail }: ActivityEntry): string {
  switch (action) {
    case 'document.added': return 'Added'
    case 'document.renamed': return `Renamed from “${text(detail.from)}”`
    case 'document.moved': return detail.folder ? `Moved to ${text(detail.folder)}` : 'Moved out of its folder'
    case 'document.organized': return `Filed under ${text(detail.category)}${Array.isArray(detail.tags) && detail.tags.length ? `, tagged ${detail.tags.join(', ')}` : ''}`
    case 'document.expiry_changed': return detail.expires_at ? `Expiry date set to ${new Date(text(detail.expires_at)).toLocaleDateString()}` : 'Expiry date removed'
    case 'document.version_added': return `Version ${String(detail.version)} added`
    case 'document.version_restored': return `Version ${String(detail.version)} restored`
    case 'document.trashed': return 'Moved to the recycle bin'
    case 'document.restored': return 'Restored from the recycle bin'
    case 'document.deleted': return 'Deleted for good'
    case 'share.created': return `Shared until ${new Date(text(detail.expires_at)).toLocaleDateString()}${detail.passcode ? ', with a passcode' : ''}`
    case 'share.viewed': return `Opened through a shared link${detail.label ? ` (${text(detail.label)})` : ''}`
    case 'share.revoked': return 'Shared link revoked'
    case 'share.locked': return 'Shared link locked after too many wrong passcodes'
    case 'reminder.created': return 'Reminder created'
    case 'reminder.completed': return 'Reminder completed'
    case 'token.created': return `Assistant access created: ${text(detail.name)}`
    case 'token.revoked': return `Assistant access revoked: ${text(detail.name)}`
    case 'account.signed_in': return 'Signed in'
    case 'account.password_changed': return 'Password changed'
    case 'account.mfa_enabled': return 'Two-step verification turned on'
    case 'account.mfa_disabled': return 'Two-step verification turned off'
    case 'account.exported': return 'Backup downloaded'
    case 'account.sessions_ended': return 'Other devices signed out'
    default: return action.replace(/[._]/g, ' ')
  }
}

const ACTORS: Record<ActivityEntry['actor'], string | null> = { user: null, jarvis: 'Assistant', visitor: 'Visitor', system: 'Automatic' }

export function ActivityList({ documentId }: { documentId?: string }) {
  const { data, isPending, isError, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useActivity(documentId)
  if (isPending) return <p role="status" className="p-5 text-sm text-muted-foreground">Loading…</p>
  if (isError) return <ErrorState title="Activity could not be loaded" description="Check your connection and try again." onRetry={() => void refetch()} className="border-0" />
  const entries = data.pages.flat()
  if (!entries.length) return <EmptyState icon={History} title="No activity yet" description="Changes, shared-link visits and sign-ins are listed here." compact />
  return (
    <>
      <ul className="divide-y divide-border">
        {entries.map((entry) => {
          const title = text(entry.detail.title)
          return (
            <li key={entry.id} className="flex items-start gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm break-words">{describeActivity(entry)}</p>
                {!documentId && title ? (
                  <p className="truncate text-xs text-muted-foreground">{entry.document_id ? <Link to={`/documents/${entry.document_id}`} className="hover:underline">{title}</Link> : title}</p>
                ) : null}
              </div>
              {ACTORS[entry.actor] ? <Badge>{ACTORS[entry.actor]}</Badge> : null}
              <time dateTime={entry.created_at} className="shrink-0 pt-0.5 text-xs text-subtle-foreground">{formatDateTime(entry.created_at)}</time>
            </li>
          )
        })}
      </ul>
      {hasNextPage ? <div className="flex justify-center border-t border-border p-3"><Button size="sm" disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>Show more</Button></div> : null}
    </>
  )
}
