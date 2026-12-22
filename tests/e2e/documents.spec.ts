import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'

import { INSURANCE_PAGES, makePdf } from '../fixtures/files'
import { addDocument, isoInDays } from '../integration/helpers'
import { createUser, expect, pdf, removeUser, signIn, test, tray, upload } from './helpers'

test('a scanned picture is read on the device, and answers quote it', async ({ page, browser, user }) => {
  const scanner = await browser.newPage({ viewport: { width: 1000, height: 700 } })
  await scanner.setContent(`<body style="font:32px Georgia;padding:60px;line-height:1.6;background:#fff">
    <h1 style="font-size:44px">Vaccination certificate</h1><p>Patient: Noor Example</p><p>Vaccination date: 14 March 2025</p>
    <p>This certificate is valid until 14 March 2031.</p><p>Hospital: Lakeside Clinic</p></body>`)
  const image = await scanner.screenshot()
  await scanner.close()

  // Nothing may leave for anywhere but the app itself and its own backend.
  const hosts = new Set<string>()
  page.on('request', (request) => request.url().startsWith('http') && hosts.add(new URL(request.url()).host))
  await signIn(page, user)
  await upload(page, { name: 'scan.png', mimeType: 'image/png', buffer: image })
  await expect(tray(page).getByText('Added', { exact: true })).toBeVisible({ timeout: 40_000 })
  await tray(page).getByRole('link', { name: 'Open' }).click()
  await page.getByRole('tab', { name: 'Insights' }).click()
  await expect(page.getByText(/recognised from a picture with about \d+% confidence/)).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'Expiry date' })).toContainText('14 March 2031')
  await expect(page.getByRole('listitem').filter({ hasText: 'Category' })).toContainText('Medical')
  await page.getByRole('tab', { name: 'Ask' }).click()
  await page.getByLabel('Ask about this document').fill('Until when is the certificate valid?')
  await page.getByRole('button', { name: 'Ask', exact: true }).click()
  await expect(page.getByRole('blockquote').first()).toContainText('14 March 2031')
  await expect(page.getByText('Read from a scan, so check the original').first()).toBeVisible()
  await page.getByLabel('Ask about this document').fill('What is the wifi password?')
  await page.getByRole('button', { name: 'Ask', exact: true }).click()
  await expect(page.getByText('The text does not seem to mention this.')).toBeVisible()
  expect([...hosts].sort()).toEqual(['127.0.0.1:46321', 'localhost:4173'])
})

test('versions: upload a new one, go back to the old one', async ({ page, user }) => {
  const document = await addDocument(user, { title: 'Contract', lines: [['First draft']] })
  await signIn(page, user, `/documents/${document.id}?tab=versions`)
  await page.getByLabel('Upload new version').setInputFiles(pdf('contract-final.pdf', makePdf([['Final text about marmalade'], ['Second page']])))
  await expect(page.getByText('Page 1 of 2 pages')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Download version 2' })).toBeVisible()
  // The new version's text is what search finds now.
  await expect(tray(page).getByText('Added', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Make version 1 current' }).click()
  await expect(page.getByText('Version 1 is current again')).toBeVisible()
  await expect(page.getByText('Page 1 of 1 page')).toBeVisible()
  await page.getByRole('button', { name: 'Delete version 2' }).click()
  await page.getByRole('button', { name: 'Delete version', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Download version 2' })).toHaveCount(0)
})

test('bulk actions, filters in the address, and undo', async ({ page, user }) => {
  await addDocument(user, { title: 'Alpha', lines: [['alpha one']], row: { category: 'Finance', tags: ['tax'] } })
  await addDocument(user, { title: 'Beta', lines: [['beta two']], row: { category: 'Finance', expires_at: isoInDays(5) } })
  await addDocument(user, { title: 'Gamma', lines: [['gamma three']], row: { category: 'Medical', expires_at: isoInDays(-3) } })
  await signIn(page, user, '/documents')
  const item = (name: string) => page.getByRole('link', { name, exact: true })
  await expect(item('Gamma')).toBeVisible()

  await page.getByLabel('Category', { exact: true }).selectOption('Finance')
  await expect(item('Gamma')).toHaveCount(0)
  await expect(page).toHaveURL(/category=Finance/)
  await page.reload()
  await expect(item('Alpha')).toBeVisible()
  await expect(item('Gamma')).toHaveCount(0)
  await page.getByLabel('Category', { exact: true }).selectOption('')
  await page.getByLabel('Expiry', { exact: true }).selectOption('expired')
  await expect(item('Gamma')).toBeVisible()
  await expect(item('Alpha')).toHaveCount(0)
  await page.getByLabel('Expiry', { exact: true }).selectOption('')

  await expect(item('Alpha')).toBeVisible()
  await page.getByLabel('Select Alpha').check()
  await page.getByLabel('Select Beta').check()
  await expect(page.getByText('2 selected')).toBeVisible()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(item('Alpha')).toHaveCount(0)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(item('Alpha')).toBeVisible()
  await expect(item('Beta')).toBeVisible()

  await page.keyboard.press('Control+k')
  await page.getByRole('combobox', { name: 'Search everything' }).fill('alpha')
  await expect(page.getByRole('option', { name: /^Alpha/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: 'Alpha', level: 1 })).toBeVisible()
})

test('a backup restores into another account', async ({ page, user }) => {
  const { data: folder } = await user.client.from('folders').insert({ name: 'Policies' }).select().single()
  await addDocument(user, { title: 'Home cover', fileName: 'home.pdf', lines: INSURANCE_PAGES, row: { folder_id: folder!.id, tags: ['home'], notes: 'Call the broker', category: 'Insurance' } })
  await addDocument(user, { title: 'Plain note', fileName: 'note.pdf', lines: [['A plain note']] })
  await signIn(page, user, '/settings')
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download backup' }).click()])
  const path = (await download.path())!
  const entries = unzipSync(new Uint8Array(readFileSync(path)))
  expect(Object.keys(entries).filter((name) => name.startsWith('files/'))).toHaveLength(2)
  await page.getByRole('main').getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Sign in to your vault' })).toBeVisible()

  const other = await createUser('restore')
  try {
    await signIn(page, other, '/settings')
    // Signing in again must not show anything of the previous account.
    await expect(page.getByText(user.email)).toHaveCount(0)
    await page.getByLabel('Backup file').setInputFiles({ name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('PK nonsense') })
    await expect(page.getByText('This file is not a DocNest backup.')).toBeVisible()
    await page.getByLabel('Backup file').setInputFiles(path)
    await expect(tray(page).getByText('Added', { exact: true })).toHaveCount(2, { timeout: 20_000 })
    const { data } = await other.client.from('documents').select('title, tags, notes, category, folders(name)').order('title')
    expect(data).toEqual([
      { title: 'Home cover', tags: ['home'], notes: 'Call the broker', category: 'Insurance', folders: { name: 'Policies' } },
      { title: 'Plain note', tags: [], notes: null, category: 'Other', folders: null },
    ])
  } finally {
    await removeUser(other)
  }
})
