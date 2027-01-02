# Changelog

All notable changes to **`@orangecheck/me-client`** will be documented in this
file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/). Wire-format / canonical-message
changes are coordinated via the relevant `oc-*-protocol` spec repo's CHANGELOG;
this file tracks the package's TS / Node / runtime API surface.

## [Unreleased]

## [0.71.3] — 2027-01-02

### Changed

- `WebhookPayload` and `oc.scope.granted`'s result say which id to keep: key
  your user records on the person's `did_oc`, and keep your project's `sub`
  beside it to match a webhook to its user, and each session's `rh`, which
  `matchMergedUser` finds them by after a merge. The README's server example returns
  `did_oc`. Types and values are unchanged.
- The warning for a project key that names no project, and the command line's
  answer when sign-in is not switched on, end with the address alone, so a console
  that links it opens the page. A test holds every source file to it.

## [0.71.2] — 2026-12-19

### Changed

- `signInWithOc` and `signInWithOcOutcome` open the sign-in window centred over
  the page's own window, on whichever monitor that window is on. Its left and
  top come from the page's `screenX`, `screenY`, `outerWidth` and
  `outerHeight`, which count from the desktop's corner, so a monitor to the
  left of or above the main one works too. A page that gives no size leaves the
  place to the browser. A `features` string you pass is used as given.

## [0.71.1] — 2026-12-17

### Added

- `signInWithOcOutcome` names the opener policy when the sign-in window reads
  closed within 3 s of opening: a page served with
  `Cross-Origin-Opener-Policy: same-origin` is cut off from the window it opens
  (Chromium in about 130 ms, Firefox in about 310), so it resolves `closed` while
  the window is still open. The console now says to send
  `same-origin-allow-popups`, with a link to the quickstart's popup step. The
  outcome is unchanged. The function's comment says the same.
- On a runtime with no `process` global, such as a Cloudflare Worker without
  Node.js compatibility, the server helpers cannot read `OC_PROJECT_KEY` and
  `OC_SIGNING_SECRET`, so they check sessions by signature alone. They now say
  so once in the console, in every environment, and name the setting to turn
  on. A `revocation` you pass, or `revocation: false`, keeps them quiet.

### Changed

- `connectProvision`, `connectDelete`, `connectClaimLink`, `revokeToken` and
  `exchangeNativeCode` ask fetch with `redirect: 'manual'`, so they run on
  Cloudflare Workers with no compatibility flag: Workers refuses `'error'`
  unless `fetch_redirect_error` is on, its default only from compatibility
  date 2026-12-22. A redirect is still never followed; the key, the tokens and
  the code go to the auth host and nowhere else. Any 3xx now reads as no
  answer, with status 0, as sdk-py reads it: a 300, 304 or 305, which
  `'error'` passed through, no longer reports its own status or reason. Its
  body is let go unread.
- The README and the `checkSignInRule`, `withOcAuth`, `ocAuthExpress` and
  `ocAuthHono` examples read the audience from `process.env.OC_AUDIENCE`,
  with your domain when it is unset, never from the request's Origin or Host.
  On localhost, set `OC_AUDIENCE=http://localhost:3000`, the origin a local
  page's token is bound to. The README's session route takes the token from
  the Authorization header only, as the browser examples and the popup
  entry's example now send it. The Hono section names the Workers setting
  `process.env` needs.

### Correction to 0.64.0

- 0.64.0's "Now refused" named only `revokeToken` and `exchangeNativeCode` as
  issuers. `checkOcToken`, `checkOcSession`, `withOcAuth`, `ocAuthExpress` and
  `ocAuthHono` take their `issuer` by the same rule, so they also refuse
  everything auth-core 2.34.0 lists under its own "Now refused", a path above
  all: `http://localhost:3000/stand-in`, which each of them took with auth-core
  2.33 or earlier, now throws. The adapters throw when they are made;
  `checkOcToken` and `checkOcSession` when they are called. Under 0.63.0 with
  auth-core 2.34.0, `checkOcToken` throws when called, and `checkOcSession`
  and the adapters throw on any request that carries a token, while signed-out
  requests pass. A stand-in that issued from a path issues as its origin
  instead: it signs `iss` as that origin and serves its keys at
  `/.well-known/jwks.json` there.

## [0.71.0] — 2026-12-09

### Added

- `@orangecheck/me-client/cli` (Node only): `cliSession()` signs the account's
  owner in from a terminal through ochk.io's command-line sign-in (client
  `orangecheck-cli`, PKCE S256, a `127.0.0.1` listener, the short code to
  compare on the approval page), keeps the sign-in in the system keychain or a
  file only the user can read, renews the short-lived access token one renewal
  at a time across processes, and signs out at ochk.io. `fetch(path)` calls
  me.ochk.io's `/api/` with the token and renews it once after a 401, except a
  401 `identity_reproof_required` (exported as `REPROOF_REQUIRED`), which comes
  back as it is: only ochk.app can ask for that confirmation. `store:
  'keychain'` refuses where there is no keychain, Windows included. A sign-in
  that cannot be kept is ended at ochk.io. `CliAuthError` carries a `reason`
  for each refusal. `cliLoginScopes(write)`, `CLI_SCOPE_WORDS` and
  `cliScopeWords(scopes)` give every tool the same scopes to ask for and the
  same words for them. A sign-in is kept with the API it was made for (`api`,
  read as `https://me.ochk.io` when a record has none), and a session for
  another API refuses `accessToken()` and `fetch()` with `sign_in_again`
  before anything is sent, and so does a renewal that finds such a sign-in
  kept in its place; `status()` names that API as `madeFor`. No other
  entry point imports it or any Node module.
- `CLI_SCOPES`, `CLI_SCOPE_WORDS`, `cliScopeWords` and the `CliScope` type
  from the main entry too, which a browser can load: a page that lists
  command-line sign-ins says what each may do in the words the terminal prints.

## [0.70.0] — 2026-12-08

### Added

- `verifyBalanceStatement` reads `oc-me-balance` v2 as well as v1. v2 adds
  `identity_key` after `did_ocs`: the account's own identity key as
  `{ address, key_holder, binding_id, takeover_id }`, or `null` when the account
  has none. `binding_id` names the public binding record. `takeover_id` is null
  exactly while orangecheck holds the key, and `address` may be null only then.
  Any other shape is `malformed`. `BalanceStatement` is now
  `BalanceStatementV1 | BalanceStatementV2`, and `StatementIdentityKey` is exported.
- `test-vectors/balance-statement-v2.json`: four good statements made by
  me.ochk.io, one per key state, and a bad one per v2 shape rule.

### Changed

- `test-vectors/balance-statement.json`: the merged account's statement now
  carries the ledger export made with it. The export lists the account's own did
  first, as me.ochk.io does, so the sorted comparison of merged accounts in
  `statementMatchesLedger` has a vector.

## [0.69.0] — 2026-12-08

### Added

- `verifyBalanceStatement(statement, keys)` (also `oc.balance.verifyBalanceStatement`):
  checks a signed balance statement from me.ochk.io (`oc-me-balance` v1, served by
  `GET /api/me/balance/statement`) offline, against envelope keys you pass. It
  fetches nothing and never throws; a refusal names one of `malformed`,
  `not_canonical`, `id_mismatch`, `unknown_kid` or `bad_signature`.
- `statementMatchesLedger(statement, ledgerExport)`: whether a verified statement
  and the ledger export made with it agree, naming each field that does not: the
  hash, the account and every account merged into it, the time, the five figures,
  and the block when the ledger judged vesting at one.
- `test-vectors/balance-statement.json`, made by me.ochk.io's own signer with a
  vector-only key: four statements that verify (two with their ledger, one of
  them holding a drop window not yet vested) and at least one for each refusal.

## [0.68.0] — 2026-12-04

### Changed

- A mistake in the call now rejects the returned promise with the same `TypeError`
  instead of throwing before it returns: `connectProvision`, `connectClaimLink`,
  `connectDelete`, `spendOnce`, `revokeToken` and `signInWithOcOutcome`. Code that
  awaits them sees no change; code that only calls `.catch()` now sees the mistake
  too. Nothing is sent either way, and `signInWithOcOutcome` still opens its window
  before it returns.

## [0.67.0] — 2026-12-03

### Added

- `origin` on `connectProvision`, `connectClaimLink` and `connectDelete`, and the
  `ConnectOrigin` type: `https://ochk.io` (the default) or orangecheck's test stack,
  `https://oc-www-test.vercel.app`, so a site can prove its Connect calls against a
  test project before it has live keys. Any other value throws before anything is
  sent, as an inherited `origin` does. With the test stack's origin a claim link is
  accepted on `https://oc-app-test.vercel.app` only, and with ochk.io on
  `https://ochk.app` only.

## [0.66.0] — 2026-11-27

### Added

- `DropScheduleSummary.record_within_seconds` (optional): how long after a
  window's end its manifest and `drop.closed` can take while each sweep run
  finishes. me.ochk.io serves it on each schedule in
  `GET /api/integrator/config`'s `drops`.
- `insufficient_authentication` in `OcTokenRefusal`. With
  `@orangecheck/auth-core` 2.35.0 or later, `checkOcToken` hands
  `requireSignIn` to auth-core's check, which refuses a genuine token for
  this site whose sign-in does not meet it with that reason; the type now
  names it, so me-client compiles against auth-core 2.35.0 and later.
  Before 2.35.0 auth-core refuses `requireSignIn` as an unknown option.

### Changed

- `DropResponseBlock`'s doc points to its schedule's `record_within_seconds`
  for how long a closing batch's manifest can take, counted from the batch's
  end: `closes_at_target`, or for a batch with a `close_height_target`, its
  block or 24 hours after `closes_at_target`, whichever comes first.

## [0.65.0] — 2026-11-25

### Changed

- `webhook.verify` refuses every delivery, before it fetches a key, when
  `maxAgeSeconds` is set to anything but a finite number above 0 (NaN from an
  unset env var, Infinity, 0, a negative, a string or null). Left out, it is
  still a day.

## [0.64.0] — 2026-11-24

### Added

- `webhook.verify` takes `project`, your project key, and refuses a delivery
  signed for another project. It is optional until the next major version; a
  verify without it warns once per process.
- On success `webhook.verify` answers the delivery's signed `id`,
  `project_key` and `issued_at`. Deduplicate on that `id`, for billable events
  and project notices alike.
- `maxAgeSeconds`: the oldest delivery accepted, in seconds since it was
  signed. Defaults to a day.
- `WebhookPayload` carries `project_key` and `issued_at`; `SystemWebhookPayload`
  carries `id` and `issued_at`.

### Changed

- **Every issuer and `meOrigin` is taken by auth-core's one rule**
  (`parseIssuerOrigin`, so `@orangecheck/auth-core` is now `^2.34.0`): one origin
  with no path, https, or http on `localhost`, `127.0.0.1` or `[::1]`. That
  covers `revokeToken`, `exchangeNativeCode`, `checkOcSession`, `withOcAuth`,
  `ocAuthExpress`, `ocAuthHono`, `checkSignInRule`, `webhook.verify`,
  `webhook.fetchJwks`, `identity.verifyActivityAttestation` and
  `identity.refreshEnvelopeJwks`. Every origin that was already one origin
  answers as before.
- **Where a refused one is caught.** The adapters throw when they are made,
  `checkOcSession` and `checkSignInRule` when they are called, and
  `exchangeNativeCode` before it sends anything. `webhook.verify` and
  `verifyActivityAttestation`, which never throw, answer `ok: false` with the
  rule as the reason and fetch nothing.
- `webhook.verify` refuses a delivery whose signed body has no `id`,
  `project_key` or `issued_at` (an ISO time in UTC, as `toISOString` writes
  it), one signed more than a day ago, and one more than five minutes ahead
  of this clock. me.ochk.io signs all three into every delivery, and has for
  at least a day before this release. It signs each send as it sends it, a
  retry or a dead letter sent again included, so a retry is as fresh as its
  send and keeps the delivery's `id`.

### Now refused

As the issuer of `revokeToken` and `exchangeNativeCode`, each of these used to
be accepted:

- the scheme's own port, port 0, an empty port or a leading zero:
  `https://ochk.io:443`, `http://localhost:80`, `https://ochk.io:0`,
  `https://ochk.io:`, `https://ochk.io:08443`
- no `//` after the scheme: `https:ochk.io`, `https:/ochk.io`
- a space at either end, or a tab or newline anywhere
- a trailing dot, a label that starts or ends with a hyphen, an underscore, a
  percent escape: `https://ochk.io.`, `https://-ochk.io`, `https://och_k.io`,
  `https://och%6b.io`
- a host outside printable ASCII: `https://bücher.example` (write its
  `xn--` form), a Kelvin sign for `k`, a NUL
- a short or zero-padded IPv4 address, or a long form of `[::1]`:
  `http://127.1:3000`, `https://127.1`, `https://192.0.2`, `https://01.2.3.4`,
  `http://[0:0:0:0:0:0:0:1]:3000`

As `meOrigin` anywhere, and as the issuer `webhook` and `identity` read keys
from, which were taken as given: anything that is not one origin, all of the
above included, plus a path, a query, a fragment, a user name, and plain http
to any host but `localhost`, `127.0.0.1` and `[::1]`.

## [0.63.0] — 2026-11-20

### Added

- `checkOcToken` answers `{ status: 'invalid', reason: 'audience' }` for a
  genuine token made for another site, so a wrong `audience` (`www.` or not,
  a port, `http` in development) can be told from a forged token. Its reason
  is the new `OcTokenRefusal` (`OcSessionRefusal` or `'audience'`).
  `exchangeNativeCode` answers the same reason. Depends on
  `@orangecheck/auth-core` ^2.32.0, which reports it.

### Changed

- The button's mark is the check as the ochk.app design draws it
  (`@orangecheck/mark` 0.4.0):
  its sides twice as deep, so at button size it reads as a check, not a dash,
  and brand's top face near-white. `button.css` sizes it before it paints at
  `1.6em` by `1em` (was `1.75em` by `0.875em`), the tile at `1.5em` (was
  `1.25em`), and puts `0.6em` between mark and words (was `0.5em`). A
  placeholder `<span data-oc-mark>` keeps its box. `--oc-mark-size` and
  `--oc-mark-gap` still override both.

## [0.62.0] — 2026-11-12

### Added

- `PaymentResult` carries `mode`, `settles` and `is_stub`, as me.ochk.io
  answers them: `'stub'`, `false`, `true`. Its `sats_charged` is the amount
  the intent names; nothing is charged.
- `FireEventResult` has the answer me.ochk.io gives an event it recorded and
  charged nothing: `earned: false`, `reason: 'not_billed'`, `detail` and the
  `event`. It paid nobody. Code that reads `next_pay_period` after
  `!res.earned` now checks `res.reason === 'not_paying'` first.
- `FireEventResult` carries `webhooks_queued` and the event's `drop` window.
- A `recorded` entry of `BatchEventResult` carries the event's `drop` window
  too, as me.ochk.io sends it for a batch.

### Changed

- `oc.event.fire`'s `earned` follows whether the event was charged. In
  preview it is a preview answer, as `escrow_mode: 'simulation'` says.
  `escrow_mode` is optional, as on a replay me.ochk.io leaves it out, and
  `webhooks_fired` is deprecated for `webhooks_queued`: both count webhooks
  queued, not delivered.
- `payment.authorize` and the README say what the call does today: it records
  a payment intent in the signed-in person's name and settles nothing. No sats
  move, nobody is charged, and the person earns nothing from it. There is no
  prompt and no `'cancelled'` answer; a refusal throws `MeClientError`.
- The README's payment price words: when the event is priced as a percent of
  the payment, the percent is in (0, 1] and the event needs
  `payment_amount_sats`. The person earns about 80% of the price: the fee is
  20% of the price, rounded to a whole sat and at least 1 sat.
- `IntegratorPriceConfig` and the templates say a config is changed on
  ochk.app, which saves it with `POST /api/me/projects/<project_key>`; this
  SDK only builds and checks one. The template example ends with
  `oc.config.validate` and saving on ochk.app, and names the marketplace
  template's payment price, 0.609375%.
- `config.validate` and `validateIntegratorConfig` say what they check (the
  shape, and each enabled event's own price limits; an agent block's shape
  only) and that me.ochk.io checks more when it saves, among them the domain,
  labels, the operator's price bounds and a price that earns nothing.
- The pay period comments: a period that has started keeps its start; its end
  can still move, but never to before now.

## [0.61.0] — 2026-11-12

### Added

- `event.fire` takes `note`, as a batch entry already does. It is sent inside
  the signed body.

### Changed

- The `note` comment on `BatchEventInput` adds the 280-character limit, that a
  class B or C built-in drops it, and the `invalid_note` refusal. A note is
  public: it is in the event's receipt, which anyone with its link can read.
- The `payment_amount_sats` comments on `FireEventOptions` and
  `BatchEventInput` say whole sats above 0, as me.ochk.io reads it, and that an
  agent's event is priced by the agent price when one is set.
- `event.verify` prices an event an agent fired (`is_agent`) by its subtype's
  agent override, as me.ochk.io does, and asks for a payment amount only when
  that price is a percent of one. An agent's event under a subtype that
  refuses agents is reported as `agent_refused`, a new issue field.

## [0.60.0] — 2026-11-11

### Changed

- The `projectKey` comment says what holds while the sign-in rule can't be
  read: the last one read stands for up to ten minutes, then signed-in
  requests are refused until it can. The comment on the rule's own read gives
  the price config's full cache age: ten minutes at the edge, then up to an
  hour stale.
- The `user_share_pct` comment says me.ochk.io saves every event at the full
  share of 0.8, which leaves no rebate, and that a rebate an event does carry
  is never debited, so it stays in the project's balance.
- The `ComputedFees` comment says `site_rebate_sats` is what is left after the
  platform fee and what the user earns, and that me.ochk.io never debits it.
- The `not_paying` comments and the README say no event is recorded or
  charged. A call carrying the person's own token for your verified domain
  still records that they use your project.
- `event.fire` no longer puts `metadata` in the request body.

### Deprecated

- `FireEventOptions.metadata`. me.ochk.io does not read it, so it is never
  stored on the envelope or published. The option stays in the type so
  existing callers still compile.

## [0.59.0] — 2026-11-10

### Added

- `signInWithOc` and `signInWithOcOutcome` answer the popup's
  `oc-signin-challenge` with `oc-signin-echo` and the same nonce. They answer
  only the popup they opened, and only at its origin. me.ochk.io will use it
  to check that the page that opened the popup is the one named in
  `opener_origin` before it signs anything. A nonce that is not 16 to 128
  base64url characters gets no answer. The sign-in button gets it too.

### Changed

- `OcPopupAccount` says that `display_name` and `nostr_npub` are null for
  any site outside orangecheck's own (the family origins auth-core lists),
  and `SCOPE_IDS` says that signing in gives such a site no name.

## [0.58.0] — 2026-11-09

### Added

- `bearerToken` on `oc.payment.authorize`, for that call only, as on
  `oc.event.fire`. `setBearerToken` holds one token for the whole process, so a
  server serving many people passes each person's token per call instead. It
  is sent as Authorization and never in the body. `setBearerToken` still works.
- The five scopes me.ochk.io already knows and `oc.scope.request` refused:
  `cross_integrator_lifetime_sats`, `cross_integrator_distinct_count`,
  `cross_integrator_oldest_event_at`, `cross_integrator_active_days` and
  `trust_attestations_bundle`. `Scope` has all twelve, and `SCOPE_IDS` exports
  them, frozen, in the order me.ochk.io lists them; a me.ochk.io test fails when
  the two lists differ.

### Deprecated

- The `attest_tier` scope, as me.ochk.io already marks it. ochk.app no longer
  asks for it, so a request for it asks the person nothing; a backed account
  tells your site what backs it at sign-in. Old grants still resolve. The
  `oc.scope` example asks for `email` and `bitcoin_address` instead.

### Changed

- `WebhookPayload.scopes` is keyed by `Scope`, so it names the four cross-app
  scopes a delivery can carry beside the ones it already listed.

## [0.57.0] — 2026-11-09

### Deprecated

- The `display_name` scope. Signing in already gives your site the person's
  display name, so ochk.app no longer offers the scope and me.ochk.io resolves
  it to nothing. `oc.scope.request` still accepts it, so nothing that asks for
  it breaks; read the name from the sign-in instead.

### Changed

- With `OC_REVOCATION_FEED_TOKEN` unset, a family session (no `aud`) is now
  `unavailable` with `reason: 'revocation_feed_unconfigured'`, and the adapters
  answer it 503 with that reason, where `checkOcSession`, `getOcSession`,
  `withOcAuth`, `ocAuthExpress` and `ocAuthHono` used to throw (0.44.0). It is
  still never read by its signature alone, reads and writes alike, and the
  first one logs which setting is missing. `OcSessionUnavailable` gains the
  reason.

### Added

- A rejected entry in `event.fireBatch`'s results can carry `code`, a
  `BatchRejectCode` to switch on, beside `reason` in words. me.ochk.io sends
  one on every rejected entry now; an older server sends `reason` alone, so
  `code` is optional.

### Fixed

- `oc.scope.granted` works for an integrator: call it from your backend with
  `accountId` (the person's did:oc) and `signingSecret`, and it signs the
  question the way me.ochk.io's scopes route checks it. With neither, it reads
  the session the request carries, which only ochk.app's own pages have, so a
  browser on your site gets 401. Either option without the other, or an
  `accountId` that is not a did:oc, throws before any request.
- `Session` and `SessionPolicy` say what me.ochk.io sends and takes:
  `issued_at` (the type said `opens_at`, which never arrived), `refresh`
  `'sliding' | 'rolling' | 'fixed'` and `sensitive_actions` `'re-auth' |
  'allow'`. Code that read `opens_at` read `undefined`; read `issued_at`.
  `oc.session.*`'s doc and the README say these calls work only from
  ochk.app's own pages.
- A refusal whose words are in `detail` now carries them as the
  `MeClientError`'s `message`: the event routes' `project_auth_required` 401
  and any route's `row_busy` 503. The message used to be the bare code.
  `reason` still comes first, and the code is the fallback when the body has
  no words.
- `family.scopes`' doc names its 401 by the code me.ochk.io sends,
  `sign_in_required`, not the old words.

## [0.56.0] — 2026-10-27

### Changed

- `OcPopupAccount` is the account the sign-in popup hands the page on every
  way of signing in: `id`, `did_oc`, `display_name` and `nostr_npub`, all
  present. It carries no email and no Bitcoin address; a server reads those
  through the API, with a scope the person grants and proves again. The
  fields it no longer lists (`primary_btc`, `has_email`, `address`,
  `btc_address`, `wallet_provisioned`, `email`) are a compile error for code
  that still reads them.

## [0.55.0] — 2026-10-26

### Changed

- `validateIntegratorConfig` refuses an enabled event whose fields the fee code
  cannot read, naming the field, as me.ochk.io does: `site_pays` must be an
  object of kind `fixed_sats` with a numeric `sats` or `percent_of_amount` with
  a numeric `pct`; `user_share_pct` must be a number; an `agent` override must
  be an object whose `site_pays` and `user_share_pct`, when given, follow the
  same rules. An event that is not an object, and `events` that is not an
  object, are refused too. A disabled event is still checked only for its key
  and class.

### Added

- `test-vectors/integrator-config.json` carries the shape cases under `shape`,
  each with the exact error me.ochk.io and this package give.

## [0.54.0] — 2026-10-26

### Changed

- `validateIntegratorConfig` refuses what me.ochk.io refuses: an event `class`
  other than `A`, `B` or `C`, and a custom event key that is not a slug
  (`CUSTOM_EVENT_KEY_RE`) or that names something every object already has
  (`"constructor"`, `"toString"`, in any case). Both checks run whether the
  event is enabled or not.

### Added

- `isEventClass`, `isInheritedName` and `CUSTOM_EVENT_KEY_RE` are exported from
  the package and from `/integrator`.
- `IntegratorEventConfig` carries the custom-event fields me.ochk.io stores:
  `label`, `description` and `class`.
- `test-vectors/integrator-config.json` ships in the package. me.ochk.io's
  validator is held to the same cases.

## [0.53.4] — 2026-10-26

### Changed

- Depends on `@orangecheck/auth-core` ^2.26.1, so the session checks it runs
  through auth-core look a `kid` up the same way as 0.53.3's own verifiers.

## [0.53.3] — 2026-10-26

### Fixed

- The webhook verifier and `verifyActivityAttestation` look a `kid` up only
  among the fetched key set's own entries. Any string is a usable `kid`, and a
  `kid` that names no key in the set is refused.

## [0.53.2] — 2026-10-26

### Fixed

- **`/button` and `/react` carry their own types.** Their declaration files
  named `@orangecheck/mark` for `MarkVariant`, but mark is bundled into the
  code and is not a dependency, so installing this package left that import
  unresolved: `MarkVariant` read as `any`, or TS2307 without `skipLibCheck`.
  The type is now written into the declarations. The code is unchanged.

## [0.53.1] — 2026-10-25

### Changed

- **Options are read from the caller's own keys.** `withOcAuth`,
  `ocAuthExpress`, `ocAuthHono`, `checkOcSession`, `getOcSession`,
  `checkSignInRule`, `verifyOcToken`, `checkOcToken`, `revokeToken`,
  `connectProvision`, `connectClaimLink`, `connectDelete`, `exchangeNativeCode`
  and `enhanceSignInButton` throw a `TypeError` when an option they read (or
  a `requireBond` or native-input field) is only inherited: set on the
  options' prototype (`Object.create({ audience })`) or on `Object.prototype`.
  `exchangeNativeCode` refuses a `projectKey` the input itself carries, as
  before. Held, with every option check in oc-packages, to auth-core's `test-vectors/option-bags.json`.
- `signInWithOc` and `signInWithOcOutcome` check their options, which they
  did not before: an option they do not read, or an inherited one, throws a
  `TypeError`. They read only `popupOrigin`, `popupPath`, `features` and
  `signal`.

## [0.53.0] — 2026-10-25

### Changed

- `requireBond` throws a TypeError when `withOcAuth`, `ocAuthExpress`,
  `ocAuthHono`, `checkOcSession` or `checkSignInRule` is given one whose
  `minSats`, `minDays` or `maxAgeSecs` is not left out or a whole number of 0
  or more: NaN (an unset env var read with `Number()`), a string, a fraction or
  null. `bondMeets`, from auth-core ^2.24.0, is false for such a floor.
  `readBondNeed` is exported beside it. Held to auth-core's
  `test-vectors/bond-need.json`.

## [0.52.0] — 2026-10-25

### Changed

- `connectProvision` checks the returned did with `isDidOc` from
  `@orangecheck/auth-core/identifiers` (now `^2.22.0`) instead of a local copy.
  `test-vectors/connect.json` adds a did with a trailing newline and one in
  upper case; both answer `unavailable`, in sdk-py too.

## [0.51.0] — 2026-10-24

### Added

- `safeReturnPath(raw, fallback = '/')`: where to send someone back to after
  they sign in or prove it is them again. It answers `raw` when that is a path
  on your own site, and `fallback` for anything a browser would take elsewhere
  (`//evil.com`, `/\evil.com`, a scheme), a backslash anywhere, C0 and C1
  control characters (browsers drop some, so `/\t/evil.com` becomes
  `//evil.com`), a lone surrogate (which a JSON body can carry), a percent
  that does not decode (`/%`, `/%zz`, bytes that are
  not UTF-8), dot segments, plain or percent-encoded, and anything over 2048
  UTF-16 units. The path comes back
  unchanged. sdk-py's `safe_return_path` answers the same for every input in
  `test-vectors/return-path.json`.

## [0.50.0] — 2026-10-24

### Changed

- `exchangeNativeCode(input, options)` checks the traded token as `withOcAuth`
  checks a request's, so `valid` means the same thing on both paths: the
  person has not ended the session everywhere (read as a write: a list that
  can't be read answers `unavailable` `revocations_unavailable`), and the
  account meets the project's "who can sign in" rule, read and cached as
  `checkSignInRule` reads it (`invalid` `bond_required` with `need`, `have`
  and `back_url`; `unavailable` `bond_policy_unavailable`; `invalid`
  `unknown_project_key`). New refusals: `session_ended`, `bond_required`,
  `unknown_project_key`.
- `projectKey` moves from the input to the options, defaulting to
  `OC_PROJECT_KEY`: it is your own key, from your config. A `projectKey`, or
  any other key the input does not read, throws. New options: `meOrigin`,
  `revocation` (default: read with your project key and `OC_SIGNING_SECRET`) and
  `requireBond`.
- New type `ExchangeNativeCodeUnavailable`.

0.49.0 is deprecated: use 0.50.0.

## [0.49.0] — 2026-10-24

### Added

- `exchangeNativeCode({ code, codeVerifier, redirectUri, projectKey, audience }, { issuer?, timeoutMs? })`
  in `@orangecheck/me-client/server`: the server's half of native sign-in, for
  an app on the person's own device. It trades the one-time code the app's
  loopback listener received at `POST <issuer>/api/auth/native/token`, then
  verifies the returned token for your `audience` as `checkOcToken` does.
  `valid` carries the token and its session (`azp: "native"`); `invalid`
  carries `invalid_grant`, `not_offered`, `bad_request`, `invalid_token` or
  `no_session_handle`; `unavailable` carries `auth_host_unavailable`,
  `rate_limited` or `key_set_unavailable`. Only a mistake in the call throws.

## [0.48.0] — 2026-10-24

### Added

- `@orangecheck/me-client/button-auto` (`dist/button-auto.mjs`): the sign-in
  button for a page that loads it by a tag. It enhances every
  `button[data-oc-sign-in]` when it runs, reads its options from the button
  (`data-mark`, `data-appearance`, `data-busy-label`, `data-accessible-label`,
  `data-label="none"`), and reports through DOM events: `oc-signed-in`
  (`{ account, token, waitUntil }`; the button stays busy until every
  `waitUntil` promise settles) and `oc-sign-in-outcome` (`{ status, message }`).
  The page's own code imports nothing, so the file can be loaded from a CDN
  with a pinned version and Subresource Integrity, which covers a
  `<script src>` but no `import` in an inline script. Like `button.mjs`, it is
  one file with no imports. A button it cannot enhance is reported in the
  console and skipped.

## [0.47.0] — 2026-10-24

### Added

- A label in any language: `label` takes any words that keep "orangecheck",
  lowercase, as written (`"Se connecter avec orangecheck"`). The approved
  English set stays the default (`SIGN_IN_LABELS`). Words without the name
  still throw. Words already in the button that say "orangecheck" are kept.
- `busyLabel` sets what the button says while the window is open.
- `label: false` (or `data-label="none"` on the button) draws the mark alone:
  `aria-label` names it ("Sign in with orangecheck", or `accessibleLabel`), and
  `button.css` makes it at least 44px wide and centred.
- A `<span data-oc-mark>` placeholder in the button is replaced by the mark,
  at the size `button.css` already gave it, so enhancing changes no size. Its
  value, if any, names the variant (`data-oc-mark="brand"`).
- `holdWidth(button)`: the busy state keeps the button's width (and minimum
  width), so shorter busy words move nothing beside it.

### Changed

- `button.css`: the words stay on one line; the mark is 1.75em wide (the tile
  1.25em) with its aspect ratio set before it paints; under
  `forced-colors: active` the mark is one flat shape in the text colour, the
  tile has no ink square, and the brand button's ring and edge use system
  colours. The `inherit` appearance no longer draws a focus ring: the site's
  own ring shows, as on its other buttons. `brand` keeps its own.
- Built with `@orangecheck/mark` 0.2.0: the mono mark's faces step 1, 0.6 and
  0.3, so it reads as the check at button size.

## [0.46.1] — 2026-10-24

### Fixed

- `button.css` leaves the button's alignment to the site in the `inherit`
  appearance. It centred the mark and label, so on me-demo, whose other
  full-width buttons start at the left, the orangecheck button alone was
  centred. `brand` still centres its own content.

## [0.46.0] — 2026-10-24

### Added

- `@orangecheck/me-client/button`: `enhanceSignInButton(button, options)` makes
  the site's own `<button>` a "Sign in with orangecheck" button. It keeps the
  button's classes and styles, adds the orangecheck mark (`mono` in the text
  colour by default, `brand`, `tile` or none) and an approved label
  (`SIGN_IN_LABELS`), opens the popup inside the click, holds a focusable busy
  state, and reports how the popup ended (`OUTCOME_COPY` has the words). The
  file has no imports, so it can be copied onto the site's origin, and it
  parses no HTML.
- `@orangecheck/me-client/react`: `<SignInWithOrangecheck>`, the same as a
  native button (`react` is an optional peer).
- `@orangecheck/me-client/button.css`: optional, zero specificity. `inherit`
  (the default) adds only the mark's spacing, a 44px target and a focus ring;
  `brand` is orangecheck's button, themed by `--oc-*` properties.

## [0.45.0] — 2026-10-24

### Added

- `matchMergedUser(session, lookup)` and `mergedHandles(session)` (server):
  after someone merges two orangecheck accounts, a sign-in token carries
  `merged_rh`, your site's handle for each account merged in. Look them up in
  the handles you stored; the answer is `none` (a new user), `one` (attach this
  `did_oc` to that user) or `conflict` (two of your users: pick neither). A
  claim that is not a list of at most 16 non-empty strings reads as none.
  `orangecheck` 3.4.0 has `match_merged_user`; both are held to
  `test-vectors/integrator.json` (`merged`).

## [0.44.0] — 2026-10-24

### Changed

- A family session (no `aud`: the ochk.io cookie a *.ochk.io site reads with
  no `audience`) is checked against ochk.io's revocation feed by default, in
  `checkOcSession`, `getOcSession`, `withOcAuth`, `ocAuthExpress` and
  `ocAuthHono`, through auth-core's `familyRevocationCheck`, the same feed
  site-kit reads. **A family site must now set `OC_REVOCATION_FEED_TOKEN`**; with it unset, a family session makes these
  calls throw, naming the variable, rather than accept it by signature alone.
  `revocation: false` still reads it by signature alone on purpose, and a
  check the site passes still wins. Tokens bound to your site (`aud`) are
  checked as before. A token whose `aud` is an empty list counts as a family
  session here, as verification with no audience already counts it.
  orangecheck (Python) reads no family sessions:
  `verify_session` refuses a token without `aud`.

## [0.43.0] — 2026-10-24

### Added

- `checkSignInRule(session, { projectKey })` from
  `@orangecheck/me-client/server`: your project's "who can sign in" rule for a
  session you verified yourself (with `verifyOcToken`, or one your own session
  replaces). The rule is read and held as `withOcAuth({ projectKey })` holds
  it: a minute, the last one read standing ten more while it can't be read,
  then refused. It answers `{ ok: true }` or `{ ok: false, status, body }` with
  `withOcAuth`'s status and body: 403 `bond_required` with `need`, `have` and
  `back_url`, 503 `bond_policy_unavailable`, or 500 `unknown_project_key`.
  `requireBond` sets the floor yourself and reads nothing. It takes only the
  session object `verifyOcToken`, `checkOcToken`, `getOcSession` or an adapter
  returned, and throws for claims read any other way, or on an option it does
  not read. sdk-py 3.3.0 has `check_sign_in_rule`, and both are
  held to `test-vectors/server-helpers.json` (`sign_in_rule`).

## [0.42.1] — 2026-10-24

### Docs

- The API reference covers the `/server` and `/popup` entry points, at
  ochk.io/docs/sdk/me-client/server and ochk.io/docs/sdk/me-client/popup. No
  code change.

## [0.42.0] — 2026-10-24

### Added

- `checkOcToken(token, options)` from `@orangecheck/me-client/server`, for the
  route that receives the token from the sign-in popup. It answers
  `{ status: 'valid', session }`, `{ status: 'invalid', reason? }` (`reason:
  'no_session_handle'` for a bound token with no handle) or `{ status:
  'unavailable', reason: 'key_set_unavailable' }`. Answer the last with 503 so
  the page tries again: `verifyOcToken` answers `null` for it, which reads as a
  failed sign-in. It takes `verifyOcToken`'s options, `requireHandle` included.

### Changed

- Needs `@orangecheck/auth-core` ^2.17.0: a key set with no usable key reads as
  an outage (503 `key_set_unavailable`, shared vector "a key set with no key the
  verifier can use"), and the key-set fetch gives up after 10 seconds.

## [0.41.0] — 2026-10-24

### Added

- From `/server`, for after a sign-in:
  - `spendOnce(jti, exp, store)`, `JtiStore` and `MemoryJtiStore`: a token's
    `jti` starts one session. True the first time, false for a repeat or a
    token that has expired. The store is yours, shared by every server
    (`add` must be atomic); a store that fails rejects.
  - `revokeToken(token | tokens, { issuer?, timeoutMs? })`: ends a token, or up
    to eight, at the auth host (`POST <issuer>/api/auth/revoke`). Resolves to
    `{ ok: true, revoked }` or `{ ok: false, reason, status }` (`rate_limited`,
    `bad_request`, `unavailable`), never throws on an outage. An unknown option
    throws, and so does an `issuer` that is not one origin (https, or http on
    this machine; no path, query, fragment or user name). ochk.io takes 60
    calls a minute per IP: queue a `rate_limited` or `unavailable` result and
    try again, since the token stays valid until it expires.
- `FederationMigratingWebhookPayload`, `FederationMigrationCancelledWebhookPayload`
  and `FederationSuccessor`: the two federation notices, typed as me.ochk.io
  sends them. `/integrator` now exports them too, with `SystemWebhookPayload`
  and `DropClosedWebhookPayload`.
- `test-vectors/server-helpers.json`: what the adapters answer for a token, and
  how `spendOnce` and `revokeToken` behave, read by this package and by
  `orangecheck` 3.2.0's `check_oc_session`, `spend_once` and `revoke_token`.

### Changed

- Needs `@orangecheck/auth-core` ^2.16.0. A request whose token can't be
  checked because ochk.io's key set can't be read (and no copy younger than
  `jwksMaxStaleMs` is held) is `{ status: 'unavailable', reason:
  'key_set_unavailable' }` from `checkOcSession`, and `withOcAuth`,
  `ocAuthExpress` and `ocAuthHono` answer it 503 `key_set_unavailable`, for
  reads and writes alike. It was signed out. `getOcSession` still answers
  `null`. `OcSessionCheck`'s `unavailable` names its `reason`
  (`OcSessionUnavailable`), and a write while the list of ended sessions can't
  be read is `revocations_unavailable`, as before. The same answer as
  `orangecheck` 3.2.0's `check_oc_session`, held to
  `test-vectors/server-helpers.json`.
- `WebhookHeaders` documents `OC-Envelope-Id` as the event's `id` for a
  billable event only. A system notice (`OC-Class: system`) has no `id` in its
  body, so this header is its only id. `OC-Key-Id` names a key published at
  `https://me.ochk.io/api/dev-jwks`.

## [0.40.1] — 2026-10-23

### Changed

- Needs `@orangecheck/auth-core` ^2.15.0: a sign-in token that carries `rh`
  verifies only when `rh` is a non-empty string and `aud` is one string your
  site accepts, so every such session is looked up on its audience's list of
  ended sessions. `SessionPayload.rh` names the handle. The same as
  `orangecheck` 3.1.0, held to `test-vectors/integrator.json`.

## [0.40.0] — 2026-10-23

### Changed

- **Breaking, by design.** A sign-in token bound to your site (one with `aud`)
  that carries no `rh` is refused by `verifyOcToken`, `getOcSession`,
  `checkOcSession`, `withOcAuth`, `ocAuthExpress` and `ocAuthHono`. `rh` is the
  token's handle on your project's list of ended sessions, so without it sign
  out everywhere can't end the session, and the quickstart asked every site to
  refuse such a token itself. Now the SDK does. Every token from the ochk.app
  sign-in popup carries one, so a site that signs people in that way sees no
  change. `checkOcSession` answers `{ status: 'signed_out', reason:
  'no_session_handle' }`, and an adapter with `required` answers
  `401 { reason: 'no_session_handle' }`; the SDK says why once on the console.
  `requireHandle: false` accepts such a token, which sign out everywhere then
  does not end. A family session (no `aud`, on *.ochk.io) is not held to it:
  the family's own feed ends it. `requireHandle` must be `true` or `false`; an
  unknown option is still refused. The same as `orangecheck` 3.0.0
  (`require_handle`), held to `test-vectors/integrator.json`, where every token
  now carries `rh` and two that don't are refused.
- Popup tokens have carried `rh` since 2026-10-22 and live up to 30 days. A site
  that keeps the popup token and verifies it again on later requests, rather
  than starting its own session, signs out anyone still holding an older one,
  once, until about 2026-11-21; they sign in again.
- `audience: '*'` admits family sessions too, which have no `rh`; only the
  family's own feed ends them. Use it only on a route that receives tokens
  forwarded from *.ochk.io.

## [0.39.0] — 2026-10-23

### Added

- OC Connect for a site that keeps its own login, in `/server`:
  `connectProvision`, `connectClaimLink` and `connectDelete`. Each takes
  `{ apiKey, userId }` (plus `consent`, `email`, `emailVerified` for provision)
  and resolves `{ ok: true, … }` or `{ ok: false, reason, status }`. A refusal or
  an outage is a result, never a throw, and a call gives up after `timeoutMs`
  (5 s, at most 30 s). Only a mistake in the call throws, before anything is sent:
  an option it does not read, a missing key or user id, `emailVerified` without
  `email`, `consent: false` (an unticked box means no call at all), or a call
  where there is a `document` (a hint for the commonest slip, not a guard: import
  these only from server code). Only the options object's own keys are read,
  once, so an inherited `consent` is never used. Every call goes to
  `https://ochk.io` and nowhere else; a redirect is an error. A claim link
  anywhere but `https://ochk.app` is `unavailable`. A user id is counted in UTF-16
  code units, as ochk.io counts it.
- `@orangecheck/me-client/connect-consent`: `CONNECT_CONSENT_LABEL` and
  `CONNECT_CONSENT_BLURB`, the words for an optional "also make me an orangecheck
  account" box, from a module with no imports so any UI can render it. Also
  exported from the main and `/server` entries. The same words and results as
  `orangecheck` (py) 2.13.0, held to `test-vectors/connect.json`.

## [0.38.1] — 2026-10-22

Requires `@orangecheck/auth-core` `^2.13.0`.

### Fixed

- A server whose wall clock stepped back let the last sign-in rule stand past ten
  minutes and waited longer before asking me.ochk.io again. Both are the longer of
  the time on `performance.now()` and on the wall clock now, so neither a clock set
  back nor a paused host stretches them, as auth-core 2.13.0 measures the list of
  ended sessions.
- Requests that arrive together while the rule is being read share that one read
  instead of each asking me.ochk.io.
- `checkOcSession` reads the list of ended sessions once per request and decides
  on that answer, so two reads can't disagree about the same request.

## [0.38.0] — 2026-10-22

### Added

- `checkOcSession(headers, options)`: like `getOcSession`, but resolves
  `{ status: 'signed_in', session }`, `{ status: 'signed_out' }` or
  `{ status: 'unavailable' }`, the last when the token verifies but me.ochk.io's
  list of ended sessions can't vouch for this request (a write while it can't be
  read). `getOcSession` is unchanged.

### Changed

- `withOcAuth`, `ocAuthExpress` and `ocAuthHono` answer such a write
  `503 { ok: false, reason: 'revocations_unavailable' }` before your handler runs,
  instead of treating the person as signed out (which `required` turned into a
  401). Reads go on as before.

## [0.37.0] — 2026-10-22

### Changed

- `projectKey`: a request with no session is not held to the project's sign-in
  rule and never waits on reading it, so pages that serve signed-out people keep
  working while me.ochk.io can't be reached. **A project rule no longer refuses
  signed-out requests by itself: set `required: true` if a route must refuse
  them.** A signed-in request is held to the rule as in 0.36.1. An explicit
  `requireBond` still implies `required`.

## [0.36.1] — 2026-10-22

### Fixed

- `projectKey`: an answer from me.ochk.io that does not say the sign-in rule
  (not `ok: true`, no `require_bond`, or a floor that is not a whole number of
  at least 0) counts as unreadable, not as "no requirement".
- `projectKey`: while the rule can't be read, the last one read stands for ten
  minutes, then requests are refused (`503 bond_policy_unavailable`) until it
  can be read.
- `meOrigin` now applies to the list of ended sessions too, and both the rule and
  the list are held per me.ochk.io as well as per project key.

## [0.36.0] — 2026-10-22

### Added

- `signInWithOcOutcome(options?)`: opens the sign-in popup like `signInWithOc` and
  resolves with how it ended: `{ status: 'signed_in', account, token }`,
  `'blocked'` (the browser refused the window), `'closed'` (the person closed it),
  `'aborted'` (your signal) or `'failed'`. `signInWithOc` is unchanged: it still
  resolves the account and token, or `null`.
- Shared vectors for who may sign in (`bond`), held by `bondMeets` here and by
  sdk-py's `bond_meets`.

## [0.35.0] — 2026-10-22

Requires `@orangecheck/auth-core` `^2.12.0`.

### Changed — revocation by per-audience handle

- The server helpers look up a token's `rh` (its revocation handle for its own
  audience) in me.ochk.io's list of ended handles for that audience, one list per
  audience the site's tokens carry, so a site served from both `www` and the apex
  is covered with one configuration. A token without `rh` is checked by its
  signature alone. The list names nobody, and two sites' handles for one person
  never match.

### Deprecated

- 0.34.0. me.ochk.io answers its request with an empty list, which it reads as
  "nothing ended". Use 0.35.0 or later.

## [0.34.0] — 2026-10-22

Requires `@orangecheck/auth-core` `^2.11.0`.

### Added

- `getOcSession`, `withOcAuth`, `ocAuthExpress` and `ocAuthHono` refuse a
  session the person ended everywhere (sign out everywhere, a passkey removed,
  the account deleted) once `OC_PROJECT_KEY` and `OC_SIGNING_SECRET` are set.
  They read the account cutoffs from me.ochk.io once a minute through
  auth-core's `integratorRevocationCheck`. While the cutoffs can't be read, reads
  go on and writes are refused. New options: `method` (the adapters pass it),
  `projectKey` and `revocation` (a check of your own, or `false`). Without the
  two variables nothing changes, apart from a one-time warning in production.

### Changed

- The README and `signInWithOc`'s example hand the token to the site's server,
  which keeps it in an httpOnly cookie, as ochk.io/docs/me/quickstart teaches.

## [0.33.0] — 2026-10-22

### Changed

- Requires `@orangecheck/auth-core` ^2.10.0, so `verifyOcToken` (and
  `withOcAuth`, `ocAuthExpress`, `ocAuthHono`) honours a key published as
  retired only for tokens issued before its `retired_at`, and stops leaning on
  a stale ochk.io key list after `jwksMaxStaleMs` (6 hours by default).
- `oc.identity.verifyActivityAttestation` and `oc.webhook.verify` take the same
  `jwksMaxStaleMs` option, with the same 6-hour default: the last fetched key
  list stands in during an outage until then, and verification fails closed
  after. An unknown `kid` refetches the list at most once a minute per issuer,
  and keeps the cached keys if that refetch fails.
- The integrator vectors (`test-vectors/integrator.json`, shared with sdk-py)
  carry a retired key: one token it signed before retiring, which verifies,
  and two it did not, which are refused.

## [0.32.4] — 2026-10-21

### Fixed

- `oc.scope.request` sends the user straight to ochk.app's consent page.
  It went to me.ochk.io, whose pages moved to ochk.app on 2026-10-19, so
  every request took an extra redirect. `setOrigin()` no longer moves the
  consent page, since it sets the API origin and the API keeps no pages.
  Pass `origin` to point it somewhere else.
- Comments and the README no longer point at me.ochk.io pages that moved,
  or at a private repo.

## [0.32.3] — 2026-10-19

### Changed

- `oc.identity.verifyActivityAttestation` reads the attestation from the
  signed bytes (`canonical_b64`) and returns those values. The bytes must be
  an `oc-me-activity` attestation in canonical form, the expiry is the signed
  one, and a bundle whose readable `attestation` differs from the signed
  bytes fails. `attestation` in the input is now optional, and the result
  carries `attestation` only when every check passes. Upgrade if you gate on
  the result.

## [0.32.2] — 2026-10-17

### Fixed

- A handler typed with Next's own `NextApiRequest` / `NextApiResponse`
  type-checks inside `withOcAuth`. Read the session with
  `WithOcSession<NextApiRequest>`.
- The missing-`audience` warning also fires for a token in your own
  `oc_session` cookie, the flow the quickstart teaches; it used to stay
  silent there and every sign-in 401ed with no clue.
- `payment.authorize` no longer requires `identity`, which the server ignores;
  it takes the account from the session.
- The npm description no longer advertises the removed React button.

## [0.32.1] — 2026-10-17

The first published 0.32. The `me-client-v0.32.0` tag was pushed on the
wrong commit, where the version still read 0.31.0, so the release refused it
and nothing was published under 0.32.0.

### Removed

- `OcSignInButton`, deprecated in 0.30. It was the only React code in the
  main entry, so a Node backend that imported `oc` crashed with "Cannot find
  package 'react'". The main entry has no React now, and `react`,
  `react-dom` and `@orangecheck/auth-client` are no longer peer dependencies.
  Sign in with `signInWithOc()` from `/popup`.

### Changed

- A `projectKey` that names no project answers `500 unknown_project_key` and
  logs once which key is wrong. It used to read as an outage
  (`503 bond_policy_unavailable`) on every request.
- `req.ocSession` is typed on Express's own `Request`, and `OcHonoEnv` types
  `c.get('ocSession')`: `new Hono<OcHonoEnv>()`.
- `webhook.verify` accepts a missing signature or kid (as `req.header()`
  returns them) and answers `ok: false`.
- The npm homepage is the quickstart.

## [0.31.0] — 2026-10-17

### Changed — templates price at the full user share

- Every `ARCHETYPE_TEMPLATES` event, and the disabled default, sits at
  `user_share_pct: 0.8`, the most a user can earn after the 20% platform
  fee. Prices drop so each user earns exactly what they did at the old
  0.65 or 0.7 share: account creation 1,300 → 1,056 sats, still 845 earned.
  A smaller share only returned part of the fee to the developer's balance
  after charging it, so it cost more for nothing.
- Template summaries and examples are plain words with no real company
  names. Doc comments say what the user earns, not "cashback".

## [0.30.1] — 2026-10-17

### Fixed

- `back_url` on a `403 bond_required` opens the Backing section of the
  account page, `https://ochk.app/me/account#backing`. The old address
  redirected to the top of the page.

## [0.30.0] — 2026-10-17

### Added — `accountId` names who earns

- `oc.event.fire({ accountId })` takes the earner's account id, the `did:oc`
  from `/api/auth/me`. It is what `userAddress` always held: an account id,
  never a Bitcoin address.

### Deprecated

- `userAddress`. It still works and means the same thing. Passing both with
  different values throws.
- `OcSignInButton`. Use `signInWithOc()` from `/popup` on your own site, or
  `<OcSignIn>` from `@orangecheck/auth-client` on orangecheck's. It shares a
  name with auth-client's button, which does something else, and it goes in a
  later minor.

## [0.29.0] — 2026-10-16

### Added — paying users is optional

- `payingAt(periods, at)` and the `PayPeriod` type: whether a project pays its
  users at a moment, from the `pay_periods` that `GET /api/integrator/config`
  publishes. A project pays always, in promos, or never.
- `oc.event.verify(envelope, config, amount, { payPeriods })` flags a receipt
  billed outside every period (`outside_pay_period`).
- `fireBatch` results can be `not_paying`, and the response carries
  `next_pay_period` when the project isn't paying.

### Changed

- `oc.event.fire` resolves to what the server sends: `{ earned: true, event, … }`
  or, outside a pay period, `{ earned: false, reason: 'not_paying',
  next_pay_period }`. It was typed as a bare `BillableEvent`, which the response
  never was: `res.id` was always undefined and `res.event.id` didn't compile.

## [0.28.0] — 2026-10-16

### Changed

- A `bond_required` refusal speaks the wire's case: `need` is
  `{ min_sats, min_days }` (plus `max_age_secs` when set), as `have` and the
  project's `require_bond` already were. It also carries `back_url`, where the
  person can back their account; link them there.
- A signed-out request on an optional route, while the project's requirement
  has never been readable, gets `503 bond_policy_unavailable` rather than
  `401 unauthenticated`: signing in wouldn't have helped.

### Fixed

- While me.ochk.io is unreachable, a failed read of the project's requirement
  is retried at most every ten seconds instead of on every request, each of
  which waited up to four seconds.
- The README imported `useOcSession` from this package; it comes from
  `@orangecheck/auth-client`. `oc.session.create` records no charge, and the
  docs no longer say it does.

## [0.27.4] — 2026-10-16

### Fixed — two docstrings that misled integrators

- `OcPopupResult.account` said integrators get a per-project anonymous
  identifier. They get `did_oc`, the same at every site.
- `OcSignInButton` said it was a drop-in sign-in. It rides the family cookie,
  so it works only on orangecheck's own sites; a third-party site uses
  `signInWithOc()` and `withOcAuth`.

## [0.27.3] — 2026-10-16

### Fixed — a tightened sign-in requirement took up to fifteen minutes to bite

- `projectKey` read the requirement from the project's price config, which is
  edge-cached for ten minutes, and held it five more. Live, an app that had
  just turned on "backed accounts only" kept admitting unbacked accounts. It
  now reads me.ochk.io's uncached `/api/integrator/<key>/sign-in` and holds it
  one minute.

## [0.27.2] — 2026-10-16

### Added — ask for accounts backed by bitcoin

- `withOcAuth` / `ocAuthExpress` / `ocAuthHono` take `requireBond: { minSats,
  minDays, maxAgeSecs }`, or `projectKey` to read the floor the integrator set
  in the project's settings (public config, cached five minutes). An account
  below it gets 403 `bond_required` with what was needed and what it has; a
  requirement that has never been readable gives 503
  `bond_policy_unavailable`, never a pass. Apps that set neither are unchanged.
- Re-exports `readBondClaim`, `bondMeets` and `BondClaim` from auth-core 2.8.

### Fixed

- The README quick start used an export that doesn't exist (`useOcSession`)
  and a claim tokens don't carry (`addr`). It now shows the popup and server
  flow that works cross-domain.

## [0.27.1] — 2026-09-24

### Fixed

- **`oc.family.scopes('oc-pledge')`.** `FamilyVerb` and the verb allowlist
  covered five of the six family verbs, so the pledge verb was refused before
  any request was made. me.ochk.io serves `/api/family/scopes/oc-pledge` as of
  the same day.

## [0.27.0] — 2026-09-22

### Added

- **`audience` on `withOcAuth`, `ocAuthExpress`, `ocAuthHono` and
  `getOcSession`.** The sign-in popup issues each site a token bound to that
  site's origin. Pass your own origin —
  `withOcAuth(handler, { audience: 'https://your-site.example' })` — and a
  token issued to any other site is refused. Sites on `*.ochk.io` that read the
  family cookie leave it out.
- A one-time console warning when a site-bound token reaches a verifier with
  no `audience` configured, rather than a silent 401 on every sign-in.

### Changed

- Requires `@orangecheck/auth-core` ^2.7.0.

## [0.25.3] — 2026-09-18

### Fixed — webhook verification could never succeed

Two independent defects, either of which was fatal:

- **Wrong JWKS.** `webhook.verify` fetched `https://ochk.io/.well-known/jwks.json`
  — the family SESSION key — when me.ochk.io signs its deliveries with a
  different key, published at `https://me.ochk.io/api/dev-jwks`. Any caller that
  did not pass `{ jwk }` failed with `kid … not in JWKS` before it could check a
  signature. The default is now the webhook JWKS; `{ issuer }` still overrides.
- **Signed material disagreed.** me.ochk.io signed `sha256(body)` while this
  verifier verifies over the raw body — so no delivery it ever sent could
  validate. The server is the side that drifted (its own published JWKS note
  says "sigs over the raw webhook body") and has been corrected; this release
  is the matching half, plus a contract test on the server that signs here and
  verifies with this function.

## [0.25.2] — 2026-09-18

### Fixed

- `FireEventOptions.signingSecret` said the signature is "REQUIRED in live
  mode". me.ochk.io now refuses an unsigned `/api/integrator/event` POST in
  **test mode too** — a user session proves a user, never the paying project,
  and a signed-in stranger holding a public `project_key` could otherwise bill
  that project into their own ledger. The docstring is published as SDK
  reference on docs.ochk.io, so a stale one is a false published claim.

## [0.38.3] — 2026-10-23

### Changed

- The session check passes `@orangecheck/auth-core` only the options it
  reads (`issuer`, `jwksCacheTtlMs`, `jwksMaxStaleMs`, `audience`).

## [0.38.2] — 2026-10-23

### Changed

- **Unknown options throw.** `withOcAuth`, `ocAuthExpress` and `ocAuthHono`
  throw a `TypeError` when built with an option they do not read, and
  `getOcSession` / `checkOcSession` reject. So does a key in `requireBond`
  other than `minSats`, `minDays` and `maxAgeSecs`. They read only the keys
  in `WithOcAuthOptions`.

## [0.25.1] — 2026-09-14

### Fixed

- Raises the `@orangecheck/auth-core` floor to `^2.6.0`, which bounds how often
  an unrecognised `kid` can force a JWKS refetch. This package re-exports
  `verifyOcToken` / `getOcSession`, so an integrator verifying tokens on their
  own server was the one paying for it: a stream of tokens carrying random kids
  dropped the key cache and refetched on every rejection, putting a network
  round-trip in front of each and pointing the volume at the auth host.

## [0.25.0] — 2026-09-03

### Fixed

- **`session.invalidate()` emitted the wrong telemetry code.** It sent
  `session.intra_signin`, which the event taxonomy defines as "user pressed
  sign-in while a valid session was already open" — the opposite of a teardown.
  A subscriber therefore saw a sign-in event every time an integrator tore a
  session down. It now emits `session.teardown`.

  Both codes are non-billable, so no integrator was ever charged for this; the
  cost was corrupt telemetry in the subscriber's own callback. `emitTelemetry`
  notifies local subscribers only and sends nothing to OC.

### Added

- `'session.teardown'` on the `TelemetryEvent['code']` union, and in
  `NON_BILLABLE_EVENTS` server-side (served via `/api/abuse-limits`). The
  taxonomy had no teardown code at all, which is why `invalidate` reached for
  the nearest wrong one. A consumer doing an exhaustive `switch` over the union
  will need a case for it.

### Changed

- `invalidate`'s docstring now says what the call does: OC sessions are
  stateless, derived from the `oc_session` JWT, so there is no server-side
  record to delete and the endpoint acknowledges without revoking anything.
  Dropping your copy of the token IS the logout. The
  `/api/session/invalidate` OpenAPI summary, which read "Invalidate a session
  (logout)", is corrected in oc-me-web alongside this.

## [0.24.0] and earlier

See git history.
