import { describe, expect, it } from 'vitest';

import { toB64url } from '../src/bytes';
import { secretToMnemonic } from '../src/derive';
import {
    lockBundle,
    lockKeyWithPasskey,
    lockWithPasskey,
    lockWithPhrase,
    makeBundleKey,
    openBundle,
    openWithPasskey,
    openWithPhrase,
    type BundleKey,
    type LockBundle,
    type PasskeyCopy,
} from '../src/lock';
import { ROTATE_DEPTHS, rotateLock, rotationCommit, type LockState, type RotateDepth } from '../src/rotate';

const I = new Uint8Array(32).fill(1);
const W = new Uint8Array(32).fill(2);
const DID = 'did:oc:0123456789abcdef0123456789abcdef';
const PRF = [new Uint8Array(32).fill(3), new Uint8Array(32).fill(4), new Uint8Array(32).fill(5)];
const CRED = [new Uint8Array([1]), new Uint8Array([2]), new Uint8Array([3])];
const ID = CRED.map((c) => toB64url(c));

const pair = (r: ReturnType<typeof openBundle>) => (r.ok ? [r.identitySecret, r.walletSecret] : r.reason);

describe('rotateLock, in the frame', () => {
    const K = makeBundleKey();

    it('new words: a new W under the same K', () => {
        const r = rotateLock({ depth: 'new_words', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: K });
        expect(r.bundleKey).toEqual(K);
        expect(r.bundle.kid).toBe(K.kid);
        expect(r.walletSecret).not.toEqual(W);
        expect(pair(openBundle(r.bundle, K))).toEqual([I, r.walletSecret]);
        // The new words are W''s, and the old ones are not.
        expect(secretToMnemonic(r.walletSecret)).not.toBe(secretToMnemonic(W));
    });

    it('new words on an account with no bundle first makes K', () => {
        const r = rotateLock({ depth: 'new_words', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: null });
        expect(r.bundleKey.kid).not.toBe(K.kid);
        expect(pair(openBundle(r.bundle, r.bundleKey))).toEqual([I, r.walletSecret]);
        expect(r.walletSecret).not.toEqual(W);
    });

    it('new lock: a new W under a new K', () => {
        const r = rotateLock({ depth: 'new_lock', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: K });
        expect(r.bundleKey.kid).not.toBe(K.kid);
        expect(r.bundleKey.key).not.toEqual(K.key);
        expect(r.walletSecret).not.toEqual(W);
        expect(pair(openBundle(r.bundle, r.bundleKey))).toEqual([I, r.walletSecret]);
        expect(openBundle(r.bundle, K)).toEqual({ ok: false, reason: 'bundle_mismatch' });
    });

    it('restore: the same I and W under a new K, so the recovery words stay the same', () => {
        const r = rotateLock({ depth: 'restore', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: null });
        expect(r.walletSecret).toEqual(W);
        expect(r.walletSecret).not.toBe(W);
        expect(pair(openBundle(r.bundle, r.bundleKey))).toEqual([I, W]);
        expect(r.bundleKey.kid).not.toBe(K.kid);
    });

    it('takes the draws it is given, for vectors', () => {
        const W2 = new Uint8Array(32).fill(7);
        const K2: BundleKey = { key: new Uint8Array(32).fill(8), kid: toB64url(new Uint8Array(16).fill(9)) };
        const nonce = new Uint8Array(12).fill(1);
        const a = rotateLock({ depth: 'new_lock', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: K, newWalletSecret: W2, newBundleKey: K2, nonce });
        const b = lockBundle({ identitySecret: I, walletSecret: W2, didOc: DID, bundleKey: K2, nonce });
        expect(a.bundle).toEqual(b);
        expect(a.walletSecret).toEqual(W2);
        expect(a.bundleKey).toEqual(K2);
    });

    it('refuses what a depth cannot do', () => {
        const base = { didOc: DID, identitySecret: I, walletSecret: W };
        expect(() => rotateLock({ ...base, depth: 'restore', bundleKey: K })).toThrow(/no bundle key to keep/);
        expect(() => rotateLock({ ...base, depth: 'restore', bundleKey: null, newWalletSecret: new Uint8Array(32).fill(7) })).toThrow(
            /keeps the wallet secret/
        );
        expect(() => rotateLock({ ...base, depth: 'new_words', bundleKey: K, newBundleKey: makeBundleKey() })).toThrow(/keeps the bundle key/);
        expect(() => rotateLock({ ...base, depth: 'new_lock', bundleKey: K, newBundleKey: K })).toThrow(/new bundle key/);
        expect(() => rotateLock({ ...base, depth: 'new_lock', bundleKey: K, newBundleKey: { key: K.key, kid: makeBundleKey().kid } })).toThrow(
            /new bundle key/
        );
        expect(() => rotateLock({ ...base, depth: 'new_lock', bundleKey: K, newBundleKey: { key: makeBundleKey().key, kid: K.kid } })).toThrow(
            /new bundle key/
        );
        for (const depth of ['new_words', 'new_lock'] as const) {
            expect(() => rotateLock({ ...base, depth, bundleKey: K, newWalletSecret: W.slice() })).toThrow(/must not be the old one/);
            expect(() => rotateLock({ ...base, depth, bundleKey: K, newWalletSecret: I.slice() })).toThrow(/must not be the identity secret/);
        }
        expect(() => rotateLock({ ...base, depth: 'new_key' as RotateDepth, bundleKey: K })).toThrow(/depth/);
        expect(() => rotateLock({ ...base, depth: 'new_words', bundleKey: { key: K.key, kid: 'AA' } })).toThrow(TypeError);
        expect(() => rotateLock({ ...base, depth: 'new_words', walletSecret: new Uint8Array(31), bundleKey: K })).toThrow(TypeError);
    });
});

describe('rotationCommit, at ochk.io', () => {
    const K = makeBundleKey();
    const bundle = lockBundle({ identitySecret: I, walletSecret: W, didOc: DID, bundleKey: K });
    const address = bundle.address;
    const v2 = (b: LockBundle, k: BundleKey, i: number) => lockKeyWithPasskey({ bundle: b, bundleKey: k, prfOutput: PRF[i]!, credentialId: CRED[i]! });
    const v1 = (i: number) => lockWithPasskey({ identitySecret: I, walletSecret: W, prfOutput: PRF[i]!, credentialId: CRED[i]!, didOc: DID });
    const entry = (copy: PasskeyCopy) => ({ credential_id: copy.credential_id!, copy });

    /** A v2 account with passkeys 0 and 1 and a phrase copy. */
    const v2State: LockState = { bundle, copies: [entry(v2(bundle, K, 0)), entry(v2(bundle, K, 1))], phrase: true };
    /** A v1 account with passkeys 0 and 1 and a phrase copy. */
    const v1State: LockState = { bundle: null, copies: [entry(v1(0)), entry(v1(1))], phrase: true };

    const commit = (depth: RotateDepth, state: LockState, b: unknown, copies: unknown, newCredential?: string) =>
        rotationCommit({ depth, didOc: DID, address, state, bundle: b, copies, ...(newCredential ? { newCredential } : {}) });

    it('new words on a v2 account: the new bundle under the same K; v2 copies kept; the phrase copy deleted', () => {
        const r = rotateLock({ depth: 'new_words', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: K });
        expect(commit('new_words', v2State, r.bundle, [])).toEqual({
            ok: true,
            bundle: r.bundle,
            store: [],
            remove: [],
            phrase: 'delete',
            phraseRemoved: 'clear',
        });
        // Passkey 1, never prompted, still opens the new bundle: its copy holds the same K.
        const opened = openWithPasskey(v2State.copies[1]!.copy, PRF[1]!, r.bundle);
        expect(opened.ok && [opened.identitySecret, opened.walletSecret]).toEqual([I, r.walletSecret]);
    });

    it('new words on a v1 account: K is made, the unlocking passkey gets a v2 copy, every v1 copy goes', () => {
        const r = rotateLock({ depth: 'new_words', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: null });
        const mine = entry(v2(r.bundle, r.bundleKey, 0));
        expect(commit('new_words', v1State, r.bundle, [mine])).toEqual({
            ok: true,
            bundle: r.bundle,
            store: [mine],
            remove: [ID[1]],
            phrase: 'delete',
            phraseRemoved: 'clear',
        });
        expect(commit('new_words', v1State, r.bundle, [])).toEqual({ ok: false, reason: 'last_way_in' });
    });

    it('new words keeps only the v2 copies of the same K, whatever else sits beside the bundle', () => {
        const oldK = makeBundleKey();
        const oldBundle = lockBundle({ identitySecret: I, walletSecret: W, didOc: DID, bundleKey: oldK });
        const mixed: LockState = { bundle, copies: [entry(v2(bundle, K, 0)), entry(v1(1)), entry(v2(oldBundle, oldK, 2))], phrase: true };
        const r = rotateLock({ depth: 'new_words', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: K });
        expect(commit('new_words', mixed, r.bundle, [])).toEqual({
            ok: true,
            bundle: r.bundle,
            store: [],
            remove: [ID[1], ID[2]],
            phrase: 'delete',
            phraseRemoved: 'clear',
        });
    });

    it('new lock: only the copies of K’ stay', () => {
        const r = rotateLock({ depth: 'new_lock', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: K });
        const mine = entry(v2(r.bundle, r.bundleKey, 0));
        expect(commit('new_lock', v2State, r.bundle, [mine])).toEqual({
            ok: true,
            bundle: r.bundle,
            store: [mine],
            remove: [ID[1]],
            phrase: 'delete',
            phraseRemoved: 'clear',
        });
        const both = [mine, entry(v2(r.bundle, r.bundleKey, 1))];
        const kept = commit('new_lock', v2State, r.bundle, both);
        expect(kept.ok && [kept.store, kept.remove]).toEqual([both, []]);
        expect(commit('new_lock', v2State, r.bundle, [])).toEqual({ ok: false, reason: 'last_way_in' });
        expect(commit('new_lock', v1State, r.bundle, [mine])).toMatchObject({ ok: true, remove: [ID[1]] });
    });

    it('restore: the new passkey’s copy of K’ and the phrase copy stay; every other copy goes', () => {
        const opened = openWithPhrase(lockWithPhrase({ identitySecret: I, walletSecret: W, didOc: DID }), secretToMnemonic(W));
        expect(opened.ok).toBe(true);
        const r = rotateLock({ depth: 'restore', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: null });
        const fresh = entry(v2(r.bundle, r.bundleKey, 2));
        for (const state of [v2State, v1State]) {
            expect(commit('restore', state, r.bundle, [fresh], ID[2])).toEqual({
                ok: true,
                bundle: r.bundle,
                store: [fresh],
                remove: [ID[0], ID[1]],
                phrase: 'keep',
                phraseRemoved: 'keep',
            });
        }
        // Another passkey the holder can still use comes back under K'.
        const back = entry(v2(r.bundle, r.bundleKey, 0));
        const both = commit('restore', v2State, r.bundle, [fresh, back], ID[2]);
        expect(both.ok && both.remove).toEqual([ID[1]]);
        expect(commit('restore', v2State, r.bundle, [back], ID[2])).toEqual({ ok: false, reason: 'last_way_in' });
        expect(commit('restore', { ...v2State, phrase: false }, r.bundle, [fresh], ID[2])).toEqual({ ok: false, reason: 'no_phrase' });
    });

    it('refuses a finish that does not match its depth', () => {
        const words = rotateLock({ depth: 'new_words', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: K });
        const lock = rotateLock({ depth: 'new_lock', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: K });
        const lockCopy = [entry(v2(lock.bundle, lock.bundleKey, 0))];
        expect(commit('new_words', v2State, lock.bundle, lockCopy)).toEqual({ ok: false, reason: 'depth_mismatch' });
        expect(commit('new_lock', v2State, words.bundle, [])).toEqual({ ok: false, reason: 'depth_mismatch' });
        expect(commit('restore', v2State, words.bundle, [entry(v2(words.bundle, K, 2))], ID[2])).toEqual({
            ok: false,
            reason: 'depth_mismatch',
        });
    });

    it('refuses in the README’s order: depth, then phrase, then credential', () => {
        const words = rotateLock({ depth: 'new_words', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: K });
        const noPhrase = { ...v2State, phrase: false };
        expect(commit('restore', noPhrase, words.bundle, [entry(v2(words.bundle, K, 2))], ID[2])).toEqual({
            ok: false,
            reason: 'depth_mismatch',
        });
        const restore = rotateLock({ depth: 'restore', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: null });
        const stranger = toB64url(new Uint8Array([9]));
        expect(commit('restore', noPhrase, restore.bundle, [entry(v2(restore.bundle, restore.bundleKey, 2))], stranger)).toEqual({
            ok: false,
            reason: 'no_phrase',
        });
    });

    it('refuses a copy of a passkey the account does not have, or a restore’s new one at another depth', () => {
        const r = rotateLock({ depth: 'new_lock', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: K });
        expect(commit('new_lock', v2State, r.bundle, [entry(v2(r.bundle, r.bundleKey, 2))])).toEqual({ ok: false, reason: 'unknown_credential' });
        const restore = rotateLock({ depth: 'restore', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: null });
        expect(commit('restore', v2State, restore.bundle, [entry(v2(restore.bundle, restore.bundleKey, 2))], toB64url(new Uint8Array([9])))).toEqual({
            ok: false,
            reason: 'unknown_credential',
        });
    });

    it('is malformed for a bundle or copy that is not a v2 lock of this account under the bundle’s kid', () => {
        const r = rotateLock({ depth: 'new_lock', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: K });
        const good = entry(v2(r.bundle, r.bundleKey, 0));
        const other = 'did:oc:ffffffffffffffffffffffffffffffff';
        const cases: [unknown, unknown][] = [
            [null, [good]],
            [{ ...r.bundle, extra: 1 }, [good]],
            [{ ...r.bundle, did_oc: other }, [good]],
            [r.bundle, null],
            [r.bundle, good],
            [r.bundle, [good.copy]],
            [r.bundle, [{ ...good, extra: 1 }]],
            [r.bundle, [{ ...good, credential_id: ID[1] }]],
            [r.bundle, [good, good]],
            [r.bundle, [entry(v1(0))]],
            [r.bundle, [entry(v2(bundle, K, 0))]],
            [r.bundle, [{ credential_id: ID[0], copy: { ...good.copy, did_oc: other } }]],
            [r.bundle, [{ credential_id: ID[0], copy: { ...good.copy, v: 1 } }]],
            [r.bundle, [{ credential_id: ID[0], copy: { ...good.copy, v: 3 } }]],
        ];
        for (const [b, copies] of cases) expect(commit('new_lock', v2State, b, copies)).toEqual({ ok: false, reason: 'malformed' });
        // A restore needs its new passkey named, and only a restore names one.
        const restore = rotateLock({ depth: 'restore', didOc: DID, identitySecret: I, walletSecret: W, bundleKey: null });
        const fresh = [entry(v2(restore.bundle, restore.bundleKey, 2))];
        expect(commit('restore', v2State, restore.bundle, fresh)).toEqual({ ok: false, reason: 'malformed' });
        expect(commit('new_lock', v2State, r.bundle, [good], ID[2])).toEqual({ ok: false, reason: 'malformed' });
        expect(commit('new_key' as RotateDepth, v2State, r.bundle, [good])).toEqual({ ok: false, reason: 'malformed' });
    });

    it('has the three depths of the note, in its order', () => {
        expect(ROTATE_DEPTHS).toEqual(['new_words', 'new_lock', 'restore']);
    });
});
