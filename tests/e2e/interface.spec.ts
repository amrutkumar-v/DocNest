import AxeBuilder from '@axe-core/playwright'

import { addDocument, isoInDays } from '../integration/helpers'
import { expect, signIn, test, type TestUser } from './helpers'

const LONG = 'A_very_long_document_name_without_any_spaces_that_would_push_a_careless_layout_off_the_screen_2031'

async function seed(user: TestUser) {
  const document = await addDocument(user, { title: LONG, fileName: `${LONG}.pdf`, row: { expires_at: isoInDays(4), tags: ['renewal', 'averylongtagthatgoesonandon', 'third'], category: 'Insurance' } })
  await addDocument(user, { title: 'Expired permit', row: { expires_at: isoInDays(-9), is_favorite: true } })
  await user.client.from('folders').insert({ name: 'Household and everything around it' })
  await user.client.from('reminders').insert({ title: 'Pay the annual fee', anchor_date: isoInDays(3).slice(0, 10), document_id: document.id, recurrence: 'yearly', timezone: 'Asia/Kolkata' })
  await user.client.rpc('create_share', { p_document_id: document.id, p_expires_at: isoInDays(2), p_label: 'For the broker' })
  return [
    '/dashboard', '/documents', `/documents/${document.id}`, `/documents/${document.id}?tab=insights`, `/documents/${document.id}?tab=versions`, `/documents/${document.id}?tab=sharing`,
    `/documents/${document.id}?tab=reminders`, `/documents/${document.id}?tab=activity`, '/reminders', '/categories', '/shared', '/activity', '/trash', '/settings', '/nowhere',
  ]
}

for (const [scheme, half] of [['light', 0], ['light', 1], ['dark', 0], ['dark', 1]] as const) {
  test(`every page is accessible (${scheme}, part ${half + 1})`, async ({ page, user }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    const paths = await seed(user)
    await signIn(page, user)
    const found: string[] = []
    for (const path of paths.filter((_, index) => index % 2 === half)) {
      await page.goto(path)
      await expect(page.getByRole('heading').first()).toBeVisible()
      await expect(page.getByText(/^(Loading|Opening the document|Loading the file)…$/)).toHaveCount(0)
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      for (const violation of violations) found.push(`${path} ${violation.id}: ${violation.nodes.slice(0, 2).map((node) => `${node.target.join(' ')} ${node.failureSummary?.split('\n')[1] ?? ''}`).join(' | ')}`)
    }
    expect(found).toEqual([])
  })
}

for (const scheme of ['light', 'dark'] as const) {
  test(`pages for people who are not signed in are accessible (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    const found: string[] = []
    const check = async (name: string) => {
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
      for (const violation of violations) found.push(`${name} ${violation.id}: ${violation.nodes[0].failureSummary}`)
    }
    await page.goto('/login')
    await expect(page.getByRole('heading', { name: 'Sign in to your vault' })).toBeVisible()
    // The local backend has no Google sign-in, so it must never be offered, not even for a moment.
    await expect(page.getByRole('button', { name: /google/i })).toHaveCount(0, { timeout: 1 })
    await check('sign in')
    await page.getByRole('button', { name: 'Create an account' }).click()
    await check('create account')
    await page.getByRole('button', { name: 'Back to sign in' }).click()
    await page.getByRole('button', { name: 'Forgot password?' }).click()
    await check('forgotten password')
    await page.goto(`/s#${'0'.repeat(64)}`)
    await expect(page.getByText('This link does not work')).toBeVisible()
    await check('dead share link')
    expect(found).toEqual([])
  })
}

for (const [name, width, height] of [['phone', 360, 740], ['tablet', 820, 1100]] as const) {
  test(`no page scrolls sideways on a ${name}`, async ({ page, user }, info) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width, height })
    const paths = await seed(user)
    await signIn(page, user)
    const wide: string[] = []
    for (const [index, path] of paths.entries()) {
      await page.goto(path)
      await expect(page.getByRole('heading').first()).toBeVisible()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      if (overflow > 0) wide.push(`${path}: ${overflow}px`)
      await page.screenshot({ path: info.outputPath(`${name}-${index}.png`) })
    }
    expect(wide).toEqual([])
  })
}

test('on a phone, everything is reachable by thumb', async ({ page, user }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await signIn(page, user)
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('dialog').getByRole('link', { name: 'Recycle bin' }).click()
  await expect(page.getByRole('heading', { name: 'Recycle bin', exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Add documents' }).click()
  await expect(page.getByRole('dialog', { name: 'Add documents' })).toBeVisible()
})

test('keyboard only: skip link, shortcuts and focus return', async ({ page, user }) => {
  await signIn(page, user)
  await page.keyboard.press('g')
  await page.keyboard.press('d')
  await expect(page.getByRole('heading', { name: 'Documents', level: 1 })).toBeVisible()
  await page.keyboard.press('/')
  await expect(page.getByRole('searchbox')).toBeFocused()
  await page.keyboard.type('u?')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Tab')
  const opener = page.getByRole('button', { name: 'New folder' })
  await opener.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog').getByLabel('Name')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(opener).toBeFocused()
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
})

test('works offline as an app, without keeping any account data on disk', async ({ page, context, user }) => {
  await addDocument(user, { title: 'Private thing' })
  await signIn(page, user, '/documents')
  await expect(page.getByRole('link', { name: 'Private thing' })).toBeVisible()
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await expect(page.getByRole('link', { name: 'Private thing' })).toBeVisible()
  const stored = await page.evaluate(async () => {
    const urls: string[] = []
    for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) urls.push(new URL(request.url).pathname)
    return urls
  })
  expect(stored).toContain('/index.html')
  expect(stored.filter((path) => path !== '/index.html' && !path.startsWith('/assets/'))).toEqual([])

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText(/^You are offline/)).toBeVisible()
  await expect(page.getByText('Private thing')).toHaveCount(0)
  await context.setOffline(false)
  await expect(page.getByRole('link', { name: 'Private thing' })).toBeVisible({ timeout: 15_000 })
})
