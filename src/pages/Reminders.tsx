import { BellPlus, CalendarClock } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'

import { ReminderDialog } from '@/components/document/ReminderDialog'
import { isOverdue, NoReminders, ReminderList } from '@/components/document/ReminderList'
import { ExpiryBadge } from '@/components/documents/ExpiryBadge'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import { DocumentRowSkeleton } from '@/components/ui/skeleton'
import { usePageTitle } from '@/hooks/usePageTitle'
import { useDocumentList, useReminders } from '@/hooks/useVault'
import type { DocumentHit } from '@/lib/documents'

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

function ExpiryRows({ documents }: { documents: DocumentHit[] }) {
  return (
    <ul className="divide-y divide-border border-t border-border">
      {documents.map((document) => (
        <li key={document.id} className="flex items-center gap-3 px-4 py-3">
          <Link to={`/documents/${document.id}`} className="min-w-0 flex-1 truncate text-sm font-medium hover:underline">{document.title}</Link>
          <ExpiryBadge expiresAt={document.expires_at} />
        </li>
      ))}
    </ul>
  )
}

/** Everything with a date: reminders on one side, expiring documents on the other. */
export default function Reminders() {
  usePageTitle('Reminders')
  const [creating, setCreating] = useState(false)
  const [showDone, setShowDone] = useState(false)
  const active = useReminders({ status: 'active' })
  const done = useReminders({ status: 'completed' })
  const [range] = useState(() => ({ from: inDays(0), to: inDays(90) }))
  const expired = useDocumentList({ expiry: 'expired', sort: 'expiry' }, 50)
  const upcoming = useDocumentList({ expiresFrom: range.from, expiresTo: range.to, sort: 'expiry' }, 50)

  const reminders = active.data ?? []
  const overdue = reminders.filter((reminder) => isOverdue(reminder))
  const next = reminders.filter((reminder) => !isOverdue(reminder))
  const group = (title: string, items: typeof reminders) => items.length ? (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle><span className="text-xs text-subtle-foreground">{items.length}</span></CardHeader>
      <div className="border-t border-border"><ReminderList reminders={items} /></div>
    </Card>
  ) : null

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reminders" description="What is due, what is overdue and which documents run out next."
        actions={<Button variant="primary" onClick={() => setCreating(true)}><BellPlus aria-hidden="true" />New reminder</Button>}
      />
      <div className="grid items-start gap-4 lg:grid-cols-5 lg:gap-5">
        <section aria-label="Reminders" className="min-w-0 space-y-4 lg:col-span-3">
          {active.isPending ? <Card><DocumentRowSkeleton /><DocumentRowSkeleton /></Card> : active.isError ? (
            <ErrorState title="Reminders could not be loaded" description="Check your connection and try again." onRetry={() => void active.refetch()} />
          ) : reminders.length ? (
            <>{group('Overdue', overdue)}{group('Coming up', next)}</>
          ) : <Card><NoReminders description="Create one for a renewal, a payment or a yearly check." /></Card>}
          {done.data?.length ? (
            <>
              <Button variant="ghost" size="sm" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide' : 'Show'} completed ({done.data.length})</Button>
              {showDone ? group('Completed', done.data) : null}
            </>
          ) : null}
        </section>
        <section aria-label="Expiring documents" className="min-w-0 space-y-4 lg:col-span-2">
          {expired.data?.length ? (
            <Card><CardHeader><CardTitle>Expired documents</CardTitle><span className="text-xs text-subtle-foreground">{expired.data[0].total_count}</span></CardHeader><ExpiryRows documents={expired.data} /></Card>
          ) : null}
          <Card>
            <CardHeader><CardTitle>Expiring documents</CardTitle><span className="text-xs text-subtle-foreground">Next 90 days</span></CardHeader>
            {upcoming.data?.length ? <ExpiryRows documents={upcoming.data} /> : (
              <EmptyState icon={CalendarClock} title="Nothing expires soon" description="Documents with an expiry date appear here 90 days ahead." compact className="border-t border-border" />
            )}
          </Card>
        </section>
      </div>
      {creating ? <ReminderDialog draft={{}} onClose={() => setCreating(false)} /> : null}
    </div>
  )
}
