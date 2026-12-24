import { randomUUID } from 'node:crypto'
import { expect, test as base, type Page } from '@playwright/test'

import { createUser, removeUser, type TestUser } from '../integration/helpers'

export { createUser, removeUser, type TestUser }

type Fixtures = { user: TestUser; problems: string[] }

/** Errors a visitor would never see but that mean something is broken. */
export function watch(page: Page, problems: string[]) {
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    // The browser logs every refused request; tests provoke those on purpose.
    if (/Failed to load resource/.test(message.text())) return
    problems.push(`console: ${message.text()}`)
  })
}

export const test = base.extend<Fixtures>({
  // oxlint-disable-next-line no-empty-pattern -- Playwright requires the pattern
  user: async ({}, provide) => {
    const user = await createUser('e2e')
    await provide(user)
    await removeUser(user)
  },
  // Every test fails on a script error or a blocked resource, asked for or not.
  problems: [async ({ page }, provide) => {
    const problems: string[] = []
    watch(page, problems)
    await provide(problems)
    expect(problems).toEqual([])
  }, { auto: true }],
})
export { expect }

export async function signIn(page: Page, user: Pick<TestUser, 'email' | 'password'>, path = '/dashboard') {
  await page.goto(path)
  await page.getByLabel('Email', { exact: true }).fill(user.email)
  await page.getByLabel('Password').fill(user.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('navigation', { name: 'Main' }).first()).toBeVisible()
}

export type Upload = { name: string; mimeType: string; buffer: Buffer }
export const pdf = (name: string, bytes: Uint8Array): Upload => ({ name, mimeType: 'application/pdf', buffer: Buffer.from(bytes) })
export const uniqueName = (prefix: string) => `${prefix} ${randomUUID().slice(0, 6)}`

export const tray = (page: Page) => page.getByRole('region', { name: 'Uploads' })

/** Adds files through the dialog, the way a person would. */
export async function upload(page: Page, files: Upload | Upload[]) {
  await page.getByRole('button', { name: /^Add (documents|your first document|to this folder)$/ }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Add documents' })
  await dialog.locator('input[type=file]').setInputFiles(files)
  await dialog.getByRole('button', { name: /^Upload/ }).click()
}
