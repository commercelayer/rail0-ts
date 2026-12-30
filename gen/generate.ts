/**
 * Code generation pipeline for the RAIL0 TypeScript SDK.
 *
 * Run with: pnpm generate
 *
 * Steps:
 *   1. Read the OpenAPI schema from the rail0-gateway repo
 *   2. Generate raw TypeScript types via openapi-typescript → src/api.ts
 *   3. Emit src/resources/types.ts — public SDK types (gateway vocabulary)
 *   4. Emit src/resources/{payments,wallets,webhooks,payout_destinations,payouts,chains,tokens,health}.ts
 *   5. Emit src/dispute-reasons.ts — the dispute-reason dictionary as build-time
 *      constants, read from the x-enum-descriptions / x-enum-bytes32 arrays of the
 *      DisputeOpenReason / DisputeCloseReason / DisputeSystemCloseReason schemas
 *
 * The type vocabulary mirrors the gateway OpenAPI schemas (Payment, PaymentDetail,
 * Transaction, Dispute, Wallet, WalletWithTokens, WalletBalances, Webhook,
 * EventCallback, Health, …), keeping the SDK aligned with rail0-go. The signing
 * types (EIP712Domain / EIP3009Message / PaymentConfig / SigningPayload) are not
 * named in the spec, so they are hand-authored here (as in rail0-go).
 *
 * Schema source (in priority order):
 *   1. RAIL0_SCHEMA_URL env var — remote URL
 *   2. RAIL0_SCHEMA_PATH env var — absolute path to a local openapi.json
 *   3. Default: ../rail0-gateway/docs/openapi.json (sibling repo, the live API)
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import openapiTS, { astToString } from 'openapi-typescript'

const genDir = dirname(fileURLToPath(import.meta.url))
const root = resolve(genDir, '..')

const GENERATED_FILE = resolve(root, 'src/api.ts')
const RESOURCES_DIR = resolve(root, 'src/resources')

const FILE_HEADER = '// GENERATED — DO NOT EDIT. Run `pnpm generate` to regenerate.'

function schemaSource(): URL {
  if (process.env.RAIL0_SCHEMA_URL) return new URL(process.env.RAIL0_SCHEMA_URL)
  const localPath =
    process.env.RAIL0_SCHEMA_PATH ?? resolve(root, '..', 'rail0-gateway', 'docs', 'openapi.json')
  return new URL(`file://${localPath}`)
}

// ---------------------------------------------------------------------------
// Step 1 — openapi-typescript → src/api.ts
// ---------------------------------------------------------------------------

async function generateApiTypes(): Promise<void> {
  const url = schemaSource()
  console.log(`Reading schema: ${url}`)
  const ast = await openapiTS(url)
  await mkdir(resolve(root, 'src'), { recursive: true })
  await writeFile(GENERATED_FILE, astToString(ast), 'utf-8')
  console.log(`Generated: ${GENERATED_FILE}`)
}

// ---------------------------------------------------------------------------
// Step 2 — src/resources/types.ts (hand-authored, gateway vocabulary)
// ---------------------------------------------------------------------------

const TYPES = `${FILE_HEADER}

// Raw generated types for advanced use.
import type { components } from '../api.js'
export type { components, operations } from '../api.js'

// ── Primitive aliases ────────────────────────────────────────────────
/** Checksummed or lowercase Ethereum address (42 chars, 0x-prefixed). */
export type Address = string
/** 32-byte value, hex-encoded (66 chars, 0x-prefixed). */
export type Bytes32 = string
/** Unsigned 256-bit integer serialised as a decimal string. */
export type Uint256String = string

// ── Enums ────────────────────────────────────────────────────────────
export type PaymentMode = 'authorize' | 'charge'
export type PaymentStatus =
  | 'unsigned'
  | 'signed'
  | 'authorized'
  | 'charged'
  | 'captured'
  | 'partially_captured'
  | 'voided'
  | 'released'
  | 'refunded'
  | 'partially_refunded'
  /**
   * A never-captured authorization whose window lapsed, marked by the gateway's Janitor
   * and announced by the payments.expired topic.
   *
   * NOT terminal, and that is the part worth knowing: the escrow is still on-chain, so
   * release still works from here (and closes the payment as \`released\`). Treating this
   * as closed leaves the buyer's funds where they are.
   */
  | 'expired'
/**
 * The six fund operations that have prepare/submit endpoints — the values that
 * can appear in a \`/payments/:id/:operation\` path, and the argument type of
 * prepare/submit/submitByHash.
 *
 * DELIBERATELY NARROWER than what a transaction ROW can hold: see
 * \`StoredTransactionOperation\` for that. The two are genuinely different
 * questions — which endpoints exist, versus which values the stored column can
 * carry — and conflating them is what produced the bug below.
 */
export type TransactionOperation = 'authorize' | 'charge' | 'capture' | 'void' | 'release' | 'refund'
/**
 * Every operation a transaction ROW can carry: the six above plus \`dispute\` and
 * \`close_dispute\`, which have their own payer-only routes rather than living
 * under the generic namespace but mint rows like any other operation.
 *
 * This is the type to compare a row's \`operation\` against, and the type of the
 * \`operation\` filter on \`payments.transactions()\`. It used to be missing, so
 * \`tx.operation === 'dispute'\` was a TS2367 "comparison appears unintentional"
 * for a value that genuinely arrives at runtime, and the row was reachable only
 * through a cast — the gateway spec's \`Transaction.operation\` enum listed only
 * six (commercelayer/rail0-gateway#177, fixed).
 */
export type StoredTransactionOperation =
  NonNullable<components['schemas']['Transaction']['operation']>
export type TransactionStatus = 'pending' | 'submitting' | 'submitted' | 'confirmed' | 'failed'
export type DisputeStatus = 'open' | 'closed'
/**
 * The dispute-reason dictionary codes (rail0-gateway#381). On-chain a reason is a
 * bytes32, keccak256("rail0.dispute.<code>"); the descriptions and bytes32 values
 * for each code ship as build-time constants in \`dispute-reasons.ts\`
 * (DISPUTE_OPEN_REASONS, DISPUTE_CLOSE_REASONS, DISPUTE_SYSTEM_CLOSE_REASONS).
 */
export type DisputeOpenReason = components['schemas']['DisputeOpenReason']
export type DisputeCloseReason = components['schemas']['DisputeCloseReason']
/** Recorded by the protocol itself (a full refund auto-closing a dispute) — never sent. */
export type DisputeSystemCloseReason = components['schemas']['DisputeSystemCloseReason']
export type CircuitState = 'closed' | 'open'
/**
 * A delivery either arrived or did not. There is no 'pending': the row is written after
 * the attempt, and the gateway's CHECK constraint allows exactly these two — so typing a
 * third value invited a filter that can only ever return nothing.
 */
export type EventCallbackStatus = 'delivered' | 'failed'
export type HealthStatus = 'ok' | 'degraded'
/**
 * Webhook event topics. Mirrors the gateway's WebhookTopic enum.
 *
 * \`payments.authorization_expiring\` is the advance notice of \`payments.expired\`: sent
 * ONCE per payment, \`AUTHORIZATION_EXPIRING_NOTICE\` seconds (gateway default 86400, 24h)
 * before \`authorization_expiry\`, while the payment is still capturable with a
 * \`capturable_amount\` above zero. Time left is \`payment.authorization_expiry\` minus the
 * event's \`emitted_at\`; capture before then, or the escrow can only go back via release.
 *
 * The payout topics carry the same envelope (\`id\`, \`emitted_at\`, \`topic\`) with the
 * subject under its own key instead of \`payment\`/\`transaction\`: \`payouts.confirmed\` and
 * \`payouts.failed\` POST \`{ id, emitted_at, topic, payout }\` (a \`Payout\`, its failure
 * reason in \`error_code\`), and \`payout_destinations.verified\` POSTs
 * \`{ id, emitted_at, topic, payout_destination }\` (a \`PayoutDestination\`). A payout failed
 * \`submission_timeout\` or \`dropped\` can be revived by a late hash, so a \`payouts.failed\`
 * with one of those two codes may be followed by \`payouts.confirmed\` for the same payout.
 */
export type WebhookTopic =
  | 'payments.created'
  | 'payments.signed'
  | 'payments.authorized'
  | 'payments.charged'
  | 'payments.captured'
  | 'payments.voided'
  | 'payments.released'
  | 'payments.refunded'
  | 'payments.authorization_expiring'
  | 'payments.expired'
  | 'payments.failed'
  | 'payments.disputed'
  | 'payments.dispute_closed'
  | 'payouts.confirmed'
  | 'payouts.failed'
  | 'payout_destinations.verified'
/**
 * The topics an account can be EMAILED about (Account.email_notifications): a subset of
 * WebhookTopic — the events of every payment's normal flow (created, signed, authorized,
 * charged, captured, voided, released, refunded) are never emailed.
 */
export type EmailNotificationTopic = NonNullable<
  components['schemas']['Account']['email_notifications']
>[number]
/**
 * Why a payee refunds a payment: \`reason\` on refundPrepare, read back as the refund
 * transaction's \`refund_reason\`. Off-chain, so a plain code (not a bytes32 like a
 * dispute's reason). Codes are additive: show an unknown one as it is.
 */
export type RefundReason = components['schemas']['RefundReason']
/**
 * \`unverified\` (born so; may receive the proof amount at most), \`verified\` (the merchant
 * attested the venue credited the proof), \`disabled\` (switched off; \`active: true\`
 * restores the verification it had).
 */
export type PayoutDestinationStatus = 'unverified' | 'verified' | 'disabled'
/** \`proof\`: the small transfer that verifies a destination. \`payout\`: a cash-out. */
export type PayoutPurpose = 'proof' | 'payout'
/**
 * \`pending\` (prepared; may already be signed — see \`Payout.signed\`), \`submitted\`
 * (broadcast or reported by hash), \`confirmed\` (the receipt carries this exact ERC-20
 * Transfer), \`failed\` (\`error_code\` says why).
 */
export type PayoutStatus = 'pending' | 'submitted' | 'confirmed' | 'failed'
/** What a payout audit event records, e.g. \`destination.min_amount_changed\`, \`payout.signed\`. */
export type PayoutEventAction = NonNullable<components['schemas']['PayoutEvent']['action']>

// ── Signing types (not named in the spec; hand-authored, as in rail0-go) ──
export interface EIP712Domain {
  name: string
  version: string
  chainId: number
  verifyingContract: Address
}
export interface EIP3009Message {
  from: Address
  to: Address
  value: Uint256String
  validAfter: Uint256String
  validBefore: Uint256String
  nonce: Bytes32
}
/** Immutable payment configuration returned inside a payment record. */
export interface PaymentConfig {
  payer: Address
  payee: Address
  token: Address
  amount: Uint256String
  authorization_expiry: number
  refund_expiry: number
}
/** EIP-712 typed-data payload to pass to eth_signTypedData_v4 (or the SDK signer). */
export interface SigningPayload {
  domain: EIP712Domain
  types: Record<string, unknown>
  primaryType: string
  message: EIP3009Message
}

// ── Request bodies ───────────────────────────────────────────────────
export interface CreatePaymentRequest {
  chain_id: number
  mode: PaymentMode
  /** Human decimal amount (e.g. "10.50") — the gateway converts to token base units. */
  amount: string
  token: Address
  payer: Address
  payee: Address
  description?: string
  metadata?: Record<string, unknown>
  /**
   * This payment's identifier in the merchant's own system (e.g. an order, invoice or cart
   * id there), at most 128 characters. Not unique. Both parties read it; it is carried in
   * webhooks, filterable with \`list({ reference })\`, and an idempotency term.
   */
  reference?: string
  /** The system the reference comes from: a lowercase slug (a-z, 0-9, . _ -), e.g. \`commercelayer\`. Needs a reference. */
  reference_origin?: string
}
/**
 * Body of PATCH /payments/:id. At least one field (400 otherwise); \`null\` (or \`""\`) clears
 * one. Off-chain only: nothing here is signed, so no money moves.
 *
 * - \`description\`: either party, at most 255 characters.
 * - \`merchant_note\`: the PAYEE's internal note, at most 2000 characters — never shown to
 *   the payer, not in webhooks (403 \`not_the_payee\` for the payer).
 * - \`reference\` / \`reference_origin\`: the payee corrects the payment's identifier in its
 *   own system (403 \`not_the_payee\` for the payer); clearing the reference clears its origin.
 */
export interface UpdatePaymentRequest {
  description?: string | null
  merchant_note?: string | null
  reference?: string | null
  reference_origin?: string | null
}
export interface PayerSignatureRequest {
  signature: string
}
export interface SubmitTransactionRequest {
  signed_transaction: string
}
/** Body for the submit-by-hash endpoints (MetaMask reports the broadcast tx hash). */
export interface SubmitByHashRequest {
  transaction_hash: string
}
/** Body for the generic prepare endpoints. amount → capture/refund (human decimal, e.g. "10.50"); signature → refund phase-2; from → release; reason/note → refund. */
export interface PrepareRequest {
  amount?: string
  signature?: string
  from?: Address
  /**
   * Refund only, optional: why the refund is made (a RefundReason). Anything else is 422
   * \`unknown_refund_reason\`. Off-chain and not signed; validated on both phases but
   * STORED by phase 2 (the call that carries \`signature\`) — send it there. Ignored by the
   * other operations.
   */
  reason?: RefundReason
  /**
   * Refund only, optional: a short note to the payer, read back as the transaction's
   * \`refund_note\` (422 \`invalid_refund_note\` over 255 characters). Stored by phase 2.
   */
  note?: string
}
/**
 * Adding a wallet requires a SIWE proof-of-ownership of \`address\`: obtain a
 * single-use nonce from \`POST /auth/nonces\`, build an EIP-4361 message carrying
 * that nonce whose \`address\` is the wallet being added, and sign it with THAT
 * wallet's private key. The gateway verifies the signature recovers to
 * \`address\` (422 otherwise), consumes the nonce, and enforces global address
 * uniqueness (409 if already registered anywhere). The proven address need not
 * equal the session address — a merchant may control several payee wallets.
 *
 * \`message\`/\`signature\` are required: adding a wallet is the owner's alone, and
 * an admin cannot add one to another account (the proof is exactly what an operator
 * cannot produce).
 *
 * CURRENTLY UNAVAILABLE: the gateway answers every session 403
 * \`wallet_add_unavailable\` until the merchant wallet-management section lands; the
 * request shape stays because that section reuses it.
 */
export interface CreateWalletRequest {
  address: string
  /** EIP-4361 SIWE message text signed by the address being added (carries the nonce from POST /auth/nonces). */
  message: string
  /** Signature over the SIWE message (0x…), proving control of the address's private key. */
  signature: string
  label?: string
}
/**
 * Body for \`accounts.update\`. Every field optional, AT LEAST ONE required — an empty PATCH
 * is a caller bug and the gateway answers 400. name and email are unique across accounts: a
 * value another account already holds is a 409. The account's \`active\` flag is deliberately
 * absent: it is the operator's field (admin-only), not something an owner can set.
 */
export interface UpdateAccountRequest {
  name?: string
  /** Contact email — where the merchant's operational notifications go. */
  email?: string
  /**
   * Fee setting of the account's own transactions: false switches them to the chain's
   * minimum tip, true back to the suggested priority fee. Owner or admin.
   */
  priority_tip?: boolean
  /**
   * The account's own authorization (capture) window for its NEW payments, in seconds;
   * null puts it back on the gateway default. Within \`payment_windows.authorization_ttl\`'s
   * min/max. Owner or admin; existing payments keep their signed deadlines.
   */
  authorization_ttl?: number | null
  /**
   * The account's own refund and dispute window for its NEW payments, in seconds; null
   * puts it back on the gateway default. At most \`payment_windows.refund_ttl.max\`, and
   * the effective pair must keep \`refund_ttl - authorization_ttl >= min_refund_window\`
   * (422 \`invalid_payment_windows\` otherwise).
   */
  refund_ttl?: number | null
  /**
   * The events emailed to the account's contact address, as topics: \`[]\` means no mail,
   * null puts the account back on the default set (\`email_notification_options.default\`).
   * A topic outside \`email_notification_options.available\` is 422
   * \`invalid_email_notifications\`. Owner or admin.
   */
  email_notifications?: EmailNotificationTopic[] | null
}
export interface UpdateWalletRequest {
  label?: string
  active?: boolean
}
/**
 * Body for accepting a token (chain) on a wallet. The pair must resolve to an
 * ACTIVE token in the gateway's catalog (422 \`unknown_chain\` / \`unknown_token\`
 * otherwise) — a retired token is still readable but can never be advertised.
 */
export interface AddWalletTokenRequest {
  chain_id: number
  /** Token contract address (0x, 40 hex) on \`chain_id\`. */
  token: Address
  /** Make this the wallet's default token. At most one default per wallet — setting it clears the others. */
  default?: boolean
}
export interface CreateWebhookRequest {
  name: string
  callback_url: string
  /**
   * One subscription, several events. Two subscriptions for the same
   * \`callback_url\` must not overlap: the gateway answers 409 and names the topic
   * that collided, because delivering one event twice under two different secrets
   * is indistinguishable from a duplicate at the receiving end.
   */
  topics: WebhookTopic[]
}
export interface UpdateWebhookRequest {
  name?: string
  callback_url?: string
  /** REPLACES the set — so this is also how a topic is removed. The secret is untouched. */
  topics?: WebhookTopic[]
}
/**
 * What a webhook's callback did with a test event (\`webhooks.test(id)\`): \`delivered\` is
 * the verdict (a 2xx); \`response_code\` / \`response_message\` are the endpoint's answer, and
 * \`error_reason\` says why there was none (a refused address, TLS, a timeout).
 */
export interface WebhookTestResult {
  delivered: boolean
  response_code: string | null
  response_message: string | null
  error_reason: string | null
  duration_ms: number
}
/**
 * Body of POST /payout_destinations: a deposit address at a venue, for the session's own
 * wallet, bound to ONE chain and ONE token, under a REQUIRED \`label\` unique per account.
 *
 * \`confirm_details\` is REQUIRED and typed as the literal \`true\`: it records the merchant's
 * statement of the \`details_v1\` text (\`PAYOUT_DETAILS_CONFIRMATION.text\`) — "I have checked
 * the address, network, token and minimum deposit on the venue's deposit page and confirm
 * they are correct. Funds sent to a wrong address or network, or below the venue's
 * minimum, may be permanently lost and cannot be recovered by rail0." The SDK never sends
 * it for you: set it only once the merchant has made that check (422
 * \`confirmation_required\` otherwise).
 *
 * The minimum is a required, explicit answer too, never defaulted: EXACTLY ONE of
 * \`min_amount\` (the venue's figure, base units) or \`no_minimum: true\` (the venue has none).
 * The type refuses neither and both; the gateway answers 422 \`minimum_required\` (neither,
 * or a blank figure) and \`minimum_conflict\` (both). A minimum nobody looked up is how a
 * deposit gets lost.
 */
export type CreatePayoutDestinationRequest = {
  /** The wallet (uuid or address) that will sign transfers to it; must be the session's own. */
  wallet_id: string
  /** The chain the deposit address was issued for. */
  chain_id: number
  /** The token's address on that chain. */
  token: Address
  /** The deposit address, generated at the venue WITH THE NETWORK SET TO THIS CHAIN. */
  address: Address
  /**
   * REQUIRED name for the destination (e.g. "Kraken"), unique per account: the gateway
   * trims it, refuses a blank one (422 \`label_required\`; checked locally before the
   * request) and one another live destination of the account already has, case-insensitive
   * (409 \`payout_destination_label_taken\`). Deleting a destination frees its label.
   */
  label: string
  /** The merchant's confirmation of the \`details_v1\` text — see above. */
  confirm_details: true
} & (
  | {
      /**
       * The venue's deposit minimum in base units, from its deposit page (digits only,
       * below 2^120; 422 \`invalid_amount\` otherwise; never blank). \`"0"\` is a figure like
       * any other. A payout below it is refused (\`payout_below_minimum\`) and the proof is
       * raised to it.
       */
      min_amount: Uint256String
      no_minimum?: undefined
    }
  | {
      /** The merchant states the venue has no minimum deposit. */
      no_minimum: true
      min_amount?: undefined
    }
)
/** The fields of a destination PATCH other than the minimum. */
export interface PayoutDestinationEdits {
  /**
   * Renames the destination: never blank (422 \`label_required\`; checked locally) and
   * unique per account, case-insensitive (409 \`payout_destination_label_taken\`).
   */
  label?: string
  /**
   * \`false\` disables the destination (any wallet of the account may); \`true\` re-enables
   * it, restoring the verification it had (only the destination's own wallet).
   */
  active?: boolean
}
/**
 * Body of PATCH /payout_destinations/:id.
 *
 * The minimum: \`min_amount\` sets a figure (and clears \`no_minimum\`); \`no_minimum: true\`
 * removes it (\`min_amount\` becomes null). Never both (422 \`minimum_conflict\`), and never a
 * blank \`min_amount\` (refused locally; 422 \`minimum_required\` from the gateway). A request
 * that CHANGES either needs \`confirm_details: true\` — the merchant's statement of the
 * \`details_v1\` text (see \`CreatePayoutDestinationRequest\`); otherwise 422
 * \`confirmation_required\` and nothing is written. The type asks for it whenever either is
 * present: the gateway itself waives it for a re-send of the same value. Raising the
 * minimum above the amount of the latest proof takes the verification away (\`status\` back
 * to \`unverified\`).
 */
export type UpdatePayoutDestinationRequest =
  | (PayoutDestinationEdits & {
      min_amount?: undefined
      no_minimum?: undefined
      confirm_details?: boolean
    })
  | (PayoutDestinationEdits & {
      min_amount: Uint256String
      no_minimum?: undefined
      confirm_details: true
    })
  | (PayoutDestinationEdits & { no_minimum: true; min_amount?: undefined; confirm_details: true })
/**
 * Body of POST /payouts/prepare. A \`proof\` sends the gateway's proof amount
 * (\`PAYOUT_PROOF_AMOUNT\`, 1 token unit by default), raised to the destination's
 * \`min_amount\` when that is higher; a \`payout\` sends \`amount\` — a human decimal
 * (\`"25.50"\`) or \`"all"\` (the wallet's balance minus the reserves kept back).
 *
 * The reserves are decided here, per payout (see \`payoutDestinations.reserves\`): both are
 * kept by default. \`keep_refund_reserve: false\` moves the refundable balance of payments
 * still inside their refund window too — a refund after this payout may then fail for lack
 * of funds; \`keep_gas_reserve: false\` moves the gas kept for the refunds and captures the
 * wallet still owes (native-gas chains only). A proof takes neither.
 */
export type PreparePayoutRequest =
  | { destination_id: string; purpose: 'proof' }
  | {
      destination_id: string
      purpose?: 'payout'
      amount: string
      /** Defaults to \`true\`. \`false\`: do not keep back the refund reserve. */
      keep_refund_reserve?: boolean
      /** Defaults to \`true\`. \`false\`: do not keep back the gas reserve. */
      keep_gas_reserve?: boolean
    }

// ── Domain models (gateway vocabulary) ───────────────────────────────
/** Condensed payment record (GET /payments list item). */
// Fields always present on a fetched payment are required for ergonomics
// (the gateway serialises them on every read); bookkeeping/nullable fields stay optional.
export interface Payment {
  id?: string
  contract_id?: string
  /**
   * EVM chain id of the payment's deployment. On list rows too, not only on
   * \`PaymentDetail\`: \`amount\` is in base units and the token's \`decimals\` resolve from
   * \`token\` together with its chain, so a lister without it cannot render an amount.
   */
  chain_id: number
  rail0_id: Bytes32
  status: PaymentStatus
  mode: PaymentMode
  amount: Uint256String
  capturable_amount?: Uint256String
  refundable_amount?: Uint256String
  /**
   * True inside the window after a PARTIAL capture where neither void nor release can
   * return the buyer's remaining escrow — the answer to "why did both just refuse?".
   */
  escrow_stranded?: boolean
  /** When that window ends, ISO-8601; null when the payment is not in it. */
  escrow_returnable_at?: string | null
  config_hash?: Bytes32
  payer: Address
  payee: Address
  token: Address
  /**
   * Decimals of \`token\`: divide \`amount\`, \`capturable_amount\` and \`refundable_amount\`
   * (base units) by 10^decimals to render them — no \`tokens.list()\` join on \`token\` +
   * \`chain_id\` needed. Resolved by the gateway from its catalogue, retired tokens and
   * archived contract versions included. Null only when the gateway cannot resolve the
   * token; fall back to \`tokens.list()\` then. Optional so a payment built by hand (a
   * fixture, an older gateway) still type-checks.
   */
  decimals?: number | null
  authorization_expiry: number
  refund_expiry: number
  disputed?: boolean
  /**
   * True while one of the payment's transactions is on its way to the chain: status
   * \`submitting\`, \`submitted\`, or \`pending\` holding its signed transaction (\`redrivable\`).
   * A pending row still awaiting its signature does not count, nor do confirmed/failed.
   * While true the balances are about to move: disable further actions on the payment and
   * keep polling until it turns false. Carried by list rows too, which embed no transactions.
   */
  in_flight?: boolean
  last_error_code?: string | null
  last_error_message?: string | null
  description?: string | null
  metadata?: Record<string, unknown> | null
  /** This payment's identifier in the merchant's own system; set at create, correctable by the payee. */
  reference?: string | null
  /** The system the reference comes from, a lowercase slug (e.g. \`commercelayer\`). */
  reference_origin?: string | null
  /**
   * The payee's internal note. Present only when the session is the payment's PAYEE (and on
   * the operator's full view): a payer's read never carries the key.
   */
  merchant_note?: string | null
  signed_at?: string | null
  created_at: string
  updated_at?: string
}
/** Single-payment view: adds the deployment address, embedded transactions, and (when unsigned) the signing payload. \`chain_id\` comes from \`Payment\`. */
export interface PaymentDetail extends Payment {
  rail0_contract?: Address
  transactions?: Transaction[]
  signing_payload?: SigningPayload | null
}
export interface Transaction {
  id: string
  payment_id?: string
  /**
   * The RECORD vocabulary, not the endpoint one: a dispute/close_dispute row comes
   * back from \`payments.transactions()\` like any other. Typed as
   * TransactionOperation, \`tx.operation === 'dispute'\` was a TS2367 error for a
   * value that arrives at runtime.
   */
  operation: StoredTransactionOperation
  status: TransactionStatus
  unsigned_transaction?: string | null
  transaction_hash?: string | null
  /** The address that SIGNED the submitted transaction, recovered from the signature by the
   *  gateway at submit — a fact, not a claim. Null where the gateway held no signature to
   *  recover from (a report-by-hash submit, where the wallet broadcast it itself) or where
   *  nothing has been submitted yet. It is what makes a \`release\` attributable: that
   *  operation is payer-OR-payee, so whose gas it is depends on who signed. */
  sender?: Address | null
  amount?: Uint256String | null
  block_number?: number | null
  /**
   * Whether this transaction's broadcast can be re-enqueued with payments.redrive(): it is
   * "pending" AND the gateway holds its signed bytes — a send that was prepared and signed
   * but never reached the chain. False on a "pending" row with no signature, where the next
   * step is submitting one. The same predicate the redrive route guards on.
   */
  redrivable?: boolean
  /**
   * The decoded failure, null unless status is "failed" — the same code/title/detail triple
   * as an API error body. "error_code" is the machine code (a RAIL0 custom error in
   * snake_case such as "not_payee", a token-level one such as "insufficient_token_balance",
   * or "revert" when the selector is unknown); "error_title" its short label;
   * "error_detail" the sentence to show.
   */
  error_code?: string | null
  error_title?: string | null
  error_detail?: string | null
  /**
   * @deprecated The gateway no longer sends it: read "error_detail" (and "error_title").
   * Kept, always absent, so code still reading it compiles — and gets "undefined", which is
   * what it has been getting since the gateway trimmed the error shape.
   */
  error_message?: string | null
  /** On-chain gas/receipt data, mirrored from the indexer on confirm; null until confirmed. */
  gas_used?: Uint256String | null
  gas_limit?: Uint256String | null
  effective_gas_price?: Uint256String | null
  base_fee_per_gas?: Uint256String | null
  /** Derived (gas_used * effective_gas_price); null until confirmed. */
  gas_cost?: Uint256String | null
  /** Present for refund prepare phase-1: the EIP-3009 payload for the payee to sign. */
  signing_payload?: SigningPayload | null
  /**
   * Refund only: why the payee refunded (the \`reason\` sent on phase 2 of refundPrepare).
   * Off-chain and visible to both parties; null on every other operation and on a refund
   * that gave none.
   */
  refund_reason?: RefundReason | null
  /** The English description of \`refund_reason\` (e.g. "Goods returned"); null when there is none. */
  refund_reason_description?: string | null
  /** Refund only: the payee's short note to the payer; null when none was given. */
  refund_note?: string | null
  pending_at?: string | null
  submitted_at?: string | null
  confirmed_at?: string | null
  created_at?: string
  updated_at?: string
}
export interface Dispute {
  id?: string
  payment_id?: string
  status?: DisputeStatus
  /** On-chain bytes32 open reason, verbatim — the all-zero word when no reason was given; kept even when outside the dictionary. */
  reason?: string
  /** The DisputeOpenReason \`reason\` reads as; null when no reason was given (zero) or the bytes32 is not in the dictionary. */
  reason_code?: DisputeOpenReason | null
  /** English description of \`reason_code\`; "No reason given" for the zero bytes32, "Unrecognised reason" for a non-zero bytes32 outside the dictionary. */
  reason_description?: string
  opened_block?: number | null
  opened_at?: string
  closed_by?: 'payer' | 'payee' | null
  /** On-chain bytes32 close reason; the all-zero word when closed with no reason; null while the dispute is open. */
  close_reason?: string | null
  /**
   * The code \`close_reason\` reads as — a DisputeCloseReason, or the system \`full_refund\`
   * when a full refund auto-closed the dispute. Null while open, or outside the dictionary.
   */
  close_reason_code?: DisputeCloseReason | DisputeSystemCloseReason | null
  /** English description of \`close_reason_code\`; "No reason given" for the zero bytes32, "Unrecognised reason" for a non-zero bytes32 outside the dictionary; null while open. */
  close_reason_description?: string | null
  closed_block?: number | null
  closed_at?: string | null
  /** Parent payment (public-safe view), embedded by the account-level GET /disputes list. */
  payment?: Payment
}
/** A merchant account profile (GET/PATCH /accounts/:id). Email is included because those
 *  routes answer only the account's own holder — or an active admin operating it. */
export interface Account {
  id: string
  name: string
  email: string
  /**
   * The fee setting of the account's OWN transactions (authorize, capture, void, release,
   * refund): true (the default) tips the network's suggested priority fee, false uses the
   * chain's minimum tip — 0 on most chains, 25 gwei on Polygon PoS/Amoy. The buyer's
   * dispute/close_dispute never read it.
   */
  priority_tip: boolean
  /**
   * Seconds an authorization of the account's new payments stays capturable: the
   * account's own window, or the gateway default. Optional only for an older gateway.
   */
  authorization_ttl?: number
  /** Seconds the account's new payments stay refundable and disputable: its own, or the default. */
  refund_ttl?: number
  /** Whether each window is the account's own, the defaults, and the bounds a new value must fit. */
  payment_windows?: PaymentWindows
  /**
   * The events the account is emailed about at its contact address: its own choice, or the
   * default set when it never chose. An empty array means no mail. Optional only for an
   * older gateway.
   */
  email_notifications?: EmailNotificationTopic[]
  /** Whether the set is the account's own, the default set, and every topic that can be emailed. */
  email_notification_options?: EmailNotificationOptions
  created_at?: string
  updated_at?: string
}
/** How an account's email notifications are set (Account.email_notification_options). */
export interface EmailNotificationOptions {
  /** True when the account chose its own set; false while it is on the default. */
  custom: boolean
  default: EmailNotificationTopic[]
  available: EmailNotificationTopic[]
}
/**
 * How an account's payment windows are set (Account.payment_windows): per window, whether
 * it is the account's own (\`custom\`) or the gateway default, the default, and the bounds.
 * The refund window has no floor of its own: the pair must keep
 * \`refund_ttl - authorization_ttl >= min_refund_window\` (the contract's one-day gap).
 */
export interface PaymentWindows {
  authorization_ttl: { custom: boolean; default: number; min: number; max: number }
  refund_ttl: { custom: boolean; default: number; max: number }
  min_refund_window: number
}
/**
 * A wallet as the merchant-facing routes return it — the gateway's Restricted view, an
 * explicit allow-list of these five fields. It never carries \`account_id\` or the
 * bookkeeping timestamps; they were typed here once and could only ever read undefined.
 */
export interface Wallet {
  id?: string
  address?: string
  label?: string | null
  active?: boolean
  /**
   * Who switched the wallet off: \`owner\` (a session signed in with this wallet) or
   * \`operator\` (an operator session). Null while active, and on a switch-off that
   * predates the record, which the gateway reads as the operator's. It says who may
   * switch the wallet back on: the owner's own session lifts an \`owner\` switch-off,
   * while an \`operator\` one is refused to it with 403 \`wallet_deactivated_by_operator\`.
   */
  deactivated_by?: 'owner' | 'operator' | null
}
export interface WalletTokenHolding {
  /**
   * The token's UUID — the handle for wallets.enableToken/disableToken
   * (PATCH/DELETE …/tokens/:token_id). Without it a client that lists holdings
   * can enable one (addToken upserts by chain+address) but cannot disable it.
   */
  token_id?: string
  token?: Token
  active?: boolean
  default?: boolean
}
/** A wallet with its token holdings nested inline (GET /accounts/:id/wallets). */
export interface WalletWithTokens extends Wallet {
  tokens?: WalletTokenHolding[]
}
/**
 * A merchant wallet as a BUYER sees it on the public GET /payment_methods: what a payer
 * needs to pay into it. No internal \`id\` — a payment names its payee by \`address\` (plus
 * \`chain_id\` and token), never by wallet id — and no \`deactivated_by\`, since only active
 * wallets are listed.
 */
export interface PaymentMethodWallet {
  address?: string
  label?: string | null
  active?: boolean
  tokens?: WalletTokenHolding[]
}
/**
 * One event of the account (GET /events), the same body a webhook delivery of it POSTs:
 * the envelope (\`id\`, \`emitted_at\`, \`topic\`) and the subject under its own key —
 * \`payment\` + \`transaction\` for a payment event, \`payout\` for a payout event,
 * \`payout_destination\` for \`payout_destinations.verified\`. A subject that no longer
 * exists is null. \`id\` is the id of every delivery of the event: dedupe on it.
 */
export type Event = components['schemas']['Event']
export interface Token {
  chain_id?: number
  symbol?: string
  address?: string
  decimals?: number
  /**
   * False for a RETIRED token: still resolvable (a payment references its token
   * address forever, so historical payments must render) but not usable for a
   * new payment. Always present — the gateway marks it required precisely so a
   * \`false\` is never dropped from the payload.
   */
  active: boolean
}
/**
 * The RAIL0 deployment a NEW payment on a chain is opened against: \`address\`,
 * \`version\` (semver) and \`deployed_at\`. The non-null half of the schema's
 * \`ChainContract\` — \`Blockchain.contract\` itself stays nullable/optional.
 */
export type ChainContract = NonNullable<components['schemas']['ChainContract']>
/**
 * A chain as \`GET /blockchains\` returns it — an ALIAS of the schema component, not a
 * copy. It used to be spelled out field by field here, and so silently lacked
 * \`contract\` (the RAIL0 deployment per chain) that the gateway sends and the schema
 * types: a hand-written copy only learns about a new field when someone remembers to
 * add it. The alias picks up every future field on regenerate. The one refinement is
 * \`settlement\`, narrowed to required because the gateway always sends it.
 *
 * Read \`required_confirmations\` together with \`finality_tag\`: where the tag is set
 * the gateway gates on it instead, so the number alone describes a wait nobody applies.
 */
export type Blockchain = Omit<components['schemas']['Blockchain'], 'settlement'> & {
  settlement: BlockchainSettlement
}
/**
 * How long an operation on a chain has taken to settle ON THIS GATEWAY — percentiles of
 * broadcast (\`submitted_at\`) to confirmation (\`confirmed_at\`) over the confirmed
 * transactions of the trailing \`window_days\`. End-to-end (chain finality plus the
 * gateway/indexer pipeline), so it is what a client actually waits for.
 *
 * Always present on a \`Blockchain\` (hence required here, although the schema marks it
 * optional). The percentiles are null below the gateway's minimum sample — \`sample_size\`
 * says why. Use it as a wait-deadline HINT, not a guarantee: e.g. a small multiple of
 * \`p90_seconds\`, with a fixed fallback for when it is null.
 */
export type BlockchainSettlement = Required<components['schemas']['BlockchainSettlement']>
export interface AssetBalance {
  symbol?: string
  address?: string | null
  decimals?: number
  raw?: string
  amount?: string
  /** What a payout in this token keeps back for gas: on every ERC-20 line, null on the native balance. */
  payout?: BalancePayout | null
}
/**
 * The gas side of a payout in one token: whether the chain's gas IS this token
 * (\`native_gas\`, as Arc's USDC) and the allowance then kept back, in base units. The
 * allowance is null when the fee could not be read.
 */
export type BalancePayout = components['schemas']['BalancePayout']
export interface BalanceError {
  code?: 'rpc_unavailable' | 'rpc_error' | 'timeout' | 'error'
  message?: string
}
export interface ChainBalance {
  chain_id?: number
  network_type?: string
  native?: AssetBalance
  tokens?: AssetBalance[]
  error?: BalanceError
}
export interface WalletBalances {
  wallet_id?: string
  address?: string
  balances?: ChainBalance[]
}
/** A single-use SIWE nonce (\`POST /auth/nonces\`). An alias of the schema component —
 *  the hand-written copy it replaces declared fields the gateway never sends
 *  (\`id\`, \`value\`, \`used\`, timestamps) and lacked the \`nonce\` it does. */
export type Nonce = components['schemas']['Nonce']
/** The raw \`POST /auth\` body. An alias of the schema component (the copy lacked \`name\`);
 *  \`auth.verify\`/\`auth.login\` return the camel-cased \`AuthResponse\` instead. */
export type Session = components['schemas']['Session']
export interface Webhook {
  id?: string
  name?: string
  callback_url?: string
  /**
   * Every event this subscription delivers — one shared secret and one circuit breaker
   * for all of them. The delivery names the one that fired in \`X-Rail0-Topic\`.
   */
  topics?: WebhookTopic[]
  active?: boolean
  circuit_state?: CircuitState
  circuit_failure_count?: number
  created_at?: string
  updated_at?: string
}
/** Webhook view including the shared secret. Returned only on create and rotate_secret. */
export interface WebhookWithSecret extends Webhook {
  shared_secret?: string
}
export interface EventCallback {
  id?: string
  webhook_id?: string
  /** The event this attempt delivered: the id in the payload and in GET /events. Null on old deliveries. */
  event_id?: string | null
  /** What the delivery is about: exactly one of \`payment_id\`, \`payout_id\` and \`payout_destination_id\` is set. */
  payment_id?: string | null
  payout_id?: string | null
  payout_destination_id?: string | null
  topic?: string
  callback_url?: string
  response_code?: string | null
  response_message?: string | null
  error_reason?: string | null
  status?: EventCallbackStatus
  created_at?: string
  /** The JSON request body POSTed to the callback URL (decompressed) — for inspection/download. */
  payload?: string | null
}
export interface Health {
  status?: HealthStatus
  api_version?: string
  contract_version?: string
  db?: 'ok' | 'error'
  active_chains?: number
  active_contracts?: number
  timestamp?: string
}

// ── Payouts (merchant cash-out) ──────────────────────────────────────
/**
 * A deposit address at a venue (an exchange, Circle Mint, another wallet) that one of the
 * account's wallets cashes out to — bound to ONE chain and ONE token. An alias of the
 * schema component, with the fields the gateway always sends made required.
 *
 * \`min_amount\` (the venue's deposit minimum) is a base-unit string with a
 * \`min_amount_formatted\` human twin. A null \`min_amount\` reads with \`no_minimum\`: true =
 * the merchant stated the venue has none; false = never stated (a destination registered
 * before it was asked). The reserves are not stored here: a payout decides them at prepare
 * (\`payoutDestinations.reserves\` shows them). \`deleted_at\` is set (and \`status\`
 * \`disabled\`) once the destination was deleted. \`label\` is always a non-blank string,
 * unique (case-insensitive) among the account's live destinations.
 */
export type PayoutDestination = components['schemas']['PayoutDestination'] &
  Required<
    Pick<
      components['schemas']['PayoutDestination'],
      | 'id'
      | 'wallet_id'
      | 'chain_id'
      | 'token'
      | 'address'
      | 'label'
      | 'status'
      | 'no_minimum'
      | 'created_at'
    >
  >
/**
 * One transfer to a payout destination. An alias of the schema component, with the
 * fields the gateway always sends made required.
 *
 * \`unsigned_transaction\` (while \`pending\`) is the EIP-1559 ERC-20 \`transfer\` to sign;
 * BESIDE it are its decoded intent — \`chain_id\`, \`token\`, \`address\` (the recipient) and
 * \`amount\` (base units) — which \`verifyPayoutTransaction\` holds the transaction to before
 * any key touches it. \`signed: true\` on a \`pending\` row means the gateway stores its
 * signed bytes (and \`transaction_hash\`): resend it, never re-prepare it.
 *
 * \`refund_reserve\` and \`gas_reserve\` are the base units this payout kept back in the
 * wallet, decided at prepare (\`0\` when opted out; null for a proof).
 */
export type Payout = components['schemas']['Payout'] &
  Required<
    Pick<
      components['schemas']['Payout'],
      | 'id'
      | 'destination_id'
      | 'wallet_id'
      | 'chain_id'
      | 'token'
      | 'address'
      | 'amount'
      | 'purpose'
      | 'status'
      | 'signed'
      | 'created_at'
    >
  >
/** One append-only entry of the payout audit trail (destination and payout events). */
export type PayoutEvent = components['schemas']['PayoutEvent']
/**
 * What a payout to a destination would keep back right now (GET
 * /payout_destinations/:id/reserves), computed from the wallet's payments and the chain's
 * current fees — nothing is stored. Every amount is a base-unit string with a
 * \`*_formatted\` human twin. \`available\` = \`balance\` − \`refund_reserve\` − \`gas_reserve\`
 * − \`gas_allowance\`, floored at 0: what \`amount: "all"\` moves with both reserves kept.
 * The gas figures are \`0\` unless \`native_gas\` (the chain's gas is paid in this token).
 */
export type PayoutReserves = components['schemas']['PayoutReserves']

// ── Analytics (merchant sales rollups) ───────────────────────────────
/** Volume for one (token, chain). Amounts are token base-unit integer strings
 *  (sums within a single token); format with \`decimals\`.
 *
 *  BREAKING (was \`captured\`/\`refunded\`): those were summed from the full payment
 *  \`amount\` filtered by status, which is wrong for every partial operation — the
 *  gateway's state machine does not move status on one, so a capture of 30/100 read
 *  as 100 captured and a refund of 40 as 0 refunded. \`settled\` and \`escrowed\` come
 *  from the mirrored on-chain residuals and are exact. */
export interface AnalyticsVolume {
  chain_id: number | null
  chain_name: string | null
  token: Address
  symbol: string | null
  decimals: number | null
  orders: number
  /** Value authorized or charged. */
  gross: Uint256String
  /** Value the payee holds, net of refunds (the payment's \`refundable_amount\`). */
  settled: Uint256String
  /** Value still in escrow — not yet captured nor returned (\`capturable_amount\`). */
  escrowed: Uint256String
  /** Gross captured, from the confirmed capture transactions. */
  captured: Uint256String
  /** Gross refunded, from the confirmed refund transactions. */
  refunded: Uint256String
}
/** Gas the merchant's own transactions cost on ONE chain, in that chain's NATIVE
 *  token — not the payment token. \`spent\`/\`wasted\` are wei-scale base-unit integer
 *  strings and \`decimals\` is always 18, as it is for every EVM native token.
 *
 *  Per chain and NEVER summed across chains: Base ETH and Polygon POL are different
 *  currencies, the same reason volume is only summed within one token. \`wasted\` is
 *  gas an on-chain revert burned — money spent for nothing. \`confirmed\`/\`failed\` are
 *  resolved transaction counts (\`failed_rate\` is derived from them).
 *
 *  Covers only the operations the merchant broadcasts: dispute/close_dispute are the
 *  buyer's cost on-chain, and release has no stored sender, so both are excluded. */
export interface AnalyticsGas {
  chain_id: number | null
  chain_name: string | null
  symbol: string | null
  decimals: number | null
  /** Orders behind these figures — the denominator for the average cost of an order.
   *  Counts every payment in scope, INCLUDING those that produced no transaction and
   *  so cost nothing, since leaving them out would average only the expensive ones.
   *  Null on \`gas_by_operation\`, where one order spans several operations. */
  orders: number | null
  /** Gas that bought a settled operation. */
  spent: Uint256String
  /** Gas an on-chain revert burned. */
  wasted: Uint256String
  confirmed: number
  failed: number
  /** Mean seconds from broadcast to on-chain confirmation for this chain's confirmed
   *  transactions, weighted by their count; null when none confirmed. Per chain because a
   *  chain that wants 60 confirmations and one that wants 4 are not comparable. */
  confirmation_secs: number | null
}
/** One slice of a chain's gas: the same fields as \`AnalyticsGas\` plus the \`key\`
 *  naming the slice. Both cuts are the same rows regrouped, so a chain's slices always
 *  add back up to its \`AnalyticsGas\` row.
 *
 *  A \`gas_by_status\` key is a payment status and is a SNAPSHOT: status moves, so an
 *  authorize's gas sits under \`authorized\` until the payment is captured and then
 *  under \`captured\` — the same period's rows change over time. A \`gas_by_operation\`
 *  key is an operation and never moves. Show the difference if you render both. */
export interface AnalyticsGasSlice extends AnalyticsGas {
  key: PaymentStatus | TransactionOperation
}

/** One failure code and how many of the merchant's transactions hit it. \`code\` is the same
 *  catalogue an error body uses; "unknown" when the raw reason decodes to nothing. */
export interface AnalyticsFailure {
  code: string
  transactions: number
}
/** Headline sales KPIs. \`by_status\` is a status→count map (only present statuses);
 *  \`volume\` is per (token, chain), only ever summed within a single token; gas is per
 *  chain, in that chain's native token, with the two slices adding back up to it. */
export interface AnalyticsSummary {
  orders: number
  disputed: number
  /** Fraction of orders refunded (0–1, 4 dp). */
  refund_rate: number
  /** Fraction of orders disputed (0–1, 4 dp). */
  dispute_rate: number
  /** Fraction of RESOLVED transactions that failed (0–1, 4 dp) — per TRANSACTION, not
   *  per order: one order can carry several attempts, and a retried capture that
   *  eventually confirms is what this surfaces. */
  failed_rate: number
  by_status: Partial<Record<PaymentStatus, number>>
  /** Why the merchant's transactions failed, commonest first. \`failed_rate\` says how much
   *  fails; this says what to act on — a revert is a state problem (an amount above the
   *  residual, a closed window), a rejection that never reached the chain is a wallet
   *  problem (no gas money, a used nonce). */
  failures: AnalyticsFailure[]
  volume: AnalyticsVolume[]
  /** Gas per chain, in each chain's native token — never summed across chains. */
  gas: AnalyticsGas[]
  /** The same gas keyed by the payment's CURRENT status (a moving snapshot). */
  gas_by_status: AnalyticsGasSlice[]
  /** The same gas keyed by the operation that paid it — the stable cut. */
  gas_by_operation: AnalyticsGasSlice[]
}
/** One point of the order-count time series (oldest first). \`volume\` is a
 *  base-unit string only when a single token+chain is filtered, else null. */
export interface AnalyticsBucket {
  /** Bucket start as an ISO-8601 timestamp. */
  bucket: string
  orders: number
  volume: Uint256String | null
}
/** One breakdown row: a dimension key + order count. token/chain rows also carry
 *  token/chain_id/decimals/volume; mode/status rows leave those null. */
export interface AnalyticsRow {
  /** Dimension value: token symbol/address, chain name/id, or the mode/status string. */
  key: string | number
  orders: number
  token?: Address | null
  chain_id?: number | null
  decimals?: number | null
  volume?: Uint256String | null
  /** \`operation\` rows only: how often the operation RAN. Not the same as \`orders\` — a
   *  partial capture runs several times on one order. Null on every other dimension. */
  transactions?: number | null
}

// ── Onboarding ───────────────────────────────────────────────────────
/** The body of \`auth.signup\` (POST /signup). */
export interface SignupRequest {
  /** The account's name, 1–100 characters, unique among accounts. */
  name: string
  /** One bare address; the link to finish the sign-up is sent here. */
  email: string
  /** The merchant's own wallet: the claim must be signed by it. */
  address: Address
}
/** The one answer of a sign-up, whether or not the email is already registered. */
export interface SignupResponse {
  /** \`check_your_email\`. */
  status: string
}
/** The body of \`auth.claim\` (POST /claim). */
export interface ClaimRequest {
  /** The token of the emailed link: what follows the \`#\`. */
  token: string
  /** EIP-4361 message by the request's wallet, carrying \`CLAIM_STATEMENT\`. */
  message: string
  signature: string
  /** The version of the terms the merchant accepted. */
  terms_version: string
}

// ── Pagination ───────────────────────────────────────────────────────
export interface PageMeta {
  page: number
  per_page: number
  total: number
  /** Pages at this \`per_page\`. Zero for an empty collection: "no pages" is what there are. */
  total_pages: number
  /**
   * RFC 8288 links off the \`Link\` header — \`first\`/\`last\` always, \`prev\`/\`next\` only
   * where they exist, and none at all on an empty collection. The URIs are RELATIVE and
   * resolve against the URL you requested.
   */
  links: { first?: string; prev?: string; next?: string; last?: string }
  /**
   * CURSOR paging only (\`payments.list\` and \`payouts.list\` called with \`after\`, or
   * with \`after: ''\` to start): the cursor of the next page — pass it back as \`after\`.
   * Read from the \`x-next-cursor\` header, else from the \`next\` link's \`after\`; absent
   * on the last page, and on every page-number response. A cursor page carries no total,
   * so \`total\` / \`total_pages\` only count the page itself there.
   */
  next_cursor?: string
}
export interface PaginatedResponse<T> {
  data: T[]
  meta: PageMeta
}

// ── Error ────────────────────────────────────────────────────────────
/**
 * Exactly what an error body carries now: the gateway trimmed it to these three and
 * DELETED the aliases (\`status\`, \`message\`, \`error\`) rather than dual-sending them —
 * see rail0-gateway#252. \`code\` is the only discriminator, and it is always present.
 */
export interface ApiErrorBody {
  /** The specific condition and the only field to branch on, e.g. "not_capturable", "insufficient_token_balance". */
  code: string
  /** Short label for the failure, e.g. "Not enough balance". */
  title?: string
  /** One or two sentences fit to show a user verbatim. */
  detail?: string
}
`

// ---------------------------------------------------------------------------
// Step 3 — Resource files
// ---------------------------------------------------------------------------

const BUILD_QUERY = `
/**
 * Serialises a params object into a query string. An array value is sent as ONE
 * comma-separated parameter (\`status=authorized,expired\`) — the OpenAPI \`style: form,
 * explode: false\` the gateway documents for its multi-value filters — with each element
 * encoded on its own so the separating commas stay literal. An empty array is dropped,
 * as \`status=\` would be a 400. Scalars are unchanged.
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
  return \`?\${entries.map(([k, v]) => \`\${k}=\${encode(v)}\`).join('&')}\`
}
`

const PAYMENTS = `${FILE_HEADER}
import type { HttpClient, RequestOptions } from '../core/http.js'
import { followCursor } from '../core/paginate.js'
import { path } from '../core/path.js'
import { type WaitOptions, waitUntilSettled } from '../core/wait.js'
import type {
  Bytes32,
  CreatePaymentRequest,
  Dispute,
  DisputeCloseReason,
  DisputeOpenReason,
  DisputeStatus,
  PaginatedResponse,
  Payment,
  PaymentDetail,
  PaymentMode,
  PaymentStatus,
  PayerSignatureRequest,
  PrepareRequest,
  SubmitByHashRequest,
  SubmitTransactionRequest,
  Transaction,
  TransactionOperation,
  TransactionStatus,
  StoredTransactionOperation,
  UpdatePaymentRequest,
} from './types.js'

// The gateway validates these filters with Grape \`values:\` and answers 400 on
// anything else, so they are typed as the unions rather than bare strings —
// \`list({ status: 'cancelled' })\` is a compile error, not a runtime 400.
export interface ListPaymentsParams {
  /**
   * One status, or several: an array matches ANY of them and is sent comma-separated
   * (\`status=authorized,expired\`), so one call replaces a fetch-per-status-and-merge.
   */
  status?: PaymentStatus | PaymentStatus[]
  mode?: PaymentMode
  payer?: string
  payee?: string
  token?: string
  /** Filter by EVM chain id. */
  chain_id?: number
  /** Filter by whether an open dispute exists (tri-state: omit for either). */
  disputed?: boolean
  /** Minimum amount in token base units (inclusive). */
  min_amount?: string
  /** Maximum amount in token base units (inclusive). */
  max_amount?: string
  /** Only payments created at/after this ISO-8601 timestamp. */
  created_from?: string
  /** Only payments created at/before this ISO-8601 timestamp. */
  created_to?: string
  rail0_id?: string
  /** Only payments with this reference (exact match, the payment's id in the merchant's system). */
  reference?: string
  /** Only payments whose reference comes from this system (case-insensitive). */
  reference_origin?: string
  /**
   * Only payments carrying at least one transaction with this operation. The RECORD
   * vocabulary, as on \`transactions()\`: a payment whose only transaction is a dispute
   * must be findable by it, so \`dispute\`/\`close_dispute\` are accepted too.
   */
  operation?: StoredTransactionOperation
  /**
   * \`'mine'\` (the default): the authenticated wallet's payments. \`'all'\`: every payment on
   * the gateway — the operator's cross-account list on the same call, admin session
   * required (403 otherwise, never silently narrowed to your own).
   */
  scope?: 'mine' | 'all'
  /** scope 'all' only: payments whose payee is one of this account's wallets. */
  account_id?: string
  /** scope 'all' only: true = payments carrying a \`last_error_code\`, false = none. */
  has_error?: boolean
  /**
   * scope 'all' only: \`authorized\` payments whose \`authorization_expiry\` falls within this
   * many SECONDS from now (1..90 days).
   */
  expiring_within?: number
  /**
   * Cursor paging: \`''\` (sent, empty) for the first page, then the previous page's
   * \`meta.next_cursor\`. The gateway returns a cursor only when \`after\` is present. Walks the collection by
   * \`-created_at\` at a constant cost per page, with no total count; the last page has no
   * \`next_cursor\`. Not combinable with \`page\` or another \`sort\` (422 \`invalid_cursor\`).
   * Omit it for page-number paging.
   */
  after?: string
  sort?: string
  /** 1-based page number, bounded 1..1,000,000 — the gateway answers 400 outside that range. */
  page?: number
  per_page?: number
}

export interface ListTransactionsParams {
  /**
   * Filter by operation. Typed as the RECORD vocabulary, not the endpoint one: the
   * gateway accepts all eight stored operations here, so \`?operation=dispute\` —
   * the very filter rail0-cli#47 was fixed to allow — must type-check. It was
   * \`string\` while the spec's record enum was missing those two values
   * (commercelayer/rail0-gateway#177, fixed).
   */
  operation?: StoredTransactionOperation
  /**
   * One status, or several (matches any; sent comma-separated) — e.g.
   * \`['submitting', 'submitted']\` for "on its way to the chain" in one call.
   */
  status?: TransactionStatus | TransactionStatus[]
  sort?: string
  /** 1-based page number, bounded 1..1,000,000 — the gateway answers 400 outside that range. */
  page?: number
  per_page?: number
}

export interface ListDisputesParams {
  /** Filter by dispute status ("open" or "closed"). */
  status?: DisputeStatus
  sort?: string
  /** 1-based page number, bounded 1..1,000,000 — the gateway answers 400 outside that range. */
  page?: number
  per_page?: number
}

/** Opt-in idempotency for the prepare endpoints. */
export interface IdempotentRequest {
  /** Client-chosen key; replaying it returns the transaction the first call created. */
  idempotencyKey?: string
}

function idempotency(opts?: IdempotentRequest): RequestOptions | undefined {
  return opts?.idempotencyKey ? { headers: { 'Idempotency-Key': opts.idempotencyKey } } : undefined
}

// Refund phase 1 answers the signing payload alone: there is no transaction yet, so no id.
function prepareAnswer(operation: TransactionOperation, body?: PrepareRequest): 'id' | 'object' {
  return operation === 'refund' && body?.signature === undefined ? 'object' : 'id'
}

export class PaymentsResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * Create a payment. Returns the PaymentDetail, including the EIP-712 signing_payload for the payer.
   *
   * Pass \`idempotencyKey\` to make the request replay-safe: a repeated call with
   * the same key returns the existing payment (HTTP 200) instead of creating a new one.
   */
  create(params: CreatePaymentRequest, idempotencyKey?: string): Promise<PaymentDetail> {
    return this.http.post('/payments', params, 'id', idempotency(idempotencyKey ? { idempotencyKey } : undefined))
  }

  /** List payments for the authenticated wallet (payer or payee). Requires a JWT. */
  list(params?: ListPaymentsParams): Promise<PaginatedResponse<Payment>> {
    return this.http.getPaginated(\`/payments\${buildQuery(params)}\`)
  }

  /**
   * Every payment matching the filters, newest first, as an async iterator: pages are fetched
   * by cursor as the loop asks for them, 100 at a time unless \`per_page\` says otherwise.
   * \`after\` starts from a cursor you kept. \`page\` is refused.
   *
   * \`\`\`ts
   * for await (const payment of client.payments.listAll({ status: 'authorized' })) handle(payment)
   * \`\`\`
   */
  listAll(params: Omit<ListPaymentsParams, 'page'> = {}): AsyncGenerator<Payment, void, undefined> {
    return followCursor((p) => this.list(p), { per_page: 100, ...params }, params.after ?? '')
  }

  /** Fetch a payment's current state (DB status + live on-chain balances + transactions). */
  get(id: Bytes32): Promise<PaymentDetail> {
    return this.http.get(path\`/payments/\${id}\`, 'id')
  }

  /**
   * Poll the payment until \`in_flight\` is false, and return it as last read.
   *
   * It says that nothing is moving any more, NOT that the operation succeeded: read
   * \`status\` and \`last_error_code\` for that. Reads at once, then every
   * \`interval\` ms (3 000); a read that gets no answer, a 429 (its \`Retry-After\` is
   * honoured) or a 5xx is made again, any other error is raised. After \`timeout\` ms
   * (300 000) it rejects with a \`WaitTimeoutError\` carrying the last payment read; the
   * operation may still complete.
   */
  waitUntilSettled(id: Bytes32, options?: WaitOptions): Promise<PaymentDetail> {
    return waitUntilSettled<PaymentDetail>(this.http, id, path\`/payments/\${id}\`, (p) => p.in_flight === false, options)
  }

  /**
   * PATCH /payments/:id — set or clear the payment's description. Returns the same
   * PaymentDetail as \`get\`.
   *
   * \`id\` is the payment UUID or its \`rail0_id\`. Participant-only (payer or payee):
   * 401 without a session, 404 for a non-participant (indistinguishable from an unknown
   * id), 403 \`wallet_deactivated\` from a retired wallet. Allowed in every status,
   * closed ones included: the description is gateway-side only — in nothing signed or
   * hashed on chain — so this moves no money and dispatches no webhook. \`null\` or \`""\`
   * clears it; over 255 characters is a 422.
   */
  update(id: string, body: UpdatePaymentRequest): Promise<PaymentDetail> {
    return this.http.patch(path\`/payments/\${id}\`, body, 'id')
  }

  /** List a payment's on-chain transactions. */
  transactions(id: Bytes32, params?: ListTransactionsParams): Promise<PaginatedResponse<Transaction>> {
    return this.http.getPaginated(path\`/payments/\${id}/transactions\` + buildQuery(params))
  }

  /**
   * Fetch ONE of a payment's transactions by id — the read the list could only answer by
   * returning every row (commercelayer/rail0-gateway#330).
   *
   * This is the lookup for an \`action_id\`: anything that was handed a transaction id when
   * an operation was accepted resolves it directly, instead of fetching the payment and
   * scanning its transactions for an id it already holds. Participant-readable; an unknown,
   * malformed or foreign transaction id all answer 404 alike.
   */
  getTransaction(id: Bytes32, transactionId: string): Promise<Transaction> {
    return this.http.get(path\`/payments/\${id}/transactions/\${transactionId}\`, 'id')
  }

  /**
   * POST /payments/:id/transactions/:transaction_id/redrive — re-enqueue a stuck broadcast.
   *
   * For the one shape a retry can fix: a transaction that is \`pending\` and whose SIGNED
   * bytes the gateway holds — prepared and signed, never landed on the chain (a worker
   * that died between the two, a Sidekiq queue drained by hand). Nothing about the
   * payment changes; the same signed bytes are handed to the broadcaster again.
   *
   * \`Transaction.redrivable\` is the same predicate the gateway guards this with, so a
   * caller can offer the action exactly when it will succeed rather than discovering a
   * 422. A \`pending\` row with no signed transaction is NOT redrivable — there the next
   * step is submitting the signature, not retrying a send that never happened.
   *
   * Payee-gated, like the other operation writes — or an operator session on any payment,
   * which the gateway records in its audit log as \`transaction.redrive\`.
   */
  redrive(id: Bytes32, transactionId: string): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/transactions/\${transactionId}/redrive\`, {}, 'id')
  }

  /** Store the payer's EIP-3009 signature (moves the payment to \`signed\`). */
  sign(id: Bytes32, params: PayerSignatureRequest): Promise<PaymentDetail> {
    return this.http.put(path\`/payments/\${id}/sign\`, params, 'id')
  }

  /** List the payment's dispute open/close history (paginated). */
  disputes(id: Bytes32, params?: ListDisputesParams): Promise<PaginatedResponse<Dispute>> {
    return this.http.getPaginated(path\`/payments/\${id}/disputes\` + buildQuery(params))
  }

  // ── Generic prepare/submit ─────────────────────────────────────────
  // For the standard operations only (authorize/capture/charge/void/release/
  // refund). Dispute and close-dispute have their own paths (dispute/prepare and
  // dispute/close/prepare) — use disputePrepare/dispute and closeDisputePrepare/
  // closeDispute, not this generic form.
  /** Build the unsigned transaction for an operation. */
  /**
   * \`opts.idempotencyKey\` makes a repeat safe. Without it, a retry that arrives after the
   * first transaction was signed and broadcast opens a SECOND one — correct for a genuine
   * sequential partial capture, wrong for a retry, and only the caller can tell those
   * apart (commercelayer/rail0-gateway#331). Same key with different terms is refused 422
   * \`idempotency_key_reused\`; the key is scoped to this payment.
   */
  prepare(
    id: Bytes32,
    operation: TransactionOperation,
    body?: PrepareRequest,
    opts?: IdempotentRequest,
  ): Promise<Transaction> {
    return this.http.post(
      path\`/payments/\${id}/\${operation}/prepare\`,
      body,
      prepareAnswer(operation, body),
      idempotency(opts),
    )
  }

  /** Broadcast a signed transaction for an operation (HTTP 202, async). */
  submit(id: Bytes32, operation: TransactionOperation, params: SubmitTransactionRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/\${operation}\`, params, 'id')
  }

  /** Record an already-broadcast transaction by hash (MetaMask signs+broadcasts in one step).
   *  Payee-only for the merchant operations; \`release\` is authorized for either participant
   *  (payer or payee). The payer operations dispute/close-dispute have their own payer-only
   *  report-by-hash methods below (disputeSubmitByHash / closeDisputeSubmitByHash). */
  submitByHash(id: Bytes32, operation: TransactionOperation, params: SubmitByHashRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/\${operation}/submitted\`, params, 'id')
  }

  // ── Operation-specific pairs (payee unless noted) ──────────────────
  // Every typed prepare takes the same optional \`opts\` as the generic \`prepare\`, and
  // forwards it the same way (Idempotency-Key header) — see the note on \`prepare\` for
  // why a retry without a key can open a second transaction.
  authorizePrepare(id: Bytes32, opts?: IdempotentRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/authorize/prepare\`, undefined, 'id', idempotency(opts))
  }
  authorize(id: Bytes32, params: SubmitTransactionRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/authorize\`, params, 'id')
  }

  chargePrepare(id: Bytes32, opts?: IdempotentRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/charge/prepare\`, undefined, 'id', idempotency(opts))
  }
  charge(id: Bytes32, params: SubmitTransactionRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/charge\`, params, 'id')
  }

  /** \`amount\` is a human decimal (e.g. "10.50") — the gateway converts to token base units. */
  capturePrepare(id: Bytes32, amount: string, opts?: IdempotentRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/capture/prepare\`, { amount }, 'id', idempotency(opts))
  }
  capture(id: Bytes32, params: SubmitTransactionRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/capture\`, params, 'id')
  }

  voidPrepare(id: Bytes32, opts?: IdempotentRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/void/prepare\`, undefined, 'id', idempotency(opts))
  }
  void(id: Bytes32, params: SubmitTransactionRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/void\`, params, 'id')
  }

  /**
   * Release an expired escrow. \`from\` is the submitter the transaction is built for
   * (its nonce): the payment's payer or payee — the gateway answers 422
   * \`release_submitter_not_a_party\` otherwise. Omitted, it is the signed-in caller.
   */
  releasePrepare(id: Bytes32, from?: string, opts?: IdempotentRequest): Promise<Transaction> {
    return this.http.post(
      path\`/payments/\${id}/release/prepare\`,
      from ? { from } : undefined,
      'id',
      idempotency(opts),
    )
  }
  release(id: Bytes32, params: SubmitTransactionRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/release\`, params, 'id')
  }

  /**
   * Refund prepare — two-phase EIP-3009 flow.
   * Phase 1: \`{ amount }\` → Transaction carrying a signing_payload for the payee to sign.
   * Phase 2: \`{ amount, signature }\` → the unsigned on-chain refund transaction.
   * Optional \`reason\` (a RefundReason) and \`note\` (≤ 255 characters) are off-chain and
   * stored by phase 2: send them there. The transaction reads them back as
   * \`refund_reason\` / \`refund_reason_description\` / \`refund_note\`.
   */
  refundPrepare(id: Bytes32, body: PrepareRequest, opts?: IdempotentRequest): Promise<Transaction> {
    return this.http.post(
      path\`/payments/\${id}/refund/prepare\`,
      body,
      prepareAnswer('refund', body),
      idempotency(opts),
    )
  }
  refund(id: Bytes32, params: SubmitTransactionRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/refund\`, params, 'id')
  }

  /**
   * Open a dispute (payer, signal-only). \`reason\` is optional: a DisputeOpenReason code
   * (e.g. \`'not_received'\`, see DISPUTE_OPEN_REASONS) or exactly that code's bytes32.
   * Omitted (or the all-zero bytes32) means no reason — the calldata carries bytes32 zero
   * and the dispute reads "No reason given". Any other value is refused 422
   * \`unknown_dispute_reason\`.
   */
  disputePrepare(
    id: Bytes32,
    reason?: DisputeOpenReason | Bytes32,
    opts?: IdempotentRequest,
  ): Promise<Transaction> {
    return this.http.post(
      path\`/payments/\${id}/dispute/prepare\`,
      reason ? { reason } : undefined,
      'id',
      idempotency(opts),
    )
  }
  dispute(id: Bytes32, params: SubmitTransactionRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/dispute\`, params, 'id')
  }

  /**
   * Close a dispute (payer). \`reason\` is optional: a DisputeCloseReason code (e.g.
   * \`'withdrawn'\`, see DISPUTE_CLOSE_REASONS) or exactly that code's bytes32. Omitted
   * (or the all-zero bytes32) means no reason. The system \`full_refund\` is recorded by
   * the protocol and refused here (422 \`unknown_dispute_reason\`), as is any other value
   * outside the dictionary.
   */
  closeDisputePrepare(
    id: Bytes32,
    reason?: DisputeCloseReason | Bytes32,
    opts?: IdempotentRequest,
  ): Promise<Transaction> {
    return this.http.post(
      path\`/payments/\${id}/dispute/close/prepare\`,
      reason ? { reason } : undefined,
      'id',
      idempotency(opts),
    )
  }
  closeDispute(id: Bytes32, params: SubmitTransactionRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/dispute/close\`, params, 'id')
  }

  /** Report an already-broadcast dispute tx by hash (MetaMask buyer flow). Payer-only:
   *  the payer authenticates account-less via SIWE, since the bare hash carries no
   *  signature. The payer's counterpart to submitByHash. */
  disputeSubmitByHash(id: Bytes32, params: SubmitByHashRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/dispute/submitted\`, params, 'id')
  }

  /** Report an already-broadcast close-dispute tx by hash (MetaMask buyer flow). Payer-only. */
  closeDisputeSubmitByHash(id: Bytes32, params: SubmitByHashRequest): Promise<Transaction> {
    return this.http.post(path\`/payments/\${id}/dispute/close/submitted\`, params, 'id')
  }
}
${BUILD_QUERY}`

const ACCOUNTS = `${FILE_HEADER}
import type { HttpClient } from '../core/http.js'
import { path } from '../core/path.js'
import type { Account, UpdateAccountRequest } from './types.js'

/**
 * The merchant account itself (GET/PATCH /accounts/:id).
 *
 * Behind SIWE and behind an ownership guard: the gateway requires a JWT whose account
 * matches the path — OR an active admin session, which may read and repair any account
 * (the operator surface). For a merchant that means its OWN account only: any other id,
 * existing or not, answers the same 403 \`not_your_account\`, so the pair cannot be used to
 * tell whether an account exists. Only an admin can get a 404, for an id with no account.
 *
 * The account's wallets live on WalletsResource (they are a collection under the same
 * path), and buyer-facing discovery on PaymentMethodsResource.
 */
export class AccountsResource {
  constructor(private readonly http: HttpClient) {}

  /** The account's profile: id, name, email, priority_tip, payment windows, email notifications, timestamps. */
  get(account_id: string): Promise<Account> {
    return this.http.get(path\`/accounts/\${account_id}\`, 'id')
  }

  /**
   * PATCH /accounts/:id — change the account's own \`name\`, \`email\`, \`priority_tip\`
   * (the fee setting of its own transactions), payment windows and/or
   * \`email_notifications\` (which events are emailed; null = back to the default set).
   *
   * At least one field is required (400 otherwise); a name or email another account
   * already holds is a 409. It is a write, so the session's standing matters: a
   * deactivated session wallet answers 403 \`wallet_deactivated\` and a deactivated
   * account 403 \`account_deactivated\` — a revoked key must not be able to redirect the
   * contact email. Another account's id is 403 \`not_your_account\` for a non-admin.
   * The account's \`active\` flag is operator-only and not exposed here.
   */
  update(account_id: string, params: UpdateAccountRequest): Promise<Account> {
    return this.http.patch(path\`/accounts/\${account_id}\`, params, 'id')
  }
}
`

const WALLETS = `${FILE_HEADER}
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
 * \`not_your_wallet\` (an operator session is exempt). create is suspended for
 * every session (403 \`wallet_add_unavailable\`).
 */
export class WalletsResource {
  constructor(private readonly http: HttpClient) {}

  /** List an account's wallets, each with its token holdings nested. */
  list(account_id: string, params?: ListWalletsParams): Promise<PaginatedResponse<WalletWithTokens>> {
    return this.http.getPaginated(path\`/accounts/\${account_id}/wallets\` + buildQuery(params))
  }

  /** Fetch a single wallet by UUID or 0x address. */
  get(account_id: string, id_or_address: string): Promise<Wallet> {
    return this.http.get(path\`/accounts/\${account_id}/wallets/\${id_or_address}\`, 'id')
  }

  /**
   * Add a wallet to the account. Requires a SIWE proof-of-ownership of the
   * address being added: pass the EIP-4361 \`message\` (nonce from
   * \`POST /auth/nonces\`) and its \`signature\`, produced with the added wallet's
   * own key — see CreateWalletRequest. The gateway rejects a signature that does
   * not recover to \`address\` (422) and an address already registered anywhere (409).
   *
   * CURRENTLY UNAVAILABLE: the gateway answers every session 403
   * \`wallet_add_unavailable\` until the merchant wallet-management section lands.
   */
  create(account_id: string, params: CreateWalletRequest): Promise<Wallet> {
    return this.http.post(path\`/accounts/\${account_id}/wallets\`, params, 'id')
  }

  /**
   * Update a wallet's label or active flag. Only the wallet the session signed in
   * with: another wallet of the account is refused 403 \`not_your_wallet\` (an
   * operator may change any). \`active: false\` on the account's only active wallet
   * is refused with 422 \`last_active_wallet\`: login resolves the account from a
   * wallet, so an account with none could neither act nor add one back.
   *
   * \`active: true\` is the one write a deactivated wallet's own session may make:
   * it switches the wallet back on when its owner switched it off. A wallet an
   * operator switched off (\`deactivated_by: 'operator'\`, or null on an older
   * switch-off) is refused 403 \`wallet_deactivated_by_operator\`: only an operator
   * lifts it.
   */
  update(account_id: string, id: string, params: UpdateWalletRequest): Promise<Wallet> {
    return this.http.patch(path\`/accounts/\${account_id}/wallets/\${id}\`, params, 'id')
  }

  /**
   * Soft-delete (deactivate) a wallet — the same as \`update(..., { active: false })\`,
   * so the account's only active wallet is refused with 422 \`last_active_wallet\`, and
   * another wallet than the session's own with 403 \`not_your_wallet\`.
   */
  delete(account_id: string, id: string): Promise<void> {
    return this.http.delete(path\`/accounts/\${account_id}/wallets/\${id}\`, 'nothing')
  }

  /** Read a wallet's live on-chain balances (native + tokens). */
  balances(account_id: string, id: string, params?: WalletBalancesParams): Promise<WalletBalances> {
    return this.http.get(path\`/accounts/\${account_id}/wallets/\${id}/balances\` + buildQuery(params), 'object')
  }

  // ── Accepted tokens ────────────────────────────────────────────────
  // The (wallet, token) holdings that power the public GET /payment_methods and
  // gate payment creation: POST /payments refuses a payee/token pair the wallet
  // does not accept (422 unsupported_payment_method), so onboarding a merchant is
  // wallets.create + at least one addToken — a wallet with no holding is invisible
  // to buyers and unusable as a payee.
  //
  // \`token_id\` on remove/enable/disable is the TOKEN's UUID (as returned in
  // WalletTokenHolding.token), NOT an id of the holding row — the gateway looks
  // the holding up by (wallet, token). A non-UUID is a clean 404.
  //
  // A holding has no \`id\` of its own, so these calls only require an object back.
  //
  // Owner only, and only on the wallet the session signed in with: another wallet of
  // the same account is refused 403 \`not_your_wallet\`.

  /**
   * Accept a token (chain) on this wallet — an upsert on (wallet, token): a
   * previously-disabled holding is reactivated rather than duplicated. The
   * gateway answers 201 when it creates the holding and 200 when it reactivates
   * or updates one; both return the holding, so the SDK does not distinguish them.
   */
  addToken(account_id: string, id: string, params: AddWalletTokenRequest): Promise<WalletTokenHolding> {
    return this.http.post(path\`/accounts/\${account_id}/wallets/\${id}/tokens\`, params, 'object')
  }

  /**
   * Stop accepting a token — soft delete (204). The holding row survives with
   * active:false, so its history is kept and enableToken can bring it back.
   * 422 \`default_payment_method\` when the holding is the wallet's DEFAULT and the wallet
   * accepts other tokens: make another holding the default first (addToken with
   * \`default: true\`). The LAST active holding can be removed even as the default — the
   * wallet then accepts nothing, and the gateway clears the flag with it.
   */
  removeToken(account_id: string, id: string, token_id: string): Promise<void> {
    return this.http.delete(path\`/accounts/\${account_id}/wallets/\${id}/tokens/\${token_id}\`, 'nothing')
  }

  /** Re-enable an EXISTING holding. 404 when the wallet has none for the token — use addToken to create one. */
  enableToken(account_id: string, id: string, token_id: string): Promise<WalletTokenHolding> {
    return this.http.patch(path\`/accounts/\${account_id}/wallets/\${id}/tokens/\${token_id}/enable\`, undefined, 'object')
  }

  /**
   * Disable an EXISTING holding (same effect as removeToken, but returns the holding).
   * 404 when absent; 422 \`default_payment_method\` when it is the wallet's default and
   * other holdings are active (the last active one can be disabled, flag and all).
   */
  disableToken(account_id: string, id: string, token_id: string): Promise<WalletTokenHolding> {
    return this.http.patch(path\`/accounts/\${account_id}/wallets/\${id}/tokens/\${token_id}/disable\`, undefined, 'object')
  }
}
${BUILD_QUERY}`

const PAYMENT_METHODS = `${FILE_HEADER}
import type { HttpClient } from '../core/http.js'
import type { PaymentMethodWallet } from './types.js'

/**
 * Selects the merchant whose payment methods to list. Provide EXACTLY ONE:
 * account_id returns all the merchant's active wallets; address returns just
 * that one wallet. Both empty (or both set) is rejected by the gateway (400).
 */
export interface PaymentMethodsQuery {
  account_id?: string
  address?: string
}

/**
 * Public, buyer-facing discovery of a merchant's accepted payment methods
 * (GET /payment_methods). Unlike WalletsResource (behind SIWE), this needs no
 * JWT: a payer that only knows the merchant — by account id, or by one of its
 * wallet addresses — lists the active wallet/token combinations it accepts.
 */
export class PaymentMethodsResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * List the merchant's active wallets, each with its active token holdings
   * nested under \`tokens\` (PaymentMethodWallet). Public and scoped by the query, so
   * the shape is the buyer's view: no wallet \`id\` (pay by the wallet's \`address\` as
   * \`payee\`, with the holding's \`token.chain_id\` and \`token.address\`) and no
   * \`deactivated_by\`. An unknown account/address yields an empty array. No pagination.
   */
  list(query: PaymentMethodsQuery): Promise<PaymentMethodWallet[]> {
    return this.http.get(\`/payment_methods\${buildQuery(query)}\`, 'list')
  }
}
${BUILD_QUERY}`

const EVENTS = `${FILE_HEADER}
import type { HttpClient } from '../core/http.js'
import { followCursor } from '../core/paginate.js'
import type { Event, PaginatedResponse, WebhookTopic } from './types.js'

export interface ListEventsParams {
  /**
   * The id of the last event already handled: the page starts right after it. Omit it to
   * start from the oldest event kept (or from \`since\`). The previous page's
   * \`meta.next_cursor\` when one was returned.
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
 * \`id\`, so a consumer that uses both dedupes on it.
 *
 * How to poll: keep the \`id\` of the last event handled and pass it as \`after\`. Pages are
 * OLDEST FIRST. \`meta.next_cursor\` is set when more are waiting (ask again at once with it
 * as \`after\`); without it the consumer has caught up and asks again later with the id of
 * the last event it received.
 *
 * Events are kept 30 days and appear about two seconds after they happen. The subject is
 * read when the page is served, so it shows the row as it is now (null if it no longer
 * exists).
 */
export class EventsResource {
  constructor(private readonly http: HttpClient) {}

  list(params?: ListEventsParams): Promise<PaginatedResponse<Event>> {
    return this.http.getPaginated(\`/events\${buildQuery(params)}\`)
  }

  /**
   * Every event after \`after\` (or from \`since\`, or the oldest kept), oldest first, until
   * caught up: an async iterator that fetches pages as the loop asks for them, 100 events
   * at a time unless \`per_page\` says otherwise. It ends when nothing more is waiting; keep
   * the last \`id\` handled and pass it as \`after\` the next time.
   */
  listAll(params: ListEventsParams = {}): AsyncGenerator<Event, void, undefined> {
    // Unlike the other lists, an empty \`after\` is refused here: absent is how to start.
    const { after, ...filters } = params
    return followCursor((p) => this.list(p), { per_page: 100, ...filters }, after || undefined)
  }
}
${BUILD_QUERY}`

const WEBHOOKS = `${FILE_HEADER}
import type { HttpClient } from '../core/http.js'
import { path } from '../core/path.js'
import type {
  CreateWebhookRequest,
  EventCallback,
  PaginatedResponse,
  UpdateWebhookRequest,
  Webhook,
  WebhookTestResult,
  WebhookTopic,
  WebhookWithSecret,
} from './types.js'

export interface ListWebhooksParams {
  /** Narrow to the subscriptions that INCLUDE this event. */
  topic?: WebhookTopic
  active?: boolean
  circuit_state?: 'closed' | 'open'
  sort?: string
  /** 1-based page number, bounded 1..1,000,000 — the gateway answers 400 outside that range. */
  page?: number
  per_page?: number
}

export interface ListEventCallbacksParams {
  status?: 'delivered' | 'failed'
  /**
   * Which EVENT's deliveries — singular, and unrelated to the subscription's set: one
   * subscription covering four topics has four kinds of delivery in this log, and
   * "why did the captures stop arriving" is a question about one of them.
   */
  topic?: WebhookTopic
  payment_id?: string
  /** The subscriber's exact HTTP response code, e.g. '500' — "the 500s, not the 429s". */
  response_code?: string
  /** ISO-8601. Deliveries at or after this instant. */
  since?: string
  /** ISO-8601. Deliveries at or before this instant. */
  until?: string
  sort?: string
  /** 1-based page number, bounded 1..1,000,000 — the gateway answers 400 outside that range. */
  page?: number
  per_page?: number
}

/** Webhook subscriptions for the authenticated account. All methods require a JWT. */
export class WebhooksResource {
  constructor(private readonly http: HttpClient) {}

  list(params?: ListWebhooksParams): Promise<PaginatedResponse<Webhook>> {
    return this.http.getPaginated(\`/webhooks\${buildQuery(params)}\`)
  }

  /** Register a webhook. The response includes the shared_secret — shown only here and on rotateSecret. */
  create(params: CreateWebhookRequest): Promise<WebhookWithSecret> {
    return this.http.post('/webhooks', params, 'id')
  }

  get(id: string): Promise<Webhook> {
    return this.http.get(path\`/webhooks/\${id}\`, 'id')
  }

  update(id: string, params: UpdateWebhookRequest): Promise<Webhook> {
    return this.http.patch(path\`/webhooks/\${id}\`, params, 'id')
  }

  enable(id: string): Promise<Webhook> {
    return this.http.put(path\`/webhooks/\${id}/enable\`, undefined, 'id')
  }

  disable(id: string): Promise<Webhook> {
    return this.http.put(path\`/webhooks/\${id}/disable\`, undefined, 'id')
  }

  /**
   * Rotate the shared secret — returned once in the response.
   *
   * The replaced secret is kept for a grace window (the gateway's \`WEBHOOK_SECRET_GRACE\`,
   * one hour by default): inside it every delivery carries \`X-Rail0-Signature\` under the
   * new key AND \`X-Rail0-Signature-Previous\` under the old one, so an endpoint verifies
   * with whichever key it has deployed and nothing in flight at rotation becomes
   * unverifiable — see \`WEBHOOK_SIGNATURE_PREVIOUS_HEADER\`. The old key signs only, is
   * never honoured past the window, and a second rotation inside it drops the oldest key.
   */
  rotateSecret(id: string): Promise<WebhookWithSecret> {
    return this.http.put(path\`/webhooks/\${id}/rotate_secret\`, undefined, 'id')
  }

  /** Reset the delivery circuit breaker and re-enable the webhook. */
  resetCircuit(id: string): Promise<Webhook> {
    return this.http.put(path\`/webhooks/\${id}/reset_circuit\`, undefined, 'id')
  }

  /**
   * Send a test event to the webhook's callback now and report what it did. The event has
   * topic \`webhooks.test\`, \`test: true\` and no payment, and is signed and delivered like a
   * real one (same SSRF guard and headers). Synchronous, one attempt, not logged in
   * \`eventCallbacks\` and not counted by the circuit breaker; works on a disabled webhook.
   * Resolves whether or not the endpoint accepted it — read \`delivered\`.
   */
  test(id: string): Promise<WebhookTestResult> {
    return this.http.post(path\`/webhooks/\${id}/test\`, {}, 'object')
  }

  /** List delivery attempts for a webhook. */
  eventCallbacks(id: string, params?: ListEventCallbacksParams): Promise<PaginatedResponse<EventCallback>> {
    return this.http.getPaginated(path\`/webhooks/\${id}/event_callbacks\` + buildQuery(params))
  }

  /**
   * POST /webhooks/:id/event_callbacks/:callback_id/redeliver — replay one recorded
   * delivery (202, \`{ status: 'queued' }\`).
   *
   * The recovery lever for events lost while the circuit breaker was open: the gateway
   * re-sends THAT delivery's stored payload verbatim — same embedded event \`id\`, so a
   * receiver that already processed it deduplicates — under a fresh timestamped
   * signature. \`callbackId\` is an \`EventCallback.id\` from eventCallbacks().
   *
   * Preconditions, because the replay is ASYNC and goes through the ordinary delivery job:
   * - The webhook must be active with a closed circuit. A disabled or circuit-open
   *   webhook drops the replay silently, like any delivery — the 202 only means queued.
   *   Call resetCircuit() first: it closes the circuit AND clears a manual disable,
   *   whereas enable() only clears the disable and leaves an open circuit open.
   * - The callback must belong to this webhook and carry a stored payload: an unknown or
   *   foreign callback id, or a row recorded before payloads were stored, answers 404.
   *   Delivery rows are purged after the gateway's retention window, so very old
   *   deliveries cannot be replayed either.
   */
  redeliver(id: string, callbackId: string): Promise<{ status: 'queued' }> {
    return this.http.post(path\`/webhooks/\${id}/event_callbacks/\${callbackId}/redeliver\`, {}, 'object')
  }

  delete(id: string): Promise<void> {
    return this.http.delete(path\`/webhooks/\${id}\`, 'nothing')
  }
}
${BUILD_QUERY}`

const PAYOUT_DESTINATIONS = `${FILE_HEADER}
import type { HttpClient } from '../core/http.js'
import { path } from '../core/path.js'
import type {
  CreatePayoutDestinationRequest,
  PaginatedResponse,
  PayoutDestination,
  PayoutDestinationStatus,
  PayoutEvent,
  PayoutReserves,
  UpdatePayoutDestinationRequest,
} from './types.js'

/**
 * The statement \`confirm_details: true\` records (POST /payout_destinations, and a PATCH that
 * changes the minimum): show \`text\` to the merchant and send the flag only once they
 * have made the check. A new wording gets a new \`version\` on the gateway.
 */
export const PAYOUT_DETAILS_CONFIRMATION = {
  version: 'details_v1',
  text: "I have checked the address, network, token and minimum deposit on the venue's deposit page and confirm they are correct. Funds sent to a wrong address or network, or below the venue's minimum, may be permanently lost and cannot be recovered by rail0.",
} as const

/**
 * The local half of the minimum rule, for callers the type cannot hold (plain JS, \`as\`
 * casts): a blank \`min_amount\` is never sent, nor one beside \`no_minimum: true\`, and a
 * registration must state one of them — the SDK never picks for the merchant. Throws before
 * any request; the gateway enforces the same (\`minimum_required\`, \`minimum_conflict\`).
 */
function checkMinimum(
  params: { min_amount?: string | undefined; no_minimum?: boolean | undefined },
  create: boolean,
): void {
  const figure = params.min_amount
  if (figure !== undefined && figure.trim() === '') {
    throw new Error('min_amount may not be blank — send no_minimum: true when the venue has none')
  }
  if (figure !== undefined && params.no_minimum === true) {
    throw new Error('send either min_amount or no_minimum: true, not both')
  }
  if (create && figure === undefined && params.no_minimum !== true) {
    throw new Error(
      "state the venue's deposit minimum: min_amount (base units) or no_minimum: true when it has none",
    )
  }
}

/**
 * A destination's label is required on create and never blank on update (when given).
 * Throws before any request; the gateway enforces the same (\`label_required\`) and also
 * refuses a label another live destination of the account has (\`payout_destination_label_taken\`).
 */
function checkLabel(params: { label?: string | undefined }, create: boolean): void {
  const label = params.label
  if (label === undefined ? create : label.trim() === '') {
    throw new Error('label required — name the destination (unique per account)')
  }
}

export interface ListPayoutDestinationsParams {
  /** Restrict to one wallet (uuid). */
  wallet_id?: string
  status?: PayoutDestinationStatus
  /** \`true\` lists deleted destinations too (left out by default). */
  include_deleted?: boolean
  sort?: string
  /** 1-based page number, bounded 1..1,000,000 — the gateway answers 400 outside that range. */
  page?: number
  per_page?: number
}

/** Offset paging for an audit trail (newest first; \`per_page\` defaults to 25, at most 100). */
export interface ListPayoutEventsParams {
  /** 1-based page number, bounded 1..1,000,000 — the gateway answers 400 outside that range. */
  page?: number
  per_page?: number
}

/**
 * Payout destinations (JWT): the deposit addresses — at an exchange, Circle Mint, another
 * wallet — the account's wallets cash out to. Each is bound to ONE chain and ONE token,
 * by design: an exchange credits only the network it issued the address for.
 *
 * Lifecycle: \`create\` (born \`unverified\`) → a \`proof\` payout (\`payouts.prepare({
 * destination_id, purpose: 'proof' })\`) → once the venue credited it, \`confirm\` (now
 * \`verified\`, fires \`payout_destinations.verified\`). Until then the destination may
 * receive the proof amount at most (\`payout_destination_unverified\`).
 *
 * The reserves are decided per payout, not stored on the destination: \`reserves\` shows
 * what a payout would keep back now, and \`payouts.prepare\` takes \`keep_refund_reserve\` /
 * \`keep_gas_reserve\` to opt out of either.
 *
 * Reads are account-wide; writes act for the destination's own wallet (403
 * \`not_your_wallet\` otherwise), except that any wallet of the account may disable one.
 * A deactivated account is read-only (403 \`account_deactivated\`).
 */
export class PayoutDestinationsResource {
  constructor(private readonly http: HttpClient) {}

  /** List the account's destinations (deleted ones only with \`include_deleted: true\`). */
  list(params?: ListPayoutDestinationsParams): Promise<PaginatedResponse<PayoutDestination>> {
    return this.http.getPaginated(\`/payout_destinations\${buildQuery(params)}\`)
  }

  /**
   * Register a destination for the session's own wallet (201, \`unverified\`).
   *
   * \`label\` is required and unique per account (case-insensitive; a blank one is refused
   * locally, 422 \`label_required\` from the gateway; one already in use is 409
   * \`payout_destination_label_taken\`). \`confirm_details: true\` is required — the merchant's statement of
   * \`PAYOUT_DETAILS_CONFIRMATION.text\`; never set it on their behalf. Exactly one of
   * \`min_amount\` or \`no_minimum: true\` is required as well (checked locally before the
   * request; 422 \`minimum_required\` / \`minimum_conflict\` from the gateway). Refused: the zero
   * address, the wallet itself, and every contract the gateway knows on the chain (422
   * \`payout_destination_*\`); a second destination for the same token and chain on a
   * wallet — one per payment method — (409 \`payout_destination_exists\`).
   */
  async create(params: CreatePayoutDestinationRequest): Promise<PayoutDestination> {
    checkLabel(params, true)
    checkMinimum(params, true)
    return this.http.post('/payout_destinations', params, 'id')
  }

  get(id: string): Promise<PayoutDestination> {
    return this.http.get(path\`/payout_destinations/\${id}\`, 'id')
  }

  /**
   * Update the label, minimum or \`active\` flag. A label is never blank (refused locally)
   * and unique per account (409 \`payout_destination_label_taken\`). Changing \`min_amount\` needs
   * \`confirm_details: true\` (422 \`confirmation_required\` otherwise, nothing written) and
   * may not be blank (refused locally) — \`no_minimum: true\` removes the minimum, never with
   * \`min_amount\` beside it; raising it above the latest proof's amount takes the verification away. \`active:
   * false\` cancels an unsigned pending payout to it, and is refused 409
   * \`payout_already_signed\` while a signed one is pending.
   */
  async update(id: string, params: UpdatePayoutDestinationRequest): Promise<PayoutDestination> {
    checkLabel(params, false)
    checkMinimum(params, false)
    return this.http.patch(path\`/payout_destinations/\${id}\`, params, 'id')
  }

  /**
   * Delete the destination (soft): it leaves the lists and its address and label may be
   * registered again, while its payouts and audit trail still name it — \`get\` and \`events\` still
   * read it, with \`deleted_at\` set and \`status\` \`disabled\`. An unsigned pending payout
   * to it is cancelled; a signed one refuses the delete (409 \`payout_already_signed\`). Only
   * the destination's own wallet may delete it; an already deleted one is 404.
   */
  delete(id: string): Promise<PayoutDestination> {
    return this.http.delete<PayoutDestination>(path\`/payout_destinations/\${id}\`, 'id')
  }

  /**
   * What a payout to the destination would keep back in the wallet right now — the refund
   * reserve, the gas reserve (native-gas chains only) and the transfer's own gas allowance
   * — and \`available\`, what \`amount: "all"\` moves with both reserves kept. Computed live
   * from the wallet's payments and the chain's fees (two chain reads; 502 when the chain
   * cannot be read). A deleted destination still reads.
   */
  reserves(id: string): Promise<PayoutReserves> {
    return this.http.get(path\`/payout_destinations/\${id}/reserves\`, 'object')
  }

  /**
   * Attest that the venue credited the proof transfer: the destination becomes
   * \`verified\`. The proof must be \`confirmed\` on-chain first (422
   * \`payout_destination_proof_missing\`) — check the credit at the venue, not here.
   */
  confirm(id: string): Promise<PayoutDestination> {
    return this.http.post(path\`/payout_destinations/\${id}/confirm\`, {}, 'id')
  }

  /** The destination's audit trail — its own events and its payouts', newest first. */
  events(id: string, params?: ListPayoutEventsParams): Promise<PaginatedResponse<PayoutEvent>> {
    return this.http.getPaginated(path\`/payout_destinations/\${id}/events\` + buildQuery(params))
  }
}
${BUILD_QUERY}`

const PAYOUTS = `${FILE_HEADER}
import { PayoutSubmitError } from '../core/error.js'
import type { HttpClient } from '../core/http.js'
import { followCursor } from '../core/paginate.js'
import { path } from '../core/path.js'
import { type WaitOptions, waitUntilSettled } from '../core/wait.js'
import { type DigestSigner, signPayoutTransactionWith } from '../external-signer.js'
import { signPayoutTransaction } from '../signing.js'
import type { PayoutTxExpectation } from '../tx-verify.js'
import type {
  PaginatedResponse,
  Payout,
  PayoutEvent,
  PayoutPurpose,
  PayoutStatus,
  PreparePayoutRequest,
  SubmitByHashRequest,
  SubmitTransactionRequest,
} from './types.js'
import type { ListPayoutEventsParams } from './payout_destinations.js'

export interface ListPayoutsParams {
  destination_id?: string
  wallet_id?: string
  /** One status, or several: an array matches ANY of them and is sent comma-separated. */
  status?: PayoutStatus | PayoutStatus[]
  purpose?: PayoutPurpose
  /** Only payouts created at/after this ISO-8601 timestamp (inclusive). */
  created_from?: string
  /** Only payouts created at/before this ISO-8601 timestamp (inclusive). */
  created_to?: string
  /**
   * Cursor paging: \`''\` (sent, empty) for the first page, then the previous page's
   * \`meta.next_cursor\`. The gateway returns a cursor only when \`after\` is present. Walks the collection by
   * \`-created_at\` at a constant cost per page, with no total count; the last page has no
   * \`next_cursor\`. Not combinable with \`page\` or another \`sort\` (422 \`invalid_cursor\`).
   * Omit it for page-number paging.
   */
  after?: string
  /** e.g. \`-amount\` (numeric). Newest first by default. */
  sort?: string
  /** 1-based page number, bounded 1..1,000,000 — the gateway answers 400 outside that range. */
  page?: number
  per_page?: number
}

/**
 * What the caller knows about a payout beyond the record itself, held against it before
 * signing — see \`PayoutTxExpectation\`. \`prepareAndSubmit\` fills \`amount\` from its own
 * request.
 */
export type PayoutCheck = Omit<PayoutTxExpectation, 'payout'>

/**
 * Payouts (JWT): the on-chain leg of a merchant cash-out — an ERC-20 \`transfer\` from one
 * of the account's wallets to a payout destination. The gateway builds the transfer; the
 * merchant's wallet signs it. It never holds funds, keys or fiat.
 *
 * Two ways to send a prepared payout:
 * - sign offline and \`submit\` the raw bytes (the gateway stores them, then broadcasts;
 *   \`resend\` re-broadcasts the same bytes) — \`signAndSubmit\` / \`prepareAndSubmit\` do this
 *   with a private key, verifying the transfer first;
 * - broadcast from the wallet yourself and report the hash with \`submitByHash\`.
 *
 * One pending payout per destination: a re-prepare replaces it while unsigned; once
 * signed it is resent, never re-prepared (409 \`payout_already_signed\`). Settlement fires
 * \`payouts.confirmed\` / \`payouts.failed\`.
 */
export class PayoutsResource {
  constructor(private readonly http: HttpClient) {}

  /** The account's payout history, newest first. */
  list(params?: ListPayoutsParams): Promise<PaginatedResponse<Payout>> {
    return this.http.getPaginated(\`/payouts\${buildQuery(params)}\`)
  }

  /**
   * Every payout matching the filters, newest first, as an async iterator: pages are fetched
   * by cursor as the loop asks for them, 100 at a time unless \`per_page\` says otherwise.
   * \`after\` starts from a cursor you kept. \`page\` is refused.
   *
   * \`\`\`ts
   * for await (const payout of client.payouts.listAll({ status: 'confirmed' })) handle(payout)
   * \`\`\`
   */
  listAll(params: Omit<ListPayoutsParams, 'page'> = {}): AsyncGenerator<Payout, void, undefined> {
    return followCursor((p) => this.list(p), { per_page: 100, ...params }, params.after ?? '')
  }

  get(id: string): Promise<Payout> {
    return this.http.get(path\`/payouts/\${id}\`, 'id')
  }

  /**
   * Poll the payout until it is \`confirmed\` or \`failed\`, and return it as last read.
   *
   * It says that nothing is moving any more, NOT that the operation succeeded: read
   * \`status\` and \`error_code\` for that. Reads at once, then every
   * \`interval\` ms (3 000); a read that gets no answer, a 429 (its \`Retry-After\` is
   * honoured) or a 5xx is made again, any other error is raised. After \`timeout\` ms
   * (300 000) it rejects with a \`WaitTimeoutError\` carrying the last payout read; the
   * operation may still complete.
   */
  waitUntilSettled(id: string, options?: WaitOptions): Promise<Payout> {
    return waitUntilSettled<Payout>(this.http, id, path\`/payouts/\${id}\`, (p) => p.status === 'confirmed' || p.status === 'failed', options)
  }

  /** The payout's audit trail, newest first. */
  events(id: string, params?: ListPayoutEventsParams): Promise<PaginatedResponse<PayoutEvent>> {
    return this.http.getPaginated(path\`/payouts/\${id}/events\` + buildQuery(params))
  }

  /**
   * Build the unsigned transfer (201 new, 200 re-prepared). Returns the Payout with
   * \`unsigned_transaction\` beside its decoded intent (\`chain_id\`, \`token\`, \`address\`,
   * \`amount\`) — verify before signing (\`signPayoutTransaction\` always does).
   *
   * Refused: \`payout_destination_unverified\` (more than the proof before \`confirm\`),
   * \`payout_below_minimum\`, \`insufficient_balance\` (names what is available after the
   * reserves kept), \`payout_limit_reached\`, \`payout_destination_disabled\`, 409
   * \`payout_already_signed\`.
   */
  prepare(params: PreparePayoutRequest): Promise<Payout> {
    return this.http.post('/payouts/prepare', params, 'id')
  }

  /**
   * Submit the signed transfer; the gateway stores it with its hash, then broadcasts
   * (202, \`submitted\`). A node refusal is a 502 and leaves the row \`pending\` with
   * \`signed: true\` — \`resend\` it.
   */
  submit(id: string, params: SubmitTransactionRequest): Promise<Payout> {
    return this.http.post(path\`/payouts/\${id}/submit\`, params, 'id')
  }

  /** Re-broadcast the stored signed transfer — same bytes, same nonce, same hash (202). */
  resend(id: string): Promise<Payout> {
    return this.http.post(path\`/payouts/\${id}/resend\`, {}, 'id')
  }

  /**
   * Cancel an UNSIGNED pending payout (now \`failed\` / \`cancelled\`, fires
   * \`payouts.failed\`). A signed one is 409 \`payout_already_signed\`: its transaction may
   * still be mined — resend it, or replace its nonce from the wallet.
   */
  cancel(id: string): Promise<Payout> {
    return this.http.post(path\`/payouts/\${id}/cancel\`, {}, 'id')
  }

  /**
   * Record a transfer the wallet broadcast itself (202, \`submitted\`). A hash a node
   * already has must be THIS transfer (\`foreign_transfer_hash\` otherwise). Also revives a
   * payout failed \`submission_timeout\` or \`dropped\` with a late or replacement hash.
   */
  submitByHash(id: string, params: SubmitByHashRequest): Promise<Payout> {
    return this.http.post(path\`/payouts/\${id}/submitted\`, params, 'id')
  }

  /**
   * Verify, sign and submit a prepared payout with a private key, or a \`DigestSigner\` for a
   * key held elsewhere (a KMS) — the transfer is held
   * to the payout's decoded intent and to \`check\` (\`signPayoutTransaction\`) BEFORE the key
   * touches it; a mismatch rejects with \`refusing to sign: …\` and nothing is sent.
   */
  async signAndSubmit(
    payout: Payout,
    key: \`0x\${string}\` | Uint8Array | DigestSigner,
    check?: PayoutCheck,
  ): Promise<Payout> {
    const signed = await signTransfer(payout.unsigned_transaction, key, {
      ...check,
      payout,
    })
    return this.submit(payout.id, { signed_transaction: signed })
  }

  /**
   * Prepare, verify, sign and submit in one call. The prepared payout is held to
   * \`params.destination_id\` and, for a decimal \`amount\`, to that amount exactly — which
   * needs \`check.decimals\` (the token's scale, from your own records: a scale the gateway
   * reported could inflate the amount). For \`"all"\` or a proof the gateway decides the
   * amount: pass \`check.maxAmount\` to cap it. Pass \`check.destination\` to hold the payout
   * to the destination's chain, token and address too.
   *
   * A submit that fails rejects with a \`PayoutSubmitError\` naming the payout: check it
   * before sending another one.
   */
  async prepareAndSubmit(
    params: PreparePayoutRequest,
    key: \`0x\${string}\` | Uint8Array | DigestSigner,
    check?: PayoutCheck,
  ): Promise<Payout> {
    const payout = await this.prepare(params)
    if (payout.destination_id !== params.destination_id) {
      throw new Error(
        \`refusing to sign: the gateway prepared a payout to destination \${payout.destination_id}, not \${params.destination_id}\`,
      )
    }
    const wantPurpose = params.purpose ?? 'payout'
    if (payout.purpose !== wantPurpose) {
      throw new Error(\`refusing to sign: the gateway prepared a \${payout.purpose}, not a \${wantPurpose}\`)
    }
    const amount = 'amount' in params ? params.amount : undefined
    const signed = await signTransfer(payout.unsigned_transaction, key, {
      ...check,
      ...(amount !== undefined ? { amount } : {}),
      payout,
    })
    try {
      return await this.submit(payout.id, { signed_transaction: signed })
    } catch (err) {
      // The caller never saw this payout: without its id a lost answer leaves nothing to check.
      throw new PayoutSubmitError(payout.id, err)
    }
  }
}

/** The checked payout signer for either kind of key. */
function signTransfer(
  unsignedTransaction: string | null | undefined,
  key: \`0x\${string}\` | Uint8Array | DigestSigner,
  expectation: PayoutTxExpectation,
): string | Promise<string> {
  return typeof key === 'string' || key instanceof Uint8Array
    ? signPayoutTransaction(unsignedTransaction, key, expectation)
    : signPayoutTransactionWith(unsignedTransaction, key, expectation)
}
${BUILD_QUERY}`

const CHAINS = `${FILE_HEADER}
import type { HttpClient } from '../core/http.js'
import type { Blockchain } from './types.js'

export type { Blockchain } from './types.js'

export interface ListChainsParams {
  /** Filter by network type ("testnet" or "mainnet"). */
  network_type?: string
  /** Filter by native symbol (case-insensitive, e.g. "ETH"). */
  symbol?: string
}

export class ChainsResource {
  constructor(private readonly http: HttpClient) {}

  /** List active blockchains supported by RAIL0, optionally filtered. */
  list(params?: ListChainsParams): Promise<Blockchain[]> {
    return this.http.get(\`/blockchains\${buildQuery(params)}\`, 'list')
  }
}

/**
 * Pick ONE chain from a \`chains.list()\` result by slug or by numeric chain id — so a
 * caller can say \`arc\` instead of \`5042002\`.
 *
 * - A number, or a string of digits, matches \`chain_id\`.
 * - Anything else matches \`slug\`, case-insensitively (after trimming). A slug is shared
 *   by a chain's testnet and mainnet and unique only per \`network_type\`; a gateway serves
 *   one network class, so its own list has one match — but a list that mixes both classes
 *   can have two, and that is an error rather than a guess.
 *
 * Throws when nothing matches (the message names the available slugs) or when a slug is
 * ambiguous (the message names the matching chain ids and network types).
 */
export function resolveChain(blockchains: readonly Blockchain[], ref: string | number): Blockchain {
  const raw = typeof ref === 'number' ? String(ref) : ref.trim()
  if (raw === '') throw new Error('resolveChain: empty chain reference')
  const byId = /^[0-9]+$/.test(raw)
  const needle = raw.toLowerCase()
  const matches = blockchains.filter((b) =>
    byId ? b.chain_id === Number(raw) : (b.slug ?? '').toLowerCase() === needle,
  )
  if (matches.length === 1) return matches[0] as Blockchain
  if (matches.length > 1) {
    const which = matches.map((b) => \`\${b.chain_id} (\${b.network_type ?? 'unknown network'})\`).join(', ')
    throw new Error(
      \`resolveChain: "\${raw}" is ambiguous — it matches chains \${which}; filter the list by network_type or pass the chain id\`,
    )
  }
  const slugs = [...new Set(blockchains.map((b) => b.slug).filter((s): s is string => !!s))].sort()
  throw new Error(
    \`resolveChain: no chain matches \${byId ? 'chain id' : 'slug'} "\${raw}" — available slugs: \${slugs.length ? slugs.join(', ') : '(none)'}\`,
  )
}
${BUILD_QUERY}`

const TOKENS = `${FILE_HEADER}
import type { HttpClient } from '../core/http.js'
import type { Token } from './types.js'

export type { Token } from './types.js'

export class TokensResource {
  constructor(private readonly http: HttpClient) {}

  /**
   * List tokens, optionally filtered by chain, symbol and/or active flag.
   *
   * Returns EVERY token by default, retired ones included — a payment references
   * its token address forever, so resolving a historical payment needs them, and
   * each carries \`active\`. Pass \`active: true\` on a path that must only offer
   * what a NEW payment can use.
   *
   * @param chain_id Chain ID to filter by. Omit or 0 for all chains.
   * @param symbol   Token symbol to filter by (case-insensitive, e.g. "USDC").
   * @param active   Filter by active flag; omit for every token.
   */
  list(chain_id?: number, symbol?: string, active?: boolean): Promise<Token[]> {
    return this.http.get(\`/tokens\${buildQuery({ chain_id: chain_id || undefined, symbol, active })}\`, 'list')
  }
}
${BUILD_QUERY}`

const DISPUTES = `${FILE_HEADER}
import type { HttpClient } from '../core/http.js'
import type { Dispute, PaginatedResponse } from './types.js'
import type { ListDisputesParams } from './payments.js'

/**
 * Account-level dispute list (requires JWT). Complements
 * PaymentsResource.disputes (one payment's open/close history): this surfaces
 * every dispute — open AND closed — across the caller's payments (as payer or
 * payee), each with its parent \`payment\` embedded. A closed dispute drops out
 * of the \`disputed\` filter on PaymentsResource.list (current-state) but still
 * appears here.
 */
export class DisputesResource {
  constructor(private readonly http: HttpClient) {}

  /** List the account's disputes (open and closed). */
  list(params?: ListDisputesParams): Promise<PaginatedResponse<Dispute>> {
    return this.http.getPaginated(\`/disputes\${buildQuery(params)}\`)
  }
}
${BUILD_QUERY}`

const ANALYTICS = `${FILE_HEADER}
import type { HttpClient } from '../core/http.js'
import type {
  Address,
  AnalyticsBucket,
  AnalyticsRow,
  AnalyticsSummary,
  PaymentMode,
  PaymentStatus,
} from './types.js'

/**
 * Shared query filters for every analytics endpoint. All optional; each narrows
 * the account's own payments (as payee). \`token\` + \`chain_id\` together scope
 * monetary volume to a single token, so sums never mix tokens/decimals.
 */
export interface AnalyticsFilters {
  mode?: PaymentMode
  status?: PaymentStatus
  /** Token address (0x…) — scopes volume to one token. */
  token?: Address
  chain_id?: number
  /** Only payments created at/after this ISO-8601 timestamp. */
  from?: string
  /** Only payments created at/before this ISO-8601 timestamp. */
  to?: string
  /**
   * Payee wallet address (0x…) — scopes analytics to that one wallet instead of
   * all the account's wallets. Must be one of the session account's wallets:
   * the gateway answers 403 otherwise, 400 if malformed.
   */
  payee?: Address
}

/** Time-bucket granularity for the timeseries endpoint (gateway default: "day"). */
export type AnalyticsInterval = 'day' | 'week' | 'month'
/** Dimension to aggregate by for the breakdown endpoint. */
export type AnalyticsDimension = 'token' | 'chain' | 'mode' | 'status' | 'operation'

/**
 * Merchant sales analytics (GET /analytics/*). Account-scoped and account-ONLY:
 * every endpoint needs a JWT with a non-null account — 401 without a token, 403
 * for an account-less (buyer) session. Results cover only the account's own
 * payments as payee, so a merchant only ever sees its own sales. Mirrors the
 * gateway's Analytics service rollups.
 */
export class AnalyticsResource {
  constructor(private readonly http: HttpClient) {}

  /** Headline KPIs: order counts, by-status counts, refund/dispute/failed rates, per-(token, chain) volume, and per-chain gas (also sliced by status and by operation). */
  summary(filters?: AnalyticsFilters): Promise<AnalyticsSummary> {
    return this.http.get(\`/analytics/summary\${buildQuery(filters)}\`, 'object')
  }

  /** Order count per time bucket (oldest first); single-token volume only when both token and chain are filtered. */
  timeseries(
    filters?: AnalyticsFilters,
    options?: { interval?: AnalyticsInterval },
  ): Promise<AnalyticsBucket[]> {
    return this.http.get(\`/analytics/timeseries\${buildQuery({ ...filters, interval: options?.interval })}\`, 'list')
  }

  /** Aggregate orders by a dimension. token/chain rows carry per-token volume; mode/status are counts only. */
  breakdown(
    filters: AnalyticsFilters | undefined,
    options: { by: AnalyticsDimension },
  ): Promise<AnalyticsRow[]> {
    return this.http.get(\`/analytics/breakdown\${buildQuery({ ...filters, by: options.by })}\`, 'list')
  }
}
${BUILD_QUERY}`

const HEALTH = `${FILE_HEADER}
import type { HttpClient } from '../core/http.js'
import type { Health } from './types.js'

export type { Health } from './types.js'

export class HealthResource {
  constructor(private readonly http: HttpClient) {}

  /** Report gateway liveness/readiness (DB, chain/contract counts). */
  get(): Promise<Health> {
    return this.http.get('/health', 'object')
  }
}
`

// ---------------------------------------------------------------------------
// Step 5 — src/dispute-reasons.ts (dispute-reason dictionary constants)
// ---------------------------------------------------------------------------

const DISPUTE_REASONS_FILE = resolve(root, 'src/dispute-reasons.ts')

/** The three dictionary schemas, and the constant each one is emitted as. */
const DISPUTE_REASON_SCHEMAS = [
  ['DisputeOpenReason', 'DISPUTE_OPEN_REASONS', 'Reasons a payer may open a dispute with.'],
  ['DisputeCloseReason', 'DISPUTE_CLOSE_REASONS', 'Reasons a payer may close a dispute with.'],
  [
    'DisputeSystemCloseReason',
    'DISPUTE_SYSTEM_CLOSE_REASONS',
    'Close reasons the protocol records on its own (a full refund auto-closing a dispute) — never sent.',
  ],
] as const

interface EnumSchema {
  enum?: unknown[]
  'x-enum-descriptions'?: unknown[]
  'x-enum-bytes32'?: unknown[]
}

/** Read the spec as JSON from the same source openapi-typescript used. */
async function loadSpec(
  url: URL,
): Promise<{ components?: { schemas?: Record<string, EnumSchema> } }> {
  if (url.protocol === 'file:') return JSON.parse(await readFile(fileURLToPath(url), 'utf-8'))
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Cannot fetch schema ${url}: HTTP ${res.status}`)
  return res.json()
}

/**
 * Turn one dictionary schema into its entries. The gateway publishes a code list
 * (`enum`) with two parallel arrays aligned BY INDEX — `x-enum-descriptions` and
 * `x-enum-bytes32` — so the generator refuses a spec whose arrays differ in length,
 * and recomputes every bytes32 as keccak256("rail0.dispute.<code>"): a misaligned or
 * stale spec fails the build here instead of shipping a constant that maps a code
 * to another code's on-chain value.
 */
function disputeReasonEntries(
  name: string,
  schema: EnumSchema | undefined,
): { code: string; description: string; bytes32: string }[] {
  const codes = schema?.enum
  const descriptions = schema?.['x-enum-descriptions']
  const hashes = schema?.['x-enum-bytes32']
  if (!Array.isArray(codes) || !Array.isArray(descriptions) || !Array.isArray(hashes)) {
    throw new Error(`${name}: enum, x-enum-descriptions and x-enum-bytes32 are all required`)
  }
  if (descriptions.length !== codes.length || hashes.length !== codes.length) {
    throw new Error(`${name}: enum and its x-enum-* arrays differ in length`)
  }
  return codes.map((code, i) => {
    const bytes32 = String(hashes[i]).toLowerCase()
    const expected = `0x${bytesToHex(keccak_256(new TextEncoder().encode(`rail0.dispute.${code}`)))}`
    if (bytes32 !== expected) {
      throw new Error(
        `${name}.${code}: x-enum-bytes32 ${bytes32} is not keccak256("rail0.dispute.${code}")`,
      )
    }
    return { code: String(code), description: String(descriptions[i]), bytes32 }
  })
}

async function generateDisputeReasons(): Promise<void> {
  const spec = await loadSpec(schemaSource())
  const schemas = spec.components?.schemas ?? {}
  const blocks = DISPUTE_REASON_SCHEMAS.map(([schema, constant, doc]) => {
    const rows = disputeReasonEntries(schema, schemas[schema])
      .map(
        (e) =>
          `  { code: ${JSON.stringify(e.code)}, description: ${JSON.stringify(e.description)}, bytes32: ${JSON.stringify(e.bytes32)} },`,
      )
      .join('\n')
    return `/** ${doc} */\nexport const ${constant}: readonly DisputeReasonEntry<${schema}>[] = [\n${rows}\n]`
  })
  const out = `${FILE_HEADER}
//
// The dispute-reason dictionary (rail0-gateway#381), emitted from the x-enum-descriptions
// and x-enum-bytes32 arrays of the gateway OpenAPI — build-time constants, no gateway call.
import type {
  Bytes32,
  DisputeCloseReason,
  DisputeOpenReason,
  DisputeSystemCloseReason,
} from './resources/types.js'

/** One dictionary entry: the code, its English description and its on-chain bytes32. */
export interface DisputeReasonEntry<C extends string = string> {
  readonly code: C
  readonly description: string
  /** keccak256("rail0.dispute.<code>"), lowercase 0x-hex. */
  readonly bytes32: Bytes32
}

/** What the gateway reports as the description of a non-zero reason outside the dictionary. */
export const UNRECOGNISED_DISPUTE_REASON = 'Unrecognised reason'

/** What the gateway reports as the description of the zero bytes32 — no reason given. */
export const NO_DISPUTE_REASON = 'No reason given'

${blocks.join('\n\n')}

/**
 * Look up a dispute reason by code (\`'not_received'\`) or by bytes32 (hex, any case).
 * \`side\` picks the dictionary: \`'open'\` searches DISPUTE_OPEN_REASONS, \`'close'\`
 * searches DISPUTE_CLOSE_REASONS and the system DISPUTE_SYSTEM_CLOSE_REASONS. It is
 * required because the sides overlap — \`other\` is the same code and bytes32 on both,
 * with a different description. Undefined when the value is outside the dictionary:
 * the zero bytes32 (no reason given — render NO_DISPUTE_REASON) or a non-zero value
 * from a direct contract call (render UNRECOGNISED_DISPUTE_REASON or the raw bytes32).
 */
export function lookupDisputeReason(
  value: string | null | undefined,
  side: 'open',
): DisputeReasonEntry<DisputeOpenReason> | undefined
export function lookupDisputeReason(
  value: string | null | undefined,
  side: 'close',
): DisputeReasonEntry<DisputeCloseReason | DisputeSystemCloseReason> | undefined
export function lookupDisputeReason(
  value: string | null | undefined,
  side: 'open' | 'close',
): DisputeReasonEntry | undefined {
  if (!value) return undefined
  const needle = value.toLowerCase()
  const dictionary: readonly DisputeReasonEntry[] =
    side === 'open' ? DISPUTE_OPEN_REASONS : [...DISPUTE_CLOSE_REASONS, ...DISPUTE_SYSTEM_CLOSE_REASONS]
  return dictionary.find((r) => r.code === value || r.bytes32 === needle)
}
`
  await writeFile(DISPUTE_REASONS_FILE, out, 'utf-8')
  console.log(`Generated: ${DISPUTE_REASONS_FILE}`)
}

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

async function writeResource(name: string, content: string): Promise<void> {
  const outPath = resolve(RESOURCES_DIR, name)
  await writeFile(outPath, content, 'utf-8')
  console.log(`Generated: ${outPath}`)
}

await generateApiTypes()
await mkdir(RESOURCES_DIR, { recursive: true })
await writeFile(resolve(RESOURCES_DIR, 'types.ts'), TYPES, 'utf-8')
console.log(`Generated: ${resolve(RESOURCES_DIR, 'types.ts')}`)
await writeResource('accounts.ts', ACCOUNTS)
await writeResource('payments.ts', PAYMENTS)
await writeResource('disputes.ts', DISPUTES)
await writeResource('wallets.ts', WALLETS)
await writeResource('payment_methods.ts', PAYMENT_METHODS)
await writeResource('webhooks.ts', WEBHOOKS)
await writeResource('events.ts', EVENTS)
await writeResource('payout_destinations.ts', PAYOUT_DESTINATIONS)
await writeResource('payouts.ts', PAYOUTS)
await writeResource('chains.ts', CHAINS)
await writeResource('tokens.ts', TOKENS)
await writeResource('analytics.ts', ANALYTICS)
await writeResource('health.ts', HEALTH)
await generateDisputeReasons()

console.log('Done.')
