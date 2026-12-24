import { type AddressInfo, createServer, type Server, type Socket } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { type LogEntry, Rail0Client } from '../src/index.js'

// A real socket: a mocked fetch hands over a whole Response, and what is tested here is
// what happens between its headers and its body.
const HEAD = 'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n'
let server: Server
let baseUrl: string
let hits: number
let answer: (socket: Socket) => void
const sockets = new Set<Socket>()

beforeEach(async () => {
  hits = 0
  server = createServer((socket) => {
    sockets.add(socket)
    socket.on('error', () => {})
    socket.once('data', () => {
      hits++
      answer(socket)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  for (const s of sockets) s.destroy()
  sockets.clear()
  await new Promise((resolve) => server.close(resolve))
})

const stall = (socket: Socket) => void socket.write(`${HEAD}Content-Length: 50\r\n\r\n`)
const cut = (socket: Socket) => void socket.end(`${HEAD}Content-Length: 50\r\n\r\n`)
const empty = (socket: Socket) => void socket.end(`${HEAD}Content-Length: 0\r\n\r\n`)
const submit = (c: Rail0Client) => c.payouts.submit('p1', { signed_transaction: '0x1' })

describe('a response body that never arrives', () => {
  it('times out while reading the body', async () => {
    answer = stall
    const start = Date.now()
    await expect(submit(new Rail0Client({ baseUrl, timeout: 100 }))).rejects.toThrow()
    expect(Date.now() - start).toBeLessThan(1500)
  }, 3000)

  it('is cancelled by the caller while reading the body', async () => {
    answer = stall
    const controller = new AbortController()
    const call = submit(new Rail0Client({ baseUrl, signal: controller.signal }))
    setTimeout(() => controller.abort(new Error('cancelled')), 100)
    await expect(call).rejects.toThrow('cancelled')
  }, 3000)

  it('keeps the status of an error whose body stalls', async () => {
    answer = (s) => void s.write('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 50\r\n\r\n')
    await expect(submit(new Rail0Client({ baseUrl, timeout: 100 }))).rejects.toMatchObject({
      status: 502,
    })
  }, 3000)

  it('refuses an empty success, on a write and on a list', async () => {
    answer = empty
    const client = new Rail0Client({ baseUrl })
    await expect(submit(client)).rejects.toThrow('lost after HTTP 200')
    await expect(client.payments.list()).rejects.toThrow('lost after HTTP 200')
  })

  it('still accepts a 204', async () => {
    answer = (s) => void s.end('HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n')
    await expect(new Rail0Client({ baseUrl }).webhooks.delete('w1')).resolves.toBeUndefined()
  })

  it('does not repeat a write that got no answer at all', async () => {
    answer = (s) => void s.destroy()
    const client = new Rail0Client({ baseUrl, maxRetries: 2, retryDelay: 0 })
    await expect(submit(client)).rejects.toThrow()
    expect(hits).toBe(1)
    await expect(client.payments.list()).rejects.toThrow()
    expect(hits).toBe(4)
  })

  it('retries a read, never a write', async () => {
    answer = cut
    const log: LogEntry[] = []
    const client = new Rail0Client({
      baseUrl,
      maxRetries: 2,
      retryDelay: 0,
      logger: (e) => void log.push(e),
    })
    await expect(submit(client)).rejects.toThrow()
    expect(hits).toBe(1)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ status: 200, willRetry: false })
    await expect(client.payments.list()).rejects.toThrow()
    expect(hits).toBe(4)
  })
})
