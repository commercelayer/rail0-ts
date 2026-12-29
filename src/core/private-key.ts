/**
 * The one decoder every entry point taking a private key goes through: 64 hex characters,
 * `0x` optional, or 32 raw bytes. Anything else throws.
 *
 * Strict because a lenient decode does not fail, it yields ANOTHER key: a mistyped
 * character read as zero signs in as, or signs for, an address nobody holds. The message
 * never carries the value: a key with a typo is still almost the key.
 */
export function privateKeyBytes(privateKey: string | Uint8Array): Uint8Array {
  if (privateKey instanceof Uint8Array) {
    if (privateKey.length === 32) return privateKey
    throw new Error(`invalid private key: expected 32 bytes, got ${privateKey.length}`)
  }
  if (typeof privateKey !== 'string' || !/^(0x)?[0-9a-fA-F]{64}$/.test(privateKey)) {
    throw new Error(
      'invalid private key: expected 64 hex characters (32 bytes), with or without a 0x prefix',
    )
  }
  const hex = privateKey.slice(-64)
  return Uint8Array.from({ length: 32 }, (_, i) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16))
}
