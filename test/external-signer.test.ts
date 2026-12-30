import { secp256k1 } from '@noble/curves/secp256k1.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Rail0Client } from '../src/client.js'
import {
  browserWalletSigner,
  type DigestSigner,
  type RawSignature,
  signPayoutTransactionWith,
  signSigningPayloadWith,
  signTransactionWith,
} from '../src/external-signer.js'
import { addressFromPrivateKey, personalSign } from '../src/resources/auth.js'
import type { Payout, SigningPayload } from '../src/resources/types.js'
import {
  packSignature,
  signPayoutTransaction,
  signSigningPayload,
  signTransaction,
} from '../src/signing.js'
import { ERC20_TRANSFER_SELECTOR, RAIL0_SELECTORS } from '../src/tx-verify.js'

// A key held elsewhere must produce exactly what the local key does, whatever form its
// service answers in, and must never be asked for something that fails the checks.

const KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as const
const OTHER = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d' as const
const ADDRESS = addressFromPrivateKey(KEY)
const TOKEN = '0x3600000000000000000000000000000000000000'
const CONTRACT = '0x13a46eDDBE6105f5c055A2C8729b773C9C7BBa1F'
const DESTINATION = '0x1111111111111111111111111111111111111111'
const RAIL0_ID = `0x${'ab'.repeat(32)}` as const
const ORDER = secp256k1.Point.Fn.ORDER

const hex = (b: Uint8Array) => `0x${Buffer.from(b).toString('hex')}`
const bytes = (h: string) => Uint8Array.from(Buffer.from(h.slice(2), 'hex'))

/** `[recovery, r, s]` of KEY (or another key) over a digest. */
function rawSign(digest: Uint8Array, key: string = KEY): Uint8Array {
  return secp256k1.sign(digest, bytes(key), { format: 'recovered', prehash: false })
}

const forms: Record<string, (sig: Uint8Array) => RawSignature> = {
  'r||s bytes': (s) => s.slice(1),
  'r||s||v with v 27/28, hex': (s) => hex(Uint8Array.from([...s.slice(1), (s[0] ?? 0) + 27])),
  'r||s||v with v 0/1': (s) => Uint8Array.from([...s.slice(1), s[0] ?? 0]),
  DER: (s) => secp256k1.Signature.fromBytes(s.slice(1), 'compact').toBytes('der'),
  'DER with a high s, as a KMS may answer': (s) => {
    const low = secp256k1.Signature.fromBytes(s.slice(1), 'compact')
    return new secp256k1.Signature(low.r, ORDER - low.s).toBytes('der')
  },
}

function digestSigner(form = forms.DER as (s: Uint8Array) => RawSignature, key: string = KEY) {
  return {
    address: ADDRESS,
    signDigest: vi.fn(async (digest: Uint8Array) => form(rawSign(digest, key))),
  } satisfies DigestSigner
}

const payment = {
  chain_id: 5042002,
  token: TOKEN,
  rail0_contract: CONTRACT,
  rail0_id: RAIL0_ID,
  amount: '50000000',
  decimals: 6,
} as const

const payload: SigningPayload = {
  domain: { name: 'USDC', version: '2', chainId: 5042002, verifyingContract: TOKEN },
  primaryType: 'ReceiveWithAuthorization',
  types: {
    ReceiveWithAuthorization: [
      { name: 'from', type: 'address' },
      { name: 'to', type: 'address' },
      { name: 'value', type: 'uint256' },
      { name: 'validAfter', type: 'uint256' },
      { name: 'validBefore', type: 'uint256' },
      { name: 'nonce', type: 'bytes32' },
    ],
  },
  message: {
    from: ADDRESS as `0x${string}`,
    to: CONTRACT,
    value: '50000000',
    validAfter: '0',
    validBefore: '1900000000',
    nonce: `0x${'cd'.repeat(32)}`,
  },
}

const word = (n: bigint) => n.toString(16).padStart(64, '0')
const tx = (to: string, data: string) =>
  JSON.stringify({
    chain_id: 5042002,
    from: ADDRESS,
    to,
    value: 0,
    data,
    nonce: 7,
    gas_limit: 120000,
    max_priority_fee_per_gas: 1000000000,
    max_fee_per_gas: 2000000000,
  })
const captureTx = tx(
  CONTRACT,
  `0x${RAIL0_SELECTORS.capture}${RAIL0_ID.slice(2)}${word(0n).repeat(6)}${word(50000000n)}`,
)
const capture = { payment, operation: 'capture', amount: '50.00' } as const

describe('a digest signer', () => {
  it.each(Object.entries(forms))('signs like the local key, answering %s', async (_, form) => {
    const signer = digestSigner(form)
    expect(await signSigningPayloadWith(signer, payload, { payment, amount: '50.00' })).toEqual(
      signSigningPayload(KEY, payload, { payment, amount: '50.00' }),
    )
    expect(await signTransactionWith(captureTx, signer, capture)).toBe(
      signTransaction(captureTx, KEY, capture),
    )
  })

  it('agrees with the local key over many digests, both recovery ids included', async () => {
    const seen = new Set<number>()
    for (let nonce = 0; nonce < 20; nonce++) {
      const unsigned = JSON.stringify({ ...JSON.parse(captureTx), nonce })
      const signer = {
        address: ADDRESS,
        signDigest: (d: Uint8Array) => {
          const sig = rawSign(d)
          seen.add(sig[0] as number)
          return sig.slice(1)
        },
      }
      expect(await signTransactionWith(unsigned, signer, capture)).toBe(
        signTransaction(unsigned, KEY, capture),
      )
    }
    expect([...seen].sort()).toEqual([0, 1])
  })

  it('signs a payout', async () => {
    const payout = {
      id: 'p1',
      chain_id: 5042002,
      token: TOKEN,
      address: DESTINATION,
      amount: '25000000',
    } as unknown as Payout
    const unsigned = tx(
      TOKEN,
      `0x${ERC20_TRANSFER_SELECTOR}${DESTINATION.slice(2).padStart(64, '0')}${word(25000000n)}`,
    )
    expect(await signPayoutTransactionWith(unsigned, digestSigner(), { payout })).toBe(
      signPayoutTransaction(unsigned, KEY, { payout }),
    )
  })

  it('is never asked to sign what fails the checks', async () => {
    const signer = digestSigner()
    await expect(
      signSigningPayloadWith(signer, payload, { payment, amount: '49.00' }),
    ).rejects.toThrow(/refusing to sign/)
    await expect(
      signTransactionWith(captureTx, signer, { ...capture, operation: 'void' }),
    ).rejects.toThrow(/refusing to sign/)
    await expect(
      signTransactionWith(captureTx, signer, undefined as unknown as typeof capture),
    ).rejects.toThrow(/refusing to sign/)
    expect(signer.signDigest).not.toHaveBeenCalled()
  })

  it('refuses the signature of another key, and an answer that is not one', async () => {
    await expect(
      signTransactionWith(captureTx, digestSigner(forms.DER, OTHER), capture),
    ).rejects.toThrow(/not one of/)
    await expect(
      signTransactionWith(
        captureTx,
        digestSigner(() => '0x1234'),
        capture,
      ),
    ).rejects.toThrow(/no usable signature/)
  })

  it('refuses a signer without a valid address', async () => {
    await expect(
      signTransactionWith(captureTx, { ...digestSigner(), address: '' }, capture),
    ).rejects.toThrow(/valid `address`/)
  })
})

describe('a browser wallet', () => {
  const provider = () => ({
    request: vi.fn(async ({ method, params = [] }: { method: string; params?: unknown[] }) => {
      if (method === 'personal_sign') {
        return personalSign(KEY, Buffer.from(bytes(params[0] as string)).toString())
      }
      const { EIP712Domain, ...types } = JSON.parse(params[1] as string).types
      expect(EIP712Domain).toHaveLength(4)
      const typed = { ...JSON.parse(params[1] as string), types }
      return packSignature(signSigningPayload(KEY, typed, { payment }))
    }),
  })

  it('signs the typed data', async () => {
    const wallet = provider()
    const sig = await signSigningPayloadWith(browserWalletSigner(wallet, ADDRESS), payload, {
      payment,
    })
    expect(sig).toEqual(signSigningPayload(KEY, payload, { payment }))
    expect(wallet.request.mock.calls[0]?.[0].method).toBe('eth_signTypedData_v4')
  })

  it('cannot sign a transaction, and says what to do', async () => {
    const wallet = browserWalletSigner(provider(), ADDRESS)
    await expect(
      signTransactionWith(captureTx, wallet as unknown as DigestSigner, capture),
    ).rejects.toThrow(/submitByHash/)
  })
})

describe('sign-in with an external signer', () => {
  afterEach(() => vi.unstubAllGlobals())

  function gateway() {
    const posted: Record<string, { message: string; signature: string }> = {}
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const path = new URL(url).pathname
        if (path === '/auth/nonces')
          return Response.json({ nonce: 'abcdefgh1234', expires_at: 'x' })
        posted[path] = JSON.parse(init.body as string)
        return Response.json(
          path === '/auth/revoke_all'
            ? { revoked_all: true, cutoff_at: 'x' }
            : { token: 'jwt', address: ADDRESS, account_id: null, name: null, expires_at: 'x' },
        )
      }),
    )
    return posted
  }

  it.each([
    ['digest', () => digestSigner()],
    [
      'wallet',
      () =>
        browserWalletSigner(
          {
            request: async ({ params = [] }) =>
              personalSign(KEY, Buffer.from(bytes(params[0] as string)).toString()),
          },
          ADDRESS.toLowerCase(),
        ),
    ],
  ])('works for every handshake with a %s signer', async (_, signer) => {
    const posted = gateway()
    const client = new Rail0Client({ baseUrl: 'http://gw.test' })
    await client.auth.login(signer(), 'gw.test')
    await client.auth.revokeAll(signer(), 'gw.test')
    await client.auth.claimWithKey(signer(), 'gw.test', { token: 't', terms_version: 'v1' })
    const proof = await client.auth.proveAddress(signer(), 'gw.test')
    for (const p of [posted['/auth'], posted['/auth/revoke_all'], posted['/claim'], proof]) {
      expect(p?.message).toContain(ADDRESS) // checksummed, whatever case the signer gave
      expect(p?.signature).toBe(personalSign(KEY, p?.message as string))
    }
  })
})
