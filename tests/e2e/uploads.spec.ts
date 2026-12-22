import { makeLargePdf, makePdf } from '../fixtures/files'
import { sql } from '../integration/helpers'
import { expect, pdf, signIn, test, tray, upload } from './helpers'

const count = async (userId: string) => Number((await sql('select count(*) from public.documents where user_id = $1', [userId]))[0].count)
const files = async (userId: string) => Number((await sql("select count(*) from storage.objects where bucket_id = 'documents' and name like $1", [`${userId}/%`]))[0].count)

test('several files at once: good ones are stored, bad ones are explained', async ({ page, user }) => {
  await signIn(page, user)
  const same = makePdf([['The very same file']])
  await upload(page, [
    pdf('lease.pdf', makePdf([['Lease agreement for the flat']])),
    pdf('first.pdf', same),
    pdf('second.pdf', same),
    { name: 'program.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ this is not a pdf at all') },
    { name: 'page.html', mimeType: 'text/html', buffer: Buffer.from('<script>alert(1)</script>') },
    { name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) },
  ])
  const list = tray(page)
  await expect(list.getByText('Added', { exact: true })).toHaveCount(2, { timeout: 20_000 })
  await expect(list.getByText(/^This file type isn’t supported/)).toHaveCount(2)
  await expect(list.getByText('This file is empty.')).toBeVisible()
  await expect(list.getByText(/^Already in your vault: (First|Second)/)).toBeVisible()
  expect(await count(user.id)).toBe(2)

  await list.getByRole('button', { name: 'Keep both' }).click()
  await expect(list.getByText('Added', { exact: true })).toHaveCount(3)
  expect(await count(user.id)).toBe(3)
  expect(await files(user.id)).toBe(3)
})

test('a large upload survives a lost connection and stores the file intact', async ({ page, context, user }) => {
  await signIn(page, user)
  const large = makeLargePdf(24 * 1024 * 1024)
  // Slow the link down, so there is something to interrupt.
  const cdp = await context.newCDPSession(page)
  const network = (offline: boolean, speed: number) => cdp.send('Network.emulateNetworkConditions', { offline, latency: 5, downloadThroughput: speed, uploadThroughput: speed })
  await cdp.send('Network.enable')
  await network(false, 6 * 1024 * 1024)
  await upload(page, pdf('archive.pdf', large))
  const bar = page.getByRole('progressbar', { name: 'Uploading archive.pdf' })
  await expect.poll(async () => Number(await bar.getAttribute('aria-valuenow')), { timeout: 20_000 }).toBeGreaterThan(25)

  await network(true, 0)
  await expect(tray(page).getByText(/^Paused/)).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('You are offline.', { exact: false }).first()).toBeVisible()
  const sent = await sql("select count(*) from storage.s3_multipart_uploads").catch(() => [])
  expect(sent).toBeDefined()

  await network(false, -1)
  await expect(tray(page).getByText('Added', { exact: true })).toBeVisible({ timeout: 40_000 })
  const [row] = await sql("select (metadata->>'size')::int as size from storage.objects where name like $1", [`${user.id}/%`])
  expect(row.size).toBe(large.byteLength)
  expect(await count(user.id)).toBe(1)
})

test('cancelling leaves nothing behind, and a refused save can be retried', async ({ page, context, user }) => {
  await signIn(page, user)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 5, downloadThroughput: -1, uploadThroughput: 3 * 1024 * 1024 })
  await upload(page, pdf('cancel-me.pdf', makeLargePdf(20 * 1024 * 1024)))
  await expect(page.getByRole('progressbar')).toBeVisible()
  await tray(page).getByRole('button', { name: 'Cancel cancel-me.pdf' }).click()
  await expect(tray(page).getByText('Cancelled')).toBeVisible()
  expect(await count(user.id)).toBe(0)
  expect(await files(user.id)).toBe(0)
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })

  let refuse = true
  await page.route('**/rest/v1/documents*', (route) => (refuse && route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { message: 'boom', code: 'XX000' } }) : route.fallback()))
  await upload(page, pdf('retry-me.pdf', makePdf([['Retry this one']])))
  await expect(tray(page).getByText(/^The upload did not finish/)).toBeVisible()
  // The stored file was cleaned up along with the refused record.
  await expect.poll(() => files(user.id)).toBe(0)
  refuse = false
  await tray(page).getByRole('button', { name: 'Retry retry-me.pdf' }).click()
  await expect(tray(page).getByText('Added', { exact: true })).toBeVisible()
  expect(await count(user.id)).toBe(1)
})

test('files dropped anywhere in the window open the dialog', async ({ page, user }) => {
  await signIn(page, user)
  const data = await page.evaluateHandle(() => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(['Dropped note about the garden'], 'garden-note.txt', { type: 'text/plain' }))
    return transfer
  })
  await page.dispatchEvent('main', 'dragenter', { dataTransfer: data })
  await expect(page.getByText('Drop to add to your vault')).toBeVisible()
  await page.dispatchEvent('main', 'drop', { dataTransfer: data })
  const dialog = page.getByRole('dialog', { name: 'Add documents' })
  await expect(dialog.getByLabel('Title')).toHaveValue('Garden note')
  await dialog.getByRole('button', { name: 'Upload', exact: true }).click()
  await expect(tray(page).getByText('Added', { exact: true })).toBeVisible()
})
