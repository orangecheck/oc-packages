/**
 * The optional key-holder check (SPEC §7.1 step 4, Appendix A.3): a judge is
 * asked only about a signature that verifies, a judge that throws or answers
 * no verdict leaves the records unread, never refused, and a keyHolder of the
 * wrong type is the caller's mistake, refused before any check.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { check } from '../check';
import { verifyChallenge } from '../challenge';
import type { KeyHolderEvidence, KeyHolderJudge } from '../types';
import { verify } from '../verify';
import tv23 from './vectors/tv23.json';
import tv38 from './vectors/tv38.json';
import tv41 from './vectors/tv41.json';

const att = tv38.input as { address: string; message: string; signature: string };
const attInput = { addr: att.address, msg: att.message, sig: att.signature };
const ch = tv41.input as { address: string; message: string; signature: string };
const NOW = new Date('2026-04-22T12:01:00Z');

function judge(answer: () => unknown): { keyHolder: KeyHolderJudge; calls: [string, KeyHolderEvidence][] } {
    const calls: [string, KeyHolderEvidence][] = [];
    const keyHolder = (async (address: string, evidence: KeyHolderEvidence) => {
        calls.push([address, evidence]);
        return answer();
    }) as KeyHolderJudge;
    return { keyHolder, calls };
}

beforeEach(() => {
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }))
    );
});
afterEach(() => vi.unstubAllGlobals());

describe('a judge that throws or answers no verdict leaves the records unread', () => {
    const answers: [string, () => unknown][] = [
        ['throws', () => { throw new Error('relay down'); }],
        ['answers null', () => null],
        ['answers a string', () => 'refuse'],
        ['answers no accept', () => ({ reason: 'orangecheck_held' })],
        ['answers accept that is not a boolean', () => ({ accept: 'false', reason: 'orangecheck_held' })],
        ['answers no reason', () => ({ accept: false })],
    ];
    it.each(answers)('verify(): a judge that %s is sig_key_unread', async (_, answer) => {
        const { keyHolder, calls } = judge(answer);
        const r = await verify(attInput, { keyHolder });
        expect(r).toMatchObject({ ok: false, codes: ['sig_key_unread'] });
        expect(calls).toEqual([[att.address, {}]]);
    });
    it.each(answers)('verifyChallenge(): a judge that %s is key_unread', async (_, answer) => {
        const { keyHolder } = judge(answer);
        const r = await verifyChallenge({ message: ch.message, signature: ch.signature, now: NOW, keyHolder });
        expect(r).toEqual({ ok: false, reason: 'key_unread' });
    });
});

describe('the judge reads an acceptance as the cores do', () => {
    it('an acceptance from a partial read is accepted', async () => {
        const { keyHolder } = judge(() => ({ accept: true, reason: 'user_born', read: 'partial' }));
        const r = await verify(attInput, { keyHolder });
        expect(r.codes).toEqual(['sig_ok_bip322', 'bond_zero']);
        const c = await verifyChallenge({ message: ch.message, signature: ch.signature, now: NOW, keyHolder });
        expect(c).toMatchObject({ ok: true, reason: 'ok', address: ch.address });
    });

    it('a challenge judged without keyHolderLive gets no evidence', async () => {
        const { keyHolder, calls } = judge(() => ({ accept: true, reason: 'unbound' }));
        await verifyChallenge({ message: ch.message, signature: ch.signature, now: NOW, keyHolder, keyHolderLive: false });
        await verifyChallenge({ message: ch.message, signature: ch.signature, now: NOW, keyHolder });
        expect(calls).toEqual([
            [ch.address, {}],
            [ch.address, {}],
        ]);
    });
});

describe('a signature that does not verify is never judged', () => {
    it('verify(): sig_invalid, with no call', async () => {
        const bad = tv23.input as { address: string; message: string; signature: string };
        const { keyHolder, calls } = judge(() => ({ accept: false, reason: 'orangecheck_held' }));
        const r = await verify({ addr: bad.address, msg: bad.message, sig: bad.signature }, { keyHolder });
        expect(r.codes).toEqual(['sig_invalid']);
        expect(calls).toEqual([]);
    });

    it('verifyChallenge(): sig_invalid, and an expired challenge, with no call', async () => {
        const { keyHolder, calls } = judge(() => ({ accept: false, reason: 'orangecheck_held' }));
        const other = att.signature;
        expect(await verifyChallenge({ message: ch.message, signature: other, now: NOW, keyHolder })).toEqual({
            ok: false,
            reason: 'sig_invalid',
        });
        const late = new Date('2026-04-22T12:06:00Z');
        expect(await verifyChallenge({ message: ch.message, signature: ch.signature, now: late, keyHolder })).toEqual({
            ok: false,
            reason: 'expired',
        });
        expect(calls).toEqual([]);
    });
});

describe('a keyHolder that is not a function is a TypeError, before any check', () => {
    const wrong: unknown[] = ['yes', {}, null, 0, '', true];
    it.each(wrong.map((w) => [JSON.stringify(w), w] as const))('keyHolder %s', async (_, keyHolder) => {
        await expect(verify(attInput, { keyHolder: keyHolder as never })).rejects.toThrow(TypeError);
        await expect(verify({ addr: '', msg: '', sig: '' }, { keyHolder: keyHolder as never })).rejects.toThrow(
            /verify\(\): keyHolder must be a function/
        );
        await expect(check({ addr: 'not an address', verifyOptions: { keyHolder: keyHolder as never } })).rejects.toThrow(
            /verifyOptions: keyHolder must be a function/
        );
        await expect(verifyChallenge({ message: ch.message, signature: ch.signature, now: NOW, keyHolder: keyHolder as never })).rejects.toThrow(
            TypeError
        );
        await expect(verifyChallenge({ message: 'junk', signature: '', keyHolder: keyHolder as never })).rejects.toThrow(
            /verifyChallenge\(\): keyHolder must be a function/
        );
    });

    it('keyHolderLive that is not a boolean, or true with no keyHolder, is a TypeError', async () => {
        const { keyHolder } = judge(() => ({ accept: true, reason: 'unbound' }));
        for (const live of ['true', 1, null]) {
            await expect(verifyChallenge({ message: 'junk', signature: '', keyHolder, keyHolderLive: live as never })).rejects.toThrow(
                /keyHolderLive must be a boolean/
            );
        }
        await expect(verifyChallenge({ message: 'junk', signature: '', keyHolderLive: true })).rejects.toThrow(
            /keyHolderLive needs a keyHolder/
        );
        expect(await verifyChallenge({ message: ch.message, signature: ch.signature, now: NOW, keyHolderLive: false })).toMatchObject({
            ok: true,
        });
    });
});
