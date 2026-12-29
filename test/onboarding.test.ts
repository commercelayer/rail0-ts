import { afterEach, describe, expect, it, vi } from 'vitest'
import { CLAIM_STATEMENT, Rail0Client } from '../src/index.js'

const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'

function answers(...bodies: [unknown, number][]) {
  const spy = vi.spyOn(globalThis, 'fetch')
  for (const [body, status] of bodies) {
    spy.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }))
  }
  return (i: number) => {
    const [url, init] = spy.mock.calls[i] as [string, RequestInit]
    return {
      url,
      method: init.method,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    }
  }
}

const session = {
  token: 'jwt-claim',
  address: ADDRESS,
  account_id: 'acc-1',
  name: 'Acme',
  expires_at: '2099-01-01T00:00:00Z',
}
const nonce = { nonce: 'testNonce123', expires_at: '2099-01-01T00:00:00Z' }

afterEach(() => vi.restoreAllMocks())

describe('auth.signup', () => {
  it.each(['Authorization', 'authorization'])(
    'posts the request without the session (%s header)',
    async (header) => {
      const call = answers([{ status: 'check_your_email' }, 202], [{ status: 'ok' }, 200])
      const client = new Rail0Client({
        baseUrl: 'http://localhost:3000',
        headers: { [header]: 'Bearer operator', 'X-Trace': '1' },
      })
      const params = { name: 'Acme', email: 'a@example.com', address: ADDRESS }
      expect(await client.auth.signup(params)).toEqual({ status: 'check_your_email' })
      expect(call(0)).toMatchObject({
        url: 'http://localhost:3000/signup',
        method: 'POST',
        body: params,
      })
      expect(Object.keys(call(0).headers).map((h) => h.toLowerCase())).not.toContain(
        'authorization',
      )
      expect(call(0).headers['X-Trace']).toBe('1')

      // The session itself is still there.
      await client.health.get()
      expect(call(1).headers[header]).toBe('Bearer operator')
    },
  )
})

describe('auth.claim', () => {
  it('claimWithKey signs the claim statement and holds the session', async () => {
    const call = answers([nonce, 201], [session, 201], [{ status: 'ok' }, 200])
    const client = new Rail0Client({ baseUrl: 'http://localhost:3000' })
    client.setAuthToken('old')
    const got = await client.auth.claimWithKey(KEY, 'localhost:3000', {
      token: 'link-token',
      terms_version: 'v1',
    })
    expect(got).toMatchObject({ token: 'jwt-claim', accountId: 'acc-1', admin: false })

    const { url, headers, body } = call(1)
    expect(url).toBe('http://localhost:3000/claim')
    expect(headers.Authorization).toBeUndefined()
    expect(Object.keys(body).sort()).toEqual(['message', 'signature', 'terms_version', 'token'])
    expect(body).toMatchObject({ token: 'link-token', terms_version: 'v1' })
    expect(CLAIM_STATEMENT).toBe('Claim this RAIL0 merchant account with this wallet')
    expect(body.message).toContain(`${ADDRESS}\n\n${CLAIM_STATEMENT}\n\nURI:`)
    expect(body.signature).toMatch(/^0x[0-9a-f]{130}$/)

    await client.health.get()
    expect(call(2).headers.Authorization).toBe('Bearer jwt-claim')
  })

  it('a refused claim leaves the current token untouched', async () => {
    const call = answers([{ code: 'onboarding_link_expired' }, 422], [{ status: 'ok' }, 200])
    const client = new Rail0Client({ baseUrl: 'http://localhost:3000' })
    client.setAuthToken('kept')
    await expect(
      client.auth.claim({ token: 't', message: 'm', signature: '0x', terms_version: 'v1' }),
    ).rejects.toMatchObject({ code: 'onboarding_link_expired' })
    await client.health.get()
    expect(call(1).headers.Authorization).toBe('Bearer kept')
  })
})
