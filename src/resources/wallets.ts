// GENERATED — DO NOT EDIT. Run `pnpm generate` to regenerate.
import type { HttpClient } from '../core/http.js'
import { path } from '../core/path.js'
import type {
  AddWalletTokenRequest,
  CreateWalletRequest,
  PaginatedResponse,
  UpdateWalletRequest,
  Wallet,
  WalletBalances,
  WalletTokenHolding,
  WalletWithTokens,
} from './types.js'

export interface ListWalletsParams {
  chain_id?: number
  token_symbol?: string
  active?: boolean
  /** Restrict nested token holdings to the default one. */
  default?: boolean
  /** Restrict nested token holdings to this active status (does not hide wallets). */
  token_active?: boolean
  sort?: string
  /** 1-based page number, bounded 1..1,000,000 — the gateway answers 400 outside that range. */
  page?: number
  per_page?: number
}

export interface WalletBalancesParams {
  chain_id?: number
  token_symbol?: string
}

/**
 * Wallets and their token holdings, scoped to an account. Mirrors rail0-go's
 * WalletsService. Every method is behind SIWE — a merchant manages its OWN
 * wallets here. Public, buyer-facing discovery of a merchant's accepted
 * wallets/tokens lives on PaymentMethodsResource (GET /payment_methods).
 *
 * A session is bound to the wallet it signed in with. Reads (list, get, balances)
 * are account-wide, but update, delete and the token methods act only on the
 * session's own wallet: another wallet of the same account is refused 403
 * `not_your_wallet` (an operator session is exempt). create is suspended for
 * every session (403 `wallet_add_unavailable`).
 */
export class WalletsResource {
  constructor(private readonly http: HttpClient) {}

  /** List an account's wallets, each with its token holdings nested. */
  list(
    account_id: string,
    params?: ListWalletsParams,
  ): Promise<PaginatedResponse<WalletWithTokens>> {
    return this.http.getPaginated(path`/accounts/${account_id}/wallets` + buildQuery(params))
  }

  /** Fetch a single wallet by UUID or 0x address. */
  get(account_id: string, id_or_address: string): Promise<Wallet> {
    return this.http.get(path`/accounts/${account_id}/wallets/${id_or_address}`, 'id')
  }

  /**
   * Add a wallet to the account. Requires a SIWE proof-of-ownership of the
   * address being added: pass the EIP-4361 `message` (nonce from
   * `POST /auth/nonces`) and its `signature`, produced with the added wallet's
   * own key — see CreateWalletRequest. The gateway rejects a signature that does
   * not recover to `address` (422) and an address already registered anywhere (409).
   *
   * CURRENTLY UNAVAILABLE: the gateway answers every session 403
   * `wallet_add_unavailable` until the merchant wallet-management section lands.
   */
  create(account_id: string, params: CreateWalletRequest): Promise<Wallet> {
    return this.http.post(path`/accounts/${account_id}/wallets`, params, 'id')
  }

  /**
   * Update a wallet's label or active flag. Only the wallet the session signed in
   * with: another wallet of the account is refused 403 `not_your_wallet` (an
   * operator may change any). `active: false` on the account's only active wallet
   * is refused with 422 `last_active_wallet`: login resolves the account from a
   * wallet, so an account with none could neither act nor add one back.
   *
   * `active: true` is the one write a deactivated wallet's own session may make:
   * it switches the wallet back on when its owner switched it off. A wallet an
   * operator switched off (`deactivated_by: 'operator'`, or null on an older
   * switch-off) is refused 403 `wallet_deactivated_by_operator`: only an operator
   * lifts it.
   */
  update(account_id: string, id: string, params: UpdateWalletRequest): Promise<Wallet> {
    return this.http.patch(path`/accounts/${account_id}/wallets/${id}`, params, 'id')
  }

  /**
   * Soft-delete (deactivate) a wallet — the same as `update(..., { active: false })`,
   * so the account's only active wallet is refused with 422 `last_active_wallet`, and
   * another wallet than the session's own with 403 `not_your_wallet`.
   */
  delete(account_id: string, id: string): Promise<void> {
    return this.http.delete(path`/accounts/${account_id}/wallets/${id}`, 'nothing')
  }

  /** Read a wallet's live on-chain balances (native + tokens). */
  balances(account_id: string, id: string, params?: WalletBalancesParams): Promise<WalletBalances> {
    return this.http.get(
      path`/accounts/${account_id}/wallets/${id}/balances` + buildQuery(params),
      'object',
    )
  }

  // ── Accepted tokens ────────────────────────────────────────────────
  // The (wallet, token) holdings that power the public GET /payment_methods and
  // gate payment creation: POST /payments refuses a payee/token pair the wallet
  // does not accept (422 unsupported_payment_method), so onboarding a merchant is
  // wallets.create + at least one addToken — a wallet with no holding is invisible
  // to buyers and unusable as a payee.
  //
  // `token_id` on remove/enable/disable is the TOKEN's UUID (as returned in
  // WalletTokenHolding.token), NOT an id of the holding row — the gateway looks
  // the holding up by (wallet, token). A non-UUID is a clean 404.
  //
  // A holding has no `id` of its own, so these calls only require an object back.
  //
  // Owner only, and only on the wallet the session signed in with: another wallet of
  // the same account is refused 403 `not_your_wallet`.

  /**
   * Accept a token (chain) on this wallet — an upsert on (wallet, token): a
   * previously-disabled holding is reactivated rather than duplicated. The
   * gateway answers 201 when it creates the holding and 200 when it reactivates
   * or updates one; both return the holding, so the SDK does not distinguish them.
   */
  addToken(
    account_id: string,
    id: string,
    params: AddWalletTokenRequest,
  ): Promise<WalletTokenHolding> {
    return this.http.post(path`/accounts/${account_id}/wallets/${id}/tokens`, params, 'object')
  }

  /**
   * Stop accepting a token — soft delete (204). The holding row survives with
   * active:false, so its history is kept and enableToken can bring it back.
   * 422 `default_payment_method` when the holding is the wallet's DEFAULT and the wallet
   * accepts other tokens: make another holding the default first (addToken with
   * `default: true`). The LAST active holding can be removed even as the default — the
   * wallet then accepts nothing, and the gateway clears the flag with it.
   */
  removeToken(account_id: string, id: string, token_id: string): Promise<void> {
    return this.http.delete(
      path`/accounts/${account_id}/wallets/${id}/tokens/${token_id}`,
      'nothing',
    )
  }

  /** Re-enable an EXISTING holding. 404 when the wallet has none for the token — use addToken to create one. */
  enableToken(account_id: string, id: string, token_id: string): Promise<WalletTokenHolding> {
    return this.http.patch(
      path`/accounts/${account_id}/wallets/${id}/tokens/${token_id}/enable`,
      undefined,
      'object',
    )
  }

  /**
   * Disable an EXISTING holding (same effect as removeToken, but returns the holding).
   * 404 when absent; 422 `default_payment_method` when it is the wallet's default and
   * other holdings are active (the last active one can be disabled, flag and all).
   */
  disableToken(account_id: string, id: string, token_id: string): Promise<WalletTokenHolding> {
    return this.http.patch(
      path`/accounts/${account_id}/wallets/${id}/tokens/${token_id}/disable`,
      undefined,
      'object',
    )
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
