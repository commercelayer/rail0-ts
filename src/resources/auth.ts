import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 } from '@noble/hashes/sha3.js'
import type { HttpClient } from '../core/http.js'
import { privateKeyBytes } from '../core/private-key.js'
import {
  personalMessageDigest,
  personalSignWith,
  type Signer,
  signerAddressOf,
} from '../external-signer.js'
import type { ClaimRequest, SignupRequest, SignupResponse } from './types.js'

// ================================================================
//  Types
// ================================================================

export interface AuthResponse {
  token: string
  address: string
  /**
   * The account owning the signed-in wallet, or null for an account-less
   * session. SIWE alone proves control of the address, so the gateway issues a
   * token even when the address is registered to no account (e.g. a buyer).
   * Clients that require an account must treat null as "not allowed".
   */
  accountId: string | null
  /** The account's human-readable name, or null for an account-less session. */
  name: string | null
  expiresAt: string
  /**
   * Whether the signed-in account holds the operator (administrators) grant. The
   * gateway sends the field only on an admin's session (Session::Admin), so a
   * standard login reads as false. Visibility only — enough to offer an admin area
   * at login; every gated route re-checks the grant on each request.
   */
  admin: boolean
}

/** Fields of the EIP-4361 message built by `buildSiweMessage`. */
export interface SiweMessageParams {
  /** RFC 4501 authority requesting the sign-in — HOST ONLY, no port, no scheme. */
  domain: string
  /**
   * The signing address, EIP-55 checksummed (see `addressFromPrivateKey`). EIP-4361
   * mandates the checksummed form and the strict verifiers (viem, siwe-js)
   * reject a lowercase address, so never pass one.
   */
  address: string
  /** RFC 3986 URI of the resource being signed in to. Its host must equal `domain`. */
  uri: string
  /** EIP-155 chain id the session is bound to. */
  chainId: number
  /** Single-use nonce from `POST /auth/nonces` (≥ 8 alphanumeric chars). */
  nonce: string
  /** Optional one-line assertion shown to the user. Must not contain a newline. */
  statement?: string
  /** ISO-8601 issue time; defaults to now. The gateway rejects a stale or future one. */
  issuedAt?: string
}

// ================================================================
//  EIP-4361 (SIWE) message
// ================================================================

/**
 * Build the canonical EIP-4361 message text to sign, byte-for-byte as the
 * gateway's parser expects it. Owned here rather than delegated to the `siwe`
 * npm package, which pulls all of `ethers` (~16 MB) in at module scope for this
 * one string.
 *
 * The layout is unforgiving, because the gateway parses it with a single regex
 * (ruby `siwe` 0.1.5: `…account:\n(0x…{40})\n\n((statement)\n)?\n URI: …`). The
 * statement slot is `\n{statement}\n` when present and a bare `\n` when absent —
 * which is why an omitted statement leaves TWO blank lines between the address
 * and `URI:`. Emitting one blank line there makes the regex miss and the gateway
 * answer `invalid_siwe` ("Could not parse SIWE message"). Joining the parts with
 * '\n' reproduces both cases exactly (the same construction the ruby gem uses).
 */
/**
 * The SIWE statement for signing in — `POST /auth`.
 *
 * Kept identical to rail0-go's and rail0-ruby's, so every SDK puts the same text
 * in front of the user for the same handshake.
 */
export const LOGIN_STATEMENT = 'Sign in to RAIL0'

/**
 * The SIWE statement for proving ownership of a wallet being registered —
 * `POST /accounts/:id/wallets`.
 *
 * A SEPARATE statement, and the separation is the security property rather than
 * cosmetic: the gateway binds each endpoint to exactly one of these
 * (Policy::SIWE_LOGIN_STATEMENT / SIWE_WALLET_LINK_STATEMENT) and refuses the
 * other with 422 `siwe_purpose_mismatch`. A login signature is handed out on
 * every sign-in, so a wallet-link endpoint that also accepted one would let
 * anyone holding a captured login proof bind that address to their OWN account.
 * Never collapse the two back into a single constant.
 */
export const WALLET_LINK_STATEMENT = 'Add this wallet to your RAIL0 account'

/**
 * The SIWE statement for revoking every session of an address — `POST /auth/revoke_all`.
 *
 * A third purpose, bound to its endpoint like the two above
 * (Policy::SIWE_REVOKE_ALL_STATEMENT), so a login or wallet-link proof cannot be replayed
 * to sign someone out everywhere, nor a revoke-all proof to sign in.
 */
export const REVOKE_ALL_STATEMENT = 'Sign out of RAIL0 everywhere'

/**
 * The SIWE statement for claiming the account of a sign-up or an invite — `POST /claim`.
 * Bound to its endpoint like the ones above.
 */
export const CLAIM_STATEMENT = 'Claim this RAIL0 merchant account with this wallet'

export function buildSiweMessage(params: SiweMessageParams): string {
  const statement =
    params.statement === undefined || params.statement === '' ? '\n' : `\n${params.statement}\n`
  return [
    `${params.domain} wants you to sign in with your Ethereum account:`,
    params.address,
    statement,
    `URI: ${params.uri}`,
    'Version: 1',
    `Chain ID: ${params.chainId}`,
    `Nonce: ${params.nonce}`,
    `Issued At: ${params.issuedAt ?? new Date().toISOString()}`,
  ].join('\n')
}

// ================================================================
//  Internal helpers
// ================================================================

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Derive the EIP-55 checksummed Ethereum address of a secp256k1 private key
 * (0x-prefixed or raw hex, 32 bytes): keccak-256 of the uncompressed public key,
 * last 20 bytes, then the EIP-55 mixed-case checksum.
 *
 * It does NOT format an existing address — it takes a KEY, and throws on anything that is
 * not one, an address included.
 */
export function addressFromPrivateKey(privateKeyHex: string): string {
  const privBytes = privateKeyBytes(privateKeyHex)
  const pubUncompressed = secp256k1.getPublicKey(privBytes, false) // 65 bytes: 0x04 || X || Y
  const pubHash = keccak_256(pubUncompressed.slice(1)) // hash of X || Y
  return withChecksum(bytesToHex(pubHash.slice(12))) // last 20 bytes
}

/** EIP-55 mixed-case form of 40 lowercase hex characters, `0x` added. */
function withChecksum(lower: string): string {
  const checkHash = keccak_256(new TextEncoder().encode(lower))
  let checksummed = ''
  for (let i = 0; i < lower.length; i++) {
    const c = lower[i] as string
    if (c >= 'a' && c <= 'f') {
      // nibble index: byte i>>1, high nibble if i is even
      const hashByte = checkHash[i >> 1] as number
      const nibble = i % 2 === 0 ? (hashByte >> 4) & 0xf : hashByte & 0xf
      checksummed += nibble >= 8 ? c.toUpperCase() : c
    } else {
      checksummed += c
    }
  }
  return `0x${checksummed}`
}

/**
 * @deprecated Renamed to {@link addressFromPrivateKey}: despite the name it derives an
 * address from a PRIVATE KEY rather than checksumming an address. Kept as an alias
 * with identical behaviour.
 */
export const checksumAddress: (privateKeyHex: string) => string = addressFromPrivateKey

/**
 * EIP-191 personal_sign: hash `\x19Ethereum Signed Message:\n<byteLen><message>`,
 * then sign with secp256k1. Returns 0x-prefixed 65-byte hex (r || s || v, v ∈ {27,28}).
 */
export function personalSign(privateKeyHex: string, message: string): string {
  const digest = personalMessageDigest(message)

  const privBytes = privateKeyBytes(privateKeyHex)
  // format:'recovered' → Uint8Array(65): recovery(1) || r(32) || s(32)
  const sig = secp256k1.sign(digest, privBytes, {
    format: 'recovered',
    lowS: true,
    prehash: false,
  }) as Uint8Array
  const recovery = sig[0] as number
  const r = sig.slice(1, 33)
  const s = sig.slice(33, 65)
  const v = recovery + 27
  // EIP-191 expects: r(32) || s(32) || v(1)
  const out = new Uint8Array(65)
  out.set(r, 0)
  out.set(s, 32)
  out[64] = v
  return `0x${bytesToHex(out)}`
}

/** The session body of `POST /auth` and `POST /claim`. */
interface SessionBody {
  token: string
  address: string
  account_id: string | null
  name: string | null
  expires_at: string
  admin?: boolean
}

// ================================================================
//  AuthResource
// ================================================================

export class AuthResource {
  constructor(private readonly http: HttpClient) {}

  /** POST /auth/nonces — issue a single-use SIWE nonce. */
  getNonce(): Promise<{ nonce: string; expiresAt: string }> {
    return this.http
      .post<{ nonce: string; expires_at: string }>('/auth/nonces', {}, 'nonce')
      .then((r) => ({ nonce: r.nonce, expiresAt: r.expires_at }))
  }

  /**
   * POST /auth/logout — end the session whose token this client carries.
   *
   * Per TOKEN, not per address: signing out one device leaves the others signed in.
   * Requires the session it revokes, so the client must be holding one.
   *
   * `revoked` is the outcome, not a formality. The gateway's denylist fails open by
   * design — a store outage must not sign out the whole platform — so `false` means
   * the token is STILL USABLE until its `exp` and the caller should treat its own
   * copy as compromised rather than assume the session is gone.
   */
  logout(): Promise<{ revoked: boolean }> {
    return this.http.post<{ revoked: boolean }>('/auth/logout', {}, 'object')
  }

  /**
   * POST /auth/revoke — revoke a token you hold, without it being this client's bearer.
   *
   * The equivalent of Commerce Layer's `POST /oauth/revoke` (RFC 7009): the token itself
   * is the proof, so no session is needed and this client's own token, if any, is left
   * alone. It is for a token kept elsewhere — a script, a backend, another machine, a
   * log — that `logout` cannot reach, since `logout` ends only the bearer. Same effect
   * as a logout with that token: it is refused `401 token_revoked` from then on, and a
   * write-mode token also ends the session it was minted from.
   *
   * Resolves for an expired, malformed, foreign or already-revoked token too: there is
   * nothing to revoke, and one answer keeps the route from telling which tokens are
   * live. The one failure worth handling is `503 token_store_unavailable` — the denylist
   * could not be written, so the token is STILL USABLE until its `exp`; retry.
   *
   * @param token - the JWT to revoke (a session or a write-mode token)
   */
  async revoke(token: string): Promise<void> {
    await this.http.post<Record<string, never>>('/auth/revoke', { token }, 'object')
  }

  /**
   * POST /auth/revoke_all — end EVERY session of an address, not just this one.
   *
   * The answer to a key you no longer trust. `logout` is per TOKEN, so a leaked key with
   * five live sessions needs five tokens you do not have; this is per ADDRESS and reaches
   * the ones you never saw. The gateway records a cutoff instant rather than enumerating
   * tokens, so a session minted a moment earlier is refused by its own `iat` — including
   * any the attacker is holding, and including this client's own.
   *
   * Authorized by a FRESH SIWE PROOF of the address, not by the session: whoever reacts to
   * a leaked key holds the wallet, not the stolen token. So it takes the key and the
   * gateway host, like {@link login}, and signs a message carrying
   * {@link REVOKE_ALL_STATEMENT}. It used to post an empty body — refused 400 on every
   * call — and to read `revoked`/`cutoff`, which the gateway never sent.
   *
   * `cutoffAt` is that instant, and the value worth logging: it says exactly which
   * sessions died, which a boolean cannot. Sign in again afterwards.
   *
   * @param key - private key (hex) of the address, or a {@link Signer} for it
   * @param domain - host of the API server, e.g. "api.rail0.xyz"
   * @param chainId - same meaning and default as {@link login}
   */
  async revokeAll(
    key: string | Signer,
    domain: string,
    chainId = 1,
  ): Promise<{ revokedAll: boolean; cutoffAt: string }> {
    const proof = await this.signProof(key, domain, chainId, REVOKE_ALL_STATEMENT)
    const r = await this.http.post<{ revoked_all: boolean; cutoff_at: string }>(
      '/auth/revoke_all',
      proof,
      'object',
    )
    return { revokedAll: r.revoked_all, cutoffAt: r.cutoff_at }
  }

  /**
   * POST /auth — submit a signed SIWE message and receive a JWT.
   *
   * On success the token is ALSO installed on this client (as `setAuthToken` would),
   * so every later call through it is authenticated — the same as rail0-go's
   * `Auth.Verify`. The response still carries the token for callers that persist it
   * or hand it to another client. A failed verify leaves the client's current token
   * untouched.
   *
   * Consequence worth knowing: a client that verifies SOMEONE ELSE's signature (a
   * server relaying a user's sign-in) now carries that user's session afterwards.
   * Use a dedicated client per sign-in there, or clear it with `setAuthToken(null)`.
   */
  verify(message: string, signature: string): Promise<AuthResponse> {
    return this.http
      .post<SessionBody>('/auth', { message, signature }, 'token')
      .then((r) => this.holdSession(r))
  }

  /** Install the session on this client and return it. */
  private holdSession(r: SessionBody): AuthResponse {
    this.http.setAuthToken(r.token)
    return {
      token: r.token,
      address: r.address,
      accountId: r.account_id,
      name: r.name,
      expiresAt: r.expires_at,
      admin: r.admin === true,
    }
  }

  /**
   * POST /signup — ask for a merchant account. The gateway emails a link to `email`; the
   * wallet at `address` then claims the account with it ({@link claimWithKey}).
   *
   * Sent WITHOUT this client's session: with an operator's token the same route is an
   * invite, a different operation. The answer is the same whether or not the email is
   * already registered; a name or wallet already taken is a 409 (`account_name_taken`,
   * `account_wallet_taken`). A gateway that does not offer sign-up answers 404.
   */
  signup(params: SignupRequest): Promise<SignupResponse> {
    return this.http.post('/signup', params, 'object', { anonymous: true })
  }

  /**
   * POST /claim — turn the emailed link into an account, with a SIWE proof you signed
   * yourself (a browser wallet): `message` must carry {@link CLAIM_STATEMENT} and be signed
   * by the wallet the sign-up named, any other is 422 `signer_mismatch`.
   *
   * On success the session is installed on this client, as after {@link verify}. A failed
   * claim leaves the current token untouched. Sent without this client's session.
   */
  claim(params: ClaimRequest): Promise<AuthResponse> {
    return this.http
      .post<SessionBody>('/claim', params, 'token', { anonymous: true })
      .then((r) => this.holdSession(r))
  }

  /**
   * {@link claim} from a private key, like {@link login}: fetches a nonce, builds and signs
   * the message, and posts it with the link's token.
   *
   * @param key - private key (hex) of the wallet the sign-up named, or a {@link Signer} for it
   * @param domain - host of the API server, e.g. "api.rail0.xyz"
   * @param link - `token`: what follows the `#` in the emailed link; `terms_version`: the
   *   version of the terms the merchant accepted
   * @param chainId - same meaning and default as {@link login}
   */
  async claimWithKey(
    key: string | Signer,
    domain: string,
    link: Pick<ClaimRequest, 'token' | 'terms_version'>,
    chainId = 1,
  ): Promise<AuthResponse> {
    const proof = await this.signProof(key, domain, chainId, CLAIM_STATEMENT)
    return this.claim({ ...proof, token: link.token, terms_version: link.terms_version })
  }

  /**
   * Full SIWE login flow:
   *  1. POST /auth/nonces
   *  2. Build the EIP-4361 message (buildSiweMessage)
   *  3. Sign with EIP-191 personal_sign using noble/curves
   *  4. POST /auth and return the JWT response
   *
   * Like {@link verify} (which it ends with), it installs the token on this client, so
   * `client.setAuthToken(token)` afterwards is no longer needed — harmless if kept.
   *
   * @param key - 0x-prefixed or raw hex private key (32 bytes), or a {@link Signer} for a key
   *   held elsewhere (a KMS, a browser wallet)
   * @param domain - host of the API server, e.g. "api.rail0.xyz"
   * @param chainId - chain id embedded in the SIWE message (default 1). The gateway
   *   accepts 1 or the id of any chain it has active (`GET /blockchains`); anything
   *   else is refused with 422 `siwe_chain_mismatch`.
   */
  async login(key: string | Signer, domain: string, chainId = 1): Promise<AuthResponse> {
    const { message, signature } = await this.signProof(key, domain, chainId, LOGIN_STATEMENT)
    return this.verify(message, signature)
  }

  /**
   * SIWE proof-of-ownership of the address controlled by `key`, to
   * hand to `wallets.create` as its `message` + `signature`.
   *
   * The same handshake as {@link login} — fetch a single-use nonce, build an
   * EIP-4361 message, sign it with EIP-191 personal_sign — but it stops short of
   * POST /auth: it does NOT authenticate the client. Registering a wallet proves
   * control of the ADDED address, while the request itself is authorized by the
   * caller's existing session, and the two addresses may differ (a merchant may
   * register several payee wallets).
   *
   * `key` must therefore be the key OF the address being added, not the
   * session key — the gateway rejects a signature that does not recover to
   * `address` with 422.
   *
   * @param key - 0x-prefixed or raw hex private key (32 bytes) of the address being
   *   registered, or a {@link Signer} for it
   * @param domain - host of the API server, e.g. "api.rail0.xyz"
   * @param chainId - chain id embedded in the message; same meaning and default
   *   as {@link login}
   */
  async proveAddress(
    key: string | Signer,
    domain: string,
    chainId = 1,
  ): Promise<{ message: string; signature: string }> {
    return this.signProof(key, domain, chainId, WALLET_LINK_STATEMENT)
  }

  /**
   * The shared core of the four handshakes. Everything but the STATEMENT is
   * identical, which is exactly why the statement is a parameter and never a
   * default: see the notes on the constants above.
   */
  private async signProof(
    key: string | Signer,
    domain: string,
    chainId: number,
    statement: string,
  ): Promise<{ message: string; signature: string }> {
    // Before the nonce: a key that does not decode must not cost a request.
    const address =
      typeof key === 'string'
        ? addressFromPrivateKey(key)
        : withChecksum(signerAddressOf(key).slice(2).toLowerCase())
    const { nonce } = await this.getNonce()

    // Strip port from domain — the API's siwe_domain is host-only (e.g. "localhost")
    const siweHost = domain.split(':')[0] as string

    const message = buildSiweMessage({
      domain: siweHost,
      address,
      uri: `http://${domain}`,
      chainId,
      nonce,
      statement,
    })
    const signature =
      typeof key === 'string' ? personalSign(key, message) : await personalSignWith(key, message)
    return { message, signature }
  }
}
