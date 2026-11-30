# Changelog

All notable changes to **`@orangecheck/lock-core`** will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/). Wire-format / canonical-message
changes are coordinated via the relevant `oc-*-protocol` spec repo's CHANGELOG;
this file tracks the package's TS / Node / runtime API surface.

## [Unreleased]

## [1.6.0] — 2026-11-30

### Added — an optional sender key-holder check (oc-lock-protocol 2.7.0)

- `unseal({ keyHolder })` judges a verified sender signature under OC Attest
  KEY-HOLDER.md §8 with no evidence (SPEC §4.3 step 2), once the envelope has
  opened, so one that fails costs no read. A refused or unread sender still
  opens, with `authenticated: false`. A judge that throws, or answers no
  verdict, is unread. A `keyHolder` that is not a function throws a
  `TypeError` before any check: it is the caller's mistake, not the envelope's.
- `UnsealResult.keyHolder`: `accepted`, `refused` or `unread`, and
  `{ status: 'unchecked' }` without a judge or when sender verification was
  skipped. `KeyHolderJudge` is typed here, so nothing of `@orangecheck/keys`
  is installed; keys' own tests check that its `keyHolderJudge` fits it.

## [1.5.1] — 2026-11-08

### Dependencies

- `@orangecheck/stamp-ots` ^0.7.0, so a project on stamp-ots 0.7 installs one copy.

## [1.5.0] — 2026-10-31

### Added — `computeEnvelopeId`

- The id `unseal` checks, exported: SHA-256 of the canonical envelope with `id` and
  `sig.value` blank. The sender's BIP-322 signature covers this id, not the content,
  so a reader re-checking a kept envelope offline (OC Lock's web inbox does, for rows
  stored before it recorded the result) recomputes the id before trusting the
  signature. No wire change.

## [1.4.0] — 2026-10-26

### Changed — `directoryAnchor`

- The anchor is the proof's lowest Bitcoin attestation, read alone (oc-chat-protocol
  SPEC §8.2.1, 0.4.0 draft of 2026-10-26). When its header has another Merkle root,
  or the source answers null (no block at that height), the proof is unanchored:
  `null`, and no higher attestation is read. A header that cannot be read still
  answers `{ unread: height }`. Each proof costs a reader one header read.
  1.3.0 passed over such a lowest attestation to the next. Held to vector `vc23`.

## [1.3.0] — 2026-10-26

### Added — `@orangecheck/lock-core/directory`

The OC Chat directory rule (oc-chat-protocol SPEC §8.2, 0.4.0), for the
directory relay's write gate and the chat client alike: `claimId`,
`repointId` and `listingId`; `directoryDtag` and `channelDirectoryDtag`;
`parseDirectoryContent` and `parseChannelDirectoryContent` (§8.3.6, with
`channelId`, and `channelClaimId`, whose claim names its namespace), the shape
a record must have before any read; `resolveDirectory`, the walk over a `DirectoryReader`
(bound keys and coin facts), with its bounds, and a read without an answer
before the holder answering `E_DIR_UNRESOLVED`; a holding claim names the coin
it stands on; `directoryAnchor`, the anchor
from an OpenTimestamps proof through `@orangecheck/stamp-ots` (a proof with
more than `MAX_ATTESTATIONS`, 8, anchors nothing and reads no header); an
address's state read only from records the walk keeps; and
`esploraCoinReader`, which reads Esplora answers strictly (anything out of
shape is no answer). `resolveDirectory` refuses params that are not exactly
`DirectoryParams`, and treats a reader that throws or answers out of shape as
no answer. An audit claim's reads count against the audit's bounds alone. A
record whose bech32 address is not lowercase (`canonicalAddress`), a re-point
chain that names a coin twice, and a channel slug outside `[a-z0-9-]{3,48}`
are dropped before any read. Tested against the spec's vectors vc07 and vc22
to vc25.

## [1.2.0] — 2026-09-24

### Added — `unseal` requires `sig.pubkey` to equal `from.address`

SPEC §4.3 verifies the signature against `sig.pubkey`, and §7.1 says the
envelope proves authorship by `from.address`. Nothing required the two to be
the same address, so a signature valid for one address was accepted on an
envelope whose `from` named another. `unseal()` now rejects a signed envelope
whose `sig.pubkey` differs from `from.address` with `E_BAD_SIG`. Envelopes made
by `seal()` always set both from the same value and are unaffected.

### Added — `UnsealResult.authenticated`

`true` only when the call verified the BIP-322 signature for `sender.address`.
`false` when `skipSenderVerification` was set, including every unsigned
envelope (`sig.value === ''`). In that case `sender` is an unverified claim;
show it as one, and do not treat `sender.address === self` as "sent by me".

## [1.1.0] — 2026-09-11

### Added — `unseal` rejects an unsupported envelope version

SPEC §9 says "Clients MUST reject envelopes whose `v` they do not support".
`unseal()` read expiry, envelope id, signature and recipients and then
decrypted, without ever looking at `env.v`. pledge-core, stamp-core and
agent-core all gate this; lock-core was the outlier.

Not exploitable before this: `id` canonicalizes `v` and the signature covers
`id`, so an existing envelope could not be re-labelled, and only v2 has ever
shipped. But a v3 envelope minted by a v3 sender was accepted and decrypted
under v2 rules, which is the semantic confusion the MUST exists to prevent.

Checked FIRST, before expiry and before the id recompute — you cannot
meaningfully interpret any field of a format you do not know. Throws
`E_UNSUPPORTED_VERSION`.

### Added — `seal` refuses a revoked device record explicitly

SPEC §3.5: revocation republishes the record with `device_pk` set to the literal
`"revoked"`, and "conforming senders MUST refuse to encrypt to a revoked device
record".

`seal()` did refuse, but only because `"revoked"` is not valid hex, so
`hexDecode` threw `hex string must have even length` — a plain `Error` with no
code, indistinguishable from a malformed record. A security guarantee that held
only because an unrelated helper happened to be strict, with no test covering
it. Now throws `E_REVOKED`, and refuses the whole seal when any recipient is
revoked rather than silently dropping them from a group envelope.

`REVOKED_DEVICE_PK` is exported for callers that filter before sealing.


## [0.1.0] — Initial published state

Initial public release. Sealed-envelope format, canonicalization, `seal()` / `unseal()` for OC Lock.

The package passes its conformance harness in CI on every change. See the
shared [conformance vectors](https://github.com/orangecheck/oc-packages#conformance)
section in the monorepo README for the cross-impl byte-equality discipline.

[Unreleased]: https://github.com/orangecheck/oc-packages/compare/orangecheck-lock-core-v0.1.0...HEAD
[0.1.0]: https://github.com/orangecheck/oc-packages/releases/tag/orangecheck-lock-core-v0.1.0
