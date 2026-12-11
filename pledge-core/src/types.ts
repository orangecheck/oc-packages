// Wire types for OC Pledge v0.1 envelopes. SPEC.md §3, §4, §5.

import type { KeyHolderCheck, KeyHolderJudge } from './key-holder.js';

export type { KeyHolderCheck, KeyHolderEvidence, KeyHolderJudge, KeyHolderVerdict } from './key-holder.js';

export const ENVELOPE_VERSION = 1 as const;

// ─────────────────────────────────────────────────────────────────────────────
// Resolution mechanism — the closed set of seven, plus refusal of self_proof.
// SPEC §3.4.
// ─────────────────────────────────────────────────────────────────────────────

export type ResolutionMechanism =
    | 'chain_state'
    | 'counterparty_signs'
    | 'nostr_event_exists'
    | 'stamp_published'
    | 'http_get_hash'
    | 'dns_record'
    | 'vote_resolves';

export const RESOLUTION_MECHANISMS: readonly ResolutionMechanism[] = Object.freeze([
    'chain_state',
    'counterparty_signs',
    'nostr_event_exists',
    'stamp_published',
    'http_get_hash',
    'dns_record',
    'vote_resolves',
]);

export type DisputeMechanism = 'vote_resolves' | 'named_oracle';

// ─────────────────────────────────────────────────────────────────────────────
// Pledge envelope (SPEC §3.3)
// ─────────────────────────────────────────────────────────────────────────────

export interface PledgeResolution {
    mechanism: ResolutionMechanism;
    /** Single-line query string in the named mechanism's grammar (≤ 1024 UTF-8 bytes). */
    query: string;
}

/** `resolves_at` is exactly one of `time` or `block`. SPEC §3.1. */
export type PledgeResolvesAt = { time: string } | { block: number };

export interface PledgeBond {
    /** SHA-256 hex of an OrangeCheck attestation canonical message. */
    attestation_id: string;
    /** Non-negative integer. */
    min_sats: number;
    /** Non-negative integer. */
    min_days: number;
}

export interface PledgeDispute {
    mechanism: DisputeMechanism | null;
    /** Single-line params string in the named dispute mechanism's grammar, or null. */
    params: string | null;
}

export interface PledgeSwearer {
    address: string;
    alg: 'bip322';
}

export interface PledgeSignature {
    alg: 'bip322';
    /**
     * MUST equal swearer.address when via_delegation is absent;
     * MUST equal agent_address when via_delegation is present.
     */
    pubkey: string;
    /** base64 BIP-322 signature over the lowercase-hex pledge id. */
    value: string;
}

export interface PledgeEnvelope {
    v: typeof ENVELOPE_VERSION;
    kind: 'pledge';
    /** 64-hex of sha256(canonical_message). */
    id: string;

    swearer: PledgeSwearer;
    proposition: string;
    resolution: PledgeResolution;
    resolves_at: PledgeResolvesAt;
    expires_at: string;
    bond: PledgeBond;
    counterparty: string | null;
    dispute: PledgeDispute;
    /** Fixed at "breach_recorded" in v0.1. */
    remediation: 'breach_recorded';
    sworn_at: string;
    /** 32 lowercase hex chars (16 random bytes). MUST be non-empty. */
    nonce: string;

    /** Optional — present iff the pledge was signed by an agent under OC Agent delegation. */
    via_delegation?: string;
    /** Optional — Bitcoin address of the agent. Required iff via_delegation is present. */
    agent_address?: string;

    sig: PledgeSignature;
}

// ─────────────────────────────────────────────────────────────────────────────
// Outcome envelope (SPEC §4.2)
// ─────────────────────────────────────────────────────────────────────────────

export type OutcomeKind = 'kept' | 'broken' | 'expired_unresolved' | 'disputed';

export interface OutcomeEvidence {
    /** Same mechanism string as the referenced pledge's resolution.mechanism. */
    mechanism: ResolutionMechanism;
    /** Single-line canonical result string. */
    result: string;
    /** Single-line canonical witness string (mechanism-specific shape — see SPEC §4.1). */
    witness: string;
}

export interface OutcomeSignature {
    alg: 'bip322';
    /** Equals the resolved_by address. */
    pubkey: string;
    /** base64 BIP-322 over the lowercase-hex outcome id. */
    value: string;
}

export interface OutcomeEnvelope {
    v: typeof ENVELOPE_VERSION;
    kind: 'pledge-outcome';
    /** 64-hex of sha256(canonical_message). */
    id: string;

    pledge_id: string;
    outcome: OutcomeKind;
    resolved_at: string;
    /**
     * Either a Bitcoin address (when the resolver is a real party — i.e.
     * counterparty_signs) or the literal string "deterministic" for any of
     * the deterministic mechanisms.
     */
    resolved_by: string;

    evidence: OutcomeEvidence;
    dispute_window_ends_at: string;

    /**
     * null for deterministic mechanisms (resolved_by === "deterministic");
     * required for counterparty_signs (resolved_by === counterparty.address).
     */
    sig: OutcomeSignature | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Abandonment envelope (SPEC §5.2)
// ─────────────────────────────────────────────────────────────────────────────

export interface AbandonmentSignature {
    alg: 'bip322';
    /** MUST equal the original pledge's swearer.address. Agents MUST NOT sign abandonments in v0.1. */
    pubkey: string;
    /** base64 BIP-322 over the lowercase-hex abandonment id. */
    value: string;
}

export interface AbandonmentEnvelope {
    v: typeof ENVELOPE_VERSION;
    kind: 'pledge-abandonment';
    /** 64-hex of sha256(canonical_message). */
    id: string;

    pledge_id: string;
    abandoned_at: string;
    /** A signer writes one line of 1–280 UTF-8 bytes; a verifier reads any string (SPEC §5.1). */
    reason: string;

    sig: AbandonmentSignature;
}

// ─────────────────────────────────────────────────────────────────────────────
// Canonical-message inputs — exact field set covered by the BIP-322 signature.
// `via_delegation` and `agent_address` are NOT in the canonical message
// (SPEC §3.1) — they're envelope-only claims the verifier reconciles via the
// OC Agent delegation registry.
// ─────────────────────────────────────────────────────────────────────────────

export interface PledgeCanonicalInput {
    swearer: string;
    proposition: string;
    resolution: PledgeResolution;
    resolves_at: PledgeResolvesAt;
    expires_at: string;
    bond: PledgeBond;
    counterparty: string | null;
    dispute: PledgeDispute;
    remediation: 'breach_recorded';
    sworn_at: string;
    nonce: string;
}

export interface OutcomeCanonicalInput {
    pledge_id: string;
    outcome: OutcomeKind;
    resolved_at: string;
    resolved_by: string;
    evidence: OutcomeEvidence;
    dispute_window_ends_at: string;
}

export interface AbandonmentCanonicalInput {
    pledge_id: string;
    abandoned_at: string;
    reason: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Create-side inputs — what callers pass to createPledge / createOutcome /
// createAbandonment. The SDK fills sig.value from the supplied signer adapter
// and computes the id.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A signer adapter — the caller wires their wallet of choice. Returns a
 * base64 BIP-322 signature over the UTF-8 bytes of the supplied message.
 * `address` is the Bitcoin address the wallet signs for.
 */
export interface Bip322Signer {
    address: string;
    signMessage: (msg: string) => Promise<string>;
}

/** What a pledge says, before who signs it. */
export interface CreatePledgeTerms extends Omit<PledgeCanonicalInput, 'sworn_at' | 'nonce' | 'remediation'> {
    /** Defaults to "now" (truncated to seconds, ISO 8601 UTC, Z-terminated). */
    swornAt?: Date | string;
    /**
     * 32 lowercase hex chars (16 random bytes). If omitted, a fresh random
     * nonce is generated via crypto.getRandomValues. Pass an explicit value
     * for test-vector reproduction.
     */
    nonce?: string;
    /** Defaults to "breach_recorded" (the only legal value in v0.1). */
    remediation?: 'breach_recorded';
}

/** The swearer signs (SPEC §3.6): `swearerSigner.address` must equal `swearer`. */
export interface CreateDirectPledgeInput extends CreatePledgeTerms {
    swearerSigner: Bip322Signer;
    viaDelegation?: undefined;
}

/**
 * An agent signs under an OC Agent delegation (SPEC §7.3). The swearer is
 * `swearer`, an address; nothing the principal holds is needed.
 * `via_delegation` (the delegation id) and `agent_address` (the agent's
 * address) appear in the envelope but are NOT in the canonical message.
 */
export interface CreateDelegatedPledgeInput extends CreatePledgeTerms {
    viaDelegation: { delegation_id: string; agent_signer: Bip322Signer };
    /**
     * @deprecated Not read on this path beyond its address, which must equal
     * `swearer`. Leave it out.
     */
    swearerSigner?: Bip322Signer;
}

export type CreatePledgeInput = CreateDirectPledgeInput | CreateDelegatedPledgeInput;

export interface CreateOutcomeInput extends OutcomeCanonicalInput {
    /**
     * Required when resolved_by !== "deterministic" (i.e. counterparty_signs).
     * For deterministic mechanisms, omit and the SDK leaves sig = null.
     */
    signer?: Bip322Signer;
}

export interface CreateAbandonmentInput extends AbandonmentCanonicalInput {
    swearerSigner: Bip322Signer;
}

// ─────────────────────────────────────────────────────────────────────────────
// Verify-side inputs and results.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Caller-supplied BIP-322 verifier. Returns true iff the signature verifies
 * under the named address over the UTF-8 bytes of `msg`.
 */
export type VerifyBip322 = (
    msg: string,
    signatureB64: string,
    address: string,
) => Promise<boolean>;

export interface VerifyPledgeInput {
    envelope: PledgeEnvelope;
    /** Optional — omit to skip BIP-322 verification (e.g. for test vectors with placeholder sigs). */
    verifyBip322?: VerifyBip322;
    /** Default false. Set true to bypass BIP-322 entirely. */
    skipSignatureVerification?: boolean;
    /**
     * Optional — when present AND envelope.via_delegation is set, verifyPledge
     * runs SPEC §7.3 steps 1–5 as of `now`: resolve the delegation, confirm
     * principal == swearer, agent == agent_address, expires_at later than
     * both sworn_at and now, and that scopes contain a `pledge:create(...)`
     * whose constraints fit the pledge's bond / mechanism / counterparty.
     *
     * An agent-delegated pledge is refused with `E_DELEGATION_NOT_FOUND`
     * when this hook is absent, unless `skipDelegationVerification` says so
     * explicitly: the signature alone proves only that the agent signed, not
     * that the swearer authorised it (SPEC §7.3).
     */
    delegationLookup?: DelegationLookup;
    /**
     * Verify an agent-delegated pledge WITHOUT resolving its delegation. Only
     * for callers that check the §7.3 chain themselves or that present the
     * result as unauthorised (test vectors, offline previews).
     */
    skipDelegationVerification?: boolean;
    /**
     * The time of verification; defaults to new Date(). An agent-signed
     * pledge's delegation must be in force at `now`: unexpired, and not
     * revoked at or before it. The agent chooses `sworn_at`, so it cannot
     * decide this.
     */
    now?: Date;
    /**
     * Optional (3.9.0, SPEC §11 item 16): a key-holder judge, such as
     * @orangecheck/keys `keyHolderJudge(...).judge`. The pledge's signature is
     * judged for the address it verified under, `agent_address` on the §7.3
     * path, else `swearer.address`, with no evidence. A refusal is
     * `E_PLEDGE_KEY_HOLDER_REFUSED`; records that could not be read give
     * `keyHolder: { status: 'unread' }`, and the state is then unchecked.
     */
    keyHolder?: KeyHolderJudge;
}

/** An audit of a past pledge as of its own sworn_at: no `now`. See verifyPledgeAsOfSwornAt. */
export type VerifyPledgeAsOfSwornAtInput = Omit<VerifyPledgeInput, 'now'>;

/**
 * Caller-supplied delegation resolver. Returns the resolved delegation
 * fields (principal, agent, scope strings, expires_at) or null if the
 * delegation cannot be resolved or its signature does not verify.
 *
 * The adapter is responsible for fetching the delegation envelope from
 * wherever it lives (typically Nostr kind 30083 with d-tag
 * `oc-agent-del:<delegation_id>`) and running OC Agent's full
 * verifyDelegation check before returning the typed shape. pledge-core
 * trusts the adapter's output for the §7.3 1–5 logic.
 */
/**
 * `nowIso` is the time the verdict is for: the time of verification in
 * verifyPledge, the pledge's sworn_at in verifyPledgeAsOfSwornAt. Return null
 * for a delegation that is not in force then, or that a valid revocation in
 * effect at or before then has ended, and when the revocations could not be
 * read at all (SPEC §11.12).
 */
export type DelegationLookup = (
    delegationId: string,
    nowIso: string,
) => Promise<DelegationLookupResult | null>;

export interface DelegationLookupResult {
    /** delegation.principal_address */
    principal: string;
    /** delegation.agent_address */
    agent: string;
    /**
     * Raw scope strings as registered in the delegation (e.g.
     * `["pledge:create(max_bond_sats<=2000000)", "stamp:sign(mime=*)"]`).
     * pledge-core scans for an entry whose product:verb is `pledge:create`.
     */
    scopes: string[];
    /** delegation.expires_at, ISO 8601 UTC. */
    expires_at: string;
}

export interface VerifyOutcomeInput {
    envelope: OutcomeEnvelope;
    /**
     * The pledge this outcome claims to resolve. Supply it and the resolver is
     * checked against SPEC §1; omit it and you MUST say so with
     * `skipResolverAuthorization`.
     *
     * Without it `verifyOutcome` can only check that `sig.pubkey ===
     * resolved_by` — self-consistency, which a forger satisfies by naming
     * their own address and signing with their own key. Proven against the
     * published core: an outcome from an unrelated address, and an unsigned
     * one with `resolved_by: "deterministic"`, both verified clean and
     * classified a stranger's pledge as `broken`.
     */
    pledge?: PledgeCanonicalInput;
    /**
     * Verify the envelope WITHOUT checking whether its resolver is entitled to
     * resolve the pledge. Required to be explicit: verifyOutcome refuses when
     * neither this nor `pledge` is supplied, rather than quietly accepting a
     * forgery.
     *
     * Legitimate uses are narrow — the spec conformance vectors, which carry a
     * `pledge_id` but no pledge object, and a UI verifying a pasted envelope in
     * isolation. Such a caller MUST NOT present the result as authentic; it has
     * checked shape and signature, not authority.
     */
    skipResolverAuthorization?: boolean;
    /**
     * Required when the outcome envelope's mechanism requires a signature
     * (counterparty_signs). For deterministic outcomes, sig === null and
     * BIP-322 is not consulted.
     */
    verifyBip322?: VerifyBip322;
    skipSignatureVerification?: boolean;
    /**
     * Optional (3.9.0, SPEC §9.1 step 6): judge a signed outcome for
     * `resolved_by` with no evidence. A refusal is
     * `E_OUTCOME_KEY_HOLDER_REFUSED`: ignore the outcome for classification.
     * Unread is `keyHolder: { status: 'unread' }`: keep the outcome, and
     * the state is unchecked.
     */
    keyHolder?: KeyHolderJudge;
}

export interface VerifyAbandonmentInput {
    envelope: AbandonmentEnvelope;
    /**
     * The pledge this abandonment refers to. Supply it and SPEC §5.3 is
     * enforced: `pledge_id` names it, `sig.pubkey` is its swearer, and
     * `abandoned_at >= sworn_at`. Omit it and you MUST say so with
     * `skipPledgeBinding`.
     */
    pledge?: PledgeCanonicalInput;
    /**
     * Verify the envelope WITHOUT binding it to a pledge. The result then
     * says only that someone signed this abandonment, not that the swearer
     * abandoned the pledge; callers MUST NOT classify a pledge with it.
     */
    skipPledgeBinding?: boolean;
    verifyBip322?: VerifyBip322;
    skipSignatureVerification?: boolean;
    /**
     * Optional (3.9.0, SPEC §9.1 step 7): judge the abandonment for its
     * signer, the swearer, with no evidence. A refusal is
     * `E_ABANDONMENT_KEY_HOLDER_REFUSED`: ignore it for classification.
     * Unread is `keyHolder: { status: 'unread' }`: keep it, and the state is
     * unchecked.
     */
    keyHolder?: KeyHolderJudge;
}

export type PledgeErrorCode =
    | 'E_UNSUPPORTED_VERSION'
    | 'E_PLEDGE_MALFORMED'
    | 'E_PLEDGE_BAD_ID'
    | 'E_PLEDGE_BAD_SIG'
    | 'E_PLEDGE_KEY_HOLDER_REFUSED'
    | 'E_RESOLUTION_UNKNOWN'
    | 'E_RESOLUTION_NONDETERMINISTIC'
    | 'E_BOND_NOT_FOUND'
    | 'E_BOND_ADDRESS_MISMATCH'
    | 'E_BOND_SPENT'
    | 'E_BOND_INSUFFICIENT_SATS'
    | 'E_BOND_INSUFFICIENT_DAYS'
    | 'E_OUTCOME_MALFORMED'
    | 'E_OUTCOME_BAD_ID'
    | 'E_OUTCOME_BAD_SIG'
    | 'E_OUTCOME_EVIDENCE_MISMATCH'
    | 'E_OUTCOME_RESOLVER_UNAUTHORIZED'
    | 'E_OUTCOME_KEY_HOLDER_REFUSED'
    | 'E_ABANDONMENT_MALFORMED'
    | 'E_ABANDONMENT_BAD_ID'
    | 'E_ABANDONMENT_BAD_SIG'
    | 'E_ABANDONMENT_KEY_HOLDER_REFUSED'
    | 'E_DELEGATION_NOT_FOUND'
    | 'E_DELEGATION_SCOPE_VIOLATED'
    | 'E_DELEGATION_EXPIRED';

export interface VerifyPledgeOk {
    ok: true;
    envelope: PledgeEnvelope;
    canonicalMessage: string;
    id: string;
    /**
     * The time the verdict holds for. `now`: verifyPledge, checked live.
     * `sworn_at`: verifyPledgeAsOfSwornAt, checked as of the time the pledge
     * claims; `anchored` is false because only its signer says so.
     */
    asOf: { basis: 'now'; now: string } | { basis: 'sworn_at'; swornAt: string; anchored: boolean };
    /** SPEC §11 item 16: `unchecked` without a judge. `unread` makes the pledge's state unchecked. */
    keyHolder: KeyHolderCheck;
}

export interface VerifyOutcomeOk {
    ok: true;
    envelope: OutcomeEnvelope;
    canonicalMessage: string;
    id: string;
    /**
     * True for `resolved_by: "deterministic"`. Such an outcome is unsigned, so
     * verifying it proves only that it is well formed and bound to the pledge:
     * it is a claim about public state. Callers MUST recompute the mechanism
     * before treating it as final (SPEC §9.1 step 8, §11.4).
     */
    recomputeRequired: boolean;
    /**
     * True for the swearer's own outcome on a `counterparty_signs` pledge: a
     * counter-claim (SPEC §4.5). It can contradict the counterparty's outcome,
     * making the pledge `disputed`, but never settles the pledge by itself.
     * Always false when verifyOutcome was not given the pledge.
     */
    counterClaim: boolean;
    /** SPEC §9.1 step 6: `unchecked` without a judge, and for an unsigned deterministic outcome. */
    keyHolder: KeyHolderCheck;
}

export interface VerifyAbandonmentOk {
    ok: true;
    envelope: AbandonmentEnvelope;
    canonicalMessage: string;
    id: string;
    /** SPEC §9.1 step 7: `unchecked` without a judge. */
    keyHolder: KeyHolderCheck;
}

export interface VerifyErr {
    ok: false;
    code: PledgeErrorCode;
    message: string;
}

export type VerifyPledgeResult = VerifyPledgeOk | VerifyErr;
export type VerifyOutcomeResult = VerifyOutcomeOk | VerifyErr;
export type VerifyAbandonmentResult = VerifyAbandonmentOk | VerifyErr;

// ─────────────────────────────────────────────────────────────────────────────
// State machine (SPEC §4.4)
// ─────────────────────────────────────────────────────────────────────────────

export type PledgeState =
    | 'pending'
    | 'resolvable'
    | 'kept'
    | 'broken'
    | 'disputed'
    | 'expired_unresolved';

/** A state, or `unchecked` when a signature it rests on has a key holder that could not be read (SPEC §11 item 16). */
export type JudgedPledgeState = PledgeState | 'unchecked';

export interface ClassifyStateInput {
    pledge: PledgeEnvelope;
    outcome: OutcomeEnvelope | null;
    abandonment: AbandonmentEnvelope | null;
    /** ISO 8601 UTC. */
    now: string;
    /**
     * Optional — block-height resolutions need a wall-clock timestamp for the
     * resolves_at.block. If the block isn't yet mined or no chain state is
     * supplied, the SDK treats resolves_at as +infinity.
     */
    chain?: {
        /** Highest seen block height. */
        tip_height: number;
        /** Wall-clock ISO 8601 UTC of `tip_height`. */
        tip_time: string;
        /** Optional override mapping a specific block to its mined-time. */
        blockTimes?: Record<number, string>;
    };
    /**
     * Further outcome envelopes from authorized resolvers, verified by the
     * caller (verifyOutcome). With `outcome` they may come in any order: the
     * earliest settling one in force classifies the pledge. The resolver's own
     * contradiction counts only when dated before that outcome's
     * `dispute_window_ends_at`; a swearer counter-claim in force always counts
     * (→ `disputed`).
     * With no `dispute.mechanism`, such a dispute times out to
     * `expired_unresolved` at `expires_at`.
     */
    contradictoryOutcomes?: OutcomeEnvelope[];
    /** Only in JudgedClassifyStateInput: key-holder checks widen what classifyState can return. */
    keyHolders?: undefined;
}

/**
 * ClassifyStateInput with the key-holder checks of the pledge and of every
 * outcome and abandonment that verified for it (3.9.0, SPEC §11 item 16):
 * any `unread` makes the state `unchecked`. Refused envelopes are already out,
 * since their checks failed.
 */
export interface JudgedClassifyStateInput extends Omit<ClassifyStateInput, 'keyHolders'> {
    keyHolders: KeyHolderCheck[];
}

// ─────────────────────────────────────────────────────────────────────────────
// Bond verification (SPEC §8) — the SDK ships the algorithm; the chain
// accessor is injected by the caller.
// ─────────────────────────────────────────────────────────────────────────────

export interface AttestationLookupResult {
    /**
     * Bitcoin address the attestation was signed by — the OrangeCheck
     * attestation's canonical-message `address` field.
     */
    address: string;
    /**
     * Sats currently bonded by the named UTXOs at the verifier's clock.
     * Computed by the caller's chain accessor.
     */
    sats_bonded: number;
    /**
     * Days unspent at the verifier's clock of the coins covering `coverSats`
     * (SPEC §8, OC Attest SPEC §7 step 5.d): the address's confirmed outputs
     * oldest first until they reach `coverSats`, aged by the youngest of them.
     */
    days_unspent: number;
    /** True if the named UTXO has been spent at or before `now`. */
    utxo_spent_at_or_before_now: boolean;
}

/**
 * Caller-supplied lookup that resolves an OrangeCheck attestation id against
 * live Bitcoin chain state. Returns null if the attestation can't be found.
 *
 * The SDK does not bundle a Bitcoin RPC client by design — the caller (CLI,
 * web, server) wires their accessor of choice (Esplora, mempool.space,
 * bitcoind RPC, oc-attest sdk).
 */
export type AttestationLookup = (
    attestationId: string,
    nowIso: string,
    /** The pledge's `bond.min_sats`: the amount whose coins `days_unspent` ages. */
    coverSats: number,
) => Promise<AttestationLookupResult | null>;

export interface VerifyBondInput {
    pledge: PledgeEnvelope;
    /** ISO 8601 UTC. */
    now: string;
    lookup: AttestationLookup;
    /**
     * Optional (SPEC §8 `linkedNow`): whether `wallet`, the attestation's
     * address, is linked to `swearer` now, under OC Attest KEY-HOLDER.md §8.1.
     * Return true only for an accept verdict, such as `@orangecheck/keys`
     * `judgeWalletLink(...)`'s, asked about the verifier's own clock, not this
     * call's `now`: a link is judged as of now in the `sworn_at` check too.
     * Anything short of accept, a read short of the floor included, is false.
     * A linkedNow that throws is not caught: verifyBond rejects with its
     * error, as it does when `lookup` throws.
     * Without it, an attestation at any address other than the swearer's fails
     * with E_BOND_ADDRESS_MISMATCH, which is conformant.
     */
    linkedNow?: (wallet: string, swearer: string) => Promise<boolean> | boolean;
}

export interface VerifyBondOk {
    ok: true;
    sats_bonded: number;
    days_unspent: number;
}

export interface VerifyBondErr {
    ok: false;
    code: Extract<
        PledgeErrorCode,
        'E_BOND_NOT_FOUND' | 'E_BOND_ADDRESS_MISMATCH' | 'E_BOND_SPENT' | 'E_BOND_INSUFFICIENT_SATS' | 'E_BOND_INSUFFICIENT_DAYS'
    >;
    message: string;
}

export type VerifyBondResult = VerifyBondOk | VerifyBondErr;
