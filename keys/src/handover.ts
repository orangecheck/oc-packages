// The handover (README §7). The opener opens orangecheck's sealed copy of I and at once seals I
// again to a key the key frame made for one takeover attempt; ochk.io passes it on and cannot
// open it. README §7 names what ochk.io can still do. HPKE base mode (RFC 9180), the suite of
// ochk.io's custody seal, with an X25519 that does not need WebCrypto's.
import { Aes256Gcm, CipherSuite, HkdfSha256 } from '@hpke/core';
import { DhkemX25519HkdfSha256 } from '@hpke/dhkem-x25519';

import { fromB64url, toB64url, utf8 } from './bytes';
import { addressOfSecret } from './derive';
import { isDidOc, isMainnetP2wpkh } from './records';

/** DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, AES-256-GCM. */
const SUITE = new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() });

/** HPKE info of ochk.io's custody seal. */
export const CUSTODY_SEAL_INFO = 'oc-custody:v1';
/** HPKE info of the handover. */
export const HANDOVER_INFO = 'oc-keys:handover:v1';

const SEAL_AAD_HEADER = 'oc-custody-seal:v1';
const KID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const RECORD_ID = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type HandoverFailure =
    | 'malformed' // not a seal or handover of this version, or a field is not well formed
    | 'open_failed' // wrong key, or the ciphertext or a field it is bound to was changed
    | 'bundle_address_mismatch'; // it opened, but I does not derive the address it is bound to

export type HandoverOpened = { ok: true; identitySecret: Uint8Array } | { ok: false; reason: HandoverFailure };

/** ochk.io's custody seal of I, as stored on the key row. */
export interface CustodySeal {
    v: 1;
    kid: string;
    /** The encapsulated key and the ciphertext, unpadded base64url. */
    enc: string;
    ct: string;
}

/** What a custody seal is bound to. Each field is length-prefixed (u32, big-endian). */
export function custodySealAad(a: { didOc: string; address: string; kid: string }): Uint8Array {
    const fields = [SEAL_AAD_HEADER, a.didOc, a.address, a.kid].map(utf8);
    const out = new Uint8Array(fields.reduce((n, f) => n + 4 + f.length, 0));
    const view = new DataView(out.buffer);
    let at = 0;
    for (const f of fields) {
        view.setUint32(at, f.length);
        out.set(f, at + 4);
        at += 4 + f.length;
    }
    return out;
}

/** The fields a handover is bound to. */
export interface HandoverFields {
    didOc: string;
    address: string;
    /** The id of the custodial binding being taken over. */
    binding: string;
    takeoverId: string;
    /** The frame's X25519 public key, 32 bytes, unpadded base64url: the handover's recipient. */
    frameKey: string;
}

function fieldsOk(f: HandoverFields): boolean {
    return (
        !!f &&
        isDidOc(f.didOc) &&
        isMainnetP2wpkh(f.address) &&
        typeof f.binding === 'string' &&
        RECORD_ID.test(f.binding) &&
        typeof f.takeoverId === 'string' &&
        UUID.test(f.takeoverId) &&
        fromB64url(f.frameKey)?.length === 32
    );
}

/** The additional data a handover is sealed under: LF-separated lines with one final LF. */
export function handoverAad(f: HandoverFields): Uint8Array {
    const lines = [
        HANDOVER_INFO,
        `did_oc: ${f.didOc}`,
        `address: ${f.address}`,
        `binding: ${f.binding}`,
        `takeover_id: ${f.takeoverId}`,
        `frame_key: ${f.frameKey}`,
    ];
    return utf8(lines.join('\n') + '\n');
}

/** A handover as ochk.io relays it. */
export interface Handover {
    enc: string;
    ciphertext: string;
}

function exactKeys(o: unknown, keys: string[]): o is Record<string, unknown> {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    return Object.keys(o).sort().join() === [...keys].sort().join();
}

declare const FRAME_KEY: unique symbol;
/** The frame's private key for one attempt, as newFrameKey makes it. No other key object stands in for it. */
export type FramePrivateKey = { readonly [FRAME_KEY]: true };
const FRAME_KEYS = new WeakSet<object>();

async function privateKey(k: Uint8Array | FramePrivateKey): Promise<CryptoKey | null> {
    if (!(k instanceof Uint8Array)) return FRAME_KEYS.has(k) ? (k as unknown as CryptoKey) : null;
    if (k.length !== 32) return null;
    try {
        return await SUITE.kem.deserializePrivateKey(k);
    } catch {
        return null;
    }
}

async function open(
    key: Uint8Array | FramePrivateKey,
    info: string,
    enc: string,
    ct: string,
    aad: Uint8Array,
    address: string
): Promise<HandoverOpened> {
    const encBytes = fromB64url(enc);
    const ctBytes = fromB64url(ct);
    const recipientKey = await privateKey(key);
    if (!encBytes || encBytes.length !== 32 || !ctBytes || !recipientKey) return { ok: false, reason: 'malformed' };
    let plain: Uint8Array;
    try {
        plain = new Uint8Array(await SUITE.open({ recipientKey, enc: encBytes, info: utf8(info) }, ctBytes, aad));
    } catch {
        return { ok: false, reason: 'open_failed' };
    }
    if (plain.length !== 32) {
        plain.fill(0);
        return { ok: false, reason: 'malformed' };
    }
    if (addressOfSecret(plain) !== address) {
        plain.fill(0);
        return { ok: false, reason: 'bundle_address_mismatch' };
    }
    return { ok: true, identitySecret: plain };
}

/** A custody seal key: its kid, and its raw 32-byte X25519 public key. */
export interface CustodySealKey {
    kid: string;
    publicKey: Uint8Array;
}

/**
 * Seals I to a custody seal key, bound to the account and address: ochk.io's custody seal, and the
 * opener's re-seal of an open seal to a new kid. I must derive the bound address.
 */
export function sealCustody(
    identitySecret: Uint8Array,
    key: CustodySealKey,
    bound: { didOc: string; address: string }
): Promise<CustodySeal> {
    return sealCustodyWith(identitySecret, key, bound);
}

/**
 * sealCustody with the ephemeral key fixed, for the vectors only and never a root export: two seals
 * to one key under one ephemeral share AES-GCM's key and nonce.
 */
export async function sealCustodyWith(
    identitySecret: Uint8Array,
    key: CustodySealKey,
    bound: { didOc: string; address: string },
    ephemeralIkm?: Uint8Array
): Promise<CustodySeal> {
    if (typeof key?.kid !== 'string' || !KID.test(key.kid)) throw new TypeError('not a seal kid');
    if (!(key.publicKey instanceof Uint8Array) || key.publicKey.length !== 32) {
        throw new TypeError('a seal public key is 32 bytes');
    }
    if (!isDidOc(bound?.didOc) || !isMainnetP2wpkh(bound?.address)) {
        throw new TypeError('a seal is bound to a did:oc and a mainnet P2WPKH address');
    }
    // addressOfSecret refuses a secret that is not 32 bytes.
    if (addressOfSecret(identitySecret) !== bound.address) {
        throw new Error('the identity secret does not derive this address');
    }
    const recipientPublicKey = await SUITE.kem.deserializePublicKey(key.publicKey);
    const { enc, ct } = await SUITE.seal(
        { recipientPublicKey, info: utf8(CUSTODY_SEAL_INFO), ...(ephemeralIkm ? { ekm: ephemeralIkm } : {}) },
        identitySecret,
        custodySealAad({ didOc: bound.didOc, address: bound.address, kid: key.kid })
    );
    return { v: 1, kid: key.kid, enc: toB64url(new Uint8Array(enc)), ct: toB64url(new Uint8Array(ct)) };
}

/** In the opener: opens the custody seal of the account and address with the private key its kid names. */
export async function openCustodySeal(
    sealed: CustodySeal,
    sealPrivateKey: Uint8Array,
    bound: { didOc: string; address: string }
): Promise<HandoverOpened> {
    if (!(sealPrivateKey instanceof Uint8Array)) return { ok: false, reason: 'malformed' };
    if (!exactKeys(sealed, ['v', 'kid', 'enc', 'ct']) || sealed.v !== 1) return { ok: false, reason: 'malformed' };
    if (typeof sealed.kid !== 'string' || !KID.test(sealed.kid)) return { ok: false, reason: 'malformed' };
    if (!isDidOc(bound?.didOc) || !isMainnetP2wpkh(bound?.address)) return { ok: false, reason: 'malformed' };
    const aad = custodySealAad({ ...bound, kid: sealed.kid });
    return open(sealPrivateKey, CUSTODY_SEAL_INFO, sealed.enc, sealed.ct, aad, bound.address);
}

/** In the opener: seals I to the frame's key, bound to the attempt. I must derive the fields' address. */
export function sealHandover(identitySecret: Uint8Array, fields: HandoverFields): Promise<Handover> {
    return sealHandoverWith(identitySecret, fields);
}

/** sealHandover with the ephemeral key fixed, for the vectors only, as sealCustodyWith. */
export async function sealHandoverWith(
    identitySecret: Uint8Array,
    fields: HandoverFields,
    ephemeralIkm?: Uint8Array
): Promise<Handover> {
    if (!fieldsOk(fields)) throw new TypeError('the handover fields are not well formed');
    if (!(identitySecret instanceof Uint8Array) || identitySecret.length !== 32) {
        throw new TypeError('identity secret must be 32 bytes');
    }
    if (addressOfSecret(identitySecret) !== fields.address) {
        throw new Error('the identity secret does not derive this address');
    }
    const recipientPublicKey = await SUITE.kem.deserializePublicKey(fromB64url(fields.frameKey)!);
    const { enc, ct } = await SUITE.seal(
        { recipientPublicKey, info: utf8(HANDOVER_INFO), ...(ephemeralIkm ? { ekm: ephemeralIkm } : {}) },
        identitySecret,
        handoverAad(fields)
    );
    return { enc: toB64url(new Uint8Array(enc)), ciphertext: toB64url(new Uint8Array(ct)) };
}

/** In the frame: opens the handover with the attempt's private key; the frame then checks I's Nostr key itself. */
export async function openHandover(
    handover: Handover,
    framePrivateKey: Uint8Array | FramePrivateKey,
    fields: HandoverFields
): Promise<HandoverOpened> {
    if (!exactKeys(handover, ['enc', 'ciphertext']) || !fieldsOk(fields)) return { ok: false, reason: 'malformed' };
    if (typeof handover.enc !== 'string' || typeof handover.ciphertext !== 'string') {
        return { ok: false, reason: 'malformed' };
    }
    return open(framePrivateKey, HANDOVER_INFO, handover.enc, handover.ciphertext, handoverAad(fields), fields.address);
}

/** In the frame: a fresh X25519 key pair for one attempt. `publicKey` is the frame_key; `privateKey` stays in memory. */
export async function newFrameKey(): Promise<{ privateKey: FramePrivateKey; publicKey: string }> {
    const pair = await SUITE.kem.generateKeyPair();
    const publicKey = toB64url(new Uint8Array(await SUITE.kem.serializePublicKey(pair.publicKey)));
    FRAME_KEYS.add(pair.privateKey);
    return { privateKey: pair.privateKey as unknown as FramePrivateKey, publicKey };
}

/** In the frame: ends a key newFrameKey made, zeroing its bytes. It opens nothing after; any other object is left as it is. */
export function forgetFrameKey(key: FramePrivateKey): void {
    if (!FRAME_KEYS.delete(key as unknown as object)) return;
    const raw = (key as unknown as { key?: unknown }).key;
    if (raw instanceof Uint8Array) raw.fill(0);
}
