# Changelog

All notable changes to **`@orangecheck/keys`** will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/). README.md is the normative text
until it moves to a spec repo, and `test-vectors/keys-v1.json` pins it.

## [Unreleased]

## [0.10.5] — 2026-12-19

### Changed

- `openKeysWindow` opens the key page centred over the window that opens it,
  on whichever monitor that window is on, from its `screenX`, `screenY`,
  `outerWidth` and `outerHeight`. Its first argument may carry those four
  numbers, and a browser `window` does; without them the browser places the
  window. `KEYS_WINDOW_FEATURES` is still the window's size.

## [0.10.4] — 2026-12-18

### Changed

- **A key-record read is complete with two of five relays not answering.**
  Key records carry a write quorum of their own, 3 (OC Attest KEY-HOLDER 1.1.0
  §9), so `WRITE_QUORUM` is 3 and `readFloor` is the number asked, less 3,
  plus one, and never fewer than one: three of the five relays verifiers ask,
  where it was four (KEY-HOLDER §7). The floor and the quorum together exceed
  the relays asked, so a complete read reaches at least one relay holding each
  published record. The floor rests on ochk.io publishing each record to at
  least three of the relays verifiers ask. The records of every verb keep their
  own quorum of 2.
- `hostKeyHolder` builds a judge from three distinct relays (`WRITE_QUORUM`),
  where it took two. A list of two leaves the judge missing, which is unread
  under enforce, never a pass. Unset or empty, it is still nostr-core's five.

## [0.10.3] — 2026-12-17

### Changed

- On Cloudflare Workers a judge call reads each relay's page size (NIP-11) at
  most once, its issuer read and address read sharing it, and never waits on a
  read another request started: a fetch there belongs to the request that made
  it. nostr-core 0.9.4 keeps what was read for the isolate's life, and asks
  with `redirect: "manual"`, which Workers takes with no compatibility flag.
  Requires `@orangecheck/nostr-core` ^0.9.4, whose `requestScopedSockets()`
  now tells keys it is on Workers.

## [0.10.2] — 2026-12-17

### Changed

- **On Cloudflare Workers one judge call shares one socket per relay.** A
  call's issuer read and address read each dialled their own, ten sockets for
  the five default relays, and a Workers request keeps six open, so the rest
  waited behind them (100 to 600 ms, measured in production). Each call now has
  a pool of its own, closed when the call ends, so no socket outlives the
  request that opened it. Each tag is still its own subscription, and a tag's
  read still waits for every relay asked, up to its deadline. Within a call, a
  relay that refuses the handshake is dialled once more half a second later,
  as nostr-core's pools do on every other runtime.

### Added

- `KeyHolderSource.call`, optional: a `read` for one judge call, ended once the
  call has its verdicts. `relaySource` gives one on Workers; every other
  runtime keeps the process's pool.

## [0.10.1] — 2026-12-17

### Fixed

- **On Cloudflare Workers each read dials its own relay sockets.** A socket
  there belongs to the request that opened it, so a warm isolate's later call
  could not use the process's pool and waited out its relay deadline, `unread`.
  Workers is told by `navigator.userAgent` or a global `WebSocketPair`; every
  other runtime keeps the pool. A tag's read still waits for every relay asked,
  up to its deadline.

## [0.10.0] — 2026-12-13

### Added

- **The key window signs a wallet link or unlink** (README §11). `SIGN_PURPOSES`
  gains `wallet_link` and `wallet_unlink`, which only ochk.app may ask for. The
  text is a KEY-HOLDER §2.6 or §2.7 record for the window's account, and exactly
  the one whose id sign start named: `SignContext.textSha256` carries that id
  and `readSignStart` reads it as `text_sha256`. Vectors `kg01` and `kg02` hold
  both purposes and their refusals.

### Changed

- **`SignPurpose` has five members.** A consumer with an exhaustive
  `Record<SignPurpose, …>` adds the two wallet purposes when it moves to 0.10.0.
- **`readSignStart` refuses a `text_sha256` on a purpose that is not a wallet
  one** (`attempt_invalid`), so the window and ochk.io never disagree on what
  is signed.
- **`SIGN_PURPOSES` and `mayAsk('parent', …)` now admit the wallet purposes.**
  A route that takes either as its allow-list, such as ochk.io's
  `POST sign/ticket`, refuses `wallet_link` and `wallet_unlink` itself
  (`purpose_refused`): those tickets come only from the wallet-link routes,
  each bound to its row. The window still refuses a wallet start with no
  record id, so nothing is signed either way.

## [0.9.2] — 2026-12-09

### Changed

- **`hostKeyHolder` reads block headers from blockstream.info by default**
  (README §10). Its requests are mempool.space's, so a proof or since block
  checks the same way. From a server function blockstream.info answers in about
  0.3 s, where mempool.space took about 2.9 s a request (measured 2026-12-06),
  and a header is two requests, which did not fit a judgment's 5 s. A site that
  passes `headers` keeps its own. A page that runs it under a
  Content-Security-Policy needs `https://blockstream.info` in `connect-src`.

## [0.9.1] — 2026-12-09

### Changed

- **`relayJudge`'s process pool dials a relay that refused the handshake once
  more** (README §5). With no `query` of your own on a server, a relay that
  answers the WebSocket upgrade with an error is dialled again half a second
  later, as nostr-core's page pool already does, while the read's deadline
  leaves room for it; a second refusal in a row is not retried. A public relay
  can answer an upgrade with a 429 when one host dials it often, and the second
  try often gets through. A relay whose socket opened gets the same redial the
  next time it refuses, including after the socket sat idle in a frozen
  process; this needs `@orangecheck/nostr-core` ^0.9.3. What a read counts is
  unchanged: an answer on the redial is that relay's own answer, the read still
  ends by nostr-core's deadline, and no relay that refused is skipped in a
  later read.

## [0.9.0] — 2026-12-09

### Changed

- **`relayJudge` asks each relay's page size as a read starts** (README §5).
  The NIP-11 `max_limit` read now runs beside the relay's answer instead of
  after its first page, so a relay slow to serve its document costs at most
  that read's own timeout from the start, not that timeout on top of its
  answer. What the read counts is unchanged: a relay that sent the tag and
  declares a page under nostr-core's `MIN_PAGE` is still cut off, and a pool
  of your own (`query`) reads no document unless you pass `maxLimit`.
- **The judge reads a since block as soon as a read names it** (README §5).
  `KeyHolderSource.read` takes a third argument, `since(height)`, which a read
  may call with the since height of a copy with standing before it ends;
  `keyHolderJudge` then reads that block at once, up to sixteen a call, and
  still once a call. `relayJudge`'s read calls it as relay pages come in,
  checking at most 64 events early, so the header read runs beside the
  relays' answers instead of after them. What a read returns, and every
  verdict, is unchanged, and a source of your own that ignores `since` works
  as before. One read checks each event and each signature once across its
  early look and its result.
- **`relayJudge`'s reads share one socket per relay in a process** (README
  §5). With no `query` of your own and nostr-core's page pool off (a server),
  reads go through one pool for the process (nostr-core 0.9.0
  `createRelayPool`): a socket stays open ten seconds after its last use
  (`PROCESS_POOL_IDLE_MS`, well under the 55 s a default relay waited after
  an unanswered ping before it dropped a socket), adds no redial and skips no relay that refused,
  and a read that finds every subscription on a socket taken gets a socket of
  its own. Every record is still read again each call; what is read and
  counted is unchanged. In a page with nostr-core's pool on, reads use that
  pool. Needs `@orangecheck/nostr-core` ^0.9.0.

## [0.8.0] — 2026-12-08

### Added

- **Lock v2** (README §3). One bundle per account holds `I || W` under a
  random account key K, named by a 16-byte `kid`, and each v2 passkey copy
  holds K, so a new W takes one passkey prompt. The phrase copy is unchanged.
  - `makeBundleKey`, `lockBundle`, `lockKeyWithPasskey` (which refuses a K that
    does not open the bundle), `openBundle`, `bundleAad`, and the shape checks
    `isLockBundle` and `isLockedKeyCopy`.
  - `openWithPasskey(copy, prfOutput, bundle?)` opens both versions; a v2 open
    hands back K. `OpenFailure` gains `bundle_mismatch`: a v2 copy beside the
    bundle of another account, address or K.
- **Replacing W: `wallet_rotate`** (README §3). `ROTATE_DEPTHS` (`new_words`,
  `new_lock`, `restore`); `rotateLock`, the frame's new bundle for a depth;
  `rotationCommit`, what ochk.io's commit stores, keeps and deletes, and its
  refusals (`malformed`, `depth_mismatch`, `no_phrase`, `unknown_credential`,
  `last_way_in`).
- **`wallet_rotate` in the lock authorization**, with `credential_id: -`.
- **The frame's calls carry v2** (README §9). `readLockChange` and
  `readSignStart` read `bundle` (null without one) and refuse copies of another
  version or kid; `readLockChange` reads `wallet_rotate` with its `depth`, and
  create options only for `add_passkey` or a restore. `copyRequest` and
  `readStoredCopy` carry the bundle beside a v2 copy; `rotateFinishRequest`
  builds a rotation's finish.
- `test-vectors/keys-v1.json`: 150 vectors. `kl10`-`kl13` (the bundle, v2
  copies and their refusals), `kz01`-`kz05` (each depth, and the commit rule
  over twenty cases), and `wallet_rotate` in `ka01`-`ka03`. The Python
  cross-check reads each.

### Changed

- `openWithPasskey` and `openWithPhrase` answer `bundleKey` beside the
  secrets: K from a v2 copy, null otherwise. `FrameLockChange` and
  `FrameSignStart` gain `bundle`. A reader that does not use them is unchanged.

## [0.7.0] — 2026-12-08

### Added

- **The frame's recovery phrase and sign-in calls** (README §9). The key
  frame makes the phrase copy, restores with the 24 words and signs in with a
  lock passkey over routes ochk.io already serves, and reads each answer here.
  - `readLockChange` takes the operation it expects (`add_passkey` by
    default, or `phrase_copy`) and reads the phrase copy lock start sends, or
    null. A change of another operation is `attempt_invalid`, as before.
  - `phraseFinishRequest` builds phrase_copy's finish, and
    `answeredState(v, 'committed')` reads it.
  - `FRAME_ROUTES.signin` names the options and verify routes;
    `signInOptionsRequest`, `readSignInOptions`, `signInVerifyRequest` and
    `readSignInCode` build and read them.

## [0.6.0] — 2026-12-08

### Added

- **Each key-holder line names why the judge refused** (README §10). The
  line `ruledJudge` logs gains `refusals`: each refused signature's reason
  once, in the order of the new `KEY_HOLDER_REFUSALS` export, with any other
  reason an inner judge gives as `other`. A host can now tell a refusal
  enforce should make from one it should not before it turns enforce on.

## [0.5.0] — 2026-12-05

### Added

- **Signing for a page** (README §11). The key window signs only a closed
  set of texts with the identity address: an OC Attest A.1 re-proof for
  ochk.app, and an OC Lock v3 bind or v2 revocation for chat.ochk.io and
  vault.ochk.io.
  - `signable` checks a text against the set; `signFor` signs one it takes.
  - `@orangecheck/keys/page`, a new entry that imports nothing, holds the
    page's request and answer, the purposes each opener may ask, and the
    reason words.
  - It also holds the page's side of the handshake with the key page
    (`openKeysWindow`, `watchClosed`, `connectFrame`, `isFrameReady`,
    `readFrameMessage`, `KEYS_PROTOCOL`), as ochk.app has run it since the
    takeover, so ochk.app and wallet-adapter share one copy.
  - `FRAME_ROUTES.sign` names ochk.io's ticket and start routes, and
    `readSignStart` reads start's answer, its `opener` included.
  - Vectors `kg01` and `kg02`.
- **The rule a reader site runs** (README §10). `@orangecheck/keys/host`,
  a new entry: `hostKeyHolder` takes the site's flag, the first issuer and
  its relays as set, and answers the `keyHolder` a verifier takes, or none
  under off. An issuer or relay list it cannot use leaves the judge missing,
  so enforce reads it as unread. `HEADER_READ_MS` is its header read's bound.

## [0.4.0] — 2026-12-04

### Added

- `@orangecheck/keys/rule` (README §10): `keyHolderRule(value, unknown?)`
  reads a host's off, report or enforce flag, and
  `ruledJudge(rule, judge, { budgetMs, surface, log })` gives the judge a
  verifier takes under it. Under report nothing is refused and each
  non-acceptance answers `not_enforced`; under enforce a slow, missing or
  throwing judge is unread. Each call is logged with its time against the
  budget. The entry imports nothing, so a page can load it.

## [0.3.0] — 2026-12-03

### Added

- The key frame's calls to ochk.io (README §9): `FRAME_ROUTES`,
  `TICKET_HEADER`, a builder for each request body (`handoverRequest`,
  `copyRequest`, `finishRequest`, `lockFinishRequest`, `leaveBody`,
  `attemptPath`), and a reader for each answer (`readAttempt`,
  `answeredState`, `readHandoverPoll`, `readStoredCopy` with
  `FINISH_CHALLENGE_MIN`, `readFinished`, `readLockChange`,
  `readLockFinished`, `sameCopy`, `reasonWord`). The frame and ochk.io's
  tests both use them, so a field renamed on one side fails the other's
  tests. `readAttempt` is the frame's attempt check, moved here.

## [0.2.0] — 2026-11-30

### Added

- `keyHolderJudge({ issuer, read, blockHash })` (README §5): the key-holder
  rule as one call a verifier makes, `judge(address, evidence)` and
  `judgeMany(signatures)`, over the caller's own relay read and header chain.
  `judge` carries `judgeMany`, so a core passed only `judge` judges a whole
  verification's signatures in one call. Each call, `judge` or `judgeMany`,
  reads the issuer tag, each address's tag and each block once and keeps
  nothing after, so a later call sees a takeover published since. It reads
  each tag on its own and eight at a time across calls, takes a read that
  throws as short of the floor, and checks only the issuer hand-overs out of
  a key the first issuer reaches, each record once however many copies carry
  it. A block read that throws is no answer, never a block the chain lacks: a
  verdict resting on one is `unread`, and a term it would end is not
  resolved, so there are none. `ISSUER_TAG` is the issuer records' tag.
- `@orangecheck/keys/read` (README §5): `relayJudge({ issuer, headers })`,
  `keyHolderJudge` over relays (nostr-core's `DEFAULT_RELAYS` by default) and
  a stamp-ots header source, with `WRITE_QUORUM`, `readFloor` and
  `TAG_HEADER_READS`. A copy's proof is checked only once a signature gives it
  standing: the judge passes an address's read the issuers its walk reaches,
  and `addressSigned` keeps the copies that address's key or one of them
  signed. A signature does not cover a copy's proof, so one event from anyone,
  with no key, can still leave a tag unread, never refused. `handoversReached`
  and `addressSigned` are exported for a `read` of one's own. A proof or relay
  read with no answer leaves a tag short of the floor, never a copy with no
  anchor, and nothing is kept between calls. A relay listed twice is asked
  once. It adds `@orangecheck/nostr-core` and `@orangecheck/stamp-ots` as
  dependencies; the root entry loads neither.

### Changed

- README §5 lists every signature the verbs judge, and that a revocation is
  not judged (KEY-HOLDER 1.0-draft-14 §8).

## [0.1.1] — 2026-11-30

The code of 0.1.0, which was tagged but never published. Nothing else changes.

## [0.1.0] — 2026-11-30

### Added

- The two secrets, their derivations, the passkey and phrase locks, and the
  binding, takeover, retire, issuer and wallet-link records with the
  key-holder rule (README §1-§6), with one call per step of a key's life.
- The handover (README §7): `openCustodySeal` for the opener, `sealHandover`,
  and `newFrameKey` and `openHandover` for the key frame, on HPKE base mode
  with DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and AES-256-GCM. Its X25519
  does not need WebCrypto's. A private key is its 32 bytes, or the frame's as
  `newFrameKey` made it; any other key object is `malformed`.
- `forgetFrameKey` (README §7): the frame ends its key once the handover is
  open; its bytes are zeroed and it opens nothing after.
- `jobText` and `requestText` (README §7): the texts ochk.io's handover key
  signs for each job and the opener's key signs for each call, both Ed25519.
- The lock authorization (README §3, KEY-HOLDER §3.2): `authorizeText` and
  `authorizeSign` for the key frame, `checkAuthorize` for ochk.io, over the
  `oc-keys:authorize:v1` text that adding or removing a passkey and storing
  the phrase copy each need, signed by the identity address. The check reads
  the key holder before the signature.
- The unread verdict (README §4, §5, KEY-HOLDER §7, §8). A read short of the
  floor, or one with no issuer terms to check it under, gives `unread`, which
  is never final and never plain Bitcoin; `unresolved` is left for records
  that conflict or fail to verify. A partial read gives the user's key from
  the records in hand (`read: 'partial'`) and nothing else. With no issuer
  terms only a binding or takeover the address's own key signed blocks. A
  signature anchored below the custodial binding's own anchor is accepted as
  `before_binding`. `judgeWalletLink` reads unread the same way, and
  `readBack` decides nothing from a partial read.
- The re-seal (README §7): `sealCustody`, ochk.io's custody seal, which the
  opener also uses to seal an open seal's I to the next epoch's kid, and
  `resealJobText`, the text ochk.io's handover key signs for each re-seal job.
  Neither `sealCustody` nor `sealHandover` takes an ephemeral key from its
  caller: each seal draws a fresh one.
- A record outside its issuer's term counts for nothing and never refuses
  (README §4, KEY-HOLDER §5): a leaked old issuer key, or the current one with
  a since block below its term, cannot refuse a plain address. A custodial
  binding or takeover outside every term, or by a suspect, that its issuer
  and the address's own key signed is held aside: never noise, never a
  refusal, and it holds unread the signatures it reaches, whatever later
  check its copies fail: a binding from its anchor, as a copy in term
  failing that check refuses from it. Only a bad anchor on it refuses, every
  signature, as on any record. `KeyHolderState` gains `unplaced`, and
  `BoundState` gains `unplaced` and `unplacedTakeover`; `checkAuthorize`
  refuses either as `holder_unresolved`. A record's term is checked before
  its anchor's order, and an anchor at or below a since block counts against
  one on the chain only.
- A record copy's anchor has no default (README §4): `anchoredAt` is the
  height its checked proof attests, or `null` for none. A copy with neither
  refuses the read with `anchor_unchecked`, in every reader and both
  single-record checks, so a caller that skipped the proofs gets no plain
  Bitcoin.
- The issuer walk goes forward only, from the first issuer the spec names
  (README §4, KEY-HOLDER §5); a hand-over into an issuer is never followed.
  A hand-over is held to its issuer's term: one naming a block below it is
  noise, and the earliest anchored of the rest ends the term, so
  `IssuerTerm.until.anchoredAt` is always set. One anchored later, or not at
  all, moves no term, and one out of the last issuer with no anchor yet
  resolves nothing (`handover_unanchored`).
- A record's anchor covers its signatures (README §4): a copy is stamped over
  `anchorDigest`, SHA-256 over the tag `oc-attest-key:anchor:v1`, the id and
  the copy's signatures in a fixed order, each length-framed, and a proof
  counts only for the copy whose digest it stamps. An empty signature gives
  no digest, so it never frames like a missing one. Each copy's `anchor` is
  `{ digest, height }` or `null`, in place of `anchoredAt`, and `Issued`
  carries `anchorDigest`. A proof of the id alone anchors nothing, so records
  stamped over their ids are stamped again. `judgeSignature` takes as
  `anchoredAt` only an anchor of the signature itself (README §5).
- Suspects (README §4): `resolveIssuers` gives the key each hand-over it
  sets aside names, anchored or not, and onward, and `VerifyContext` carries them
  as `suspects`, without which `resolveKeyHolder` refuses
  (`suspects_unchecked`) and a record by one is `issuer_suspect`.
- A refusal names its record (README §4, §5): a refused state carries
  `cause`, the latest record that refuses, its anchor and the state without
  it. A signature anchored below that record reads as without it, and while
  no proof covers the record it makes an anchored signature at most unread;
  `judgeWalletLink` reads both keys' refusals at the link's anchor the same
  way. `bad_anchor` names no record and refuses every signature.
- `test-vectors/keys-v1.json`: 139 vectors, the `kx` handover and re-seal,
  `ko` opener text, `ka` lock authorization, `kt` anchor digest, `kp`
  pre-stamped and `kv` covering-proof vectors among them.
