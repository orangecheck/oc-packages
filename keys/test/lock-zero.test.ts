import { describe, expect, it, vi } from 'vitest';

import { concat, fromB64url, toB64url } from '../src/bytes';

/** Every buffer gcm decrypts in openWithPasskey, so a test can see what is left of K when the bundle does not open. */
const opened = vi.hoisted(() => [] as Uint8Array[]);
vi.mock('@noble/ciphers/aes', async (importOriginal) => {
    const real = await importOriginal<typeof import('@noble/ciphers/aes')>();
    return {
        ...real,
        gcm: (...args: Parameters<typeof real.gcm>) => {
            const c = real.gcm(...args);
            const decrypt = c.decrypt;
            return Object.assign(c, {
                decrypt: (...d: Parameters<typeof decrypt>) => {
                    const plain = decrypt.call(c, ...d);
                    opened.push(plain);
                    return plain;
                },
            });
        },
    };
});

const { gcm } = await import('@noble/ciphers/aes');
const { bundleAad, lockBundle, lockKeyWithPasskey, makeBundleKey, openWithPasskey } = await import('../src/lock');

const I = new Uint8Array(32).fill(1);
const W = new Uint8Array(32).fill(2);
const PRF = new Uint8Array(32).fill(3);
const CRED = new Uint8Array([9, 8, 7, 6]);
const DID = 'did:oc:0123456789abcdef0123456789abcdef';

describe('openWithPasskey on a v2 copy, what it leaves of K', () => {
    const K = makeBundleKey();
    const bundle = lockBundle({ identitySecret: I, walletSecret: W, didOc: DID, bundleKey: K });
    const copy = lockKeyWithPasskey({ bundle, bundleKey: K, prfOutput: PRF, credentialId: CRED });
    const zero = (b: Uint8Array) => b.every((x) => x === 0);

    it('hands back the K it opened when the bundle opens', () => {
        opened.length = 0;
        const r = openWithPasskey(copy, PRF, bundle);
        expect(r.ok && r.bundleKey?.key).toEqual(K.key);
        expect(opened.find((b) => b.length === 32)).toBe(r.ok ? r.bundleKey?.key : undefined);
    });

    it('zeroes K when the bundle beside the copy does not open', () => {
        const flipped = fromB64url(bundle.ciphertext)!;
        flipped[0] = flipped[0]! ^ 1;
        opened.length = 0;
        expect(openWithPasskey(copy, PRF, { ...bundle, ciphertext: toB64url(flipped) })).toEqual({ ok: false, reason: 'lock_open_failed' });
        expect(opened.map((b) => b.length)).toEqual([32]);
        expect(zero(opened[0]!)).toBe(true);
    });

    it('zeroes K and what the bundle held when its I is not the bundle’s address', () => {
        const nonce = new Uint8Array(12).fill(8);
        const ct = gcm(K.key, nonce, bundleAad(bundle)).encrypt(concat(new Uint8Array(32).fill(6), W));
        opened.length = 0;
        expect(openWithPasskey(copy, PRF, { ...bundle, nonce: toB64url(nonce), ciphertext: toB64url(ct) })).toEqual({
            ok: false,
            reason: 'bundle_address_mismatch',
        });
        expect(opened.map((b) => b.length)).toEqual([32, 64]);
        expect(opened.every(zero)).toBe(true);
    });
});
