import { useState, type FormEvent } from 'react'

import { AuthCard } from '@/components/auth/AuthCard'
import { Field } from '@/components/Field'
import { InlineAlert } from '@/components/InlineAlert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/useAuth'
import { usePageTitle } from '@/hooks/usePageTitle'
import { describeAuthError, verifyCode } from '@/lib/auth'

/** Second step of signing in, for accounts with an authenticator app. */
export function MfaChallenge() {
  usePageTitle('Two-step verification')
  const { user, signOut, isSigningOut } = useAuth()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!user || busy) return
    setBusy(true)
    setError(null)
    try {
      // On success the new session arrives through the auth listener.
      await verifyCode(user, code)
    } catch (cause) {
      setError(describeAuthError(cause))
      setCode('')
    }
    setBusy(false)
  }

  return (
    <AuthCard title="Two-step verification" description="Enter the 6-digit code from your authenticator app.">
      <form onSubmit={submit} className="mt-5 grid gap-4">
        {error ? <InlineAlert>{error}</InlineAlert> : null}
        <Field label="Code">
          {(control) => (
            <Input
              {...control} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric" autoComplete="one-time-code" autoFocus required className="text-center font-mono text-lg tracking-[0.4em]"
            />
          )}
        </Field>
        <Button type="submit" variant="primary" size="lg" block disabled={busy || code.length !== 6} aria-busy={busy}>
          {busy ? 'Checking…' : 'Continue'}
        </Button>
        <Button variant="ghost" block onClick={() => void signOut()} disabled={isSigningOut}>
          Use another account
        </Button>
      </form>
    </AuthCard>
  )
}
