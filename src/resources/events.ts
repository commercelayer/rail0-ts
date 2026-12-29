// GENERATED — DO NOT EDIT. Run `pnpm generate` to regenerate.
import type { HttpClient } from '../core/http.js'
import { followCursor } from '../core/paginate.js'
import type { Event, PaginatedResponse, WebhookTopic } from './types.js'

export interface ListEventsParams {
  /**
   * The id of the last event already handled: the page starts right after it. Omit it to
   * start from the oldest event kept (or from `since`). The previous page's
   * `meta.next_cursor` when one was returned.
   */
  after?: string
  /** Start from the events recorded at or after this time (ISO-8601). For a first call that does not want the backlog. */
  since?: string
  /** Only these topics (sent comma-separated). */
  topic?: WebhookTopic | WebhookTopic[]
  /** Items per page (capped at 100). */
  per_page?: number
}

/**
 * The account's event feed (GET /events, JWT, own account only): the events the gateway
 * announces — the webhook topics — as a list to POLL, whether or not a webhook subscribes
 * to them. Each item is the body a webhook delivery of that event POSTs, with the same
 * `id`, so a consumer that uses both dedupes on it.
 *
 * How to poll: keep the `id` of the last event handled and pass it as `after`. Pages are
 * OLDEST FIRST. `meta.next_cursor` is set when more are waiting (ask again at once with it
 * as `after`); without it the consumer has caught up and asks again later with the id of
 * the last event it received.
 *
 * Events are kept 30 days and appear about two seconds after they happen. The subject is
 * read when the page is served, so it shows the row as it is now (null if it no longer
 * exists).
 */
export class EventsResource {
  constructor(private readonly http: HttpClient) {}

  list(params?: ListEventsParams): Promise<PaginatedResponse<Event>> {
    return this.http.getPaginated(`/events${buildQuery(params)}`)
  }

  /**
   * Every event after `after` (or from `since`, or the oldest kept), oldest first, until
   * caught up: an async iterator that fetches pages as the loop asks for them, 100 events
   * at a time unless `per_page` says otherwise. It ends when nothing more is waiting; keep
   * the last `id` handled and pass it as `after` the next time.
   */
  listAll(params: ListEventsParams = {}): AsyncGenerator<Event, void, undefined> {
    // Unlike the other lists, an empty `after` is refused here: absent is how to start.
    const { after, ...filters } = params
    return followCursor((p) => this.list(p), { per_page: 100, ...filters }, after || undefined)
  }
}

/**
 * Serialises a params object into a query string. An array value is sent as ONE
 * comma-separated parameter (`status=authorized,expired`) — the OpenAPI `style: form,
 * explode: false` the gateway documents for its multi-value filters — with each element
 * encoded on its own so the separating commas stay literal. An empty array is dropped,
 * as `status=` would be a 400. Scalars are unchanged.
 */
function buildQuery(params?: object): string {
  if (!params) return ''
  const entries = Object.entries(params).filter(
    ([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0),
  )
  if (entries.length === 0) return ''
  const encode = (v: unknown): string =>
    Array.isArray(v)
      ? v.map((x) => encodeURIComponent(String(x))).join(',')
      : encodeURIComponent(String(v))
  return `?${entries.map(([k, v]) => `${k}=${encode(v)}`).join('&')}`
}
