import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Rail0Client } from '../src/client.js'
import { describeError } from '../src/core/error.js'

const BASE_URL = 'http://localhost:3000'

describe('events.list', () => {
  let client: Rail0Client

  beforeEach(() => {
    client = new Rail0Client({ baseUrl: BASE_URL })
    vi.restoreAllMocks()
  })

  it('GET /events with after/topic, next_cursor from x-next-cursor', async () => {
    const body = [
      {
        id: 'evt_1',
        emitted_at: '2026-12-21T10:00:00Z',
        topic: 'payouts.confirmed',
        payout: { id: 'po_1' },
      },
    ]
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'x-next-cursor': 'evt_1' },
      }),
    )

    const page = await client.events.list({
      after: 'evt_0',
      topic: ['payouts.confirmed', 'payouts.failed'],
      per_page: 50,
    })

    expect(spy).toHaveBeenCalledWith(
      `${BASE_URL}/events?after=evt_0&topic=payouts.confirmed,payouts.failed&per_page=50`,
      expect.objectContaining({ method: 'GET' }),
    )
    expect(page.data[0]?.topic).toBe('payouts.confirmed')
    expect(page.meta.next_cursor).toBe('evt_1')
  })

  it('caught up: no x-next-cursor → no next_cursor', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('[]', { status: 200 }))
    const page = await client.events.list()
    expect(page.data).toEqual([])
    expect(page.meta.next_cursor).toBeUndefined()
  })
})

describe('payments.refundPrepare reason/note', () => {
  it('sends reason and note in the body', async () => {
    const client = new Rail0Client({ baseUrl: BASE_URL })
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 't_1' }), { status: 200 }))
    const id = `0x${'ab'.repeat(32)}`
    await client.payments.refundPrepare(id, {
      amount: '1.00',
      signature: '0xsig',
      reason: 'returned',
      note: 'Item came back',
    })
    const init = spy.mock.calls[0]?.[1] as RequestInit
    expect(JSON.parse(String(init.body))).toEqual({
      amount: '1.00',
      signature: '0xsig',
      reason: 'returned',
      note: 'Item came back',
    })
  })
})

describe('milestone error hints', () => {
  it.each([
    'unknown_refund_reason',
    'invalid_refund_note',
    'invalid_email_notifications',
    'nonce_conflict',
  ])('has a hint for %s', (code) => {
    expect(describeError(code)).toBeTypeOf('string')
  })
})
