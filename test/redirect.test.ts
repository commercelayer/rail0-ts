import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { Rail0Client, RedirectRefusedError } from '../src/index.js'

// A real server: what matters is what fetch itself does with a redirect.
describe('redirects', () => {
  let server: Server
  const seen: string[] = []

  async function start(status: number): Promise<Rail0Client> {
    seen.length = 0
    server = createServer((req, res) => {
      seen.push(`${req.method} ${req.url}`)
      if (req.url?.startsWith('/moved')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"id":"p1"}')
      } else {
        res.writeHead(status, { location: '/moved' }).end()
      }
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    return new Rail0Client({
      baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    })
  }

  afterEach(() => new Promise((done) => server.close(done)))

  it.each([301, 302, 303, 307, 308])('does not follow a write (%i)', async (status) => {
    const client = await start(status)
    const err = await client.payouts.submit('p1', { signed_transaction: '0x02' }).catch((e) => e)
    expect(err).toBeInstanceOf(RedirectRefusedError)
    expect(err).toMatchObject({ method: 'POST', path: '/payouts/p1/submit' })
    expect(seen).toEqual(['POST /payouts/p1/submit'])
  })

  it('follows a read', async () => {
    const client = await start(302)
    expect(await client.payments.get('p1')).toMatchObject({ id: 'p1' })
    expect(seen).toEqual(['GET /payments/p1', 'GET /moved'])
  })
})
