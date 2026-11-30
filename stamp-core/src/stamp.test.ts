import { describe, expect, it } from 'vitest';

import { canonicalMessage, computeEnvelopeId } from './canonical.js';
import { StampError, hashContent, stamp, verify } from './stamp.js';
import type { KeyHolderJudge, StampEnvelope } from './types.js';

const FIXED_ADDRESS = 'bc1qtest00000000000000000000000000000000000';
const FIXED_SIG = 'ZmFrZS1zaWduYXR1cmU=';
const FIXED_DATE = new Date('2026-04-24T18:30:00Z');

function fakeSigner(captures: { msg?: string } = {}) {
    return {
        address: FIXED_ADDRESS,
        signMessage: async (m: string) => {
            captures.msg = m;
            return FIXED_SIG;
        },
    };
}

describe('stamp()', () => {
    it('hashes raw content bytes and produces a well-formed envelope', async () => {
        const content = new TextEncoder().encode('hello stamp');
        const captured: { msg?: string } = {};
        const env = await stamp({
            content,
            mime: 'text/plain',
            signer: fakeSigner(captured),
            signedAt: FIXED_DATE,
        });

        expect(env.v).toBe(1);
        expect(env.kind).toBe('stamp');
        expect(env.content.length).toBe(content.byteLength);
        expect(env.content.mime).toBe('text/plain');
        expect(env.content.hash.startsWith('sha256:')).toBe(true);
        expect(env.content.hash).toHaveLength('sha256:'.length + 64);
        expect(env.signer.address).toBe(FIXED_ADDRESS);
        expect(env.signed_at).toBe('2026-04-24T18:30:00Z');
        expect(env.ots).toBeNull();
        expect(env.stake).toBeNull();
        expect(env.sig.value).toBe(FIXED_SIG);

        // The signer was called with the envelope id (hex). That's the whole
        // ceremony — if the signer captures anything else, we have a spec bug.
        expect(captured.msg).toBe(env.id);
    });

    it('accepts pre-computed {hash, length}', async () => {
        const env = await stamp({
            content: {
                hash: 'sha256:' + '1'.repeat(64),
                length: 42,
            },
            mime: 'text/plain',
            signer: fakeSigner(),
            signedAt: FIXED_DATE,
        });
        expect(env.content.hash).toBe('sha256:' + '1'.repeat(64));
        expect(env.content.length).toBe(42);
    });

    it('rejects pre-computed hash with wrong prefix', async () => {
        await expect(
            stamp({
                content: { hash: 'md5:xxx', length: 1 },
                mime: 'text/plain',
                signer: fakeSigner(),
                signedAt: FIXED_DATE,
            })
        ).rejects.toBeInstanceOf(StampError);
    });

    it('computed id matches computeEnvelopeId() over the same canonical message', async () => {
        const env = await stamp({
            content: { hash: 'sha256:' + '2'.repeat(64), length: 1024 },
            mime: 'application/json',
            signer: fakeSigner(),
            signedAt: FIXED_DATE,
        });
        const expected = computeEnvelopeId({
            address: FIXED_ADDRESS,
            content_hash: env.content.hash,
            content_length: 1024,
            content_mime: 'application/json',
            signed_at: '2026-04-24T18:30:00Z',
        });
        expect(env.id).toBe(expected);
    });

    it('embeds optional stake and ref', async () => {
        const env = await stamp({
            content: { hash: 'sha256:' + '3'.repeat(64), length: 100 },
            mime: 'text/plain',
            signer: fakeSigner(),
            signedAt: FIXED_DATE,
            ref: 'ipfs://bafyxxxx',
            stake: { attestation_id: 'a'.repeat(64), sats_bonded: 500000, days_unspent: 180 },
        });
        expect(env.content.ref).toBe('ipfs://bafyxxxx');
        expect(env.stake).toEqual({ attestation_id: 'a'.repeat(64), sats_bonded: 500000, days_unspent: 180 });
    });
});

describe('verify()', () => {
    async function freshEnv(overrides: Partial<StampEnvelope> = {}): Promise<StampEnvelope> {
        const base = await stamp({
            content: new TextEncoder().encode('hi'),
            mime: 'text/plain',
            signer: fakeSigner(),
            signedAt: FIXED_DATE,
        });
        return { ...base, ...overrides };
    }

    it('accepts a well-formed envelope with skipSignatureVerification', async () => {
        const env = await freshEnv();
        const r = await verify({ envelope: env, skipSignatureVerification: true });
        expect(r.ok).toBe(true);
        if (r.ok) {
            expect(r.anchor.status).toBe('none');
            expect(r.id).toBe(env.id);
        }
    });

    it('rejects a tampered content.hash with E_BAD_ID', async () => {
        const env = await freshEnv();
        const tampered = { ...env, content: { ...env.content, hash: 'sha256:' + '9'.repeat(64) } };
        const r = await verify({ envelope: tampered, skipSignatureVerification: true });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe('E_BAD_ID');
    });

    it('rejects an unknown version', async () => {
        const env = await freshEnv();
        const bad = { ...env, v: 99 as unknown as 1 };
        const r = await verify({ envelope: bad, skipSignatureVerification: true });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe('E_UNSUPPORTED_VERSION');
    });

    it('rejects when signer.address !== sig.pubkey', async () => {
        const env = await freshEnv();
        const bad = { ...env, sig: { ...env.sig, pubkey: 'bc1qimposter00000000000000000000000000000' } };
        const r = await verify({ envelope: bad, skipSignatureVerification: true });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe('E_MALFORMED');
    });

    it('checks content bytes when supplied', async () => {
        const bytes = new TextEncoder().encode('hi');
        const env = await stamp({
            content: bytes,
            mime: 'text/plain',
            signer: fakeSigner(),
            signedAt: FIXED_DATE,
        });
        const good = await verify({ envelope: env, content: bytes, skipSignatureVerification: true });
        expect(good.ok).toBe(true);

        const wrongBytes = new TextEncoder().encode('ho');
        const bad = await verify({ envelope: env, content: wrongBytes, skipSignatureVerification: true });
        expect(bad.ok).toBe(false);
        if (!bad.ok) expect(bad.code).toBe('E_BAD_CONTENT');
    });

    it('reports pending anchor when ots.status === "pending"', async () => {
        const env = await freshEnv({
            ots: {
                status: 'pending',
                proof: 'xxx',
                calendars: ['https://alice.btc.calendar.opentimestamps.org'],
                block_height: null,
                block_hash: null,
                upgraded_at: null,
            },
        });
        const r = await verify({ envelope: env, skipSignatureVerification: true });
        expect(r.ok).toBe(true);
        if (r.ok) expect(r.anchor.status).toBe('pending');
    });

    it('calls verifyOtsAnchor and surfaces its result on confirmed proofs', async () => {
        const env = await freshEnv({
            ots: {
                status: 'confirmed',
                proof: 'xxx',
                calendars: ['https://alice.btc.calendar.opentimestamps.org'],
                block_height: 890123,
                block_hash: '0'.repeat(64),
                upgraded_at: '2026-04-24T19:00:00Z',
            },
        });
        let called = false;
        let receivedEnvelopeId = '';
        let receivedBlockHeight = 0;
        const r = await verify({
            envelope: env,
            skipSignatureVerification: true,
            verifyOtsAnchor: async (_proof, blockHeight, _blockHash, envelopeId) => {
                called = true;
                receivedEnvelopeId = envelopeId;
                receivedBlockHeight = blockHeight;
                return true;
            },
        });
        expect(called).toBe(true);
        // The hook MUST receive the envelope id — that's what the anchor
        // commits to. The old adapter tried to derive it from block_hash
        // (nonsense); the fix is passing it explicitly.
        expect(receivedEnvelopeId).toBe(env.id);
        expect(receivedBlockHeight).toBe(890123);
        expect(r.ok).toBe(true);
        if (r.ok && r.anchor.status === 'confirmed') {
            expect(r.anchor.verified).toBe(true);
            expect(r.anchor.blockHeight).toBe(890123);
        }
    });

    // The ots block is outside the signature, so its block is a claim until a
    // verifier walks the proof (SPEC §6.3).
    it('reports a confirmed proof as claimed when no anchor verifier is supplied', async () => {
        const env = await freshEnv({
            ots: {
                status: 'confirmed',
                proof: 'xxx',
                calendars: ['x'],
                block_height: 1,
                block_hash: '0'.repeat(64),
                upgraded_at: '2026-04-24T19:00:00Z',
            },
        });
        const r = await verify({ envelope: env, skipSignatureVerification: true });
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.anchor.status).toBe('claimed');
        if (r.anchor.status === 'claimed') {
            expect(r.anchor.verified).toBe(false);
            expect(r.anchor.blockHeight).toBe(1);
        }
    });

    it('returns E_BAD_ANCHOR when verifyOtsAnchor rejects a confirmed proof', async () => {
        const env = await freshEnv({
            ots: {
                status: 'confirmed',
                proof: 'xxx',
                calendars: ['x'],
                block_height: 1,
                block_hash: '0'.repeat(64),
                upgraded_at: '2026-04-24T19:00:00Z',
            },
        });
        const r = await verify({
            envelope: env,
            skipSignatureVerification: true,
            verifyOtsAnchor: async () => false,
        });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe('E_BAD_ANCHOR');
    });

    it('reports an anchor it could not check as unchecked, never E_BAD_ANCHOR', async () => {
        const env = await freshEnv({
            ots: {
                status: 'confirmed',
                proof: 'xxx',
                calendars: ['x'],
                block_height: 1,
                block_hash: '0'.repeat(64),
                upgraded_at: '2026-04-24T19:00:00Z',
            },
        });
        // What makeAnchorVerifier does when mempoolHeaderSource gets a 503: it throws.
        const r = await verify({
            envelope: env,
            skipSignatureVerification: true,
            verifyOtsAnchor: async () => {
                throw new Error('header lookup failed: HTTP 503 from https://mempool.space/api/block-height/1');
            },
        });
        expect(r.ok).toBe(true);
        if (r.ok) {
            expect(r.anchor).toMatchObject({
                status: 'unchecked',
                blockHeight: 1,
                blockHash: '0'.repeat(64),
                verified: false,
            });
            expect(r.anchor.status === 'unchecked' && r.anchor.reason).toMatch(/HTTP 503/);
        }
    });

    it('returns E_BAD_SIG when no verifier supplied and skipSignatureVerification is false', async () => {
        const env = await freshEnv();
        const r = await verify({ envelope: env });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe('E_BAD_SIG');
    });

    it('invokes the supplied BIP-322 verifier', async () => {
        const env = await freshEnv();
        let gotMsg = '';
        let gotAddr = '';
        const r = await verify({
            envelope: env,
            verifyBip322: async (msg, _sig, addr) => {
                gotMsg = msg;
                gotAddr = addr;
                return true;
            },
        });
        expect(r.ok).toBe(true);
        expect(gotMsg).toBe(env.id);
        expect(gotAddr).toBe(FIXED_ADDRESS);
    });
});

describe('verify(): the key holder (SPEC §8.1 step 8)', () => {
    const env = () =>
        stamp({ content: new TextEncoder().encode('hi'), mime: 'text/plain', signer: fakeSigner(), signedAt: FIXED_DATE });
    const judged = async (answer: () => unknown) => {
        const calls: unknown[][] = [];
        const keyHolder = (async (...args: unknown[]) => (calls.push(args), answer())) as KeyHolderJudge;
        return { r: await verify({ envelope: await env(), skipSignatureVerification: true, keyHolder }), calls };
    };

    it('says unchecked when no judge is passed', async () => {
        expect(await verify({ envelope: await env(), skipSignatureVerification: true })).toMatchObject({
            ok: true,
            keyHolder: { status: 'unchecked' },
        });
    });

    it('judges the signer with no evidence, and refuses with E_KEY_HOLDER_REFUSED', async () => {
        const { r, calls } = await judged(() => ({ accept: false, reason: 'orangecheck_held' }));
        expect(calls).toEqual([[FIXED_ADDRESS, {}]]);
        expect(r).toMatchObject({ ok: false, code: 'E_KEY_HOLDER_REFUSED' });
        if (!r.ok) expect(r.message).toContain('orangecheck_held');
    });

    it('keeps the acceptance, a partial read included', async () => {
        expect((await judged(() => ({ accept: true, reason: 'user_born', read: 'partial' }))).r).toMatchObject({
            ok: true,
            keyHolder: { status: 'accepted', reason: 'user_born', read: 'partial' },
        });
        const { r } = await judged(() => ({ accept: true, reason: 'unbound' }));
        expect(r.ok && r.keyHolder).toEqual({ status: 'accepted', reason: 'unbound' });
    });

    it('takes unread, a judge that throws and an answer that is no verdict as unread, never refused', async () => {
        for (const answer of [
            () => ({ accept: false, reason: 'unread' }),
            () => {
                throw new Error('relays down');
            },
            () => undefined,
            () => ({ accept: 'no', reason: 'orangecheck_held' }),
            () => ({ accept: false }),
        ]) {
            expect((await judged(answer)).r).toMatchObject({ ok: true, keyHolder: { status: 'unread' } });
        }
    });

    it('throws a TypeError for a keyHolder that is not a function, null and other falsy values too, before any check', async () => {
        for (const keyHolder of ['yes', {}, null, 0, '']) {
            await expect(verify({ envelope: await env(), skipSignatureVerification: true, keyHolder: keyHolder as never })).rejects.toThrow(TypeError);
            await expect(verify({ envelope: { ...(await env()), v: 99 } as never, keyHolder: keyHolder as never })).rejects.toThrow(TypeError);
        }
    });

    it('never judges a signature that does not verify', async () => {
        const calls: unknown[] = [];
        const r = await verify({
            envelope: await env(),
            verifyBip322: async () => false,
            keyHolder: async (...a) => (calls.push(a), { accept: true, reason: 'unbound' }),
        });
        expect(r).toMatchObject({ ok: false, code: 'E_BAD_SIG' });
        expect(calls).toEqual([]);
    });
});

describe('input validation', () => {
    it('rejects malformed signer.address at stamp() time', async () => {
        await expect(
            stamp({
                content: { hash: 'sha256:' + '0'.repeat(64), length: 1 },
                mime: 'text/plain',
                signer: { address: 'bc1q alice', signMessage: async () => FIXED_SIG },
                signedAt: FIXED_DATE,
            })
        ).rejects.toBeInstanceOf(StampError);
    });

    it('rejects an empty mime at stamp() time', async () => {
        await expect(
            stamp({
                content: { hash: 'sha256:' + '0'.repeat(64), length: 1 },
                mime: '',
                signer: fakeSigner(),
                signedAt: FIXED_DATE,
            })
        ).rejects.toBeInstanceOf(StampError);
    });
});

describe('hashContent helper', () => {
    it('returns sha256: prefix + length', () => {
        const bytes = new TextEncoder().encode('hi');
        const h = hashContent(bytes);
        expect(h.hash.startsWith('sha256:')).toBe(true);
        expect(h.hash).toHaveLength('sha256:'.length + 64);
        expect(h.length).toBe(2);
    });

    it('hashContent(x).hash matches what stamp() produces from raw bytes', async () => {
        const bytes = new Uint8Array([1, 2, 3, 4, 5]);
        const pre = hashContent(bytes);
        const env = await stamp({
            content: bytes,
            mime: 'application/octet-stream',
            signer: fakeSigner(),
            signedAt: FIXED_DATE,
        });
        expect(env.content.hash).toBe(pre.hash);
        expect(env.content.length).toBe(pre.length);
    });
});

describe('canonical message consistency', () => {
    it('round-trips via canonicalMessage()', () => {
        const input = {
            address: FIXED_ADDRESS,
            content_hash: 'sha256:' + '0'.repeat(64),
            content_length: 12,
            content_mime: 'text/plain',
            signed_at: '2026-04-24T18:30:00Z',
        };
        const msg = canonicalMessage(input);
        const lines = msg.split('\n');
        expect(lines[0]).toBe('oc-stamp:v1');
        expect(lines[1]).toBe(`address: ${FIXED_ADDRESS}`);
        expect(lines[2]).toBe('content_hash: sha256:' + '0'.repeat(64));
        expect(lines[3]).toBe('content_length: 12');
        expect(lines[4]).toBe('content_mime: text/plain');
        expect(lines[5]).toBe('signed_at: 2026-04-24T18:30:00Z');
        expect(lines.length).toBe(6);
    });
});

describe('signed_at (SPEC §0): one rule, never rewritten', () => {
    const base = { content: new TextEncoder().encode('x'), mime: 'text/plain', signer: fakeSigner() };

    it('keeps a Date to the millisecond, and writes whole seconds without them', async () => {
        expect((await stamp({ ...base, signedAt: new Date('2026-04-24T18:30:00.123Z') })).signed_at).toBe(
            '2026-04-24T18:30:00.123Z'
        );
        expect((await stamp({ ...base, signedAt: FIXED_DATE })).signed_at).toBe('2026-04-24T18:30:00Z');
    });

    it('defaults to now without dropping its milliseconds', async () => {
        const before = Date.now();
        const env = await stamp(base);
        expect(Math.abs(Date.parse(env.signed_at) - before)).toBeLessThan(5_000);
        expect(env.signed_at).toBe(new Date(Date.parse(env.signed_at)).toISOString().replace(/\.000Z$/, 'Z'));
    });

    it('uses a timestamp string exactly as given', async () => {
        for (const s of ['2026-04-24T18:30:00Z', '2026-04-24T18:30:00.000Z', '2026-04-24T18:30:00.120Z']) {
            const env = await stamp({ ...base, signedAt: s });
            expect(env.signed_at).toBe(s);
            expect(env.id).toBe(
                computeEnvelopeId({
                    address: FIXED_ADDRESS,
                    content_hash: env.content.hash,
                    content_length: 1,
                    content_mime: 'text/plain',
                    signed_at: s,
                })
            );
        }
    });

    it('refuses what it cannot keep, rather than changing it', async () => {
        for (const s of ['2026-04-24T18:30:00.5Z', '2026-04-24T18:30:00.123456Z', '2026-04-24T18:30:00+00:00', '2026-02-30T00:00:00Z', 'now']) {
            await expect(stamp({ ...base, signedAt: s }), s).rejects.toMatchObject({ code: 'E_MALFORMED' });
        }
        await expect(stamp({ ...base, signedAt: new Date('nope') })).rejects.toMatchObject({ code: 'E_MALFORMED' });
    });

    it('verify() holds an envelope to the same rule', async () => {
        const env = await stamp({ ...base, signedAt: FIXED_DATE });
        const withSignedAt = (signed_at: string): StampEnvelope => {
            const canon = { address: FIXED_ADDRESS, content_hash: env.content.hash, content_length: 1, content_mime: 'text/plain', signed_at };
            return { ...env, signed_at, id: computeEnvelopeId(canon) };
        };
        expect((await verify({ envelope: withSignedAt('2026-04-24T18:30:00.123Z'), skipSignatureVerification: true })).ok).toBe(true);
        const loose = await verify({ envelope: withSignedAt('2026-04-24T18:30:00.5Z'), skipSignatureVerification: true });
        expect(loose).toMatchObject({ ok: false, code: 'E_MALFORMED' });
    });
});
