import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Rail0Client } from '../src/client.js'

// Covers the resources/params that were previously untested: chains, tokens
// filters, health, wallets, webhooks, paginated disputes, create idempotency,
// and the configurable SIWE login chainId. Mirrors client.test.ts (fetch spy).

const BASE_URL = 'http://localhost:3000'
const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
const ACCOUNT_ID = '018e1234-5678-7abc-9def-012345678901'
const WALLET_ID = '018e2222-3333-7abc-9def-012345678902'
const WEBHOOK_ID = '018e3333-4444-7abc-9def-012345678903'
const TOKEN_ID = '018e4444-5555-7abc-9def-012345678904'
const TOKEN_ADDRESS = '0x036CbD53842c5426634e7929541eC2318f3dCF7e'
const RAIL0_ID = `0x${'ab'.repeat(32)}`

function ok(body: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status: 200, ...(headers ? { headers } : {}) })
}

// Bare-array body + pagination headers, as the gateway returns for list endpoints.
function okList(items: unknown[], total = items.length, page = 1, perPage = 25): Response {
  return ok(items, {
    'x-total-count': String(total),
    'x-page': String(page),
    'x-per-page': String(perPage),
  })
}

describe('resource alignment', () => {
  let client: Rail0Client

  beforeEach(() => {
    client = new Rail0Client({ baseUrl: BASE_URL })
    vi.restoreAllMocks()
  })

  // ── Catalog ────────────────────────────────────────────────────────────────

  describe('chains.list', () => {
    it('returns the blockchain catalog', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        ok([{ chain_id: 84532, native_symbol: 'ETH' }]),
      )
      const chains = await client.chains.list()
      expect(chains[0]?.chain_id).toBe(84532)
    })

    it('serializes network_type and symbol filters', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok([]))
      await client.chains.list({ network_type: 'testnet', symbol: 'ETH' })
      const url = String(spy.mock.calls[0]?.[0])
      expect(url).toContain('network_type=testnet')
      expect(url).toContain('symbol=ETH')
    })
  })

  describe('tokens.list', () => {
    it('sends no query for no args, chain_id for a number, and both filters', async () => {
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => ok([{ symbol: 'USDC' }]))
      await client.tokens.list()
      await client.tokens.list(84532)
      await client.tokens.list(84532, 'USDC')
      expect(String(spy.mock.calls[0]?.[0])).toMatch(/\/tokens$/)
      expect(String(spy.mock.calls[1]?.[0])).toContain('chain_id=84532')
      const third = String(spy.mock.calls[2]?.[0])
      expect(third).toContain('chain_id=84532')
      expect(third).toContain('symbol=USDC')
    })
  })

  // ── Health ───────────────────────────────────────────────────────────────

  describe('health.get', () => {
    it('returns the health payload', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok({ status: 'ok', api_version: 'v1' }))
      const h = await client.health.get()
      expect(h.status).toBe('ok')
      expect(h.api_version).toBe('v1')
    })
  })

  // ── Wallets ────────────────────────────────────────────────────────────────

  describe('wallets', () => {
    it('list returns a paginated envelope and forwards the default filter', async () => {
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(okList([{ id: WALLET_ID, address: '0xabc' }], 1))
      const res = await client.wallets.list(ACCOUNT_ID, {
        chain_id: 84532,
        default: true,
        active: true,
      })
      expect(res.meta).toEqual({ page: 1, per_page: 25, total: 1, total_pages: 1, links: {} })
      const url = String(spy.mock.calls[0]?.[0])
      expect(url).toContain(`/accounts/${ACCOUNT_ID}/wallets`)
      expect(url).toContain('default=true')
      expect(url).toContain('chain_id=84532')
    })

    it('list forwards token_active, including false', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => okList([]))
      await client.wallets.list(ACCOUNT_ID, { token_active: true })
      await client.wallets.list(ACCOUNT_ID, { token_active: false })
      expect(String(spy.mock.calls[0]?.[0])).toContain('token_active=true')
      // false is a real filter value (the retired holdings), not "unset".
      expect(String(spy.mock.calls[1]?.[0])).toContain('token_active=false')
    })

    it('get / create / update (PATCH) / delete / balances hit the right endpoints', async () => {
      const spy = vi.spyOn(globalThis, 'fetch')
      spy.mockResolvedValueOnce(ok({ id: WALLET_ID }))
      await client.wallets.get(ACCOUNT_ID, WALLET_ID)

      spy.mockResolvedValueOnce(ok({ id: WALLET_ID }))
      await client.wallets.create(ACCOUNT_ID, {
        address: '0xabc',
        message: 'siwe-message',
        signature: '0xsig',
        label: 'w',
      })

      spy.mockResolvedValueOnce(ok({ id: WALLET_ID, label: 'renamed' }))
      await client.wallets.update(ACCOUNT_ID, WALLET_ID, { label: 'renamed' })

      spy.mockResolvedValueOnce(new Response(null, { status: 204 }))
      await client.wallets.delete(ACCOUNT_ID, WALLET_ID)

      spy.mockResolvedValueOnce(ok({ wallet_id: WALLET_ID, balances: [] }))
      await client.wallets.balances(ACCOUNT_ID, WALLET_ID, { chain_id: 84532 })

      const methods = spy.mock.calls.map((c) => (c[1] as RequestInit).method)
      expect(methods).toEqual(['GET', 'POST', 'PATCH', 'DELETE', 'GET'])
      expect(String(spy.mock.calls[4]?.[0])).toContain(`/wallets/${WALLET_ID}/balances`)

      // create forwards the SIWE proof-of-ownership (message + signature) in the body
      const createBody = JSON.parse((spy.mock.calls[1] as [unknown, RequestInit])[1].body as string)
      expect(createBody).toMatchObject({
        address: '0xabc',
        message: 'siwe-message',
        signature: '0xsig',
        label: 'w',
      })
    })

    // The accepted-token holdings gate payment creation (POST /payments 422s
    // unsupported_payment_method without one), so a merchant cannot be onboarded
    // through the SDK unless these four reach the right verb + path. `token_id`
    // in the path is the TOKEN's uuid, not an id of the holding row.
    it('addToken / removeToken / enableToken / disableToken hit the right verb and path', async () => {
      const holding = { token: { symbol: 'USDC', chain_id: 84532 }, active: true, default: true }
      const spy = vi.spyOn(globalThis, 'fetch')

      spy.mockResolvedValueOnce(ok(holding))
      const created = await client.wallets.addToken(ACCOUNT_ID, WALLET_ID, {
        chain_id: 84532,
        token: TOKEN_ADDRESS,
        default: true,
      })
      expect(created.token?.symbol).toBe('USDC')

      spy.mockResolvedValueOnce(new Response(null, { status: 204 }))
      await client.wallets.removeToken(ACCOUNT_ID, WALLET_ID, TOKEN_ID)

      spy.mockResolvedValueOnce(ok(holding))
      await client.wallets.enableToken(ACCOUNT_ID, WALLET_ID, TOKEN_ID)

      spy.mockResolvedValueOnce(ok({ ...holding, active: false, default: false }))
      const disabled = await client.wallets.disableToken(ACCOUNT_ID, WALLET_ID, TOKEN_ID)
      expect(disabled.active).toBe(false)

      const methods = spy.mock.calls.map((c) => (c[1] as RequestInit).method)
      expect(methods).toEqual(['POST', 'DELETE', 'PATCH', 'PATCH'])

      const base = `/accounts/${ACCOUNT_ID}/wallets/${WALLET_ID}/tokens`
      expect(String(spy.mock.calls[0]?.[0])).toContain(base)
      expect(String(spy.mock.calls[1]?.[0])).toContain(`${base}/${TOKEN_ID}`)
      expect(String(spy.mock.calls[2]?.[0])).toContain(`${base}/${TOKEN_ID}/enable`)
      expect(String(spy.mock.calls[3]?.[0])).toContain(`${base}/${TOKEN_ID}/disable`)

      // The upsert body carries chain_id + token (+ optional default).
      expect(JSON.parse((spy.mock.calls[0] as [unknown, RequestInit])[1].body as string)).toEqual({
        chain_id: 84532,
        token: TOKEN_ADDRESS,
        default: true,
      })
    })
  })

  // ── Webhooks ─────────────────────────────────────────────────────────────

  describe('webhooks', () => {
    it('create returns the one-time secret; list paginates; actions use PUT', async () => {
      const spy = vi.spyOn(globalThis, 'fetch')

      spy.mockResolvedValueOnce(ok({ id: WEBHOOK_ID, shared_secret: 'whsec_x' }))
      const created = await client.webhooks.create({
        name: 'orders',
        callback_url: 'https://m.example/hook',
        topics: ['payments.captured', 'payments.refunded'],
      })
      expect(created.shared_secret).toBe('whsec_x')
      // The set goes out as `topics`. The gateway still accepts the singular, so a body
      // that kept sending `topic` would create a DIFFERENT subscription and pass silently.
      const sent = JSON.parse(String((spy.mock.calls[0] as [unknown, RequestInit])[1].body))
      expect(sent.topics).toEqual(['payments.captured', 'payments.refunded'])
      expect(sent).not.toHaveProperty('topic')

      spy.mockResolvedValueOnce(okList([{ id: WEBHOOK_ID, topics: ['payments.captured'] }], 1))
      const list = await client.webhooks.list({ topic: 'payments.captured', active: true })
      expect(list.data[0]?.id).toBe(WEBHOOK_ID)
      expect(String(spy.mock.calls[1]?.[0])).toContain('topic=payments.captured')

      spy.mockResolvedValueOnce(ok({ id: WEBHOOK_ID }))
      await client.webhooks.enable(WEBHOOK_ID)
      spy.mockResolvedValueOnce(ok({ id: WEBHOOK_ID }))
      await client.webhooks.disable(WEBHOOK_ID)
      spy.mockResolvedValueOnce(ok({ id: WEBHOOK_ID, shared_secret: 'whsec_y' }))
      const rotated = await client.webhooks.rotateSecret(WEBHOOK_ID)
      expect(rotated.shared_secret).toBe('whsec_y')
      spy.mockResolvedValueOnce(ok({ id: WEBHOOK_ID }))
      await client.webhooks.resetCircuit(WEBHOOK_ID)

      spy.mockResolvedValueOnce(okList([{ id: 'cb1', status: 'failed' }], 1))
      const cbs = await client.webhooks.eventCallbacks(WEBHOOK_ID, { status: 'failed' })
      expect(cbs.data[0]?.status).toBe('failed')

      spy.mockResolvedValueOnce(new Response(null, { status: 204 }))
      await client.webhooks.delete(WEBHOOK_ID)

      const actionMethods = [2, 3, 4, 5].map(
        (i) => (spy.mock.calls[i] as [unknown, RequestInit])[1].method,
      )
      expect(actionMethods).toEqual(['PUT', 'PUT', 'PUT', 'PUT'])
    })

    it('redeliver POSTs to the callback-scoped path and returns the queued status', async () => {
      const CALLBACK_ID = '018e5555-6666-7abc-9def-012345678905'
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'queued' }), { status: 202 }))

      const res = await client.webhooks.redeliver(WEBHOOK_ID, CALLBACK_ID)

      expect(res).toEqual({ status: 'queued' })
      const [url, init] = spy.mock.calls[0] as [string, RequestInit]
      expect(url).toBe(
        `${BASE_URL}/webhooks/${WEBHOOK_ID}/event_callbacks/${CALLBACK_ID}/redeliver`,
      )
      expect(init.method).toBe('POST')
    })

    it('redeliver surfaces a 404 for a callback with nothing to replay', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'not_found',
            title: 'Not found',
            detail: 'event_callback payload not found',
          }),
          { status: 404 },
        ),
      )
      await expect(client.webhooks.redeliver(WEBHOOK_ID, 'cb')).rejects.toMatchObject({
        status: 404,
        code: 'not_found',
      })
    })
  })

  // ── Payments: paginated disputes + idempotent create ────────────────────────

  describe('payments.list operation filter', () => {
    it('forwards operation, including the payer-route operations', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => okList([]))
      await client.payments.list({ operation: 'capture' })
      // The record vocabulary: a payment whose only transaction is a dispute must be
      // findable by it, so this has to type-check as well as serialize.
      await client.payments.list({ operation: 'dispute', status: 'authorized' })
      expect(String(spy.mock.calls[0]?.[0])).toBe(`${BASE_URL}/payments?operation=capture`)
      const second = String(spy.mock.calls[1]?.[0])
      expect(second).toContain('operation=dispute')
      expect(second).toContain('status=authorized')
    })
  })

  describe('payments.list operator scope', () => {
    it('forwards scope=all with the three operator-only filters, false included', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => okList([]))
      await client.payments.list({
        scope: 'all',
        account_id: ACCOUNT_ID,
        has_error: false,
        expiring_within: 86_400,
      })
      const url = String(spy.mock.calls[0]?.[0])
      expect(url).toContain('scope=all')
      expect(url).toContain(`account_id=${ACCOUNT_ID}`)
      // A tri-state: false is a filter (the clean payments), not an absence.
      expect(url).toContain('has_error=false')
      expect(url).toContain('expiring_within=86400')
    })

    it('sends nothing operator-flavoured by default', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => okList([]))
      await client.payments.list({ status: 'authorized' })
      expect(String(spy.mock.calls[0]?.[0])).toBe(`${BASE_URL}/payments?status=authorized`)
    })
  })

  describe('payments.disputes', () => {
    it('returns a paginated envelope and forwards the status filter', async () => {
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(okList([{ status: 'open' }], 1))
      const res = await client.payments.disputes(RAIL0_ID, { status: 'open' })
      expect(res.data[0]?.status).toBe('open')
      expect(res.meta.total).toBe(1)
      expect(String(spy.mock.calls[0]?.[0])).toContain('status=open')
    })
  })

  describe('payments.update', () => {
    it('PATCHes /payments/:id with the description and returns the PaymentDetail', async () => {
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(ok({ id: 'pay-uuid', rail0_id: RAIL0_ID, description: 'Order #42' }))
      const detail = await client.payments.update(RAIL0_ID, { description: 'Order #42' })
      expect(detail.description).toBe('Order #42')

      const [url, init] = spy.mock.calls[0] as [string, RequestInit]
      expect(String(url)).toBe(`${BASE_URL}/payments/${RAIL0_ID}`)
      expect(init.method).toBe('PATCH')
      expect(JSON.parse(String(init.body))).toEqual({ description: 'Order #42' })
    })

    it('sends an explicit null to clear the description', async () => {
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(ok({ id: 'pay-uuid', rail0_id: RAIL0_ID, description: null }))
      const detail = await client.payments.update(RAIL0_ID, { description: null })
      expect(detail.description).toBeNull()

      // The key is required by the gateway: null must go out as `"description": null`,
      // not be dropped from the body.
      const init = spy.mock.calls[0]?.[1] as RequestInit
      expect(init.method).toBe('PATCH')
      expect(JSON.parse(String(init.body))).toEqual({ description: null })
    })
  })

  describe('payments.create idempotency', () => {
    it('sends the Idempotency-Key header only when provided', async () => {
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => ok({ id: 'pay-uuid', rail0_id: RAIL0_ID }))
      const body = {
        chain_id: 84532,
        mode: 'charge' as const,
        amount: '1',
        token: '0xccc',
        payer: '0xaaa',
        payee: '0xbbb',
      }
      await client.payments.create(body)
      await client.payments.create(body, 'key-123')

      const first = (spy.mock.calls[0] as [unknown, RequestInit])[1].headers as Record<
        string,
        string
      >
      const second = (spy.mock.calls[1] as [unknown, RequestInit])[1].headers as Record<
        string,
        string
      >
      expect(first['Idempotency-Key']).toBeUndefined()
      expect(second['Idempotency-Key']).toBe('key-123')
    })
  })

  // ── Disputes (account-level, open + closed) ────────────────────────────────

  describe('disputes.list', () => {
    it('returns paginated disputes with embedded payment and forwards status', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        okList(
          [
            {
              id: 'd1',
              status: 'closed',
              closed_by: 'payee',
              payment: { rail0_id: RAIL0_ID, status: 'refunded' },
            },
          ],
          1,
        ),
      )
      const res = await client.disputes.list({ status: 'closed' })
      expect(res.data[0]?.status).toBe('closed')
      expect(res.data[0]?.payment?.rail0_id).toBe(RAIL0_ID)
      expect(String(spy.mock.calls[0]?.[0])).toContain('/disputes?status=closed')
    })
  })

  // ── Payer report-by-hash (MetaMask buyer) ──────────────────────────────────

  describe('payments payer submitByHash', () => {
    it('posts the hash to the dispute and close-dispute submitted endpoints', async () => {
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async () => ok({ id: 't1', status: 'submitted' }))

      await client.payments.disputeSubmitByHash(RAIL0_ID, { transaction_hash: '0xdisp' })
      expect(String(spy.mock.calls[0]?.[0])).toContain(`/payments/${RAIL0_ID}/dispute/submitted`)
      expect(
        JSON.parse((spy.mock.calls[0] as [unknown, RequestInit])[1].body as string)
          .transaction_hash,
      ).toBe('0xdisp')

      await client.payments.closeDisputeSubmitByHash(RAIL0_ID, { transaction_hash: '0xclose' })
      expect(String(spy.mock.calls[1]?.[0])).toContain(
        `/payments/${RAIL0_ID}/dispute/close/submitted`,
      )
    })
  })

  // ── Analytics (merchant sales rollups, account-scoped) ─────────────────────

  describe('accounts', () => {
    // The only account read there is: the caller's own. The gateway's ownership guard is
    // what makes email part of the answer, so the SDK does not need to narrow it.
    it('reads the account profile', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        ok({
          id: '019f8a3d-b781-7b00-8b75-8427f7e591d2',
          name: 'Test Merchant',
          email: 'merchant@rail0.test',
          created_at: '2026-08-01T00:00:00Z',
        }),
      )

      const account = await client.accounts.get('019f8a3d-b781-7b00-8b75-8427f7e591d2')

      expect(account.email).toBe('merchant@rail0.test')
      expect(String(spy.mock.calls[0]?.[0])).toMatch(
        /\/accounts\/019f8a3d-b781-7b00-8b75-8427f7e591d2$/,
      )
    })

    it('update PATCHes only the supplied fields and returns the profile', async () => {
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          ok({ id: ACCOUNT_ID, name: 'Renamed', email: 'merchant@rail0.test' }),
        )

      const account = await client.accounts.update(ACCOUNT_ID, { name: 'Renamed' })

      expect(account.name).toBe('Renamed')
      const [url, init] = spy.mock.calls[0] as [string, RequestInit]
      expect(url).toBe(`${BASE_URL}/accounts/${ACCOUNT_ID}`)
      expect(init.method).toBe('PATCH')
      // Only what was passed: an owner cannot send `active`, and an absent email must not
      // go out as null (the gateway rejects a blank value).
      expect(JSON.parse(String(init.body))).toEqual({ name: 'Renamed' })
    })

    // false is the value that switches the fee setting off; it must reach the wire as
    // `false`, alone, and the profile must decode it back.
    it('update sends priority_tip: false and decodes it from the profile', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        ok({
          id: ACCOUNT_ID,
          name: 'Merchant',
          email: 'merchant@rail0.test',
          priority_tip: false,
        }),
      )

      const account = await client.accounts.update(ACCOUNT_ID, { priority_tip: false })

      expect(account.priority_tip).toBe(false)
      const [, init] = spy.mock.calls[0] as [string, RequestInit]
      expect(JSON.parse(String(init.body))).toEqual({ priority_tip: false })
    })

    // The payment windows: seconds, or null to go back to the default — null must reach
    // the wire as null, not be dropped, and the profile's rules must decode.
    it('update sends the payment windows, null included, and decodes payment_windows', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        ok({
          id: ACCOUNT_ID,
          name: 'Merchant',
          email: 'merchant@rail0.test',
          priority_tip: true,
          authorization_ttl: 172_800,
          refund_ttl: 2_592_000,
          payment_windows: {
            authorization_ttl: { custom: true, default: 604_800, min: 3_600, max: 2_592_000 },
            refund_ttl: { custom: false, default: 2_592_000, max: 15_552_000 },
            min_refund_window: 86_400,
          },
        }),
      )

      const account = await client.accounts.update(ACCOUNT_ID, {
        authorization_ttl: 172_800,
        refund_ttl: null,
      })

      expect(account.authorization_ttl).toBe(172_800)
      expect(account.payment_windows?.authorization_ttl.custom).toBe(true)
      const [, init] = spy.mock.calls[0] as [string, RequestInit]
      expect(JSON.parse(String(init.body))).toEqual({
        authorization_ttl: 172_800,
        refund_ttl: null,
      })
    })

    it('webhooks.test posts to the test route and returns the delivery result', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        ok({
          delivered: false,
          response_code: '401',
          response_message: 'bad signature',
          error_reason: null,
          duration_ms: 12,
        }),
      )

      const result = await client.webhooks.test('wh-1')

      expect(result.delivered).toBe(false)
      expect(result.response_code).toBe('401')
      const [url, init] = spy.mock.calls[0] as [string, RequestInit]
      expect(String(url)).toMatch(/\/webhooks\/wh-1\/test$/)
      expect(init.method).toBe('POST')
    })

    it('payments.update sends the note and the reference alone, null included', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        ok({
          id: 'p1',
          reference: 'ORD-2',
          reference_origin: null,
          merchant_note: 'agreed by email',
        }),
      )

      const payment = await client.payments.update('p1', {
        merchant_note: 'agreed by email',
        reference: 'ORD-2',
        reference_origin: null,
      })

      expect(payment.reference).toBe('ORD-2')
      expect(payment.merchant_note).toBe('agreed by email')
      const [, init] = spy.mock.calls[0] as [string, RequestInit]
      expect(JSON.parse(String(init.body))).toEqual({
        merchant_note: 'agreed by email',
        reference: 'ORD-2',
        reference_origin: null,
      })
    })

    it('update surfaces a taken email as a 409 with its code', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(
          JSON.stringify({ code: 'conflict', title: 'Conflict', detail: 'email is already taken' }),
          { status: 409 },
        ),
      )
      await expect(
        client.accounts.update(ACCOUNT_ID, { email: 'taken@rail0.test' }),
      ).rejects.toMatchObject({ status: 409, code: 'conflict' })
    })
  })

  describe('analytics', () => {
    it('summary returns KPIs and forwards every shared filter', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        ok({
          orders: 3,
          disputed: 1,
          refund_rate: 0.3333,
          dispute_rate: 0.3333,
          failed_rate: 0.25,
          by_status: { charged: 2, refunded: 1 },
          volume: [{ chain_id: 84532, token: '0xtok', gross: '3000000' }],
          failures: [
            { code: 'insufficient_gas_funds', transactions: 2 },
            { code: 'nonce_too_low', transactions: 1 },
          ],
          gas: [
            {
              chain_id: 84532,
              symbol: 'ETH',
              decimals: 18,
              orders: 3,
              spent: '72000',
              wasted: '10000',
              confirmation_secs: 15,
            },
          ],
          gas_by_status: [
            { chain_id: 84532, key: 'charged', orders: 2, spent: '62000', wasted: '0' },
            { chain_id: 84532, key: 'refunded', orders: 1, spent: '10000', wasted: '10000' },
          ],
          gas_by_operation: [
            { chain_id: 84532, key: 'charge', spent: '52000', wasted: '0' },
            { chain_id: 84532, key: 'refund', spent: '20000', wasted: '10000' },
          ],
        }),
      )
      const res = await client.analytics.summary({
        mode: 'charge',
        status: 'charged',
        token: '0xtok',
        chain_id: 84532,
        from: '2026-01-01T00:00:00Z',
        to: '2026-02-01T00:00:00Z',
        payee: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
      })
      expect(res.orders).toBe(3)
      expect(res.by_status.charged).toBe(2)
      expect(res.volume[0]?.gross).toBe('3000000')
      expect(res.failed_rate).toBe(0.25)
      // Gas is the chain's NATIVE token, and the two cuts are the same rows regrouped:
      // each must add back up to the per-chain row.
      expect(res.gas[0]?.symbol).toBe('ETH')
      expect(res.gas[0]?.spent).toBe('72000')
      for (const cut of [res.gas_by_status, res.gas_by_operation]) {
        expect(cut.reduce((n, r) => n + BigInt(r.spent), 0n)).toBe(BigInt(res.gas[0]?.spent ?? 0))
      }
      expect(res.gas_by_status.map((r) => r.key)).toEqual(['charged', 'refunded'])
      // The order count is what makes these an average: 62000 wei over 2 charged orders.
      expect(res.gas_by_status[0]?.orders).toBe(2)
      expect(res.gas[0]?.orders).toBe(3)
      // Per chain, and null rather than 0 when nothing confirmed — 0 would read as instant.
      expect(res.gas[0]?.confirmation_secs).toBe(15)
      // failed_rate says how much fails; failures says what to act on, commonest first.
      expect(res.failures[0]).toEqual({ code: 'insufficient_gas_funds', transactions: 2 })
      expect(res.gas_by_operation.map((r) => r.key)).toEqual(['charge', 'refund'])

      const url = String(spy.mock.calls[0]?.[0])
      expect(url).toContain('/analytics/summary?')
      expect(url).toContain('mode=charge')
      expect(url).toContain('status=charged')
      expect(url).toContain('token=0xtok')
      expect(url).toContain('chain_id=84532')
      expect(url).toContain('from=')
      expect(url).toContain('to=')
      // Scopes the rollup to one of the account's wallets instead of all of them.
      expect(url).toContain('payee=0x70997970C51812dc3A010C7d01b50e0d17dc79C8')
    })

    it('timeseries returns buckets and forwards the interval option', async () => {
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(ok([{ bucket: '2026-01-01T00:00:00Z', orders: 5, volume: null }]))
      const res = await client.analytics.timeseries(
        { mode: 'authorize', payee: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' },
        { interval: 'week' },
      )
      expect(res[0]?.orders).toBe(5)
      expect(res[0]?.volume).toBeNull()

      const url = String(spy.mock.calls[0]?.[0])
      expect(url).toContain('/analytics/timeseries?')
      expect(url).toContain('mode=authorize')
      expect(url).toContain('interval=week')
      expect(url).toContain('payee=0x70997970C51812dc3A010C7d01b50e0d17dc79C8')
    })

    it('timeseries omits interval when not supplied (gateway defaults to day)', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok([]))
      await client.analytics.timeseries()
      const url = String(spy.mock.calls[0]?.[0])
      expect(url).toMatch(/\/analytics\/timeseries$/)
      expect(url).not.toContain('interval=')
    })

    it('breakdown sends the required `by` dimension and merges filters', async () => {
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(ok([{ key: 'USDC', volume: '3000000' }]))
      const res = await client.analytics.breakdown(
        { status: 'charged', payee: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' },
        { by: 'token' },
      )
      expect(res[0]?.key).toBe('USDC')
      expect(res[0]?.volume).toBe('3000000')

      const url = String(spy.mock.calls[0]?.[0])
      expect(url).toContain('/analytics/breakdown?')
      expect(url).toContain('by=token')
      expect(url).toContain('status=charged')
      expect(url).toContain('payee=0x70997970C51812dc3A010C7d01b50e0d17dc79C8')
    })

    it('breakdown works with no filters (undefined)', async () => {
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(ok([{ key: 'charged', orders: 2 }]))
      await client.analytics.breakdown(undefined, { by: 'status' })
      const url = String(spy.mock.calls[0]?.[0])
      expect(url).toContain('/analytics/breakdown?by=status')
    })
  })

  describe('auth.revokeAll', () => {
    // The distinction that makes this endpoint worth having: logout ends ONE token,
    // this ends every session of the address — including the ones the caller has
    // never seen, which is the whole case for a leaked key. It is authorized by a
    // FRESH proof of the address carrying its own statement: an empty body is a 400,
    // and a login proof a 422.
    it('signs a revoke-all proof and returns the cutoff', async () => {
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(ok({ nonce: 'abc123nonce9', expires_at: '2030-01-01T00:00:00Z' }))
        .mockResolvedValueOnce(ok({ revoked_all: true, cutoff_at: '2026-08-27T21:00:00Z' }))

      const res = await client.auth.revokeAll(
        '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
        'api.rail0.xyz',
      )

      expect(res).toEqual({ revokedAll: true, cutoffAt: '2026-08-27T21:00:00Z' })
      const url = String(spy.mock.calls[1]?.[0])
      expect(url).toContain('/auth/revoke_all')
      const body = JSON.parse(String((spy.mock.calls[1] as [unknown, RequestInit])[1].body))
      expect(body.message).toContain('Sign out of RAIL0 everywhere')
      expect(body.message).toContain('abc123nonce9')
      expect(body.signature).toMatch(/^0x[0-9a-f]{130}$/)
    })
  })

  describe('payments.redrive', () => {
    // The transaction id is scoped to the payment by the gateway, so the path must carry
    // both — a redrive addressed to the wrong payment is a 404, not someone else's retry.
    it('POSTs to the payment-scoped redrive path', async () => {
      const spy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(ok({ id: 'tx-1', status: 'pending', operation: 'capture' }))

      const res = await client.payments.redrive(`0x${'ab'.repeat(32)}`, 'tx-1')

      expect(res.id).toBe('tx-1')
      const url = String(spy.mock.calls[0]?.[0])
      expect(url).toContain(`/payments/0x${'ab'.repeat(32)}/transactions/tx-1/redrive`)
      expect((spy.mock.calls[0] as [unknown, RequestInit])[1].method).toBe('POST')
    })
  })

  // ── Auth login chainId ───────────────────────────────────────────────────

  describe('auth.logout', () => {
    it('POSTs to /auth/logout and returns the revocation outcome', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok({ revoked: true }))

      const res = await client.auth.logout()

      expect(res.revoked).toBe(true)
      expect(String(spy.mock.calls[0]?.[0])).toContain('/auth/logout')
      expect((spy.mock.calls[0] as [unknown, RequestInit])[1].method).toBe('POST')
    })

    // The gateway's denylist fails open, so `false` is a real answer and not an
    // error: the token is still usable until its exp. A caller that treats logout
    // as fire-and-forget would never learn that.
    it('reports revoked: false without throwing', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok({ revoked: false }))

      await expect(client.auth.logout()).resolves.toEqual({ revoked: false })
    })
  })

  describe('auth.revoke', () => {
    it('POSTs the token in the body to /auth/revoke, without a bearer', async () => {
      const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(ok({}))

      await expect(client.auth.revoke('eyJ.some.jwt')).resolves.toBeUndefined()

      const [url, init] = spy.mock.calls[0] as [unknown, RequestInit]
      expect(String(url)).toContain('/auth/revoke')
      expect(String(url)).not.toContain('/auth/revoke_all')
      expect(init.method).toBe('POST')
      expect(JSON.parse(String(init.body))).toEqual({ token: 'eyJ.some.jwt' })
      expect(new Headers(init.headers).get('authorization')).toBeNull()
    })

    // The token stays valid when the denylist write fails: that must surface, not
    // read as a successful revocation.
    it('throws token_store_unavailable on a 503', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            code: 'token_store_unavailable',
            title: 'Service unavailable',
            detail: 'retry',
          }),
          {
            status: 503,
          },
        ),
      )

      await expect(client.auth.revoke('eyJ.some.jwt')).rejects.toMatchObject({
        status: 503,
        code: 'token_store_unavailable',
      })
    })
  })

  describe('auth.login chainId', () => {
    it('embeds chainId 1 by default and a custom chainId when given', async () => {
      const nonce = () => ok({ nonce: 'testNonce123', expires_at: '2099-01-01T00:00:00Z' })
      const session = () =>
        ok({
          token: 't',
          address: '0x0',
          account_id: ACCOUNT_ID,
          name: 'M',
          expires_at: '2026-01-02T00:00:00Z',
        })

      const spy = vi.spyOn(globalThis, 'fetch')
      spy.mockResolvedValueOnce(nonce()).mockResolvedValueOnce(session())
      await client.auth.login(KEY, 'localhost')
      const defBody = JSON.parse((spy.mock.calls[1] as [unknown, RequestInit])[1].body as string)
      expect(defBody.message).toContain('Chain ID: 1')

      spy.mockResolvedValueOnce(nonce()).mockResolvedValueOnce(session())
      await client.auth.login(KEY, 'localhost', 5042002)
      const customBody = JSON.parse((spy.mock.calls[3] as [unknown, RequestInit])[1].body as string)
      expect(customBody.message).toContain('Chain ID: 5042002')
    })

    it('surfaces an account-less session (null account_id/name)', async () => {
      // The gateway issues a token for an address with no account (a buyer):
      // account_id and name come back null, and the SDK must pass them through
      // rather than coercing to a string.
      const nonce = () => ok({ nonce: 'testNonce123', expires_at: '2099-01-01T00:00:00Z' })
      const session = () =>
        ok({
          token: 't',
          address: '0x0',
          account_id: null,
          name: null,
          expires_at: '2026-01-02T00:00:00Z',
        })

      const spy = vi.spyOn(globalThis, 'fetch')
      spy.mockResolvedValueOnce(nonce()).mockResolvedValueOnce(session())
      const res = await client.auth.login(KEY, 'localhost')
      expect(res.accountId).toBeNull()
      expect(res.name).toBeNull()
      expect(res.token).toBe('t')
    })
  })
})
