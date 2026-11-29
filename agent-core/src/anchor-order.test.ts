// SPEC §5.6 and §9.3 (2.0): an anchor covers the signed envelope, and an
// audit orders an action against a revocation by the table, never by a
// revocation's own date alone.
import { describe, expect, it } from 'vitest';

import {
    actionAnchorDigest,
    actionAnchorMessage,
    actionCanonicalMessage,
    computeActionId,
    computeDelegationId,
    computeRevocationId,
    revocationAnchorDigest,
} from './canonical.js';
import { verifyAction, verifyActionAsOfSignedAt } from './verify.js';
import type { ActionEnvelope, ActionOts, DelegationEnvelope, RevocationEnvelope } from './types.js';

const PRINCIPAL = 'bc1qprincipal000000000000000000000000000000';
const AGENT = 'bc1qagent0000000000000000000000000000000000';
const SCOPE = 'lock:seal(recipient=bc1qalice000000000000000000000000000000000)';
// 65 bytes, as a BIP-137 signature is: every base64 text of it decodes to these.
const SIG_BYTES = Uint8Array.from({ length: 65 }, (_, i) => (i * 37 + 11) & 0xff);
const SIG = btoa(String.fromCharCode(...SIG_BYTES));

function delegation(): DelegationEnvelope {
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
        revocation: { holders: ['principal'], ref: null },
        sig: { alg: 'bip322', pubkey: PRINCIPAL, value: SIG },
    } as DelegationEnvelope;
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

function revocation(d: DelegationEnvelope, signedAt: string, ots: ActionOts | null = null, sig = SIG): RevocationEnvelope {
    const id = computeRevocationId({ address: PRINCIPAL, delegation_id: d.id, reason: '', signed_at: signedAt });
    return {
        v: 1,
        kind: 'agent-revocation',
        id,
        delegation_id: d.id,
        signer: { address: PRINCIPAL, alg: 'bip322' },
        reason: '',
        signed_at: signedAt,
        ots,
        sig: { alg: 'bip322', pubkey: PRINCIPAL, value: sig },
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
        sig: { alg: 'bip322', pubkey: AGENT, value: SIG },
    } as ActionEnvelope;
}

const d = delegation();
const A_AT = '2026-04-24T11:00:00Z';
const BEFORE = '2026-04-24T10:00:00Z';
const AFTER = '2026-04-24T12:00:00Z';

/** An anchor verifier that accepts a proof only over the anchor_digest of the envelopes given. */
function anchorsOver(...envs: (ActionEnvelope | RevocationEnvelope)[]) {
    const digests = new Set(
        envs.map((e) =>
            e.kind === 'agent-action'
                ? actionAnchorDigest(e as ActionEnvelope)
                : revocationAnchorDigest(e as RevocationEnvelope)
        )
    );
    return async (_p: string, _h: number, _b: string, digest: string) => digests.has(digest);
}

async function audit(a: ActionEnvelope, revs: RevocationEnvelope[], verifyOtsAnchor = anchorsOver()) {
    const r = await verifyActionAsOfSignedAt({
        action: a,
        delegation: d,
        revocations: revs,
        skipSignatureVerification: true,
        verifyOtsAnchor,
    });
    return r.ok ? 'ok' : r.code;
}

describe('anchor_digest (SPEC §5.6)', () => {
    const a = action(d, A_AT);

    it('is the SHA-256 of the canonical message, an LF and a sig line, and is no id', () => {
        const canonical = actionCanonicalMessage({
            address: AGENT,
            content_hash: a.content.hash,
            content_length: 0,
            content_mime: 'text/plain',
            signed_at: A_AT,
            delegation_id: d.id,
            scope_exercised: SCOPE,
        });
        expect(actionAnchorMessage(a)).toBe(`${canonical}\nsig: ${SIG}`);
        expect(actionAnchorDigest(a)).toMatch(/^[0-9a-f]{64}$/);
        expect(actionAnchorDigest(a)).not.toBe(a.id);
    });

    it('gives every text of one signature the same digest', () => {
        const urlSafe = SIG.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        const wrapped = SIG.replace(/(.{20})/g, '$1\n');
        for (const value of [urlSafe, wrapped, `smp${SIG}`]) {
            expect(value).not.toBe(SIG);
            expect(actionAnchorDigest({ ...a, sig: { ...a.sig, value } })).toBe(actionAnchorDigest(a));
        }
    });

    it('differs when the signature bytes differ, and has none when the signature does not decode', () => {
        const other = btoa(String.fromCharCode(...SIG_BYTES.map((b, i) => (i === 64 ? b ^ 1 : b))));
        expect(actionAnchorDigest({ ...a, sig: { ...a.sig, value: other } })).not.toBe(actionAnchorDigest(a));
        for (const value of [`ful${SIG}`, `pof${SIG}`, 42 as unknown as string]) {
            expect(actionAnchorDigest({ ...a, sig: { ...a.sig, value } })).toBeNull();
        }
    });

    it('is read from the signed fields, not the stated id', () => {
        const r = revocation(d, BEFORE);
        expect(revocationAnchorDigest({ ...r, id: 'f'.repeat(64) })).toBe(revocationAnchorDigest(r));
    });

    it('reads a missing or null reason as the empty reason it was signed over (SPEC 9.1)', () => {
        const r = revocation(d, BEFORE);
        const signed = revocationAnchorDigest(r);
        expect(signed).not.toBeNull();
        const { reason: _reason, ...missing } = r;
        expect(revocationAnchorDigest(missing as RevocationEnvelope)).toBe(signed);
        expect(revocationAnchorDigest({ ...r, reason: null as unknown as string })).toBe(signed);
        expect(revocationAnchorDigest({ ...r, reason: 'key lost' })).not.toBe(signed);
    });
});

describe('the audit order (SPEC §9.3)', () => {
    it('both anchored: a revocation in the action\'s block or earlier revokes it, a later one does not', async () => {
        const a = action(d, A_AT, confirmed(300));
        for (const [h, want] of [[299, 'E_REVOKED'], [300, 'E_REVOKED'], [301, 'ok']] as const) {
            const r = revocation(d, BEFORE, confirmed(h));
            expect(await audit(a, [r], anchorsOver(a, r))).toBe(want);
        }
    });

    it('an anchored revocation revokes an action with no anchor, whatever the dates', async () => {
        const a = action(d, A_AT);
        const r = revocation(d, AFTER, confirmed(300));
        expect(await audit(a, [r], anchorsOver(r))).toBe('E_REVOKED');
    });

    it('an unanchored revocation never revokes; dated at or before the action it is unplaced', async () => {
        for (const actOts of [null, confirmed(300)]) {
            const a = action(d, A_AT, actOts);
            const verify = anchorsOver(a);
            expect(await audit(a, [revocation(d, BEFORE)], verify)).toBe('E_REVOCATION_UNPLACED');
            expect(await audit(a, [revocation(d, A_AT)], verify)).toBe('E_REVOCATION_UNPLACED');
            expect(await audit(a, [revocation(d, AFTER)], verify)).toBe('ok');
        }
    });

    it('a proof over an id anchors nothing', async () => {
        const a = action(d, A_AT, confirmed(300));
        const r = revocation(d, AFTER, confirmed(100));
        const overIds = async (_p: string, _h: number, _b: string, key: string) => key === a.id || key === r.id;
        // Over digests the revocation's block 100 would revoke; over ids neither is anchored.
        expect(await audit(a, [r], anchorsOver(a, r))).toBe('E_REVOKED');
        expect(await audit(a, [r], overIds)).toBe('ok');
    });

    it('copies of one revocation are one revocation, at its lowest verified anchor', async () => {
        const a = action(d, A_AT, confirmed(300));
        const anchored = revocation(d, BEFORE, confirmed(400));
        const bare = revocation(d, BEFORE);
        expect(bare.id).toBe(anchored.id);
        // The anchored copy places it after the action; the unanchored copy changes nothing.
        expect(await audit(a, [bare, anchored], anchorsOver(a, anchored))).toBe('ok');
        expect(await audit(a, [anchored, bare], anchorsOver(a, anchored))).toBe('ok');
        // A copy anchored at or before the action revokes it, whichever comes first.
        const early = revocation(d, BEFORE, confirmed(250));
        expect(await audit(a, [anchored, early], anchorsOver(a, anchored, early))).toBe('E_REVOKED');
    });

    it('copies of one action: the lowest anchor gives the verdict, an ok, else unplaced over revoked', async () => {
        const anchored = action(d, A_AT, confirmed(300));
        const bare = action(d, A_AT);
        expect(bare.id).toBe(anchored.id);
        const late = revocation(d, AFTER, confirmed(400));
        const unplaced = revocation(d, BEFORE);
        const verify = anchorsOver(anchored, late);
        // Block 400 is after the anchored copy and revokes the bare one.
        expect(await audit(anchored, [late], verify)).toBe('ok');
        expect(await audit(bare, [late], verify)).toBe('E_REVOKED');
        expect(await audit(anchored, [late, unplaced], verify)).toBe('E_REVOCATION_UNPLACED');
        expect(await audit(bare, [late, unplaced], verify)).toBe('E_REVOKED');
    });

    it('a copy whose anchor is only claimed does not count', async () => {
        const a = action(d, A_AT, confirmed(300));
        const claimed = revocation(d, BEFORE, confirmed(100));
        expect(await audit(a, [claimed], anchorsOver(a))).toBe('E_REVOCATION_UNPLACED');
    });

    it('over several revocations any E_REVOKED wins, else any unplaced', async () => {
        const a = action(d, A_AT, confirmed(300));
        const unplaced = revocation(d, BEFORE);
        const revoking = revocation(d, AFTER, confirmed(200));
        const none = revocation(d, '2026-04-24T13:00:00Z', confirmed(500));
        const verify = anchorsOver(a, revoking, none);
        expect(await audit(a, [unplaced, revoking], verify)).toBe('E_REVOKED');
        expect(await audit(a, [revoking, unplaced], verify)).toBe('E_REVOKED');
        expect(await audit(a, [none, unplaced], verify)).toBe('E_REVOCATION_UNPLACED');
        expect(await audit(a, [none], verify)).toBe('ok');
    });

    it('an unplaced revocation does not hide another refusal', async () => {
        const a = action(d, A_AT);
        const r = await verifyActionAsOfSignedAt({
            action: a,
            delegation: d,
            revocations: [revocation(d, BEFORE)],
            skipSignatureVerification: true,
            content: new Uint8Array([1]),
        });
        expect(r.ok === false && r.code).toBe('E_BAD_ACTION_STAMP');
    });

    it('reports the anchor block the signature existed by, and never fixes signed_at', async () => {
        const a = action(d, A_AT, confirmed(300));
        const r = await verifyActionAsOfSignedAt({
            action: a,
            delegation: d,
            revocations: [],
            skipSignatureVerification: true,
            verifyOtsAnchor: anchorsOver(a),
        });
        expect(r.ok && r.asOf).toEqual({ basis: 'signed_at', signedAt: A_AT, anchor: { height: 300 } });
    });
});

describe('live verification is unchanged', () => {
    const NOW = new Date('2026-04-24T11:00:30Z');
    async function live(a: ActionEnvelope, revs: RevocationEnvelope[], verifyOtsAnchor = anchorsOver()) {
        const r = await verifyAction({
            action: a,
            delegation: d,
            revocations: revs,
            skipSignatureVerification: true,
            verifyOtsAnchor,
            now: NOW,
        });
        return r.ok ? 'ok' : r.code;
    }

    it('a revocation in effect at now refuses, anchored or not, never unplaced', async () => {
        const a = action(d, A_AT);
        expect(await live(a, [revocation(d, BEFORE)])).toBe('E_REVOKED');
        expect(await live(a, [revocation(d, '2026-04-24T11:00:10Z')])).toBe('E_REVOKED');
    });

    it('a revocation whose anchor verified refuses even when its signed_at claims a time after now', async () => {
        const a = action(d, A_AT, confirmed(300));
        const r = revocation(d, '2026-04-30T00:00:00Z', confirmed(900));
        expect(await live(a, [r], anchorsOver(a, r))).toBe('E_REVOKED');
        // Unanchored and dated after now and after the action, it is not yet in effect.
        expect(await live(a, [revocation(d, '2026-04-30T00:00:00Z')], anchorsOver(a))).toBe('ok');
    });
});
