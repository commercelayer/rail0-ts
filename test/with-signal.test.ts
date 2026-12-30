import { afterEach, describe, expect, it, vi } from 'vitest'
import { Rail0Client } from '../src/client.js'

// withSignal: one call (or a group) can be cancelled without touching the rest of the client.

const hanging = (_url: string, init: RequestInit) =>
  new Promise<Response>((_, reject) => {
    if (init.signal?.aborted) reject(init.signal.reason)
    init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
  })

describe('client.withSignal', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('cancels its own calls only', async () => {
    vi.stubGlobal('fetch', vi.fn(hanging))
    const client = new Rail0Client({ baseUrl: 'http://gw.test' })
    const controller = new AbortController()
    const cancelled = client.withSignal(controller.signal).payments.list()
    let other = 'pending'
    client.payments.list().catch(() => {
      other = 'rejected'
    })
    controller.abort()
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
    expect(other).toBe('pending')
  })

  it('still honours the signal of the client, and nests', async () => {
    vi.stubGlobal('fetch', vi.fn(hanging))
    const whole = new AbortController()
    const outer = new AbortController()
    const client = new Rail0Client({ baseUrl: 'http://gw.test', signal: whole.signal })
    const nested = client.withSignal(outer.signal).withSignal(new AbortController().signal)
    const first = nested.health.get()
    outer.abort(new Error('outer'))
    await expect(first).rejects.toThrow('outer')
    const second = client.withSignal(new AbortController().signal).health.get()
    whole.abort(new Error('whole'))
    await expect(second).rejects.toThrow('whole')
  })

  it('cancels a wait between two reads', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ id: 'p', in_flight: true })),
    )
    const controller = new AbortController()
    const wait = new Rail0Client({ baseUrl: 'http://gw.test' })
      .withSignal(controller.signal)
      .payments.waitUntilSettled('p')
    setTimeout(() => controller.abort(new Error('left the page')), 20)
    await expect(wait).rejects.toThrow('left the page')
  })

  it('shares the session both ways', async () => {
    const sent: (string | null)[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        sent.push(new Headers(init.headers).get('authorization'))
        return Response.json([])
      }),
    )
    const client = new Rail0Client({ baseUrl: 'http://gw.test' })
    const scoped = client.withSignal(new AbortController().signal)
    client.setAuthToken('one')
    await scoped.payments.list()
    scoped.setAuthToken('two')
    await client.payments.list()
    scoped.setAuthToken(null)
    await client.payments.list()
    expect(sent).toEqual(['Bearer one', 'Bearer two', null])
  })
})
