# Changelog

All notable changes to **`@orangecheck/chat-core`** will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/). Wire rules live in the
`oc-chat-protocol` spec's CHANGELOG; this file tracks the package's API.

## [Unreleased]

## [0.4.3] — 2026-12-14

### Added — the intake marker (OC Chat 0.8.0, SPEC §8.3.1, §8.5)

- `DescriptorContent.intake?: true` and `isIntakeChannel(descriptor)`, true
  only for the boolean `true` (vector `vc28`). A source client posts there
  under a throwaway identity by default, and as its user everywhere else.
- `verifyDescriptor` refuses an admin-signed supersede that makes a channel an
  intake channel or an ordinary one, `E_CH_UNAUTHORIZED`, as it does a change
  of `status` or `successor_channel_id`. The founder may make either change.

### Documentation

- The write quorum and read floor cite OC Lock SPEC §3.3 and §3.5, where they
  are stated (OC Attest KEY-HOLDER §7 has the same floor), in comments, test
  names and the README. No code change.

## [0.4.2] — 2026-12-09

### Changed

- `CHAT_RELAYS`: `wss://nostr-01.yakihonne.com` replaces `wss://relay.damus.io`,
  which answered 394 of the family's 1,344 lookups over 14 days.
- `AUDIT_RELAYS` is `CHAT_RELAYS`' public members, the relays every listing the
  reference client writes reaches (§8.2.6): nostr-01.yakihonne.com, nos.lol and
  relay.primal.net.
- Depends on `@orangecheck/nostr-core` `^0.9.1`, so `DEVICE_RECORD_RELAYS`
  holds nostr-01.yakihonne.com in place of nostr.oxtr.dev.

## [0.4.1] — 2026-12-05

### Changed

- Depends on `@orangecheck/lock-device` `^0.10.0`, so a consumer installs one
  copy of it.

## [0.4.0] — 2026-11-30

### Added — an optional key-holder step (OC Chat 0.7.0, SPEC §0, §8.2.5 step 4, §8.3.3 (5), §8.6)

- `recordReads(lookup, { keyHolder })` applies OC Attest KEY-HOLDER.md §8 to a
  Bitcoin address's binds as OC Lock SPEC §3.5 does, judging each address that
  binds keys once, with no evidence. Refused: `boundKeys` gives `[]`, `isBound`
  false, and `liveness` `'revoked'`. Unread: `boundKeys` gives `'no-answer'`,
  `isBound` throws `UnansweredReadError` naming the key holder, and `liveness`
  gives `'unknown'`, so `resolveChannelChain` throws rather than resolve to an
  earlier version. A `did:oc` is not judged, and `everBoundKeys`, which only
  sets what a reader fetches, is not either.
- `keyHolderBoundKeys(boundKeys, bindsVerdicts(judge))` applies the same step
  to binding reads from elsewhere, such as a directory walk's `WalkDeps`.
- `verifyPost` and `checkWritePolicy` take `keyHolder`: a `utxo-floor` post's
  `control_sig` is judged for its address with `madeAfter` the proof's
  `anchor_block_height`, after the on-chain check. Refused is `E_CHAN_FLOOR`;
  unread throws `UnansweredReadError`, never a refusal. `verifyChannelPosts`
  judges every post's `control_sig` in one call where the judge carries
  `judgeMany`, as keys' does; `recordReads` judges each address in its own
  call, as resolution finds it.
- A `keyHolder` that is not a function, `null` included, throws a `TypeError`
  before any check, in `recordReads`, `verifyPost`, `verifyChannelPosts` and
  `checkWritePolicy`.
- `KeyHolderJudge` is typed here, so nothing of `@orangecheck/keys` is
  installed; keys' own tests check that its judge fits. Vector `vc26`.

## [0.3.1] — 2026-11-30

The code of 0.3.0, which was tagged but never published. Nothing else changes.

## [0.3.0] — 2026-11-29

### Added

- `ResolvedVersion.founderSigners`, the keys among `signers` whose copy the
  founder signed, and `ResolvedVersion.overruled`, whether the fork rule
  overrules every branch through the version. A founder's client reads them to
  find the versions its copies must carry, and the branches they must not
  (OC Chat 0.6.0 SPEC §8.3.1).

### Changed

- **Breaking:** `resolveChannelChain` counts every version, the genesis
  included, only by an authorized copy whose binding is live (OC Chat 0.6.0
  SPEC §8.3.1). A version without one does not count, nor does any version
  built on it, so a channel can resolve to an earlier version, or to none,
  than it did in 0.2.8. The fork rank has two tiers: a version the founder
  signed, then any other. `versions`, `chain[].signers` and `chain[].copies`
  list only copies whose binding is live, and `authorizedCopy` answers null
  for any other copy. A liveness read with no answer for any authorized
  copy, not only the tip's, throws `UnansweredReadError`.
- Runs `vc20` from OC Chat 0.6.0: 45 cases, six of them restated and fourteen
  new, and checks that every closed tip it reports counts by a live copy.

## [0.2.8] — 2026-11-24

### Changed

- `recordBinding` and `readVersionBinding` check an address record's
  `binding_sig` through `@orangecheck/lock-device`'s `verifyDeviceRecords`, so
  they take it over the texts OC Lock SPEC §3.3 allows, as every other
  binding read in this package does.

### Dependencies

- `@orangecheck/lock-device` ^0.9.0, whose reader takes a binding signature
  over the statement without its final LF (OC Lock 2.6.0 SPEC §3.3).
- `@orangecheck/bip322` ^1.2.0, which holds a BIP-322 simple signature to a
  transaction's low S and minimal CompactSizes (OC Attest 2.2.0 SPEC §4).

## [0.2.7] — 2026-11-08

### Dependencies

- `@orangecheck/stamp-ots` ^0.7.0, so a project on stamp-ots 0.7 installs one copy.

## [0.2.6] — 2026-11-06

### Changed

- `readChannelVersions`' `floorMet` judges a read anyone can publish into (the
  open read, the legacy d-tag, the walk back) that a bound or a capped second
  stopped on each REQ it made: it meets the read floor when each REQ did, by the
  relays that sent EOSE. Every other read, each role holder's key read
  included, meets it only on the relays read to its end, and each lookup of a
  role holder's keys on its own floor. A flood alone leaves `floorMet` true
  when the key reads were read in full; a relay that stops partway through a
  key read leaves it false. A caller judges a channel's versions on `floorMet`,
  and a read cut off at its bound also on `incomplete`.
- `recordReads`: `liveness` returns `'unknown'` when no relay answered in full,
  and, as before, for a session binding whose host lists no keys. Below the
  floor with no revocation seen it throws `UnansweredReadError`, which
  `resolveChannelChain` passes on. That error and `isBound`'s say how the read
  fell short: how many relays answered in full, and how many were cut off or the
  floor they fell short of.
- `resolveDirectoryHandle`, `resolveWithState` and `readAddressState`: a
  directory relay that answered and could not be read to its end (it stopped
  partway, reached its 25-REQ bound, sent a capped second or declared a page
  under 100) leaves the handle `E_DIR_UNRESOLVED`, its state `unresolved`.
  Only a directory relay that sent nothing is not answering, and only then is
  the public read the walk (§8.2.6). A page read that throws is a REQ the relay
  did not answer.

## [0.2.5] — 2026-11-06

### Changed

- Every read `readChannelVersions` makes is paged to its end with
  `@orangecheck/nostr-core`'s `readPages`: the open read under the channel's
  `t` tag, the legacy d-tag, each role holder's key read under `t` and by `s`,
  and the walk back by exact d-tag. A relay that sends fewer events a page than
  the 500 asked is read past them. A relay's read ends on a page that is empty,
  under 100 events, or shorter than one it sent before. A second holding more
  events than a relay sends in a page is stepped past and that relay is cut
  off, so the read floor is unmet. Each read stops at 16 REQs or 2,000 events,
  and the key reads share 512 REQs. `truncated`: the open read, the legacy read
  or the walk back stopped at a bound or a capped second. `incomplete`: a key
  read did.
- `resolveDirectoryHandle` pages each directory relay and audit relay the same
  way, 200 asked a page: a directory relay to 25 REQs, an audit relay to 2.
  Every REQ stays under the handle's d tag, so a relay whose read stepped past
  its oldest second is cut off. `PageRead`'s filter may carry `since`; send it
  to the relay as given.
- `VersionReads.maxLimit` and `WalkDeps.maxLimit` (optional): the page size a
  relay's NIP-11 document declares, as nostr-core's `relayMaxLimit` reads it. A
  relay declaring one under 100 that sent anything is cut off. A relay that
  caps below 100 without declaring it is not told apart.
- Depends on `@orangecheck/nostr-core` ^0.8.2.

## [0.2.4] — 2026-11-05

- `readChannelVersions` returns `incomplete: true` when a relay fills a role
  holder's key read to its page of 500, the founder's keys under the channel's
  `t` tag or the walk forward by `s`: more versions that key signed may lie
  behind the page. A page is full by what the relay sent, the events the
  reader dropped included; with no counts, by the events read back. One relay
  of those asked filling it is enough. A flood of the open read alone leaves
  `incomplete` false while the key reads come back short.

## [0.2.3] — 2026-11-05

### Fixed

- `readOutpoint`, and through it `writeProofOnChain`, `verifyWriteProofOnChain`
  and `esploraWriteProofCheck`, gives each of its two Esplora reads a time of
  its own: `EsploraOptions.timeoutMs`, default `ESPLORA_TIMEOUT_MS` (8000),
  its body included. Past it the request is aborted and the coin is
  `'unanswered'`, so a hung explorer leaves a post unchecked instead of
  holding the feed. Before, the reads waited as long as the `fetch` they were
  given.
- A 200 from `/tx` whose body is not a transaction (not an object, or no
  `vout` list) is `'unanswered'`, not `'missing'`: a malformed answer is no
  answer, never a coin that isn't there.

## [0.2.2] — 2026-11-03

### Fixed

- The read floor counts a relay only when it answered in full (§8.7), in the
  family's words: `complete`, its last page came back short; `cut_off`, it sent
  a full page that was not read past, or stopped after sending something;
  `no_answer`, it sent nothing. A relay cut off keeps the floor unmet however
  many others answered. `meetsReadFloor(status, limit?)` takes each relay's
  `state` when its reader paged it, else its EOSE with a short page when its
  counts and the page `limit` are known; `answeredInFull` and `readState` are
  new, and `QueryAnswer.relayStatus` entries are `RelayAnswer`s.
- `readChannelVersions` counts its open read per relay across its pages: a
  relay counts only when it sent EOSE for every page it was asked for and its
  last page was short. An EOSE on some page of the union no longer counts, so
  a relay that answered page 1 and stopped cannot make "no newer version". Its
  other reads ask for a page of 500 and count a capped answer as cut off.
- `RecordLookup` answers may carry each relay's `state`, or its counts and the
  `limit` asked for, so an EOSE after a capped page of device records no longer
  meets the floor. Answers with neither are taken as before.

## [0.2.1] — 2026-11-03

### Fixed

- The directory walk's reads (`resolveDirectoryHandle`, `resolveWithState`)
  take a page as full by what the relay sent, not by what the reader kept.
  `PageRead` may return `sent`, the events the relay sent with the ones it
  dropped (a bad signature) included. A relay that padded a page with junk
  ended the directory read as complete, so a handle read as not listed, or a
  claim behind the junk was missed; it ended an audit relay's read early, so
  an earlier claim only it held did not count. Without `sent`, the events kept
  are the count, as before.

## [0.2.0] — 2026-11-03

A channel feed tells a post it could not check from one that failed, and
checks a write proof by the one coin it names. The API changes below break
callers of `verifyChannelPosts` and of `EsploraOptions.utxoCache`.

### Changed

- `./io` reads the coin a write proof names (SPEC §8.3.3 (1)): `GET
  /tx/<txid>` for the output at `vout`, then `GET /tx/<txid>/outspend/<vout>`,
  once per outpoint. It no longer reads the author's whole UTXO set, which
  Esplora refuses to list past a few hundred UTXOs, so a large wallet's posts
  verify, and dust sent to an author cannot stop them. A spend still in the
  mempool counts as spent. A 404 from either read, or a `vout` the transaction
  does not have, is false. A 429, a 5xx, a timeout or a body that does not
  parse is `'no-answer'`, and is not cached.
- The owner is compared through `@orangecheck/bip322`'s `normalizeAddress`,
  now a dependency: a bech32 author in capitals matches its coin, and a
  mixed-case string never does.
- `EsploraOptions.utxoCache` is now `cache`, a `WriteProofCache` keyed by
  outpoint. `readOutpoint` and `OutpointRead` are new; `MempoolUtxo` and
  `WriteProofUtxoCache` are gone.
- `esploraWriteProofCheck` throws `UnansweredReadError` by default when a read
  gets no answer, so a verifier never reads silence as "no".
  `unanswered: 'false'` returns false instead.
- `VerifyPostOpts.tipHeight` takes `'unanswered'`. A writer's utxo-floor post
  then throws `UnansweredReadError` once its own checks pass; one with no proof
  or no `control_sig` is still refused. Founder and admin posts need no tip.
- `verifyChannelPosts` returns `ChannelPosts`: `{ posts, unchecked,
  removalsChecked }`. A post whose binding, coin or tip read got no answer is
  not shown and is counted in `unchecked`, and the rest of the feed still
  verifies. Before, one such read threw out of the whole feed, or, with the
  default chain check, dropped the post as if it failed. A removal that could
  not be checked sets `removalsChecked` false. Any other error still reaches
  the caller.

## [0.1.1] — 2026-10-31

### Fixed

- `readChannelVersions` reports the read as `truncated` when a full page of
  the open read brings nothing new. 500 or more events in one second under a
  channel's tag stopped that read without saying so, so a caller could take
  "nothing resolves" or "no newer version" from a read that was cut off.

## [0.1.0] — 2026-10-28

### Added

The verifiers for OC Chat 0.4.0's public artifacts, as the reference client
at chat.ochk.io runs them:

- Channels (SPEC §8.3): `channelId`, `descriptorId`, `postId` and their d-tags;
  `parseDescriptor`, `parsePost`; `verifyDescriptor` (founder and prior-epoch
  admin authority, founder-only close, re-open and successor);
  `resolveChannelChain` (every authorized copy counts, earlier versions stand
  on their `binding`, the last needs a live one, the fork rank, closed tips;
  each version lists its authorized copies' keys and event ids);
  `authorizedCopy`, whether one event is an authorized copy of a resolved
  version (the same content under another key or event is not);
  `readChannelVersions` (the open read, the per-key reads, the walk forward by
  `s` and back by exact d-tag, and `floorMet` when every read, of versions
  and of role holders' keys, met the read floor, so "no newer version" can be
  said); `checkWritePolicy`, `verifyPost` and
  `verifyChannelPosts` (authorship, the write gate, tombstones, feed order).
- Session devices (§8.6): `verifySessionVouch`, `verifyHostRevocation`,
  `parseSessionDeviceEvent`, `sessionRevocations`, `liveSessionDevices`,
  `sessionKeysEverBound`, `stepUpAddress`.
- Bindings: `readVersionBinding`, `recordBinding`, `recordReads` (which keys a
  principal's records bind, liveness, every key ever bound). A lookup reports
  each relay's answer (`relayStatus`). A conclusion that rests on a record
  not being there needs the read floor: below it "bound now", "not bound" and
  "live" are not read, while a revocation seen is revoked on any answer. And
  `addressKeysEverBound`, over OC Lock's rule in `@orangecheck/lock-device`.
- Directory (§8.2.5–§8.2.6): `resolveDirectoryHandle`, `resolveWithState` and
  `readAddressState` over `@orangecheck/lock-core/directory`'s walk, with the
  deployment's directory and audit relays and §8.2.8 legacy claims as options
  (the reference deployment's by default); `isValidHandle`, `safeAvatar`.
- `./io`: `writeProofOnChain` ('no-answer' when the outputs cannot be read),
  `verifyWriteProofOnChain` (fail-closed) and `esploraWriteProofCheck`
  (`unanswered: 'throw'` for a verifier that must say it could not tell).
- The relay floor and write quorum (SPEC §8.7): `WRITE_QUORUM` (2),
  `readFloor(asked)` (`asked - WRITE_QUORUM + 1`, at least 1), `meetsReadFloor`,
  `DEVICE_RECORD_RELAYS` (nostr-core's `DEFAULT_RELAYS`, re-exported: the
  reference set for device records and revocations, shared with OC Lock),
  `CHAT_RELAYS` (the reference set for channel versions), and `publishToQuorum`, which
  writes to the given relays and the reference set (the device-record set by
  default) and reports a binding or
  revocation published only once `WRITE_QUORUM` reference relays hold it (on
  their OK, or with `readBack` only once they serve it back), retrying the rest,
  and otherwise "not yet published". An OK from any other relay counts for
  nothing. Together the floor and the quorum make a revocation hold; neither
  alone does.
- A read that gets no answer reaches the caller as `UnansweredReadError`: the
  host's keys while reading a version's binding (`readVersionBinding`,
  `resolveChannelChain`), and the chain through `esploraWriteProofCheck` when
  asked. The entries share one copy of that class.
- Vectors `vc07`, `vc08`, `vc14`–`vc20` run in CI against the spec checkout.
