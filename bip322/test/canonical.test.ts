import { secp256k1 } from '@noble/curves/secp256k1';
import { describe, expect, it } from 'vitest';

import { canonicalSignature, decodeAddress, verifySignature } from '../src/index';
import corpus from './fixtures/bip322-js-6.1.8.json';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const N = secp256k1.Point.CURVE().n;
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
const bytes = (s: string) => Uint8Array.from(Buffer.from(s, 'base64'));

/** Other texts of one signature: the body re-encoded, any variant prefix kept in front. */
function reencodings(value: string): Array<[string, string]> {
    const prefix = /^(smp|ful|pof)/.exec(value)?.[0] ?? '';
    const body = value.slice(prefix.length);
    const forms: Array<[string, string]> = [
        ['url-safe', body.replace(/\+/g, '-').replace(/\//g, '_')],
        ['unpadded', body.replace(/=+$/, '')],
        ['wrapped', `${body.replace(/(.{4})/g, '$1 ').replace(/(.{40})/g, '$1\n')}\t\n`],
        ['a run of padding', `${body}==`],
    ];
    // Padding means the last character has unused low bits; set the lowest.
    const last = body.replace(/=+$/, '');
    const at = ALPHABET.indexOf(last.slice(-1));
    if (body.endsWith('=') && at >= 0 && (at & 1) === 0) {
        forms.push(['odd unused bits', `${last.slice(0, -1)}${ALPHABET[at | 1]}${body.slice(last.length)}`]);
    }
    return forms.map(([name, b]) => [name, prefix + b]);
}

describe('canonicalSignature', () => {
    it('is standard padded base64 with no prefix, and is its own canonical text', () => {
        const sig = corpus.find((c) => c.expect)!.signature;
        const c = canonicalSignature(sig)!;
        expect(c).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
        expect(c.length % 4).toBe(0);
        expect(canonicalSignature(c)).toBe(c);
        expect(canonicalSignature(`smp${c}`)).toBe(c);
    });

    it('is null for a value that does not decode, and for the variants verifySignature refuses', () => {
        for (const v of ['', ' ', 'A', 'AAAAA', 'QQ=Q', '@@@@', 'smp', 'fulAAAA', 'pofAAAA']) {
            expect(canonicalSignature(v), JSON.stringify(v)).toBeNull();
        }
    });

    it('reads smp only as the first three characters, before whitespace is dropped, as verifySignature does', () => {
        const c = corpus.find((x) => x.expect && decodeAddress(x.address)?.type === 'p2wpkh')!;
        for (const lead of [' smp', '\nsmp', 'SMP']) {
            expect(verifySignature(c.address, c.message, `${lead}${c.signature}`), JSON.stringify(lead)).toBe(false);
            expect(canonicalSignature(`${lead}${c.signature}`)).not.toBe(canonicalSignature(c.signature));
        }
    });

    it('gives text, never a throw, for a value of any size', () => {
        const big = new Uint8Array(200_000).fill(7);
        expect(canonicalSignature(b64(big))).toBe(b64(big));
        expect(verifySignature(corpus[0]!.address, corpus[0]!.message, b64(big))).toBe(false);
    });

    for (const c of corpus) {
        for (const [name, form] of reencodings(c.signature)) {
            it(`${c.label}: the ${name} text verifies as the original does and has its canonical text`, () => {
                expect(verifySignature(c.address, c.message, form)).toBe(c.expect);
                const canonical = canonicalSignature(c.signature);
                if (canonical !== null) expect(canonicalSignature(form)).toBe(canonical);
            });
        }
    }

    it(`keeps a valid signature valid in canonical form, on all ${corpus.filter((c) => c.expect).length} valid cases`, () => {
        const lost = corpus.filter((c) => {
            const canonical = c.expect ? canonicalSignature(c.signature) : null;
            return c.expect && (canonical === null || !verifySignature(c.address, c.message, canonical));
        });
        expect(lost.map((c) => c.label)).toEqual([]);
    });

    it('collapses the smp prefix on every valid simple signature, which verifies with it too', () => {
        const simple = corpus.filter(
            (c) =>
                c.expect &&
                !c.signature.startsWith('smp') &&
                bytes(c.signature).length !== 65 &&
                decodeAddress(c.address)?.type !== 'p2pkh'
        );
        expect(simple.length).toBeGreaterThan(20);
        for (const c of simple) {
            expect(verifySignature(c.address, c.message, `smp${c.signature}`), c.label).toBe(true);
            expect(canonicalSignature(`smp${c.signature}`)).toBe(canonicalSignature(c.signature));
        }
    });
});

describe('the forms a legacy BIP-137 signature takes', () => {
    const good = corpus.find((c) => c.label === 'good-p2pkh')!;
    const raw = bytes(good.signature);
    const flag = raw[0]! - 27;
    const r = raw.subarray(1, 33);
    const s = BigInt(`0x${Buffer.from(raw.subarray(33)).toString('hex')}`);
    const form = (header: number, sValue: bigint) =>
        b64(Uint8Array.from([header, ...r, ...Buffer.from(sValue.toString(16).padStart(64, '0'), 'hex')]));
    const forms = [0, 1, 2, 3].flatMap((type) => [
        form(27 + type * 4 + (flag & 3), s),
        form(27 + type * 4 + ((flag & 3) ^ 1), N - s),
    ]);

    it('verifies eight: four header bytes, each with S or n - S and the recovery parity to match', () => {
        expect(forms).toContain(good.signature);
        for (const f of forms) expect(verifySignature(good.address, good.message, f)).toBe(true);
    });

    it('gives each of them its own canonical text, since their bytes differ', () => {
        expect(new Set(forms.map(canonicalSignature)).size).toBe(8);
    });

    it('verifies no other: the recovery id is fixed by the key, and n - S needs the parity flipped', () => {
        const others = [0, 1, 2, 3].flatMap((type) => [
            form(27 + type * 4 + ((flag & 3) ^ 1), s),
            form(27 + type * 4 + (flag & 3), N - s),
            form(27 + type * 4 + ((flag & 3) ^ 2), s),
        ]);
        for (const f of others) expect(verifySignature(good.address, good.message, f)).toBe(false);
    });
});
