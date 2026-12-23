import type { User } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { describeAuthError, identityMethod, readClaims, validatePassword } from '@/lib/auth'

vi.mock('@/lib/supabase', async () => (await import('@/test/supabase-mock')).createSupabaseModuleMock())

const user = (providers: string[], verified = false) =>
  ({ app_metadata: { providers }, factors: verified ? [{ id: 'f', status: 'verified', factor_type: 'totp' }] : [{ id: 'g', status: 'unverified', factor_type: 'totp' }] }) as unknown as User

describe('account helpers', () => {
  it('asks for the strongest proof the account has', () => {
    expect(identityMethod(user(['email']))).toBe('password')
    expect(identityMethod(user(['google', 'email'], true))).toBe('code')
    expect(identityMethod(user(['google']))).toBe('none')
  })

  it('accepts only passwords the server would accept', () => {
    expect(validatePassword('short1')).toMatch(/10 characters/)
    expect(validatePassword('onlyletters')).not.toBeNull()
    expect(validatePassword('1234567890')).not.toBeNull()
    expect(validatePassword('letters and 1 number')).toBeNull()
  })

  it('reads the sign-in level from a token and survives a broken one', () => {
    const token = `x.${btoa(JSON.stringify({ aal: 'aal2' })).replace(/=+$/, '')}.y`
    expect(readClaims(token).aal).toBe('aal2')
    expect(() => readClaims('nonsense')).not.toThrow()
    expect(() => readClaims(undefined)).not.toThrow()
  })

  it('never shows raw server wording', () => {
    expect(describeAuthError({ code: 'invalid_credentials', message: 'Invalid login credentials' })).toBe('That email and password do not match.')
    expect(describeAuthError({ message: 'pq: relation "auth.users" does not exist' })).not.toContain('pq:')
  })
})

describe('email that cannot be sent', () => {
  it('says so, instead of asking to try again', () => {
    expect(describeAuthError({ code: 'email_address_not_authorized', status: 400 })).toMatch(/cannot send email to this address/)
    expect(describeAuthError({ code: 'over_email_send_rate_limit', status: 429 })).toMatch(/in an hour/)
  })
})
