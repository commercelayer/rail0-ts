import { throttleDelayMs } from './backoff.js'
import { Rail0ApiError, RedirectRefusedError, UnexpectedResponseError } from './error.js'
import { redact } from './redact.js'

/** One log record emitted by the HTTP client per request attempt. */
export interface LogEntry {
  /** HTTP method (GET, POST, …). */
  method: string
  /** Full URL including query string. */
  url: string
  /** Serialised request body, if any. */
  requestBody?: unknown
  /** HTTP status code. Absent on network-level errors. */
  status?: number
  /** Wall-clock time from sending the request to receiving the response, in milliseconds. */
  durationMs: number
  /** Parsed JSON response body. */
  responseBody?: unknown
  /** Network error, `Rail0ApiError` for non-2xx responses, or `UnexpectedResponseError`. */
  error?: unknown
  /** 1-based attempt number. Present only when `maxRetries > 0`. */
  attempt?: number
  /** `true` when a retry is scheduled after this failed network attempt. */
  willRetry?: boolean
}

/**
 * Pluggable logging callback. Receives one `LogEntry` per request attempt.
 *
 * Pass `debugLogger` for built-in `console.debug` output, or supply your own function
 * to route entries into pino, winston, or any observability pipeline.
 *
 * A custom logger receives the RAW bodies: session tokens, signatures, signed transactions
 * and webhook secrets included. Mask them before they are stored (`debugLogger` does).
 *
 * A logger cannot change the outcome of a request: whatever it throws, or rejects with
 * when it is async, is ignored.
 */
export type Logger = (entry: LogEntry) => void

/**
 * Built-in logger that writes a one-line summary to `console.debug`. Secrets in the
 * bodies (`token`, `shared_secret`, `signature`, `signed_transaction`, `message`,
 * `private_key`, at any depth) are printed as `[redacted]`; a `token` that is a contract
 * address is not one.
 *
 * ```ts
 * const client = new Rail0Client({ baseUrl: '...', logger: debugLogger })
 * ```
 */
export function debugLogger(entry: LogEntry): void {
  const status = entry.status !== undefined ? ` ${entry.status}` : ''
  const flag = entry.error !== undefined ? ' ERROR' : ''
  const attemptInfo =
    entry.attempt !== undefined
      ? ` [attempt ${entry.attempt}${entry.willRetry === true ? ', retrying' : ''}]`
      : ''
  console.debug(
    `[rail0]${flag}${attemptInfo} ${entry.method}${status} ${entry.url} ${entry.durationMs}ms`,
    ...(entry.requestBody !== undefined ? ['→', redact(entry.requestBody)] : []),
    ...(entry.responseBody !== undefined ? ['←', redact(entry.responseBody)] : []),
    ...(entry.error !== undefined ? ['!', entry.error] : []),
  )
}

/** Constructor options for `HttpClient` (and `Rail0Client`, which re-exports this type). */
export interface HttpClientOptions {
  /** Base URL of the RAIL0 API, e.g. `"https://api.rail0.xyz"`. Trailing slash is stripped. */
  baseUrl: string
  /** Default headers merged into every request. Useful for API keys or correlation IDs. */
  headers?: Record<string, string>
  /**
   * Timeout in milliseconds of each attempt, reading the response body included. Default:
   * 30 000. A call that runs out of it rejects with a `DOMException` named `TimeoutError`; one
   * cancelled through `signal` rejects with that signal's own reason (`AbortError` by default).
   */
  timeout?: number
  /** Optional logger. Pass `debugLogger` for built-in console output, or a custom function to integrate with pino / winston / etc. */
  logger?: Logger
  /** Number of additional attempts after the first failure. Only reads (GET) are retried, on network errors and timeouts: a write may have been carried out even when no answer came back. HTTP errors are not retried. Default: 0. */
  maxRetries?: number
  /** Base delay in ms between retries. Doubles with each subsequent attempt (exponential backoff). Default: 200. */
  retryDelay?: number
  /**
   * Retry a rate-limited request (HTTP 429), waiting the gateway's `Retry-After`. Default:
   * **false**.
   *
   * Off by default deliberately: an automatic sleep hides back-pressure from the code that
   * could react to it, and in a browser it turns a rate limit into a frozen click. Turn it
   * on in a job or a worker. `Rail0ApiError.retryAfter` is what to read when it is off.
   *
   * It does NOT need `maxRetries` set as well — that pairing would make this flag a silent
   * no-op — so on its own it allows one retry.
   *
   * A 429 is the only HTTP status this client retries, and the reason is not that it is
   * common: the gateway rejects it in middleware, BEFORE the request reaches the
   * application, so nothing was executed and nothing can run twice. That is not true of a
   * 502 or a timeout on, say, a capture, where the broadcast may already be in flight —
   * which is why those are never retried, whatever the method.
   */
  retryOn429?: boolean
  /**
   * Longest `Retry-After` to honour, in ms. Default: 60 000.
   *
   * A gateway older than rail0-gateway#201 sends its whole throttle period rather than the
   * time left in the window, so this bounds both that over-wait and any hostile value from
   * in between.
   */
  retryAfterCapMs?: number
  /**
   * Cancels the request — and, when a retry is waiting, the wait as well.
   *
   * The client had no caller-side cancellation at all: the only AbortController was the
   * internal per-attempt timeout. That was survivable while nothing slept for long, and
   * stops being survivable with `retryOn429`, which can hold a promise for a minute.
   */
  signal?: AbortSignal
}

/**
 * Sleep, unless the caller cancels first.
 *
 * Rejects with the signal's reason on abort rather than resolving early, so a cancelled
 * wait cancels the request instead of retrying it a moment later. Listener removed on
 * both paths: a long-lived client that retried often would otherwise accumulate one per
 * wait on a signal the caller keeps.
 */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason)
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      },
      // Beyond this setTimeout overflows and fires at once.
      Math.min(ms, 2 ** 31 - 1),
    )
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Parse the `Retry-After` header into a number of seconds. The gateway's rate
 * limiter advertises the throttle window as an integer count of seconds (never an
 * HTTP-date), so we only accept the delta-seconds form; anything else, and a wait of
 * more than a day, yields undefined. Only meaningful on a 429 response, but harmless
 * elsewhere.
 */
function retryAfterSeconds(response: Response): number | undefined {
  const raw = response.headers.get('Retry-After')
  if (raw == null || !/^\d+$/.test(raw.trim())) return undefined
  const n = Number(raw)
  return n <= 86_400 ? n : undefined
}

/**
 * What a 2xx body must be for the call to have succeeded:
 * - `'list'`: an array;
 * - `'object'`: an object, whatever its fields;
 * - `'id'` / `'token'` / `'nonce'`: an object whose field of that name is a non-empty
 *   string: the one field without which the answer is useless;
 * - `'nothing'`: a 204, or any JSON.
 */
export type Expected = 'list' | 'object' | 'id' | 'token' | 'nonce' | 'nothing'

/** Why `data` is not what the call expects, or undefined when it is. Never quotes the body. */
function mismatch(data: unknown, expected: Expected): string | undefined {
  if (expected === 'nothing') return undefined
  if (expected === 'list') return Array.isArray(data) ? undefined : 'the body is not a list'
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return 'the body is not an object'
  }
  if (expected === 'object') return undefined
  const key = (data as Record<string, unknown>)[expected]
  return typeof key === 'string' && key !== '' ? undefined : `the body has no \`${expected}\``
}

/** Per-request overrides. */
export interface RequestOptions {
  headers?: Record<string, string>
  /** Send no Authorization header, even when the client holds a session. */
  anonymous?: boolean
  /** Cancels this request, beside the client's own signal. */
  signal?: AbortSignal | undefined
  /** Upper bound on the client's timeout for this request, in ms. */
  maxTimeout?: number
  /** One attempt only, whatever the client's retry options. */
  noRetry?: boolean
}

/**
 * RFC 8288 `Link` into `{ rel: uri }`. The gateway emits RELATIVE references
 * (path + query) so they cannot advertise the wrong scheme through a
 * TLS-terminating proxy — resolve them against the URL you requested.
 * Absent on an empty collection, which is why every rel is optional.
 */
function parseLinkHeader(raw: string | null): {
  first?: string
  prev?: string
  next?: string
  last?: string
} {
  const out: Record<string, string> = {}
  if (!raw) return out
  for (const part of raw.split(',')) {
    const m = part.match(/<([^>]+)>\s*;\s*rel="([^"]+)"/)
    const uri = m?.[1]
    const rel = m?.[2]
    if (uri && rel) out[rel] = uri
  }
  return out
}

/**
 * The `after` query value of a (relative) Link URI — the cursor of a cursor-paged list's
 * `next` link, the fallback when a response carries no `x-next-cursor` header. Undefined
 * for a page-number link, which has no `after`.
 */
function cursorFromLink(uri: string | undefined): string | undefined {
  if (!uri) return undefined
  const q = uri.indexOf('?')
  if (q < 0) return undefined
  return new URLSearchParams(uri.slice(q + 1)).get('after') || undefined
}

/**
 * `base` with `extra` on top. Header names are case-insensitive: a plain spread keeps
 * `authorization` beside `Authorization`, and fetch then sends both values in one header.
 */
function mergeHeaders(
  base: Record<string, string>,
  extra: Record<string, string> = {},
): Record<string, string> {
  const merged = { ...base }
  for (const [name, value] of Object.entries(extra)) {
    dropHeader(merged, name)
    merged[name] = value
  }
  return merged
}

/** Remove a header from `headers`, however its name is written. */
function dropHeader(headers: Record<string, string>, name: string): void {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === name.toLowerCase()) delete headers[key]
  }
}

export class HttpClient {
  private readonly baseUrl: string
  private readonly headers: Record<string, string>
  private readonly timeout: number
  private readonly logger: Logger | undefined
  private readonly maxRetries: number
  private readonly retryDelay: number
  private readonly retryOn429: boolean
  private readonly retryAfterCapMs: number
  private readonly signal: AbortSignal | undefined

  constructor(options: HttpClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '')
    this.headers = mergeHeaders({ 'Content-Type': 'application/json' }, options.headers)
    this.timeout = options.timeout ?? 30_000
    this.logger = options.logger
    this.maxRetries = options.maxRetries ?? 0
    this.retryDelay = options.retryDelay ?? 200
    this.retryOn429 = options.retryOn429 ?? false
    this.retryAfterCapMs = options.retryAfterCapMs ?? 60_000
    this.signal = options.signal
  }

  /**
   * Set (or clear) the Bearer token sent on every subsequent request. Pass a JWT
   * to authenticate a long-lived client after `auth.login()`; pass null/undefined
   * to clear it. Additive — a token may still be supplied at construction via
   * `headers`, and this replaces it however that header's name was written.
   */
  setAuthToken(token: string | null | undefined): void {
    dropHeader(this.headers, 'Authorization')
    if (token) this.headers.Authorization = `Bearer ${token}`
  }

  /**
   * A client whose requests `signal` cancels too. It SHARES this one's headers, so a session
   * opened or closed on either is the other's as well.
   */
  withSignal(signal: AbortSignal): HttpClient {
    const copy: HttpClient = Object.create(HttpClient.prototype)
    return Object.assign(copy, this, { signal: this.cancelledBy(signal) })
  }

  /** Wait `ms`; the client's signal, or `signal`, cancels it. */
  wait(ms: number, signal?: AbortSignal): Promise<void> {
    return sleep(ms, this.cancelledBy(signal))
  }

  /** The client's cancellation and the call's own, as one signal. */
  cancelledBy(signal?: AbortSignal): AbortSignal | undefined {
    return signal && this.signal ? AbortSignal.any([this.signal, signal]) : (signal ?? this.signal)
  }

  // Every call states what its answer must be: a 2xx that is anything else is an
  // UnexpectedResponseError, never a success.
  async get<T>(path: string, expected: Expected, options?: RequestOptions): Promise<T> {
    return (await this.send<T>('GET', path, expected, undefined, options)).data
  }

  async put<T>(path: string, body: unknown, expected: Expected): Promise<T> {
    return (await this.send<T>('PUT', path, expected, body)).data
  }

  async post<T>(
    path: string,
    body: unknown,
    expected: Expected,
    options?: RequestOptions,
  ): Promise<T> {
    return (await this.send<T>('POST', path, expected, body, options)).data
  }

  async patch<T>(path: string, body: unknown, expected: Expected): Promise<T> {
    return (await this.send<T>('PATCH', path, expected, body)).data
  }

  async delete<T = void>(path: string, expected: Expected): Promise<T> {
    return (await this.send<T>('DELETE', path, expected)).data
  }

  /**
   * GET a list endpoint into a `{ data, meta }` envelope. The gateway returns a
   * bare JSON array and carries pagination in the `x-total-count` / `x-page` /
   * `x-per-page` response headers, which we fold into `meta` (matching rail0-go).
   */
  async getPaginated<T>(path: string): Promise<{
    data: T[]
    meta: {
      page: number
      per_page: number
      total: number
      total_pages: number
      links: { first?: string; prev?: string; next?: string; last?: string }
      next_cursor?: string
    }
  }> {
    const { data: arr, headers } = await this.send<T[]>('GET', path, 'list')
    const num = (name: string, fallback: number): number => {
      const raw = headers.get(name)
      const n = raw == null ? Number.NaN : Number(raw)
      return Number.isFinite(n) ? n : fallback
    }
    const links = parseLinkHeader(headers.get('link'))
    const nextCursor = headers.get('x-next-cursor') || cursorFromLink(links.next)
    return {
      data: arr,
      meta: {
        page: num('x-page', 1),
        per_page: num('x-per-page', arr.length),
        total: num('x-total-count', arr.length),
        // Derived locally when absent, so a gateway older than
        // commercelayer/rail0-gateway#332 still yields a usable number instead of 0.
        total_pages: num(
          'x-total-pages',
          Math.max(Math.ceil(arr.length / Math.max(arr.length, 1)), 1),
        ),
        links,
        ...(nextCursor ? { next_cursor: nextCursor } : {}),
      },
    }
  }

  /** Hand an entry to the logger. A failing logger, sync or async, never fails the request. */
  private log(entry: LogEntry): void {
    try {
      const result: unknown = this.logger?.(entry)
      if (result !== undefined) Promise.resolve(result).catch(() => {})
    } catch {
      // Ignored on purpose: the request may already have moved money.
    }
  }

  private requestHeaders(options: RequestOptions): Record<string, string> {
    const headers = mergeHeaders(this.headers, options.headers)
    if (options.anonymous) dropHeader(headers, 'Authorization')
    return headers
  }

  private async send<T>(
    method: string,
    path: string,
    expected: Expected,
    body?: unknown,
    options: RequestOptions = {},
  ): Promise<{ data: T; headers: Headers }> {
    const url = `${this.baseUrl}${path}`
    const signal = this.cancelledBy(options.signal)
    const timeout = Math.min(this.timeout, options.maxTimeout ?? this.timeout)
    // A retry budget of at least 1 when retryOn429 is on, so the flag works on its own:
    // requiring maxRetries as well would have made it a silent no-op.
    const retryBudget = options.noRetry
      ? 0
      : this.retryOn429
        ? Math.max(this.maxRetries, 1)
        : this.maxRetries
    const maxAttempts = retryBudget + 1
    const trackAttempts = retryBudget > 0
    // Set when a 429 asked for a specific wait; -1 means "use the exponential backoff".
    // Carried across iterations rather than computed at the top, because only the response
    // knows what the server asked for.
    let waitMs = -1

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (attempt > 1) {
        await sleep(waitMs >= 0 ? waitMs : this.retryDelay * 2 ** (attempt - 2), signal)
        waitMs = -1
      }

      const controller = new AbortController()
      // Its own reason: a bare abort() is what a caller's cancellation looks like, and a
      // write that timed out may have been carried out.
      const timer = setTimeout(
        () =>
          controller.abort(
            new DOMException(`${method} timed out after ${timeout} ms`, 'TimeoutError'),
          ),
        timeout,
      )
      // The caller's cancellation and the per-attempt timeout are separate reasons to give
      // up, and fetch takes one signal — so the caller's is forwarded onto the internal
      // controller.
      const onCallerAbort = () => controller.abort(signal?.reason)
      signal?.addEventListener('abort', onCallerAbort, { once: true })
      if (signal?.aborted) controller.abort(signal.reason)
      // Both cover the whole exchange, body included: `fetch` resolves at the HEADERS, and
      // releasing them there left a body that stalled waiting far beyond `timeout`, deaf to
      // the caller's cancellation too.
      const release = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onCallerAbort)
      }
      const start = Date.now()

      let response: Response
      try {
        response = await fetch(url, {
          method,
          headers: this.requestHeaders(options),
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          signal: controller.signal,
          // A followed redirect can turn a write into a GET: see RedirectRefusedError.
          redirect: method === 'GET' ? 'follow' : 'manual',
        })
      } catch (err) {
        release()
        // Only a read is asked again: a write that got no answer may have been carried out
        // all the same, and repeating it can do the work twice. A caller who cancelled does
        // not want another attempt either.
        const willRetry = method === 'GET' && attempt < maxAttempts && signal?.aborted !== true
        this.log({
          method,
          url,
          requestBody: body,
          durationMs: Date.now() - start,
          error: err,
          ...(trackAttempts ? { attempt, willRetry } : {}),
        })
        if (willRetry) continue
        throw err
      }

      // A browser hides the status of an unfollowed redirect behind this type.
      if (
        response.type === 'opaqueredirect' ||
        (method !== 'GET' && [301, 302, 303, 307, 308].includes(response.status))
      ) {
        release()
        controller.abort() // Nobody reads the body: let the connection go.
        const error = new RedirectRefusedError(method, path)
        this.log({
          method,
          url,
          requestBody: body,
          status: response.status,
          durationMs: Date.now() - start,
          error,
          ...(trackAttempts ? { attempt, willRetry: false } : {}),
        })
        throw error
      }

      if (!response.ok) {
        // A body that is not JSON (a proxy's HTML 502, an empty 503) still becomes a
        // Rail0ApiError with a code to branch on: see its constructor.
        const errorBody: unknown = await response.json().catch(() => undefined)
        release()
        const retryAfter = retryAfterSeconds(response)
        const apiError = new Rail0ApiError(response.status, errorBody, retryAfter)
        // The one retryable status — see retryOn429 for why a POST is as safe as a GET.
        const willRetry =
          response.status === 429 &&
          this.retryOn429 &&
          attempt < maxAttempts &&
          signal?.aborted !== true
        this.log({
          method,
          url,
          requestBody: body,
          status: response.status,
          durationMs: Date.now() - start,
          ...(errorBody !== undefined ? { responseBody: errorBody } : {}),
          error: apiError,
          ...(trackAttempts ? { attempt, willRetry } : {}),
        })
        if (willRetry) {
          waitMs = throttleDelayMs({
            retryAfterSeconds: retryAfter,
            attempt,
            baseMs: this.retryDelay,
            capMs: this.retryAfterCapMs,
          })
          continue
        }
        throw apiError
      }

      let text: string
      try {
        text = await response.text()
        // Only a 204 has nothing to say. Any other success carries JSON, so an empty one
        // lost its body on the way: returning `undefined` read as "done" on a submit, and
        // as "no results" on a list.
        if (!text && response.status !== 204) {
          throw new TypeError(`the response body was lost after HTTP ${response.status}`)
        }
      } catch (err) {
        release()
        // The gateway has already ACTED on this request, so only a read is asked again.
        const willRetry = method === 'GET' && attempt < maxAttempts && signal?.aborted !== true
        this.log({
          method,
          url,
          requestBody: body,
          status: response.status,
          durationMs: Date.now() - start,
          error: err,
          ...(trackAttempts ? { attempt, willRetry } : {}),
        })
        if (willRetry) continue
        throw err
      }
      release()
      let data: unknown
      let problem: string | undefined
      try {
        data = text ? JSON.parse(text) : undefined
        problem = mismatch(data, expected)
      } catch {
        // The parser's own message is dropped: it quotes the body.
        problem = 'the body is not JSON'
      }
      // Never retried, a read included: the gateway answered, and would answer the same.
      const error =
        problem === undefined
          ? undefined
          : new UnexpectedResponseError(response.status, method, path, problem)
      this.log({
        method,
        url,
        requestBody: body,
        status: response.status,
        durationMs: Date.now() - start,
        responseBody: data,
        ...(error ? { error } : {}),
        ...(trackAttempts ? { attempt, ...(error ? { willRetry: false } : {}) } : {}),
      })
      if (error) throw error
      return { data: data as T, headers: response.headers }
    }

    // maxAttempts >= 1, so the loop always executes at least once and either
    // returns or throws. This line satisfies the TypeScript control-flow checker.
    throw new Error('unreachable')
  }
}
