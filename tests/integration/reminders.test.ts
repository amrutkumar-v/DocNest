import { createServer, type Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { addDocument, admin, closeSql, createUser, FUNCTIONS_URL, removeUser, sql, type TestUser } from './helpers'

/** Runs the scheduler as if it were `now`. */
const run = async (now: string) => (await sql<{ n: number }>('select private.generate_notifications($1) as n', [now]))[0].n
const feed = async (user: TestUser) =>
  (await user.client.from('notifications').select('type, title, body, created_at').order('created_at')).data!

async function withUser(prefs: object | null, body: (user: TestUser) => Promise<void>) {
  const user = await createUser('remind')
  try {
    if (prefs) expect((await user.client.from('notification_preferences').upsert(prefs)).error).toBeNull()
    await body(user)
  } finally {
    await removeUser(user)
  }
}

describe('expiry reminders', () => {
  it('speaks up once per threshold, however often the scheduler runs', () =>
    withUser({ remind_days: [30, 7, 1], timezone: 'UTC', delivery_hour: 9 }, async (user) => {
      await addDocument(user, { title: 'Passport', row: { expires_at: '2031-05-31T12:00:00Z' } })
      await run('2031-04-30T10:00:00Z') // 31 days: silent
      expect(await feed(user)).toEqual([])
      for (const at of ['2031-05-01T08:59:00Z', '2031-05-01T09:00:00Z', '2031-05-01T09:15:00Z', '2031-05-02T09:00:00Z', '2031-05-24T09:00:00Z', '2031-05-30T09:00:00Z']) await run(at)
      expect((await feed(user)).map((n) => n.title)).toEqual(['Passport expires in 30 days', 'Passport expires in 7 days', 'Passport expires tomorrow'])
      expect(new Date((await feed(user))[0].created_at).toISOString()).toBe('2031-05-01T09:00:00.000Z')
      await run('2031-06-01T09:00:00Z')
      await run('2031-06-02T09:00:00Z')
      const overdue = (await feed(user)).filter((n) => n.type === 'overdue')
      expect(overdue).toHaveLength(1)
      expect(overdue[0]).toMatchObject({ title: 'Passport has expired', body: 'It expired on 31 May 2031.' })
    }))

  it('sends one message, not a backlog, after an outage', () =>
    withUser({ remind_days: [30, 7, 1], timezone: 'UTC' }, async (user) => {
      await addDocument(user, { title: 'Permit', row: { expires_at: '2031-05-31T12:00:00Z' } })
      await run('2031-05-26T12:00:00Z')
      expect((await feed(user)).map((n) => n.title)).toEqual(['Permit expires in 5 days'])
    }))

  it('uses the user’s own morning and calendar day', () =>
    withUser({ remind_days: [1], timezone: 'Asia/Kolkata', delivery_hour: 9 }, async (user) => {
      // 31 May 23:59 in Kolkata is 18:29 UTC.
      await addDocument(user, { title: 'Visa', row: { expires_at: '2031-05-31T18:29:00Z' } })
      await run('2031-05-30T03:15:00Z') // 08:45 local
      expect(await feed(user)).toEqual([])
      await run('2031-05-30T03:30:00Z') // 09:00 local
      expect((await feed(user)).map((n) => n.title)).toEqual(['Visa expires tomorrow'])
    }))

  it('honours per-document days, opt-out, the bin and a changed date', () =>
    withUser({ remind_days: [7], timezone: 'UTC' }, async (user) => {
      const custom = await addDocument(user, { title: 'Custom', row: { expires_at: '2031-05-31T12:00:00Z', remind_days: [60] } })
      await addDocument(user, { title: 'Muted', row: { expires_at: '2031-05-31T12:00:00Z', remind_days: [] } })
      const binned = await addDocument(user, { title: 'Binned', row: { expires_at: '2031-05-31T12:00:00Z', remind_days: [60] } })
      await user.client.from('documents').update({ deleted_at: new Date().toISOString() }).eq('id', binned.id)
      await run('2031-04-10T09:00:00Z')
      expect((await feed(user)).map((n) => n.title)).toEqual(['Custom expires in 51 days'])
      await user.client.from('documents').update({ expires_at: '2031-06-05T12:00:00Z' }).eq('id', custom.id)
      await run('2031-04-10T09:15:00Z')
      expect(await feed(user)).toHaveLength(2)
      await run('2031-06-20T09:00:00Z')
      expect((await feed(user)).some((n) => n.title.startsWith('Muted'))).toBe(false)
      await user.client.from('notification_preferences').update({ reminders_enabled: false }).eq('user_id', user.id)
    }))

  it('rejects bad preferences', () =>
    withUser(null, async (user) => {
      const save = (row: object) => user.client.from('notification_preferences').upsert(row)
      expect((await save({ timezone: 'Mars/Olympus' })).error?.message).toBe('invalid_timezone')
      expect((await save({ timezone: '+05:30' })).error?.message).toBe('invalid_timezone')
      expect((await save({ delivery_hour: 24 })).error?.code).toBe('23514')
    }))
})

describe('custom reminders', () => {
  const add = async (user: TestUser, row: object) => {
    const { data, error } = await user.client.from('reminders').insert(row).select().single()
    if (error) throw error
    return data
  }
  const reload = async (user: TestUser, id: string) => (await user.client.from('reminders').select('*').eq('id', id).single()).data!

  it('keeps wall-clock time across daylight saving', () =>
    withUser(null, async (user) => {
      // New York leaves DST on 2 Nov 2031.
      const r = await add(user, { title: 'Pay rent', anchor_date: '2031-11-01', due_time: '09:00', timezone: 'America/New_York', recurrence: 'daily' })
      expect(new Date(r.next_fire_at).toISOString()).toBe('2031-11-01T13:00:00.000Z')
      await run('2031-11-01T13:00:00Z')
      expect(new Date((await reload(user, r.id)).next_fire_at).toISOString()).toBe('2031-11-02T14:00:00.000Z')
    }))

  it('repeats on the 31st without drifting after a short month', () =>
    withUser(null, async (user) => {
      const r = await add(user, { title: 'Statement', anchor_date: '2031-01-31', recurrence: 'monthly' })
      const seen: string[] = []
      for (const at of ['2031-01-31', '2031-02-28', '2031-03-31', '2031-04-30']) {
        await run(`${at}T09:00:00Z`)
        seen.push((await reload(user, r.id)).due_date)
      }
      expect(seen).toEqual(['2031-02-28', '2031-03-31', '2031-04-30', '2031-05-31'])
      expect(await feed(user)).toHaveLength(4)
    }))

  it('supports several lead times and never repeats one', () =>
    withUser(null, async (user) => {
      const r = await add(user, { title: 'Renew licence', kind: 'renewal', anchor_date: '2031-08-20', lead_days: [0, 14, 3, 14] })
      expect(r.lead_days).toEqual([14, 3, 0])
      for (const day of ['05', '06', '07', '17', '18', '20', '21']) await run(`2031-08-${day}T09:00:00Z`)
      expect((await feed(user)).map((n) => n.body)).toEqual(['Due in 14 days, on 20 Aug 2031.', 'Due in 3 days, on 20 Aug 2031.', 'Due today.'])
      expect(await reload(user, r.id)).toMatchObject({ status: 'active', next_fire_at: null })
    }))

  it('catches up once after an outage and stays on schedule', () =>
    withUser(null, async (user) => {
      const r = await add(user, { title: 'Weekly check', anchor_date: '2031-06-02', recurrence: 'weekly' })
      await run('2031-06-25T12:00:00Z') // three were missed
      expect(await feed(user)).toHaveLength(1)
      expect((await reload(user, r.id)).due_date).toBe('2031-06-30')
    }))

  it('completes, moves on, and reopens', () =>
    withUser(null, async (user) => {
      const once = await add(user, { title: 'One', anchor_date: '2031-01-01' })
      expect((await user.client.rpc('complete_reminder', { p_reminder_id: once.id })).data).toMatchObject({ status: 'completed', next_fire_at: null })
      const yearly = await add(user, { title: 'Every leap day', anchor_date: '2032-02-29', recurrence: 'yearly' })
      const next = await user.client.rpc('complete_reminder', { p_reminder_id: yearly.id })
      expect(next.data).toMatchObject({ status: 'active', due_date: '2033-02-28' })
      const again = await user.client.from('reminders').update({ status: 'active' }).eq('id', once.id).select().single()
      expect(again.data).toMatchObject({ completed_at: null })
      expect(again.data.next_fire_at).not.toBeNull()
      expect((await user.client.from('reminders').update({ next_fire_at: null }).eq('id', once.id)).error?.code).toBe('42501')
    }))

  it('is scheduled in the database', async () => {
    expect(await sql(`select schedule, active from cron.job where jobname = 'docnest-generate-notifications'`)).toEqual([{ schedule: '*/15 * * * *', active: true }])
  })
})

describe('email delivery', () => {
  let server: Server
  let mode: 'ok' | 'fail' = 'ok'
  const received: { key: string; auth: string; body: any }[] = []

  beforeAll(async () => {
    // Leftovers of other suites must not be mailed here.
    await sql(`update private.email_deliveries set status = 'cancelled' where status in ('pending', 'sending')`)
    server = createServer((req, res) => {
      let raw = ''
      req.on('data', (chunk) => (raw += chunk))
      req.on('end', () => {
        received.push({ key: String(req.headers['idempotency-key']), auth: String(req.headers.authorization), body: JSON.parse(raw) })
        res.writeHead(mode === 'ok' ? 200 : 503).end('{}')
      })
    })
    await new Promise<void>((resolve) => server.listen(46399, '0.0.0.0', resolve))
  })
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve))
    await closeSql()
  })

  const drain = (secret = 'local-cron-secret-for-tests-only') =>
    fetch(`${FUNCTIONS_URL}/expiry-reminders`, { method: 'POST', headers: { 'x-cron-secret': secret } })
  const mine = (user: TestUser) => received.filter((mail) => mail.body.to[0] === user.email)
  const age = (user: TestUser) => sql(`update private.email_deliveries set next_attempt_at = now() where user_id = $1`, [user.id])

  it('refuses callers without the secret', async () => {
    expect((await drain('wrong')).status).toBe(401)
    expect((await fetch(`${FUNCTIONS_URL}/expiry-reminders`, { method: 'POST' })).status).toBe(401)
  })

  it('sends one digest, escapes content, retries with the same key, never sends twice', () =>
    withUser({ timezone: 'UTC' }, async (user) => {
      await sql(`insert into public.reminders (user_id, title, anchor_date, next_fire_at) values
        ($1, '<b>Tax</b> & fees', current_date, now()), ($1, 'Second', current_date, now())`, [user.id])
      await sql(`update public.reminders set next_fire_at = now() - interval '1 minute' where user_id = $1`, [user.id])
      await run(new Date().toISOString())
      mode = 'fail'
      expect((await drain()).status).toBe(200)
      expect(mine(user)).toHaveLength(1)
      await drain()
      expect(mine(user)).toHaveLength(1) // backing off
      expect(await sql(`select distinct status, attempts, last_error from private.email_deliveries where user_id = $1`, [user.id]))
        .toEqual([{ status: 'pending', attempts: 1, last_error: 'HTTP 503' }])
      mode = 'ok'
      await age(user)
      await Promise.all([drain(), drain(), drain()])
      const mails = mine(user)
      expect(mails).toHaveLength(2)
      expect(mails[0].key).toBe(mails[1].key)
      expect(mails[1].auth).toBe('Bearer local-test-key')
      expect(mails[1].body.subject).toBe('2 DocNest reminders')
      expect(mails[1].body.html).toContain('&#60;b&#62;Tax&#60;/b&#62; &#38; fees')
      expect(mails[1].body.html).not.toContain('<b>Tax')
      await age(user)
      await drain()
      expect(mine(user)).toHaveLength(2)
    }))

  it('gives up after six tries, and respects the email switch', () =>
    withUser({ timezone: 'UTC' }, async (user) => {
      const fire = async (title: string) => {
        await sql(`insert into public.reminders (user_id, title, anchor_date) values ($1, $2, current_date)`, [user.id, title])
        await sql(`update public.reminders set next_fire_at = now() - interval '1 minute' where user_id = $1 and title = $2`, [user.id, title])
        await run(new Date().toISOString())
      }
      await fire('Doomed')
      mode = 'fail'
      for (let i = 0; i < 8; i++) { await age(user); await drain() }
      mode = 'ok'
      expect(mine(user)).toHaveLength(6)
      expect((await sql(`select status from private.email_deliveries where user_id = $1`, [user.id]))[0].status).toBe('failed')
      await user.client.from('notification_preferences').update({ email_enabled: false }).eq('user_id', user.id)
      await fire('App only')
      await drain()
      expect(mine(user)).toHaveLength(6)
      expect((await feed(user)).map((n) => n.title)).toEqual(['Doomed', 'App only'])
    }))

  it('frees a batch when the mailer dies half way', () =>
    withUser({ timezone: 'UTC' }, async (user) => {
      await sql(`with n as (insert into public.notifications (user_id, type, title, dedupe_key) values ($1, 'reminder', 'Crash', 'crash') returning id, user_id)
        insert into private.email_deliveries (notification_id, user_id) select id, user_id from n`, [user.id])
      const first = await admin.rpc('claim_email_batches', { p_limit: 50 })
      const batch = first.data.find((b: any) => b.email === user.email)
      expect((await admin.rpc('claim_email_batches', { p_limit: 50 })).data.some((b: any) => b.email === user.email)).toBe(false)
      await age(user)
      const second = (await admin.rpc('claim_email_batches', { p_limit: 50 })).data.find((b: any) => b.email === user.email)
      expect(second.batch_id).toBe(batch.batch_id)
      await admin.rpc('finish_email_batch', { p_batch_id: batch.batch_id, p_ok: true })
    }))
})
