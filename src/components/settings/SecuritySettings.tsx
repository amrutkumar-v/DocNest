import { Laptop, ShieldCheck, Smartphone, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'

import { Field } from '@/components/Field'
import { InlineAlert } from '@/components/InlineAlert'
import { SettingsRow } from '@/components/SettingsRow'
import { SettingsSection } from '@/components/SettingsSection'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/useAuth'
import { useToast } from '@/hooks/useToast'
import { useAction, useSessions } from '@/hooks/useVault'
import { confirmIdentity, describeAuthError, identityMethod, validatePassword } from '@/lib/auth'
import { db } from '@/lib/db'
import { SettingsSectionIcons } from '@/lib/icons'
import { formatDateTime } from '@/lib/utils'
import { endSession, logAccountEvent } from '@/lib/vault'

/** One field that proves the owner is at the keyboard. */
export function IdentityField({ method, value, onChange }: { method: 'code' | 'password'; value: string; onChange: (value: string) => void }) {
  return method === 'code' ? (
    <Field label="Code from your authenticator app">
      {(control) => <Input {...control} inputMode="numeric" autoComplete="one-time-code" required value={value} onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 6))} />}
    </Field>
  ) : (
    <Field label="Current password">
      {(control) => <Input {...control} type="password" autoComplete="current-password" required value={value} onChange={(event) => onChange(event.target.value)} />}
    </Field>
  )
}

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const { user, refreshUser } = useAuth()
  const { notify } = useToast()
  const method = identityMethod(user)
  const [secret, setSecret] = useState('')
  const [password, setPassword] = useState('')
  const [nonce, setNonce] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const problem = validatePassword(password)
    if (problem) return setError(problem)
    if (!user) return
    setBusy(true)
    setError(null)
    try {
      if (method !== 'none' && nonce === null) await confirmIdentity(user, secret)
      const { error: failure } = await db().auth.updateUser({ password, nonce: nonce ?? undefined })
      if (failure?.code === 'reauthentication_needed') {
        // An older sign-in without a password: confirm through the mailbox.
        const { error: mailFailure } = await db().auth.reauthenticate()
        if (mailFailure) throw mailFailure
        setNonce('')
        return
      }
      if (failure) throw failure
      await db().auth.signOut({ scope: 'others' })
      await logAccountEvent('account.password_changed')
      await refreshUser()
      notify({ tone: 'success', title: 'Password changed', description: 'Your other devices were signed out.' })
      onClose()
    } catch (cause) {
      setError(method === 'password' && (cause as { code?: string }).code === 'invalid_credentials' ? 'The current password is not correct.' : describeAuthError(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>{method === 'none' ? 'Set a password' : 'Change password'}</DialogTitle><DialogDescription>Other devices are signed out afterwards.</DialogDescription></DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="grid gap-4">
          {error ? <InlineAlert>{error}</InlineAlert> : null}
          {method !== 'none' && nonce === null ? <IdentityField method={method} value={secret} onChange={setSecret} /> : null}
          {nonce !== null ? (
            <Field label="Code from your email" hint="We sent it to your sign-in address.">{(control) => <Input {...control} inputMode="numeric" autoComplete="one-time-code" required autoFocus value={nonce} onChange={(event) => setNonce(event.target.value.trim())} />}</Field>
          ) : null}
          <Field label="New password" hint="At least 10 characters, with a letter and a number.">
            {(control) => <Input {...control} type="password" autoComplete="new-password" required value={password} onChange={(event) => setPassword(event.target.value)} />}
          </Field>
          <DialogFooter><DialogClose asChild><Button>Cancel</Button></DialogClose><Button type="submit" variant="primary" disabled={busy} aria-busy={busy}>{busy ? 'Saving…' : 'Save password'}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type Enrollment = { id: string; qr: string; secret: string }

function EnrollDialog({ enrollment, first, onClose }: { enrollment: Enrollment; first: boolean; onClose: () => void }) {
  const { refreshUser } = useAuth()
  const { notify } = useToast()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    const { error: failure } = await db().auth.mfa.challengeAndVerify({ factorId: enrollment.id, code })
    if (failure) {
      setError(describeAuthError(failure))
      setBusy(false)
      return
    }
    await refreshUser()
    await logAccountEvent('account.mfa_enabled').catch(() => {})
    notify({ tone: 'success', title: first ? 'Two-step verification is on' : 'Authenticator added' })
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Add an authenticator app</DialogTitle><DialogDescription>Scan this with an app such as Google Authenticator, 1Password or Aegis, then enter the code it shows.</DialogDescription></DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="grid gap-4">
          {error ? <InlineAlert>{error}</InlineAlert> : null}
          {/* Always on white: many cameras cannot read an inverted code. */}
          <img src={enrollment.qr} alt="QR code for your authenticator app" className="mx-auto size-44 rounded-control bg-white p-2" />
          <p className="text-center text-xs text-muted-foreground">Cannot scan it? Enter this key: <code className="font-mono break-all text-foreground select-all">{enrollment.secret}</code></p>
          <Field label="6-digit code">{(control) => <Input {...control} inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} />}</Field>
          {first ? <InlineAlert tone="warning">Without this app you cannot sign in, and DocNest cannot do it for you. Add a second device afterwards as a spare.</InlineAlert> : null}
          <DialogFooter><DialogClose asChild><Button>Cancel</Button></DialogClose><Button type="submit" variant="primary" disabled={busy || code.length !== 6}>Turn on</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Turning protection off needs the same proof as signing in. */
function RemoveFactorDialog({ factorId, last, onClose }: { factorId: string; last: boolean; onClose: () => void }) {
  const { user, refreshUser } = useAuth()
  const { notify } = useToast()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!user) return
    setBusy(true)
    setError(null)
    try {
      await confirmIdentity(user, code)
      const { error: failure } = await db().auth.mfa.unenroll({ factorId })
      if (failure) throw failure
      // The current token still claims the old level; get a fresh one.
      await db().auth.refreshSession()
      await refreshUser()
      if (last) await logAccountEvent('account.mfa_disabled').catch(() => {})
      notify({ tone: 'success', title: last ? 'Two-step verification is off' : 'Authenticator removed' })
      onClose()
    } catch (cause) {
      setError(describeAuthError(cause))
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Remove this authenticator?</DialogTitle><DialogDescription>{last ? 'Your account will be protected by your sign-in method alone.' : 'Your other authenticators keep working.'}</DialogDescription></DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="grid gap-4">
          {error ? <InlineAlert>{error}</InlineAlert> : null}
          <IdentityField method="code" value={code} onChange={setCode} />
          <DialogFooter><DialogClose asChild><Button>Cancel</Button></DialogClose><Button type="submit" variant="danger" disabled={busy || code.length !== 6}>Remove</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function describeDevice(agent: string | null): { name: string; mobile: boolean } {
  if (!agent) return { name: 'Unknown device', mobile: false }
  const browser = /Edg\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : 'Browser'
  const system = /Android/.test(agent) ? 'Android' : /iPhone|iPad/.test(agent) ? 'iOS' : /Windows/.test(agent) ? 'Windows' : /Mac OS/.test(agent) ? 'macOS' : /Linux/.test(agent) ? 'Linux' : null
  return { name: system ? `${browser} on ${system}` : browser, mobile: system === 'Android' || system === 'iOS' }
}

export function SecuritySettings() {
  const { user, signOut, isSigningOut } = useAuth()
  const { notify } = useToast()
  const [dialog, setDialog] = useState<'password' | Enrollment | { remove: string } | null>(null)
  const { data: sessions = [] } = useSessions()
  const { run: end, busy: ending } = useAction(endSession, { success: 'Device signed out' })
  const { run: endOthers } = useAction(async () => {
    const { error } = await db().auth.signOut({ scope: 'others' })
    if (error) throw error
    await logAccountEvent('account.sessions_ended')
  }, { success: 'All other devices were signed out' })

  const factors = (user?.factors ?? []).filter((factor) => factor.status === 'verified')
  const close = () => setDialog(null)

  async function enroll() {
    const { mfa } = db().auth
    // Leftovers of an abandoned attempt would block a new one.
    const { data: known } = await mfa.listFactors()
    for (const factor of known?.all ?? []) if (factor.status === 'unverified') await mfa.unenroll({ factorId: factor.id })
    const { data, error } = await mfa.enroll({ factorType: 'totp', issuer: 'DocNest', friendlyName: `Authenticator ${new Date().toISOString().slice(0, 19).replace('T', ' ')}` })
    if (error) return notify({ tone: 'error', title: describeAuthError(error) })
    setDialog({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret })
  }

  return (
    <SettingsSection icon={SettingsSectionIcons.security} title="Security" description="Who can get into your vault, and from where.">
      <SettingsRow
        label="Password" description={identityMethod(user) === 'none' ? 'You sign in with Google. A password gives you a second way in.' : 'Used to sign in with your email address.'}
        control={<Button onClick={() => setDialog('password')}>{identityMethod(user) === 'none' ? 'Set a password' : 'Change password'}</Button>}
      />
      <SettingsRow
        label="Two-step verification" description={factors.length ? 'A code from your phone is needed for every sign-in.' : 'Ask for a code from your phone at every sign-in.'}
        control={<Button onClick={() => void enroll()}><ShieldCheck aria-hidden="true" />{factors.length ? 'Add another device' : 'Turn on'}</Button>}
      />
      {factors.length ? (
        <ul aria-label="Authenticator apps" className="divide-y divide-border">
          {factors.map((factor) => (
            <li key={factor.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
              <Smartphone aria-hidden="true" className="size-4 text-subtle-foreground" />
              <span className="min-w-0 flex-1 truncate">Authenticator added {formatDateTime(factor.created_at)}</span>
              <Button variant="danger-ghost" size="icon-sm" onClick={() => setDialog({ remove: factor.id })}><Trash2 aria-hidden="true" /><span className="sr-only">Remove authenticator added {formatDateTime(factor.created_at)}</span></Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-sm font-medium">Signed-in devices</p><p className="mt-1 text-sm text-muted-foreground">Sign out anything you do not recognise, then change your password.</p></div>
          <div className="flex gap-2">
            {sessions.length > 1 ? <Button size="sm" onClick={() => void endOthers()}>Sign out others</Button> : null}
            <Button size="sm" variant="ghost" onClick={() => void signOut('global')} disabled={isSigningOut}>End all sessions</Button>
          </div>
        </div>
        <ul aria-label="Signed-in devices" className="mt-3 divide-y divide-border rounded-control border border-border">
          {sessions.map((session) => {
            const device = describeDevice(session.user_agent)
            const Icon = device.mobile ? Smartphone : Laptop
            return (
              <li key={session.id} className="flex items-center gap-3 px-3 py-2.5">
                <Icon aria-hidden="true" className="size-4 shrink-0 text-subtle-foreground" />
                <div className="min-w-0 flex-1"><p className="text-sm font-medium">{device.name}</p><p className="text-xs text-muted-foreground">Active {formatDateTime(session.last_active_at)}</p></div>
                {session.is_current ? <Badge tone="brand">This device</Badge> : <Button variant="ghost" size="sm" disabled={ending} onClick={() => void end(session.id)}>Sign out<span className="sr-only"> {device.name}</span></Button>}
              </li>
            )
          })}
        </ul>
      </div>
      {dialog === 'password' ? <PasswordDialog onClose={close} /> : null}
      {dialog && typeof dialog === 'object' && 'qr' in dialog ? <EnrollDialog enrollment={dialog} first={!factors.length} onClose={close} /> : null}
      {dialog && typeof dialog === 'object' && 'remove' in dialog ? <RemoveFactorDialog factorId={dialog.remove} last={factors.length === 1} onClose={close} /> : null}
    </SettingsSection>
  )
}
