# @orangecheck/pledge-core

> **Full reference:** [ochk.io/docs/sdk/pledge-core](https://ochk.io/docs/sdk/pledge-core) — auto-generated from the TypeScript source on every release.
> Hand-written prose below is the high-level overview; the docs site is the source of truth for every export, type, and signature.


Reference TypeScript SDK for the [OC Pledge protocol](https://github.com/orangecheck/oc-pledge-protocol).

OC Pledge is a Bitcoin-anchored, custody-free commitment primitive: a swearer signs a forward-looking proposition (BIP-322), bonds an OrangeCheck attestation to the pledge, and names a pure-function resolution rule that any verifier can evaluate against public state. Outcomes are recorded as separate envelopes; abandonment counts as `broken`. The protocol never holds the bonded sats — enforcement is by public exposure.

This package implements the load-bearing parts of OC Pledge v1.0:

- canonical messages for `pledge`, `pledge-outcome`, and `pledge-abandonment`
- content-addressed ids (`sha256(canonical_message)`)
- create + verify for all three envelope kinds
- bond verification algorithm (§8) — caller injects the chain accessor
- the `§4.4` state machine
- resolution-grammar validation for the seven mechanisms in §3.4
- RFC 8785 envelope canonicalization
- byte-identical conformance against every committed test vector in `oc-pledge-protocol/test-vectors/`

The package does **not** ship a Bitcoin RPC client, a Nostr relay client, an HTTPS fetch client, or a BIP-322 signing/verification implementation — those are caller-supplied adapters so the SDK works in browsers, Node, mobile, and CLIs without imposing a runtime opinion.

> **Status:** v1.0.0 — Stable. Tracks [`oc-pledge-protocol`](https://github.com/orangecheck/oc-pledge-protocol) v1.0. Cross-impl conformance with [`orangecheck.pledge`](https://pypi.org/project/orangecheck/) (Python) is gated in CI on every PR.

## Install

```sh
npm install @orangecheck/pledge-core
# or
yarn add @orangecheck/pledge-core
```

Peer-free except for `@noble/hashes` (SHA-256).

## Quick start — create + verify a pledge

```ts
import { verifySignature } from '@orangecheck/bip322';
import { createPledge, verifyPledge } from '@orangecheck/pledge-core';

const env = await createPledge({
    swearer: 'bc1qalice000000000000000000000000000000000',
    proposition: 'I will publish the 1.0 release tarball at example.com before 2026-09-01.',
    resolution: {
        mechanism: 'http_get_hash',
        query: 'GET https://example.com/release-1.0.tar.gz body_sha256 == <64-hex>',
    },
    resolves_at: { time: '2026-09-01T00:00:00Z' },
    expires_at: '2026-09-08T00:00:00Z',
    bond: {
        attestation_id: '<64-hex SHA-256 of an OrangeCheck attestation>',
        min_sats: 1_000_000,
        min_days: 90,
    },
    counterparty: null,
    dispute: { mechanism: null, params: null },
    swearerSigner: {
        address: 'bc1qalice000000000000000000000000000000000',
        signMessage: async (msgHex) => {
            // The `msgHex` argument is the lowercase hex-encoded pledge id.
            // Hand it to your wallet adapter of choice (e.g.
            // @orangecheck/wallet-adapter, Sparrow, your own).
            return '<base64 BIP-322 sig>';
        },
    },
});

console.log(env.id);  // 64 lowercase hex chars

const result = await verifyPledge({
    envelope: env,
    // pledge-core passes (message, signature, address) and expects a Promise.
    verifyBip322: async (msg, sigB64, address) => verifySignature(address, msg, sigB64),
});

if (result.ok) {
    console.log('verified', result.id);
} else {
    console.error(result.code, result.message);
}
```

An agent swears on a principal's behalf with `viaDelegation` and no
`swearerSigner`: the principal is the `swearer` address, and only the agent
signs.

```ts
const agentPledge = await createPledge({
    ...terms, // the pledge fields above, without swearerSigner
    swearer: principalAddress,
    viaDelegation: { delegation_id: delegation.id, agent_signer: agentSigner },
});
```

An agent-signed pledge (`via_delegation`) also needs `delegationLookup`, and is
checked as of `now` (default: the current time): its delegation must be in force
then, unexpired and not revoked. The agent chooses `sworn_at`, so a delegation
that has since lapsed cannot date a pledge back into its window. To show a past
pledge in a history, `verifyPledgeAsOfSwornAt` checks it as of its own
`sworn_at` and returns `asOf.anchored: false`: that time is the signer's claim.
`sworn_at` is otherwise unbounded (SPEC §11.5); reject one outside your own
window if your use needs it.

## Outcome envelopes

Deterministic outcome (any of the five non-counterparty mechanisms a pledge may use — `chain_state`, `nostr_event_exists`, `http_get_hash`, `dns_record`, `vote_resolves`):

```ts
import { createOutcome } from '@orangecheck/pledge-core';

const outcome = await createOutcome({
    pledge_id: env.id,
    outcome: 'kept',
    resolved_at: '2026-09-15T00:00:00Z',
    resolved_by: 'deterministic',
    evidence: {
        mechanism: 'http_get_hash',
        result: 'true',
        witness: 'body_sha256=<64-hex>',
    },
    dispute_window_ends_at: '2026-09-22T00:00:00Z',
});
// outcome.sig === null
```

Counterparty-signed outcome:

```ts
const outcome = await createOutcome({
    pledge_id: env.id,
    outcome: 'kept',
    resolved_at: '2026-06-02T10:00:00Z',
    resolved_by: 'bc1qcounter000…',
    evidence: {
        mechanism: 'counterparty_signs',
        result: 'kept',
        witness: 'counterparty_sig=<base64 BIP-322>',
    },
    dispute_window_ends_at: '2026-06-09T10:00:00Z',
    signer: counterpartySigner,  // .address must equal resolved_by
});
```

> **Note (SPEC §4.3 nuance).** `counterparty_signs` outcomes that classify as `expired_unresolved` are deterministic — anyone observes the deadline pass without a counterparty signature — so `resolved_by="deterministic"` and `sig=null` are correct in that case. Test vector `v16` pins this. The SDK keys signature requirements off `resolved_by`, not `mechanism`.

## State machine

```ts
import { classifyState } from '@orangecheck/pledge-core';

const state = classifyState({
    pledge: env,
    outcome: outcomeEnvelope,    // or null
    abandonment: null,
    now: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    chain: { tip_height: 920100, tip_time: '2026-09-15T00:00:00Z' },
});
// state ∈ { pending | resolvable | kept | broken | disputed | expired_unresolved }
```

For block-typed `resolves_at`, supply `chain.tip_height` and `chain.tip_time` so the SDK can decide whether the pledge's resolves block has been mined yet. Without `chain`, block-typed pledges stay `pending` until `expires_at` passes.

Pass every outcome you verified, in any order: the first as `outcome`, the rest as `contradictoryOutcomes`. Only the pledge's resolver settles it (the counterparty under `counterparty_signs`, else the deterministic computation). On a `counterparty_signs` pledge the swearer may counter-claim (`verifyOutcome` marks it `counterClaim: true`): any time before `expires_at` it can make the pledge `disputed`, but it never settles it. The resolver's own contradiction counts only when dated before the earliest settling outcome's `dispute_window_ends_at`. With no dispute mechanism, a dispute times out to `expired_unresolved` at `expires_at`.

### Check key holders (optional, OC Pledge 3.1.0)

Pass `keyHolder`, a judge such as `@orangecheck/keys` `keyHolderJudge(...).judge`, to `verifyPledge`, `verifyPledgeAsOfSwornAt`, `verifyOutcome` and `verifyAbandonment`, and each applies OC Attest KEY-HOLDER.md §8 to its signature with no evidence, since none of the three carries an anchored time (SPEC §9.1 steps 4, 6, 7; §11 item 16). The pledge is judged for the address it verified under, `agent_address` on the agent path, else `swearer.address`; a signed outcome for `resolved_by`; an abandonment for its swearer. A refusal fails the check: `E_PLEDGE_KEY_HOLDER_REFUSED` (the pledge does not verify), `E_OUTCOME_KEY_HOLDER_REFUSED` or `E_ABANDONMENT_KEY_HOLDER_REFUSED` (leave that envelope out, as any that fails). Each result carries `keyHolder`: `unchecked` without a judge, `unread` when the signer's records could not be read, else `accepted`. Keep an unread envelope, never drop it, and pass every check to `classifyState` as `keyHolders`: any `unread` gives `unchecked`, and its return type is then `JudgedPledgeState`. Without `keyHolder`, never report key holders as checked.

## Bond verification

```ts
import { verifyBond } from '@orangecheck/pledge-core';

const r = await verifyBond({
    pledge: env,
    now: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    lookup: async (attestationId, nowIso, coverSats) => {
        // Resolve the OrangeCheck attestation against live chain state.
        // Return null if not found; otherwise the resolved bond record.
        // This is where you wire your preferred Bitcoin RPC / mempool API.
        // days_unspent is the age of the coins covering coverSats (SPEC §8),
        // e.g. @orangecheck/sdk verify(…, { coverSats }).
        return {
            address: 'bc1qalice…',
            sats_bonded: 1_500_000,
            days_unspent: 95,
            utxo_spent_at_or_before_now: false,
        };
    },
});
```

An attestation signed by a wallet linked to the swearer (an orangecheck account keeps no money at its identity address) carries the bond only when you pass `linkedNow(wallet, swearer)`, SPEC §8's optional step. Return true only when OC Attest KEY-HOLDER.md §8.1 accepts the wallet's link to the swearer as of your own clock, for example from `@orangecheck/keys` `judgeWalletLink(...)`; anything short of accept, a read short of the floor included, is false. A `linkedNow` that throws counts as no link, as in agent-core; a throwing `lookup` is not caught, and `verifyBond` rejects with its error. Judge the link as of now even when `now` here is `sworn_at`. Without `linkedNow`, any address other than the swearer's fails with `E_BOND_ADDRESS_MISMATCH`, which is conformant.

## Resolution-grammar validation

```ts
import { validateResolutionQuery } from '@orangecheck/pledge-core';

const r = validateResolutionQuery(
    'http_get_hash',
    'GET https://example.com/release.tar.gz body_sha256 == ' + 'a'.repeat(64),
);
// r.ok === true
```

The validator catches malformed queries and refused mechanisms per SPEC §3.4: `self_proof`, and `stamp_published`, which stays in the mechanism set but is refused until OC Stamp defines an anchor over the signed stamp. A stamp's time is its signer's claim, so no verifier can tell whether it met the deadline. A pledge or an outcome that names it is malformed. It does **not** evaluate queries against public state — that's the caller's job.

## Conformance

`pledge-core` is conformant with `oc-pledge-protocol` v1.0 if:

- canonical messages reconstruct byte-identical from inputs
- ids equal `sha256(canonical_message_bytes)` as 64 lowercase hex
- envelopes round-trip through RFC 8785 canonicalization
- state-transition fixtures produce the named `expected.state`
- bond-verification fixtures produce the named `expected.code`, and with `linkedNow` answering from a fixture's `wallet_link_check` verdict, that block's `expected`
- malformed-input fixtures raise the named SPEC error code

The conformance harness lives in `src/test-vectors.test.ts` and runs against every vector committed to `oc-pledge-protocol/test-vectors/`: 78 at spec commit `27564813`. Set `OC_PLEDGE_VECTORS_DIR` to point at the vectors directory in CI, or check out `oc-pledge-protocol` as a sibling for local dev. Every vector passes on both this SDK and the Python `orangecheck.pledge` sub-module; oc-packages CI runs both against spec main and fails when either SDK misses a vector the spec adds.

## License

MIT.
