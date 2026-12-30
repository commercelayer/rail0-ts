export { formatAmount, toBaseUnits } from './amounts.js'
export type { Rail0ClientOptions } from './client.js'
export { Rail0Client } from './client.js'
// ── Rate-limit backoff ───────────────────────────────────────────────────
export type { ThrottleDelayArgs } from './core/backoff.js'
export { throttleDelayMs } from './core/backoff.js'
// ── Errors & logging ─────────────────────────────────────────────────
export {
  describeError,
  PayoutSubmitError,
  Rail0ApiError,
  RedirectRefusedError,
  UnexpectedResponseError,
  WaitTimeoutError,
} from './core/error.js'
export type { LogEntry, Logger } from './core/http.js'
export { debugLogger } from './core/http.js'
export type { WaitOptions } from './core/wait.js'
// ── Dispute-reason dictionary (build-time constants) ─────────────────
export type { DisputeReasonEntry } from './dispute-reasons.js'
export {
  DISPUTE_CLOSE_REASONS,
  DISPUTE_OPEN_REASONS,
  DISPUTE_SYSTEM_CLOSE_REASONS,
  lookupDisputeReason,
  NO_DISPUTE_REASON,
  UNRECOGNISED_DISPUTE_REASON,
} from './dispute-reasons.js'
// ── Signing with a key held elsewhere ────────────────────────────────
export type {
  DigestSigner,
  Eip1193Provider,
  RawSignature,
  Signer,
  WalletSigner,
} from './external-signer.js'
export {
  browserWalletSigner,
  signPayoutTransactionWith,
  signSigningPayloadWith,
  signTransactionWith,
} from './external-signer.js'
export { AccountsResource } from './resources/accounts.js'
export type {
  AnalyticsDimension,
  AnalyticsFilters,
  AnalyticsInterval,
} from './resources/analytics.js'
export { AnalyticsResource } from './resources/analytics.js'
export type { AuthResponse, SiweMessageParams } from './resources/auth.js'
export {
  AuthResource,
  addressFromPrivateKey,
  buildSiweMessage,
  CLAIM_STATEMENT,
  checksumAddress,
  LOGIN_STATEMENT,
  personalSign,
  REVOKE_ALL_STATEMENT,
  WALLET_LINK_STATEMENT,
} from './resources/auth.js'
export { ChainsResource, resolveChain } from './resources/chains.js'
export { DisputesResource } from './resources/disputes.js'
export type { ListEventsParams } from './resources/events.js'
export { EventsResource } from './resources/events.js'
export { HealthResource } from './resources/health.js'
export type { PaymentMethodsQuery } from './resources/payment_methods.js'
export { PaymentMethodsResource } from './resources/payment_methods.js'
export type {
  IdempotentRequest,
  ListDisputesParams,
  ListPaymentsParams,
  ListTransactionsParams,
} from './resources/payments.js'
// ── Resources ────────────────────────────────────────────────────────
export { PaymentsResource } from './resources/payments.js'
export type {
  ListPayoutDestinationsParams,
  ListPayoutEventsParams,
} from './resources/payout_destinations.js'
export {
  PAYOUT_DETAILS_CONFIRMATION,
  PayoutDestinationsResource,
} from './resources/payout_destinations.js'
export type { ListPayoutsParams, PayoutCheck } from './resources/payouts.js'
export { PayoutsResource } from './resources/payouts.js'
export { TokensResource } from './resources/tokens.js'
// ── Types ────────────────────────────────────────────────────────────
export type {
  // Primitives
  Account,
  Address,
  AddWalletTokenRequest,
  // Analytics
  AnalyticsBucket,
  AnalyticsFailure,
  AnalyticsGas,
  AnalyticsGasSlice,
  AnalyticsRow,
  AnalyticsSummary,
  AnalyticsVolume,
  ApiErrorBody,
  AssetBalance,
  BalanceError,
  BalancePayout,
  Blockchain,
  BlockchainSettlement,
  Bytes32,
  ChainBalance,
  ChainContract,
  CircuitState,
  ClaimRequest,
  // Request bodies
  CreatePaymentRequest,
  CreatePayoutDestinationRequest,
  CreateWalletRequest,
  CreateWebhookRequest,
  // Generated internals (advanced use)
  components,
  Dispute,
  DisputeCloseReason,
  DisputeOpenReason,
  DisputeStatus,
  DisputeSystemCloseReason,
  // Signing
  EIP712Domain,
  EIP3009Message,
  EmailNotificationOptions,
  EmailNotificationTopic,
  Event,
  EventCallback,
  EventCallbackStatus,
  Health,
  HealthStatus,
  Nonce,
  operations,
  // Pagination & error
  PageMeta,
  PaginatedResponse,
  PayerSignatureRequest,
  // Domain models
  Payment,
  PaymentConfig,
  PaymentDetail,
  // Enums
  PaymentMethodWallet,
  PaymentMode,
  PaymentStatus,
  PaymentWindows,
  // Payouts
  Payout,
  PayoutDestination,
  PayoutDestinationEdits,
  PayoutDestinationStatus,
  PayoutEvent,
  PayoutEventAction,
  PayoutPurpose,
  PayoutReserves,
  PayoutStatus,
  PreparePayoutRequest,
  PrepareRequest,
  RefundReason,
  Session,
  SigningPayload,
  SignupRequest,
  SignupResponse,
  StoredTransactionOperation,
  SubmitTransactionRequest,
  Token,
  Transaction,
  TransactionOperation,
  TransactionStatus,
  Uint256String,
  UpdateAccountRequest,
  UpdatePaymentRequest,
  UpdatePayoutDestinationRequest,
  UpdateWalletRequest,
  UpdateWebhookRequest,
  Wallet,
  WalletBalances,
  WalletTokenHolding,
  WalletWithTokens,
  Webhook,
  WebhookTestResult,
  WebhookTopic,
  WebhookWithSecret,
} from './resources/types.js'
export type { ListWalletsParams, WalletBalancesParams } from './resources/wallets.js'
export { WalletsResource } from './resources/wallets.js'
export type { ListEventCallbacksParams, ListWebhooksParams } from './resources/webhooks.js'
export { WebhooksResource } from './resources/webhooks.js'
export type {
  Eip3009Signature,
  SignPaymentParams,
  SignTransferParams,
  TokenDomain,
  WithSigningPayload,
} from './signing.js'
// ── Signing ──────────────────────────────────────────────────────────
export {
  packSignature,
  signAuthorize,
  signCharge,
  signPayment,
  signPayoutTransaction,
  signReceiveWithAuthorization,
  signRefund,
  signSigningPayload,
  signTransaction,
  signTransferWithAuthorization,
} from './signing.js'
export type { StablecoinChain, StablecoinInfo, StablecoinSymbol } from './stablecoins.js'
// ── Stablecoin registry ──────────────────────────────────────────────
export { chainInfo, eip2612Tokens, eip3009Tokens, stablecoins } from './stablecoins.js'
// ── Pre-sign verification of a gateway-built transaction / authorization ─
export type {
  PayoutTxExpectation,
  Rail0Operation,
  SigningPayloadExpectation,
  TxExpectation,
} from './tx-verify.js'
export {
  canonicalOperation,
  ERC20_TRANSFER_SELECTOR,
  ERC20_TRANSFER_SIGNATURE,
  RAIL0_FUNCTION_SIGNATURES,
  RAIL0_SELECTORS,
  signerAddress,
  verifyPayoutTransaction,
  verifySigningPayload,
  verifyUnsignedTransaction,
} from './tx-verify.js'

// ── Webhook delivery verification ────────────────────────────────────
export type { VerifyWebhookOptions } from './webhook-signature.js'
export {
  expectedWebhookSignature,
  verifyWebhookSignature,
  WEBHOOK_SIGNATURE_HEADER,
  WEBHOOK_SIGNATURE_PREVIOUS_HEADER,
  WEBHOOK_TIMESTAMP_HEADER,
  WEBHOOK_TOLERANCE_SECONDS,
  WEBHOOK_TOPIC_HEADER,
} from './webhook-signature.js'
