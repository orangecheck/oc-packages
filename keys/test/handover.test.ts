import { Aes256Gcm, CipherSuite, DhkemX25519HkdfSha256 as NativeDhkem, HkdfSha256 } from '@hpke/core';
import { DhkemX25519HkdfSha256 } from '@hpke/dhkem-x25519';
import { describe, expect, it, vi } from 'vitest';

import { fromB64url, fromHex, toB64url, toHex, utf8 } from '../src/bytes';
import { deriveIdentity } from '../src/derive';
import {
    CUSTODY_SEAL_INFO,
    custodySealAad,
    forgetFrameKey,
    HANDOVER_INFO,
    handoverAad,
    newFrameKey,
    openCustodySeal,
    openHandover,
    sealCustody,
    sealCustodyWith,
    sealHandover,
    sealHandoverWith,
    type CustodySeal,
    type HandoverFields,
} from '../src/handover';
import CFRG from './hpke-cfrg-vector.json';

const SUITE = new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() });
/** WebCrypto's X25519, as ochk.io's custody seal uses it. */
const NATIVE = new CipherSuite({ kem: new NativeDhkem(), kdf: new HkdfSha256(), aead: new Aes256Gcm() });
const hex = (s: string) => fromHex(s)!;
const bytes = (b: ArrayBuffer) => new Uint8Array(b);

const I = new Uint8Array(32).fill(1);
const I_OTHER = new Uint8Array(32).fill(2);
const DID = 'did:oc:0123456789abcdef0123456789abcdef';
const ADDRESS = deriveIdentity(I).address;
const OTHER_ADDRESS = deriveIdentity(I_OTHER).address;

async function keyPair(seed: number) {
    const pair = await SUITE.kem.deriveKeyPair(new Uint8Array(32).fill(seed));
    return {
        privateKey: bytes(await SUITE.kem.serializePrivateKey(pair.privateKey)),
        publicKey: toB64url(bytes(await SUITE.kem.serializePublicKey(pair.publicKey))),
    };
}

describe('the HPKE library, at its pinned versions', () => {
    it('is RFC 9180 for this suite: the CFRG base-mode vector for X25519, HKDF-SHA256, AES-256-GCM', async () => {
        const e = CFRG.entry;
        expect([e.mode, e.kem_id, e.kdf_id, e.aead_id]).toEqual([0, 0x20, 0x01, 0x02]);
        expect([SUITE.kem.id, SUITE.kdf.id, SUITE.aead.id]).toEqual([e.kem_id, e.kdf_id, e.aead_id]);
        const recipient = await SUITE.kem.deriveKeyPair(hex(e.ikmR));
        expect(toHex(bytes(await SUITE.kem.serializePublicKey(recipient.publicKey)))).toBe(e.pkRm);
        const first = e.encryptions[0]!;
        const sealed = await SUITE.seal(
            { recipientPublicKey: recipient.publicKey, info: hex(e.info), ekm: hex(e.ikmE) },
            hex(first.pt),
            hex(first.aad)
        );
        expect(toHex(bytes(sealed.enc))).toBe(e.enc);
        expect(toHex(bytes(sealed.ct))).toBe(first.ct);
    });
});

describe('the custody seal the opener opens', () => {
    const KID = 'kx-1';
    const bound = { didOc: DID, address: ADDRESS };
    async function sealed(secret: Uint8Array, aad: Uint8Array): Promise<{ seal: CustodySeal; key: Uint8Array }> {
        const k = await keyPair(7);
        const recipientPublicKey = await SUITE.kem.deserializePublicKey(fromB64url(k.publicKey)!);
        const { enc, ct } = await SUITE.seal({ recipientPublicKey, info: utf8('oc-custody:v1') }, secret, aad);
        return { seal: { v: 1, kid: KID, enc: toB64url(bytes(enc)), ct: toB64url(bytes(ct)) }, key: k.privateKey };
    }

    it('binds the seal by length-prefixed fields, as ochk.io seals it', () => {
        const u32 = (n: number) => [0, 0, 0, n];
        const field = (s: string) => [...u32(utf8(s).length), ...utf8(s)];
        expect([...custodySealAad({ didOc: DID, address: ADDRESS, kid: KID })]).toEqual([
            ...field('oc-custody-seal:v1'),
            ...field(DID),
            ...field(ADDRESS),
            ...field(KID),
        ]);
    });

    it('opens to I with the private key its kid names', async () => {
        const { seal, key } = await sealed(I, custodySealAad({ ...bound, kid: KID }));
        const r = await openCustodySeal(seal, key, bound);
        expect(r.ok && toHex(r.identitySecret)).toBe(toHex(I));
    });

    it('refuses a seal bound to another account, address or kid', async () => {
        const { seal, key } = await sealed(I, custodySealAad({ ...bound, kid: KID }));
        const refused = { ok: false, reason: 'open_failed' };
        const otherDid = 'did:oc:fedcba9876543210fedcba9876543210';
        expect(await openCustodySeal(seal, key, { didOc: otherDid, address: ADDRESS })).toEqual(refused);
        expect(await openCustodySeal(seal, key, { didOc: DID, address: OTHER_ADDRESS })).toEqual(refused);
        expect(await openCustodySeal({ ...seal, kid: 'kx-2' }, key, bound)).toEqual(refused);
        expect(await openCustodySeal(seal, (await keyPair(8)).privateKey, bound)).toEqual(refused);
    });

    it('refuses a seal whose I is not the address it is bound to', async () => {
        const { seal, key } = await sealed(I_OTHER, custodySealAad({ ...bound, kid: KID }));
        expect(await openCustodySeal(seal, key, bound)).toEqual({ ok: false, reason: 'bundle_address_mismatch' });
    });

    it('refuses a seal that opens to anything but 32 bytes, such as I and W together', async () => {
        for (const secret of [new Uint8Array([...I, ...I_OTHER]), I.slice(0, 31)]) {
            const { seal, key } = await sealed(secret, custodySealAad({ ...bound, kid: KID }));
            expect(await openCustodySeal(seal, key, bound)).toEqual({ ok: false, reason: 'malformed' });
        }
    });

    it('refuses what is not a seal of this version', async () => {
        const { seal, key } = await sealed(I, custodySealAad({ ...bound, kid: KID }));
        const cases: unknown[] = [
            { ...seal, v: 2 },
            { ...seal, extra: 1 },
            { v: 1, kid: KID, enc: seal.enc },
            { ...seal, kid: 'Bad Kid' },
            { ...seal, enc: seal.enc + '=' },
            { ...seal, enc: toB64url(fromB64url(seal.enc)!.slice(0, 31)) },
            null,
        ];
        const malformed = { ok: false, reason: 'malformed' };
        for (const c of cases) expect(await openCustodySeal(c as CustodySeal, key, bound)).toEqual(malformed);
        expect(await openCustodySeal(seal, key.slice(0, 31), bound)).toEqual(malformed);
        expect(await openCustodySeal(seal, key, { didOc: 'did:oc:x', address: ADDRESS })).toEqual(malformed);
    });
});

describe('sealing to a custody seal key: ochk.io, and the re-seal to a new kid', () => {
    const bound = { didOc: DID, address: ADDRESS };
    const sealKey = async (seed: number, kid: string) => {
        const k = await keyPair(seed);
        return { kid, publicKey: fromB64url(k.publicKey)!, privateKey: k.privateKey };
    };

    it("seals I so that the new kid's key opens it, and the old key or another kid nothing", async () => {
        const [oldKey, newKey] = [await sealKey(7, 'kx-1'), await sealKey(8, 'kx-2')];
        const seal = await sealCustody(I, newKey, bound);
        expect(Object.keys(seal)).toEqual(['v', 'kid', 'enc', 'ct']);
        expect([seal.v, seal.kid]).toEqual([1, 'kx-2']);
        const r = await openCustodySeal(seal, newKey.privateKey, bound);
        expect(r.ok && toHex(r.identitySecret)).toBe(toHex(I));
        const refused = { ok: false, reason: 'open_failed' };
        expect(await openCustodySeal(seal, oldKey.privateKey, bound)).toEqual(refused);
        expect(await openCustodySeal({ ...seal, kid: 'kx-1' }, newKey.privateKey, bound)).toEqual(refused);
    });

    it("is what WebCrypto's X25519 opens, the suite ochk.io seals with", async () => {
        const k = await sealKey(9, 'test-1');
        const seal = await sealCustody(I, k, bound);
        const opened = await NATIVE.open(
            {
                recipientKey: await NATIVE.kem.deserializePrivateKey(k.privateKey),
                enc: fromB64url(seal.enc)!,
                info: utf8(CUSTODY_SEAL_INFO),
            },
            fromB64url(seal.ct)!,
            custodySealAad({ ...bound, kid: 'test-1' })
        );
        expect(toHex(bytes(opened))).toBe(toHex(I));
    });

    it('never seals a key that is not the address it is bound to, nor to a bad kid, key or binding', async () => {
        const k = await sealKey(7, 'kx-1');
        await expect(sealCustody(I_OTHER, k, bound)).rejects.toThrow('does not derive this address');
        for (const secret of [I.slice(0, 31), new Uint8Array([...I, ...I_OTHER])]) {
            await expect(sealCustody(secret, k, bound)).rejects.toThrow('identity secret must be 32 bytes');
        }
        for (const key of [
            { ...k, kid: 'Bad Kid' },
            { ...k, kid: '' },
            { ...k, publicKey: k.publicKey.slice(0, 31) },
            { kid: 'kx-1', publicKey: toB64url(k.publicKey) },
            { kid: 'kx-1', publicKey: 'A'.repeat(32) },
            { kid: 'kx-1', publicKey: Array.from(k.publicKey) },
        ]) {
            await expect(sealCustody(I, key as never, bound)).rejects.toThrow(TypeError);
        }
        for (const b of [{ ...bound, didOc: 'did:oc:x' }, { ...bound, address: 'tb1qnotmainnet' }]) {
            await expect(sealCustody(I, k, b)).rejects.toThrow(TypeError);
        }
    });

    it('draws a fresh encapsulation every time; only the vectors fix one, never through sealCustody', async () => {
        const k = await sealKey(7, 'kx-1');
        const ikm = new Uint8Array(32).fill(4);
        const loose = sealCustody as (...args: unknown[]) => Promise<CustodySeal>;
        const [a, b] = [await loose(I, k, bound, ikm), await loose(I, k, bound, ikm)];
        expect(a.enc).not.toBe(b.enc);
        expect(sealCustody).toHaveLength(3);
        expect(await sealCustodyWith(I, k, bound, ikm)).toEqual(await sealCustodyWith(I, k, bound, ikm));
    });
});

describe('the handover', () => {
    const BINDING = 'ab'.repeat(32);
    const TAKEOVER = '6f1e2d3c-4b5a-4978-8796-a5b4c3d2e1f0';
    const frame = keyPair(9);
    const fields = async (): Promise<HandoverFields> => ({
        didOc: DID,
        address: ADDRESS,
        binding: BINDING,
        takeoverId: TAKEOVER,
        frameKey: (await frame).publicKey,
    });

    it('binds the handover by the lines the frame rebuilds', async () => {
        const f = await fields();
        expect(new TextDecoder().decode(handoverAad(f))).toBe(
            'oc-keys:handover:v1\n' +
                `did_oc: ${DID}\n` +
                `address: ${ADDRESS}\n` +
                `binding: ${BINDING}\n` +
                `takeover_id: ${TAKEOVER}\n` +
                `frame_key: ${f.frameKey}\n`
        );
    });

    it('opens in the frame to I, and to nothing else', async () => {
        const f = await fields();
        const h = await sealHandover(I, f);
        expect(Object.keys(h).sort()).toEqual(['ciphertext', 'enc']);
        expect(fromB64url(h.ciphertext)!.length).toBe(32 + 16);
        const r = await openHandover(h, (await frame).privateKey, f);
        expect(r.ok && toHex(r.identitySecret)).toBe(toHex(I));
    });

    it('refuses when any line it is bound to says something else', async () => {
        const f = await fields();
        const h = await sealHandover(I, f);
        const key = (await frame).privateKey;
        const changed: Partial<HandoverFields>[] = [
            { didOc: 'did:oc:fedcba9876543210fedcba9876543210' },
            { address: OTHER_ADDRESS },
            { binding: 'cd'.repeat(32) },
            { takeoverId: '00000000-0000-4000-8000-000000000000' },
            { frameKey: (await keyPair(10)).publicKey },
        ];
        for (const c of changed) expect(await openHandover(h, key, { ...f, ...c })).toEqual({ ok: false, reason: 'open_failed' });
    });

    it('refuses another key, a changed ciphertext, and a swapped encapsulation', async () => {
        const f = await fields();
        const h = await sealHandover(I, f);
        const other = await sealHandover(I, f);
        const key = (await frame).privateKey;
        expect(await openHandover(h, (await keyPair(10)).privateKey, f)).toEqual({ ok: false, reason: 'open_failed' });
        const ct = fromB64url(h.ciphertext)!;
        ct[0]! ^= 1;
        expect(await openHandover({ ...h, ciphertext: toB64url(ct) }, key, f)).toEqual({ ok: false, reason: 'open_failed' });
        expect(await openHandover({ ...h, enc: other.enc }, key, f)).toEqual({ ok: false, reason: 'open_failed' });
    });

    it('refuses a handover whose I is not the address it is bound to', async () => {
        const f = await fields();
        const { enc, ct } = await SUITE.seal(
            { recipientPublicKey: await SUITE.kem.deserializePublicKey(fromB64url(f.frameKey)!), info: utf8('oc-keys:handover:v1') },
            I_OTHER,
            handoverAad(f)
        );
        const h = { enc: toB64url(bytes(enc)), ciphertext: toB64url(bytes(ct)) };
        expect(await openHandover(h, (await frame).privateKey, f)).toEqual({ ok: false, reason: 'bundle_address_mismatch' });
    });

    it('refuses what is not a handover, and fields that are not well formed', async () => {
        const f = await fields();
        const h = await sealHandover(I, f);
        const key = (await frame).privateKey;
        const shortEnc = { ...h, enc: toB64url(fromB64url(h.enc)!.slice(0, 31)) };
        for (const c of [{ ...h, extra: 1 }, { enc: h.enc }, { ...h, enc: 7 }, shortEnc, null] as unknown[]) {
            expect(await openHandover(c as never, key, f)).toEqual({ ok: false, reason: 'malformed' });
        }
        const bad: Partial<HandoverFields>[] = [
            { didOc: 'did:oc:0123' },
            { address: 'tb1qexample' },
            { binding: 'AB'.repeat(32) },
            { takeoverId: TAKEOVER.toUpperCase() },
            { frameKey: toB64url(new Uint8Array(31)) },
        ];
        for (const b of bad) {
            expect(await openHandover(h, key, { ...f, ...b })).toEqual({ ok: false, reason: 'malformed' });
            await expect(sealHandover(I, { ...f, ...b })).rejects.toThrow(TypeError);
        }
    });

    it('never seals a key that is not the address it names', async () => {
        await expect(sealHandover(I_OTHER, await fields())).rejects.toThrow('does not derive this address');
        await expect(sealHandover(I.slice(0, 31), await fields())).rejects.toThrow(TypeError);
    });

    it('draws a fresh encapsulation every time; only the vectors fix one, never through sealHandover', async () => {
        const f = await fields();
        const ikm = new Uint8Array(32).fill(11);
        const loose = sealHandover as (...args: unknown[]) => Promise<unknown>;
        const [a, b] = [(await loose(I, f, ikm)) as { enc: string }, (await loose(I, f, ikm)) as { enc: string }];
        expect(a.enc).not.toBe(b.enc);
        expect(sealHandover).toHaveLength(2);
        const [c, d] = [await sealHandoverWith(I, f, ikm), await sealHandoverWith(I, f, ikm)];
        expect(c).toEqual(d);
    });

    it('takes a private key as its 32 bytes or as newFrameKey made it; any other key object is malformed', async () => {
        const f = await fields();
        const h = await sealHandover(I, f);
        const raw = (await frame).privateKey;
        const recipientPublicKey = await SUITE.kem.deserializePublicKey(fromB64url((await frame).publicKey)!);
        const aad = custodySealAad({ didOc: DID, address: ADDRESS, kid: 'kx-1' });
        const sealed = await SUITE.seal({ recipientPublicKey, info: utf8(CUSTODY_SEAL_INFO) }, I, aad);
        const [enc, ct] = [toB64url(bytes(sealed.enc)), toB64url(bytes(sealed.ct))];
        const seal: CustodySeal = { v: 1, kid: 'kx-1', enc, ct };
        const bound = { didOc: DID, address: ADDRESS };
        expect((await openHandover(h, raw, f)).ok).toBe(true);
        expect((await openCustodySeal(seal, raw, bound)).ok).toBe(true);
        const pkcs8 = new Uint8Array([...fromHex('302e020100300506032b656e04220420')!, ...raw]);
        const others: unknown[] = [
            await NATIVE.kem.deserializePrivateKey(raw),
            await globalThis.crypto.subtle.importKey('pkcs8', pkcs8, { name: 'X25519' }, false, ['deriveBits']),
            await SUITE.kem.deserializePrivateKey(raw),
            {},
            'key',
        ];
        const malformed = { ok: false, reason: 'malformed' };
        for (const k of others) {
            expect(await openHandover(h, k as never, f)).toEqual(malformed);
            expect(await openCustodySeal(seal, k as never, bound)).toEqual(malformed);
        }
        expect(await openCustodySeal(seal, (await newFrameKey()).privateKey as never, bound)).toEqual(malformed);
    });

    it("opens with the frame's own key from newFrameKey", async () => {
        const k = await newFrameKey();
        expect(fromB64url(k.publicKey)!.length).toBe(32);
        const f = { ...(await fields()), frameKey: k.publicKey };
        const r = await openHandover(await sealHandover(I, f), k.privateKey, f);
        expect(r.ok && toHex(r.identitySecret)).toBe(toHex(I));
        expect((await newFrameKey()).publicKey).not.toBe(k.publicKey);
    });

    it('opens nothing with a frame key once it is forgotten, and zeroes its bytes', async () => {
        const k = await newFrameKey();
        const kept = await newFrameKey();
        const f = { ...(await fields()), frameKey: k.publicKey };
        const g = { ...(await fields()), frameKey: kept.publicKey };
        const h = await sealHandover(I, f);
        const opened = await openHandover(h, k.privateKey, f);
        expect(opened.ok && toHex(opened.identitySecret)).toBe(toHex(I));
        // The pure KEM keeps the key's bytes in its `key` field: this fails if a release moves them.
        const raw = (k.privateKey as unknown as { key: Uint8Array }).key;
        expect(raw).toBeInstanceOf(Uint8Array);
        expect(raw.length).toBe(32);
        expect(raw.some((b) => b !== 0)).toBe(true);
        forgetFrameKey(k.privateKey);
        expect(raw.every((b) => b === 0)).toBe(true);
        expect(await openHandover(h, k.privateKey, f)).toEqual({ ok: false, reason: 'malformed' });
        forgetFrameKey(k.privateKey);
        expect(await openHandover(h, k.privateKey, f)).toEqual({ ok: false, reason: 'malformed' });
        const other = await openHandover(await sealHandover(I, g), kept.privateKey, g);
        expect(other.ok && toHex(other.identitySecret)).toBe(toHex(I));
    });

    it('leaves an object it did not make as it is', async () => {
        const stranger = { key: new Uint8Array(32).fill(7) };
        forgetFrameKey(stranger as never);
        expect(stranger.key.every((b) => b === 7)).toBe(true);
        forgetFrameKey(new Uint8Array(32).fill(7) as never);
    });
});

describe('the X25519 the handover runs on', () => {
    const named = (a: unknown) => (typeof a === 'string' ? a : (a as { name?: string } | null)?.name);
    const refused = () => Promise.reject(new DOMException('X25519 is not supported', 'NotSupportedError'));

    /** Runs `body` with WebCrypto refusing X25519, as a browser without it does. */
    async function withoutWebCryptoX25519(body: () => Promise<void>) {
        const subtle = globalThis.crypto.subtle;
        type Call = (...args: unknown[]) => Promise<unknown>;
        /** `method` refuses X25519 when its algorithm is argument `at`, and otherwise does what it did. */
        const refuse = (method: 'generateKey' | 'importKey' | 'deriveBits', at: number) => {
            const real = (subtle[method] as unknown as Call).bind(subtle);
            return vi
                .spyOn(subtle, method)
                .mockImplementation(((...args: unknown[]) => (named(args[at]) === 'X25519' ? refused() : real(...args))) as never);
        };
        const spies = [refuse('generateKey', 0), refuse('importKey', 2), refuse('deriveBits', 0)];
        try {
            await body();
        } finally {
            for (const s of spies) s.mockRestore();
        }
    }

    it('needs no WebCrypto X25519: the frame makes its key and opens, and the opener opens and seals', async () => {
        const sealKey = await keyPair(7);
        const aad = custodySealAad({ didOc: DID, address: ADDRESS, kid: 'test-1' });
        const made = await NATIVE.seal(
            {
                recipientPublicKey: await NATIVE.kem.deserializePublicKey(fromB64url(sealKey.publicKey)!),
                info: utf8(CUSTODY_SEAL_INFO),
            },
            I,
            aad
        );
        const seal: CustodySeal = { v: 1, kid: 'test-1', enc: toB64url(bytes(made.enc)), ct: toB64url(bytes(made.ct)) };
        await withoutWebCryptoX25519(async () => {
            // The control: WebCrypto's own X25519 is refused here.
            await expect(NATIVE.kem.generateKeyPair()).rejects.toThrow();
            const frame = await newFrameKey();
            const opened = await openCustodySeal(seal, sealKey.privateKey, { didOc: DID, address: ADDRESS });
            expect(opened.ok && toHex(opened.identitySecret)).toBe(toHex(I));
            const f: HandoverFields = {
                didOc: DID,
                address: ADDRESS,
                binding: 'ab'.repeat(32),
                takeoverId: '6f1e2d3c-4b5a-4978-8796-a5b4c3d2e1f0',
                frameKey: frame.publicKey,
            };
            const r = await openHandover(await sealHandover(I, f), frame.privateKey, f);
            expect(r.ok && toHex(r.identitySecret)).toBe(toHex(I));
        });
    });

    it("is the same HPKE as WebCrypto's on the wire, so ochk.io's seal and the frame interoperate", async () => {
        const k = await keyPair(5);
        const ikm = new Uint8Array(32).fill(3);
        const info = utf8(HANDOVER_INFO);
        const ours = await SUITE.seal(
            { recipientPublicKey: await SUITE.kem.deserializePublicKey(fromB64url(k.publicKey)!), info, ekm: ikm },
            I,
            utf8('aad')
        );
        const theirs = await NATIVE.seal(
            { recipientPublicKey: await NATIVE.kem.deserializePublicKey(fromB64url(k.publicKey)!), info, ekm: ikm },
            I,
            utf8('aad')
        );
        expect([toHex(bytes(ours.enc)), toHex(bytes(ours.ct))]).toEqual([toHex(bytes(theirs.enc)), toHex(bytes(theirs.ct))]);
        const opened = await NATIVE.open(
            { recipientKey: await NATIVE.kem.deserializePrivateKey(k.privateKey), enc: ours.enc, info },
            ours.ct,
            utf8('aad')
        );
        expect(toHex(bytes(opened))).toBe(toHex(I));
    });
});

