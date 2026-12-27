// Wire types for OC Agent v1 envelopes. See SPEC.md §4, §5, §9.

import type { KeyHolderCheck } from './key-holder.js';

export type { KeyHolderCheck, KeyHolderEvidence, KeyHolderJudge, KeyHolderVerdict } from './key-holder.js';

export const ENVELOPE_VERSION = 1 as const;

export type EnvelopeKind =
    | 'agent-delegation'
    | 'agent-action'
    | 'agent-revocation'
    | 'agent-subdelegation';

// ─────────────────────────────────────────────────────────────────────────────
// Shared building blocks
// ─────────────────────────────────────────────────────────────────────────────

export interface ActorRef {
    /** mainnet Bitcoin address (P2WPKH, P2SH-P2WPKH, P2TR, or P2PKH). */
    address: string;
    alg: 'bip322';
}

export interface Signature {
    alg: 'bip322';
    pubkey: string; // equals the producing actor's address
    value: string; // base64 BIP-322 signature over hex(id)
}

export type RevocationHolder = 'principal' | 'agent';

// ─────────────────────────────────────────────────────────────────────────────
// Delegation (SPEC §4)
// ─────────────────────────────────────────────────────────────────────────────

export interface DelegationBond {
    /** Non-negative sats declared as bonded at issuance time. */
    sats: number;
    /** SHA-256 hex of the OrangeCheck canonical message signed by principal.address. */
    attestation_id: string;
}

export interface DelegationRevocationRef {
    /** Informational, outside the signed bytes: the principal and the agent may always revoke. Default ["principal"]. */
    holders: RevocationHolder[];
    /** Optional Nostr-addressable pointer to a published revocation. Non-cryptographic. */
    ref: string | null;
}

/**
 * v1.2 private-scope mode: a wholesale OC Lock v2 LockEnvelope wrapping the
 * canonical scope list as its payload. We re-import the LockEnvelope type
 * structurally rather than depending on the @orangecheck/lock-core type — agent-
 * core's type surface stays loose so verifiers can be authored in either an
 * agent-only or full-family setup.
 */
export interface ScopesEncryptedEnvelope {
    v: 2;
    kind: 'identity';
    id: string;
    alg: { kem: 'x25519'; aead: 'aes-256-gcm'; kdf: 'hkdf-sha256' };
    from: { address: string; attestation_id?: string };
    recipients: Array<{
        address: string;
        device_id: string;
        device_pk: string;
        eph_pk: string;
        wrapped_key: string;
        nonce_kek: string;
    }>;
    ciphertext: string;
    nonce_ct: string;
    hint?: string;
    created_at: string;
    expires_at: string | null;
    payment: unknown | null;
    sig: { alg: 'bip322'; pubkey: string; value: string };
}

export interface DelegationEnvelope {
    v: typeof ENVELOPE_VERSION;
    kind: 'agent-delegation';
    id: string; // 64-hex sha256(canonical_message)
    principal: ActorRef;
    agent: ActorRef;
    /**
     * v1.0 / v1.1 public mode: sorted lexicographically in the canonical
     * message; stored in sorted order on the envelope too.
     *
     * v1.2 private mode: this field is OMITTED from the envelope JSON;
     * `scopes_encrypted` is set instead. After decryption, the recovered
     * scope list takes this field's place in the in-memory envelope object
     * for the remainder of verification.
     */
    scopes?: string[];
    /**
     * v1.2 private mode (PRIVATE-SCOPE.md §1.1): an OC Lock v2 envelope
     * wrapping the canonical scope-list bytes as its payload, sealed to one
     * or more recipients (typically the agent ± named verifiers). MUTUALLY
     * EXCLUSIVE with `scopes`.
     */
    scopes_encrypted?: ScopesEncryptedEnvelope;
    bond: DelegationBond | null;
    issued_at: string; // ISO 8601 UTC
    expires_at: string; // ISO 8601 UTC
    nonce: string; // 32-hex random
    revocation: DelegationRevocationRef;
    sig: Signature;
}

export interface DelegationCanonicalInput {
    principal: string;
    agent: string;
    scopes: string[]; // pre-canonicalized, pre-sorted
    bond_sats: number;
    /** 64-hex attestation id or the literal string "none". */
    bond_attestation: string;
    issued_at: string;
    expires_at: string;
    nonce: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Agent-action (SPEC §5) — strict extension of OC Stamp
// ─────────────────────────────────────────────────────────────────────────────

export interface ActionContent {
    hash: string; // "sha256:<64-hex>"
    length: number;
    mime: string;
    ref: string | null;
}

export interface ActionOts {
    status: 'pending' | 'confirmed';
    proof: string;
    calendars: string[];
    block_height: number | null;
    block_hash: string | null;
    upgraded_at: string | null;
}

export interface ActionEnvelope {
    v: typeof ENVELOPE_VERSION;
    kind: 'agent-action';
    id: string;
    content: ActionContent;
    signer: ActorRef; // agent
    signed_at: string;
    delegation_id: string; // 64-hex
    scope_exercised: string; // a sub-scope of some granted scope
    ots: ActionOts | null;
    sig: Signature;
}

export interface ActionCanonicalInput {
    address: string; // agent address
    content_hash: string;
    content_length: number;
    content_mime: string;
    signed_at: string;
    delegation_id: string;
    scope_exercised: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Sub-delegation (SUB-DELEGATION.md, v1.1)
// ─────────────────────────────────────────────────────────────────────────────

export interface SubdelegationEnvelope {
    v: typeof ENVELOPE_VERSION;
    kind: 'agent-subdelegation';
    id: string; // 64-hex sha256(canonical_message)
    parent_id: string; // 64-hex; the immediate parent envelope's id
    /** The sub-principal — equal to parent.agent.address. */
    principal: ActorRef;
    /** The recipient sub-agent. */
    agent: ActorRef;
    /**
     * v1.0 / v1.1 public mode: each scope MUST be a sub-scope of some scope
     * on the parent. v1.2 private mode: omitted; `scopes_encrypted` set.
     */
    scopes?: string[];
    /** v1.2 private mode — same shape as the root delegation field. */
    scopes_encrypted?: ScopesEncryptedEnvelope;
    issued_at: string; // ISO 8601 UTC; >= parent.issued_at
    expires_at: string; // ISO 8601 UTC; <= parent.expires_at
    nonce: string; // 32-hex random
    revocation: DelegationRevocationRef;
    sig: Signature;
}

export interface SubdelegationCanonicalInput {
    parent_id: string;
    principal: string;
    agent: string;
    scopes: string[]; // pre-canonicalized, pre-sorted
    issued_at: string;
    expires_at: string;
    nonce: string;
}

/** Either a root or a sub envelope; chain links walk up to a root delegation. */
export type ChainLink = DelegationEnvelope | SubdelegationEnvelope;

// ─────────────────────────────────────────────────────────────────────────────
// Revocation (SPEC §9)
// ─────────────────────────────────────────────────────────────────────────────

export interface RevocationEnvelope {
    v: typeof ENVELOPE_VERSION;
    kind: 'agent-revocation';
    id: string;
    delegation_id: string;
    signer: ActorRef;
    /** Short ASCII rationale, <= 128 bytes. Empty string if omitted. */
    reason: string;
    signed_at: string;
    ots: ActionOts | null;
    sig: Signature;
}

export interface RevocationCanonicalInput {
    address: string;
    delegation_id: string;
    reason: string;
    signed_at: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Error codes (SPEC §11)
// ─────────────────────────────────────────────────────────────────────────────

export type AgentErrorCode =
    | 'E_UNSUPPORTED_VERSION'
    | 'E_MALFORMED'
    | 'E_BAD_ID'
    | 'E_BAD_SIG'
    | 'E_BAD_SCOPE_GRAMMAR'
    | 'E_NOT_YET_VALID'
    | 'E_EXPIRED'
    | 'E_REVOKED'
    // Audit only (SPEC §9.3, 2.0): an unanchored revocation dated at or before the action.
    | 'E_REVOCATION_UNPLACED'
    | 'E_STALE'
    | 'E_DELEGATION_MISMATCH'
    | 'E_AGENT_MISMATCH'
    | 'E_OUT_OF_WINDOW'
    | 'E_SCOPE_DENIED'
    | 'E_BAD_ACTION_STAMP'
    | 'E_NO_BOND'
    | 'E_BOND_UNMET'
    | 'E_BOND_UNVERIFIED'
    | 'E_REVOKER_UNAUTHORIZED'
    | 'E_CALENDAR_UNREACHABLE'
    | 'E_SUBDELEGATION_DEPTH_EXCEEDED'
    | 'E_SUBDELEGATION_PRINCIPAL_MISMATCH'
    | 'E_SUBDELEGATION_EXPIRES_EXTENDED'
    | 'E_SUBDELEGATION_SCOPE_ESCALATED'
    | 'E_SCOPES_BOTH_PROVIDED'
    | 'E_SCOPES_NEITHER_PROVIDED'
    | 'E_SCOPES_UNREADABLE'
    | 'E_BAD_LOCK_ENVELOPE'
    // v1.2 federation principal (FEDERATION.md §3.3)
    | 'E_FEDERATION_DESCRIPTOR_MISMATCH'
    | 'E_FEDERATION_THRESHOLD_MISMATCH'
    | 'E_FEDERATION_BELOW_THRESHOLD'
    | 'E_FEDERATION_UNKNOWN_GUARDIAN'
    | 'E_FEDERATION_DUPLICATE_GUARDIAN'
    // 2.1.0: OC Attest KEY-HOLDER.md §8 refuses a signature (SPEC §8.1 step 5a, §8.2 step 8a, FEDERATION.md §3.3 step 9)
    | 'E_KEY_HOLDER_REFUSED';

export interface VerifyOk<T> {
    ok: true;
    envelope: T;
    canonicalMessage: string;
    id: string;
}

export interface VerifyErr {
    ok: false;
    code: AgentErrorCode;
    message: string;
}

/** On a verdict that read revocations: how many were skipped as revoking nothing. */
export interface RevocationsRead {
    /**
     * Revocations passed in that were not objects, or that cited this
     * delegation (or a link of the chain) and failed their own check. They
     * revoke nothing; a high count says a relay is serving junk.
     */
    revocationsSkipped?: number;
}

/** On a verdict over signatures a key-holder judge may judge: what it made of them, `unchecked` without one. */
export interface KeyHolderRead {
    keyHolder: KeyHolderCheck;
}

export type VerifyDelegationResult = (VerifyOk<DelegationEnvelope> & RevocationsRead & KeyHolderRead) | VerifyErr;
/** What a verifier notes about a revocation it accepts. A flag never voids one (SPEC §9.1). */
export type RevocationFlag = 'id_mismatch' | 'kind_nonconforming' | 'reason_nonconforming';

/** `id` is computed from the signed fields; the envelope's own `id` is a copy, and `flags` say where copies differ. */
export type VerifyRevocationResult = (VerifyOk<RevocationEnvelope> & { flags: RevocationFlag[] }) | VerifyErr;
export type VerifySubdelegationResult = (VerifyOk<SubdelegationEnvelope> & KeyHolderRead) | VerifyErr;

export interface VerifyActionOkExtra {
    /** The ROOT delegation rooting the authority chain. */
    delegation: DelegationEnvelope;
    /**
     * The sub-delegation chain `[S_1, …, S_leaf]`. Empty when the action cites
     * the root directly. The action's authority leaf is
     * `chain[chain.length - 1] ?? delegation`.
     */
    chain: SubdelegationEnvelope[];
    scopeExercised: string;
    /**
     * `claimed` is a confirmed `ots` block no verifier walked: the block is the
     * envelope's say-so. Only a passing `verifyOtsAnchor` yields `confirmed`.
     */
    anchor:
        | { status: 'none' }
        | { status: 'pending' }
        | { status: 'claimed'; blockHeight: number; blockHash: string; verified: false }
        | { status: 'confirmed'; blockHeight: number; blockHash: string; verified: true };
    /**
     * The time the verdict holds for. `now`: verifyAction, checked live.
     * `signed_at`: verifyActionAsOfSignedAt, checked as of the time the agent
     * claims, which stays its claim (SPEC §8.6). `anchor` is the lowest
     * verified block the signature existed by, or null: it bounds the signing
     * from above and never fixes `signedAt`.
     */
    asOf:
        | { basis: 'now'; now: string }
        | { basis: 'signed_at'; signedAt: string; anchor: { height: number } | null };
}

export type VerifyActionResult =
    | (VerifyOk<ActionEnvelope> & VerifyActionOkExtra & RevocationsRead & KeyHolderRead)
    | VerifyErr;
