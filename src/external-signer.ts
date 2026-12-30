import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'
import type { SigningPayload } from './resources/types.js'
import {
  type Eip3009Signature,
  prepareEip1559,
  signingPayloadDigest,
  toEip3009Signature,
} from './signing.js'
import {
  type PayoutTxExpectation,
  type SigningPayloadExpectation,
  stripHex,
  type TxExpectation,
  verifyPayoutTransaction,
  verifySigningPayload,
  verifyUnsignedTransaction,
} from './tx-verify.js'

/**
 * What a signer answers: hex or bytes, as compact `r || s` (64 bytes), `r || s || v` (65) or
 * DER. The recovery id and the low-s form Ethereum requires are worked out here, so the raw
 * output of a KMS can be returned as it is.
 */
export type RawSignature = string | Uint8Array

/** A key held elsewhere that signs a 32-byte digest: a KMS, an HSM, a remote signer. */
export interface DigestSigner {
  /** The address of the key. Every signature is checked against it. */
  readonly address: string
  /** Sign the digest AS IT IS: it is already a keccak-256, never hash it again. */
  signDigest(digest: Uint8Array): RawSignature | Promise<RawSignature>
}

/**
 * A wallet that signs messages and typed data but never a bare digest: a browser or hardware
 * wallet. It signs in and authorizes payments; for a transaction it signs AND sends
 * (`eth_sendTransaction`), and you report the hash with `submitByHash`.
 */
export interface WalletSigner {
  readonly address: string
  /** EIP-191 `personal_sign` of the text. */
  signMessage(message: string): RawSignature | Promise<RawSignature>
  /** EIP-712 `eth_signTypedData_v4` of the gateway's payload. */
  signTypedData(payload: SigningPayload): RawSignature | Promise<RawSignature>
}

/** A signer that is not a local private key. */
export type Signer = DigestSigner | WalletSigner

/** The part of an EIP-1193 provider (`window.ethereum`, WalletConnect) used here. */
export interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>
}

export function isDigestSigner(signer: Signer): signer is DigestSigner {
  return typeof (signer as Partial<DigestSigner>).signDigest === 'function'
}

/**
 * A `WalletSigner` over an EIP-1193 provider. `address` is the connected account
 * (`eth_requestAccounts`).
 */
export function browserWalletSigner(provider: Eip1193Provider, address: string): WalletSigner {
  const ask = async (method: string, params: unknown[]): Promise<string> => {
    const answer = await provider.request({ method, params })
    if (typeof answer !== 'string')
      throw new Error(`the wallet answered ${method} with no signature`)
    return answer
  }
  return {
    address,
    signMessage: (message) =>
      ask('personal_sign', [toHex(new TextEncoder().encode(message)), address]),
    signTypedData: ({ domain, types, primaryType, message }) =>
      ask('eth_signTypedData_v4', [
        address,
        // Some wallets hash an empty domain when its type is left out.
        JSON.stringify({
          domain,
          types: { EIP712Domain: DOMAIN_FIELDS, ...types },
          primaryType,
          message,
        }),
      ]),
  }
}

const DOMAIN_FIELDS = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
]

/**
 * `signSigningPayload` for a key held elsewhere: the payload is checked against `expectation`
 * first (`refusing to sign: …`, and the signer is never asked), then signed. For the payer's
 * payload of `create()` and the payee's of `refundPrepare` phase 1 alike.
 *
 * ```ts
 * const sig = await signSigningPayloadWith(kms, created.signing_payload, {
 *   payment: created,
 *   amount: '50.00',
 * })
 * await buyer.payments.sign(created.rail0_id, { signature: packSignature(sig) })
 * ```
 */
export async function signSigningPayloadWith(
  signer: Signer,
  payload: SigningPayload | null | undefined,
  expectation: SigningPayloadExpectation,
): Promise<Eip3009Signature> {
  const checked = verifySigningPayload(payload, expectation, signerAddressOf(signer))
  const digest = signingPayloadDigest(checked)
  const raw = isDigestSigner(signer)
    ? await signer.signDigest(digest)
    : await signer.signTypedData(checked)
  return toEip3009Signature(recoverable(digest, raw, signer.address))
}

/**
 * `signTransaction` for a key held elsewhere: checked against `expectation` first, then
 * signed. Returns the raw transaction for the submit endpoints.
 *
 * Only a `DigestSigner`: a wallet sends the transaction itself. Check it with
 * `verifyUnsignedTransaction`, send it, and report the hash with `payments.submitByHash`.
 */
export async function signTransactionWith(
  unsignedTransaction: string,
  signer: DigestSigner,
  expectation: TxExpectation,
): Promise<`0x${string}`> {
  if (!expectation)
    throw new Error('refusing to sign: no expectation to check the transaction with')
  verifyUnsignedTransaction(unsignedTransaction, expectation, signerAddressOf(signer))
  return signEip1559With(unsignedTransaction, signer)
}

/** `signPayoutTransaction` for a key held elsewhere: checked first, then signed. */
export async function signPayoutTransactionWith(
  unsignedTransaction: string | null | undefined,
  signer: DigestSigner,
  expectation: PayoutTxExpectation,
): Promise<`0x${string}`> {
  verifyPayoutTransaction(unsignedTransaction, expectation, signerAddressOf(signer))
  return signEip1559With(unsignedTransaction as string, signer)
}

async function signEip1559With(unsigned: string, signer: DigestSigner): Promise<`0x${string}`> {
  if (!isDigestSigner(signer)) {
    throw new Error(
      'this signer cannot sign a transaction: send it with the wallet and report its hash (submitByHash)',
    )
  }
  const { digest, assemble } = prepareEip1559(unsigned)
  return assemble(recoverable(digest, await signer.signDigest(digest), signer.address))
}

/** EIP-191 personal_sign with an external signer, as the `0x` r‖s‖v hex of `personalSign`. */
export async function personalSignWith(signer: Signer, message: string): Promise<string> {
  const digest = personalMessageDigest(message)
  const raw = isDigestSigner(signer)
    ? await signer.signDigest(digest)
    : await signer.signMessage(message)
  const sig = recoverable(digest, raw, signerAddressOf(signer))
  const packed = new Uint8Array(65)
  packed.set(sig.subarray(1))
  packed[64] = (sig[0] as number) + 27
  return toHex(packed)
}

/** The digest `personal_sign` signs. */
export function personalMessageDigest(message: string): Uint8Array {
  const text = new TextEncoder().encode(message)
  const prefix = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${text.length}`)
  const all = new Uint8Array(prefix.length + text.length)
  all.set(prefix)
  all.set(text, prefix.length)
  return keccak_256(all)
}

/** The signer's address, refused when it is not one: without it nothing could be checked. */
export function signerAddressOf(signer: Signer): string {
  const address = typeof signer?.address === 'string' ? signer.address.trim() : ''
  if (!/^0x[0-9a-f]{40}$/i.test(address)) throw new Error('the signer has no valid `address`')
  return address
}

/**
 * The signature as `[recovery(1), r(32), s(32)]`, low-s, proven to be `address`'s own over
 * `digest`. The recovery id is searched rather than read: a KMS gives none, and wallets write
 * it as 0/1 or 27/28. A signature of any other key throws here instead of being sent, which is
 * also how a signer that hashed the digest again, or a smart-contract wallet, is caught.
 */
function recoverable(digest: Uint8Array, raw: RawSignature, address: string): Uint8Array {
  const { r, s } = parseSignature(raw)
  const order = secp256k1.Point.Fn.ORDER
  const sig = new secp256k1.Signature(r, s > order / 2n ? order - s : s)
  for (const recovery of [0, 1]) {
    let key: Uint8Array
    try {
      key = sig.addRecoveryBit(recovery).recoverPublicKey(digest).toBytes(false)
    } catch {
      continue // No point for this recovery id.
    }
    if (toHex(keccak_256(key.subarray(1)).subarray(12)) === address.trim().toLowerCase()) {
      const out = new Uint8Array(65)
      out[0] = recovery
      out.set(sig.toBytes('compact'), 1)
      return out
    }
  }
  throw new Error(`the signature returned by the signer is not one of ${address}`)
}

function parseSignature(raw: RawSignature): { r: bigint; s: bigint } {
  try {
    const bytes = typeof raw === 'string' ? fromHex(raw) : raw
    return bytes.length === 64 || bytes.length === 65
      ? secp256k1.Signature.fromBytes(bytes.subarray(0, 64), 'compact')
      : secp256k1.Signature.fromBytes(bytes, 'der')
  } catch {
    throw new Error('the signer returned no usable signature: expected r||s, r||s||v or DER')
  }
}

function fromHex(hex: string): Uint8Array {
  const h = stripHex(hex)
  if (h.length % 2 !== 0 || !/^[0-9a-f]*$/.test(h)) throw new Error('not hex')
  return Uint8Array.from({ length: h.length / 2 }, (_, i) =>
    Number.parseInt(h.slice(i * 2, i * 2 + 2), 16),
  )
}

function toHex(bytes: Uint8Array): `0x${string}` {
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
}
