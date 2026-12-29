import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  debugLogger,
  type LogEntry,
  Rail0ApiError,
  Rail0Client,
  UnexpectedResponseError,
} from '../src/index.js'

const BASE_URL = 'http://localhost:3000'
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
const SIGNED = { signed_transaction: '0x02ab' }

function answer(body: unknown, status = 200, headers: Record<string, string> = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => new Response(text, { status, headers }))
}
const client = (options = {}) => new Rail0Client({ baseUrl: BASE_URL, ...options })
const failure = (call: Promise<unknown>) => call.then(() => undefined).catch((e: unknown) => e)

afterEach(() => vi.restoreAllMocks())

describe('a 2xx whose body is not what the call returns', () => {
  it('refuses HTML on a write: once, logged, and without quoting the body', async () => {
    const spy = answer('<html>secret-in-body</html>', 202)
    const log: LogEntry[] = []
    const c = client({ maxRetries: 2, retryDelay: 0, logger: (e: LogEntry) => void log.push(e) })
    const err = await failure(c.payouts.submit('p1', SIGNED))

    expect(err).toBeInstanceOf(UnexpectedResponseError)
    expect(err).toMatchObject({ status: 202, method: 'POST', path: '/payouts/p1/submit' })
    const { message } = err as Error
    expect(message).toMatch(/may have been carried out: read the resource back/)
    expect(message).not.toContain('secret-in-body')
    expect(spy).toHaveBeenCalledTimes(1)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ status: 202, error: err, attempt: 1, willRetry: false })
  })

  it('does not retry a read either, nor warn that it did something', async () => {
    const spy = answer('<html></html>')
    const err = await failure(client({ maxRetries: 2, retryDelay: 0 }).payments.get('p1'))
    expect(err).toBeInstanceOf(UnexpectedResponseError)
    expect((err as Error).message).not.toContain('carried out')
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('refuses a list that is not an array instead of reading it as empty', async () => {
    for (const body of [{ data: [] }, null, '"text"', 7]) {
      answer(body)
      const c = client()
      for (const call of [
        c.payments.list({ payer: '0xabc' }),
        c.payouts.list(),
        c.events.list(),
        c.tokens.list(),
        c.chains.list(),
        c.paymentMethods.list({ account_id: 'a' }),
        c.analytics.timeseries(),
        c.analytics.breakdown(undefined, { by: 'token' }),
      ]) {
        expect(await failure(call), JSON.stringify(body)).toBeInstanceOf(UnexpectedResponseError)
      }
      vi.restoreAllMocks()
    }
  })

  it('leaves the query out of the path it names', async () => {
    answer({})
    expect(await failure(client().payments.list({ payer: '0xabc' }))).toMatchObject({
      path: '/payments',
    })
  })

  it('refuses an array, null or scalar where an object belongs', async () => {
    for (const body of [[], null, '"text"', 7]) {
      answer(body)
      const c = client()
      for (const call of [
        c.health.get(),
        c.analytics.summary(),
        c.webhooks.test('w1'),
        c.payments.refundPrepare('p1', { amount: '1' }),
        c.auth.logout(),
      ]) {
        expect(await failure(call), JSON.stringify(body)).toBeInstanceOf(UnexpectedResponseError)
      }
      vi.restoreAllMocks()
    }
  })

  it('refuses a record without its id', async () => {
    answer({ status: 'ok' })
    const c = client()
    for (const call of [
      c.payments.get('p1'),
      c.payments.capture('p1', SIGNED),
      c.payments.capturePrepare('p1', '1'),
      c.payments.prepare('p1', 'capture', { amount: '1' }),
      c.payments.refundPrepare('p1', { amount: '1', signature: '0xab' }),
      c.payments.getTransaction('p1', 't1'),
      c.payouts.get('p1'),
      c.payouts.submit('p1', SIGNED),
      c.payoutDestinations.get('d1'),
      c.payoutDestinations.delete('d1'),
      c.wallets.get('a', 'w1'),
      c.accounts.get('a'),
      c.webhooks.get('w1'),
      c.webhooks.rotateSecret('w1'),
    ]) {
      expect(await failure(call)).toBeInstanceOf(UnexpectedResponseError)
    }
  })

  it('requires only an object where the gateway sends no id', async () => {
    answer({ signing_payload: {} })
    const c = client()
    await c.payments.refundPrepare('p1', { amount: '1' })
    await c.payments.prepare('p1', 'refund', { amount: '1' })
    vi.restoreAllMocks()
    answer({ token_id: 't1', active: true, default: true })
    await c.wallets.addToken('a', 'w1', { chain_id: 1, token: '0xccc' })
    await c.wallets.enableToken('a', 'w1', 't1')
    vi.restoreAllMocks()
    answer({ delivered: false })
    await c.webhooks.test('w1')
    vi.restoreAllMocks()
    answer({ status: 'queued' }, 202)
    await c.webhooks.redeliver('w1', 'cb1')
    vi.restoreAllMocks()
    answer({})
    await c.auth.revoke('jwt')
  })

  it('tolerates unknown fields and enum values', async () => {
    answer([{ id: 'p1', status: 'a_status_of_tomorrow', brand_new: 1 }])
    const { data } = await client().payments.list()
    expect(data[0]).toMatchObject({ status: 'a_status_of_tomorrow', brand_new: 1 })
  })

  it('keeps the current session when a login answers without a token', async () => {
    const spy = answer({ address: '0xabc' }, 201)
    const c = client()
    c.setAuthToken('kept')
    expect(await failure(c.auth.verify('msg', '0xsig'))).toBeInstanceOf(UnexpectedResponseError)
    await failure(c.health.get())
    const headers = spy.mock.calls[1]?.[1]?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer kept')
  })

  it('refuses a nonce answer without the nonce', async () => {
    const spy = answer({ expires_at: 'x' }, 201)
    expect(await failure(client().auth.login(KEY, 'localhost:3000'))).toBeInstanceOf(
      UnexpectedResponseError,
    )
    expect(spy).toHaveBeenCalledTimes(1)
  })
})

describe('an error answer that is not the gateway error shape', () => {
  it.each([
    ['null', 'null', undefined],
    ['an array', '[1]', undefined],
    ['a string', '"down"', undefined],
    ['HTML', '<html>', undefined],
    ['an object without a code', '{"status":"error"}', { status: 'error' }],
    ['a code that is not a string', '{"code":7,"detail":{}}', { code: 7, detail: {} }],
  ])('reads %s as unknown_error', async (_name, text, body) => {
    answer(text, 503)
    const err = (await failure(client().health.get())) as Rail0ApiError
    expect(err).toBeInstanceOf(Rail0ApiError)
    expect(err).toMatchObject({ status: 503, code: 'unknown_error', message: 'HTTP 503' })
    expect(err.body).toEqual(body)
    expect(err.hint).toBeUndefined()
  })

  it('exposes the whole body, without printing it with the error', async () => {
    const body = { code: 'payout_in_progress', detail: 'x', payout_id: 'po-1' }
    answer(body, 409)
    const err = (await failure(
      client().payouts.prepare({ destination_id: 'd1', amount: '1' }),
    )) as Rail0ApiError
    expect(err.body).toEqual(body)
    expect(err.body?.payout_id).toBe('po-1')
    expect(Object.keys(err)).not.toContain('body')
  })

  it.each(['Infinity', '1e309', '-5', '99999999999', 'soon', ''])(
    'ignores a Retry-After of "%s"',
    async (value) => {
      answer({ code: 'rate_limited' }, 429, { 'retry-after': value })
      const err = (await failure(client().payments.list())) as Rail0ApiError
      expect(err.retryAfter).toBeUndefined()
    },
  )
})

describe('loggers', () => {
  it.each([
    [
      'throws',
      () => {
        throw new Error('pino down')
      },
    ],
    ['rejects', async () => Promise.reject(new Error('pino down'))],
  ])('a logger that %s does not change the outcome', async (_name, logger) => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const c = client({ logger })
      answer({ id: 't1' }, 202)
      await expect(c.payments.capture('p1', SIGNED)).resolves.toMatchObject({ id: 't1' })
      vi.restoreAllMocks()
      answer({ code: 'not_capturable' }, 422)
      await expect(c.payments.capture('p1', SIGNED)).rejects.toMatchObject({
        code: 'not_capturable',
      })
      vi.restoreAllMocks()
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('cut'))
      await expect(c.payments.capture('p1', SIGNED)).rejects.toThrow('cut')
      await new Promise((resolve) => setTimeout(resolve, 5))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  it('debugLogger masks secrets at any depth and leaves the bodies alone', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const c = client({ logger: debugLogger })
    const session = {
      token: 'SECRET-jwt',
      address: '0xabc',
      nested: [{ shared_secret: 'SECRET-s' }],
    }
    answer(session, 201)
    const got = await c.auth.verify('SECRET-siwe', 'SECRET-sig')
    expect(got.token).toBe('SECRET-jwt')
    await failure(c.payouts.submit('p1', { signed_transaction: 'SECRET-tx' }))
    const printed = JSON.stringify(debug.mock.calls)
    expect(debug).toHaveBeenCalledTimes(2)
    expect(printed).not.toContain('SECRET')
    expect(printed).toContain('[redacted]')
    expect(printed).toContain('0xabc')
  })

  it('debugLogger prints a token address, and masks any other token', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const address = '0x3600000000000000000000000000000000000000'
    answer({
      id: 'p1',
      token: address,
      nested: { token: `${address}00` },
      list: [{ token: '0xab' }],
    })
    await client({ logger: debugLogger }).payments.get('p1')
    expect(debug.mock.calls[0]?.at(-1)).toEqual({
      id: 'p1',
      token: address,
      nested: { token: '[redacted]' },
      list: [{ token: '[redacted]' }],
    })
  })

  it('a custom logger gets the raw bodies', async () => {
    const log: LogEntry[] = []
    answer({ token: 'jwt' }, 201)
    await client({ logger: (e: LogEntry) => void log.push(e) }).auth.verify('m', 's')
    expect(log[0]).toMatchObject({
      requestBody: { message: 'm', signature: 's' },
      responseBody: { token: 'jwt' },
    })
  })
})
