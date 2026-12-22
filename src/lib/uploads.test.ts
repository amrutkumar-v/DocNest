// @vitest-environment node
// jsdom files cannot be read; Node's can, like a browser's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { UploadCancelled, type TransferOptions } from '@/lib/transfer'
import { UploadQueue, type ResumeRecord, type UploadDeps } from '@/lib/uploads'

const pdf = (name: string, body = name) => new File([`%PDF-1.7 ${body}`], name, { type: 'application/pdf' })
const offline = () => new TypeError('Failed to fetch')

/** A queue whose network is a set of functions each test can replace. */
function setUp(overrides: Partial<UploadDeps> = {}) {
  const memory = new Map<string, ResumeRecord>()
  const deps: UploadDeps = {
    userId: 'user-1',
    hash: async (file) => `hash of ${await file.text()}`,
    sample: async (file) => {
      const bytes = new Uint8Array(await file.arrayBuffer())
      return { head: bytes, tail: bytes }
    },
    findDuplicate: vi.fn(async () => null),
    remainingBytes: async () => 1_000_000,
    transfer: vi.fn(async () => {}),
    save: vi.fn(async () => {}),
    discard: vi.fn(async () => {}),
    afterSave: vi.fn(async () => {}),
    onChange: vi.fn(),
    resume: { get: (hash) => memory.get(hash), set: (hash, record) => void (record ? memory.set(hash, record) : memory.delete(hash)) },
    ...overrides,
  }
  const queue = new UploadQueue(deps)
  const statuses = () => queue.getSnapshot().map((item) => item.status)
  const settled = (...expected: string[]) => vi.waitFor(() => expect(statuses()).toEqual(expected))
  return { deps, queue, memory, statuses, settled }
}

describe('UploadQueue', () => {
  it('stores a file, then its record, then reads it', async () => {
    const order: string[] = []
    const { deps, queue, settled } = setUp({
      transfer: vi.fn(async () => void order.push('transfer')), save: vi.fn(async () => void order.push('save')), afterSave: vi.fn(async () => void order.push('read')),
    })
    queue.add([pdf('my_lease.pdf')])
    await settled('done')
    expect(order).toEqual(['transfer', 'save', 'read'])
    const saved = vi.mocked(deps.save).mock.calls[0][0]
    expect(saved).toMatchObject({ title: 'My lease', mime: 'application/pdf', fileName: 'my_lease.pdf' })
    expect(saved.path).toBe(`user-1/${saved.id}/my_lease.pdf`)
  })

  it('counts a document as saved even when reading its text fails', async () => {
    const { queue, settled } = setUp({ afterSave: async () => { throw new Error('unreadable') } })
    queue.add([pdf('a.pdf')])
    await settled('done')
  })

  it.each([
    ['an empty file', new File([], 'empty.pdf'), /empty/],
    ['a program named .pdf', new File(['MZ\u0000\u0001'], 'tool.pdf'), /isn’t supported/],
    ['a web page', new File(['<script></script>'], 'page.html'), /isn’t supported/],
  ])('refuses %s before sending anything', async (_name, file, message) => {
    const { deps, queue, settled } = setUp()
    queue.add([file])
    await settled('failed')
    expect(queue.getSnapshot()[0]).toMatchObject({ retryable: false, error: expect.stringMatching(message) })
    expect(deps.transfer).not.toHaveBeenCalled()
  })

  it('refuses a file that would not fit', async () => {
    const { deps, queue, settled } = setUp({ remainingBytes: async () => 3 })
    queue.add([pdf('a.pdf')])
    await settled('failed')
    expect(deps.transfer).not.toHaveBeenCalled()
  })

  it('asks before storing a file the vault already has', async () => {
    const { deps, queue, settled } = setUp({ findDuplicate: async () => ({ id: 'd1', title: 'Lease', deleted_at: null }) })
    const [id] = queue.add([pdf('a.pdf')])
    await settled('duplicate')
    expect(deps.transfer).not.toHaveBeenCalled()
    queue.keepBoth(id)
    await settled('done')
  })

  it('notices the same file twice in one batch', async () => {
    let finish = () => {}
    const { deps, queue, statuses } = setUp({ transfer: vi.fn(() => new Promise<void>((resolve) => { finish = resolve })) })
    queue.add([pdf('one.pdf', 'same'), pdf('two.pdf', 'same')])
    await vi.waitFor(() => expect(statuses().sort()).toEqual(['duplicate', 'uploading']))
    finish()
    await vi.waitFor(() => expect(statuses().sort()).toEqual(['done', 'duplicate']))
    expect(deps.save).toHaveBeenCalledTimes(1)
  })

  it('runs three at a time and finishes all of them', async () => {
    let running = 0
    let most = 0
    const { queue, settled } = setUp({
      transfer: async () => {
        most = Math.max(most, ++running)
        await new Promise((resolve) => setTimeout(resolve, 2))
        running -= 1
      },
    })
    queue.add(Array.from({ length: 8 }, (_, i) => pdf(`${i}.pdf`)))
    await settled(...Array<string>(8).fill('done'))
    expect(most).toBe(3)
  })

  it('cancels a running upload and saves nothing', async () => {
    const { deps, queue, memory, settled } = setUp({
      transfer: ({ signal, onStarted }: TransferOptions) => new Promise((_resolve, reject) => {
        onStarted?.('https://upload/1')
        signal?.addEventListener('abort', () => reject(new UploadCancelled()))
      }),
    })
    const [id] = queue.add([pdf('a.pdf')])
    await settled('uploading')
    queue.cancel(id)
    await settled('cancelled')
    expect(deps.save).not.toHaveBeenCalled()
    expect(memory.size).toBe(0)
  })

  it('removes the stored file when its record is refused, and can try again', async () => {
    const save = vi.fn<UploadDeps['save']>().mockRejectedValueOnce(new Error('refused')).mockResolvedValue()
    const { deps, queue, settled } = setUp({ save })
    const [id] = queue.add([pdf('a.pdf')])
    await settled('failed')
    expect(deps.discard).toHaveBeenCalledWith(save.mock.calls[0][0].path)
    queue.retry(id)
    await settled('done')
  })

  describe('without a connection', () => {
    beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }))
    afterEach(() => void vi.useRealTimers())

    it('waits, then continues the same upload where it stopped', async () => {
      const seen: (string | undefined)[] = []
      const { deps, queue, settled } = setUp({
        transfer: async ({ resumeUrl, onStarted }: TransferOptions) => {
          seen.push(resumeUrl)
          if (seen.length > 1) return
          onStarted?.('https://upload/1')
          throw offline()
        },
      })
      queue.add([pdf('a.pdf')])
      await settled('waiting')
      queue.resumeWaiting()
      await settled('done')
      expect(seen).toEqual([undefined, 'https://upload/1'])
      expect(deps.save).toHaveBeenCalledTimes(1)
    })

    it('tries again by itself when the browser does not notice the connection is back', async () => {
      let attempts = 0
      const { queue, settled } = setUp({ transfer: async () => { if (++attempts === 1) throw offline() } })
      queue.add([pdf('a.pdf')])
      await settled('waiting')
      await vi.advanceTimersByTimeAsync(15_000)
      await settled('done')
    })

    it('does not send the file again when only saving its record failed', async () => {
      const save = vi.fn<UploadDeps['save']>().mockRejectedValueOnce(offline()).mockResolvedValue()
      const { deps, queue, settled } = setUp({ save })
      queue.add([pdf('a.pdf')])
      await settled('waiting')
      queue.resumeWaiting()
      await settled('done')
      // Same identity both times, so a record that did arrive is not doubled.
      expect(save.mock.calls[0][0].id).toBe(save.mock.calls[1][0].id)
      expect(deps.discard).not.toHaveBeenCalled()
    })
  })

  it('adds a version beside the document it belongs to', async () => {
    const { deps, queue, settled } = setUp({ findDuplicate: async () => ({ id: 'x', title: 'X', deleted_at: null }) })
    queue.add([pdf('final.pdf')], { versionOf: { id: 'doc-9' } })
    await settled('done')
    expect(vi.mocked(deps.save).mock.calls[0][0].path).toMatch(/^user-1\/doc-9\/[0-9a-f]{8}-final\.pdf$/)
  })
})
