import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Rail0ApiError,
  Rail0Client,
  UnexpectedResponseError,
  WaitTimeoutError,
} from '../src/index.js'

type Step = Error | [unknown, number?, Record<string, string>?]

/** Answers each request with the next step; the last one repeats. */
function answers(...steps: Step[]) {
  let i = 0
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
    const step = steps[Math.min(i++, steps.length - 1)] as Step
    if (step instanceof Error) throw step
    const [body, status = 200, headers = {}] = step
    return new Response(JSON.stringify(body), { status, headers })
  })
}
const client = (options = {}) => new Rail0Client({ baseUrl: 'http://localhost:3000', ...options })
const payment = (in_flight?: boolean, extra = {}) => ({
  id: 'p1',
  status: 'authorized',
  in_flight,
  ...extra,
})

afterEach(() => vi.restoreAllMocks())

describe('waitUntilSettled', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  /** Runs every timer until the call settles; `ms` is how long it took. */
  async function run<T>(call: Promise<T>) {
    const start = Date.now()
    const settled = call.then(
      (value) => ({ value, error: undefined, ms: Date.now() - start }),
      (error: unknown) => ({ value: undefined, error, ms: Date.now() - start }),
    )
    await vi.runAllTimersAsync()
    return settled
  }

  it('reads at once and returns a settled payment without waiting', async () => {
    const spy = answers([payment(false, { last_error_code: 'refund_expired' })])
    const { value, ms } = await run(client().payments.waitUntilSettled('p1'))
    expect(value).toMatchObject({ last_error_code: 'refund_expired' })
    expect(ms).toBe(0)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('polls while in flight, and does not read a missing in_flight as settled', async () => {
    const spy = answers([payment(true)], [payment(undefined)], [payment(false)])
    const { value, ms } = await run(client().payments.waitUntilSettled('p1', { interval: 1000 }))
    expect(value).toMatchObject({ in_flight: false })
    expect(spy).toHaveBeenCalledTimes(3)
    expect(ms).toBe(2000)
  })

  it.each(['confirmed', 'failed'])('returns a %s payout', async (status) => {
    const spy = answers([{ id: 'x', status: 'submitted' }], [{ id: 'x', status }])
    const { value, ms } = await run(client().payouts.waitUntilSettled('x'))
    expect(value).toMatchObject({ status })
    expect(ms).toBe(3000)
    expect(String(spy.mock.calls[0]?.[0])).toBe('http://localhost:3000/payouts/x')
  })

  it('stops at the deadline, not past it, with the last record read', async () => {
    const spy = answers([payment(true)])
    const { error, ms } = await run(
      client().payments.waitUntilSettled('p1', { timeout: 5000, interval: 3000 }),
    )
    expect(error).toBeInstanceOf(WaitTimeoutError)
    expect(error).toMatchObject({ id: 'p1', last: { in_flight: true } })
    expect((error as Error).message).toContain('may still complete')
    expect(ms).toBe(5000)
    expect(spy).toHaveBeenCalledTimes(3) // 0 s, 3 s, and once more at 5 s
  })

  it('tolerates network errors and 5xx, and honours Retry-After', async () => {
    answers(
      new TypeError('fetch failed'),
      [null, 502],
      [{ code: 'rate_limited' }, 429, { 'retry-after': '20' }],
      [payment(false)],
    )
    // Client-level retries are off here: they would sleep without knowing the deadline.
    const c = client({ retryOn429: true, maxRetries: 3 })
    const { value, ms } = await run(c.payments.waitUntilSettled('p1', { interval: 1000 }))
    expect(value).toMatchObject({ id: 'p1' })
    expect(ms).toBe(22_000)
  })

  it('does not read again before the Retry-After, nor wait for it past the deadline', async () => {
    const spy = answers([{ code: 'rate_limited' }, 429, { 'retry-after': '60' }])
    const { error, ms } = await run(client().payouts.waitUntilSettled('p1', { timeout: 10_000 }))
    expect(error).toBeInstanceOf(WaitTimeoutError)
    expect((error as WaitTimeoutError).last).toBeUndefined()
    expect((error as Error).cause).toBeInstanceOf(Rail0ApiError)
    expect(ms).toBe(10_000)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('gives up on a read that hangs near the deadline', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    )
    const { error, ms } = await run(client().payments.waitUntilSettled('p1', { timeout: 10_000 }))
    expect(error).toBeInstanceOf(WaitTimeoutError)
    expect(ms).toBe(10_000)
  })

  it.each([
    ['a 404', [{ code: 'not_found' }, 404] as Step, Rail0ApiError],
    ['an unexpected body', [[]] as Step, UnexpectedResponseError],
  ])('raises %s at once', async (_name, step, type) => {
    const spy = answers(step)
    const { error, ms } = await run(client().payments.waitUntilSettled('p1'))
    expect(error).toBeInstanceOf(type)
    expect(ms).toBe(0)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('is cancelled by its own signal and by the client one', async () => {
    for (const where of ['call', 'client']) {
      answers([payment(true)])
      const controller = new AbortController()
      setTimeout(() => controller.abort(new Error('cancelled')), 500)
      const { signal } = controller
      const c = client(where === 'client' ? { signal } : {})
      const { error, ms } = await run(
        c.payments.waitUntilSettled('p1', where === 'call' ? { signal } : {}),
      )
      expect((error as Error).message).toBe('cancelled')
      expect(ms).toBe(500)
    }
  })

  it('refuses an interval of 0 or less, and only that', async () => {
    const spy = answers([payment(false)])
    for (const interval of [0, -1, Number.NaN]) {
      const { error } = await run(client().payments.waitUntilSettled('p1', { interval }))
      expect(error).toBeInstanceOf(RangeError)
    }
    expect(spy).not.toHaveBeenCalled()
    const { value } = await run(client().payments.waitUntilSettled('p1', { timeout: 0 }))
    expect(value).toMatchObject({ id: 'p1' })
  })
})

describe('listAll', () => {
  const page = (ids: string[], next?: string): Step => [
    ids.map((id) => ({ id })),
    200,
    next ? { 'x-next-cursor': next } : {},
  ]
  async function ids(rows: AsyncIterable<{ id?: string }>) {
    const out: (string | undefined)[] = []
    for await (const row of rows) out.push(row.id)
    return out
  }
  const queries = (spy: ReturnType<typeof answers>) =>
    spy.mock.calls.map((c) => new URL(String(c[0])).searchParams)

  it.each(['payments', 'payouts'] as const)(
    'walks %s from the first page to the last',
    async (r) => {
      const spy = answers(page(['a', 'b'], 'c1'), page(['c'], 'c2'), page([]))
      expect(await ids(client()[r].listAll({ status: ['failed' as never] }))).toEqual([
        'a',
        'b',
        'c',
      ])
      const sent = queries(spy)
      expect(sent.map((q) => q.get('after'))).toEqual(['', 'c1', 'c2'])
      expect(sent.every((q) => q.get('status') === 'failed' && q.get('per_page') === '100')).toBe(
        true,
      )
    },
  )

  it('fetches a page only when the loop gets there', async () => {
    const spy = answers(page(['a', 'b'], 'c1'), page(['c']))
    for await (const row of client().payments.listAll()) if (row.id === 'b') break
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('walks events from a given one until caught up', async () => {
    const spy = answers(page(['e2'], 'e2'), page(['e3']))
    expect(await ids(client().events.listAll({ after: 'e1' }))).toEqual(['e2', 'e3'])
    expect(queries(spy).map((q) => q.get('after'))).toEqual(['e1', 'e2'])
    // The feed refuses an empty `after`: the start is no parameter at all.
    vi.restoreAllMocks()
    const start = answers(page([]))
    await ids(client().events.listAll({ after: '' }))
    expect(queries(start)[0]?.has('after')).toBe(false)
  })

  it('stops with an error when the gateway repeats a cursor', async () => {
    const spy = answers(page(['a'], 'c1'))
    await expect(ids(client().payouts.listAll())).rejects.toThrow('repeated the cursor')
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('refuses page', async () => {
    const spy = answers(page([]))
    await expect(ids(client().payments.listAll({ page: 2 } as never))).rejects.toThrow(/page/)
    expect(spy).not.toHaveBeenCalled()
  })
})
