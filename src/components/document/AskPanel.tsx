import { useQueries } from '@tanstack/react-query'
import { Cpu, Quote as QuoteIcon } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'

import { Field } from '@/components/Field'
import { InlineAlert } from '@/components/InlineAlert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useDeviceSettings } from '@/lib/device-settings'
import { askLocalModel, LocalModelUnavailable, type LocalAnswer } from '@/lib/reading/local-model'
import { pluralize } from '@/lib/utils'
import { getContents } from '@/lib/vault'
import { answerQuestion, type Passage } from '@shared/text-analysis'

type Found = Passage & { documentId: string; title: string; ocr: boolean }
type Result = { question: string; status: 'found' | 'weak' | 'none'; passages: Found[] }

type AskPanelProps = {
  documents: { id: string; title: string }[]
  /** Shows a page in the preview beside the panel, when there is one. */
  onPage?: (page: number) => void
}

/**
 * Answers from the documents' own words.
 *
 * Every answer is a quotation with its page. A model on this computer may
 * rephrase it, but the quotations always stay visible beside it.
 */
export function AskPanel({ documents, onPage }: AskPanelProps) {
  const { localModel, localModelName } = useDeviceSettings()
  const [question, setQuestion] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [phrased, setPhrased] = useState<LocalAnswer | 'working' | 'unavailable' | null>(null)
  const queries = useQueries({ queries: documents.map(({ id }) => ({ queryKey: ['contents', id], queryFn: () => getContents(id) })) })

  const loading = queries.some((query) => query.isPending)
  const readable = documents.flatMap((document, index) => {
    const contents = queries[index]?.data
    return contents?.pages.length ? [{ ...document, pages: contents.pages }] : []
  })
  const unread = documents.length - readable.length

  async function ask(event: FormEvent) {
    event.preventDefault()
    const asked = question.trim()
    if (!asked) return
    const answers = readable.map((document) => ({ document, answer: answerQuestion(asked, document.pages) }))
    const rank = { found: 2, weak: 1, none: 0 }
    const status = answers.reduce<Result['status']>((best, { answer }) => (rank[answer.status] > rank[best] ? answer.status : best), 'none')
    const passages = answers
      .filter(({ answer }) => answer.status === status)
      .flatMap(({ document, answer }) => answer.passages.map((passage) => ({
        ...passage, documentId: document.id, title: document.title, ocr: Boolean(document.pages.find((page) => page.n === passage.page)?.ocr),
      })))
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
    setResult({ question: asked, status, passages })
    setPhrased(null)
    if (!localModel || !localModelName || status !== 'found') return
    setPhrased('working')
    try {
      const involved = readable.filter((document) => passages.some((passage) => passage.documentId === document.id))
      setPhrased(await askLocalModel(localModelName, asked, passages, involved.flatMap((document) => document.pages)))
    } catch (cause) {
      setPhrased(cause instanceof LocalModelUnavailable ? 'unavailable' : null)
    }
  }

  if (loading) return <p role="status" className="py-6 text-sm text-muted-foreground">Loading…</p>
  if (!readable.length) {
    return (
      <p className="py-6 text-sm leading-relaxed text-muted-foreground">
        {documents.length === 1 ? 'The text of this document has not been read yet. Open Insights and choose “Read this document”.' : 'None of these documents has been read yet. Open one and read it under Insights.'}
      </p>
    )
  }

  return (
    <div className="space-y-4">
      <form onSubmit={(event) => void ask(event)}>
        <Field label={documents.length === 1 ? 'Ask about this document' : `Ask about ${pluralize(readable.length, 'document')}`} hint="Answers are quoted from the text. Nothing leaves this device.">
          {(control) => (
            <div className="flex gap-2">
              <Input {...control} value={question} maxLength={300} placeholder="When does the policy end?" onChange={(event) => setQuestion(event.target.value)} />
              <Button type="submit" variant="primary" disabled={!question.trim()}>Ask</Button>
            </div>
          )}
        </Field>
      </form>
      {unread ? <p className="text-xs text-muted-foreground">{pluralize(unread, 'document')} left out because {unread === 1 ? 'it has' : 'they have'} no readable text.</p> : null}

      {result ? (
        <section aria-live="polite" aria-label="Answer" className="space-y-3">
          {phrased === 'working' ? <p className="text-sm text-muted-foreground">Your local model is writing an answer…</p> : null}
          {phrased === 'unavailable' ? <p className="text-xs text-muted-foreground">Your local model did not respond, so here are the passages themselves.</p> : null}
          {phrased && typeof phrased === 'object' ? (
            <div className="rounded-control border border-brand-border bg-brand-subtle p-3">
              <p className="flex items-center gap-1.5 text-xs font-medium text-brand-subtle-foreground"><Cpu aria-hidden="true" className="size-3.5" />Written by {localModelName} on this computer. Check it against the quotes.</p>
              <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-wrap">{phrased.text}</p>
              {phrased.unsupported.length ? <InlineAlert tone="warning" className="mt-2">Not in the document: {phrased.unsupported.join(', ')}. Do not rely on this answer.</InlineAlert> : null}
            </div>
          ) : null}
          <p className="text-sm font-medium">
            {result.status === 'none' ? 'The text does not seem to mention this.' : result.status === 'weak' ? 'No clear answer. The closest passages are:' : 'The document says:'}
          </p>
          <ul className="space-y-2">
            {result.passages.map((passage, index) => (
              <li key={index} className="rounded-control border border-border p-3">
                <blockquote className="flex gap-2 text-sm leading-relaxed">
                  <QuoteIcon aria-hidden="true" className="mt-1 size-3.5 shrink-0 text-subtle-foreground" />
                  <span className="min-w-0 break-words">{passage.text}</span>
                </blockquote>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 pl-[1.375rem] text-xs text-muted-foreground">
                  {onPage ? (
                    <button type="button" className="py-1 font-medium text-brand hover:underline" onClick={() => onPage(passage.page)}>Page {passage.page}</button>
                  ) : (
                    <Link className="py-1 font-medium text-brand hover:underline" to={`/documents/${passage.documentId}?page=${passage.page}`}>{passage.title}, page {passage.page}</Link>
                  )}
                  {passage.ocr ? <span>Read from a scan, so check the original</span> : null}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}

export function AskDialog({ open, onOpenChange, documents }: { open: boolean; onOpenChange: (open: boolean) => void; documents: { id: string; title: string }[] }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Ask your documents</DialogTitle>
          <DialogDescription className="line-clamp-2">{documents.map((document) => document.title).join(', ')}</DialogDescription>
        </DialogHeader>
        {open ? <AskPanel documents={documents} /> : null}
      </DialogContent>
    </Dialog>
  )
}
