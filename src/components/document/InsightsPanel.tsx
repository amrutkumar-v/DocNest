import { useQueryClient } from '@tanstack/react-query'
import { Check, ScanText, Sparkles } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { InlineAlert } from '@/components/InlineAlert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/useToast'
import { refreshVault, useAction, useContents, useSimilar } from '@/hooks/useVault'
import { describeError } from '@/lib/db'
import { endOfDayIso, toDateInput, type Document, type DocumentPatch } from '@/lib/documents'
import type { ReadProgress } from '@/lib/reading/read-document'
import { pluralize } from '@/lib/utils'
import { deleteContents, downloadFile, updateDocuments } from '@/lib/vault'
import { classify, detectExpiry, extractDates, extractDetails, suggestTags, suggestTitle, summarize, type DateKind } from '@shared/text-analysis'

const KIND_LABELS: Record<DateKind, string> = { expiry: 'Expiry', renewal: 'Renewal', due: 'Due', issue: 'Issued or starts', birth: 'Birth', other: 'Date' }
const certainty = (value: number) => (value >= 0.8 ? 'Likely' : value >= 0.5 ? 'Possible' : 'Uncertain')
const showDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-[0.8125rem] font-semibold">{title}</h3>
      {children}
    </section>
  )
}

type InsightsPanelProps = { document: Document; onPage: (page: number) => void }

/**
 * What DocNest read in a document, and what it suggests doing about it.
 * Suggestions are labelled as such and never applied without a click.
 */
export function InsightsPanel({ document, onPage }: InsightsPanelProps) {
  const client = useQueryClient()
  const { notify } = useToast()
  const { data: contents, isPending } = useContents(document.id)
  const { data: similar = [] } = useSimilar(document.id)
  const { run: apply, busy } = useAction(updateDocuments, { success: 'Suggestion applied' })
  const { run: forget } = useAction(deleteContents, { success: 'Extracted text removed' })
  const [progress, setProgress] = useState<ReadProgress | 'starting' | null>(null)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  const insight = useMemo(() => {
    const pages = contents?.pages
    if (!pages?.length) return null
    const classification = classify(pages, document.file_name)
    const dates = extractDates(pages)
    return {
      classification, dates, expiry: detectExpiry(dates), title: suggestTitle(pages, document.file_name),
      tags: suggestTags(pages, classification), summary: summarize(pages), details: extractDetails(pages),
    }
  }, [contents, document.file_name])

  async function read() {
    controller.current = new AbortController()
    setProgress('starting')
    try {
      const [{ readAndStore }, file] = await Promise.all([import('@/lib/reading/read-document'), downloadFile(document.storage_path)])
      await readAndStore(
        { documentId: document.id, file, mime: document.mime_type, version: document.current_version },
        { signal: controller.current.signal, onProgress: setProgress },
      )
      await refreshVault(client)
    } catch (cause) {
      if (controller.current?.signal.aborted) return
      const locked = (cause as Error)?.name === 'PasswordProtected'
      notify({ tone: 'error', title: locked ? 'This PDF has a password, so its text cannot be read.' : describeError(cause, 'The document could not be read.') })
    } finally {
      setProgress(null)
    }
  }

  if (isPending) return <p role="status" className="py-6 text-sm text-muted-foreground">Loading…</p>

  const readButton = (label: string) => progress ? (
    <div className="flex items-center gap-3">
      <p role="status" className="text-sm text-muted-foreground">
        {progress === 'starting' ? 'Opening the file…' : progress.step === 'recognising' ? `Recognising text on page ${progress.page} of ${progress.pages}…` : `Reading page ${progress.page} of ${progress.pages}…`}
      </p>
      <Button size="sm" onClick={() => { controller.current?.abort(); setProgress(null) }}>Stop</Button>
    </div>
  ) : <Button variant={contents ? 'secondary' : 'primary'} size={contents ? 'sm' : 'md'} onClick={() => void read()}><ScanText aria-hidden="true" />{label}</Button>

  if (!contents) {
    return (
      <div className="space-y-3 py-2">
        <p className="text-sm leading-relaxed text-pretty text-muted-foreground">
          Reading a document makes its contents searchable and lets DocNest suggest a title, tags and an expiry date. It happens on this device. The text is stored only in your own vault.
        </p>
        {readButton('Read this document')}
      </div>
    )
  }

  if (!insight) {
    return (
      <div className="space-y-3 py-2">
        <p className="text-sm leading-relaxed text-muted-foreground">No readable text was found in this document. Handwriting, photos and low-quality scans often cannot be read.</p>
        {readButton('Try again')}
      </div>
    )
  }

  const { expiry, classification, title, tags, dates, details, summary } = insight
  const newTags = tags.filter((tag) => !document.tags.includes(tag))
  const suggestions: { key: string; label: string; value: string; note: string; page?: number; patch: DocumentPatch }[] = [
    ...(expiry && toDateInput(document.expires_at) !== expiry.iso ? [{
      key: 'expiry', label: 'Expiry date', value: showDate(expiry.iso), page: expiry.page, patch: { expires_at: endOfDayIso(expiry.iso) },
      note: `${certainty(expiry.confidence)}. From “${expiry.snippet}”${expiry.ambiguous ? '. Day and month could be swapped' : ''}`,
    }] : []),
    ...(classification.category !== 'Other' && classification.category !== document.category ? [{
      key: 'category', label: 'Category', value: classification.category, patch: { category: classification.category },
      note: `${certainty(classification.confidence)}. Mentions ${classification.evidence.slice(0, 3).join(', ')}`,
    }] : []),
    ...(title.source === 'document' && title.title !== document.title ? [{
      key: 'title', label: 'Title', value: title.title, note: 'Taken from the first page', patch: { title: title.title.slice(0, 200) },
    }] : []),
    ...(newTags.length ? [{
      key: 'tags', label: 'Tags', value: newTags.join(', '), note: 'Based on frequent words', patch: { tags: [...document.tags, ...newTags].slice(0, 20) },
    }] : []),
  ]
  const pageLink = (page: number) => <button type="button" onClick={() => onPage(page)} className="shrink-0 py-0.5 text-xs font-medium text-brand hover:underline">Page {page}</button>

  return (
    <div className="space-y-6">
      {contents.source !== 'embedded' ? (
        <InlineAlert tone="warning">
          {contents.source === 'ocr' ? 'This text was recognised from a picture' : 'Some pages were recognised from pictures'}
          {contents.ocr_confidence ? ` with about ${Math.round(contents.ocr_confidence)}% confidence` : ''}. Check important values against the original.
        </InlineAlert>
      ) : null}

      {suggestions.length ? (
        <Section title="Suggestions">
          <ul className="divide-y divide-border rounded-control border border-border">
            {suggestions.map((item) => (
              <li key={item.key} className="flex items-start gap-3 p-3">
                <Sparkles aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-muted-foreground">{item.label}</p>
                  <p className="text-sm font-medium break-words">{item.value}</p>
                  <p className="mt-0.5 text-xs leading-relaxed break-words text-muted-foreground">{item.note} {item.page ? pageLink(item.page) : null}</p>
                </div>
                <Button size="sm" disabled={busy} onClick={() => void apply([document.id], item.patch)}>
                  <Check aria-hidden="true" />Apply<span className="sr-only"> {item.label.toLowerCase()}</span>
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {summary.length ? (
        <Section title="Key sentences">
          <ul className="space-y-2">
            {summary.map((quote, index) => (
              <li key={index} className="flex items-start gap-3 text-sm leading-relaxed"><span className="min-w-0 flex-1 break-words">{quote.text}</span>{pageLink(quote.page)}</li>
            ))}
          </ul>
        </Section>
      ) : null}

      {details.length || dates.length ? (
        <Section title="Found in the text">
          <dl className="divide-y divide-border text-sm">
            {details.map((detail, index) => (
              <div key={`d${index}`} className="flex items-baseline gap-3 py-1.5">
                <dt className="w-32 shrink-0 text-muted-foreground">{detail.label}</dt>
                <dd className="min-w-0 flex-1 font-medium break-words">{detail.value}</dd>{pageLink(detail.page)}
              </div>
            ))}
            {dates.slice(0, 8).map((date) => (
              <div key={`${date.iso}${date.kind}`} className="flex items-baseline gap-3 py-1.5" title={date.snippet}>
                <dt className="w-32 shrink-0 text-muted-foreground">{KIND_LABELS[date.kind]}</dt>
                <dd className="min-w-0 flex-1 font-medium">{showDate(date.iso)} {date.confidence < 0.5 || date.ambiguous ? <Badge tone="warning">Uncertain</Badge> : null}</dd>{pageLink(date.page)}
              </div>
            ))}
          </dl>
        </Section>
      ) : null}

      {similar.length ? (
        <Section title="Similar documents">
          <ul className="space-y-1.5">
            {similar.map((other) => (
              <li key={other.id} className="flex items-center gap-2 text-sm">
                <Link to={`/documents/${other.id}`} className="min-w-0 flex-1 truncate font-medium hover:underline">{other.title}</Link>
                <Badge tone={other.kind === 'exact' ? 'warning' : 'neutral'}>{other.kind === 'exact' ? 'Same file' : `${Math.round(other.similarity * 100)}% alike`}</Badge>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <details className="text-sm">
        <summary className="cursor-pointer py-1 font-medium">Show the text ({pluralize(contents.pages.length, 'page')})</summary>
        <div className="mt-2 max-h-80 space-y-4 overflow-y-auto rounded-control border border-border p-3">
          {contents.pages.map((page) => <div key={page.n}><p className="text-xs font-medium text-muted-foreground">Page {page.n}</p><p className="mt-1 text-xs leading-relaxed break-words whitespace-pre-wrap">{page.text}</p></div>)}
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
        {readButton('Read again')}
        {!progress ? <Button variant="ghost" size="sm" onClick={() => void forget(document.id)}>Remove extracted text</Button> : null}
      </div>
    </div>
  )
}
