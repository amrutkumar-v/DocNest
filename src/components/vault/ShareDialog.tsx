import { Check, Copy } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'

import { Field } from '@/components/Field'
import { InlineAlert } from '@/components/InlineAlert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useAction } from '@/hooks/useVault'
import { createShare } from '@/lib/vault'

const PERIODS = [
  { label: '1 hour', hours: 1 },
  { label: '1 day', hours: 24 },
  { label: '7 days', hours: 168 },
  { label: '30 days', hours: 720 },
]

/** A secret shown once, with a copy button that says it worked. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <Field label={label}>
      {(control) => (
        <div className="flex gap-2">
          <Input {...control} readOnly value={value} onFocus={(event) => event.target.select()} className="font-mono text-xs" />
          <Button onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true)).catch(() => {})}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            <span role="status">{copied ? 'Copied' : 'Copy'}</span>
          </Button>
        </div>
      )}
    </Field>
  )
}

type ShareDialogProps = { open: boolean; onOpenChange: (open: boolean) => void; document: { id: string; title: string } }

export function ShareDialog({ open, onOpenChange, document }: ShareDialogProps) {
  const [hours, setHours] = useState(168)
  const [maxViews, setMaxViews] = useState('')
  const [passcode, setPasscode] = useState('')
  const [label, setLabel] = useState('')
  const [allowDownload, setAllowDownload] = useState(true)
  const [link, setLink] = useState<string | null>(null)
  const { run, busy } = useAction(createShare, { error: 'The link could not be created.', onSuccess: setLink })

  useEffect(() => {
    if (!open) return
    setLink(null)
    setPasscode('')
    setLabel('')
    setMaxViews('')
  }, [open])

  function submit(event: FormEvent) {
    event.preventDefault()
    void run({
      documentId: document.id, expiresAt: new Date(Date.now() + hours * 3_600_000).toISOString(),
      allowDownload, maxViews: maxViews ? Number(maxViews) : null, passcode, label,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="line-clamp-2">Share “{document.title}”</DialogTitle>
          <DialogDescription>
            {link ? 'Copy the link now. For your safety it is not stored and cannot be shown again.' : 'Anyone with the link can open this document until it expires or you revoke it.'}
          </DialogDescription>
        </DialogHeader>
        {link ? (
          <>
            <CopyField label="Link" value={link} />
            {passcode ? <InlineAlert tone="info">Send the passcode separately from the link.</InlineAlert> : null}
            <DialogFooter><DialogClose asChild><Button variant="primary">Done</Button></DialogClose></DialogFooter>
          </>
        ) : (
          <form onSubmit={submit} className="grid min-w-0 gap-4">
            <div className="grid grid-cols-2 gap-4">
              <Field label="Expires after">
                {(control) => (
                  <Select {...control} value={hours} onChange={(event) => setHours(Number(event.target.value))}>
                    {PERIODS.map((period) => <option key={period.hours} value={period.hours}>{period.label}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Maximum views">
                {(control) => <Input {...control} type="number" min={1} max={10000} placeholder="No limit" value={maxViews} onChange={(event) => setMaxViews(event.target.value)} />}
              </Field>
            </div>
            <Field label="Passcode (optional)" hint="4 characters or more. The link locks after 10 wrong tries.">
              {(control) => <Input {...control} value={passcode} minLength={4} maxLength={72} autoComplete="off" onChange={(event) => setPasscode(event.target.value)} />}
            </Field>
            <Field label="Label (optional)" hint="Only you see this, e.g. who the link is for.">
              {(control) => <Input {...control} value={label} maxLength={100} onChange={(event) => setLabel(event.target.value)} />}
            </Field>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium">Offer a download button</p>
                <p className="mt-0.5 text-xs text-muted-foreground">Off hides the button. Anyone who can view a file can still save a copy of it.</p>
              </div>
              <Switch label="Offer a download button" checked={allowDownload} onCheckedChange={setAllowDownload} />
            </div>
            <DialogFooter>
              <DialogClose asChild><Button>Cancel</Button></DialogClose>
              <Button type="submit" variant="primary" disabled={busy} aria-busy={busy}>{busy ? 'Creating…' : 'Create link'}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
