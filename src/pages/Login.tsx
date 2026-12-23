import { useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import { AuthCard } from '@/components/auth/AuthCard'
import { GoogleMark } from '@/components/auth/GoogleMark'
import { SupabaseConfigNotice } from '@/components/auth/SupabaseConfigNotice'
import { Field } from '@/components/Field'
import { InlineAlert } from '@/components/InlineAlert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/hooks/useAuth'
import { usePageTitle } from '@/hooks/usePageTitle'
import { describeAuthError, getAuthProviders, resendConfirmation, sendPasswordReset, signInWithPassword, signUp, validatePassword } from '@/lib/auth'

type Mode = 'sign-in' | 'sign-up' | 'forgot' | 'check-inbox' | 'reset-sent'

const TITLES: Record<Mode, string> = {
  'sign-in': 'Sign in to your vault',
  'sign-up': 'Create your vault',
  forgot: 'Reset your password',
  'check-inbox': 'Check your inbox',
  'reset-sent': 'Check your inbox',
}

/** Sign in, create an account, or recover one. */
export default function Login() {
  const { isConfigured, missingEnvVars, isSigningIn, error: contextError, clearError, signInWithGoogle } = useAuth()
  const [mode, setMode] = useState<Mode>('sign-in')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [resent, setResent] = useState(false)
  usePageTitle(TITLES[mode])

  const { data: providers, isError: providersUnknown } = useQuery({ queryKey: ['providers'], queryFn: getAuthProviders, enabled: isConfigured, staleTime: Infinity, retry: 1 })
  // Only hide a method once the server says it is off.
  // Not offered until it is known to work; if that cannot be found out, offered anyway.
  const google = providers ? providers.google : providersUnknown
  const canSignUp = providers?.signup ?? true

  if (!isConfigured) return <SupabaseConfigNotice missingEnvVars={missingEnvVars} />

  function go(next: Mode) {
    clearError()
    setError(null)
    setPasswordError(null)
    setPassword('')
    setMode(next)
  }

  async function attempt(action: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError(null)
    clearError()
    try {
      await action()
    } catch (cause) {
      setError(describeAuthError(cause))
    } finally {
      setBusy(false)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const address = email.trim()
    if (mode === 'sign-up') {
      const problem = validatePassword(password)
      setPasswordError(problem)
      if (problem) return
    }
    void attempt(async () => {
      if (mode === 'sign-in') await signInWithPassword(address, password)
      if (mode === 'sign-up' && !(await signUp(name.trim(), address, password)).signedIn) go('check-inbox')
      if (mode === 'forgot') {
        await sendPasswordReset(address)
        go('reset-sent')
      }
    })
  }

  if (mode === 'check-inbox' || mode === 'reset-sent') {
    return (
      <AuthCard
        title={TITLES[mode]}
        description={
          mode === 'check-inbox' ? (
            <>We sent a link to <strong className="text-foreground">{email}</strong>. Open it to finish creating your vault. If you already have an account, sign in instead.</>
          ) : (
            <>If <strong className="text-foreground">{email}</strong> has an account, a link to choose a new password is on its way. It works for one hour.</>
          )
        }
      >
        <div className="mt-5 grid gap-2">
          {error ? <InlineAlert>{error}</InlineAlert> : null}
          {resent ? <p role="status" className="text-sm text-muted-foreground">Sent again.</p> : null}
          <Button variant="primary" block onClick={() => go('sign-in')}>Back to sign in</Button>
          <Button
            variant="ghost" block disabled={busy || resent}
            onClick={() => void attempt(async () => {
              await (mode === 'check-inbox' ? resendConfirmation(email.trim()) : sendPasswordReset(email.trim()))
              setResent(true)
            })}
          >
            Send it again
          </Button>
        </div>
      </AuthCard>
    )
  }

  const shownError = error ?? contextError
  return (
    <AuthCard
      title={TITLES[mode]}
      description={mode === 'forgot' ? 'Enter your email and we will send you a link.' : 'Your documents stay private to your account.'}
      footer={mode === 'forgot' ? null : 'By continuing you agree that DocNest may store the documents you add to your personal vault.'}
    >
      <form onSubmit={submit} className="mt-5 grid gap-4">
        {shownError ? <InlineAlert>{shownError}</InlineAlert> : null}
        {mode === 'sign-up' ? (
          <Field label="Name (optional)">
            {(control) => <Input {...control} autoComplete="name" maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />}
          </Field>
        ) : null}
        <Field label="Email">
          {(control) => <Input {...control} type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />}
        </Field>
        {mode !== 'forgot' ? (
          <Field label="Password" error={passwordError} hint={mode === 'sign-up' ? 'At least 10 characters, with a letter and a number.' : undefined}>
            {(control) => (
              <Input
                {...control} type="password" required autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
                value={password} onChange={(event) => setPassword(event.target.value)}
              />
            )}
          </Field>
        ) : null}
        <Button type="submit" variant="primary" size="lg" block disabled={busy} aria-busy={busy}>
          {busy ? 'One moment…' : mode === 'sign-in' ? 'Sign in' : mode === 'sign-up' ? 'Create account' : 'Send reset link'}
        </Button>
      </form>

      {google && mode !== 'forgot' ? (
        <>
          <p className="my-4 flex items-center gap-3 text-xs text-subtle-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">or</p>
          <Button size="lg" block disabled={isSigningIn} aria-busy={isSigningIn} onClick={() => { clearError(); void signInWithGoogle() }}>
            <GoogleMark className="size-[1.125rem]" />
            {isSigningIn ? 'Opening Google…' : 'Continue with Google'}
          </Button>
        </>
      ) : null}

      <div className="mt-4 flex flex-wrap justify-between gap-2">
        {mode === 'sign-in' ? (
          <>
            {canSignUp ? <Button variant="link" size="sm" className="px-0" onClick={() => go('sign-up')}>Create an account</Button> : null}
            <Button variant="link" size="sm" className="px-0" onClick={() => go('forgot')}>Forgot password?</Button>
          </>
        ) : (
          <Button variant="link" size="sm" className="px-0" onClick={() => go('sign-in')}>Back to sign in</Button>
        )}
      </div>
    </AuthCard>
  )
}
