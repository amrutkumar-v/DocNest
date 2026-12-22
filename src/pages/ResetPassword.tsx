import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'

import { AuthCard } from '@/components/auth/AuthCard'
import { Field } from '@/components/Field'
import { InlineAlert } from '@/components/InlineAlert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/useAuth'
import { usePageTitle } from '@/hooks/usePageTitle'
import { useToast } from '@/hooks/useToast'
import { describeAuthError, validatePassword } from '@/lib/auth'
import { db } from '@/lib/db'
import { getUserEmail } from '@/lib/user'
import { logAccountEvent } from '@/lib/vault'

/** Where the link in a password reset email leads. The link itself signs in. */
export default function ResetPassword() {
  usePageTitle('Choose a new password')
  const { user } = useAuth()
  const { notify } = useToast()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const problem = validatePassword(password)
    if (problem) return setError(problem)
    setBusy(true)
    setError(null)
    const { error: failure } = await db().auth.updateUser({ password })
    setBusy(false)
    if (failure) return setError(describeAuthError(failure))
    // Whoever knew the old password should not stay signed in.
    await db().auth.signOut({ scope: 'others' }).catch(() => {})
    void logAccountEvent('account.password_changed').catch(() => {})
    notify({ tone: 'success', title: 'Password changed', description: 'Your other devices were signed out.' })
    void navigate('/dashboard', { replace: true })
  }

  return (
    <AuthCard title="Choose a new password" description={`For ${getUserEmail(user) ?? 'your account'}.`}>
      <form onSubmit={submit} className="mt-5 grid gap-4">
        {error ? <InlineAlert>{error}</InlineAlert> : null}
        <Field label="New password" hint="At least 10 characters, with a letter and a number.">
          {(control) => (
            <Input {...control} type="password" autoComplete="new-password" autoFocus required value={password} onChange={(event) => setPassword(event.target.value)} />
          )}
        </Field>
        <Button type="submit" variant="primary" size="lg" block disabled={busy} aria-busy={busy}>
          {busy ? 'Saving…' : 'Save password'}
        </Button>
      </form>
    </AuthCard>
  )
}
