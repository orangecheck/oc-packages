# Changelog

All notable changes to **`@orangecheck/sdk`** will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/). Wire-format / canonical-message
changes are coordinated via the relevant `oc-*-protocol` spec repo's CHANGELOG;
this file tracks the package's TS / Node / runtime API surface.

## [Unreleased]

## [1.30.0] — 2026-12-09

### Changed

- `DEFAULT_RELAYS` is `@orangecheck/nostr-core`'s `DEFAULT_RELAYS`, copied into
  a `string[]` of the SDK's own: nos.lol, relay.primal.net, nostr.mom,
  nostr-01.yakihonne.com and relay.ochk.io. relay.damus.io and nostr.oxtr.dev
  leave it. An attestation the SDK publishes with no `relays` now lands where
  the family's readers look. Pass `relays` to choose your own.
- Depends on `@orangecheck/nostr-core` `^0.9.1`.

## [1.29.0] — 2026-12-04

### Added — an optional key-holder check (OC Attest 2.3.0)

- `verify(input, { keyHolder })` judges a signature that verifies under
  KEY-HOLDER.md §8 with no evidence (SPEC §7.1 step 4). A refusal is
  `sig_key_held` and records that could not be read are `sig_key_unread`,
  each in place of `sig_ok_*`, and neither is ok. A judge that throws, or
  answers nothing a verdict looks like, is `sig_key_unread`, never a refusal.
  `check()` passes `verifyOptions.keyHolder` through.
- `verifyChallenge({ keyHolder })` judges the same way (Appendix A.3): a
  refusal is `key_held`, unread records are `key_unread`, which is not a
  refusal: wait and try again. `keyHolderLive: true` sends `{ live: true }` as
  the evidence, for a relying party that resolved the address's key holder
  before it issued the challenge.
- A `keyHolder` that is not a function is a TypeError before any check, as in
  the verb cores, and so is a `keyHolderLive` that is not a boolean or is true
  with no `keyHolder`. `KeyHolderJudge`, `KeyHolderEvidence` and
  `KeyHolderVerdict` are typed here, so nothing of `@orangecheck/keys` is
  installed; keys' own tests check that its `keyHolderJudge` fits.
- `sig_key_unread` is an `UnreadReason`, so `check()` never puts `below_min_*`
  beside it. `STATUS_META` words both codes.
- The conformance runner reads `key_holder_check` on vectors `tv38`–`tv41`.
- `verifyBond({ keyHolder })` judges a bond's signature that verifies, with no
  evidence, before the coin is read (BOND.md §3 step 4), and
  `checkBondCoin({ keyHolder })` judges it again at a re-check (step 6). The
  new `BondReason` values are `sig_key_held`, which ends the bond, and
  `sig_key_unread`, which is not a refusal: at registration check again while
  the message is inside its window, and at a re-check the last check stands.
- `signatureIsValid()`, `verifyAttestationById()` and `verifyBondSignature()`
  say that they ask no key-holder judge, and which call does.

Without a `keyHolder`, nothing changes.

## [1.28.0] — 2026-11-24

### Changed

- `verify()`, `signatureIsValid()` and `verifyBondSignature()` also accept a
  signature over the attestation or bond without its final LF, which is what a
  wallet that trims the text before signing it signs. So do `check()`,
  `readAttestations()`, `verifyAttestationById()` and
  `collectSignedEnvelopes()`, which check signatures through
  `signatureIsValid()`. Those two texts are the only ones tried: a signature
  over the message with an extra LF, CRLF or a leading space, or over a trim
  that also dropped whitespace ending the last value, is still `sig_invalid`.
  The message passed in is read as before, so one without its final LF is
  still `decode_error` (`bond_malformed` for a bond), and `attestation_id` and
  `bond_id` are still the hash of the message with its LF. OC Attest 2.2.0,
  SPEC §4.1, BOND.md §3 step 4, vectors `tv36` and `tv37`.
- A signature shaped like a real one that does not hold now costs two curve
  checks to turn away, one per text. `check()`'s `VERIFY_BUDGET` still counts
  it as one check.
- If you store an attestation or bond and its signature, a pair that
  `verify()` accepted may now fail a plain byte-for-byte BIP-322 re-verify of
  the stored message. Re-check it with `signatureIsValid()` or
  `verifyBondSignature()`, or over the message and over the message without
  its final LF.
- `signatureIsValid()` is `false` for a message that is not an attestation in
  canonical form (SPEC §7.1 step 1), whatever it signs, as `verify()` already
  reads one. Pass it the attestation's canonical text.

### Added

- `signsText(address, text, signature)`: whether a base64 signature signs
  `text` for `address`, or, when `text` ends in exactly one LF, `text`
  without it. It is the check the functions above make, synchronous, for a
  caller that verifies a signature itself. Pass it the canonical text.

### Dependencies

- `@orangecheck/bip322` ^1.2.0, so `verify()`, `signatureIsValid()`,
  `signsText()` and `verifyBondSignature()` hold a BIP-322 simple signature
  to the rules OC Attest 2.2.0 SPEC §4 names (vector `tv35`).

## [1.27.0] — 2026-11-22

### Changed

- `verifyChallenge()` also accepts a signature over the challenge without its
  final LF. Sparrow on every sign path, Electrum's GUI, Nunchuk on Android and
  Bitcoin Keeper trim the text before they sign it, and for a challenge whose
  last value does not end in a space that removes exactly the final LF. Those
  two texts are the only ones tried: a signature over the challenge with an
  extra LF, CRLF line ends or a leading space is still `sig_invalid`, as is
  one over a trim that also dropped a space from the last value, and the
  message passed in is read as before. OC Attest 2.1.0, SPEC Appendix A.1
  rule 6 and vector `tv31`.
- If you store a challenge and its signature, a pair that `verifyChallenge()`
  accepted may now fail a plain byte-for-byte BIP-322 re-verify of the stored
  message. Re-check it with `verifyChallenge()`, or over the message and over
  the message without its final LF.

## [1.26.2] — 2026-11-10

### Changed

- `verify()` answers `bad_request` for an attestation whose address decodes
  as another network's than the one its message selects: a `tb1…` address
  with no `network:` line, a `bc1…` address under `network: testnet` or
  `signet`, or any regtest address (SPEC §7.1 step 3, vector `tv34`). It does
  so before `network_testmode`, so a mainnet address under `network: testnet`
  is `bad_request` outside test mode too. A message selects testnet or signet
  only by that exact `network:` value and mainnet otherwise, and the result's
  `network` and `parseCanonicalMessage().network` are that selection, never
  another value.
- `buildCanonicalMessage()` throws for a `network:` value other than
  `mainnet`, `testnet` or `signet`, and for an address of another network than
  the one the message selects.

## [1.26.1] — 2026-11-10

### Changed

- `verify()` reads each value of an attestation as written: every character
  after the first `: ` on its line, with its key matched exactly, never
  trimmed (SPEC §2.2, vector `tv33`). A value that whitespace pads is not the
  value inside it: a padded `bond:` is `bond_malformed`, an `aud:` ending in
  U+00A0 is `aud_mismatch` against `expectedAud`, a padded `expires:` is
  `expired`, a padded `issued_at:` is `decode_error` and a padded `address:`
  is `bad_request`. `createAttestationEnvelope()` and `signedEnvelope()` copy
  `issued_at` and `expires_at` from the message as `verify()` reads them.
- `buildCanonicalMessage()` and `formatIdentities()` throw for an identifier
  with whitespace at either end, which `verify()` answers `decode_error` for
  (SPEC §2.1.1). Every other message the builder writes is unchanged.

## [1.26.0] — 2026-11-09

### Added

- `isOneLineValue(value)`: whether a value can stand as one value of a signed
  line (SPEC §2.2, Appendix A.1). It holds no C0 control character, DEL,
  U+0085, U+2028 or U+2029, which a wallet may show as a line break, and no
  lone surrogate, which has no UTF-8 form.

### Changed

- `issueChallenge()` and `verifyChallenge()` read `isOneLineValue()`, so a
  challenge value holding a lone surrogate is refused when issued and
  `malformed` when verified.
- `buildCanonicalMessage()` refuses an extension value, identity, address or
  `issuedAt` that is not one line, and `verify()` answers `decode_error` for an
  attestation that holds one (SPEC §2.2, §7.1 step 1.j, vector `tv32`). Every
  message it writes from one-line values is unchanged.
- `parseIdentities()` and `formatIdentities()` throw for an identifier that is
  not one line, as they already did for one holding CR, LF or a comma.
- `signedEnvelope()` answers `null` for an envelope whose message holds a value
  that is not one line, so discovery (`discoverAttestations()`,
  `readAttestations()`, `queryRecent()` and the readers built on them) and
  `check()` leave such an envelope out, as they leave out any message that is
  not in canonical form.

## [1.25.1] — 2026-11-09

### Changed

- `verifyChallenge()` reads a challenge only in its canonical form (SPEC
  Appendix A.1) and answers `malformed` for anything else: LF line ends with
  one trailing LF, or that same text without it, as a shell's command
  substitution passes it; the `orangecheck-auth` header, then the five core
  lines in order; then extensions with lowercase ASCII keys in ascending
  order, each once and with a value; no value holding a C0 control
  character, DEL, U+0085, U+2028 or U+2029, which a wallet may show as a line
  break; each value read as every byte after the first `: `, untrimmed; and
  `issued_at` and `expires_at` written as `issueChallenge()` writes them
  (`YYYY-MM-DDTHH:MM:SSZ`, years 0000 to 9999). Every challenge
  `issueChallenge()` writes is in that form.
- `issueChallenge()` throws on an `address`, `audience` or `purpose` that
  holds any of those characters, and on a time outside the years 0000 to
  9999.

## [1.25.0] — 2026-11-08

### Changed

- `verify()` reads a message as an attestation only in its canonical form
  (SPEC §7.1 step 1), and answers `decode_error` for anything else: LF line
  ends with exactly one trailing LF; the `orangecheck` header, then the six
  core lines in order, `purpose:` and `ack:` with their exact text; a nonce of
  32 lowercase hex; an `identities:` line that parses and is written sorted;
  then extensions with lowercase ASCII keys, in ascending order, each with a
  value. Every message `buildCanonicalMessage` writes is in that form.
- `buildCanonicalMessage` throws on an extension it cannot write as one such
  line: a key that is not lowercase ASCII without a colon or space (after
  lowercasing), a core key, or a value with a CR or LF in it.
- An empty extension such as `expires: ` is `decode_error`, no longer
  `expired`: a canonical message omits it (vector tv15).
- Discovery (`check()`, `readAttestations`, `discoverAttestations` and the
  `queryBy*` helpers) leaves a message in any other form out, as it leaves out
  one that signs a key twice.

## [1.24.0] — 2026-11-06

### Changed

- Each relay's read of a subject (`readByAttestationId`, `readByAddress`,
  `readByIdentity`, and through them `check()`, `readAttestations`,
  `discoverAttestations` and the three `queryBy*` helpers) pages through
  `@orangecheck/nostr-core`'s `readPages`:
  500 asked a page, until about 2,000 events or 16 REQs a relay. A relay is
  `complete` on a page shorter than 100 events or shorter than the largest it
  sent, so a relay that serves at most 300 events a REQ is read to its end, and
  one still sending full pages at the bound is `cut_off`.
- A page whose events all share one second is stepped past (`until` one
  second lower), so what lies below it is still read. A relay that sends
  anything below it stopped short at that second and is `cut_off`. One that
  sends nothing is asked for a page of the kinds alone, and is `complete`
  only if it serves more than it sent at that second.
- A page counts every event the relay sent, ones outside the REQ's window
  included: a full page with none inside it is `cut_off`.
- A relay the caller passes by an absolute URL that is not in
  `DEFAULT_RELAYS` is asked its NIP-11 `max_limit` once the WebSocket has taken
  that URL, alongside the read's first REQ, within the fan-out's time left: a
  GET of its URL with `ws` made `http`, path kept. One declaring under 100 that sent
  anything reads `cut_off`. The default relays are not asked, however their
  URL is written (each declares 500). A relay whose NIP-11 is not read (no
  document, a CSP block, no answer in time) keeps the floor of 100: one that
  sends fewer than 100 events a REQ reads `complete` after its first page.
  `check()` asks each relay once for both of its reads, a failed GET included.
- A relay whose socket closes reads `cut_off` at once if it sent anything,
  between pages as well as within one, and `no_answer` if it sent nothing.
- Depends on `@orangecheck/nostr-core` ^0.8.2, external in the build.

## [1.23.1] — 2026-11-05

### Fixed

- `esploraSource().tip()` throws on an empty, blank or non-positive height
  body, as it does on an off-shape one. `Number('')` is 0, so an empty 200
  from the explorer read as block height 0: every coin then looked unburied
  and `checkBondCoin` answered `coin_too_recent` for coins of any age. It
  now answers `chain_unavailable`.

## [1.23.0] — 2026-11-04

### Added

- `readAttestations(options)` discovers attestations as
  `discoverAttestations` does and says whether the relays finished the read:
  `{ attestations, unread, relays }`. `unread` is `'attestation_unread'` when
  fewer than the read floor of relays finished with a short page, or one was
  cut off (`subjectReadComplete`, the rule `check()` answers by), and `null`
  otherwise. An empty list beside it is not "none", and a non-empty one may be
  missing copies, newer ones included. By id, an envelope of that id whose
  signature verifies is a finished answer on its own, since the id is the hash
  of the one message; copies whose signature fails are not. The reason is the
  one `check()` answers, so `unreadReason` decodes both. `relays` says how each
  relay's read ended (`SubjectReadState`, now exported).
- `AttestationsRead` and `SubjectReadState` types.

### Changed

- `discoverAttestations`, `getAttestationsForAddress` and
  `getAttestationsForIdentity` keep their signatures and results. Their docs
  now say an empty list may be a read that did not finish, and point to
  `readAttestations`.
- The well-known file (`generateWellKnownContent`) ends
  "Protocol: orangecheck protocol (OCP)", lowercase like its heading. Checks
  look only for the attestation ID, so files made with the old text still pass.

## [1.22.0] — 2026-11-04

### Changed

- A domain is proven by one thing, as it always was: its
  `https://<domain>/.well-known/orangecheck.txt` file naming the attestation.
  `getDnsVerificationInstructions` no longer offers a "DNS TXT record" method.
  Nothing ever read that record, so anyone who followed it could never
  verify. The instructions now end "Only this file is checked. DNS records
  are not read."
- `DnsVerificationResult.method` is always `'well-known'`. `'dns-txt'` was
  never set; it stays in the type, documented as deprecated, so a caller that
  compares against it still compiles under `^1`, and is removed in 2.0.
- `getTwitterVerificationInstructions` stops asking for a URL to paste and
  stops promising that "the verification will check that the tweet exists".
  `verifyTwitterIdentity` cannot read X and never verifies a tweet. The
  instructions now say to share the tweet's URL and that a tweet is checked
  by hand. The text people post (`generateTweetText`, the X and Nostr
  instructions, the GitHub gist template and instructions, and the
  well-known file heading) says "orangecheck", lowercase. Checks look only for
  the attestation ID, so posts and files made with the old text still pass.

## [1.21.0] — 2026-11-03

### Changed

- Coins that were not read are unread, never a verdict. When no chain API
  lists an address's coins, `check()` no longer adds `below_min_sats` /
  `below_min_days`: a valid, bonded attestation read during an outage used to
  answer "0 sats, below threshold". `verify()` and `check()` say why in one
  code:
  - `chain_unread`: none answered (429, 5xx, timeout, network, a body that
    does not parse). Ask again. It comes beside the signature code and
    `bad_request`, as before, so every decoder published before this version
    still reads an outage, and a `failOpen` caller still lets it through.
  - `utxo_cap_unread`: a chain API said the address holds more coins than it
    lists (electrs' cap, about 500 on mempool.space). Asking again does not
    help. Anyone can put an address there by sending it dust, so it never
    comes beside `bad_request` and outranks an outage elsewhere. In `check()`
    it is the one reason. No decoder, old or new, fails it open: gate 0.3.2
    and relay-filter 0.5.5 read it as an invalid proof, and from gate 0.3.3
    and relay-filter 0.5.6 a lone `*_unread` is a closed lookup error. Before
    this version, `failOpen: true` on gate or relay-filter admitted such an
    address on every request.
  - `provider_refused_unread`: any other 4xx but 429 (a 403, a WAF block, a
    404 from a moved endpoint, a cap worded some new way), with the status in
    `chain_status`. The same rules as the cap.
- `sats`, `days` and `score` stay numbers, 0 beside any `*_unread`, and their
  doc comments now say that 0 is not a reading there. A major version will
  make them absent.

### Added

- `unreadReason(reasonsOrCodes)`: which unread a `check()` result or a
  `verify()` outcome holds, or null for a reading. Decode with it before
  mapping a reason to words: beside `chain_unread`, `bad_request` means the
  chain did not answer, never a malformed attestation.
- `chain_status` on `VerifyOutcome` and `CheckResult`, beside
  `provider_refused_unread` only.
- `STATUS_META` entries for the three new codes.

## [1.20.0] — 2026-11-03

### Changed

- `check()` checks at most 64 signatures a call that reach curve math
  (`VERIFY_BUDGET`). Anyone can publish under an address's or a handle's tag
  beside a signature that does not hold, newer than the real attestation; one
  shaped like a real signature costs a few milliseconds to turn away, and a
  read can return a thousand copies, so a flood bought that much work per
  lookup. Junk bytes that the verifier turns away before any curve math are
  checked free, so a flood of junk never hides a real attestation (as since
  1.16.2). Past 64 well-formed copies that do not hold, `check()` answers
  `attestation_unread` (ask again): never `not_found` and never the newest
  forged copy. The stake check shares the budget, and a sibling attestation
  naming another handle that it could not check makes the stake
  `stake_unread`. What stays: about 64 well-formed forgeries newer than a real
  attestation make its check read `attestation_unread` until they are gone.

### Added

- `VerifyOptions.utxoKeepMs`: keep each address's UTXO read that many
  milliseconds in this process and share a read in flight, so a server
  answering many checks of one address (thresholds that differ, say) reads the
  chain once a window. A failed read is not kept. Off unless set: a deposit
  made inside the window is not seen until it ends.

## [1.19.1] — 2026-11-03

### Fixed

- `check({ addr })` reads the address checksum and all (`@orangecheck/bip322`'s
  `normalizeAddress`). An address one character off, or text that is no
  address, answers `reasons: ['bad_request']` and asks no relay, where it used
  to come back `not_found`: an address with no attestation, when it was never
  an address. A QR code's capitals are read by the lowercase spelling
  attestations are tagged under, so they find what the lowercase does, and
  spaces around an address are dropped. An empty or blank `addr` is still no
  address: beside an `id` or `identity`, that decides. An `addr` that is not an
  address answers `bad_request` even beside an `id` or `identity`, where 1.19.0
  let the id or identity decide and never read the `addr`.

## [1.19.0] — 2026-11-02

### Changed

- `check()` answers `not_found` only when the relays finished the read: the
  read floor of them sent a short page and none was cut off, the rule the
  stake read already uses. When none was found on a read that didn't finish
  (relays refusing, dropping or cut off), it answers `attestation_unread`, so
  an outage is no longer read as an address with no attestation. The `_unread`
  suffix is what relay-filter 0.5.6 and gate 0.3.3 already read as an
  incomplete lookup, never a bad proof. `readByAttestationId` and
  `readByIdentity` sit beside `readByAddress` (internal); `queryByAttestationId`
  and `queryByIdentity` are unchanged.

## [1.18.4] — 2026-11-02

### Fixed

- `queryRecent` returns an attestation only when one of its copies has a
  signature that verifies for the address its message names (OC Attest §6.1
  rule 4). It returned one envelope per `attestation_id` whatever the
  signature, and an id with a single copy was never checked, so a message
  naming any address beside a junk signature counted in aggregate views (such
  as attest.ochk.io's `/api/stats` and its featured attestation). Each event is
  also checked under NIP-01 before anything is merged (§7.2): an event whose id
  is not its hash, whose signature fails, or that is not a kind-30078
  `oc-attest` event is dropped. `collectSignedEnvelopes` takes `{ validOnly }`
  for this; `check()`'s lookups are unchanged.

## [1.18.3] — 2026-10-31

### Fixed

- `verifyNostrIdentity` (and so `verifyIdentity` and `verifyAllIdentities` for
  `nostr:` identities) counts only a kind-1 note whose `pubkey` is the npub
  being verified. It asked relays for that author's notes but accepted any
  validly signed note a relay returned, so a note by another key containing the
  attestation id verified the npub. `isNostrIdentityVerified` already checked this.
- `verifyAttestationById` returns an attestation only when its signature
  verifies for the address its message names, and null otherwise. It checked
  only that the id is the message's hash and that the relay's index tags agree,
  so a message naming any address beside a junk signature came back as that
  address's attestation. A valid attestation comes back as before.
- `check({ identity })` holds one address to one bond (SECURITY.md §3) only on
  a read of the address that a flood could not cut off. The by-address read
  stopped silently on a page stuck on one second, at its 4-page bound, on a
  timeout and on a CLOSED, so 501 events under the address's `t` tag hid its
  other attestation and `stake_shared` never fired. Each relay's read now ends
  complete, cut off or unanswered. When no attestation backing another identity
  is found, the answer stands only if the read floor of relays (those asked,
  less 2, plus 1) finished with a short page and none was cut off. Otherwise
  `ok` is false with the new reason `stake_unread`: ask again. One found is
  `stake_shared` whatever the read. The stake is read only once every other
  check has passed, so `stake_shared` and `stake_unread` only ever come alone,
  and a failing check costs no paged read.

## [1.18.2] — 2026-10-25

### Changed

- Needs `@orangecheck/bip322` ^1.1.3, whose `decodeAddress` returns null for
  text longer than any address before decoding it. `verifyChallenge`,
  `verify()` and the bond reader read addresses through it, so a server can
  pass request input in as it arrives.

## [1.18.1] — 2026-10-25

### Changed

- **Options are read from the caller's own keys.** `check()` and `verify()`
  throw a `TypeError` when an option they read is only inherited: set on the
  options' prototype (`Object.create({ minSats })`) or on `Object.prototype`.
  Held, with every option check in oc-packages, to auth-core's `test-vectors/option-bags.json`.
- `issueChallenge()` and `computeScore()` check their options, which they did
  not before: an option they do not read, or an inherited one, throws a
  `TypeError`. `issueChallenge()` reads only `address`, `ttlSeconds`, `nonce`,
  `audience`, `purpose` and `now`; `computeScore()` reads only `algorithm`.

## [1.18.0] — 2026-10-25

### Changed

- **A `bond:` value is read as OC Attest SPEC §2.2 writes it.** `verify()`
  reads the amount from base-10 ASCII digits of at most 2^53 - 1 only, and
  fails any other value (`5000abc`, `1e9`, `+5000`, `5000.0`) with the new
  status code `bond_malformed`, before it reads the chain.
  `buildCanonicalMessage()` throws rather than write such a value.

### Added

- `readBondExtension(value)`: the amount a `bond:` value gives, or null.
  Held, with sdk-py, to conformance vector `tv29`.

## [1.17.1] — 2026-10-24

### Changed

- **`createAttestationEnvelope()` copies `issued_at` from the signed line
  `verify()` reads:** the first line whose key is `issued_at`, in any case,
  split at its first colon. Other text containing `issued_at: ` does not set
  it.

## [1.16.2] — 2026-10-22

### Changed

- **A lookup by id, address or identity reads every event under the
  subject's tag,** paged by `until`, up to 2,000 per relay, and the signatures
  choose among them. A lookup by id reads every copy under the `d` tag.
- **`check()` tries every candidate's signature,** newest signed `issued_at`
  first, until one holds.
- **A message that signs any key twice is refused:** `verify()` answers
  `decode_error`, and discovery and `check()` leave it out (OC Attest SPEC
  §2.2).

## [1.16.1] — 2026-10-22

### Changed

- **`verify()` reads the signed `issued_at` as an RFC 3339 time** (OC Attest
  SPEC §7.1.g) and answers `decode_error` when it is not one.
- **`verify()` answers `not_yet_valid`** when the signed `issued_at` is more
  than two minutes ahead of the verifier's clock, the same allowance
  `check()` uses to rank attestations. New status code `not_yet_valid`.

## [1.16.0] — 2026-10-22

### Fixed

- **A signature's bytes decide its scheme.** `verify()`, `signatureIsValid()`
  (and so `check()` and discovery) and `verifyChallenge()` treat a 65-byte
  signature as legacy BIP-137 on every address type it can stand for (P2PKH,
  P2SH-P2WPKH, P2WPKH, P2TR) and anything else as BIP-322 simple, the rule
  `@orangecheck/bip322` verifies by. `verify()` used to pick the scheme from the
  address and the signature's first base64 letter, so a valid BIP-137
  signature on a `3…` address passed or failed with its recovery id, and
  passed on a `bc1…` address labelled `sig_ok_bip322`. `verifyChallenge()`
  with `scheme: 'legacy'` refused every address but P2PKH.

### Changed

- `verify()` labels each signature by the scheme that verified it:
  `sig_ok_legacy` or `sig_ok_bip322`. `sig_unsupported_script` now means a
  BIP-322 full or proof-of-funds signature, which is not supported, and
  `verifyChallenge()` answers those with `sig_unsupported_scheme`.
- The `scheme` input of `verify()`, `signatureIsValid()` and
  `verifyChallenge()` is deprecated and ignored.
- Requires `@orangecheck/bip322` ^1.1.0, which reads the `smp` prefix.

### Added

- `verifyChallenge()` returns `scheme` on success.

## [1.15.0] — 2026-10-21

### Changed

- **Signed fields only.** `check()`, `discoverAttestations()` and
  `queryRecent()` read `address`, `identities`, `issued_at` and `expires_at`
  from the signed message (OC Attest SPEC §5.3). The envelope's copies of those
  fields are not used, and `message_b64url` is re-encoded from the message.
- **`check()` takes the newest attestation whose signature holds,** ordered by
  its signed `issued_at`. An `issued_at` more than two minutes ahead of the
  verifier's clock is not valid yet. Only attestations the address signed count
  toward `stake_shared`.
- **Discovery keeps one envelope per id;** where copies of one id carry
  different signatures, the first whose signature holds.
- **`verify()` treats an `expires` value that is not an RFC 3339 date-time as
  expired.**

### Added

- `signedEnvelope(envelope)`: the envelope with its signed fields read from its
  message, or null when the message names no address or no RFC 3339
  `issued_at`.
- `signatureIsValid({ addr, msg, sig, scheme })`: the signature check alone,
  with no chain lookup.

## [1.14.1] — 2026-10-21

### Fixed

- **`discoverAttestations` returns each attestation once.** It merges every
  relay's events, and a publish reaches all of them, so an attestation came
  back once per relay holding it: attest.ochk.io's discovery listed 32 rows for
  8 attestations on four relays. An attestation's id is the hash of its message,
  so the first valid copy of each is kept; a broken copy never displaces a valid
  one.

## [1.14.0] — 2026-10-21

### Changed

- **`DEFAULT_RELAYS` swaps relay.snort.social for nostr.oxtr.dev**: relay.damus.io,
  nos.lol, nostr.oxtr.dev, relay.ochk.io. relay.snort.social now runs in
  memory; on 2026-10-21 it answered OK true to 16 rebroadcast family events and
  served none of them back. nostr.oxtr.dev kept all 37 it was sent an hour
  later.

## [1.13.0] — 2026-10-16

### Changed (security) — the nullifier is keyed

- `bondNullifier(key, audience, outpoint)` takes the registry's secret key
  first (at least 32 bytes) and returns HMAC-SHA256. 1.12.0's unkeyed hash
  could be inverted: outpoints are public, so an audience could hash every
  unspent output that met the claim's floors and find the coin in minutes.
  A breaking change to a day-old function, made before any third party used it.
- The signed acknowledgement reads "I back this subject with this coin. It
  stays in my wallet." Messages with 1.12.0's wording no longer parse.

### Added

- `verifyBondSignature` refuses a signing window longer than an hour
  (`bond_window_too_long`; `maxWindowSeconds` to tune it,
  `BOND_MAX_WINDOW_SECONDS` exported), so a signature can't stand as a
  standing re-pledge.

### Fixed

- Times that roll over, such as `T24:00:00Z` or February 30, are malformed
  rather than read as the next day.
- `esploraSource` treats a missing or garbled tip as an outage. A tip that
  wasn't a number made every coin look confirmed.

## [1.12.0] — 2026-10-16

### Added — bonds (oc-attest-protocol `BOND.md`)

- `issueBondMessage`, `buildBondMessage`, `parseBondMessage`, `bondId`:
  the eight-line `orangecheck-bond` message, content-addressed.
- `verifyBondSignature` (shape, subject, signing window, BIP-322) and
  `checkBondCoin` (the coin is an unspent, confirmed, 6+ deep output of the
  signing address), composed by `verifyBond`.
- `bondNullifier(audience, outpoint)` and `bondFloors(sats, ageBlocks)`: what an
  audience sees instead of the coin.
- `esploraSource(base)`: chain state from one named Esplora API, with no
  silent fallback.

### Fixed — old dust no longer lends its age to a fresh deposit

- `check({ minSats, minDays })` compares `minDays` with the youngest of the
  oldest coins that cover `minSats`, as `CheckResult.days` already documented.
  It took the single oldest coin, so a year-old 546-sat output beside 100,000
  sats deposited today passed `minDays: 365`. `verify()` takes the same rule as
  `VerifyOptions.coverSats`; without it, its metrics are unchanged.

## [1.11.0] — 2026-10-16

### Changed — signatures verify through `@orangecheck/bip322`

- `verify`, `check` and `verifyChallenge` verify BIP-322 and legacy signatures
  with `@orangecheck/bip322` instead of `bip322-js` and `bitcoinjs-message`.
  bitcoinjs-lib 6.1.9 (2026-10-13) made PSBT extraction throw on BIP-322's virtual
  `to_spend` input, so bip322-js, and every check built on it, rejected every
  signature. A fresh install of 1.10.0 reported `sig_invalid` for every
  attestation.
- A segwit signature must carry `SIGHASH_ALL` and a witness must parse exactly,
  as BIP-322 requires. bip322-js accepted both.
- A failure inside verification is no longer reported as `sig_invalid`; it
  surfaces as `bad_request`, so a broken verifier can't call real attestations
  forged.
- Dropped dependencies: `bip322-js`, `bitcoinjs-message`,
  `@bitcoinerlab/secp256k1`.

## [1.10.0] — 2026-10-08

### Changed — cached identity checks bind to the identity asked about

- `isGitHubIdentityVerified` counts only gists whose `owner.login` is the
  username passed. Keep the API's `owner` field in the cache.
- `isDnsIdentityVerified` refuses a well-known file whose `Domain:` line names
  another domain. A bare TXT value is still accepted on the id alone.
- `isNostrIdentityVerified` recomputes each cached note's id and checks its
  signature, as `verifyNostrIdentity` already did.

## [1.9.0] — 2026-10-07

### Deprecated

- `VerifyOptions.demoMode` has no effect. `verify()`, and `check()` through
  `verifyOptions`, always check the signature and chain state whatever
  options are passed. The field stays in the type so existing callers still
  compile; it goes in 2.0.

## [1.8.0] — 2026-09-24

### Added

- `queryRecent(relays?, limit?)` — the most recent attestations across every
  publisher, for aggregate views such as network stats. Filters on the
  `#t=["oc-attest"]` family marker, because kind 30078 is shared by every
  NIP-78 app. Keeps envelopes whose `attestation_id` is the hash of their
  message, one per id, and shares the fan-out deadline with the other queries.
  Signatures are not checked; call `verify()` on anything you act on.

### Changed

- `bond_zero` and `bond_pending` detail text says "stake" rather than
  "reputation score", matching the reference site.

## [1.7.0] — 2026-09-23

### Changed — `check()` resolves its subject from the signed message

- A Nostr identity matches in either spelling. SPEC §2 binds `nostr:npub1…`,
  relays and event authors carry hex, and the reference site accepts both. A
  lookup by one form now finds a binding written in the other, so
  `@orangecheck/relay-filter` can look up an event's hex `pubkey` directly.
- The subject is taken from the signed canonical message: the queried id,
  address, or identity must appear there. Event tags are indexes, not claims.
- Discovery skips an event whose `d` or `t` tag disagrees with its envelope
  (NIP_ORANGECHECK "Required invariants").
- **One bond, one identity per protocol** (SECURITY.md §3). A query by identity
  returns `ok: false` with reason `stake_shared` when the same address also
  binds a different identity on that protocol, in the same attestation or
  another one. Holders who want two Nostr keys gated use two addresses.

### Added

- `nostrPubkeyToHex()` and `nostrIdentifierForms()`.

## [1.6.0] — 2026-09-11

### Added — the parameter types of `buildCanonicalMessage` are exported

`Extensions` is its second parameter and `BuildOptions` its third, and neither
was re-exported from the index, so a consumer calling the public function had no
way to name the types it takes — oc-www had to recover one with
`Parameters<typeof buildCanonicalMessage>[1]`. Types only, no runtime change.

## [1.5.2] — 2026-09-03

### Changed

- Documented why `relay.damus.io` stays in `DEFAULT_RELAYS` even though it
  fails to connect from at least one serverless runtime. It is reachable from a
  browser (~391ms, real events), its NIP-11 declares no `auth_required` or
  `restricted_writes` — so this is datacenter-IP filtering rather than policy —
  and since `FANOUT_DEADLINE_MS` is a shared budget, a relay that cannot
  connect resolves immediately and costs no latency. Removing a relay that
  works for most callers to tidy one runtime's status field is the wrong trade.

  The note also says what to do about it: if you run this SDK server-side and
  need certainty about coverage, pass `relays` explicitly. Silent partial
  coverage is the hazard, not latency.

  No code change. Full reasoning in the workspace's
  `research/RELAY-COVERAGE-DECISIONS.md`.

## [1.5.1] — 2026-09-03

### Fixed

- Re-export `FANOUT_DEADLINE_MS` from the package root. 1.5.0 exported it from
  `src/nostr.ts` but not from `index.ts`, so the constant the 1.5.0 notes tell
  you to compare against `@orangecheck/gate`'s `lookupTimeoutMs` was not
  actually reachable — `import { FANOUT_DEADLINE_MS } from '@orangecheck/sdk'`
  threw. `DEFAULT_RELAYS` sits right beside it and was exported, so this was
  just an omission. No behaviour change.

## [1.5.0] — 2026-09-03

### Fixed

- **`check()` took 10.4 seconds. It now takes about one.** The relay queries
  fan out with `Promise.allSettled`, so a fan-out costs as long as its
  *slowest* relay — and `relay.nostr.band`, in `DEFAULT_RELAYS`, had stopped
  accepting TCP connections altogether (DNS still resolves; port 443 never
  completes a handshake, from two independent networks, and the apex
  `nostr.band` is down too). Every call paid the full 10s per-relay timeout.

  ```
  check({ addr })  1.4.0   10.4s
  check({ addr })  1.5.0    1.0s
  ```

  Two changes: `relay.nostr.band` is out of `DEFAULT_RELAYS`, and all four
  fan-outs (`publishToRelays`, `queryByAttestationId`, `queryByAddress`,
  `queryByIdentity`) now share one wall-clock budget, `FANOUT_DEADLINE_MS`
  (4000). The second matters more — whichever relay is dead or slow next, a
  fan-out is bounded.

- **This was breaking `@orangecheck/gate` outright, not just slowing it.** Gate
  races `check()` against a 5s `lookupTimeoutMs`, so a 10.4s lookup lost the
  race every time and no address-based gate decision could ever succeed.
  `FANOUT_DEADLINE_MS` is deliberately below that 5s default, and a test now
  asserts the relationship so raising one without the other fails loudly.

  Dependents pinning `^1.4.0` pick this up with no change on their side.

### Notes

- `relay.damus.io` stays in the defaults. It is unreachable from some
  serverless runtimes but answers in ~390ms from a developer machine and
  returns real events, which reads as datacenter-IP blocking rather than an
  outage. With a shared deadline an unreachable relay is cheap, so there is no
  reason to drop one that works for most callers.

## [Unreleased]

- _(no pending changes)_

## [1.17.0] — 2026-10-23

### Changed

- **Unknown options throw.** `check()` and `verify()` reject with a
  `TypeError` naming an option they do not read, and `check()` does the same
  for a key in `verifyOptions`. They read only the keys in `CheckParams` and
  `VerifyOptions`.

## [1.3.0] — 2026-05-18 · Remove the Binding Attestation API (reverted)

Removes `verifyBinding`, `buildBindingMessage`, `bindingId`,
`buildBindingEventTemplate`, `assembleBindingEnvelope`, `xOnlyHexToNpub`
and their types — the entire Binding Attestation surface added in 1.1.0
and 1.2.0 (both two days old, no external consumers).

That API was built on a mis-designed premise: a *mutually-signed* BTC ⇄
Nostr artifact requiring the Nostr key to counter-sign. oc-attest is a
**single-signature** protocol — one BIP-322 signature by the Bitcoin
address links it to a list of *self-asserted* handles (Nostr, GitHub,
DNS, Twitter); Nostr is transport, not a trust root. Identity linking is
already served by the v0 `createAttestation` / `verify` API, unchanged.
The `oc-attest-protocol` v1 spec and Nostr kind 30079 were reverted in
lockstep.

## [1.2.0] — 2026-05-16 · Binding Attestation issuer-side construction

Additive. Completes the round-trip for the v1 Binding Attestation — v1.1.0
shipped verification, this ships the construction helpers an issuer needs:

- `xOnlyHexToNpub(hex)` — encode a 32-byte x-only Nostr key as `npub1…`
  (inverse of the §6 decode).
- `buildBindingEventTemplate({ message, btcSignature, nostrPubkeyHex, btc })`
  — the unsigned kind-30079 NIP-01 event template; pass it to a NIP-07
  `signEvent` to obtain the Nostr counter-signature.
- `assembleBindingEnvelope({ message, btcSignature, nostrEvent })` — the
  full §5 transport envelope, structural fields re-derived from the signed
  message.

A round-trip conformance test confirms `assembleBindingEnvelope` rebuilds
an envelope that `verifyBinding` accepts. The v0 API is unchanged.

## [1.1.0] — 2026-05-16 · Binding Attestation verifier (OC Attest v1)

Additive. Reference implementation of the v1 Binding Attestation
(`oc-attest-protocol/SPEC-BINDING.md`) — the mutually-signed BTC ⇄ Nostr
identity bond. Three new exports:

- `buildBindingMessage(input)` — the canonical 8-line binding message,
  with the §3.5 line-smuggling defense (rejects CR/LF/control in any
  field).
- `bindingId(message)` — `SHA-256(message)` content address.
- `verifyBinding(envelope)` — the full §7 verification algorithm: BIP-322
  root proof + Nostr (BIP-340 Schnorr) counter-signature + the
  single-message rule, pure and offline, zero trusted party.

Conformance: all 8 `bv*` vectors from the protocol repo pass (binding
canonical message, `binding_id`, mutual-signature verify, tampered-sig
rejection, line-smuggling rejection, header cross-verify rejection).
The v0 stake-attestation API is unchanged.

## [0.1.5] — Initial published state

Initial public release. TypeScript core — `check`, `verify`, `createAttestation`. Byte-equal to `orangecheck` (Python).

The package passes its conformance harness in CI on every change. See the
shared [conformance vectors](https://github.com/orangecheck/oc-packages#conformance)
section in the monorepo README for the cross-impl byte-equality discipline.

[Unreleased]: https://github.com/orangecheck/oc-packages/compare/orangecheck-sdk-v0.1.5...HEAD
[0.1.5]: https://github.com/orangecheck/oc-packages/releases/tag/orangecheck-sdk-v0.1.5
