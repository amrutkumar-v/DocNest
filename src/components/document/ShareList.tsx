import { Link2 } from 'lucide-react'
import { Link } from 'react-router-dom'

import { EmptyState } from '@/components/EmptyState'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useAction, useShares } from '@/hooks/useVault'
import { formatDateTime, pluralize } from '@/lib/utils'
import { revokeShare, shareState } from '@/lib/vault'

/** Links that were created, for one document or for all of them. */
export function ShareList({ documentId }: { documentId?: string }) {
  const { data: shares, isPending } = useShares(documentId)
  const { run: revoke, busy } = useAction(revokeShare, { success: 'Link revoked. It stopped working immediately.', error: 'The link could not be revoked. It still works; try again.' })
  if (isPending) return <p role="status" className="p-5 text-sm text-muted-foreground">Loading…</p>
  if (!shares?.length) {
    return <EmptyState icon={Link2} title="Not shared" description="Create a link that expires on its own. You can revoke it at any moment." compact />
  }
  return (
    <ul className="divide-y divide-border">
      {shares.map((share) => {
        const state = shareState(share)
        return (
          <li key={share.id} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-sm font-medium">
                <span className="truncate">
                  {documentId ? (share.label ?? 'Shared link') : <Link to={`/documents/${share.document_id}?tab=sharing`} className="hover:underline">{share.documents?.title ?? 'Document'}</Link>}
                </span>
                <Badge tone={state === 'active' ? 'success' : 'neutral'}>{state === 'active' ? 'Active' : state === 'used up' ? 'View limit reached' : state === 'expired' ? 'Expired' : 'Revoked'}</Badge>
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {!documentId && share.label ? `${share.label} · ` : ''}
                {pluralize(share.view_count, 'view')}{share.max_views ? ` of ${share.max_views}` : ''}
                {share.last_viewed_at ? `, last ${formatDateTime(share.last_viewed_at)}` : ''} · {state === 'expired' ? 'expired' : 'expires'} {formatDateTime(share.expires_at)}
              </p>
            </div>
            {state === 'active' ? <Button variant="danger-ghost" size="sm" disabled={busy} onClick={() => void revoke(share.id)}>Revoke</Button> : null}
          </li>
        )
      })}
    </ul>
  )
}
