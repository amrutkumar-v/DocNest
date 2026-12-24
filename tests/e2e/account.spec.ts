import { randomUUID } from 'node:crypto'

import { addDocument, admin, latestMail, totp } from '../integration/helpers'
import { expect, signIn, test } from './helpers'

test('wrong password, forgotten password, and the new one', async ({ page, user }) => {
  await page.goto('/documents')
  await page.getByLabel('Email', { exact: true }).fill(user.email)
  await page.getByLabel('Password').fill('not-the-password-1')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByText('That email and password do not match.')).toBeVisible()
  await page.getByRole('button', { name: 'Forgot password?' }).click()
  await page.getByLabel('Email', { exact: true }).fill(user.email)
  await page.getByRole('button', { name: 'Send reset link' }).click()
  await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible()
  const mail = await latestMail(user.email)
  const link = /href="([^"]+)"/.exec(mail.HTML)![1].replaceAll('&amp;', '&')
  await page.goto(link)
  await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible()
  const password = `Fresh-${randomUUID()}`
  await page.getByLabel('New password').fill(password)
  await page.getByRole('button', { name: 'Save password' }).click()
  await expect(page.getByText('Password changed')).toBeVisible()
  await page.getByRole('complementary').getByRole('button', { name: 'Sign out' }).click()
  await signIn(page, { email: user.email, password })
  // A link works once.
  await page.getByRole('complementary').getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to your vault' })).toBeVisible()
  await page.goto(link)
  await expect(page.getByText(/That link has expired or was already used/)).toBeVisible()
})

test('two-step verification: turn on, sign in with it, turn off', async ({ page, user }) => {
  await addDocument(user, { title: 'Guarded' })
  await signIn(page, user, '/settings')
  await page.getByRole('button', { name: 'Turn on' }).click()
  const secret = (await page.getByRole('dialog').locator('code').textContent())!
  await page.getByLabel('6-digit code').fill('000000')
  await page.getByRole('dialog').getByRole('button', { name: 'Turn on' }).click()
  await expect(page.getByText(/That code is not correct/)).toBeVisible()
  // Each code works once. The server accepts the neighbouring ones too, so
  // three in a row are available without waiting for the clock.
  const untilNext = 30_000 - (Date.now() % 30_000)
  if (untilNext < 3_000) await page.waitForTimeout(untilNext)
  let step = Math.floor(Date.now() / 30_000) - 2
  const nextCode = () => totp(secret, ++step * 30_000)
  await page.getByLabel('6-digit code').fill(nextCode())
  await page.getByRole('dialog').getByRole('button', { name: 'Turn on' }).click()
  await expect(page.getByText('Two-step verification is on')).toBeVisible()

  await page.getByRole('main').getByRole('button', { name: 'Sign out', exact: true }).click()
  await page.getByLabel('Email', { exact: true }).fill(user.email)
  await page.getByLabel('Password').fill(user.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Two-step verification' })).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await page.getByLabel('Code').fill(nextCode())
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Documents' }).click()
  await expect(page.getByRole('link', { name: 'Guarded' })).toBeVisible()

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings' }).click()
  await page.getByRole('button', { name: /^Remove authenticator added/ }).click()
  await page.getByLabel('Code from your authenticator app').fill(nextCode())
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByText('Two-step verification is off')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Turn on' })).toBeVisible()
})

test('change password, then delete the account with everything in it', async ({ page, user }) => {
  await addDocument(user, { title: 'Gone soon' })
  await signIn(page, user, '/settings')
  await page.getByRole('button', { name: 'Change password' }).click()
  const password = `Changed-${randomUUID()}`
  await page.getByLabel('Current password').fill('wrong-password-9')
  await page.getByLabel('New password').fill(password)
  await page.getByRole('button', { name: 'Save password' }).click()
  await expect(page.getByText('The current password is not correct.')).toBeVisible()
  await page.getByLabel('Current password').fill(user.password)
  await page.getByRole('button', { name: 'Save password' }).click()
  await expect(page.getByText('Password changed')).toBeVisible()

  await page.getByRole('button', { name: 'Delete account' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Current password').fill(password)
  await expect(dialog.getByRole('button', { name: 'Delete account' })).toBeDisabled()
  await dialog.getByLabel('Type DELETE to confirm').fill('DELETE')
  await dialog.getByRole('button', { name: 'Delete account' }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to your vault' })).toBeVisible({ timeout: 15_000 })
  expect((await admin.auth.admin.getUserById(user.id)).data.user).toBeNull()
  expect((await admin.storage.from('documents').list(user.id)).data).toEqual([])
})

test('an assistant token works until it is revoked', async ({ page, user, request }) => {
  await addDocument(user, { title: 'Findable' })
  await signIn(page, user, '/settings')
  await page.getByRole('button', { name: 'New token' }).click()
  await page.getByRole('button', { name: 'Create token' }).click()
  const token = await page.getByLabel('Access token', { exact: true }).inputValue()
  const api = await page.getByLabel('API address').inputValue()
  await page.getByRole('button', { name: 'Done' }).click()
  const call = () => request.get(`${api}/documents?q=findable`, { headers: { authorization: `Bearer ${token}` } })
  const answer = await call()
  expect(answer.status()).toBe(200)
  expect(await answer.text()).toContain('Findable')
  await page.getByRole('button', { name: 'Revoke JARVIS' }).click()
  await expect(page.getByText('Access revoked')).toBeVisible()
  expect((await call()).status()).toBe(401)
})
