# Changelog

All notable changes to **`@orangecheck/agent-signer`** will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and [Semantic Versioning](https://semver.org/). Wire-format / canonical-message
changes are coordinated via the relevant `oc-*-protocol` spec repo's CHANGELOG;
this file tracks the package's TS / Node / runtime API surface.

## [Unreleased]

## [0.7.0] — 2026-12-01

### Changed — on agent-core 3 (oc-agent-protocol 2.0.0)

**Breaking**, through what this package re-exports:

- `verifyActionAsOfSignedAt` orders an action against a revocation by
  anchors over the signed envelopes (SPEC §9.3). A revocation with no
  verified anchor, dated at or before the action, gives
  `E_REVOCATION_UNPLACED`, revocation time unknown; dated after, it has no
  effect. `asOf.anchored` is gone: `asOf.anchor` is the block the action's
  signature existed by, or null.
- `AgentErrorCode` carries the spec's federation codes
  (`E_FEDERATION_BELOW_THRESHOLD` and four more) in place of the old ones.
- Requires `@orangecheck/agent-core` `^3.0.1`.

### Added

- `actionAnchorDigest` and `revocationAnchorDigest`, the digest an OTS proof
  must commit to for an envelope (SPEC §5.6), so a signer can anchor what it
  signed. A proof over an envelope's `id` anchors nothing.

## [0.6.0] — 2026-10-25

### Changed — a signer signs only what a strict verifier accepts (oc-agent-protocol 1.10.0)

- `signAsAgent` refuses content outside the scope it exercises: a verifier
  reads `mime`, `max_bytes` and `content_hash_prefix` from the action's own
  content (SPEC §8.3 step 12a), so an action whose content the claim does not
  cover would only be refused there.
- `createDelegation` always checks scopes strictly. `scopeMode: 'permissive'`
  is refused: an adapter's `assertScopeGranted` is strict, so nothing could be
  stamped under such a delegation.
- Requires `@orangecheck/agent-core` `^2.10.0`.

## [0.5.2] — 2026-10-24

- `revoke` writes a reason of printable ASCII only, at most 128 bytes, and
  refuses any other before it asks for a signature (SPEC §9.1, 1.9.0).
  Requires `@orangecheck/agent-core` ^2.9.0 for `authoredReasonProblem`; it
  and `shownReason` are re-exported here.

## [0.5.1] — 2026-10-22

- `revoke` lets the delegation's agent revoke whatever
  `revocation.holders` says, as the principal always could (oc-agent-protocol
  1.8.0, §9.5). Requires `@orangecheck/agent-core` ^2.7.1.

## [0.5.0] — 2026-10-21

- Requires `@orangecheck/agent-core` ^2.7.0, whose `verifyAction` checks an
  action as of the time of verification.
- Re-exports `verifyActionAsOfSignedAt`, `createReplayGuard`,
  `DEFAULT_MAX_SKEW_MS` and the `VerifyActionInput` /
  `VerifyActionAsOfSignedAtInput` types beside the verifiers it already
  re-exported.

## [0.1.0] — Initial published state

Initial public release. Helpers for signing delegations (principal) and actions (agent).

The package passes its conformance harness in CI on every change. See the
shared [conformance vectors](https://github.com/orangecheck/oc-packages#conformance)
section in the monorepo README for the cross-impl byte-equality discipline.

[Unreleased]: https://github.com/orangecheck/oc-packages/compare/orangecheck-agent-signer-v0.1.0...HEAD
[0.1.0]: https://github.com/orangecheck/oc-packages/releases/tag/orangecheck-agent-signer-v0.1.0
