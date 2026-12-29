/**
 * Stablecoin addresses and capabilities for supported EVM networks.
 *
 * eip3009 — transferWithAuthorization (Circle / USDC standard).
 * eip2612 — permit (ERC-20 extension).
 * bridged  — token is a bridge-wrapped variant and may not support either extension.
 */

/** Static metadata for a single stablecoin on a specific chain. */
export interface StablecoinInfo {
  /** Checksummed contract address. */
  readonly address: string
  /** Number of decimal places (typically 6 for USDC/USDT, 18 for DAI). */
  readonly decimals: number
  /** Supports `transferWithAuthorization` (EIP-3009 / Circle standard). Required by RAIL0. */
  readonly eip3009: boolean
  /** Supports `permit` (EIP-2612). Not used by RAIL0 but useful for other integrations. */
  readonly eip2612: boolean
  /** Token is a bridge-wrapped variant and may not support either auth extension. */
  readonly bridged?: boolean
}

export const stablecoins = {
  ethereum: {
    chainId: 1,
    tokens: {
      USDC: {
        address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
        decimals: 6,
        eip3009: true,
        eip2612: false,
      },
      EURC: {
        address: '0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c',
        decimals: 6,
        eip3009: true,
        eip2612: false,
      },
      PYUSD: {
        address: '0x6c3ea9036406852006290770BEdFcAbA0e23A0e8',
        decimals: 6,
        eip3009: true,
        eip2612: false,
      },
      USDT: {
        address: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
        decimals: 6,
        eip3009: false,
        eip2612: false,
      },
      DAI: {
        address: '0x6B175474E89094C44Da98b954EedeAC495271d0F',
        decimals: 18,
        eip3009: false,
        eip2612: true,
      },
    },
  },
  base: {
    chainId: 8453,
    tokens: {
      USDC: {
        address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
        decimals: 6,
        eip3009: true,
        eip2612: false,
      },
      EURC: {
        address: '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42',
        decimals: 6,
        eip3009: true,
        eip2612: false,
      },
      USDbC: {
        address: '0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA',
        decimals: 6,
        eip3009: false,
        eip2612: false,
        bridged: true,
      },
    },
  },
  polygon: {
    chainId: 137,
    tokens: {
      USDC: {
        address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
        decimals: 6,
        eip3009: true,
        eip2612: false,
      },
      'USDC.e': {
        address: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174',
        decimals: 6,
        eip3009: true,
        eip2612: false,
        bridged: true,
      },
      USDT: {
        address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F',
        decimals: 6,
        eip3009: false,
        eip2612: false,
      },
      DAI: {
        address: '0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063',
        decimals: 18,
        eip3009: false,
        eip2612: false,
      },
    },
  },
  arbitrumOne: {
    chainId: 42161,
    tokens: {
      USDC: {
        address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
        decimals: 6,
        eip3009: true,
        eip2612: false,
      },
      'USDC.e': {
        address: '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8',
        decimals: 6,
        eip3009: false,
        eip2612: false,
        bridged: true,
      },
      USDT: {
        address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9',
        decimals: 6,
        eip3009: false,
        eip2612: false,
      },
      DAI: {
        address: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1',
        decimals: 18,
        eip3009: false,
        eip2612: true,
      },
    },
  },
  optimism: {
    chainId: 10,
    tokens: {
      USDC: {
        address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85',
        decimals: 6,
        eip3009: true,
        eip2612: false,
      },
      'USDC.e': {
        address: '0x7F5c764cBc14f9669B88837ca1490cCa17c31607',
        decimals: 6,
        eip3009: false,
        eip2612: false,
        bridged: true,
      },
      USDT: {
        address: '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58',
        decimals: 6,
        eip3009: false,
        eip2612: false,
      },
      DAI: {
        address: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1',
        decimals: 18,
        eip3009: false,
        eip2612: true,
      },
    },
  },
  avalanche: {
    chainId: 43114,
    tokens: {
      USDC: {
        address: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E',
        decimals: 6,
        eip3009: true,
        eip2612: false,
      },
      'USDC.e': {
        address: '0xA7D7079b0FEaD91F3e65f86E8915Cb59c1a4C664',
        decimals: 6,
        eip3009: false,
        eip2612: false,
        bridged: true,
      },
      USDT: {
        address: '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7',
        decimals: 6,
        eip3009: false,
        eip2612: false,
      },
    },
  },
  celo: {
    chainId: 42220,
    tokens: {
      USDC: {
        address: '0xcebA9300f2b948710d2653dD7B07f33A8B32118C',
        decimals: 6,
        eip3009: true,
        eip2612: false,
      },
      cUSD: {
        address: '0x765DE816845861e75A25fCA122bb6898B8B1282a',
        decimals: 18,
        eip3009: true,
        eip2612: false,
      },
      cEUR: {
        address: '0xD8763CBa276a3738E6DE85b4b3bF5FDed6D6cA73',
        decimals: 18,
        eip3009: true,
        eip2612: false,
      },
    },
  },
  // Gas on Arc is paid in USDC too: the native unit is the same USDC with 18 decimals.
  arc: {
    chainId: 5042,
    tokens: {
      USDC: {
        address: '0x3600000000000000000000000000000000000000',
        decimals: 6,
        eip3009: true,
        eip2612: true,
      },
      EURC: {
        address: '0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1',
        decimals: 6,
        eip3009: true,
        eip2612: true,
      },
    },
  },
  // ── Testnets ─────────────────────────────────────────────────────────────
  // Every address below was read off its own chain, and each token list is the
  // immutable acceptedTokens() allowlist of the RAIL0 deployment there — which is
  // what a payment on that chain can actually use.
  'arc-testnet': {
    chainId: 5042002,
    tokens: {
      USDC: {
        address: '0x3600000000000000000000000000000000000000',
        decimals: 6,
        eip3009: true,
        eip2612: true,
      },
      EURC: {
        address: '0x89B50855Aa3bE2F677cD6303Cec089B5F319D72a',
        decimals: 6,
        eip3009: true,
        eip2612: true,
      },
    },
  },
  // Celo Sepolia is 11142220. rail0-go filed this chain under 44787 — that is
  // ALFAJORES, a different and now-retired network — with a USDC address that has no
  // code on this chain. Corrected there in the same round; do not "restore" it.
  'celo-sepolia': {
    chainId: 11142220,
    tokens: {
      USDC: {
        address: '0x01C5C0122039549AD1493B8220cABEdD739BC44E',
        decimals: 6,
        eip3009: true,
        eip2612: true,
      },
      'USD₮': {
        address: '0xd077A400968890Eacc75cdc901F0356c943e4fDb',
        decimals: 6,
        eip3009: true,
        eip2612: true,
      },
    },
  },
  // PYUSD is the first non-Circle token served, and the reason this chain is served
  // at all — it is issued nowhere else.
  //
  // Signing against PYUSD directly: its EIP-712 domain name is 'PayPal USD', not the
  // symbol, and its version is '1', which version() does not expose (it reverts).
  // Through a RAIL0 payment this never bites, because the domain arrives in the
  // gateway's signing_payload; building it by hand from the symbol produces a
  // signature the token rejects.
  'ethereum-sepolia': {
    chainId: 11155111,
    tokens: {
      USDC: {
        address: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
        decimals: 6,
        eip3009: true,
        eip2612: true,
      },
      PYUSD: {
        address: '0xCaC524BcA292aaade2DF8A05cC58F0a65B1B3bB9',
        decimals: 6,
        eip3009: true,
        eip2612: true,
      },
    },
  },
} as const satisfies Record<string, { chainId: number; tokens: Record<string, StablecoinInfo> }>

export type StablecoinChain = keyof typeof stablecoins
export type StablecoinSymbol<C extends StablecoinChain> = keyof (typeof stablecoins)[C]['tokens'] &
  string

/** Returns the registry entry for a chain, or `undefined` if the chain is unknown. */
export function chainInfo(
  chain: string,
): { chainId: number; tokens: Record<string, StablecoinInfo> } | undefined {
  return (
    stablecoins as Record<string, { chainId: number; tokens: Record<string, StablecoinInfo> }>
  )[chain]
}

/** Returns all tokens on a chain that support EIP-3009 (transferWithAuthorization). */
export function eip3009Tokens(
  chain: StablecoinChain,
): Array<{ symbol: string; address: string; decimals: number }> {
  return (Object.entries(stablecoins[chain].tokens) as Array<[string, StablecoinInfo]>)
    .filter(([, t]) => t.eip3009)
    .map(([symbol, t]) => ({ symbol, address: t.address, decimals: t.decimals }))
}

/** Returns all tokens on a chain that support EIP-2612 (permit). */
export function eip2612Tokens(
  chain: StablecoinChain,
): Array<{ symbol: string; address: string; decimals: number }> {
  return (Object.entries(stablecoins[chain].tokens) as Array<[string, StablecoinInfo]>)
    .filter(([, t]) => t.eip2612)
    .map(([symbol, t]) => ({ symbol, address: t.address, decimals: t.decimals }))
}
