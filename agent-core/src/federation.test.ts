// Conformance: OC Agent v1.2 federation-principal vectors (FEDERATION.md §9),
// loaded from oc-agent-protocol/test-vectors/ v18–v26.

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
    computeFederationDescriptorId,
    federationDescriptorCanonicalMessage,
    verifyFederationDelegation,
    verifyFederationRevocation,
    type FederationDelegationEnvelope,
    type FederationRevocationEnvelope,
} from './federation.js';
import { computeDelegationId, computeRevocationId } from './canonical.js';
import { verifyDelegation } from './verify.js';
import type { DelegationEnvelope, KeyHolderVerdict } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const VECTORS_DIR =
    process.env.OC_AGENT_VECTORS_DIR ??
    resolve(__dirname, '..', '..', '..', 'oc-agent-protocol', 'test-vectors');

async function load(name: string): Promise<any> {
    return JSON.parse(await readFile(resolve(VECTORS_DIR, name), 'utf8'));
}

const opts = {
    skipSignatureVerification: true,
    skipTemporalCheck: true,
    skipRevocationCheck: true,
} as const;

// FEDERATION.md + its v18–v26 vectors live on the oc-agent-protocol
// `spec/federation-v1.2` DRAFT branch (not yet merged to main). When the spec
// checkout doesn't have them (e.g. CI clones spec main), skip these conformance
// tests rather than failing — the implementation is still type-checked + built.
const HAVE_FED_VECTORS = existsSync(resolve(VECTORS_DIR, 'v18-federation-descriptor-3of5.json'));
const d = HAVE_FED_VECTORS ? describe : describe.skip;

if (!HAVE_FED_VECTORS) {
    describe('federation conformance', () => {
        it.skip('skipped — federation vectors absent (draft spec branch not present)', () => {});
    });
}

d('federation descriptor (v18)', () => {
    it('canonical message + descriptor_id reconstruct byte-identical', async () => {
        const v = await load('v18-federation-descriptor-3of5.json');
        const descriptor = {
            v: 1 as const,
            kind: 'agent-federation' as const,
            threshold: v.inputs.threshold,
            guardians: v.inputs.guardians,
        };
        expect(federationDescriptorCanonicalMessage(descriptor)).toBe(
            v.expected.canonical_message
        );
        expect(computeFederationDescriptorId(descriptor)).toBe(v.expected.descriptor_id);
    });
});

d('federation delegation vectors (v19–v24, v26)', () => {
    const cases: Array<[string, 'valid' | 'invalid']> = [
        ['v19-federation-delegation-3of5-valid.json', 'valid'],
        ['v20-federation-delegation-2of5-below-threshold.json', 'invalid'],
        ['v21-federation-delegation-duplicate-guardian.json', 'invalid'],
        ['v22-federation-delegation-unknown-guardian.json', 'invalid'],
        ['v23-federation-delegation-descriptor-id-mismatch.json', 'invalid'],
        ['v24-federation-delegation-threshold-mismatch.json', 'invalid'],
        ['v26-federation-singleaddress-baseline-unchanged.json', 'valid'],
    ];

    for (const [file, verdict] of cases) {
        it(`${file} → verifier returns ${verdict}`, async () => {
            const v = await load(file);
            const env = v.expected.envelope;
            const result =
                env.principal?.alg === 'federation'
                    ? await verifyFederationDelegation({
                          envelope: env as FederationDelegationEnvelope,
                          ...opts,
                      })
                    : await verifyDelegation({
                    skipRevocationCheck: true,
                          envelope: env as DelegationEnvelope,
                          skipSignatureVerification: true,
                          skipTemporalCheck: true,
                      });
            expect(result.ok).toBe(verdict === 'valid');
            if (verdict === 'valid' && result.ok) {
                expect(result.id).toBe(env.id);
            }
            // A refusal carries the vector's own code: the spec names it, so a caller can match on it.
            if (!result.ok) expect(result.code).toBe(v.expected.error_code);
        });
    }
});

// v100-v102 (2.1.0): FEDERATION.md §3.3 step 9 judges each guardian's signature under OC Attest KEY-HOLDER.md §8.
const keyHolderVectors = HAVE_FED_VECTORS
    ? (await readdir(VECTORS_DIR)).filter((f) => /^v1\d\d-key-holder-federation-.*\.json$/.test(f)).sort()
    : [];

d('federation key-holder vectors (FEDERATION.md §3.3 step 9)', () => {
    it('cover a refusal, an earlier step that fails first, and an unread guardian', () => {
        expect(keyHolderVectors).toHaveLength(3);
    });

    for (const file of keyHolderVectors) {
        it(`${file}`, async () => {
            const v = await load(file);
            const kc = v.key_holder_check;
            const env = v.expected.envelope as FederationDelegationEnvelope;
            expect(kc.guardians.map((g: { address: string }) => g.address)).toEqual(env.sig.signatures.map((s) => s.guardian_address));
            expect(`${kc.threshold}`).toBe(env.principal.descriptor.threshold.split('-of-')[0]);
            const verdicts = new Map(kc.guardians.map((g: { address: string; verdict: unknown }) => [g.address, g.verdict]));
            const calls: [string, unknown][] = [];
            const keyHolder = async (address: string, evidence: object) => {
                calls.push([address, evidence]);
                return (verdicts.get(address) ?? { accept: false, reason: 'not the vector' }) as KeyHolderVerdict;
            };
            const judged = await verifyFederationDelegation({ envelope: env, ...opts, keyHolder });
            const unjudged = await verifyFederationDelegation({ envelope: env, ...opts });
            if (kc.expected.outcome === 'UNCHECKED') {
                expect(judged).toMatchObject({ ok: true, keyHolder: { status: 'unread' } });
            } else if (kc.expected.error_code === 'E_KEY_HOLDER_REFUSED') {
                expect(unjudged.ok).toBe(true);
                expect(judged).toMatchObject({ ok: false, code: 'E_KEY_HOLDER_REFUSED' });
            } else {
                // An earlier step fails first, and its code stands: no guardian is judged.
                expect(unjudged.ok).toBe(false);
                expect(judged).toEqual(unjudged);
                expect(calls).toEqual([]);
                return;
            }
            expect(calls).toEqual(kc.guardians.map((g: { address: string; evidence: unknown }) => [g.address, g.evidence]));
        });
    }
});

// v100-v102 arrive with oc-agent-protocol 2.1.0 (FEDERATION.md §3.3 step 9).
const dKeyHolder = existsSync(resolve(VECTORS_DIR, 'v100-key-holder-federation-refused.json')) ? describe : describe.skip;

dKeyHolder('federation key-holder vectors (FEDERATION.md §3.3 step 9, v100-v102)', () => {
    const files = [
        'v100-key-holder-federation-refused.json',
        'v101-key-holder-federation-earlier-code.json',
        'v102-key-holder-federation-unread.json',
    ];
    for (const file of files) {
        it(`${file} gives the vector's outcome and code, judging each guardian with no evidence`, async () => {
            const v = await load(file);
            const kc = v.key_holder_check;
            const verdicts = new Map<string, KeyHolderVerdict>(kc.guardians.map((g: { address: string; verdict: KeyHolderVerdict }) => [g.address, g.verdict]));
            const calls: [string, object][] = [];
            const keyHolder = async (address: string, evidence: object): Promise<KeyHolderVerdict> => {
                calls.push([address, evidence]);
                return verdicts.get(address) ?? { accept: false, reason: 'not the vector' };
            };
            const r = await verifyFederationDelegation({ envelope: v.expected.envelope, ...opts, keyHolder });
            const want = kc.expected;
            if (want.outcome === 'REJECT') expect(r).toMatchObject({ ok: false, code: want.error_code });
            else expect(r).toMatchObject({ ok: true, keyHolder: { status: want.outcome === 'UNCHECKED' ? 'unread' : 'accepted' } });
            // Step 9 runs once steps 1-8 pass: a delegation that fails earlier keeps that code and judges no one.
            expect(calls).toEqual(file === files[1] ? [] : kc.guardians.map((g: { address: string }) => [g.address, {}]));
        });
    }
});

// v39 arrives with oc-agent-protocol 1.9.0, which lands after this release.
const dV39 = existsSync(resolve(VECTORS_DIR, 'v39-federation-revocation-extra-bad-entries.json')) ? describe : describe.skip;

dV39('federation revocation with extra bad entries (v39)', () => {
    // The vector's harness: every signature value verifies except "BAD".
    const verifyBip322 = async (_m: string, sig: string) => sig !== 'BAD';
    it('M valid signatures from distinct guardians revoke, whatever sits beside them', async () => {
        const v = await load('v39-federation-revocation-extra-bad-entries.json');
        const dv = await load('v19-federation-delegation-3of5-valid.json');
        const rev = v.expected.envelope as FederationRevocationEnvelope;
        const del = dv.expected.envelope as FederationDelegationEnvelope;
        expect((await verifyFederationRevocation({ envelope: rev, delegation: del, verifyBip322 })).ok).toBe(true);
        const r = await verifyFederationDelegation({
            envelope: del,
            revocations: [rev],
            verifyBip322,
            skipTemporalCheck: true,
        });
        expect(r.ok ? 'ok' : r.code).toBe(v.expected.delegation_outcome);
    });
});

d('federation revocation (v25)', () => {
    it('3-of-5 threshold met → valid', async () => {
        const v = await load('v25-federation-revocation-3of5-valid.json');
        const dv = await load('v19-federation-delegation-3of5-valid.json');
        const result = await verifyFederationRevocation({
            envelope: v.expected.envelope as FederationRevocationEnvelope,
            delegation: dv.expected.envelope as FederationDelegationEnvelope,
            skipSignatureVerification: true,
        });
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.id).toBe(v.expected.envelope.id);
    });

    it('short of M guardian signatures that count → E_FEDERATION_BELOW_THRESHOLD, as a delegation', async () => {
        const v = await load('v25-federation-revocation-3of5-valid.json');
        const dv = await load('v19-federation-delegation-3of5-valid.json');
        const rev = v.expected.envelope as FederationRevocationEnvelope;
        // Two of the three, then the three with one under an address outside the guardian set: two count either way.
        const two = rev.sig.signatures.slice(0, 2);
        for (const signatures of [two, [...two, { ...rev.sig.signatures[2]!, guardian_address: 'bc1qnotaguardian00000000000000000000000000' }]]) {
            const result = await verifyFederationRevocation({
                envelope: { ...rev, sig: { ...rev.sig, signatures } },
                delegation: dv.expected.envelope as FederationDelegationEnvelope,
                skipSignatureVerification: true,
            });
            expect(result.ok === false && result.code).toBe('E_FEDERATION_BELOW_THRESHOLD');
        }
    });

    it('is bound to the delegation it revokes and to that delegation\'s federation', async () => {
        const v = await load('v25-federation-revocation-3of5-valid.json');
        const dv = await load('v19-federation-delegation-3of5-valid.json');
        const rev = v.expected.envelope as FederationRevocationEnvelope;
        const del = dv.expected.envelope as FederationDelegationEnvelope;
        const otherDelegation = await verifyFederationRevocation({
            envelope: rev,
            delegation: { ...del, id: 'f'.repeat(64) },
            skipSignatureVerification: true,
        });
        expect(otherDelegation.ok === false && otherDelegation.code).toBe('E_DELEGATION_MISMATCH');
        const otherFederation = await verifyFederationRevocation({
            envelope: rev,
            delegation: { ...del, principal: { ...del.principal, descriptor_id: 'e'.repeat(64) } },
            skipSignatureVerification: true,
        });
        expect(otherFederation.ok === false && otherFederation.code).toBe('E_REVOKER_UNAUTHORIZED');
        const missing = await verifyFederationRevocation({
            envelope: rev,
            skipSignatureVerification: true,
        } as Parameters<typeof verifyFederationRevocation>[0]);
        expect(missing.ok).toBe(false);
    });
});

d('federation reject reasons (each invalid case fails for its named reason)', () => {
    it('below threshold → E_FEDERATION_BELOW_THRESHOLD', async () => {
        const v = await load('v20-federation-delegation-2of5-below-threshold.json');
        const r = await verifyFederationDelegation({ envelope: v.expected.envelope, ...opts });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe('E_FEDERATION_BELOW_THRESHOLD');
    });
    it('duplicate guardian → E_FEDERATION_DUPLICATE_GUARDIAN', async () => {
        const v = await load('v21-federation-delegation-duplicate-guardian.json');
        const r = await verifyFederationDelegation({ envelope: v.expected.envelope, ...opts });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe('E_FEDERATION_DUPLICATE_GUARDIAN');
    });
    it('unknown guardian → E_FEDERATION_UNKNOWN_GUARDIAN', async () => {
        const v = await load('v22-federation-delegation-unknown-guardian.json');
        const r = await verifyFederationDelegation({ envelope: v.expected.envelope, ...opts });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe('E_FEDERATION_UNKNOWN_GUARDIAN');
    });
    it('descriptor_id mismatch → E_FEDERATION_DESCRIPTOR_MISMATCH', async () => {
        const v = await load('v23-federation-delegation-descriptor-id-mismatch.json');
        const r = await verifyFederationDelegation({ envelope: v.expected.envelope, ...opts });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe('E_FEDERATION_DESCRIPTOR_MISMATCH');
    });
    it('threshold mismatch → E_FEDERATION_THRESHOLD_MISMATCH', async () => {
        const v = await load('v24-federation-delegation-threshold-mismatch.json');
        const r = await verifyFederationDelegation({ envelope: v.expected.envelope, ...opts });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe('E_FEDERATION_THRESHOLD_MISMATCH');
    });
    it('366-day window → E_MALFORMED (FEDERATION.md §5 bounds it as SPEC §4.4 does)', async () => {
        const v = await load('v19-federation-delegation-3of5-valid.json');
        const env = { ...v.expected.envelope } as FederationDelegationEnvelope;
        env.expires_at = new Date(Date.parse(env.issued_at) + 366 * 86_400_000)
            .toISOString()
            .replace(/\.\d{3}Z$/, 'Z');
        // Honest id for the longer window, so the window is the only fault.
        env.id = computeDelegationId({
            principal: `federation:${env.principal.descriptor_id}`,
            agent: env.agent.address,
            scopes: env.scopes,
            bond_sats: env.bond?.sats ?? 0,
            bond_attestation: env.bond?.attestation_id ?? 'none',
            issued_at: env.issued_at,
            expires_at: env.expires_at,
            nonce: env.nonce,
        });
        const r = await verifyFederationDelegation({ envelope: env, ...opts });
        expect(r).toMatchObject({ ok: false, code: 'E_MALFORMED' });
    });
});

// FEDERATION.md §4 / SECURITY §5 item 7: a revoked federation delegation must
// not verify, and skipping the revocation check has to be stated.
d('federation delegation revocation check', () => {
    const base = { skipSignatureVerification: true, skipTemporalCheck: true } as const;

    it('fails closed when given neither revocations nor an explicit skip', async () => {
        const dv = await load('v19-federation-delegation-3of5-valid.json');
        const r = await verifyFederationDelegation({ envelope: dv.expected.envelope, ...base });
        expect(r.ok).toBe(false);
        expect(r.ok === false && r.message).toMatch(/requires `revocations`/);
        expect(r.ok === false && r.message).toMatch(/"#t": \[delegation id\]/);
        expect(r.ok === false && r.message).not.toMatch(/#delegation/);
    });

    it('verifies with an empty revocation list', async () => {
        const dv = await load('v19-federation-delegation-3of5-valid.json');
        const r = await verifyFederationDelegation({
            envelope: dv.expected.envelope,
            revocations: [],
            ...base,
        });
        expect(r.ok).toBe(true);
    });

    it('refuses a delegation its federation revoked (v25)', async () => {
        const dv = await load('v19-federation-delegation-3of5-valid.json');
        const rv = await load('v25-federation-revocation-3of5-valid.json');
        const r = await verifyFederationDelegation({
            envelope: dv.expected.envelope,
            revocations: [rv.expected.envelope],
            ...base,
        });
        expect(r.ok === false && r.code).toBe('E_REVOKED');
    });

    function agentRevocation(del: FederationDelegationEnvelope) {
        const canon = {
            address: del.agent.address,
            delegation_id: del.id,
            reason: 'agent retired',
            signed_at: '2026-06-01T00:00:00Z',
        };
        return {
            v: 1 as const,
            kind: 'agent-revocation' as const,
            id: computeRevocationId(canon),
            delegation_id: del.id,
            signer: { address: del.agent.address, alg: 'bip322' as const },
            reason: canon.reason,
            signed_at: canon.signed_at,
            ots: null,
            sig: { alg: 'bip322' as const, pubkey: del.agent.address, value: 'AAAA' },
        };
    }

    it('honours the agent’s own revocation whatever holders says', async () => {
        const dv = await load('v19-federation-delegation-3of5-valid.json');
        const del = dv.expected.envelope as FederationDelegationEnvelope;
        const principalOnly = { ...del, revocation: { holders: ['principal' as const], ref: null } };
        const withAgent = {
            ...del,
            revocation: { holders: ['principal' as const, 'agent' as const], ref: null },
        };
        const revokedToo = await verifyFederationDelegation({
            envelope: principalOnly,
            revocations: [agentRevocation(principalOnly)],
            ...base,
        });
        expect(revokedToo.ok === false && revokedToo.code).toBe('E_REVOKED');
        const revoked = await verifyFederationDelegation({
            envelope: withAgent,
            revocations: [agentRevocation(withAgent)],
            ...base,
        });
        expect(revoked.ok === false && revoked.code).toBe('E_REVOKED');
    });

    it('ignores a revocation from another federation', async () => {
        const dv = await load('v19-federation-delegation-3of5-valid.json');
        const rv = await load('v25-federation-revocation-3of5-valid.json');
        const forged = {
            ...rv.expected.envelope,
            signer: { ...rv.expected.envelope.signer, descriptor_id: 'e'.repeat(64) },
        };
        const r = await verifyFederationDelegation({
            envelope: dv.expected.envelope,
            revocations: [forged],
            ...base,
        });
        expect(r.ok).toBe(true);
    });
});
