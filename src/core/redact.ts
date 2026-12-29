/** Body keys whose value a built-in logger never prints, at any depth. */
const SECRET_KEYS = new Set([
  'token',
  'shared_secret',
  'signature',
  'signed_transaction',
  'message', // the SIWE text: with its signature it is a sign-in
  'private_key',
  'authorization',
])

const REDACTED = '[redacted]'

const isTokenAddress = (key: string, value: unknown): boolean =>
  key === 'token' && typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value)

/**
 * A copy of a request or response body with every secret masked, for printing. The body
 * itself is left alone: it is the object the caller is about to receive.
 *
 * Keys are matched by name. The one exception is a `token` that is a contract address, as
 * on a payment: public, and useful in a log. Any other `token` is masked.
 */
export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact)
  if (value === null || typeof value !== 'object' || value instanceof Date) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [
      key,
      SECRET_KEYS.has(key.toLowerCase()) && !isTokenAddress(key, v) ? REDACTED : redact(v),
    ]),
  )
}
