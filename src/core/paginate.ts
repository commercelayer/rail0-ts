import type { PaginatedResponse } from '../resources/types.js'

/**
 * Every row of a cursor-paged list, one page fetched at a time as the loop asks for it.
 * `start` is the first `after`; the last page is the one without a `next_cursor`.
 */
export async function* followCursor<T, P extends object>(
  list: (params: P & { after?: string }) => Promise<PaginatedResponse<T>>,
  params: P,
  start: string | undefined,
): AsyncGenerator<T, void, undefined> {
  if ((params as { page?: unknown }).page !== undefined) {
    throw new TypeError('listAll walks by cursor: `page` cannot be combined with it')
  }
  const seen = new Set<string>(start ? [start] : [])
  let after = start
  for (;;) {
    const { data, meta } = await list({ ...params, ...(after === undefined ? {} : { after }) })
    yield* data
    after = meta.next_cursor
    if (after === undefined) return
    // A cursor that comes back would loop over the same rows forever.
    if (seen.has(after)) throw new Error(`the gateway repeated the cursor ${after}`)
    seen.add(after)
  }
}
