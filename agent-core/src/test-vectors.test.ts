// Verify every committed test vector in oc-agent-protocol/test-vectors/.
// Most vectors' signatures are placeholders and are checked with signature
// verification skipped; a vector with a signature_check (v67-v75) carries a real
// one and is also verified with the real BIP-322 verifier. A vector with an
// anchor_check (v81-v93) fixes SPEC §5.6's anchor digest and §9.3's audit order.
// A vector with a bond_check (v77-v80, v103, v104) or a wallet_link_check (v79, v80) runs
// through verifyBond (SPEC §8.4).

import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifySignature } from '@orangecheck/bip322';
import { describe, expect, it } from 'vitest';

import {
    actionAnchorDigest,
    actionAnchorMessage,
    actionCanonicalMessage,
    canonicalizeScopes,
    computeActionId,
    computeDelegationId,
    computeRevocationId,
    computeSubdelegationId,
    delegationCanonicalMessage,
    revocationAnchorDigest,
    revocationAnchorMessage,
    revocationCanonicalMessage,
    subdelegationCanonicalMessage,
} from './canonical.js';
import { verifyBond } from './bond.js';
import { parseScope, ScopeParseError } from './scope.js';
import {
    verifyAction,
    verifyActionAsOfSignedAt,
    verifyDelegation,
    verifyRevocation,
    verifySubdelegation,
} from './verify.js';
import type {
    ActionEnvelope,
    AgentErrorCode,
    DelegationEnvelope,
    KeyHolderJudge,
    RevocationEnvelope,
    RevocationFlag,
    SubdelegationEnvelope,
} from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const VECTORS_DIR =
    process.env.OC_AGENT_VECTORS_DIR ??
    resolve(__dirname, '..', '..', '..', 'oc-agent-protocol', 'test-vectors');

interface BaseVector {
    description: string;
    kind: 'delegation' | 'action' | 'revocation' | 'subdelegation';
    expected: {
        canonical_message: string;
        canonical_message_bytes_len: number;
        id: string;
        envelope:
            | DelegationEnvelope
            | ActionEnvelope
            | RevocationEnvelope
            | SubdelegationEnvelope;
    };
}

interface DelegationVector extends BaseVector {
    kind: 'delegation';
    inputs: {
        principal: string;
        agent: string;
        scopes: string[];
        bond: { sats: number; attestation_id: string } | null;
        issued_at: string;
        expires_at: string;
        nonce: string;
        /** The §7.6 mode the vector is read in (v48); strict when absent. */
        scope_mode?: 'strict' | 'permissive';
    };
    expected: BaseVector['expected'] & {
        envelope: DelegationEnvelope;
        /** What a strict verifier returns for a vector read in permissive mode (v48). */
        strict_outcome?: AgentErrorCode;
    };
}

interface ActionVector extends BaseVector {
    kind: 'action';
    inputs: {
        address: string;
        content_hash: string;
        content_length: number;
        content_mime: string;
        signed_at: string;
        delegation_id: string;
        scope_exercised: string;
    };
    expected: BaseVector['expected'] & { envelope: ActionEnvelope };
}

interface RevocationVector extends BaseVector {
    kind: 'revocation';
    inputs: {
        address: string;
        delegation_id: string;
        reason: string;
        signed_at: string;
    };
    expected: BaseVector['expected'] & {
        envelope: RevocationEnvelope;
        /** What the cited delegation verifies to once this revocation is passed in (v34–v42). */
        delegation_outcome?: AgentErrorCode;
        /** Where the envelope's copies differ from its signed fields (v40–v42). */
        flags?: RevocationFlag[];
    };
}

interface SubdelegationVector extends BaseVector {
    kind: 'subdelegation';
    inputs: {
        parent_id: string;
        principal: string;
        agent: string;
        scopes: string[];
        issued_at: string;
        expires_at: string;
        nonce: string;
    };
    expected: BaseVector['expected'] & { envelope: SubdelegationEnvelope };
}

// Negative vectors carry "negative": true at the top level and document an
// expected verifier rejection (SPEC §11 error code) instead of a canonical-
// message round-trip.
interface NegativeVectorBase {
    description: string;
    kind: 'delegation' | 'action' | 'revocation';
    negative: true;
    expected: {
        verification_outcome: 'REJECT';
        error_code: AgentErrorCode;
        spec_reference: string;
        rejection_reason: string;
    };
}

interface NegativeActionVector extends NegativeVectorBase {
    kind: 'action';
    inputs: {
        address: string;
        content_hash: string;
        content_length: number;
        content_mime: string;
        signed_at: string;
        delegation_id: string;
        scope_exercised: string;
        content_ref?: string | null;
        ots?: unknown;
        /** Present on a live vector (§8.1 steps 6–7, §8.3 step 11a): the time of verification. */
        verified_at?: string;
        /** The freshness bound a live vector assumes, in seconds. */
        max_skew_seconds?: number;
        /** Revocations of the cited delegation, as the inputs of each envelope. */
        revocations?: { address: string; reason: string; signed_at: string }[];
        /** The §7.6 mode the vector is read in (v49); strict when absent. */
        scope_mode?: 'strict' | 'permissive';
    };
}

interface NegativeRevocationVector extends NegativeVectorBase {
    kind: 'revocation';
    inputs: {
        address: string;
        delegation_id: string;
        reason: string;
        signed_at: string;
    };
}

interface NegativeDelegationVector extends NegativeVectorBase {
    kind: 'delegation';
    inputs: {
        principal: string;
        agent: string;
        scopes: string[];
        bond: { sats: number; attestation_id: string } | null;
        issued_at: string;
        expires_at: string;
        nonce: string;
    };
    additional_malformed_examples_for_implementer_smoke_tests?: {
        scope: string;
        why: string;
    }[];
    // Present when the fault is in a well-formed, honestly-id'd envelope (v27).
    expected: NegativeVectorBase['expected'] & {
        canonical_message?: string;
        id?: string;
        envelope?: DelegationEnvelope;
    };
}

interface NegativeSubdelegationVector extends NegativeVectorBase {
    kind: 'subdelegation';
    inputs: {
        parent_id: string;
        principal: string;
        agent: string;
        scopes: string[];
        issued_at: string;
        expires_at: string;
        nonce: string;
    };
}

type NegativeVector =
    | NegativeActionVector
    | NegativeRevocationVector
    | NegativeDelegationVector
    | NegativeSubdelegationVector;

type Vector =
    | DelegationVector
    | ActionVector
    | RevocationVector
    | SubdelegationVector
    | NegativeVector;

function isNegative(v: Vector): v is NegativeVector {
    return 'negative' in v && v.negative === true;
}

// v1.2 federation-principal vectors (v18–v26) are exercised by federation.test.ts
// against verifyFederationDelegation / verifyFederationRevocation. They use a
// `federation:<descriptor_id>` principal that the v1 single-address path here
// intentionally rejects, so skip them in the generic v1 loops. (v26 — the
// single-address baseline — stays: its principal.alg is "bip322".)
function isFederation(v: Vector): boolean {
    const d = v as unknown as {
        kind?: string;
        expected?: { envelope?: { principal?: { alg?: string }; signer?: { alg?: string } } };
    };
    if (d.kind === 'federation-descriptor') return true;
    const env = d.expected?.envelope;
    return env?.principal?.alg === 'federation' || env?.signer?.alg === 'federation';
}

async function loadVectors(): Promise<{ name: string; data: Vector }[]> {
    try {
        const files = await readdir(VECTORS_DIR);
        const out: { name: string; data: Vector }[] = [];
        for (const name of files) {
            if (!name.endsWith('.json')) continue;
            const text = await readFile(join(VECTORS_DIR, name), 'utf8');
            out.push({ name, data: JSON.parse(text) as Vector });
        }
        return out.sort((a, b) => a.name.localeCompare(b.name));
    } catch {
        return [];
    }
}

const vectors = await loadVectors();

describe('oc-agent-protocol test vectors', () => {
    if (vectors.length === 0) {
        it.skip('(no test-vectors directory found — skipping cross-implementation checks)', () => {});
        return;
    }

    // First pass: the vectors can cross-reference each other (action cites delegation id;
    // subdelegation cites parent id which may be a root or another sub).
    // Key both kinds so chain walking works.
    const delegationEnvelopes = new Map<string, DelegationEnvelope>();
    const subdelegationEnvelopes = new Map<string, SubdelegationEnvelope>();
    for (const { data } of vectors) {
        if (isNegative(data)) continue;
        if (isFederation(data)) continue;
        if ((data as { private_scope?: unknown }).private_scope) continue;
        if (data.kind === 'delegation') {
            delegationEnvelopes.set(data.expected.id, data.expected.envelope);
        } else if (data.kind === 'subdelegation') {
            subdelegationEnvelopes.set(data.expected.id, data.expected.envelope);
        }
    }

    for (const { name, data } of vectors) {
        if (isNegative(data)) continue;
        if (isFederation(data)) continue;
        if ((data as { private_scope?: unknown }).private_scope) continue;
        it(`${name} — canonical message reconstructs byte-identical`, () => {
            const msg = reconstructCanonical(data);
            expect(msg).toBe(data.expected.canonical_message);
            expect(new TextEncoder().encode(msg).byteLength).toBe(
                data.expected.canonical_message_bytes_len
            );
        });

        it(`${name} — id equals sha256(canonical_message)`, () => {
            const id = reconstructId(data);
            expect(id).toBe(data.expected.id);
            // A stated id that differs is a copy the verifier flags (v41).
            const statedDiffers = data.kind === 'revocation' && data.expected.flags?.includes('id_mismatch');
            if (statedDiffers) expect(data.expected.envelope.id).not.toBe(id);
            else expect(id).toBe(data.expected.envelope.id);
        });

        it(`${name} — declared envelope passes verify() with skipSignatureVerification`, async () => {
            if (data.kind === 'delegation') {
                const r = await verifyDelegation({
                    skipRevocationCheck: true,
                    envelope: data.expected.envelope,
                    skipSignatureVerification: true,
                    skipTemporalCheck: true,
                    scopeMode: data.inputs.scope_mode,
                });
                expect(r.ok).toBe(true);
                if (data.expected.strict_outcome) {
                    const strict = await verifyDelegation({
                        skipRevocationCheck: true,
                        envelope: data.expected.envelope,
                        skipSignatureVerification: true,
                        skipTemporalCheck: true,
                        scopeMode: 'strict',
                    });
                    expect(strict.ok ? 'ok' : strict.code).toBe(data.expected.strict_outcome);
                }
            } else if (data.kind === 'action') {
                const delegation = delegationEnvelopes.get(data.inputs.delegation_id);
                if (!delegation) {
                    throw new Error(`action vector ${name} references missing delegation ${data.inputs.delegation_id}`);
                }
                // A positive vector is the envelope as of its own signed_at.
                const r = await verifyActionAsOfSignedAt({
                    skipRevocationCheck: true,
                    action: data.expected.envelope,
                    delegation,
                    skipSignatureVerification: true,
                });
                expect(r.ok).toBe(true);
            } else if (data.kind === 'revocation') {
                const delegation = delegationEnvelopes.get(data.inputs.delegation_id);
                if (!delegation) {
                    throw new Error(`revocation vector ${name} references missing delegation ${data.inputs.delegation_id}`);
                }
                const r = await verifyRevocation({
                    envelope: data.expected.envelope,
                    delegation,
                    skipSignatureVerification: true,
                });
                expect(r.ok).toBe(true);
                if (r.ok && data.expected.flags) {
                    expect(r.id).toBe(data.expected.id);
                    expect(r.flags).toEqual(data.expected.flags);
                }
                if (data.expected.delegation_outcome) {
                    const d = await verifyDelegation({
                        envelope: delegation,
                        revocations: [data.expected.envelope],
                        skipSignatureVerification: true,
                        skipTemporalCheck: true,
                    });
                    expect(d.ok ? 'ok' : d.code).toBe(data.expected.delegation_outcome);
                }
            } else {
                // subdelegation — parent may be a root delegation or another subdelegation.
                const parentId = data.inputs.parent_id;
                const parent =
                    delegationEnvelopes.get(parentId) ??
                    subdelegationEnvelopes.get(parentId);
                if (!parent) {
                    throw new Error(
                        `subdelegation vector ${name} references missing parent ${parentId}`
                    );
                }
                const r = await verifySubdelegation({
                    envelope: data.expected.envelope,
                    parent,
                    skipSignatureVerification: true,
                    skipTemporalCheck: true,
                });
                expect(r.ok).toBe(true);
            }
        });
    }
});

/** v67-v75: a real signature from a disclosed burn key, and the verdict it must get. */
interface SignatureCheck {
    address_type: 'p2pkh' | 'p2sh_p2wpkh' | 'p2wpkh' | 'p2tr';
    format: 'bip137' | 'bip322-simple';
    signed_message: string;
    expected: { outcome: 'ACCEPT' } | { outcome: 'REJECT'; error_code: AgentErrorCode };
}

type SignedVector = (DelegationVector | ActionVector) & {
    signature_check: SignatureCheck;
    cross_refs?: { delegation_vector?: string };
};

/** The real BIP-322 verifier, in agent-core's (msg, sig, addr) order; never a stub that answers true. */
const realBip322 = async (msg: string, sig: string, addr: string) => verifySignature(addr, msg, sig);

describe('oc-agent-protocol signed vectors, through the real BIP-322 verifier', () => {
    const signed = vectors.filter(
        (v): v is { name: string; data: SignedVector } =>
            !!(v.data as { signature_check?: unknown }).signature_check
    );
    const byName = new Map(signed.map((v) => [v.name, v.data]));

    for (const { name, data } of signed) {
        const sc = data.signature_check;
        const verdict = sc.expected.outcome === 'ACCEPT' ? 'verifies' : `is refused with ${sc.expected.error_code}`;
        it(`${name} (${sc.address_type}, ${sc.format}) ${verdict}`, async () => {
            expect(sc.signed_message).toBe(data.expected.id);
            let r;
            if (data.kind === 'delegation') {
                // The vectors' windows have passed; the signature is what is checked here.
                r = await verifyDelegation({
                    envelope: data.expected.envelope,
                    verifyBip322: realBip322,
                    skipTemporalCheck: true,
                    skipRevocationCheck: true,
                });
            } else {
                const cited = byName.get(data.cross_refs?.delegation_vector ?? '');
                if (cited?.kind !== 'delegation') throw new Error(`${name} cites no signed delegation`);
                expect(data.inputs.delegation_id).toBe(cited.expected.id);
                r = await verifyActionAsOfSignedAt({
                    action: data.expected.envelope,
                    delegation: cited.expected.envelope,
                    verifyBip322: realBip322,
                    skipRevocationCheck: true,
                });
            }
            if (sc.expected.outcome === 'ACCEPT') expect(r).toMatchObject({ ok: true, id: data.expected.id });
            else expect(r).toMatchObject({ ok: false, code: sc.expected.error_code });
        });
    }

    it('cover every address type for a delegation and an action, and refuse one tampered action', () => {
        if (vectors.length === 0) return;
        const accepted = (kind: string) =>
            new Set(
                signed
                    .filter((v) => v.data.kind === kind && v.data.signature_check.expected.outcome === 'ACCEPT')
                    .map((v) => v.data.signature_check.address_type)
            );
        const all = new Set(['p2pkh', 'p2sh_p2wpkh', 'p2wpkh', 'p2tr']);
        expect(accepted('delegation')).toEqual(all);
        expect(accepted('action')).toEqual(all);
        expect(signed.some((v) => v.data.signature_check.expected.outcome === 'REJECT')).toBe(true);
    });
});

interface AnchorCheck {
    anchor_message: string;
    anchor_message_bytes_len: number;
    anchor_digest: string;
    revocations?: {
        envelope: RevocationEnvelope;
        canonical_message: string;
        id: string;
        anchor_message: string;
        anchor_digest: string;
    }[];
    /** The proofs a verifier has checked: digest (or id) to block height. */
    anchors: Record<string, number>;
    expected?: { outcome: 'ok' | AgentErrorCode; action_anchor: number | null; revocation_anchor: number | null };
    copies?: { sig_value: string; canonical_sig: string; anchor_digest: string }[];
}

type AnchorVector = ActionVector & { anchor_check: AnchorCheck; cross_refs: { delegation_vector: string } };

describe('oc-agent-protocol anchor vectors (SPEC §5.6, §9.3), through the real BIP-322 verifier', () => {
    const anchored = vectors.filter(
        (v): v is { name: string; data: AnchorVector } => !!(v.data as { anchor_check?: unknown }).anchor_check
    );
    const byName = new Map(vectors.map((v) => [v.name, v.data]));

    it('cover the digest, its re-encodings and every row of the order', () => {
        if (vectors.length === 0) return;
        expect(anchored.length).toBeGreaterThanOrEqual(13);
        const outcomes = new Set(anchored.map((v) => v.data.anchor_check.expected?.outcome).filter(Boolean));
        expect(outcomes).toEqual(new Set(['ok', 'E_REVOKED', 'E_REVOCATION_UNPLACED']));
        expect(anchored.some((v) => (v.data.anchor_check.copies ?? []).length > 0)).toBe(true);
    });

    for (const { name, data } of anchored) {
        const ac = data.anchor_check;
        const env = data.expected.envelope;

        it(`${name} — anchor message and digest from the signed fields and signature`, () => {
            expect(actionAnchorMessage(env)).toBe(ac.anchor_message);
            expect(new TextEncoder().encode(ac.anchor_message).length).toBe(ac.anchor_message_bytes_len);
            expect(actionAnchorDigest(env)).toBe(ac.anchor_digest);
            expect(ac.anchor_digest).not.toBe(env.id);
            for (const r of ac.revocations ?? []) {
                expect(revocationAnchorMessage(r.envelope)).toBe(r.anchor_message);
                expect(revocationAnchorDigest(r.envelope)).toBe(r.anchor_digest);
            }
            for (const c of ac.copies ?? []) {
                const copy = { ...env, sig: { ...env.sig, value: c.sig_value } };
                expect(actionAnchorDigest(copy)).toBe(ac.anchor_digest);
                expect(c.anchor_digest).toBe(ac.anchor_digest);
            }
        });

        const exp = ac.expected;
        if (!exp) continue;
        it(`${name} — an audit gives ${exp.outcome}, the action anchored at ${exp.action_anchor ?? 'none'}`, async () => {
            const cited = byName.get(data.cross_refs.delegation_vector) as DelegationVector | undefined;
            if (cited?.kind !== 'delegation') throw new Error(`${name} cites no delegation vector`);
            const base = {
                action: env,
                delegation: cited.expected.envelope,
                verifyBip322: realBip322,
                // Accepts exactly the proofs the vector lists, by the key it lists them under.
                verifyOtsAnchor: async (_p: string, h: number, _b: string, digest: string) => ac.anchors[digest] === h,
            };
            const r = await verifyActionAsOfSignedAt({ ...base, revocations: (ac.revocations ?? []).map((x) => x.envelope) });
            expect(r.ok ? 'ok' : r.code).toBe(exp.outcome);
            const alone = await verifyActionAsOfSignedAt({ ...base, skipRevocationCheck: true });
            expect(alone.ok && alone.asOf).toEqual({
                basis: 'signed_at',
                signedAt: env.signed_at,
                anchor: exp.action_anchor === null ? null : { height: exp.action_anchor },
            });
        });
    }
});

/** v94-v99: the verdicts OC Attest KEY-HOLDER.md §8 gives each signature, and what the verifier returns. */
interface KeyHolderCheckBlock {
    checks: {
        subject: 'delegation' | 'action';
        address: string;
        evidence: { anchoredAt?: number };
        verdict: { accept: true; reason: string } | { accept: false; reason: string };
        expected: { outcome: 'ACCEPT' | 'UNCHECKED' } | { outcome: 'REJECT'; error_code: AgentErrorCode };
    }[];
    anchors?: Record<string, number>;
    expected: { outcome: 'ACCEPT' | 'UNCHECKED' } | { outcome: 'REJECT'; error_code: AgentErrorCode };
}

describe('oc-agent-protocol key-holder vectors (SPEC §8.1 step 5a, §8.2 step 8a)', () => {
    const judgedVectors = vectors.filter(
        (v): v is { name: string; data: SignedVector & { key_holder_check: KeyHolderCheckBlock } } =>
            !!(v.data as { key_holder_check?: unknown }).key_holder_check && !isFederation(v.data)
    );
    const byName = new Map(vectors.map((v) => [v.name, v.data]));

    it('cover a refused, an accepted and an unread delegation, and an anchored action refused and accepted', () => {
        if (vectors.length === 0) return;
        const seen = new Set(judgedVectors.map((v) => `${v.data.kind} ${v.data.key_holder_check.expected.outcome}`));
        expect(seen).toEqual(new Set(['delegation REJECT', 'delegation ACCEPT', 'delegation UNCHECKED', 'action REJECT', 'action ACCEPT']));
        expect(judgedVectors.some((v) => v.data.key_holder_check.checks.some((c) => c.evidence.anchoredAt !== undefined))).toBe(true);
    });

    for (const { name, data } of judgedVectors) {
        const kc = data.key_holder_check;
        /** The vector's verdict for the i-th signature asked, if it is the one the vector asks there. */
        const answer = (i: number, address: string, evidence: object) => {
            const c = kc.checks[i];
            return c && c.address === address && JSON.stringify(c.evidence) === JSON.stringify(evidence)
                ? c.verdict
                : { accept: false as const, reason: 'not the vector' };
        };
        const verify = async (keyHolder: KeyHolderJudge) => {
            if (data.kind === 'delegation') {
                return verifyDelegation({
                    envelope: data.expected.envelope,
                    verifyBip322: realBip322,
                    skipTemporalCheck: true,
                    skipRevocationCheck: true,
                    keyHolder,
                });
            }
            const cited = byName.get(data.cross_refs?.delegation_vector ?? '');
            if (cited?.kind !== 'delegation') throw new Error(`${name} cites no delegation`);
            return verifyActionAsOfSignedAt({
                action: data.expected.envelope,
                delegation: cited.expected.envelope,
                verifyBip322: realBip322,
                verifyOtsAnchor: async (_p: string, h: number, _b: string, digest: string) => kc.anchors?.[digest] === h,
                skipRevocationCheck: true,
                keyHolder,
            });
        };
        const expectOutcome = (r: Awaited<ReturnType<typeof verify>>) => {
            const e = kc.expected;
            if (e.outcome === 'REJECT') expect(r).toMatchObject({ ok: false, code: e.error_code });
            else expect(r).toMatchObject({ ok: true, keyHolder: { status: e.outcome === 'ACCEPT' ? 'accepted' : 'unread' } });
        };
        const asked = kc.checks.map((c) => [c.address, c.evidence]);

        it(`${name} — judges ${kc.checks.map((c) => c.subject).join(', ')} and gives ${kc.expected.outcome}`, async () => {
            const calls: [string, object][] = [];
            const r = await verify(async (address, evidence) => (calls.push([address, evidence]), answer(calls.length - 1, address, evidence)));
            // Each check in order, up to the first that does not accept.
            const stop = kc.checks.findIndex((c) => !c.verdict.accept);
            const judgedUpTo = stop === -1 || kc.checks[stop]!.verdict.reason === 'unread' ? kc.checks.length : stop + 1;
            expect(calls).toEqual(asked.slice(0, judgedUpTo));
            expectOutcome(r);
        });

        it(`${name} — gives ${kc.expected.outcome} through a judge that carries judgeMany, as @orangecheck/keys' does`, async () => {
            const calls: [string, object][] = [];
            const many: [string, object][][] = [];
            const keyHolder = Object.assign(
                async (address: string, evidence: object) => (calls.push([address, evidence]), answer(calls.length - 1, address, evidence)),
                {
                    judgeMany: async (signatures: readonly { address: string; evidence: object }[]) => {
                        many.push(signatures.map((s) => [s.address, s.evidence]));
                        return signatures.map((s, i) => answer(i, s.address, s.evidence));
                    },
                }
            );
            expectOutcome(await verify(keyHolder));
            // A delegation's one signature goes to the judge itself; an action's every signature, its anchor's height with it, to one judgeMany.
            if (data.kind === 'delegation') expect([calls, many]).toEqual([asked, []]);
            else expect([calls, many]).toEqual([[], [asked]]);
        });
    }
});

type PositiveVector =
    | DelegationVector
    | ActionVector
    | RevocationVector
    | SubdelegationVector;

function reconstructCanonical(v: PositiveVector): string {
    if (v.kind === 'delegation') {
        // Canonicalize each scope (constraints sorted by key) then sort the list.
        const canonical = canonicalizeScopes(v.inputs.scopes);
        return delegationCanonicalMessage({
            principal: v.inputs.principal,
            agent: v.inputs.agent,
            scopes: canonical,
            bond_sats: v.inputs.bond?.sats ?? 0,
            bond_attestation: v.inputs.bond?.attestation_id ?? 'none',
            issued_at: v.inputs.issued_at,
            expires_at: v.inputs.expires_at,
            nonce: v.inputs.nonce,
        });
    }
    if (v.kind === 'action') {
        return actionCanonicalMessage(v.inputs);
    }
    if (v.kind === 'revocation') {
        return revocationCanonicalMessage(v.inputs);
    }
    // subdelegation
    const canonical = canonicalizeScopes(v.inputs.scopes);
    return subdelegationCanonicalMessage({
        parent_id: v.inputs.parent_id,
        principal: v.inputs.principal,
        agent: v.inputs.agent,
        scopes: canonical,
        issued_at: v.inputs.issued_at,
        expires_at: v.inputs.expires_at,
        nonce: v.inputs.nonce,
    });
}

function reconstructId(v: PositiveVector): string {
    if (v.kind === 'delegation') {
        const canonical = canonicalizeScopes(v.inputs.scopes);
        return computeDelegationId({
            principal: v.inputs.principal,
            agent: v.inputs.agent,
            scopes: canonical,
            bond_sats: v.inputs.bond?.sats ?? 0,
            bond_attestation: v.inputs.bond?.attestation_id ?? 'none',
            issued_at: v.inputs.issued_at,
            expires_at: v.inputs.expires_at,
            nonce: v.inputs.nonce,
        });
    }
    if (v.kind === 'action') return computeActionId(v.inputs);
    if (v.kind === 'revocation') return computeRevocationId(v.inputs);
    // subdelegation
    const canonical = canonicalizeScopes(v.inputs.scopes);
    return computeSubdelegationId({
        parent_id: v.inputs.parent_id,
        principal: v.inputs.principal,
        agent: v.inputs.agent,
        scopes: canonical,
        issued_at: v.inputs.issued_at,
        expires_at: v.inputs.expires_at,
        nonce: v.inputs.nonce,
    });
}

// ─────────────────────────────────────────────────────────────────────────────
// Negative vectors — verifier MUST reject with the declared error code.
// ─────────────────────────────────────────────────────────────────────────────

describe('oc-agent-protocol negative test vectors', () => {
    // Filter out private-scope vectors — they have their own describe block
    // because the round-trip path requires sealing first, not just verifying
    // a pre-built envelope.
    const negatives = vectors.filter(
        ({ data }) =>
            isNegative(data) &&
            !(data as { private_scope?: unknown }).private_scope
    ) as {
        name: string;
        data: NegativeVector;
    }[];

    if (negatives.length === 0) {
        it.skip('(no negative vectors found)', () => {});
        return;
    }

    // Need positive delegation envelopes to feed verifyAction / verifyRevocation
    // for the cross-referenced negative vectors.
    const delegationEnvelopes = new Map<string, DelegationEnvelope>();
    for (const { data } of vectors) {
        if (!isNegative(data) && data.kind === 'delegation') {
            delegationEnvelopes.set(data.expected.id, data.expected.envelope);
        }
    }

    for (const { name, data } of negatives) {
        it(`${name} — verifier rejects with ${data.expected.error_code}`, async () => {
            if (data.kind === 'action') {
                const v = data as NegativeActionVector;
                const delegation = delegationEnvelopes.get(v.inputs.delegation_id);
                if (!delegation) {
                    throw new Error(
                        `negative action vector ${name} cites missing delegation ${v.inputs.delegation_id}`
                    );
                }
                // Build a syntactically well-formed action envelope from the
                // inputs (the rejection here is semantic — scope / window —
                // not structural). The id MUST be the real sha256(canonical)
                // or the verifier will short-circuit with E_BAD_ID before
                // reaching the rule we're actually testing.
                const realId = computeActionId({
                    address: v.inputs.address,
                    content_hash: v.inputs.content_hash,
                    content_length: v.inputs.content_length,
                    content_mime: v.inputs.content_mime,
                    signed_at: v.inputs.signed_at,
                    delegation_id: v.inputs.delegation_id,
                    scope_exercised: v.inputs.scope_exercised,
                });
                const action: ActionEnvelope = {
                    v: 1,
                    kind: 'agent-action',
                    id: realId,
                    content: {
                        hash: v.inputs.content_hash,
                        length: v.inputs.content_length,
                        mime: v.inputs.content_mime,
                        ref: v.inputs.content_ref ?? null,
                    },
                    signer: { address: v.inputs.address, alg: 'bip322' },
                    signed_at: v.inputs.signed_at,
                    delegation_id: v.inputs.delegation_id,
                    scope_exercised: v.inputs.scope_exercised,
                    ots: null,
                    sig: { alg: 'bip322', pubkey: v.inputs.address, value: 'AAAA' },
                };
                const revocations: RevocationEnvelope[] = (v.inputs.revocations ?? []).map((rv) => ({
                    v: 1,
                    kind: 'agent-revocation',
                    id: computeRevocationId({ ...rv, delegation_id: v.inputs.delegation_id }),
                    delegation_id: v.inputs.delegation_id,
                    signer: { address: rv.address, alg: 'bip322' },
                    reason: rv.reason,
                    signed_at: rv.signed_at,
                    ots: null,
                    sig: { alg: 'bip322', pubkey: rv.address, value: 'AAAA' },
                }));
                // A vector with verified_at is checked live at that time; one
                // without is an audit of the envelope as of its signed_at.
                const r = v.inputs.verified_at
                    ? await verifyAction({
                          action,
                          delegation,
                          skipSignatureVerification: true,
                          revocations,
                          now: new Date(v.inputs.verified_at),
                          maxSkewMs: (v.inputs.max_skew_seconds ?? 120) * 1000,
                          scopeMode: v.inputs.scope_mode,
                      })
                    : await verifyActionAsOfSignedAt({
                          skipRevocationCheck: true,
                          action,
                          delegation,
                          skipSignatureVerification: true,
                          scopeMode: v.inputs.scope_mode,
                      });
                expect(r.ok).toBe(false);
                if (!r.ok) {
                    // v07 specifically allows either E_OUT_OF_WINDOW or E_EXPIRED
                    // since both fire for an action signed past the delegation's
                    // expires_at; harness_assertion documents this.
                    if (
                        v.expected.error_code === 'E_OUT_OF_WINDOW' &&
                        r.code === 'E_EXPIRED'
                    ) {
                        // accept the alternate code
                    } else {
                        expect(r.code).toBe(v.expected.error_code);
                    }
                }
            } else if (data.kind === 'revocation') {
                const v = data as NegativeRevocationVector;
                const delegation = delegationEnvelopes.get(v.inputs.delegation_id);
                if (!delegation) {
                    throw new Error(
                        `negative revocation vector ${name} cites missing delegation ${v.inputs.delegation_id}`
                    );
                }
                const realRevId = computeRevocationId({
                    address: v.inputs.address,
                    delegation_id: v.inputs.delegation_id,
                    reason: v.inputs.reason,
                    signed_at: v.inputs.signed_at,
                });
                const revocation: RevocationEnvelope = {
                    v: 1,
                    kind: 'agent-revocation',
                    id: realRevId,
                    delegation_id: v.inputs.delegation_id,
                    signer: { address: v.inputs.address, alg: 'bip322' },
                    reason: v.inputs.reason,
                    signed_at: v.inputs.signed_at,
                    ots: null,
                    sig: { alg: 'bip322', pubkey: v.inputs.address, value: 'AAAA' },
                };
                const r = await verifyRevocation({
                    envelope: revocation,
                    delegation,
                    skipSignatureVerification: true,
                });
                expect(r.ok).toBe(false);
                if (!r.ok) expect(r.code).toBe(v.expected.error_code);
            } else if (data.kind === 'delegation' && (data as NegativeDelegationVector).expected.envelope) {
                // The envelope is honest (its id reconstructs from inputs), so the
                // verifier's rejection is the declared fault and nothing else.
                const v = data as NegativeDelegationVector;
                const asPositive = { kind: 'delegation', inputs: v.inputs } as unknown as PositiveVector;
                expect(reconstructCanonical(asPositive)).toBe(v.expected.canonical_message);
                expect(reconstructId(asPositive)).toBe(v.expected.id);
                const r = await verifyDelegation({
                    envelope: v.expected.envelope!,
                    skipSignatureVerification: true,
                    skipRevocationCheck: true,
                    skipTemporalCheck: true,
                });
                expect(r.ok).toBe(false);
                if (!r.ok) expect(r.code).toBe(v.expected.error_code);
            } else if (data.kind === 'delegation') {
                // Delegation negative vectors target the §7.1 grammar parser
                // directly — that's where E_BAD_SCOPE_GRAMMAR fires per
                // SPEC §8.1 step 4. Asserting parseScope throws is the
                // right level of rigor.
                const v = data as NegativeDelegationVector;
                expect(v.expected.error_code).toBe('E_BAD_SCOPE_GRAMMAR');
                for (const s of v.inputs.scopes) {
                    expect(() => parseScope(s)).toThrow(ScopeParseError);
                }
                for (const ex of v.additional_malformed_examples_for_implementer_smoke_tests ??
                    []) {
                    expect(
                        () => parseScope(ex.scope),
                        `additional malformed example: ${ex.why}`
                    ).toThrow(ScopeParseError);
                }
            } else if (data.kind === 'subdelegation') {
                // v12, v13, v14 — chain-link checks via verifySubdelegation.
                // Build a structurally valid subdelegation envelope from inputs
                // (the rejection here is semantic — scope / window / linkage —
                // not structural) and feed it to verifySubdelegation against the
                // root delegation vector.
                const v = data as NegativeSubdelegationVector;
                const parent = delegationEnvelopes.get(v.inputs.parent_id);
                if (!parent) {
                    throw new Error(
                        `negative subdelegation vector ${name} references missing parent ${v.inputs.parent_id}`
                    );
                }
                const realId = computeSubdelegationId({
                    parent_id: v.inputs.parent_id,
                    principal: v.inputs.principal,
                    agent: v.inputs.agent,
                    scopes: canonicalizeScopes(v.inputs.scopes),
                    issued_at: v.inputs.issued_at,
                    expires_at: v.inputs.expires_at,
                    nonce: v.inputs.nonce,
                });
                const sub: SubdelegationEnvelope = {
                    v: 1,
                    kind: 'agent-subdelegation',
                    id: realId,
                    parent_id: v.inputs.parent_id,
                    principal: { address: v.inputs.principal, alg: 'bip322' },
                    agent: { address: v.inputs.agent, alg: 'bip322' },
                    scopes: v.inputs.scopes,
                    issued_at: v.inputs.issued_at,
                    expires_at: v.inputs.expires_at,
                    nonce: v.inputs.nonce,
                    revocation: { holders: ['principal'], ref: null },
                    sig: { alg: 'bip322', pubkey: v.inputs.principal, value: 'AAAA' },
                };
                const r = await verifySubdelegation({
                    envelope: sub,
                    parent,
                    skipSignatureVerification: true,
                    skipTemporalCheck: true,
                });
                expect(r.ok).toBe(false);
                if (!r.ok) expect(r.code).toBe(v.expected.error_code);
            }
        });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// Private-scope (v1.2) vectors — round-trip via sealScopes/verifyDelegation.
// The OC Lock envelope uses random nonces, so byte-identical reproducibility
// of the ciphertext is not asserted; what's pinned is the round-trip outcome.
// ─────────────────────────────────────────────────────────────────────────────

interface PrivateScopeRecipientFixture {
    address: string;
    device_id: string;
    device_pk: string;
    device_secret: string;
}

interface PrivateScopeBaseInputs {
    principal: string;
    agent: string;
    scopes_plaintext: string[];
    recipients: PrivateScopeRecipientFixture[];
    bond: { sats: number; attestation_id: string } | null;
    issued_at: string;
    expires_at: string;
    nonce: string;
}

interface PrivateScopePositiveVector {
    description: string;
    kind: 'delegation';
    private_scope: true;
    inputs: PrivateScopeBaseInputs;
    expected: {
        verification_outcome: 'ACCEPT';
        decrypted_scopes: string[];
        verifier_uses_device_id: string;
    };
}

interface PrivateScopeNegativeVector {
    description: string;
    kind: 'delegation';
    private_scope: true;
    negative: true;
    inputs: PrivateScopeBaseInputs & {
        verifier_holds_unrelated_key: {
            device_id: string;
            device_pk: string;
            device_secret: string;
        };
    };
    expected: {
        verification_outcome: 'REJECT';
        error_code: AgentErrorCode;
    };
}

type PrivateScopeVector = PrivateScopePositiveVector | PrivateScopeNegativeVector;

function isPrivateScopeVector(v: unknown): v is PrivateScopeVector {
    return (
        typeof v === 'object' &&
        v !== null &&
        (v as { private_scope?: unknown }).private_scope === true
    );
}

describe('oc-agent-protocol private-scope vectors (v1.2)', () => {
    const psVectors = vectors.filter(({ data }) =>
        isPrivateScopeVector(data)
    ) as { name: string; data: PrivateScopeVector }[];

    if (psVectors.length === 0) {
        it.skip('(no private-scope vectors found)', () => {});
        return;
    }

    for (const { name, data } of psVectors) {
        it(`${name} — ${data.expected.verification_outcome}`, async () => {
            // Lazy-load to avoid pulling lock-core at module init time when no
            // private-scope vectors are present.
            const ps = await import('./private-scope.js');
            const { hexDecode } = await import('@orangecheck/lock-crypto');

            const sealed = await ps.sealScopes({
                scopes: data.inputs.scopes_plaintext,
                sender: {
                    address: data.inputs.principal,
                    signMessage: async () => 'AAAA',
                },
                recipients: data.inputs.recipients.map((r) => ({
                    address: r.address,
                    device_id: r.device_id,
                    device_pk: r.device_pk,
                })),
            });

            // Build the OC Agent envelope. Use the canonical (sorted) scopes
            // so the id reconstructs cleanly.
            const canonScopes = canonicalizeScopes(data.inputs.scopes_plaintext);
            const canonInput = {
                principal: data.inputs.principal,
                agent: data.inputs.agent,
                scopes: canonScopes,
                bond_sats: data.inputs.bond?.sats ?? 0,
                bond_attestation: data.inputs.bond?.attestation_id ?? 'none',
                issued_at: data.inputs.issued_at,
                expires_at: data.inputs.expires_at,
                nonce: data.inputs.nonce,
            };
            const id = computeDelegationId(canonInput);
            const env: DelegationEnvelope = {
                v: 1,
                kind: 'agent-delegation',
                id,
                principal: { address: data.inputs.principal, alg: 'bip322' },
                agent: { address: data.inputs.agent, alg: 'bip322' },
                scopes_encrypted: sealed,
                bond: data.inputs.bond,
                issued_at: data.inputs.issued_at,
                expires_at: data.inputs.expires_at,
                nonce: data.inputs.nonce,
                revocation: { holders: ['principal'], ref: null },
                sig: { alg: 'bip322', pubkey: data.inputs.principal, value: 'AAAA' },
            };

            if (data.expected.verification_outcome === 'ACCEPT') {
                const positive = data as PrivateScopePositiveVector;
                const recip = data.inputs.recipients.find(
                    (r) => r.device_id === positive.expected.verifier_uses_device_id
                );
                if (!recip) {
                    throw new Error(
                        `vector ${name} names verifier_uses_device_id ${positive.expected.verifier_uses_device_id}, not in recipients`
                    );
                }
                const r = await verifyDelegation({
                    skipRevocationCheck: true,
                    envelope: env,
                    skipSignatureVerification: true,
                    skipTemporalCheck: true,
                    decryptScopesWith: {
                        device_id: recip.device_id,
                        secretKey: hexDecode(recip.device_secret),
                    },
                });
                expect(r.ok).toBe(true);
                if (r.ok) {
                    expect(r.envelope.scopes).toEqual(
                        canonicalizeScopes(positive.expected.decrypted_scopes)
                    );
                }
            } else {
                const negative = data as PrivateScopeNegativeVector;
                const r = await verifyDelegation({
                    skipRevocationCheck: true,
                    envelope: env,
                    skipSignatureVerification: true,
                    skipTemporalCheck: true,
                    decryptScopesWith: {
                        device_id: negative.inputs.verifier_holds_unrelated_key.device_id,
                        secretKey: hexDecode(
                            negative.inputs.verifier_holds_unrelated_key.device_secret
                        ),
                    },
                });
                expect(r.ok).toBe(false);
                if (!r.ok) {
                    // Accept either E_SCOPES_UNREADABLE (preferred) or
                    // E_BAD_LOCK_ENVELOPE (acceptable per harness_assertion).
                    expect([
                        'E_SCOPES_UNREADABLE',
                        'E_BAD_LOCK_ENVELOPE',
                    ]).toContain(r.code);
                }
            }
        });
    }
});

interface BondCheckBlock {
    /** null when there is nothing to resolve (v103: no bond). */
    resolved_attestation: { attestation_id: string; address: string; sats: number; days: number } | null;
    policy: { min_sats: number; min_days?: number };
    expected: { outcome: 'ACCEPT' } | { outcome: 'REJECT'; error_code: AgentErrorCode };
}

interface WalletLinkCheckBlock extends BondCheckBlock {
    wallet_link: { wallet: string; principal: string; verdict: { accept: boolean; reason: string } };
}

describe('oc-agent-protocol bond vectors (SPEC §8.4)', () => {
    const blocks = vectors.flatMap(({ name, data }) => {
        const d = data as { bond_check?: BondCheckBlock; wallet_link_check?: WalletLinkCheckBlock };
        return [
            ...(d.bond_check ? [{ name, data, block: d.bond_check, link: undefined }] : []),
            ...(d.wallet_link_check ? [{ name, data, block: d.wallet_link_check, link: d.wallet_link_check.wallet_link }] : []),
        ];
    });

    it('cover an accepted bond, a step 15 refusal, and a linked wallet accepted and refused, with codes of steps 13 to 15 only', () => {
        if (vectors.length === 0) return;
        const seen = new Set(
            blocks.map((b) => {
                const e = b.block.expected;
                return `${b.link ? 'wallet_link_check' : 'bond_check'} ${e.outcome === 'ACCEPT' ? 'ACCEPT' : e.error_code}`;
            })
        );
        for (const required of [
            'bond_check ACCEPT',
            'bond_check E_BOND_UNVERIFIED',
            'wallet_link_check ACCEPT',
            'wallet_link_check E_BOND_UNVERIFIED',
        ]) {
            expect(seen).toContain(required);
        }
        // Steps 13 and 14 (v103, v104) run below wherever the spec carries them.
        const known = ['ACCEPT', 'E_NO_BOND', 'E_BOND_UNMET', 'E_BOND_UNVERIFIED'];
        for (const s of seen) expect(known).toContain(s.split(' ')[1]);
    });

    for (const { name, data, block, link } of blocks) {
        it(`${name} — ${link ? 'wallet_link_check' : 'bond_check'} gives ${block.expected.outcome}`, async () => {
            if (data.kind !== 'delegation' || isNegative(data)) throw new Error(`${name}: a bond block needs a delegation`);
            const r = block.resolved_attestation;
            const calls: [string, string][] = [];
            const result = await verifyBond({
                delegation: data.expected.envelope,
                policy: block.policy,
                attestation:
                    r === null
                        ? null
                        : { attestation_id: r.attestation_id, address: r.address, sats_bonded: r.sats, days_unspent: r.days },
                // The vector's verdict, for the wallet and principal it names and no other pair.
                ...(link
                    ? {
                          linkedNow: (wallet: string, principal: string) => (
                              calls.push([wallet, principal]),
                              wallet === link.wallet && principal === link.principal && link.verdict.accept === true
                          ),
                      }
                    : {}),
            });
            const e = block.expected;
            if (e.outcome === 'ACCEPT') expect(result).toMatchObject({ ok: true, address: r?.address });
            else expect(result).toMatchObject({ ok: false, code: e.error_code });
            // Asked once, about this pair, only when the attestation is not the principal's own.
            const own = r?.address === data.expected.envelope.principal.address;
            expect(calls).toEqual(link && !own ? [[link.wallet, link.principal]] : []);
        });
    }
});
