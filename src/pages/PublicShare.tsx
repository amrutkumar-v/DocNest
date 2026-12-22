import { Download, FileX2, Lock } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent } from 'react'

import { AuthCard } from '@/components/auth/AuthCard'
import { Preview } from '@/components/document/Preview'
import { FileTypeIcon } from '@/components/documents/FileTypeIcon'
import { Field } from '@/components/Field'
import { InlineAlert } from '@/components/InlineAlert'
import { Brand } from '@/components/layout/Brand'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { usePageTitle } from '@/hooks/usePageTitle'
import { supabaseAnonKey, supabaseUrl } from '@/lib/supabase'
import { formatBytes, formatDateTime } from '@/lib/utils'
import { saveBlob } from '@/lib/vault'

type Details = { title: string; file_name: string; mime_type: string; file_size: number; allow_download: boolean; expires_at: string }
type State =
  | { step: 'checking' } | { step: 'unavailable' } | { step: 'limited' } | { step: 'failed' }
  | { step: 'passcode'; wrong: boolean }
  | { step: 'ready'; details: Details }
  | { step: 'open'; details: Details; file: Blob }

const post = (body: Record<string, unknown>) =>
  fetch(`${supabaseUrl}/functions/v1/share`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', apikey: supabaseAnonKey ?? '' },
    body: JSON.stringify(body),
  })

/**
 * What a visitor with a shared link sees. No account is needed, and nothing
 * about the document is revealed until the link (and passcode) check out.
 */
export default function PublicShare() {
  const [token] = useState(() => window.location.hash.slice(1))
  const [state, setState] = useState<State>({ step: 'checking' })
  const [passcode, setPasscode] = useState('')
  const [busy, setBusy] = useState(false)
  usePageTitle('Shared document')

  const call = useCallback(async (action: 'check' | 'open', code: string) => {
    setBusy(true)
    try {
      const response = await post({ token, action, passcode: code || undefined })
      if (response.ok && action === 'open') {
        const details = JSON.parse(decodeURIComponent(response.headers.get('x-document') ?? '')) as Details
        setState({ step: 'open', details, file: new Blob([await response.arrayBuffer()], { type: details.mime_type }) })
        return
      }
      const result = (await response.json()) as { status: string } & Details
      if (result.status === 'ok') setState({ step: 'ready', details: result })
      else if (result.status === 'passcode_required' || result.status === 'passcode_wrong') setState({ step: 'passcode', wrong: result.status === 'passcode_wrong' })
      else setState({ step: result.status === 'rate_limited' ? 'limited' : result.status === 'unavailable' ? 'unavailable' : 'failed' })
    } catch {
      setState({ step: 'failed' })
    } finally {
      setBusy(false)
    }
  }, [token])
  useEffect(() => {
    if (token) void call('check', '')
    else setState({ step: 'unavailable' })
  }, [token, call])

  if (state.step === 'open') {
    const { details, file } = state
    const download = details.allow_download ? () => saveBlob(file, details.file_name) : undefined
    return (
      <div className="flex h-dvh flex-col bg-background">
        <header className="flex items-center gap-3 border-b border-border bg-surface px-4 py-2.5 sm:px-6">
          <span className="hidden sm:block"><Brand /></span>
          <h1 className="min-w-0 flex-1 truncate text-sm font-semibold sm:text-center">{details.title}</h1>
          {download ? <Button size="sm" onClick={download}><Download aria-hidden="true" />Download</Button> : null}
        </header>
        <main className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col p-3 sm:p-5">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-panel border border-border bg-surface shadow-card">
            <Preview file={file} mime={details.mime_type} name={details.title} onDownload={download} />
          </div>
        </main>
      </div>
    )
  }

  if (state.step === 'ready') {
    const { details } = state
    return (
      <AuthCard title="A document was shared with you" footer={`This link works until ${formatDateTime(details.expires_at)}.`}>
        <div className="mt-4 flex items-center gap-3 rounded-control border border-border p-3">
          <FileTypeIcon document={details} />
          <div className="min-w-0">
            <p className="text-sm font-medium break-words">{details.title}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{formatBytes(details.file_size)}</p>
          </div>
        </div>
        <Button variant="primary" size="lg" block className="mt-4" disabled={busy} aria-busy={busy} onClick={() => void call('open', passcode)}>{busy ? 'Opening…' : 'Open document'}</Button>
      </AuthCard>
    )
  }

  if (state.step === 'passcode') {
    return (
      <AuthCard title="This link has a passcode" description="Ask the person who sent it to you.">
        <form
          className="mt-5 grid gap-4"
          onSubmit={(event: FormEvent) => {
            event.preventDefault()
            void call('check', passcode)
          }}
        >
          {state.wrong ? <InlineAlert>That passcode is not correct.</InlineAlert> : null}
          <Field label="Passcode">{(control) => <Input {...control} type="password" autoComplete="off" autoFocus required value={passcode} onChange={(event) => setPasscode(event.target.value)} />}</Field>
          <Button type="submit" variant="primary" size="lg" block disabled={busy || !passcode}><Lock aria-hidden="true" />Continue</Button>
        </form>
      </AuthCard>
    )
  }

  if (state.step === 'checking') return <AuthCard title="Checking the link…"><p role="status" className="sr-only">Checking the link</p></AuthCard>

  const message = {
    unavailable: ['This link does not work', 'It may have expired or been revoked. Ask the sender for a new one.'],
    limited: ['Too many attempts', 'Wait a few minutes, then open the link again.'],
    failed: ['The document could not be opened', 'Check your connection and try again.'],
  }[state.step]
  return (
    <AuthCard title={message[0]} description={message[1]}>
      <div className="mt-5 flex justify-center">
        {state.step === 'unavailable' ? <FileX2 aria-hidden="true" className="size-8 text-subtle-foreground" /> : <Button onClick={() => void call('check', passcode)} disabled={busy}>Try again</Button>}
      </div>
    </AuthCard>
  )
}
