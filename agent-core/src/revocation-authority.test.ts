// SPEC §9.5 / §9.3: who may revoke a delegation, and when a revocation takes
// effect against an action. `revocation.holders` and `ots` are both outside the
// signatures they sit next to, so neither may narrow what a signed revocation
// does.
import { describe, expect, it } from 'vitest';

import {
    actionAnchorDigest,
    computeActionId,
    computeDelegationId,
    computeRevocationId,
    revocationAnchorDigest,
} from './canonical.js';
import { verifyAction, verifyActionAsOfSignedAt, verifyDelegation, verifyRevocation } from './verify.js';
import type { ActionEnvelope, ActionOts, DelegationEnvelope, RevocationEnvelope } from './types.js';

const PRINCIPAL = 'bc1qprincipal000000000000000000000000000000';
const AGENT = 'bc1qagent0000000000000000000000000000000000';
const SCOPE = 'lock:seal(recipient=bc1qalice000000000000000000000000000000000)';

function delegation(holders: unknown): DelegationEnvelope {
    const canon = {
        principal: PRINCIPAL,
        agent: AGENT,
        scopes: [SCOPE],
        bond_sats: 0,
        bond_attestation: 'none',
        issued_at: '2026-04-22T12:00:00Z',
        expires_at: '2026-04-29T12:00:00Z',
        nonce: '0123456789abcdef0123456789abcdef',
    };
    return {
        v: 1,
        kind: 'agent-delegation',
        id: computeDelegationId(canon),
        principal: { address: PRINCIPAL, alg: 'bip322' },
        agent: { address: AGENT, alg: 'bip322' },
        scopes: [SCOPE],
        bond: null,
        issued_at: canon.issued_at,
        expires_at: canon.expires_at,
        nonce: canon.nonce,
        revocation: { holders, ref: null },
        sig: { alg: 'bip322', pubkey: PRINCIPAL, value: 'AAAA' },
    } as DelegationEnvelope;
}

function revocation(d: DelegationEnvelope, signer: string, signedAt: string, ots: ActionOts | null = null): RevocationEnvelope {
    const id = computeRevocationId({ address: signer, delegation_id: d.id, reason: '', signed_at: signedAt });
    return {
        v: 1,
        kind: 'agent-revocation',
        id,
        delegation_id: d.id,
        signer: { address: signer, alg: 'bip322' },
        reason: '',
        signed_at: signedAt,
        ots,
        sig: { alg: 'bip322', pubkey: signer, value: 'AAAA' },
    };
}

function action(d: DelegationEnvelope, signedAt: string, ots: ActionOts | null = null): ActionEnvelope {
    const canon = {
        address: AGENT,
        content_hash: 'sha256:' + '00'.repeat(32),
        content_length: 0,
        content_mime: 'text/plain',
        signed_at: signedAt,
        delegation_id: d.id,
        scope_exercised: SCOPE,
    };
    return {
        v: 1,
        kind: 'agent-action',
        id: computeActionId(canon),
        content: { hash: canon.content_hash, length: 0, mime: 'text/plain', ref: null },
        signer: { address: AGENT, alg: 'bip322' },
        signed_at: signedAt,
        delegation_id: d.id,
        scope_exercised: SCOPE,
        ots,
        sig: { alg: 'bip322', pubkey: AGENT, value: 'AAAA' },
    } as ActionEnvelope;
}

function confirmed(height: number): ActionOts {
    return {
        status: 'confirmed',
        proof: 'AAAA',
        calendars: [],
        block_height: height,
        block_hash: 'ab'.repeat(32),
        upgraded_at: null,
    };
}

const AT = new Date('2026-04-23T12:00:00Z');

// Priority between an action and a revocation (SPEC §9.3) is a question about
// the action's own time, so these run as audits, as of signed_at.
describe('revocation authority always includes the principal', () => {
    for (const holders of [['agent'], [], ['principal'], undefined, 'agent']) {
        it(`principal revocation is honoured with holders=${JSON.stringify(holders)}`, async () => {
            const d = delegation(holders);
            const rev = revocation(d, PRINCIPAL, '2026-04-23T00:00:00Z');
            const rr = await verifyRevocation({ envelope: rev, delegation: d, skipSignatureVerification: true });
            expect(rr.ok).toBe(true);
            const dr = await verifyDelegation({
                envelope: d,
                revocations: [rev],
                skipSignatureVerification: true,
                now: AT,
            });
            expect(dr.ok === false && dr.code).toBe('E_REVOKED');
            // Unanchored and dated first: honoured, but placed by nothing (SPEC §9.3).
            const ar = await verifyActionAsOfSignedAt({
                action: action(d, '2026-04-23T06:00:00Z'),
                delegation: d,
                revocations: [rev],
                skipSignatureVerification: true,
            });
            expect(ar.ok === false && ar.code).toBe('E_REVOCATION_UNPLACED');
        });
    }

    // A copy of the delegation presented with holders ["principal"] has the same
    // id and signature as one with the agent listed, so it must not undo the
    // agent's own revocation (SPEC §9.5).
    for (const holders of [['principal', 'agent'], ['principal'], [], undefined]) {
        it(`the agent's revocation is honoured with holders=${JSON.stringify(holders)}`, async () => {
            const d = delegation(holders);
            const rev = revocation(d, AGENT, '2026-04-23T00:00:00Z');
            const rr = await verifyRevocation({ envelope: rev, delegation: d, skipSignatureVerification: true });
            expect(rr.ok).toBe(true);
            const dr = await verifyDelegation({
                envelope: d,
                revocations: [rev],
                skipSignatureVerification: true,
                now: AT,
            });
            expect(dr.ok === false && dr.code).toBe('E_REVOKED');
        });
    }

    it('a third party is never an authorised revoker', async () => {
        const d = delegation(['principal', 'agent']);
        const r = await verifyRevocation({
            envelope: revocation(d, 'bc1qother0000000000000000000000000000000000', '2026-04-23T00:00:00Z'),
            delegation: d,
            skipSignatureVerification: true,
        });
        expect(r.ok === false && r.code).toBe('E_REVOKER_UNAUTHORIZED');
    });
});

describe('revocation priority uses only verified anchors', () => {
    const d = delegation(['principal']);
    // Revocation signed before the action: revoked unless the action proves priority.
    const rev = revocation(d, PRINCIPAL, '2026-04-23T00:00:00Z');
    const later = '2026-04-23T06:00:00Z';

    it('an action anchor with no anchor verifier does not clear a revocation dated first', async () => {
        const r = await verifyActionAsOfSignedAt({
            action: action(d, later, confirmed(1)),
            delegation: d,
            revocations: [rev],
            skipSignatureVerification: true,
        });
        expect(r.ok === false && r.code).toBe('E_REVOCATION_UNPLACED');
    });

    it('an action anchor the verifier rejects does not clear a revocation dated first', async () => {
        const r = await verifyActionAsOfSignedAt({
            action: action(d, later, confirmed(1)),
            delegation: d,
            revocations: [rev],
            skipSignatureVerification: true,
            verifyOtsAnchor: async () => false,
        });
        expect(r.ok === false && r.code).toBe('E_REVOCATION_UNPLACED');
        const clean = await verifyActionAsOfSignedAt({
            action: action(d, later, confirmed(1)),
            delegation: d,
            revocations: [],
            skipSignatureVerification: true,
            verifyOtsAnchor: async () => false,
        });
        expect(clean.ok && clean.anchor).toEqual({
            status: 'claimed',
            blockHeight: 1,
            blockHash: 'ab'.repeat(32),
            verified: false,
        });
    });

    // The ots block is outside the signature: its block is a claim until walked.
    it('reports an unwalked anchor as claimed, and a walked one as confirmed', async () => {
        const unwalked = await verifyActionAsOfSignedAt({
            action: action(d, later, confirmed(1)),
            delegation: d,
            revocations: [],
            skipSignatureVerification: true,
        });
        expect(unwalked.ok && unwalked.anchor.status).toBe('claimed');
        const walked = await verifyActionAsOfSignedAt({
            action: action(d, later, confirmed(1)),
            delegation: d,
            revocations: [],
            skipSignatureVerification: true,
            verifyOtsAnchor: async () => true,
        });
        expect(walked.ok && walked.anchor).toEqual({
            status: 'confirmed',
            blockHeight: 1,
            blockHash: 'ab'.repeat(32),
            verified: true,
        });
    });

    it('the anchor verifier is asked about the envelope it belongs to', async () => {
        const a = action(d, later, confirmed(100));
        const revAnchored = revocation(d, PRINCIPAL, '2026-04-23T00:00:00Z', confirmed(200));
        const seen: string[] = [];
        const r = await verifyActionAsOfSignedAt({
            action: a,
            delegation: d,
            revocations: [revAnchored],
            skipSignatureVerification: true,
            verifyOtsAnchor: async (_p, _h, _b, id) => {
                seen.push(id);
                return true;
            },
        });
        // The digests of the signed envelopes, never their ids (SPEC §5.5).
        expect(seen).toEqual([actionAnchorDigest(a), revocationAnchorDigest(revAnchored)]);
        expect(seen).not.toContain(a.id);
        // Both verified: action at 100 precedes revocation at 200 (§9.3).
        expect(r.ok).toBe(true);
    });

    it("a revocation's anchor is checked against the digest of its signed fields, not a stated id", async () => {
        const a = action(d, later, confirmed(100));
        const real = revocation(d, PRINCIPAL, '2026-04-23T00:00:00Z', confirmed(50));
        const seen: string[] = [];
        await verifyActionAsOfSignedAt({
            action: a,
            delegation: d,
            revocations: [{ ...real, id: 'f'.repeat(64) }],
            skipSignatureVerification: true,
            verifyOtsAnchor: async (_p, _h, _b, id) => {
                seen.push(id);
                return true;
            },
        });
        expect(seen).toEqual([actionAnchorDigest(a), revocationAnchorDigest(real)]);
    });

    it('a verified action anchor against an unanchored revocation is judged by the two claims', async () => {
        const r = await verifyActionAsOfSignedAt({
            action: action(d, later, confirmed(1)),
            delegation: d,
            revocations: [rev],
            skipSignatureVerification: true,
            verifyOtsAnchor: async () => true,
        });
        expect(r.ok === false && r.code).toBe('E_REVOCATION_UNPLACED');
        const before = await verifyActionAsOfSignedAt({
            action: action(d, '2026-04-22T18:00:00Z', confirmed(1)),
            delegation: d,
            revocations: [rev],
            skipSignatureVerification: true,
            verifyOtsAnchor: async () => true,
        });
        expect(before.ok).toBe(true);
    });

    // The ots block is outside the revocation's signature too: a copy can carry one it never had.
    it('a revocation anchor that is only claimed does not place it before an unanchored action', async () => {
        const a = action(d, '2026-04-22T18:00:00Z');
        const claimed = revocation(d, PRINCIPAL, '2026-04-23T00:00:00Z', confirmed(1));
        for (const verifyOtsAnchor of [undefined, async () => false]) {
            const r = await verifyActionAsOfSignedAt({
                action: a,
                delegation: d,
                revocations: [claimed],
                skipSignatureVerification: true,
                ...(verifyOtsAnchor ? { verifyOtsAnchor } : {}),
            });
            expect(r.ok).toBe(true);
        }
        // Verified, it does: the action cannot prove priority (§9.3).
        const walked = await verifyActionAsOfSignedAt({
            action: a,
            delegation: d,
            revocations: [claimed],
            skipSignatureVerification: true,
            verifyOtsAnchor: async () => true,
        });
        expect(walked.ok === false && walked.code).toBe('E_REVOKED');
        // A live check after the revocation's signed time refuses either way.
        const live = await verifyAction({
            action: a,
            delegation: d,
            revocations: [claimed],
            skipSignatureVerification: true,
            now: AT,
        });
        expect(live.ok === false && live.code).toBe('E_REVOKED');
    });

    it('a revocation anchor that does not verify cannot move the revocation later', async () => {
        const revFarFuture = revocation(d, PRINCIPAL, '2026-04-23T00:00:00Z', confirmed(10_000_000));
        const a = action(d, later, confirmed(100));
        const r = await verifyActionAsOfSignedAt({
            action: a,
            delegation: d,
            revocations: [revFarFuture],
            skipSignatureVerification: true,
            verifyOtsAnchor: async (_p, _h, _b, digest) => digest === actionAnchorDigest(a),
        });
        // Unanchored and dated first: left unplaced, never cleared by its claimed block.
        expect(r.ok === false && r.code).toBe('E_REVOCATION_UNPLACED');
    });

    it('both anchors verified: the later block does not revoke the earlier action', async () => {
        const a = action(d, later, confirmed(300));
        const revAt = (h: number) => revocation(d, PRINCIPAL, '2026-04-23T00:00:00Z', confirmed(h));
        const verifyOtsAnchor = async () => true;
        const earlierRev = await verifyActionAsOfSignedAt({
            action: a,
            delegation: d,
            revocations: [revAt(300)],
            skipSignatureVerification: true,
            verifyOtsAnchor,
        });
        expect(earlierRev.ok === false && earlierRev.code).toBe('E_REVOKED');
        const laterRev = await verifyActionAsOfSignedAt({
            action: a,
            delegation: d,
            revocations: [revAt(301)],
            skipSignatureVerification: true,
            verifyOtsAnchor,
        });
        expect(laterRev.ok).toBe(true);
    });
});
