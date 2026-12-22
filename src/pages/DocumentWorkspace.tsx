import { ArrowLeft, BellPlus, Download, FileX2, Link2, Star } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { ActivityList } from '@/components/document/ActivityList'
import { AskPanel } from '@/components/document/AskPanel'
import { InsightsPanel } from '@/components/document/InsightsPanel'
import { Preview } from '@/components/document/Preview'
import { ReminderDialog } from '@/components/document/ReminderDialog'
import { NoReminders, ReminderList } from '@/components/document/ReminderList'
import { ShareList } from '@/components/document/ShareList'
import { VersionsPanel } from '@/components/document/VersionsPanel'
import { ExpiryBadge } from '@/components/documents/ExpiryBadge'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { LoadingLabel, Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { DetailsForm } from '@/components/vault/DetailsForm'
import { DocumentMenu, useDownload } from '@/components/vault/DocumentMenu'
import { ShareDialog } from '@/components/vault/ShareDialog'
import { usePageTitle } from '@/hooks/usePageTitle'
import { useAction, useDocument, useFile, useReminders } from '@/hooks/useVault'
import { toDateInput, type Document } from '@/lib/documents'
import { cn, formatBytes, formatDateTime } from '@/lib/utils'
import { markOpened, restoreDocuments, updateDocuments } from '@/lib/vault'

const TABS = [['details', 'Details'], ['insights', 'Insights'], ['ask', 'Ask'], ['versions', 'Versions'], ['sharing', 'Sharing'], ['reminders', 'Reminders'], ['activity', 'Activity']] as const

function DocumentReminders({ document }: { document: Document }) {
  const { data: reminders = [] } = useReminders({ documentId: document.id })
  const [creating, setCreating] = useState(false)
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{document.expires_at ? 'You are also reminded before the expiry date.' : 'Set an expiry date under Details for automatic reminders.'}</p>
        <Button size="sm" onClick={() => setCreating(true)}><BellPlus aria-hidden="true" />Add reminder</Button>
      </div>
      <div className="rounded-control border border-border">
        {reminders.length ? <ReminderList reminders={reminders} linkDocuments={false} /> : <NoReminders description="Add one for a renewal, a payment or anything else about this document." />}
      </div>
      {creating ? (
        <ReminderDialog
          onClose={() => setCreating(false)}
          draft={{ document_id: document.id, title: document.expires_at ? `Renew ${document.title}`.slice(0, 200) : '', kind: document.expires_at ? 'renewal' : 'custom', anchor_date: toDateInput(document.expires_at) || undefined }}
        />
      ) : null}
    </div>
  )
}

/** One document: its contents on one side, everything about it on the other. */
export default function DocumentWorkspace() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { data: document, isPending, isError, refetch } = useDocument(id)
  const file = useFile(document?.storage_path)
  const [target, setTarget] = useState({ page: Number(params.get('page')) || undefined, jump: 0 })
  const [sharing, setSharing] = useState(false)
  const previewBox = useRef<HTMLDivElement>(null)
  const { run: update } = useAction(updateDocuments)
  const { run: restore } = useAction(restoreDocuments, { success: 'Restored' })
  const { run: download } = useDownload()
  usePageTitle(document?.title ?? 'Document')

  const openedId = document && !document.deleted_at ? document.id : undefined
  useEffect(() => {
    if (openedId) void markOpened(openedId).catch(() => {})
  }, [openedId])
  const goToPage = useCallback((page: number) => {
    setTarget((previous) => ({ page, jump: previous.jump + 1 }))
    previewBox.current?.scrollIntoView({ block: 'nearest' })
  }, [])

  if (isPending) {
    return <div className="grid gap-5 lg:grid-cols-2"><LoadingLabel>Opening the document</LoadingLabel><Skeleton className="h-[70vh]" /><Skeleton className="h-80" /></div>
  }
  if (isError) return <ErrorState title="This document could not be loaded" description="Check your connection and try again." onRetry={() => void refetch()} />
  if (!document) {
    return (
      <EmptyState
        icon={FileX2} title="Document not found" description="It may have been deleted, or it belongs to another account." className="rounded-panel border border-border bg-surface shadow-card"
        action={<Button asChild variant="primary"><Link to="/documents">Back to documents</Link></Button>}
      />
    )
  }

  const tab = TABS.some(([value]) => value === params.get('tab')) ? params.get('tab')! : 'details'
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2">
        <Button variant="ghost" size="icon" className="-ml-2 shrink-0" onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/documents'))}>
          <ArrowLeft aria-hidden="true" /><span className="sr-only">Back</span>
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold tracking-tight break-words sm:text-2xl">{document.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {document.expires_at ? <ExpiryBadge expiresAt={document.expires_at} /> : null}
            <span>{document.category} · {formatBytes(document.file_size)} · Added {formatDateTime(document.created_at)}</span>
          </p>
        </div>
        {!document.deleted_at ? (
          <div className="flex shrink-0 items-center gap-1">
            <Button variant="ghost" size="icon" aria-pressed={document.is_favorite} onClick={() => void update([document.id], { is_favorite: !document.is_favorite })}>
              <Star aria-hidden="true" className={cn(document.is_favorite && 'fill-warning text-warning')} /><span className="sr-only">Favourite</span>
            </Button>
            <Button className="hidden sm:inline-flex" onClick={() => void download(document)}><Download aria-hidden="true" />Download</Button>
            <Button variant="primary" className="hidden sm:inline-flex" onClick={() => setSharing(true)}><Link2 aria-hidden="true" />Share</Button>
            <DocumentMenu document={document} className="size-10" onTrashed={() => void navigate('/documents')} onDuplicated={(copy) => void navigate(`/documents/${copy.id}`)} />
          </div>
        ) : null}
      </div>

      {document.deleted_at ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border bg-warning-subtle px-4 py-2.5 text-sm text-warning-foreground">
          This document is in the recycle bin.<Button size="sm" onClick={() => void restore([document.id])}>Restore</Button>
        </div>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <Card ref={previewBox} className="flex h-[60vh] min-h-80 scroll-mt-20 flex-col overflow-hidden lg:sticky lg:top-20 lg:h-[calc(100dvh-7rem)]">
          {file.data ? (
            <Preview file={file.data} mime={document.mime_type} name={document.title} page={target.page} jump={target.jump} onDownload={() => void download(document)} />
          ) : file.isError ? (
            <ErrorState title="The file could not be opened" description="Check your connection and try again." onRetry={() => void file.refetch()} className="border-0" />
          ) : <p role="status" className="py-20 text-center text-sm text-muted-foreground">Loading the file…</p>}
        </Card>

        {document.deleted_at ? null : (
          <Card className="min-w-0">
            <Tabs value={tab} onValueChange={(value) => setParams({ tab: value }, { replace: true })}>
              <TabsList aria-label="About this document" className="px-2">{TABS.map(([value, label]) => <TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}</TabsList>
              {/* Kept mounted, so looking at another tab does not lose unsaved edits. */}
              <TabsContent value="details" forceMount className="p-4 data-[state=inactive]:hidden sm:p-5"><DetailsForm key={document.updated_at} document={document} /></TabsContent>
              <TabsContent value="insights" className="p-4 sm:p-5"><InsightsPanel document={document} onPage={goToPage} /></TabsContent>
              <TabsContent value="ask" className="p-4 sm:p-5"><AskPanel documents={[document]} onPage={goToPage} /></TabsContent>
              <TabsContent value="versions" className="p-4 sm:p-5"><VersionsPanel document={document} /></TabsContent>
              <TabsContent value="sharing">
                <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
                  <p className="text-sm text-muted-foreground">Links always end on their own.</p>
                  <Button size="sm" onClick={() => setSharing(true)}><Link2 aria-hidden="true" />Create link</Button>
                </div>
                <ShareList documentId={document.id} />
              </TabsContent>
              <TabsContent value="reminders" className="p-4 sm:p-5"><DocumentReminders document={document} /></TabsContent>
              <TabsContent value="activity"><ActivityList documentId={document.id} /></TabsContent>
            </Tabs>
          </Card>
        )}
      </div>
      <ShareDialog open={sharing} onOpenChange={setSharing} document={document} />
    </div>
  )
}
