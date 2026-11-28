import { Aes256Gcm, CipherSuite, DhkemX25519HkdfSha256, HkdfSha256 } from '@hpke/core';
import { describe, expect, it } from 'vitest';

import { fromB64url, fromHex, toB64url, toHex, utf8 } from '../src/bytes';
import { deriveIdentity } from '../src/derive';
import {
    custodySealAad,
    handoverAad,
    newFrameKey,
    openCustodySeal,
    openHandover,
    sealHandover,
    type CustodySeal,
    type HandoverFields,
} from '../src/handover';
import CFRG from './hpke-cfrg-vector.json';

const SUITE = new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() });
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

describe('the HPKE library, at its pinned version', () => {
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
            null,
        ];
        const malformed = { ok: false, reason: 'malformed' };
        for (const c of cases) expect(await openCustodySeal(c as CustodySeal, key, bound)).toEqual(malformed);
        expect(await openCustodySeal(seal, key.slice(0, 31), bound)).toEqual(malformed);
        expect(await openCustodySeal(seal, key, { didOc: 'did:oc:x', address: ADDRESS })).toEqual(malformed);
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
        for (const c of [{ ...h, extra: 1 }, { enc: h.enc }, { ...h, enc: 7 }, null] as unknown[]) {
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

    it('draws a fresh encapsulation every time unless a vector fixes it', async () => {
        const f = await fields();
        const [a, b] = [await sealHandover(I, f), await sealHandover(I, f)];
        expect(a.enc).not.toBe(b.enc);
        const ikm = new Uint8Array(32).fill(11);
        const [c, d] = [await sealHandover(I, f, ikm), await sealHandover(I, f, ikm)];
        expect(c).toEqual(d);
    });

    it("opens with the frame's own CryptoKey from newFrameKey", async () => {
        const k = await newFrameKey();
        expect(fromB64url(k.publicKey)!.length).toBe(32);
        const f = { ...(await fields()), frameKey: k.publicKey };
        const r = await openHandover(await sealHandover(I, f), k.privateKey, f);
        expect(r.ok && toHex(r.identitySecret)).toBe(toHex(I));
        expect((await newFrameKey()).publicKey).not.toBe(k.publicKey);
    });
});
