# Changelog

All notable changes to **`@orangecheck/pledge-core`** will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/). Wire-format / canonical-message
changes are coordinated via the relevant `oc-*-protocol` spec repo's CHANGELOG;
this file tracks the package's TS / Node / runtime API surface.


## [Unreleased]

### Added — linked wallets in bond verification (SPEC §8 `linkedNow`)

- `verifyBond` takes `linkedNow(wallet, swearer)`, optional. When the
  attestation's address is not the swearer's, the bond counts only if it
  returns true: the wallet's link to the swearer under OC Attest KEY-HOLDER.md
  §8.1 is accepted as of the verifier's clock. Any other answer is no link,
  and the result stays `E_BOND_ADDRESS_MISMATCH`. Without it, nothing changes.
  A `linkedNow` that throws counts as no link, as in agent-core; a `lookup`
  that throws makes `verifyBond` reject with its error.
- The conformance harness reads each vector's `wallet_link_check` block
  (v65, v66) and checks its `expected` with `linkedNow` answering from the
  block's verdict.

## [3.9.0] — 2026-11-30

### Added — an optional key-holder check (OC Pledge 3.1.0, SPEC §9.1 steps 4, 6, 7; §11 item 16)

- `verifyPledge`, `verifyPledgeAsOfSwornAt`, `verifyOutcome` and
  `verifyAbandonment` take `keyHolder`, a judge such as `@orangecheck/keys`
  `keyHolderJudge(...).judge`, and judge their signature under OC Attest
  KEY-HOLDER.md §8 with no evidence: the pledge for `agent_address` on the
  §7.3 path, else `swearer.address`; a signed outcome for `resolved_by`; an
  abandonment for its signer. An unsigned deterministic outcome is not judged.
- A refusal fails the check: `E_PLEDGE_KEY_HOLDER_REFUSED`,
  `E_OUTCOME_KEY_HOLDER_REFUSED`, `E_ABANDONMENT_KEY_HOLDER_REFUSED`. A refused
  outcome or abandonment is left out of classification, as any that fails.
- Every ok result carries `keyHolder`: `unchecked`, `unread` or `accepted`
  (with `read: 'partial'` when the judge says so). A judge that throws, or
  answers with no verdict, gives `unread`, which is never a refusal.
- `classifyState({ ..., keyHolders })` gives `unchecked` when any check is
  `unread`, so no state rests on a signature whose key holder was not read.
  An overload widens the return type to `JudgedPledgeState` only when
  `keyHolders` is passed. `KeyHolderJudge` is typed here, so nothing of
  `@orangecheck/keys` is installed; keys' own tests check that its judge fits.

## [3.8.0] — 2026-11-29

### Changed — stamp_published is refused

OC Pledge 3.0.0 §3.4.4. A stamp's time is its signer's claim, so a pledge
decided by `stamp_published` has a deadline no verifier can check. The
mechanism stays in `RESOLUTION_MECHANISMS` and is refused until OC Stamp
defines an anchor over the signed stamp. `validateResolutionQuery` refuses it
with `E_RESOLUTION_NONDETERMINISTIC`, however well formed the query, so
`createPledge`, `wrapPledgeEnvelope` and `verifyPledge` refuse such a pledge
with `E_PLEDGE_MALFORMED`. `readOutcomeInput` refuses an outcome whose
evidence names it, so `createOutcome`, `wrapOutcomeEnvelope` and
`verifyOutcome` refuse it with `E_OUTCOME_MALFORMED`. The reason is the
exported `STAMP_PUBLISHED_REFUSED`. Vectors `v02`, `v09` and `v12` are refused
until the spec retires them.

### Changed — every time names a real UTC second

OC Pledge 3.0.0 §0. A time in the `YYYY-MM-DDTHH:MM:SSZ` form must also name a
real second: a month 01–12, a day the month has (February 29 only in a leap
year), an hour 00–23, a minute and a second 00–59, with no leap second.
`validatePledgeInput` (`resolves_at.time`, `expires_at`, `sworn_at`),
`readOutcomeInput` (`resolved_at`, `dispute_window_ends_at`),
`readAbandonmentInput` (`abandoned_at`) and the `created_at_before` of a
`nostr_event_exists` query refuse any other time, and the reason names the
field and the case (`sworn_at is not a real UTC time: 2026-02 has no day 30`).
Such a time is refused, never rolled over: 02-30 is not 03-02, and T24:00:00
is not the next midnight. Vectors `v73`–`v77`.

## [3.7.0] — 2026-11-03

### Changed — one spelling per address

OC Pledge §2. A bech32 or bech32m address (`bc1`, `tb1`, `bcrt1`) is written
in lowercase; a base58 address stays as encoded. Discovery tags and every
address comparison are by exact string, so the same key in capitals went
unlisted under the lowercase tag, and an agent written as the swearer's key in
capitals passed the agent-differs-from-swearer check (vector `v33`).
`validatePledgeInput` refuses a capital in a bech32 `swearer` or
`counterparty`, `readOutcomeInput` in a bech32 `resolved_by`, and
`createPledge`, `wrapPledgeEnvelope` and `verifyPledge` in a bech32
`agent_address`, all with `E_PLEDGE_MALFORMED` (an outcome with
`E_OUTCOME_MALFORMED`). The check is on case only. Vectors `v55`–`v58`.

## [3.6.0] — 2026-10-29

### Changed

- **Disputes follow OC Pledge §4.3–§4.5.** `classifyState` reads every outcome
  in force, earliest first, so the order you pass them in no longer changes
  the state. Only the pledge's resolver settles it: the counterparty under
  `counterparty_signs`, else the deterministic computation. The resolver's own
  contradiction counts only when dated before the earliest settling outcome's
  `dispute_window_ends_at`; after it, that outcome stands. A swearer
  counter-claim contradicts whenever it is in force (dated before `expires_at`
  and not after `now`): every date in an outcome is its signer's own claim, so
  a window the counterparty sets cannot bound the swearer. A dispute on a
  pledge with no dispute mechanism times out to `expired_unresolved` at
  `expires_at`; one that names a mechanism stays `disputed`.

### Added

- **Swearer counter-claims.** On a `counterparty_signs` pledge, `verifyOutcome`
  accepts an outcome the swearer signs and marks it `counterClaim: true`. It
  can contradict the counterparty's outcome, which makes the pledge `disputed`,
  but `classifyState` never lets it settle the pledge alone. Only a named
  dispute mechanism gives the counterparty's outcome finality against it. An envelope from
  anyone else is still refused (`E_OUTCOME_RESOLVER_UNAUTHORIZED`).

## [3.5.1] — 2026-10-26

### Fixed

- `parsePledgeCreateScope` finds a duplicate constraint by the map's own
  keys. A constraint named after an inherited key, such as `constructor`,
  is parsed as written, so the scope check's refusal names it.

## [3.5.0] — 2026-10-25

### Changed — `"null"` is not a counterparty or dispute parameter

SPEC §3.6. The canonical message writes a null `counterparty` or
`dispute.params` as `null`, so the string `"null"` signs the same bytes and
gives the same id. `validatePledgeInput` now refuses that string in both
fields, so `createPledge` will not sign it and `verifyPledge` answers
`E_PLEDGE_MALFORMED` for it. The vector harness checks that a Shape C
envelope's twin has the same id and verifies. Vectors `v42`–`v45` (`v45`, the
string `"null"` as `dispute.mechanism`, was already refused).

`checkPledgeCreateScope` fails a `max_bond_sats` ceiling when the pledge it is
given has no whole, non-negative `bond.min_sats` to compare. The vector harness
runs the scope-check vector `v46` (SPEC §7.3).

`verifyBond` fails with `E_BOND_INSUFFICIENT_SATS` or `E_BOND_INSUFFICIENT_DAYS`,
before it calls the lookup, when the pledge's `bond.min_sats` or
`bond.min_days` is not a non-negative integer.

### Added

- `test-vectors/text-classes.json`: the whitespace and digits pledge-core reads
  (JavaScript's `\s`, `trim()` and `\d`) and what it takes as a count, with
  cases for resolution queries, times, counts, bond floors and delegation
  scopes. sdk-py's tests give the same answers.

## [3.4.0] — 2026-10-24

### Changed — a verifier counts an outcome or abandonment whatever its free text

SPEC §4.1, §5.1, §11.13. A signer keeps the limits; a verifier does not.
`verifyAbandonment` verifies an abandonment whose `reason` is any string:
empty, longer than 280 UTF-8 bytes, or over several lines. `verifyOutcome`
verifies an outcome whose `evidence.result` or `evidence.witness` is empty or
long, and one whose witness spans lines. Each refuses, with `E_*_MALFORMED`
and without throwing, a value that is not a string, and `verifyOutcome` a line
feed in `evidence.result`, whose bytes would be another envelope's.
`createAbandonment`, `wrapAbandonmentEnvelope`, `createOutcome` and
`wrapOutcomeEnvelope` keep refusing what a signer may not write (more than one
line, empty, a reason past 280 bytes), and now also refuse a value there that
is not a string, and a reason that holds a lone surrogate (SPEC §0). New
exports `readOutcomeInput` and `readAbandonmentInput` are the verifier's rules;
`validateOutcomeInput` and `validateAbandonmentInput` stay the signer's. The
vector harness lets a state vector's abandonment into the state machine only
when it verifies (§11.10). Vectors `v34`–`v41`.

## [3.3.0] — 2026-10-23

### Changed — an agent pledge needs no signer from the principal

`CreatePledgeInput` is now one of two shapes. `CreateDirectPledgeInput` takes
`swearerSigner`, whose address must equal `swearer`. `CreateDelegatedPledgeInput`
takes `viaDelegation` and needs nothing from the principal: the swearer is the
`swearer` address. `swearerSigner` stays accepted on the agent path, deprecated,
and its address must equal `swearer`. `createPledge` refuses, with
`E_PLEDGE_MALFORMED` and before anything is signed, a direct pledge with no
signer or one whose signer is not the swearer (`verifyPledge` already refused
such an envelope, SPEC §3.6), and checks the agent against `swearer` rather than
against the signer. `CreatePledgeTerms` names the fields the two shapes share.
The test script also type-checks `*.test-d.ts`.

## [3.2.2] — 2026-10-22

### Fixed — an agent pledge's agent is never its swearer

SPEC §7.3, §11.12. `via_delegation` and `agent_address` are not in the pledge
id. `verifyPledge` refuses an envelope whose `agent_address` equals
`swearer.address` (`E_PLEDGE_MALFORMED`), before any delegation lookup, as
`createPledge` already did. Vector `v33`.

## [3.2.1] — 2026-10-22

### Fixed — a signed outcome dated after expires_at comes too late

SPEC §3.4.2, §4.4, §11.10. A counterparty that signs after `expires_at` has let
the pledge expire unresolved. `verifyOutcome`, given the pledge, refuses a signed
outcome whose `resolved_at` is at or after `expires_at` (`E_OUTCOME_MALFORMED`),
and `classifyState` leaves it out, so the pledge stays `expired_unresolved`.
Deterministic outcomes are exempt: anyone can compute one after expiry.
`resolved_at` is the counterparty's own claim, so this catches only an honestly
dated late outcome. Vector `v32`.

## [3.2.0] — 2026-10-22

### Changed — an agent pledge is checked as of the time of verification

SPEC §7.3, §11.12.

- `verifyPledge` takes `now` (default: the current time). The delegation lookup
  is asked as of `now`, not as of `sworn_at`, and the delegation must still be
  unexpired then (`E_DELEGATION_EXPIRED`). Step 5, `expires_at > sworn_at`,
  still applies. The agent chooses `sworn_at`, so it no longer decides whether
  the delegation was in force.
- The ok result carries `asOf: { basis: 'now', now }`.
- A `DelegationLookup` receives that time as `nowIso`. Return null for a
  delegation that a valid revocation in effect by then has ended.

### Changed — an outcome dated after `now` does not classify a pledge yet

SPEC §4.4. `classifyState` leaves out an outcome, or a contradicting one, whose
`resolved_at` is later than `now`. Vector `v31`.

### Added

- `verifyPledgeAsOfSwornAt(input)` checks a past pledge as of its own
  `sworn_at`, for a history. Its result carries
  `asOf: { basis: 'sworn_at', swornAt, anchored: false }`.
- The `VerifyPledgeAsOfSwornAtInput` type.

### Migrating

- A site deciding whether a pledge counts keeps calling `verifyPledge`. An agent
  pledge whose delegation has since expired or been revoked now fails it.
- A history that still wants to show such a pledge calls
  `verifyPledgeAsOfSwornAt` and says the time is unanchored.
- A lookup that ignored `nowIso` should check the delegation, and revocations,
  as of it.

## [3.1.2] — 2026-10-19

### Fixed — a bond's age is that of the coins covering `min_sats`

`verifyBond` passes `pledge.bond.min_sats` to the lookup as a third argument,
`coverSats`, and `days_unspent` is the age of the coins that cover it: the
address's confirmed outputs oldest first until they reach `coverSats`, aged by
the youngest of them (SPEC §8, as in OC Attest SPEC §7 step 5.d). With
`@orangecheck/sdk` that is `verify(…, { coverSats })` or
`check({ minSats: coverSats })`. A lookup that ignores the argument still
type-checks, so check yours. Conformance runs the spec's `v29` and `v30`.

## [3.1.1] — 2026-09-24

### Fixed — `counterparty=null` scope

REGISTRY.md defines `pledge:create(counterparty=null)` as "only pledges with no
counterparty". The value was compared as the string `"null"`, so no pledge ever
satisfied it.

## [3.1.0] — 2026-09-24

### Changed — `pledge:create` ceilings use `<=`; unknown constraints do not match

SPEC §7.3 now writes the bond ceiling `max_bond_sats<=N`, OC Agent's range
operator; in OC Agent `=` is an exact match. `parsePledgeCreateScope` reads
both forms as the ceiling, so delegations issued with `max_bond_sats=N` keep
verifying. Before, `<=` was split at its `=`, which produced the key
`max_bond_sats<` and left the ceiling unchecked.

`checkPledgeCreateScope` now fails a scope that carries a constraint key other
than `max_bond_sats`, `mechanism` or `counterparty`, uses an operator other
than `=` (or `<=` on the ceiling), repeats a key, or gives a ceiling that is
not a whole number. A constraint the verifier cannot evaluate cannot be shown
to hold. Quoted values are unquoted.

## [3.0.0] — 2026-09-24

### Changed — abandonments, deterministic outcomes and agent pledges bind to the pledge

**BREAKING.** Four SPEC rules are now enforced by the verifiers rather than left
to callers.

**`verifyAbandonment` takes the pledge (SPEC §5.3).** `VerifyAbandonmentInput`
gains `pledge`. With it, the abandonment must name that pledge (`pledge_id`
recomputed), `sig.pubkey` must be the pledge's `swearer.address`
(`E_ABANDONMENT_BAD_SIG`), and `abandoned_at >= sworn_at`
(`E_ABANDONMENT_MALFORMED`). Omitting `pledge` is an error unless the caller
passes `skipPledgeBinding: true`, which states that the result says nothing
about who abandoned what.

**Deterministic outcomes are bound claims (SPEC §4.3, §9.1 step 8, §11.4).**
With `pledge` supplied, `verifyOutcome` requires `evidence.mechanism` to equal
the pledge's mechanism (`E_OUTCOME_EVIDENCE_MISMATCH`, every mechanism), and a
`"deterministic"` outcome must be dated at or after a time-typed `resolves_at`,
and an `expired_unresolved` one at or after `expires_at` (`E_OUTCOME_MALFORMED`).
`VerifyOutcomeOk` gains `recomputeRequired`: `true` for every deterministic
outcome. Such an outcome is unsigned, so verification shows it is well formed
and bound to the pledge, not that public state agrees; callers MUST recompute
the mechanism before treating it as final.

**`classifyState` ignores envelopes about another pledge (SPEC §4.4).** An
outcome, contradictory outcome or abandonment whose `pledge_id` is not
`pledge.id` is treated as absent, as is an abandonment whose `sig.pubkey` is not
the swearer.

**Agent pledges require a delegation lookup (SPEC §7.3).** `verifyPledge`
returns `E_DELEGATION_NOT_FOUND` for a `via_delegation` pledge when no
`delegationLookup` is supplied, unless the caller passes
`skipDelegationVerification: true`. The agent's signature alone does not show
that the swearer authorised the pledge.

## [2.1.0] — 2026-09-14

### Fixed — two §3 field rules were declared and never enforced

**`resolution.query` must match its mechanism's grammar.** The grammar validator
existed in `resolution.ts` and had exactly ONE non-test caller family-wide — a
UI playground. Nothing on the create or verify path consulted it, so only the
MECHANISM was checked and any query string at all was accepted: `chain_state`
with `"q"` was signable and verified clean. A pledge whose resolution nobody can
evaluate is not a pledge — the entire claim is that a stranger can decide the
outcome without asking the swearer.

Consequence of the gap beyond malformed pledges: because `verifyPledge` never
called it, neither `E_RESOLUTION_UNKNOWN` nor `E_RESOLUTION_NONDETERMINISTIC`
was reachable from any verification path. Both now surface through
`validatePledgeInput`, which `createPledge`, `wrapPledgeEnvelope` and
`verifyPledge` all run.

**`expires_at >= resolves_at` when both are time-typed.** Only the ISO format
was checked, so a pledge that expired BEFORE it could resolve was signable and
verified clean — it can never be kept, only run out. The bound is inclusive
(vector v09 is the deliberate same-time edge case) and does not apply to a
block-typed `resolves_at`, which has no wall clock to compare against.

All 11 protocol test vectors were checked against both rules before enforcing:
every one already conforms.

## [2.0.0] — 2026-09-12

### Security — `verifyOutcome` never checked who was entitled to resolve a pledge

**BREAKING.** `verifyOutcome` checked only that `sig.pubkey === resolved_by` —
self-consistency — and never compared the resolver against the pledge. SPEC §1
says the resolver of a `counterparty_signs` pledge IS the named counterparty,
and `VerifyOutcomeInput` had no pledge field, so that comparison was impossible
to make.

Proven end to end against the published 1.0.0 — both shapes verified clean and
classified a stranger's pledge as `broken`:

- an outcome naming an unrelated address as `resolved_by`, signed by that same
  address (BIP-322 passes, because the forger owns that key);
- an outcome with `resolved_by: "deterministic"` and `sig: null`, requiring
  **no key material at all**.

Public exposure is this protocol's entire enforcement mechanism, so a forged
`broken` on someone else's pledge is the attack — and it needed nothing but the
victim's pledge id.

`VerifyOutcomeInput` gains `pledge`, and `verifyOutcome` now enforces two
bindings: the outcome names THIS pledge (`pledge_id` recomputed, never trusted),
and the resolver is the one §1 names for that mechanism — the counterparty for
`counterparty_signs`, the literal `"deterministic"` otherwise. Violations return
`E_OUTCOME_RESOLVER_UNAUTHORIZED`, the code SPEC §10 and SECURITY §6 already
named and which nothing emitted.

**Fails closed.** Omitting `pledge` is an error unless the caller passes
`skipResolverAuthorization: true` — the same shape as vote-core's refusal to
tally without a signature verifier. Legitimate skips are narrow: the conformance
vectors carry a `pledge_id` but no pledge object, and a UI may verify a pasted
envelope in isolation. Such a caller has checked shape and signature, not
authority, and must not present the result as authentic.

### Added — `pledgeCanonicalInputFromEnvelope`

The envelope-to-canonical-input projection existed in three hand-rolled copies
(verifyPledge plus two components in oc-pledge-web). One transcription slip
there is a verifier that disagrees with the signer about what was signed.
