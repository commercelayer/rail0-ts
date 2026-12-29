import { Rail0ApiError, UnexpectedResponseError, WaitTimeoutError } from './error.js'
import type { HttpClient } from './http.js'

/** Options of `payments.waitUntilSettled` and `payouts.waitUntilSettled`. */
export interface WaitOptions {
  /** How long to wait, in ms. Default: 300 000 (5 minutes). `0` reads once. */
  timeout?: number
  /** Pause between two reads, in ms; must be above 0. Default: 3 000. */
  interval?: number
  /** Cancels the wait: it rejects with the signal's reason. */
  signal?: AbortSignal
}

// What a read is given even when less is left, so that the one made at the deadline can
// still answer.
const MIN_READ_MS = 5_000

/**
 * Read `path` until `settled` says so, or until the deadline. A read that fails in a way
 * that says nothing about the record (no answer, a 429, a 5xx) is made again; any other
 * error is raised at once.
 */
export async function waitUntilSettled<T>(
  http: HttpClient,
  id: string,
  path: string,
  settled: (record: T) => boolean,
  options: WaitOptions = {},
): Promise<T> {
  const { timeout = 300_000, interval = 3_000, signal } = options
  if (!(interval > 0)) throw new RangeError(`interval must be above 0, got ${interval}`)
  const deadline = Date.now() + Math.max(timeout || 0, 0)
  const cancelled = http.cancelledBy(signal)
  let last: T | undefined

  for (;;) {
    let pause = interval
    let failure: unknown
    try {
      // This loop is the retry, so the client's own is off: its waits ignore the deadline.
      last = await http.get<T>(path, 'id', {
        signal,
        maxTimeout: Math.max(deadline - Date.now(), MIN_READ_MS),
        noRetry: true,
      })
      if (settled(last)) return last
    } catch (err) {
      if (cancelled?.aborted || !isTransient(err)) throw err
      failure = err
      if (err instanceof Rail0ApiError) pause = Math.max(pause, (err.retryAfter ?? 0) * 1000)
    }
    const left = deadline - Date.now()
    if (left > 0) await http.wait(Math.min(pause, left), signal)
    // No read before the time the gateway asked for, even when the deadline comes first.
    if (left <= 0 || (failure !== undefined && pause > interval && pause > left)) {
      throw new WaitTimeoutError(id, last, timeout, failure)
    }
  }
}

function isTransient(err: unknown): boolean {
  if (err instanceof Rail0ApiError) return err.status === 429 || err.status >= 500
  // Anything else the client rejects with is a network failure or a timeout.
  return !(err instanceof UnexpectedResponseError)
}
