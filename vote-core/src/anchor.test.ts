// Anchored polls (SPEC §4.6, §8, §10.3): the inputs the vectors do not pin.

import { x25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { describe, expect, it } from 'vitest';

import {
    ANCHOR_GRACE_BLOCKS,
    anchorHeightFromStamps,
    BALLOT_STAMP_MIME,
    ballotAnchorDigest,
    ballotStampContent,
} from './anchor.js';
import { canonicalBytes } from './canonical.js';
import { ballotId, pollId } from './ids.js';
import { tally } from './tally.js';
import type { Ballot, Poll, Reveal } from './types.js';
import { verifyReveal } from './verify.js';

const CREATOR = 'bc1qcreator0000000000000000000000000000000';
const ALICE = 'bc1qalice00000000000000000000000000000000';
const CLOSE = 925_000;

function mkPoll(over: Partial<Poll> = {}): Poll {
    return {
        v: 0,
        kind: 'oc-vote/poll',
        creator: CREATOR,
        question: 'anchored?',
        options: [
            { id: 'yes', label: 'yes' },
            { id: 'no', label: 'no' },
        ],
        deadline: '2026-12-01T00:00:00Z',
        snapshot_block: 900000,
        weight_mode: 'one_per_address',
        weight_params: null,
        min_sats: 0,
        min_days: 0,
        mode: 'public',
        reveal_pk: null,
        tiebreak: 'latest',
        notes: null,
        created_at: '2026-11-16T00:00:00Z',
        sig: { alg: 'bip322', pubkey: CREATOR, value: 'S' },
        ...over,
    };
}

function mkBallot(poll: Poll, over: Partial<Ballot> = {}): Ballot {
    return {
        v: 0,
        kind: 'oc-vote/ballot',
        poll_id: pollId(poll),
        voter: ALICE,
        option: 'yes',
        attestation_id: null,
        secret: null,
        created_at: '2026-11-20T00:00:00Z',
        sig: { alg: 'bip322', pubkey: ALICE, value: 'U0lHMQ==' },
        ...over,
    };
}

const oneUtxo = async () => [{ value: 100_000, confirmed_height: 800_000 }];

describe('ballotStampContent (SPEC §4.6, §7.4)', () => {
    it('names the signed ballot, by the SHA-256 and UTF-8 length of its canonical bytes', () => {
        const b = mkBallot(mkPoll());
        const bytes = new TextEncoder().encode(canonicalBytes(b));
        expect(ballotAnchorDigest(b)).toBe(bytesToHex(sha256(bytes)));
        expect(ballotStampContent(b)).toEqual({
            hash: `sha256:${ballotAnchorDigest(b)}`,
            length: bytes.length,
            mime: BALLOT_STAMP_MIME,
        });
    });

    it('hashes the signature in canonical text, so every base64 text of it has one digest', () => {
        const b = mkBallot(mkPoll());
        for (const value of ['smpU0lHMQ==', 'U0lHMQ', ' U0lH\nMQ== ', 'U0lHMR==', 'U0lHMQ====']) {
            const copy = { ...b, sig: { ...b.sig, value } };
            expect(ballotAnchorDigest(copy), JSON.stringify(value)).toBe(ballotAnchorDigest(b));
            expect(ballotStampContent(copy)).toEqual(ballotStampContent(b));
        }
        const urlSafe = { ...b, sig: { ...b.sig, value: '-_8=' } };
        expect(ballotAnchorDigest(urlSafe)).toBe(ballotAnchorDigest({ ...b, sig: { ...b.sig, value: '+/8=' } }));
        expect(ballotAnchorDigest({ ...b, sig: { ...b.sig, value: '@@@@' } })).toBeNull();
    });

    it('covers the signature: copies whose signature bytes differ have their own digest, and none is the ballot_id', () => {
        const b = mkBallot(mkPoll());
        const other = { ...b, sig: { ...b.sig, value: 'U0lHMg==' } };
        expect(ballotId(other)).toBe(ballotId(b));
        expect(ballotAnchorDigest(other)).not.toBe(ballotAnchorDigest(b));
        expect([ballotAnchorDigest(b), ballotAnchorDigest(other)]).not.toContain(ballotId(b));
    });

    it('refuses an unsigned ballot, whose stamp would anchor nothing', () => {
        const b = mkBallot(mkPoll());
        for (const value of ['', 'A', 'fulAAAA']) {
            expect(() => ballotStampContent({ ...b, sig: { ...b.sig, value } })).toThrow(/once it is signed/);
        }
    });

    it('counts bytes, not characters', () => {
        const poll = mkPoll({ options: [{ id: 'oui', label: 'oui' }, { id: 'nein', label: 'nein' }] });
        const b = mkBallot(poll, { option: 'oui', voter: ALICE, attestation_id: 'é' });
        expect(ballotStampContent(b).length).toBe(canonicalBytes(b).length + 1);
    });
});

const read = (s: { content: { hash: string } }) => (s as unknown as { height: number }).height;

describe('anchorHeightFromStamps (SPEC §4.6)', () => {
    const id = 'ab'.repeat(32);

    it('never takes a stamp over the ballot_id, however low its anchor', async () => {
        const b = mkBallot(mkPoll());
        const digest = ballotAnchorDigest(b);
        const copies = [
            { content: { hash: `sha256:${ballotId(b)}` }, height: 1 },
            { content: { hash: `sha256:${digest}` }, height: 925_004 },
        ];
        expect(await anchorHeightFromStamps(digest, copies, read)).toBe(925_004);
        expect(await anchorHeightFromStamps(digest, copies.slice(0, 1), read)).toBeNull();
    });
    const stamp = (hash: string, height: number) => ({ content: { hash }, height });

    it('takes the lowest verified height across every copy', async () => {
        const copies = [stamp(`sha256:${id}`, 925_010), stamp(`sha256:${id}`, 925_004), stamp(`sha256:${id}`, 925_007)];
        expect(await anchorHeightFromStamps(id, copies, read)).toBe(925_004);
    });

    it('ignores a stamp whose content.hash names another ballot, however low its anchor', async () => {
        const copies = [stamp(`sha256:${'cd'.repeat(32)}`, 1), stamp(`sha256:${id}`, 925_004)];
        expect(await anchorHeightFromStamps(id, copies, read)).toBe(925_004);
    });

    it('ignores anchors that do not verify or are not heights', async () => {
        const copies = [stamp(`sha256:${id}`, 0), stamp(`sha256:${id}`, 925_004)];
        expect(await anchorHeightFromStamps(id, copies, read)).toBe(925_004);
        expect(await anchorHeightFromStamps(id, [null, 'x', {}], read)).toBeNull();
        expect(await anchorHeightFromStamps(id, [stamp(`sha256:${id}`, 9)], () => null)).toBeNull();
    });

    it('rejects when an anchor cannot be checked, rather than reading it as no anchor', async () => {
        const down = () => {
            throw new Error('headers unreachable');
        };
        await expect(anchorHeightFromStamps(id, [stamp(`sha256:${id}`, 9)], down)).rejects.toThrow(/unreachable/);
    });
});

describe('an anchor that cannot be checked (SPEC §4.6)', () => {
    const poll = mkPoll();
    const ballot = mkBallot(poll);
    const id = ballotId(ballot);
    const digest = ballotAnchorDigest(ballot);
    const good = { content: { hash: `sha256:${digest}` }, height: CLOSE - 5 };
    const unread = { content: { hash: `sha256:${digest}` }, height: CLOSE - 9, down: true };
    const verifyAnchor = (s: { content: { hash: string } }) => {
        const x = s as unknown as { height: number; down?: boolean };
        if (x.down) throw new Error('headers unreachable');
        return x.height;
    };
    const finalTally = (copies: unknown[]) =>
        tally({
            poll,
            ballots: [ballot],
            utxosAt: oneUtxo,
            skipSignatures: true,
            tipHeight: CLOSE + ANCHOR_GRACE_BLOCKS + 6,
            closeHeight: CLOSE,
            anchorOf: (d) => anchorHeightFromStamps(d, copies, verifyAnchor),
        });

    it('fails the final tally rather than drop the ballot as unanchored', async () => {
        await expect(finalTally([unread])).rejects.toThrow(/unreachable/);
    });

    it('fails it even when another copy verified, since the unread copy may be lower', async () => {
        await expect(finalTally([good, unread])).rejects.toThrow(/unreachable/);
    });

    it('counts the ballot once every copy can be read', async () => {
        await expect(finalTally([good])).resolves.toMatchObject({ state: 'tallied', counted: [id] });
    });
});

describe('tally of an anchored poll (SPEC §4.6, §8)', () => {
    const poll = mkPoll();
    const anchoredBallot = mkBallot(poll);
    const fresh = mkBallot(poll, { voter: 'bc1qbob0000000000000000000000000000000000', created_at: '2026-11-21T00:00:00Z', option: 'no' });
    const base = { poll, ballots: [anchoredBallot, fresh], utxosAt: oneUtxo, skipSignatures: true as const };
    const anchors: Record<string, number> = { [ballotAnchorDigest(anchoredBallot)]: CLOSE - 10 };
    const anchorOf = (d: string) => anchors[d] ?? null;

    it('requires closeHeight to be stated, null included', async () => {
        await expect(tally({ ...base, tipHeight: CLOSE, anchorOf })).rejects.toThrow(/closeHeight/);
    });

    it('is provisional while H_close is unknown, and counts what is not anchored yet', async () => {
        const r = await tally({ ...base, tipHeight: CLOSE - 5, closeHeight: null, anchorOf });
        expect(r).toMatchObject({ state: 'provisional', basis: 'anchored', close_height: null, unanchored: 1 });
        expect(r.state === 'provisional' && r.counted).toEqual([ballotId(anchoredBallot), ballotId(fresh)].sort());
    });

    it('in a provisional tally, an anchor above H_close + G is not in time', async () => {
        const late = { ...anchors, [ballotAnchorDigest(fresh)]: CLOSE + ANCHOR_GRACE_BLOCKS + 1 };
        const r = await tally({
            ...base,
            tipHeight: CLOSE + ANCHOR_GRACE_BLOCKS + 5,
            closeHeight: CLOSE,
            anchorOf: (d) => late[d] ?? null,
        });
        expect(r).toMatchObject({ state: 'provisional', unanchored: 1, turnout: { voters: 2 } });
    });

    it('takes a "deadline" snapshot from H_close, and defers while it is unknown or unconfirmed', async () => {
        const p = mkPoll({ snapshot_block: 'deadline' });
        const b = mkBallot(p);
        const args = { poll: p, ballots: [b], utxosAt: oneUtxo, skipSignatures: true as const, anchorOf: () => CLOSE - 1 };
        await expect(tally({ ...args, tipHeight: CLOSE - 1, closeHeight: null })).resolves.toEqual({
            state: 'deferred',
            code: 'E_REORG',
            basis: 'anchored',
            close_height: null,
        });
        await expect(tally({ ...args, tipHeight: CLOSE + 4, closeHeight: CLOSE })).resolves.toMatchObject({
            state: 'deferred',
        });
        await expect(tally({ ...args, tipHeight: CLOSE + 5, closeHeight: CLOSE })).resolves.toMatchObject({
            state: 'provisional',
            snapshot_block: CLOSE,
        });
        await expect(
            tally({ ...args, tipHeight: CLOSE + 50, closeHeight: CLOSE, snapshotBlock: CLOSE - 1 })
        ).rejects.toThrow(/differs from closeHeight/);
    });

    it('a secret anchored poll says awaiting_reveal with its basis until final', async () => {
        const p = mkPoll({ mode: 'secret', reveal_pk: 'ab'.repeat(32) });
        const r = await tally({
            poll: p,
            ballots: [],
            utxosAt: oneUtxo,
            skipSignatures: true,
            tipHeight: CLOSE + 1,
            closeHeight: CLOSE,
            anchorOf: () => null,
        });
        expect(r).toEqual({ state: 'awaiting_reveal', basis: 'anchored', close_height: CLOSE });
    });

    it('needs anchorOf, and a 2.x anchorHeight alone does not stand in for it', async () => {
        const legacy = { anchorHeight: () => CLOSE - 10 } as Record<string, unknown>;
        await expect(
            tally({ ...base, tipHeight: CLOSE + 50, closeHeight: CLOSE, ...legacy })
        ).rejects.toThrow(/anchorOf/);
    });
});

describe('copies of one ballot in an anchored poll (SPEC §4.6, §8)', () => {
    const poll = mkPoll();
    const first = mkBallot(poll);
    const second = { ...first, sig: { ...first.sig, value: 'U0lHMg==' } };
    const forged = { ...first, sig: { ...first.sig, value: 'QkFE' } };
    const verify = ({ signature }: { signature: string }) => signature !== forged.sig.value;
    const finalTip = CLOSE + ANCHOR_GRACE_BLOCKS + 6;
    const run = (ballots: Ballot[], anchors: Record<string, number>, asked: string[] = []) =>
        tally({
            poll,
            ballots,
            utxosAt: oneUtxo,
            verify,
            tipHeight: finalTip,
            closeHeight: CLOSE,
            anchorOf: (d) => {
                asked.push(d);
                return anchors[d] ?? null;
            },
        });

    it("asks for a re-encoded copy by its signature's own digest", async () => {
        const reencoded = { ...first, sig: { ...first.sig, value: 'smp U0lH MQ' } };
        const anchors = { [ballotAnchorDigest(first)!]: CLOSE + 10 };
        const asked: string[] = [];
        await expect(run([reencoded], anchors, asked)).resolves.toMatchObject({ counted: [ballotId(first)] });
        expect(asked).toEqual([ballotAnchorDigest(first)]);
    });

    it('takes the lowest anchor over its verified copies, in either order', async () => {
        const anchors = {
            [ballotAnchorDigest(first)]: CLOSE + ANCHOR_GRACE_BLOCKS + 4,
            [ballotAnchorDigest(second)]: CLOSE + 10,
        };
        for (const order of [[first, second], [second, first]]) {
            await expect(run(order, anchors)).resolves.toMatchObject({ state: 'tallied', counted: [ballotId(first)] });
        }
        await expect(run([first], anchors)).resolves.toMatchObject({ counted: [] });
    });

    it('never asks for the anchor of a copy whose signature fails, and its stamp counts for nothing', async () => {
        const anchors = {
            [ballotAnchorDigest(forged)]: CLOSE - 50,
            [ballotAnchorDigest(first)]: CLOSE + ANCHOR_GRACE_BLOCKS + 1,
        };
        const asked: string[] = [];
        await expect(run([forged, first], anchors, asked)).resolves.toMatchObject({ counted: [], turnout: { voters: 0 } });
        expect(asked).toEqual([ballotAnchorDigest(first)]);
    });

    it('never takes a stamp over the ballot_id', async () => {
        const anchors = { [ballotId(first)]: CLOSE - 50 };
        await expect(run([first], anchors)).resolves.toMatchObject({ counted: [] });
    });
});

describe('verifyReveal for an anchored poll (SPEC §10.3)', () => {
    const SK = 'cd'.repeat(32);
    const poll = mkPoll({ mode: 'secret', reveal_pk: bytesToHex(x25519.getPublicKey(hexToBytes(SK))) });
    const reveal: Reveal = {
        v: 0,
        kind: 'oc-vote/reveal',
        poll_id: pollId(poll),
        reveal_sk: SK,
        revealed_at: '2026-12-02T00:00:00Z',
        sig: { alg: 'bip322', pubkey: CREATOR, value: 'S' },
    };
    const later = Date.parse('2027-01-01T00:00:00Z');
    const finalTip = CLOSE + ANCHOR_GRACE_BLOCKS + 6;

    it('refuses while H_close is unknown, whatever the clock says', async () => {
        const r = await verifyReveal(reveal, poll, () => true, later, { tipHeight: finalTip, closeHeight: null });
        expect(r).toMatchObject({ ok: false, code: 'E_NO_REVEAL' });
    });

    it('accepts once the tip reaches H_close + G + 6, and not a block before', async () => {
        expect(await verifyReveal(reveal, poll, () => true, later, { tipHeight: finalTip, closeHeight: CLOSE })).toEqual({
            ok: true,
        });
        expect(
            await verifyReveal(reveal, poll, () => true, later, { tipHeight: finalTip - 1, closeHeight: CLOSE })
        ).toMatchObject({ ok: false, code: 'E_NO_REVEAL' });
    });
});
