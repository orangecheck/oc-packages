// OC Agent v1.2 — Federation Principal (FEDERATION.md).
//
// ADDITIVE module. Implements the federation-principal extension WITHOUT
// touching the v1 single-address path (types.ts DelegationEnvelope, verify.ts
// verifyDelegation are unchanged + byte-identical against their vectors). A
// dispatcher routes by `principal.alg` / `signer.alg`:
//
//   principal.alg === 'bip322'      → verifyDelegation   (v1, unchanged)
//   principal.alg === 'federation'  → verifyFederationDelegation (this module)
//
// A federation principal is a content-addressed M-of-N guardian set. A
// delegation / revocation under it is authentic iff M of N declared guardians
// have BIP-322-signed the canonical message. The canonical-message + id rules
// are unchanged — only the principal line (`federation:<descriptor_id>`) and the
// signature block (`federation-bip322` with M-of-N) generalize. FEDERATION.md
// §2 / §3 / §4.

import { sha256 } from '@noble/hashes/sha256';

import {
    canonicalizeScopes,
    computeDelegationId,
    computeRevocationId,
    delegationCanonicalMessage,
    hexEncode,
    revocationCanonicalMessage,
} from './canonical.js';
import type {
    ActorRef,
    AgentErrorCode,
    DelegationBond,
    DelegationRevocationRef,
    RevocationEnvelope,
    RevocationFlag,
    RevocationsRead,
} from './types.js';
import {
    isHex64,
    isIsoUtc,
    isPlainObject,
    isText,
    nowProblem,
    shown,
    signatureVerifies,
} from './guards.js';
import { checkKeyHolder, checkNoKeyHolder, judgeKeyHolders, type KeyHolderCheck, type KeyHolderJudge } from './key-holder.js';
import { revocationFlags } from './reason.js';
import { delegationWindowError } from './verify.js';

// ─────────────────────────────────────────────────────────────────────────────
// Types (FEDERATION.md §2 / §3.2)
// ─────────────────────────────────────────────────────────────────────────────

export interface FederationGuardian {
    /** mainnet Bitcoin address (P2WPKH, P2SH-P2WPKH, P2TR, or P2PKH). */
    address: string;
    alg: 'bip322';
    /** Optional human label. NOT part of the cryptographic identity. */
    name?: string;
}

export interface FederationDescriptor {
    v: 1;
    kind: 'agent-federation';
    /** "M-of-N", 1 ≤ M ≤ N, N === guardians.length. */
    threshold: string;
    guardians: FederationGuardian[];
}

export interface FederationPrincipal {
    alg: 'federation';
    descriptor_id: string;
    descriptor: FederationDescriptor;
}

export interface FederationSignature {
    alg: 'federation-bip322';
    threshold: string;
    signatures: Array<{ guardian_address: string; value: string }>;
}

export interface FederationDelegationEnvelope {
    v: 1;
    kind: 'agent-delegation';
    id: string;
    principal: FederationPrincipal;
    agent: ActorRef;
    scopes: string[];
    bond: DelegationBond | null;
    issued_at: string;
    expires_at: string;
    nonce: string;
    revocation: DelegationRevocationRef;
    sig: FederationSignature;
}

export interface FederationRevocationEnvelope {
    v: 1;
    kind: 'agent-revocation';
    id: string;
    delegation_id: string;
    /** Federation principal that authorizes the revocation (the guardian set). */
    signer: FederationPrincipal;
    reason: string;
    signed_at: string;
    ots?: unknown | null;
    sig: FederationSignature;
}

export type FederationVerifyResult =
    | ({
          ok: true;
          id: string;
          canonicalMessage: string;
          flags?: RevocationFlag[];
          /** On a delegation: what the key-holder judge made of the guardians' signatures (§3.3 step 9). */
          keyHolder?: KeyHolderCheck;
      } & RevocationsRead)
    | { ok: false; code: AgentErrorCode; message: string };

export interface VerifyFederationBase {
    /** Injected BIP-322 verifier. Required unless `skipSignatureVerification`. */
    verifyBip322?: (msg: string, signatureB64: string, address: string) => Promise<boolean>;
    skipSignatureVerification?: boolean;
    /**
     * Optional (2.1.0): on a delegation, judge each guardian's signature under
     * OC Attest KEY-HOLDER.md §8 with no evidence, and count toward M only the
     * ones it accepts (§3.3 step 9). Fewer than M even with the unread ones is
     * `E_KEY_HOLDER_REFUSED`; M only with them is `keyHolder: { status: 'unread' }`.
     * A revocation's guardians are never judged.
     */
    keyHolder?: KeyHolderJudge;
}

// ─────────────────────────────────────────────────────────────────────────────
// Descriptor canonicalization (FEDERATION.md §2.1 / §2.2)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The canonical, line-oriented descriptor message. Guardians are emitted in
 * lexicographic byte order of their address (NOT the JSON array order); the
 * `name` label is excluded — it is JSON-only metadata. No trailing LF.
 */
export function federationDescriptorCanonicalMessage(descriptor: FederationDescriptor): string {
    const addresses = descriptor.guardians
        .map((g) => g.address)
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return [
        'oc-agent:federation:v1',
        `threshold: ${descriptor.threshold}`,
        ...addresses.map((a) => `guardian: ${a}`),
    ].join('\n');
}

/** descriptor_id := H(canonical_descriptor_bytes). 64 lowercase hex. */
export function computeFederationDescriptorId(descriptor: FederationDescriptor): string {
    return hexEncode(sha256(new TextEncoder().encode(federationDescriptorCanonicalMessage(descriptor))));
}

function parseThreshold(t: unknown): { m: number; n: number } | null {
    if (typeof t !== 'string') return null;
    const m = /^(\d+)-of-(\d+)$/.exec(t);
    if (!m) return null;
    const mm = Number(m[1]);
    const nn = Number(m[2]);
    if (!Number.isInteger(mm) || !Number.isInteger(nn) || mm < 1 || mm > nn) return null;
    return { m: mm, n: nn };
}


/**
 * Shared descriptor + quorum validation (FEDERATION.md §3.3 checks 3–8 minus the
 * id check, plus BIP-322). `reconstructedId` is the already-computed envelope id.
 */
async function checkFederationQuorum(
    principal: FederationPrincipal,
    sig: FederationSignature,
    reconstructedId: string,
    input: VerifyFederationBase,
    purpose: 'grant' | 'revocation' = 'grant'
): Promise<{ ok: true } | { ok: false; code: AgentErrorCode; message: string }> {
    // §3.3.2 — principal alg.
    if (principal?.alg !== 'federation') {
        return fail('E_MALFORMED', 'principal.alg must be "federation"');
    }
    const descriptor = principal.descriptor;
    if (!descriptor || descriptor.kind !== 'agent-federation') {
        return fail('E_MALFORMED', 'principal.descriptor missing or wrong kind');
    }
    const parsed = parseThreshold(descriptor.threshold);
    if (!parsed) return fail('E_MALFORMED', `malformed threshold "${shown(descriptor.threshold)}"`);
    if (!Array.isArray(descriptor.guardians) || descriptor.guardians.length !== parsed.n) {
        return fail('E_MALFORMED', 'guardians length must equal N in M-of-N');
    }
    if (!descriptor.guardians.every((g) => isPlainObject(g) && isText(g.address))) {
        return fail('E_MALFORMED', 'every guardian must be an object with an address');
    }

    // §3.3.3 — descriptor_id matches the canonical hash of the inlined descriptor.
    const computedDescId = computeFederationDescriptorId(descriptor);
    if (principal.descriptor_id !== computedDescId) {
        return fail(
            'E_FEDERATION_DESCRIPTOR_MISMATCH',
            `declared descriptor_id (${principal.descriptor_id}) != canonical hash (${computedDescId})`
        );
    }

    if (purpose === 'revocation') return revocationQuorum(descriptor, parsed.m, sig, reconstructedId, input);

    // §3.3.4 — sig.threshold equals descriptor.threshold.
    if (sig?.alg !== 'federation-bip322') {
        return fail('E_MALFORMED', 'sig.alg must be "federation-bip322"');
    }
    if (sig.threshold !== descriptor.threshold) {
        return fail(
            'E_FEDERATION_THRESHOLD_MISMATCH',
            `sig.threshold (${shown(sig.threshold)}) != descriptor.threshold (${descriptor.threshold})`
        );
    }

    // §3.3.5 — at least M signatures.
    const sigs = sig.signatures;
    if (!Array.isArray(sigs)) return fail('E_MALFORMED', 'sig.signatures must be an array');
    if (!sigs.every((s) => isPlainObject(s) && isText(s.guardian_address) && typeof s.value === 'string')) {
        return fail('E_MALFORMED', 'every signature must be an object with a guardian_address and a value');
    }
    if (sigs.length < parsed.m) {
        return fail(
            'E_FEDERATION_BELOW_THRESHOLD',
            `${sigs.length} signature(s) below threshold M=${parsed.m}`
        );
    }

    // §3.3.6 / §3.3.7 — every signer is a declared guardian; no duplicates.
    const guardianSet = new Set(descriptor.guardians.map((g) => g.address));
    const seen = new Set<string>();
    for (const s of sigs) {
        if (!guardianSet.has(s.guardian_address)) {
            return fail('E_FEDERATION_UNKNOWN_GUARDIAN', `${s.guardian_address} is not a declared guardian`);
        }
        if (seen.has(s.guardian_address)) {
            return fail('E_FEDERATION_DUPLICATE_GUARDIAN', `${s.guardian_address} signed more than once`);
        }
        seen.add(s.guardian_address);
    }

    // §3.3.8 — each signature verifies under BIP-322 over the hex-encoded id.
    if (!input.skipSignatureVerification) {
        if (!input.verifyBip322) return fail('E_BAD_SIG', 'no BIP-322 verifier supplied');
        for (const s of sigs) {
            const ok = await signatureVerifies(input.verifyBip322, reconstructedId, s.value, s.guardian_address);
            if (!ok) {
                return fail('E_BAD_SIG', `guardian ${s.guardian_address} signature did not verify`);
            }
        }
    }
    return { ok: true };
}

/**
 * A revocation's quorum: M signatures that verify, each from a distinct declared
 * guardian. Entries that are malformed, unknown, repeated or do not verify are
 * passed over, and `sig.alg` / `sig.threshold` sit outside the signed bytes, so
 * none of them can void a revocation the federation did sign. A grant stays strict.
 */
async function revocationQuorum(
    descriptor: FederationDescriptor,
    m: number,
    sig: FederationSignature | undefined,
    reconstructedId: string,
    input: VerifyFederationBase
): Promise<{ ok: true } | { ok: false; code: AgentErrorCode; message: string }> {
    if (!input.skipSignatureVerification && !input.verifyBip322) {
        return fail('E_BAD_SIG', 'no BIP-322 verifier supplied');
    }
    const guardians = new Set(descriptor.guardians.map((g) => g.address));
    const counted = new Set<string>();
    for (const s of Array.isArray(sig?.signatures) ? sig.signatures : []) {
        if (!isPlainObject(s) || !isText(s.guardian_address) || typeof s.value !== 'string') continue;
        if (!guardians.has(s.guardian_address) || counted.has(s.guardian_address)) continue;
        if (
            !input.skipSignatureVerification &&
            !(await signatureVerifies(input.verifyBip322!, reconstructedId, s.value, s.guardian_address))
        ) {
            continue;
        }
        counted.add(s.guardian_address);
        if (counted.size >= m) return { ok: true };
    }
    return fail('E_FEDERATION_BELOW_THRESHOLD', `${counted.size} valid guardian signature(s), below threshold M=${m}`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Delegation under a federation principal (FEDERATION.md §3)
// ─────────────────────────────────────────────────────────────────────────────

export interface VerifyFederationDelegationInput extends VerifyFederationBase {
    envelope: FederationDelegationEnvelope;
    /**
     * Revocations to check (kind-30085 by `#t` with the delegation id, SPEC §9.4): federation revocations,
     * and the agent's own revocations.
     * Required unless `skipRevocationCheck` states that revocation is not checked.
     */
    revocations?: Array<FederationRevocationEnvelope | RevocationEnvelope>;
    skipRevocationCheck?: boolean;
    now?: Date;
    skipTemporalCheck?: boolean;
}

export async function verifyFederationDelegation(
    input: VerifyFederationDelegationInput
): Promise<FederationVerifyResult> {
    if (!isPlainObject(input)) return fail('E_MALFORMED', 'verifyFederationDelegation takes an options object');
    checkKeyHolder(input, 'verifyFederationDelegation');
    const env = input.envelope;
    if (!isPlainObject(env)) return fail('E_MALFORMED', 'the delegation must be an object');
    const revocations: unknown = input.revocations;
    if (revocations !== undefined && revocations !== null && !Array.isArray(revocations)) {
        return fail('E_MALFORMED', 'revocations must be a list');
    }
    const badNow = nowProblem(input.now);
    if (badNow) return fail('E_MALFORMED', badNow);
    if (env.kind !== 'agent-delegation') return fail('E_MALFORMED', 'kind must be "agent-delegation"');
    if (!isHex64(env.id)) return fail('E_MALFORMED', 'id must be 64 lowercase hex chars');
    if (!isText(env.agent?.address) || env.agent.alg !== 'bip322') return fail('E_MALFORMED', 'agent invalid');
    if (!Array.isArray(env.scopes) || env.scopes.length === 0) {
        return fail('E_MALFORMED', 'scopes must be a non-empty array');
    }
    if (!isIsoUtc(env.issued_at) || !isIsoUtc(env.expires_at)) {
        return fail('E_MALFORMED', 'issued_at / expires_at must be ISO 8601 UTC');
    }
    const windowError = delegationWindowError(env.issued_at, env.expires_at);
    if (windowError) return fail('E_MALFORMED', windowError);
    if (typeof env.nonce !== 'string' || !/^[0-9a-f]{32}$/.test(env.nonce)) {
        return fail('E_MALFORMED', 'nonce must be 32 hex chars');
    }
    if (!isHex64(env.principal?.descriptor_id)) {
        return fail('E_MALFORMED', 'principal.descriptor_id must be 64-hex');
    }
    if (env.bond !== null && !isPlainObject(env.bond)) return fail('E_MALFORMED', 'bond must be an object or null');

    // Canonical scopes (identical rules to v1) must be sorted on the envelope.
    let canonicalScopes: string[];
    try {
        canonicalScopes = canonicalizeScopes(env.scopes);
    } catch (e) {
        return fail('E_BAD_SCOPE_GRAMMAR', (e as Error).message);
    }
    for (let i = 0; i < canonicalScopes.length; i++) {
        if (env.scopes[i] !== canonicalScopes[i]) {
            return fail('E_BAD_SCOPE_GRAMMAR', `scope index ${i} not in canonical order`);
        }
    }

    // §3.3.1 / §3.1 — reconstruct the id with the `federation:<descriptor_id>`
    // principal substitution. Everything else is the v1 canonical message.
    const canonInput = {
        principal: `federation:${env.principal.descriptor_id}`,
        agent: env.agent.address,
        scopes: canonicalScopes,
        bond_sats: env.bond?.sats ?? 0,
        bond_attestation: env.bond?.attestation_id ?? 'none',
        issued_at: env.issued_at,
        expires_at: env.expires_at,
        nonce: env.nonce,
    };
    const reconstructedId = computeDelegationId(canonInput);
    if (reconstructedId !== env.id) {
        return fail('E_BAD_ID', `reconstructed id (${reconstructedId}) != envelope.id (${env.id})`);
    }

    const quorum = await checkFederationQuorum(env.principal, env.sig, env.id, input);
    if (!quorum.ok) return quorum;

    // §3.3 step 9, once steps 1–8 pass: only the signatures the key-holder rule accepts count toward M.
    let keyHolder: KeyHolderCheck = { status: 'unchecked' };
    if (input.keyHolder) {
        const judge = input.keyHolder;
        const m = parseThreshold(env.principal.descriptor.threshold)!.m;
        const checks = await judgeKeyHolders(
            judge,
            env.sig.signatures.map((s) => ({ address: s.guardian_address, evidence: {} }))
        );
        const accepted = checks.filter((c) => c.status === 'accepted');
        const unread = checks.filter((c) => c.status === 'unread').length;
        if (accepted.length + unread < m) {
            return fail(
                'E_KEY_HOLDER_REFUSED',
                `${accepted.length} guardian signature(s) the key-holder rule accepts, and ${unread} unread, below threshold M=${m}`
            );
        }
        const partial = accepted.some((c) => c.status === 'accepted' && c.read === 'partial');
        keyHolder =
            accepted.length < m
                ? { status: 'unread' }
                : partial
                  ? { status: 'accepted', reason: 'threshold', read: 'partial' }
                  : { status: 'accepted', reason: 'threshold' };
    }

    // Revocation — the same rule as verifyDelegation: check unless told not to.
    if (!input.skipRevocationCheck && !input.revocations) {
        return fail(
            'E_MALFORMED',
            'verifyFederationDelegation requires `revocations` (query kind 30085 with "#t": [delegation id], SPEC §9.4) ' +
                'or an explicit skipRevocationCheck:true to state that revocation is not being checked'
        );
    }
    // A revocation that is not an object, or cites this delegation and fails
    // its own check, revokes nothing; it is skipped and counted.
    let revocationsSkipped = 0;
    for (const rev of input.revocations ?? []) {
        if (!isPlainObject(rev)) {
            revocationsSkipped++;
            continue;
        }
        if (rev.delegation_id !== env.id) continue;
        const rr = await verifyRevocationOf(env, rev, input);
        if (!rr.ok) {
            revocationsSkipped++;
            continue;
        }
        return fail('E_REVOKED', `delegation ${env.id} was revoked by ${rr.id}`);
    }

    if (!input.skipTemporalCheck) {
        const now = input.now ?? new Date();
        const issued = new Date(env.issued_at);
        const expires = new Date(env.expires_at);
        if (now < issued) return fail('E_NOT_YET_VALID', `delegation not valid until ${env.issued_at}`);
        if (now >= expires) return fail('E_EXPIRED', `delegation expired at ${env.expires_at}`);
    }

    return {
        ok: true,
        id: env.id,
        canonicalMessage: delegationCanonicalMessage(canonInput),
        revocationsSkipped,
        keyHolder,
    };
}

/**
 * FEDERATION.md §4: the federation (M-of-N) may always revoke, and so may the
 * agent with its own BIP-322 signature, whatever `revocation.holders` says.
 */
async function verifyRevocationOf(
    d: FederationDelegationEnvelope,
    rev: FederationRevocationEnvelope | RevocationEnvelope,
    input: VerifyFederationBase
): Promise<FederationVerifyResult> {
    if ((rev.signer as FederationPrincipal | undefined)?.alg === 'federation') {
        return verifyFederationRevocation({
            envelope: rev as FederationRevocationEnvelope,
            delegation: d,
            verifyBip322: input.verifyBip322,
            skipSignatureVerification: input.skipSignatureVerification,
        });
    }
    const v1 = rev as RevocationEnvelope;
    if (v1.signer?.address !== d.agent.address) {
        return fail('E_REVOKER_UNAUTHORIZED', 'a single-address revocation must be signed by the agent');
    }
    if ((v1.reason != null && typeof v1.reason !== 'string') || !isIsoUtc(v1.signed_at)) {
        return fail('E_MALFORMED', 'revocation reason / signed_at invalid');
    }
    const canonInput = {
        address: v1.signer.address,
        delegation_id: v1.delegation_id,
        reason: v1.reason ?? '',
        signed_at: v1.signed_at,
    };
    // Signed over the id of the signed fields; the envelope's `id` and `kind` are copies.
    const id = computeRevocationId(canonInput);
    if (!input.skipSignatureVerification) {
        if (!input.verifyBip322) return fail('E_BAD_SIG', 'no BIP-322 verifier supplied');
        if (
            typeof v1.sig?.value !== 'string' ||
            !(await signatureVerifies(input.verifyBip322, id, v1.sig.value, v1.signer.address))
        ) {
            return fail('E_BAD_SIG', 'revocation BIP-322 signature did not verify');
        }
    }
    return { ok: true, id, canonicalMessage: revocationCanonicalMessage(canonInput), flags: revocationFlags(v1, id) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Revocation under a federation principal (FEDERATION.md §4)
// ─────────────────────────────────────────────────────────────────────────────

export interface VerifyFederationRevocationInput extends Omit<VerifyFederationBase, 'keyHolder'> {
    envelope: FederationRevocationEnvelope;
    /** A revocation is never judged (KEY-HOLDER.md §8): any keyHolder is a TypeError. */
    keyHolder?: undefined;
    /** The delegation being revoked. Its federation is the one that may revoke it. */
    delegation: FederationDelegationEnvelope;
}

export async function verifyFederationRevocation(
    input: VerifyFederationRevocationInput
): Promise<FederationVerifyResult> {
    if (!isPlainObject(input)) return fail('E_MALFORMED', 'verifyFederationRevocation takes an options object');
    checkNoKeyHolder(input, 'verifyFederationRevocation');
    const env = input.envelope;
    if (!isPlainObject(env)) return fail('E_MALFORMED', 'the revocation must be an object');
    if (!isHex64(env.delegation_id)) return fail('E_MALFORMED', 'delegation_id must be 64-hex');
    // "" when omitted or null; any text otherwise, whatever it holds (SPEC §9.1).
    if (env.reason != null && typeof env.reason !== 'string') {
        return fail('E_MALFORMED', 'reason must be text');
    }
    if (!isIsoUtc(env.signed_at)) return fail('E_MALFORMED', 'signed_at must be ISO 8601 UTC');
    if (!isHex64(env.signer?.descriptor_id)) return fail('E_MALFORMED', 'signer.descriptor_id must be 64-hex');

    const d = input.delegation;
    if (!d || !isHex64(d.id)) return fail('E_MALFORMED', 'the revoked delegation is required');
    if (env.delegation_id !== d.id) {
        return fail('E_DELEGATION_MISMATCH', `revocation.delegation_id (${env.delegation_id}) != delegation.id (${d.id})`);
    }
    if (d.principal?.alg !== 'federation' || env.signer?.descriptor_id !== d.principal.descriptor_id) {
        return fail(
            'E_REVOKER_UNAUTHORIZED',
            `revoking federation (${env.signer.descriptor_id}) is not the delegation's principal`
        );
    }

    // §4 — the `address:` line carries the `federation:<descriptor_id>`
    // substitution; everything else is the v1 revocation canonical message.
    const canonInput = {
        address: `federation:${env.signer.descriptor_id}`,
        delegation_id: env.delegation_id,
        reason: env.reason ?? '',
        signed_at: env.signed_at,
    };
    // Signed over the id of the signed fields; the envelope's `id` and `kind` are copies.
    const reconstructedId = computeRevocationId(canonInput);

    // A revocation stands on M valid signatures from distinct guardians; an
    // extra bad or repeated entry beside them does not void it (FEDERATION.md §4).
    const quorum = await checkFederationQuorum(env.signer, env.sig, reconstructedId, input, 'revocation');
    if (!quorum.ok) return quorum;

    return {
        ok: true,
        id: reconstructedId,
        canonicalMessage: revocationCanonicalMessage(canonInput),
        flags: revocationFlags(env, reconstructedId),
    };
}

function fail(code: AgentErrorCode, message: string): { ok: false; code: AgentErrorCode; message: string } {
    return { ok: false, code, message };
}
