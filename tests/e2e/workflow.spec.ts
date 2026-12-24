import { randomUUID } from 'node:crypto'

import { INSURANCE_PAGES, makePdf } from '../fixtures/files'
import { admin, latestMail } from '../integration/helpers'
import { expect, pdf, test, tray, upload, watch } from './helpers'

/** The whole journey the product exists for, as one person would live it. */
test('register, upload, preview, organise, search, remind, share, revoke, delete, restore', async ({ page, browser, problems }) => {
  test.setTimeout(120_000)
  const email = `journey-${randomUUID().slice(0, 8)}@example.test`
  const password = `Journey-${randomUUID()}`
  try {
    await test.step('register and confirm by email', async () => {
      await page.goto('/')
      await page.getByRole('button', { name: 'Create an account' }).click()
      await page.getByLabel('Name (optional)').fill('Asha Example')
      await page.getByLabel('Email', { exact: true }).fill(email)
      await page.getByLabel('Password').fill('short')
      await page.getByRole('button', { name: 'Create account' }).click()
      await expect(page.getByText('Use at least 10 characters.')).toBeVisible()
      await page.getByLabel('Password').fill(password)
      await page.getByRole('button', { name: 'Create account' }).click()
      await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible()
      const mail = await latestMail(email)
      await page.goto(/href="([^"]+)"/.exec(mail.HTML)![1].replaceAll('&amp;', '&'))
      await expect(page.getByRole('heading', { name: /Asha/ })).toBeVisible()
    })

    await test.step('upload', async () => {
      await upload(page, pdf('car_policy_2030.pdf', makePdf(INSURANCE_PAGES)))
      await expect(tray(page).getByText('Added', { exact: true })).toBeVisible({ timeout: 30_000 })
    })

    await test.step('preview draws the real page', async () => {
      await tray(page).getByRole('link', { name: 'Open' }).click()
      await expect(page.getByText(/^Page 1 of/)).toBeVisible()
      await expect.poll(() => page.getByRole('img', { name: 'Page 1', exact: true }).evaluate((canvas: HTMLCanvasElement) => {
        if (!canvas.width) return 0
        const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
        let dark = 0
        for (let i = 0; i < data.length; i += 4) if (data[i] < 100 && data[i + 3] > 200) dark += 1
        return dark
      })).toBeGreaterThan(200)
      await tray(page).getByRole('button', { name: 'Close uploads' }).click()
    })

    await test.step('organise: apply suggestions, create a folder, move', async () => {
      await page.getByRole('tab', { name: 'Insights' }).click()
      const suggestions = page.getByRole('listitem')
      await suggestions.filter({ hasText: 'Expiry date' }).getByRole('button', { name: 'Apply expiry date' }).click()
      await expect(page.getByText('Suggestion applied')).toBeVisible()
      await page.getByRole('button', { name: 'Apply category' }).click()
      await expect(page.getByText(/^Insurance · /)).toBeVisible()
      await page.getByRole('tab', { name: 'Details' }).click()
      await page.getByLabel('Title').fill('Car insurance policy')
      await page.getByRole('button', { name: 'Save details' }).click()
      await expect(page.getByRole('heading', { name: 'Car insurance policy', level: 1 })).toBeVisible()

      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Documents' }).click()
      await page.getByRole('button', { name: 'New folder' }).click()
      await page.getByRole('dialog').getByLabel('Name').fill('Vehicles')
      await page.getByRole('button', { name: 'Create folder' }).click()
      await expect(page.getByText('This folder is empty')).toBeVisible()
      await page.getByRole('button', { name: 'All documents' }).click()
      await page.getByRole('button', { name: 'Actions for Car insurance policy' }).click()
      await page.getByRole('menuitem', { name: 'Move to folder' }).click()
      await page.getByRole('dialog').getByLabel('Folder').selectOption({ label: 'Vehicles' })
      await page.getByRole('button', { name: 'Move', exact: true }).click()
      await expect(page.getByText('1 document moved')).toBeVisible()
      await page.getByRole('navigation', { name: 'Folders' }).getByRole('button', { name: /^Vehicles/ }).click()
      await expect(page.getByRole('link', { name: 'Car insurance policy' })).toBeVisible()
      await page.getByRole('button', { name: 'All documents' }).click()
    })

    await test.step('search: words inside the document, and plain language', async () => {
      const search = page.getByRole('searchbox', { name: 'Search documents' })
      await search.fill('deductible')
      await expect(page.locator('mark').first()).toBeVisible()
      await expect(page.getByRole('link', { name: 'Car insurance policy' })).toBeVisible()
      await search.fill('zebra')
      await expect(page.getByText('No matching documents')).toBeVisible()
      await search.fill('insurance pdf')
      await expect(page.getByText('Understood as:')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Car insurance policy' })).toBeVisible()
      await page.getByRole('link', { name: 'Car insurance policy' }).click()
    })

    await test.step('set a reminder', async () => {
      await page.getByRole('tab', { name: 'Reminders' }).click()
      await page.getByRole('button', { name: 'Add reminder' }).click()
      await page.getByRole('dialog').getByLabel('Remind me to').fill('Renew car insurance')
      await page.getByRole('dialog').getByLabel('Repeats').selectOption('yearly')
      await page.getByRole('button', { name: 'Create reminder' }).click()
      await expect(page.getByRole('tabpanel').getByText('Renew car insurance', { exact: true })).toBeVisible()
      await expect(page.getByText('Yearly')).toBeVisible()
    })

    const visitorContext = await browser.newContext()
    const visitor = await visitorContext.newPage()
    watch(visitor, problems)
    let link = ''
    await test.step('share with a passcode and open it without an account', async () => {
      await page.getByRole('button', { name: 'Share', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('Passcode (optional)').fill('blue-otter')
      await dialog.getByRole('button', { name: 'Create link' }).click()
      link = await dialog.getByLabel('Link', { exact: true }).inputValue()
      await dialog.getByRole('button', { name: 'Done' }).click()

      await visitor.goto(link)
      await expect(visitor.getByRole('heading', { name: 'This link has a passcode' })).toBeVisible()
      await expect(visitor.getByText('Car insurance policy')).toHaveCount(0)
      await visitor.getByLabel('Passcode').fill('wrong-guess')
      await visitor.getByRole('button', { name: 'Continue' }).click()
      await expect(visitor.getByText('That passcode is not correct.')).toBeVisible()
      await visitor.getByLabel('Passcode').fill('blue-otter')
      await visitor.getByRole('button', { name: 'Continue' }).click()
      await visitor.getByRole('button', { name: 'Open document' }).click()
      await expect(visitor.getByText(/^Page 1 of/)).toBeVisible()
      const [download] = await Promise.all([visitor.waitForEvent('download'), visitor.getByRole('button', { name: 'Download' }).click()])
      expect(download.suggestedFilename()).toBe('car_policy_2030.pdf')
    })

    await test.step('revoke: the link stops at once', async () => {
      await page.getByRole('tab', { name: 'Sharing' }).click()
      await expect(page.getByText(/1 view/)).toBeVisible()
      await page.getByRole('button', { name: 'Revoke' }).click()
      await expect(page.getByText('Revoked', { exact: true })).toBeVisible()
      await visitor.reload()
      await expect(visitor.getByRole('heading', { name: 'This link does not work' })).toBeVisible()
      await visitorContext.close()
    })

    await test.step('delete and restore', async () => {
      await page.getByRole('button', { name: 'Actions for Car insurance policy' }).click()
      await page.getByRole('menuitem', { name: 'Move to recycle bin' }).click()
      await expect(page.getByText('1 document moved to the recycle bin')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Car insurance policy' })).toHaveCount(0)
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Recycle bin' }).click()
      await page.getByRole('button', { name: 'Restore Car insurance policy' }).click()
      await expect(page.getByText('The recycle bin is empty')).toBeVisible()
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Documents' }).click()
      await page.getByRole('link', { name: 'Car insurance policy' }).click()
      await expect(page.getByText(/^Page 1 of/)).toBeVisible()
    })
  } finally {
    const { data } = await admin.auth.admin.listUsers({ perPage: 1000 })
    const created = data.users.find((entry) => entry.email === email)
    if (created) await admin.auth.admin.deleteUser(created.id)
  }
})
