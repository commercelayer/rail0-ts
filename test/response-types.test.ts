import { describe, expectTypeOf, it } from 'vitest'
import type { AssetBalance, BalancePayout, components, EventCallback } from '../src/index.js'

type Schemas = components['schemas']

// Checked by `pnpm typecheck`: these two are written by hand, and had fallen behind the spec.
describe('hand-written types have every field of the spec', () => {
  it('EventCallback', () => {
    expectTypeOf<keyof EventCallback>().toEqualTypeOf<keyof Schemas['EventCallback']>()
    expectTypeOf<EventCallback['payment_id']>().toEqualTypeOf<string | null | undefined>()
  })

  it('AssetBalance', () => {
    expectTypeOf<keyof AssetBalance>().toEqualTypeOf<keyof Schemas['AssetBalance']>()
    expectTypeOf<BalancePayout>().toEqualTypeOf<Schemas['BalancePayout']>()
  })
})
