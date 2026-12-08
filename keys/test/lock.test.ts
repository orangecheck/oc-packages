import { describe, expect, it } from 'vitest';

import { gcm } from '@noble/ciphers/aes';

import { concat, fromB64url, toB64url } from '../src/bytes';
import { deriveIdentity, secretToMnemonic } from '../src/derive';
import {
    bundleAad,
    lockAad,
    lockBundle,
    lockKeyWithPasskey,
    lockWithPasskey,
    lockWithPhrase,
    makeBundleKey,
    openBundle,
    openWithPasskey,
    openWithPhrase,
    PRF_SALT,
} from '../src/lock';

const I = new Uint8Array(32).fill(1);
const W = new Uint8Array(32).fill(2);
const PRF = new Uint8Array(32).fill(3);
const CRED = new Uint8Array([9, 8, 7, 6]);
const DID = 'did:oc:0123456789abcdef0123456789abcdef';

describe('the passkey lock', () => {
    const copy = lockWithPasskey({ identitySecret: I, walletSecret: W, prfOutput: PRF, credentialId: CRED, didOc: DID });

    it('stores the context in the clear and nothing secret', () => {
        expect(copy).toMatchObject({ v: 1, method: 'passkey', did_oc: DID, address: deriveIdentity(I).address });
        expect(fromB64url(copy.credential_id!)).toEqual(CRED);
        expect(fromB64url(copy.nonce)!.length).toBe(12);
        expect(fromB64url(copy.ciphertext)!.length).toBe(64 + 16);
    });

    it('opens with its PRF output, and with nothing else', () => {
        const r = openWithPasskey(copy, PRF);
        expect(r.ok && r.identitySecret).toEqual(I);
        expect(r.ok && r.walletSecret).toEqual(W);
        expect(openWithPasskey(copy, new Uint8Array(32).fill(4))).toEqual({ ok: false, reason: 'lock_open_failed' });
    });

    it('draws a fresh nonce each time', () => {
        const again = lockWithPasskey({ identitySecret: I, walletSecret: W, prfOutput: PRF, credentialId: CRED, didOc: DID });
        expect(again.nonce).not.toBe(copy.nonce);
        expect(again.ciphertext).not.toBe(copy.ciphertext);
    });

    it('binds version, method, did:oc, credential id and address in that order', () => {
        expect(new TextDecoder().decode(lockAad(copy))).toBe(
            `oc-keys:lock:v1\nmethod: passkey\ndid_oc: ${DID}\ncredential_id: ${toB64url(CRED)}\naddress: ${copy.address}\n`
        );
    });

    it('refuses a malformed copy without throwing', () => {
        for (const bad of [
            null,
            'x',
            [],
            { ...copy, v: 2 },
            { ...copy, method: 'phrase' },
            { ...copy, extra: 1 },
            { ...copy, nonce: toB64url(new Uint8Array(11)) },
            { ...copy, nonce: `${copy.nonce}=` },
            { ...copy, credential_id: '' },
            { ...copy, did_oc: DID.toUpperCase() },
            { ...copy, address: copy.address.toUpperCase() },
        ]) {
            expect(openWithPasskey(bad, PRF)).toEqual({ ok: false, reason: 'malformed' });
        }
        expect(openWithPasskey(copy, new Uint8Array(31))).toEqual({ ok: false, reason: 'malformed' });
    });

    it('refuses to lock bad inputs', () => {
        const base = { identitySecret: I, walletSecret: W, prfOutput: PRF, credentialId: CRED, didOc: DID };
        expect(() => lockWithPasskey({ ...base, walletSecret: I })).toThrow(/must not be the identity secret/);
        expect(() => lockWithPasskey({ ...base, didOc: 'did:oc:xyz' })).toThrow(TypeError);
        expect(() => lockWithPasskey({ ...base, prfOutput: new Uint8Array(16) })).toThrow(TypeError);
        expect(() => lockWithPasskey({ ...base, credentialId: new Uint8Array(0) })).toThrow(TypeError);
        expect(() => lockWithPasskey({ ...base, identitySecret: new Uint8Array(31) })).toThrow(TypeError);
    });

    it('asks every passkey for one fixed PRF input', () => {
        expect(PRF_SALT.length).toBe(32);
    });
});

describe('the phrase lock', () => {
    const copy = lockWithPhrase({ identitySecret: I, walletSecret: W, didOc: DID });
    const phrase = secretToMnemonic(W);

    it('locks only I; the phrase itself is W', () => {
        expect(copy.method).toBe('phrase');
        expect('credential_id' in copy).toBe(false);
        expect(fromB64url(copy.ciphertext)!.length).toBe(32 + 16);
        const r = openWithPhrase(copy, phrase);
        expect(r.ok && r.identitySecret).toEqual(I);
        expect(r.ok && r.walletSecret).toEqual(W);
    });

    it('refuses other words, bad words and a passkey copy', () => {
        expect(openWithPhrase(copy, secretToMnemonic(new Uint8Array(32).fill(5)))).toEqual({
            ok: false,
            reason: 'lock_open_failed',
        });
        expect(openWithPhrase(copy, 'not a phrase')).toEqual({ ok: false, reason: 'phrase_invalid' });
        const passkeyCopy = lockWithPasskey({ identitySecret: I, walletSecret: W, prfOutput: PRF, credentialId: CRED, didOc: DID });
        expect(openWithPhrase(passkeyCopy, phrase)).toEqual({ ok: false, reason: 'malformed' });
        expect(openWithPasskey(copy, PRF)).toEqual({ ok: false, reason: 'malformed' });
    });
});

describe('the v2 lock: one bundle under K, and each passkey copy holds K', () => {
    const K = makeBundleKey();
    const bundle = lockBundle({ identitySecret: I, walletSecret: W, didOc: DID, bundleKey: K });
    const copy = lockKeyWithPasskey({ bundle, bundleKey: K, prfOutput: PRF, credentialId: CRED });

    it('draws K and its 16-byte id at random', () => {
        const again = makeBundleKey();
        expect(K.key.length).toBe(32);
        expect(fromB64url(K.kid)!.length).toBe(16);
        expect(again.kid).not.toBe(K.kid);
        expect(again.key).not.toEqual(K.key);
    });

    it('stores the context in the clear and nothing secret', () => {
        expect(bundle).toMatchObject({ v: 2, did_oc: DID, address: deriveIdentity(I).address, kid: K.kid });
        expect(Object.keys(bundle).sort()).toEqual(['address', 'ciphertext', 'did_oc', 'kid', 'nonce', 'v']);
        expect(fromB64url(bundle.ciphertext)!.length).toBe(64 + 16);
        expect(copy).toMatchObject({ v: 2, method: 'passkey', did_oc: DID, address: bundle.address, kid: K.kid });
        expect(fromB64url(copy.credential_id)).toEqual(CRED);
        expect(fromB64url(copy.ciphertext)!.length).toBe(32 + 16);
    });

    it('binds v1’s lines under a v2 header, then the kid; the bundle binds its own', () => {
        expect(new TextDecoder().decode(lockAad(copy))).toBe(
            `oc-keys:lock:v2\nmethod: passkey\ndid_oc: ${DID}\ncredential_id: ${toB64url(CRED)}\naddress: ${copy.address}\nkid: ${K.kid}\n`
        );
        expect(new TextDecoder().decode(bundleAad(bundle))).toBe(`oc-keys:bundle:v2\ndid_oc: ${DID}\naddress: ${bundle.address}\nkid: ${K.kid}\n`);
    });

    it('opens with the passkey to {I, W} and K', () => {
        const r = openWithPasskey(copy, PRF, bundle);
        expect(r.ok && [r.identitySecret, r.walletSecret]).toEqual([I, W]);
        expect(r.ok && r.bundleKey).toEqual(K);
        const b = openBundle(bundle, K);
        expect(b.ok && [b.identitySecret, b.walletSecret]).toEqual([I, W]);
    });

    it('opens a v1 copy as before, with no K, whatever bundle is beside it', () => {
        const v1 = lockWithPasskey({ identitySecret: I, walletSecret: W, prfOutput: PRF, credentialId: CRED, didOc: DID });
        for (const r of [openWithPasskey(v1, PRF), openWithPasskey(v1, PRF, bundle)]) {
            expect(r.ok && [r.identitySecret, r.walletSecret, r.bundleKey]).toEqual([I, W, null]);
        }
    });

    it('refuses a v2 copy with no bundle, or a bundle of another K, account or address', () => {
        expect(openWithPasskey(copy, PRF)).toEqual({ ok: false, reason: 'malformed' });
        expect(openWithPasskey(copy, PRF, null)).toEqual({ ok: false, reason: 'malformed' });
        const other = makeBundleKey();
        const elsewhere = lockBundle({ identitySecret: I, walletSecret: W, didOc: DID, bundleKey: other });
        expect(openWithPasskey(copy, PRF, elsewhere)).toEqual({ ok: false, reason: 'bundle_mismatch' });
        expect(openBundle(bundle, other)).toEqual({ ok: false, reason: 'bundle_mismatch' });
        const otherDid = 'did:oc:ffffffffffffffffffffffffffffffff';
        expect(openWithPasskey(copy, PRF, { ...bundle, did_oc: otherDid })).toEqual({ ok: false, reason: 'bundle_mismatch' });
        expect(openWithPasskey({ ...copy, did_oc: otherDid }, PRF, { ...bundle, did_oc: otherDid })).toEqual({
            ok: false,
            reason: 'lock_open_failed',
        });
    });

    it('refuses another passkey, and a copy or bundle changed in any bound field', () => {
        expect(openWithPasskey(copy, new Uint8Array(32).fill(4), bundle)).toEqual({ ok: false, reason: 'lock_open_failed' });
        // The same kid on both, so the pair still names one K, but neither was sealed under it.
        const kid = toB64url(new Uint8Array(16).fill(1));
        expect(openWithPasskey({ ...copy, kid }, PRF, { ...bundle, kid })).toEqual({ ok: false, reason: 'lock_open_failed' });
        expect(openWithPasskey({ ...copy, credential_id: toB64url(new Uint8Array([1])) }, PRF, bundle)).toEqual({
            ok: false,
            reason: 'lock_open_failed',
        });
        // K opens the copy, but the bundle's ciphertext was changed.
        const flipped = fromB64url(bundle.ciphertext)!;
        flipped[0] = flipped[0]! ^ 1;
        expect(openWithPasskey(copy, PRF, { ...bundle, ciphertext: toB64url(flipped) })).toEqual({ ok: false, reason: 'lock_open_failed' });
    });

    it('is bundle_address_mismatch when the I inside is not the bundle’s address', () => {
        // Sealed correctly under K and the bundle's own fields, with another I inside.
        const nonce = new Uint8Array(12).fill(8);
        const ct = gcm(K.key, nonce, bundleAad(bundle)).encrypt(concat(new Uint8Array(32).fill(6), W));
        const forged = { ...bundle, nonce: toB64url(nonce), ciphertext: toB64url(ct) };
        expect(openBundle(forged, K)).toEqual({ ok: false, reason: 'bundle_address_mismatch' });
        expect(openWithPasskey(copy, PRF, forged)).toEqual({ ok: false, reason: 'bundle_address_mismatch' });
    });

    it('refuses a malformed copy or bundle without throwing', () => {
        for (const bad of [
            { ...copy, kid: undefined },
            { ...copy, kid: toB64url(new Uint8Array(15)) },
            { ...copy, method: 'phrase' },
            { ...copy, extra: 1 },
            { ...copy, nonce: toB64url(new Uint8Array(11)) },
        ]) {
            expect(openWithPasskey(bad, PRF, bundle)).toEqual({ ok: false, reason: 'malformed' });
        }
        for (const bad of [null, 'x', [bundle], { ...bundle, v: 1 }, { ...bundle, extra: 1 }, { ...bundle, kid: 'AA' }, { ...bundle, method: 'passkey' }]) {
            expect(openWithPasskey(copy, PRF, bad)).toEqual({ ok: false, reason: 'malformed' });
            expect(openBundle(bad, K)).toEqual({ ok: false, reason: 'malformed' });
        }
        expect(openBundle(bundle, { key: new Uint8Array(31), kid: K.kid })).toEqual({ ok: false, reason: 'malformed' });
        expect(openWithPhrase(bundle, secretToMnemonic(W))).toEqual({ ok: false, reason: 'malformed' });
    });

    it('refuses to lock bad inputs, or K under a passkey for a bundle K does not open', () => {
        const base = { identitySecret: I, walletSecret: W, didOc: DID, bundleKey: K };
        expect(() => lockBundle({ ...base, walletSecret: I })).toThrow(/must not be the identity secret/);
        expect(() => lockBundle({ ...base, bundleKey: { key: I, kid: K.kid } })).toThrow(/its own draw/);
        expect(() => lockBundle({ ...base, bundleKey: { key: W, kid: K.kid } })).toThrow(/its own draw/);
        expect(() => lockBundle({ ...base, bundleKey: { key: K.key, kid: 'AA' } })).toThrow(TypeError);
        expect(() => lockBundle({ ...base, bundleKey: { key: new Uint8Array(16), kid: K.kid } })).toThrow(TypeError);
        const other = makeBundleKey();
        expect(() => lockKeyWithPasskey({ bundle, bundleKey: other, prfOutput: PRF, credentialId: CRED })).toThrow(/does not open the bundle/);
        expect(() => lockKeyWithPasskey({ bundle, bundleKey: { ...K, kid: other.kid }, prfOutput: PRF, credentialId: CRED })).toThrow(
            /does not open the bundle/
        );
        expect(() => lockKeyWithPasskey({ bundle, bundleKey: K, prfOutput: PRF, credentialId: new Uint8Array(0) })).toThrow(TypeError);
        expect(() => lockKeyWithPasskey({ bundle, bundleKey: K, prfOutput: new Uint8Array(16), credentialId: CRED })).toThrow(TypeError);
    });

    it('leaves the phrase copy as v1: I under W, which never reveals K', () => {
        const phrase = lockWithPhrase({ identitySecret: I, walletSecret: W, didOc: DID });
        const r = openWithPhrase(phrase, secretToMnemonic(W));
        expect(r.ok && [r.identitySecret, r.walletSecret, r.bundleKey]).toEqual([I, W, null]);
    });
});
