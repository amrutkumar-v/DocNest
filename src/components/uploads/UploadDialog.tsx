import { FileUp, X } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent } from 'react'

import { Field } from '@/components/Field'
import { FolderSelect } from '@/components/FolderSelect'
import { TagInput } from '@/components/TagInput'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { setDeviceSettings, useDeviceSettings } from '@/lib/device-settings'
import { ACCEPTED_EXTENSIONS, DOCUMENT_CATEGORIES, endOfDayIso, MAX_TITLE_LENGTH, SUPPORTED_FORMATS_LABEL } from '@/lib/documents'
import type { UploadQueue } from '@/lib/uploads'
import { cn, formatBytes, pluralize } from '@/lib/utils'
import { titleFromFileName } from '@shared/text-analysis'

export type UploadPreset = { files?: File[]; folderId?: string | null }
type UploadDialogProps = { preset: UploadPreset | null; onClose: () => void; queue: UploadQueue }

/** The app's single way in for files: one or many, chosen or dropped. */
export function UploadDialog({ preset, onClose, queue }: UploadDialogProps) {
  const inputId = useId()
  const { autoRead } = useDeviceSettings()
  const [files, setFiles] = useState<File[]>([])
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('Other')
  const [folderId, setFolderId] = useState<string | null>(null)
  const [tags, setTags] = useState<string[]>([])
  const [expiresAt, setExpiresAt] = useState('')
  const [dragging, setDragging] = useState(false)

  // Each opening starts from its preset, never from the last upload.
  useEffect(() => {
    if (!preset) return
    setFiles(preset.files ?? [])
    setTitle(preset.files?.length === 1 ? titleFromFileName(preset.files[0].name) : '')
    setCategory('Other')
    setFolderId(preset.folderId ?? null)
    setTags([])
    setExpiresAt('')
  }, [preset])

  function addFiles(list: FileList | null) {
    if (!list?.length) return
    const next = [...files, ...Array.from(list)]
    setFiles(next)
    if (next.length === 1 && !title) setTitle(titleFromFileName(next[0].name))
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!files.length) return
    queue.add(files, {
      title: files.length === 1 ? title : undefined,
      category, folderId, tags, expiresAt: files.length === 1 ? endOfDayIso(expiresAt) : null,
    })
    onClose()
  }

  const single = files.length === 1

  return (
    <Dialog open={preset !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add documents</DialogTitle>
          <DialogDescription>{SUPPORTED_FORMATS_LABEL}. Up to 50 MB each.</DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="grid min-w-0 gap-4">
          <label
            htmlFor={inputId}
            onDragOver={(event) => {
              event.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragging(false)
              addFiles(event.dataTransfer.files)
            }}
            className={cn(
              'flex cursor-pointer flex-col items-center rounded-control border-2 border-dashed px-4 text-center transition-colors duration-[140ms]',
              'focus-within:border-brand focus-within:ring-[3px] focus-within:ring-brand/15 hover:border-border-strong hover:bg-surface-hover',
              files.length ? 'py-4' : 'py-8',
              dragging ? 'border-brand bg-brand-subtle' : 'border-border',
            )}
          >
            <FileUp aria-hidden="true" className="size-6 text-brand" />
            <span className="mt-2 text-sm font-medium">{files.length ? 'Add more files' : 'Choose files or drop them here'}</span>
            <input
              id={inputId}
              type="file"
              multiple
              accept={ACCEPTED_EXTENSIONS}
              className="sr-only"
              onChange={(event) => {
                addFiles(event.target.files)
                event.target.value = ''
              }}
            />
          </label>

          {files.length ? (
            <ul aria-label="Selected files" className="max-h-40 divide-y divide-border overflow-y-auto rounded-control border border-border">
              {files.map((file, index) => (
                <li key={`${file.name}-${index}`} className="flex items-center gap-2 py-1 pr-1 pl-3 text-[0.8125rem]">
                  <span className="min-w-0 flex-1 truncate">{file.name}</span>
                  <span className="shrink-0 text-xs text-subtle-foreground">{formatBytes(file.size)}</span>
                  <Button variant="ghost" size="icon-sm" onClick={() => setFiles(files.filter((_, i) => i !== index))}>
                    <X aria-hidden="true" />
                    <span className="sr-only">Remove {file.name}</span>
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}

          {single ? (
            <Field label="Title">
              {(control) => <Input {...control} value={title} maxLength={MAX_TITLE_LENGTH} required onChange={(event) => setTitle(event.target.value)} />}
            </Field>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Category">
              {(control) => (
                <Select {...control} value={category} onChange={(event) => setCategory(event.target.value)}>
                  {DOCUMENT_CATEGORIES.map((name) => <option key={name}>{name}</option>)}
                </Select>
              )}
            </Field>
            <Field label="Folder">{(control) => <FolderSelect {...control} value={folderId} onChange={setFolderId} />}</Field>
          </div>

          <Field label="Tags (optional)">{(control) => <TagInput {...control} value={tags} onChange={setTags} />}</Field>

          {single ? (
            <Field label="Expiry date (optional)" hint="DocNest reminds you before this date.">
              {(control) => <Input {...control} type="date" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />}
            </Field>
          ) : null}

          <div className="flex items-start justify-between gap-4 rounded-control bg-surface-muted px-3 py-2.5">
            <div>
              <p className="text-[0.8125rem] font-medium">Read text on this device</p>
              <p className="mt-0.5 text-xs text-muted-foreground">Makes contents searchable and suggests details. Nothing is sent to an AI service.</p>
            </div>
            <Switch label="Read text on this device" checked={autoRead} onCheckedChange={(checked) => setDeviceSettings({ autoRead: checked })} />
          </div>

          <DialogFooter>
            <DialogClose asChild>
              <Button>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" disabled={!files.length}>
              {files.length > 1 ? `Upload ${pluralize(files.length, 'file')}` : 'Upload'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
