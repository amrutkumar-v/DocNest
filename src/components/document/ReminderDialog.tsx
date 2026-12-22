import { useState, type FormEvent } from 'react'

import { Field } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, Textarea } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { useAction, useDocumentList, usePreferences } from '@/hooks/useVault'
import { toDateInput } from '@/lib/documents'
import { deviceTimezone } from '@/lib/notifications'
import { cn } from '@/lib/utils'
import { saveReminder, type Recurrence, type Reminder } from '@/lib/vault'

const LEADS = [[0, 'On the day'], [1, '1 day before'], [7, '1 week before'], [30, '30 days before'], [90, '90 days before']] as const
const UNITS: Record<Exclude<Recurrence, 'none'>, string> = { daily: 'days', weekly: 'weeks', monthly: 'months', yearly: 'years' }

export type ReminderDraft = Partial<Pick<Reminder, 'id' | 'document_id' | 'kind' | 'title' | 'notes' | 'anchor_date' | 'due_time' | 'lead_days' | 'recurrence' | 'recurrence_interval' | 'timezone' | 'due_date'>>

/** Creates or edits a reminder. Mounted per use, so it always starts fresh. */
export function ReminderDialog({ draft, onClose }: { draft: ReminderDraft; onClose: () => void }) {
  const { data: preferences } = usePreferences()
  const { data: documents = [] } = useDocumentList({ sort: 'name-asc' }, 100)
  const [title, setTitle] = useState(draft.title ?? '')
  const [kind, setKind] = useState(draft.kind ?? 'custom')
  const [documentId, setDocumentId] = useState(draft.document_id ?? '')
  const [date, setDate] = useState(draft.due_date ?? draft.anchor_date ?? toDateInput(new Date(Date.now() + 86_400_000).toISOString()))
  const [time, setTime] = useState((draft.due_time ?? '09:00').slice(0, 5))
  const [leads, setLeads] = useState<number[]>(draft.lead_days ?? [0])
  const [recurrence, setRecurrence] = useState<Recurrence>(draft.recurrence ?? 'none')
  const [interval, setInterval] = useState(draft.recurrence_interval ?? 1)
  const [notes, setNotes] = useState(draft.notes ?? '')
  const { run, busy } = useAction(saveReminder, {
    success: draft.id ? 'Reminder saved' : 'Reminder created', error: 'The reminder could not be saved.', onSuccess: onClose,
  })
  const timezone = draft.timezone ?? preferences?.timezone ?? deviceTimezone()

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!title.trim() || !leads.length) return
    void run({
      title: title.trim(), kind, document_id: documentId || null, anchor_date: date, due_time: time, timezone,
      lead_days: leads, recurrence, recurrence_interval: interval, notes: notes.trim() || null,
    }, draft.id)
  }

  // A document beyond the first hundred still has to stay selected.
  const missing = documentId && !documents.some((document) => document.id === documentId)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{draft.id ? 'Edit reminder' : 'New reminder'}</DialogTitle>
          <DialogDescription>Times are in {timezone.replaceAll('_', ' ')}.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid min-w-0 gap-4">
          <Field label="Remind me to">
            {(control) => <Input {...control} value={title} maxLength={200} required autoFocus placeholder="Renew the car insurance" onChange={(event) => setTitle(event.target.value)} />}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date">{(control) => <Input {...control} type="date" required value={date} onChange={(event) => setDate(event.target.value)} />}</Field>
            <Field label="Time">{(control) => <Input {...control} type="time" required value={time} onChange={(event) => setTime(event.target.value)} />}</Field>
            <Field label="Repeats">
              {(control) => (
                <Select {...control} value={recurrence} onChange={(event) => setRecurrence(event.target.value as Recurrence)}>
                  <option value="none">Does not repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option>
                </Select>
              )}
            </Field>
            {recurrence !== 'none' ? (
              <Field label={`Every how many ${UNITS[recurrence]}`}>
                {(control) => <Input {...control} type="number" min={1} max={60} required value={interval} onChange={(event) => setInterval(Math.max(1, Math.min(60, Number(event.target.value) || 1)))} />}
              </Field>
            ) : null}
            <Field label="Type">
              {(control) => (
                <Select {...control} value={kind} onChange={(event) => setKind(event.target.value as Reminder['kind'])}><option value="custom">General</option><option value="renewal">Renewal</option></Select>
              )}
            </Field>
            <Field label="Document" className={cn(recurrence === 'none' && 'sm:col-span-1')}>
              {(control) => (
                <Select {...control} value={documentId} onChange={(event) => setDocumentId(event.target.value)}>
                  <option value="">None</option>
                  {missing ? <option value={documentId}>Current document</option> : null}
                  {documents.map((document) => <option key={document.id} value={document.id}>{document.title}</option>)}
                </Select>
              )}
            </Field>
          </div>
          <fieldset>
            <legend className="text-sm font-medium">When to remind</legend>
            <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1">
              {LEADS.map(([days, label]) => (
                <label key={days} className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                  <input type="checkbox" className="size-4 accent-brand" checked={leads.includes(days)} onChange={(event) => setLeads(event.target.checked ? [...leads, days] : leads.filter((lead) => lead !== days))} />{label}
                </label>
              ))}
            </div>
            {!leads.length ? <p className="mt-1 text-xs text-destructive">Choose at least one.</p> : null}
          </fieldset>
          <Field label="Notes (optional)">{(control) => <Textarea {...control} rows={2} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} />}</Field>
          <DialogFooter>
            <DialogClose asChild><Button>Cancel</Button></DialogClose>
            <Button type="submit" variant="primary" disabled={busy || !leads.length || !title.trim()} aria-busy={busy}>{busy ? 'Saving…' : draft.id ? 'Save' : 'Create reminder'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
