import { useState, type FormEvent, type ReactNode } from 'react'

import { Field } from '@/components/Field'
import { FolderSelect } from '@/components/FolderSelect'
import { TagInput } from '@/components/TagInput'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { useAction } from '@/hooks/useVault'
import { DOCUMENT_CATEGORIES, endOfDayIso, MAX_TITLE_LENGTH, toDateInput, validateDocumentTitle, type Document } from '@/lib/documents'
import { REMINDER_SCHEDULES } from '@/lib/notifications'
import { updateDocuments } from '@/lib/vault'

type DetailsFormProps = { document: Document; onSaved?: () => void; cancel?: ReactNode; autoFocus?: boolean }

/** Everything the user can say about a document, saved in one go. */
export function DetailsForm({ document, onSaved, cancel, autoFocus }: DetailsFormProps) {
  const [title, setTitle] = useState(document.title)
  const [category, setCategory] = useState(document.category)
  const [folderId, setFolderId] = useState(document.folder_id)
  const [tags, setTags] = useState(document.tags)
  const [expires, setExpires] = useState(toDateInput(document.expires_at))
  const [schedule, setSchedule] = useState(document.remind_days?.join('-') ?? '')
  const [notes, setNotes] = useState(document.notes ?? '')
  const [titleError, setTitleError] = useState<string | null>(null)
  const { run, busy } = useAction(updateDocuments, { success: 'Details saved', error: 'The details could not be saved.', onSuccess: onSaved })

  function submit(event: FormEvent) {
    event.preventDefault()
    const problem = validateDocumentTitle(title)
    setTitleError(problem)
    if (problem) return
    void run([document.id], {
      title: title.trim(), category, folder_id: folderId, tags, notes: notes.trim() || null,
      // Untouched dates keep their exact moment.
      ...(expires === toDateInput(document.expires_at) ? {} : { expires_at: endOfDayIso(expires) }),
      remind_days: schedule ? schedule.split('-').map(Number) : null,
    })
  }

  const custom = schedule && !REMINDER_SCHEDULES.some((option) => option.id === schedule)
  return (
    <form onSubmit={submit} className="grid min-w-0 gap-4">
      <Field label="Title" error={titleError}>
        {(control) => <Input {...control} value={title} maxLength={MAX_TITLE_LENGTH} autoFocus={autoFocus} onChange={(event) => setTitle(event.target.value)} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Category">
          {(control) => (
            <Select {...control} value={category} onChange={(event) => setCategory(event.target.value)}>
              {DOCUMENT_CATEGORIES.map((name) => <option key={name}>{name}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Folder">{(control) => <FolderSelect {...control} value={folderId} onChange={setFolderId} />}</Field>
        <Field label="Expiry date">{(control) => <Input {...control} type="date" value={expires} onChange={(event) => setExpires(event.target.value)} />}</Field>
        <Field label="Remind me">
          {(control) => (
            <Select {...control} value={schedule} disabled={!expires} onChange={(event) => setSchedule(event.target.value)}>
              <option value="">As set in Settings</option>
              {REMINDER_SCHEDULES.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              {custom ? <option value={schedule}>{schedule.replaceAll('-', ', ')} days before</option> : null}
            </Select>
          )}
        </Field>
      </div>
      <Field label="Tags">{(control) => <TagInput {...control} value={tags} onChange={setTags} />}</Field>
      <Field label="Notes">{(control) => <Textarea {...control} rows={3} maxLength={4000} value={notes} onChange={(event) => setNotes(event.target.value)} />}</Field>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        {cancel}
        <Button type="submit" variant="primary" disabled={busy} aria-busy={busy}>{busy ? 'Saving…' : 'Save details'}</Button>
      </div>
    </form>
  )
}
