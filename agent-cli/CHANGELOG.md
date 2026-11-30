# Changelog

All notable changes to **`@orangecheck/agent-cli`** will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/). Wire-format / canonical-message
changes are coordinated via the relevant `oc-*-protocol` spec repo's CHANGELOG;
this file tracks the package's TS / Node / runtime API surface.

## [Unreleased]

## [0.4.0] — 2026-12-01

### Changed — on agent-core 3 (oc-agent-protocol 2.0.0)

- `verify --as-of-signed-at` orders a revocation by anchors only (SPEC
  §9.3), and this CLI verifies none. A revocation dated at or before the
  action gives `E_REVOCATION_UNPLACED`, printed `UNDECIDED`, not `REJECTED`:
  every other check passed and when the revocation was signed is unknown.
  One dated after the action has no effect. Without `--as-of-signed-at` a
  revocation still refuses every action.
- `as_of` in `--json` output is `{ basis: 'signed_at', signedAt, anchor }`,
  `anchor` being `{ height }` or null; `anchored` is gone. The note says
  signed_at is the agent's own claim either way: an anchor shows only that
  the signature existed by its block.
- Requires `@orangecheck/agent-core` `^3.0.1` and `@orangecheck/bip322`
  `^1.3.0`.

## [0.3.5] — 2026-11-02

### Fixed

- `verify --revocations` reads each event by its content, never its unsigned
  `kind`: an object with no `delegation_id` whose `content` is a JSON object is
  unwrapped to it. A real revocation inside an event whose kind was anything
  but the number 30085 (`"30085"`, `" 30085"`, `"0x7555"`, `30085.5`, `null`,
  `[30085]`, none) was read around and the delegation verified OK.
- What revokes nothing is counted in two kinds: `not_a_revocation`, and
  `names_this_delegation_unverifiable` (a revocation naming this delegation
  that does not verify, or content that mentions its id but does not parse to
  an envelope). The second is a signal, not a verdict: anyone who can publish
  under the tag can raise it, and a forged or unreadable envelope revokes
  nothing, so it changes neither `revocation_checked` (revocations were
  supplied and read) nor `ok`. A strict caller reads the count itself.
  `revocations_skipped` stays as their sum.

## [0.3.4] — 2026-11-02

- **Security:** `verify --revocations` applies the revocations in the
  kind-30085 events a relay returns. The README says to pass what a
  `{ kinds: [30085], "#t": [<delegation id>] }` query returns, which is Nostr
  events with the revocation envelope in `content`. From 0.3.0, where
  `--revocations` came in, through 0.3.3, those entries were passed through
  as they were. agent-core read each one as a revocation of some other
  delegation, so a revoked delegation verified OK with
  `revocation_checked: true`. Each kind-30085 event whose content is a JSON
  object is now unwrapped to it, whatever its unsigned `kind` field says.
  agent-core decides by `delegation_id` and the signed bytes (SPEC §9.1).
  Every other entry goes to agent-core as it is and revokes nothing, so one
  junk entry under a delegation's tag can't stop an honest verify. Only a file that isn't a
  JSON array is refused (`BAD_REVOCATIONS`, exit 1). **Anything that
  admitted on `oc-agent verify … --revocations` with 0.3.0–0.3.3 and relay
  events should be checked again.**
- The output counts the entries that revoked nothing, because they were not
  revocations or did not verify: `revocations_skipped` in `--json`, and a
  note otherwise.

## [0.3.3] — 2026-10-24

- `inspect` prints a revocation's reason with each control, bidi or invisible
  character written as an escape (agent-core `shownReason`), so a line break or
  a terminal control shows as `\n`, `\x1b` or `\u{9b}` and never acts on the
  terminal. A revocation with no reason, or a `null` one, prints
  `no reason given` and hashes as the empty reason. Requires
  `@orangecheck/agent-core` ^2.9.0.

## [0.3.2] — 2026-10-24

### Dependencies

`@orangecheck/agent-core` ^2.8.0, whose verifiers answer with a result for any
input: a revocation list holding entries that are not revocations is read
around them, and they are counted in `revocationsSkipped`.

## [0.3.1] — 2026-10-22

### Dependencies

`@orangecheck/bip322` ^1.1.0, so a signature with the final BIP-322 `smp`
prefix verifies in every install, including a lockfile that held 1.0.x.

## [0.3.0] — 2026-10-21

### Changed — an action is checked live

- `verify` on `[delegation, action]` uses agent-core 2.7's `verifyAction`, as
  of now (oc-agent-protocol 1.7.0): the delegation in force now, a revocation
  in effect refuses, and `signed_at` within 120 seconds of the clock
  (`E_STALE` otherwise, with a hint to audit instead). The output says when
  it was checked.

### Added

- `--as-of-signed-at` audits a past action as of its own `signed_at`, and says
  whether that time is the agent's claim or fixed by a verified anchor.
- `--revocations <file>`: a JSON array of the revocations fetched for the
  delegation. Without it, the output says revocation was not checked.

### Fixed

- `--version` prints the package's version.
- The header and README say which commands take `--json`; `canonical` does not.

## [0.2.4] — 2026-10-20

### Fixed — the offline note names a query relays answer

- The "revocation not checked" note told users to query kind 30085 "by
  #delegation". Relays do not index that tag and most reject the filter. It
  now names `"#t": [delegation id]` (oc-agent-protocol 1.4.1, SPEC §9.4).

## [0.2.3] — 2026-10-16

### Fixed — signatures verify again on a fresh install

- BIP-322 checks use `@orangecheck/bip322` instead of `bip322-js`. bitcoinjs-lib 6.1.9 (2026-10-13) made PSBT extraction throw on BIP-322's virtual
  `to_spend` input, so bip322-js, and every check built on it, rejected every
  signature.

## [0.2.2] — 2026-10-08

### Changed

- `oc-agent verify --skip-sig` no longer prints "verified": the line says the
  envelope is well-formed and its signature was not checked. `--json` output
  carries `signature_checked`.

## [0.1.0] — Initial published state

Initial public release. CLI for OC Agent — mint delegations, sign actions, verify, inspect envelopes from the shell.

The package passes its conformance harness in CI on every change. See the
shared [conformance vectors](https://github.com/orangecheck/oc-packages#conformance)
section in the monorepo README for the cross-impl byte-equality discipline.

[Unreleased]: https://github.com/orangecheck/oc-packages/compare/orangecheck-agent-cli-v0.1.0...HEAD
[0.1.0]: https://github.com/orangecheck/oc-packages/releases/tag/orangecheck-agent-cli-v0.1.0
