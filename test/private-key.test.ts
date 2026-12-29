import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  addressFromPrivateKey,
  personalSign,
  Rail0Client,
  signerAddress,
  signTransaction,
  signTransferWithAuthorization,
} from '../src/index.js'

const HEX = 'ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
const ADDRESS = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
const TX = JSON.stringify({
  chain_id: 1,
  nonce: 0,
  max_priority_fee_per_gas: 1,
  max_fee_per_gas: 1,
  gas_limit: 21000,
  to: ADDRESS,
  value: 0,
  data: '0x',
})

const entryPoints: [string, (key: string) => unknown][] = [
  ['addressFromPrivateKey', (k) => addressFromPrivateKey(k)],
  ['personalSign', (k) => personalSign(k, 'hello')],
  ['signerAddress', (k) => signerAddress(k as `0x${string}`)],
  ['signTransaction', (k) => signTransaction(TX, k as `0x${string}`)],
  [
    'signTransferWithAuthorization',
    (k) =>
      signTransferWithAuthorization(
        k as `0x${string}`,
        { name: 'USDC', version: '2', chainId: 1, verifyingContract: ADDRESS },
        {
          from: ADDRESS,
          to: ADDRESS,
          value: 1n,
          validAfter: 0n,
          validBefore: 1n,
          nonce: `0x${'11'.repeat(32)}`,
        },
      ),
  ],
]

afterEach(() => vi.restoreAllMocks())

describe.each(entryPoints)('%s', (_name, run) => {
  it('takes 64 hex characters, with or without 0x', () => {
    expect(run(`0x${HEX}`)).toEqual(run(HEX))
    expect(run(HEX.toUpperCase())).toEqual(run(HEX))
  })

  it.each([
    ['a mistyped character', `0x${HEX.slice(0, 10)}g${HEX.slice(11)}`],
    ['a missing character', `0x${HEX.slice(1)}`],
    ['a missing byte', `0x${HEX.slice(2)}`],
    ['an extra byte', `0x${HEX}00`],
    ['a trailing newline', `0x${HEX}\n`],
    ['an empty string', ''],
  ])('refuses %s without printing the key', (_what, key) => {
    let message = ''
    try {
      run(key)
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toMatch(/^invalid private key/)
    expect(message).not.toContain(HEX.slice(12, 20))
  })
})

it('refuses raw bytes of another length', () => {
  expect(() => signerAddress(new Uint8Array(31))).toThrow('invalid private key: expected 32 bytes')
})

it('login refuses a bad key before any request', async () => {
  const spy = vi.spyOn(globalThis, 'fetch')
  await expect(
    new Rail0Client({ baseUrl: 'http://localhost:3000' }).auth.login(`${HEX}00`, 'localhost'),
  ).rejects.toThrow('invalid private key')
  expect(spy).not.toHaveBeenCalled()
})
