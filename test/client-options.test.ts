import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { Rail0Client, type Rail0ClientOptions } from '../src/index.js'

// A real server: what matters is what fetch itself sends, and rejects with.
let server: Server
let sent: IncomingHttpHeaders[]

async function start(
  options: Partial<Rail0ClientOptions>,
  stall?: 'headers' | 'body',
): Promise<Rail0Client> {
  sent = []
  server = createServer((req, res) => {
    sent.push(req.headers)
    if (stall === 'headers') return
    res.writeHead(200, { 'content-type': 'application/json' })
    if (stall === 'body') res.write('{"id":')
    else res.end('{"id":"p1","nonce":"n1"}')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return new Rail0Client({ baseUrl: `http://127.0.0.1:${port}`, ...options })
}

afterEach(() => {
  server.closeAllConnections()
  return new Promise((done) => server.close(done))
})

describe('header names in any case', () => {
  it('replaces an authorization given in lower case, instead of sending both', async () => {
    const client = await start({ headers: { authorization: 'Bearer old' } })
    client.setAuthToken('new')
    await client.payments.get('p1')
    expect(sent[0]?.authorization).toBe('Bearer new')
  })

  it('signs out of one given in lower case', async () => {
    const client = await start({ headers: { authorization: 'Bearer old' } })
    client.setAuthToken(null)
    await client.payments.get('p1')
    expect(sent[0]).not.toHaveProperty('authorization')
  })

  it('lets a lower-case content-type replace the default', async () => {
    const client = await start({ headers: { 'content-type': 'application/json; charset=utf-8' } })
    await client.payments.get('p1')
    expect(sent[0]?.['content-type']).toBe('application/json; charset=utf-8')
  })
})

describe('a timeout is not a cancellation', () => {
  it.each(['headers', 'body'] as const)('names the timeout (stalled %s)', async (stall) => {
    const client = await start({ timeout: 60 }, stall)
    const err = await client.payments.get('p1').catch((e) => e)
    expect(err).toMatchObject({ name: 'TimeoutError', message: 'GET timed out after 60 ms' })
  })

  it.each(['headers', 'body'] as const)('keeps the caller’s abort (stalled %s)', async (stall) => {
    const controller = new AbortController()
    const client = await start({ timeout: 5_000, signal: controller.signal }, stall)
    setTimeout(() => controller.abort(), 60)
    const err = await client.payments.get('p1').catch((e) => e)
    expect(err).toMatchObject({ name: 'AbortError' })
  })
})
