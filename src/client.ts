import { HttpClient, type HttpClientOptions } from './core/http.js'
import { AccountsResource } from './resources/accounts.js'
import { AnalyticsResource } from './resources/analytics.js'
import { AuthResource } from './resources/auth.js'
import { ChainsResource } from './resources/chains.js'
import { DisputesResource } from './resources/disputes.js'
import { EventsResource } from './resources/events.js'
import { HealthResource } from './resources/health.js'
import { PaymentMethodsResource } from './resources/payment_methods.js'
import { PaymentsResource } from './resources/payments.js'
import { PayoutDestinationsResource } from './resources/payout_destinations.js'
import { PayoutsResource } from './resources/payouts.js'
import { TokensResource } from './resources/tokens.js'
import { WalletsResource } from './resources/wallets.js'
import { WebhooksResource } from './resources/webhooks.js'

export type Rail0ClientOptions = HttpClientOptions

export class Rail0Client {
  private readonly http: HttpClient
  readonly auth: AuthResource
  readonly chains: ChainsResource
  readonly tokens: TokensResource
  readonly payments: PaymentsResource
  readonly disputes: DisputesResource
  readonly accounts: AccountsResource
  readonly wallets: WalletsResource
  readonly paymentMethods: PaymentMethodsResource
  readonly webhooks: WebhooksResource
  readonly events: EventsResource
  readonly payoutDestinations: PayoutDestinationsResource
  readonly payouts: PayoutsResource
  readonly analytics: AnalyticsResource
  readonly health: HealthResource

  constructor(options: Rail0ClientOptions) {
    this.http = options instanceof HttpClient ? options : new HttpClient(options)
    this.auth = new AuthResource(this.http)
    this.chains = new ChainsResource(this.http)
    this.tokens = new TokensResource(this.http)
    this.payments = new PaymentsResource(this.http)
    this.disputes = new DisputesResource(this.http)
    this.accounts = new AccountsResource(this.http)
    this.wallets = new WalletsResource(this.http)
    this.paymentMethods = new PaymentMethodsResource(this.http)
    this.webhooks = new WebhooksResource(this.http)
    this.events = new EventsResource(this.http)
    this.payoutDestinations = new PayoutDestinationsResource(this.http)
    this.payouts = new PayoutsResource(this.http)
    this.analytics = new AnalyticsResource(this.http)
    this.health = new HealthResource(this.http)
  }

  /**
   * This client with one more way to cancel: every call made through the returned client, and
   * its waits, reject with `signal`'s reason once it aborts. Cancels one call or a group of
   * them, beside the client's own `signal`.
   *
   * ```ts
   * const controller = new AbortController()
   * const page = client.withSignal(controller.signal).payments.list()
   * controller.abort() // the user left the page
   * ```
   *
   * The session is the same one: a login, a logout or `setAuthToken` on either holds for both.
   * A cancelled write may have been carried out all the same: read the resource back.
   */
  withSignal(signal: AbortSignal): Rail0Client {
    // The constructor takes a ready HttpClient too; only this method passes one.
    return new Rail0Client(this.http.withSignal(signal) as unknown as Rail0ClientOptions)
  }

  /**
   * Set (or clear) the Bearer token used for every subsequent request across all
   * resources. Call after `auth.login()` to authenticate a long-lived client
   * without reconstructing it; pass null/undefined to sign out.
   */
  setAuthToken(token: string | null | undefined): void {
    this.http.setAuthToken(token)
  }
}
