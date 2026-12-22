import { ArrowRight, CalendarClock, FileText, FolderOpen, HardDrive, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { AddDocumentButton } from '@/components/AddDocumentButton'
import { isOverdue, ReminderList } from '@/components/document/ReminderList'
import { ExpiryBadge } from '@/components/documents/ExpiryBadge'
import { FileTypeIcon } from '@/components/documents/FileTypeIcon'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { PageHeader } from '@/components/layout/PageHeader'
import { StatCard } from '@/components/StatCard'
import { Button } from '@/components/ui/button'
import { Card, CardHeader, CardTitle } from '@/components/ui/card'
import { DocumentRowSkeleton, LoadingLabel, StatCardSkeleton } from '@/components/ui/skeleton'
import { useAuth } from '@/hooks/useAuth'
import { usePageTitle } from '@/hooks/usePageTitle'
import { useDocumentList, useReminders, useStorageUsage, useVaultStats } from '@/hooks/useVault'
import { EXPIRY_WARNING_DAYS } from '@/lib/documents'
import { getDashboardGreeting } from '@/lib/greeting'
import { ExpiryEmptyIcon } from '@/lib/icons'
import { getUserFirstName } from '@/lib/user'
import { formatBytes, formatDate, pluralize } from '@/lib/utils'

function Panel({ title, to, icon, className, children }: { title: string; to: string; icon?: LucideIcon; className?: string; children: ReactNode }) {
  const Icon = icon ?? ArrowRight
  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <Button asChild variant="ghost" size="sm" className="-my-1.5 -mr-2">
          <Link to={to}>View all<span className="sr-only"> {title.toLowerCase()}</span><Icon aria-hidden="true" /></Link>
        </Button>
      </CardHeader>
      <div className="border-t border-border">{children}</div>
    </Card>
  )
}

/** What is stored, what needs attention, and how to add more. */
export default function Dashboard() {
  usePageTitle()
  const { user } = useAuth()
  const stats = useVaultStats()
  const { data: usage } = useStorageUsage()
  const recent = useDocumentList({ sort: 'newest' }, 6)
  const expired = useDocumentList({ expiry: 'expired', sort: 'expiry' }, 5)
  const soon = useDocumentList({ expiry: 'soon', sort: 'expiry' }, 5)
  const { data: reminders = [] } = useReminders({ status: 'active' })
  const vault = stats.data
  const attention = [...(expired.data ?? []), ...(soon.data ?? [])].slice(0, 6)
  const needing = (vault?.expiring ?? 0) + (vault?.overdue ?? 0)
  const overdueReminders = reminders.filter((reminder) => isOverdue(reminder)).length

  return (
    <div className="space-y-6 lg:space-y-8">
      <PageHeader
        title={getDashboardGreeting(getUserFirstName(user))}
        description="Your important documents, all in one place."
        actions={<AddDocumentButton className="hidden sm:inline-flex" />}
      />

      {stats.isError ? (
        <ErrorState title="Your vault could not be loaded" description="Check your connection and try again. Nothing in it has changed." onRetry={() => void stats.refetch()} />
      ) : (
        <section aria-label="Vault overview" className="grid grid-cols-2 gap-3 lg:gap-4 xl:grid-cols-4">
          {!vault ? Array.from({ length: 4 }, (_, index) => <StatCardSkeleton key={index} />) : (
            <>
              <StatCard label="Documents" value={vault.documents} icon={FolderOpen} hint={vault.added_30d ? `${vault.added_30d} added in the last 30 days.` : 'Nothing added in the last 30 days.'} />
              <StatCard
                label="Needs attention" value={needing} icon={CalendarClock} tone={needing ? 'warning' : 'neutral'}
                hint={needing ? `${vault.overdue} expired, ${vault.expiring} within ${EXPIRY_WARNING_DAYS} days.` : `Nothing expires within ${EXPIRY_WARNING_DAYS} days.`}
              />
              <StatCard
                label="Reminders" value={reminders.length} icon={ExpiryEmptyIcon} tone={overdueReminders ? 'warning' : 'neutral'}
                hint={overdueReminders ? `${overdueReminders} overdue.` : reminders.length ? 'All on schedule.' : 'None set.'}
              />
              <StatCard label="Storage" value={formatBytes(usage?.used ?? 0)} icon={HardDrive} hint={usage ? `Of ${formatBytes(usage.quota)}, versions included.` : undefined} />
            </>
          )}
        </section>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-5 lg:gap-5">
        <Panel title="Recent documents" to="/documents" className="min-w-0 lg:col-span-3">
          {recent.isPending ? (
            <div className="divide-y divide-border"><LoadingLabel>Loading your recent documents</LoadingLabel>{Array.from({ length: 4 }, (_, index) => <DocumentRowSkeleton key={index} />)}</div>
          ) : !recent.data?.length ? (
            <EmptyState icon={FileText} title="No documents yet" description="Add your first document and it will appear here." action={<AddDocumentButton label="Add your first document" />} compact />
          ) : (
            <ul className="divide-y divide-border">
              {recent.data.map((document) => (
                <li key={document.id} className="relative flex items-center gap-3 px-5 py-3 transition-colors duration-[140ms] hover:bg-surface-hover">
                  <FileTypeIcon document={document} />
                  <div className="min-w-0 flex-1">
                    <Link to={`/documents/${document.id}`} title={document.title} className="block truncate text-sm font-medium after:absolute after:inset-0">{document.title}</Link>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">{document.category} · {formatBytes(document.file_size)}</p>
                  </div>
                  <span className="hidden shrink-0 text-xs text-subtle-foreground sm:inline">{formatDate(document.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
          {vault?.unread_text ? (
            <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
              {pluralize(vault.unread_text, 'document')} not read yet, so {vault.unread_text === 1 ? 'its' : 'their'} contents are not searchable. Open one and choose Insights.
            </p>
          ) : null}
        </Panel>

        <div className="min-w-0 space-y-4 lg:col-span-2 lg:space-y-5">
          <Panel title="Expiring" to="/reminders">
            {expired.isPending || soon.isPending ? <><DocumentRowSkeleton /><DocumentRowSkeleton /></> : !attention.length ? (
              <EmptyState
                icon={ExpiryEmptyIcon} compact title={vault?.documents ? 'Nothing expiring soon' : 'Nothing to track yet'}
                description={vault?.documents ? `No document runs out within ${EXPIRY_WARNING_DAYS} days.` : 'Give a document an expiry date and DocNest keeps an eye on it.'}
              />
            ) : (
              <ul className="divide-y divide-border">
                {attention.map((document) => (
                  <li key={document.id} className="relative px-5 py-3 hover:bg-surface-hover">
                    <Link to={`/documents/${document.id}`} title={document.title} className="block truncate text-sm font-medium after:absolute after:inset-0">{document.title}</Link>
                    <div className="mt-1.5"><ExpiryBadge expiresAt={document.expires_at} /></div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          {reminders.length ? <Panel title="Next reminders" to="/reminders"><ReminderList reminders={reminders.slice(0, 4)} /></Panel> : null}
        </div>
      </div>
    </div>
  )
}
