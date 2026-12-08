// The lock (README §3). Every unlock method opens the same pair {I, W}. In v1 a
// passkey's PRF output opens a copy of both; in v2 it opens a copy of the
// account's bundle key K, and K opens the one bundle of both, so a new W takes
// one passkey. The recovery phrase is W's own words plus a copy of I locked
// under a key derived from W, in both. Nothing is derived from a passkey; it
// only locks random secrets.
import { gcm } from '@noble/ciphers/aes';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';

import { concat, equal, fromB64url, randomSecret, toB64url, utf8 } from './bytes';
import { addressOfSecret, mnemonicToSecret } from './derive';
import { isDidOc } from './records';

/** The one PRF eval input every lock passkey is asked for: SHA-256("oc-keys/v1 prf"). */
export const PRF_SALT: Uint8Array = sha256(utf8('oc-keys/v1 prf'));

const LOCK_HEADER = 'oc-keys:lock:v1';
const LOCK_HEADER_V2 = 'oc-keys:lock:v2';
const BUNDLE_HEADER = 'oc-keys:bundle:v2';
const PASSKEY_INFO = utf8('oc-keys/v1 passkey kek');
const PHRASE_INFO = utf8('oc-keys/v1 phrase kek');

export type LockMethod = 'passkey' | 'phrase';

/** A locked copy as ochk.io stores it. It cannot open it. */
export interface LockedCopy {
    v: 1;
    method: LockMethod;
    did_oc: string;
    /** The passkey's credential id, unpadded base64url. Passkey copies only. */
    credential_id?: string;
    /** The identity address the secrets inside derive. */
    address: string;
    /** 12 bytes, unpadded base64url. */
    nonce: string;
    /** AES-256-GCM ciphertext and tag, unpadded base64url. */
    ciphertext: string;
}

/** The account's bundle key K and its id. K never leaves the frame. */
export interface BundleKey {
    /** 32 random bytes. */
    key: Uint8Array;
    /** 16 random bytes, unpadded base64url: the id the bundle and every copy of K name. */
    kid: string;
}

/** The bundle as ochk.io stores it, one per account: {I, W} under K. It cannot open it. */
export interface LockBundle {
    v: 2;
    did_oc: string;
    /** The identity address the secrets inside derive. */
    address: string;
    kid: string;
    /** 12 bytes, unpadded base64url. */
    nonce: string;
    /** AES-256-GCM ciphertext and tag, unpadded base64url. */
    ciphertext: string;
}

/** A v2 passkey copy as ochk.io stores it: K under that passkey's KEK. It cannot open it. */
export interface LockedKeyCopy {
    v: 2;
    method: 'passkey';
    did_oc: string;
    credential_id: string;
    address: string;
    /** The id of the K inside, which is the bundle's. */
    kid: string;
    nonce: string;
    ciphertext: string;
}

/** A passkey copy of either version. Readers accept v1 forever. */
export type PasskeyCopy = LockedCopy | LockedKeyCopy;

export type OpenFailure =
    | 'malformed' // not a locked copy of this version and method, or a v2 copy with no bundle
    | 'bundle_mismatch' // a v2 copy and a bundle of another account, address or K
    | 'lock_open_failed' // wrong key, or the copy or its fields were changed
    | 'bundle_address_mismatch' // it opened, but I does not derive the copy's address
    | 'phrase_invalid'; // not 24 valid English words

/** HKDF-SHA256 of the PRF output; the key that locks the passkey copy. */
export function passkeyKek(prfOutput: Uint8Array): Uint8Array {
    if (!(prfOutput instanceof Uint8Array) || prfOutput.length !== 32) {
        throw new TypeError('PRF output must be 32 bytes');
    }
    return hkdf(sha256, prfOutput, new Uint8Array(0), PASSKEY_INFO, 32);
}

/** HKDF-SHA256 of W; the key that locks the copy of I the phrase opens. */
export function phraseKek(walletSecret: Uint8Array): Uint8Array {
    return hkdf(sha256, walletSecret, new Uint8Array(0), PHRASE_INFO, 32);
}

/** The additional data a copy is sealed under, rebuilt from the copy's own fields: v1's lines, or v2's with its kid. */
export function lockAad(
    copy: Pick<LockedCopy, 'method' | 'did_oc' | 'credential_id' | 'address'> & { v?: 1 | 2; kid?: string }
): Uint8Array {
    const v2 = copy.v === 2;
    const lines = [v2 ? LOCK_HEADER_V2 : LOCK_HEADER, `method: ${copy.method}`, `did_oc: ${copy.did_oc}`];
    if (copy.method === 'passkey') lines.push(`credential_id: ${copy.credential_id}`);
    lines.push(`address: ${copy.address}`);
    if (v2) lines.push(`kid: ${copy.kid}`);
    return utf8(lines.join('\n') + '\n');
}

/** The additional data the bundle is sealed under, rebuilt from its own fields. */
export function bundleAad(bundle: Pick<LockBundle, 'did_oc' | 'address' | 'kid'>): Uint8Array {
    return utf8([BUNDLE_HEADER, `did_oc: ${bundle.did_oc}`, `address: ${bundle.address}`, `kid: ${bundle.kid}`].join('\n') + '\n');
}

function newNonce(): Uint8Array {
    return crypto.getRandomValues(new Uint8Array(12));
}

function check32(s: Uint8Array, what: string): void {
    if (!(s instanceof Uint8Array) || s.length !== 32) throw new TypeError(`${what} must be 32 bytes`);
}

function checkContext(didOc: string, identitySecret: Uint8Array, walletSecret: Uint8Array): string {
    if (!isDidOc(didOc)) throw new TypeError('did_oc must be did:oc: and 32 lowercase hex digits');
    check32(identitySecret, 'identity secret');
    check32(walletSecret, 'wallet secret');
    // Two draws, never one: W under I's bytes would put money on a key orangecheck may have held.
    if (equal(identitySecret, walletSecret)) throw new TypeError('the wallet secret must not be the identity secret');
    return addressOfSecret(identitySecret);
}

/** Lock {I, W} under one passkey. Every passkey of the account locks the same pair. */
export function lockWithPasskey(args: {
    identitySecret: Uint8Array;
    walletSecret: Uint8Array;
    prfOutput: Uint8Array;
    credentialId: Uint8Array;
    didOc: string;
    /** Only for reproducible vectors; leave it out. */
    nonce?: Uint8Array;
}): LockedCopy {
    const address = checkContext(args.didOc, args.identitySecret, args.walletSecret);
    if (!(args.credentialId instanceof Uint8Array) || args.credentialId.length === 0) {
        throw new TypeError('credential id must be bytes');
    }
    const nonce = args.nonce ?? newNonce();
    const head = {
        method: 'passkey' as const,
        did_oc: args.didOc,
        credential_id: toB64url(args.credentialId),
        address,
    };
    const ct = gcm(passkeyKek(args.prfOutput), nonce, lockAad(head)).encrypt(
        concat(args.identitySecret, args.walletSecret)
    );
    return { v: 1, ...head, nonce: toB64url(nonce), ciphertext: toB64url(ct) };
}

/** Lock a copy of I under W, for the recovery phrase to open. */
export function lockWithPhrase(args: {
    identitySecret: Uint8Array;
    walletSecret: Uint8Array;
    didOc: string;
    /** Only for reproducible vectors; leave it out. */
    nonce?: Uint8Array;
}): LockedCopy {
    const address = checkContext(args.didOc, args.identitySecret, args.walletSecret);
    const nonce = args.nonce ?? newNonce();
    const head = { method: 'phrase' as const, did_oc: args.didOc, address };
    const ct = gcm(phraseKek(args.walletSecret), nonce, lockAad(head)).encrypt(args.identitySecret);
    return { v: 1, ...head, nonce: toB64url(nonce), ciphertext: toB64url(ct) };
}

/** A new bundle key K: 32 random bytes, and a random 16-byte id. */
export function makeBundleKey(): BundleKey {
    return { key: randomSecret(), kid: toB64url(crypto.getRandomValues(new Uint8Array(16))) };
}

/** Lock {I, W} under K: the account's one bundle (v2). */
export function lockBundle(args: {
    identitySecret: Uint8Array;
    walletSecret: Uint8Array;
    didOc: string;
    bundleKey: BundleKey;
    /** Only for reproducible vectors; leave it out. */
    nonce?: Uint8Array;
}): LockBundle {
    const address = checkContext(args.didOc, args.identitySecret, args.walletSecret);
    if (!isBundleKey(args.bundleKey)) throw new TypeError('bundle key must be 32 bytes with a 16-byte kid');
    const k = args.bundleKey.key;
    if (equal(k, args.identitySecret) || equal(k, args.walletSecret)) throw new TypeError('the bundle key must be its own draw');
    const nonce = args.nonce ?? newNonce();
    const head = { did_oc: args.didOc, address, kid: args.bundleKey.kid };
    const ct = gcm(k, nonce, bundleAad(head)).encrypt(concat(args.identitySecret, args.walletSecret));
    return { v: 2, ...head, nonce: toB64url(nonce), ciphertext: toB64url(ct) };
}

/** Lock K under one passkey (v2), for the bundle it opens. Throws unless K opens that bundle. */
export function lockKeyWithPasskey(args: {
    bundle: LockBundle;
    bundleKey: BundleKey;
    prfOutput: Uint8Array;
    credentialId: Uint8Array;
    /** Only for reproducible vectors; leave it out. */
    nonce?: Uint8Array;
}): LockedKeyCopy {
    const opened = openBundle(args.bundle, args.bundleKey);
    if (!opened.ok) throw new TypeError(`the bundle key does not open the bundle (${opened.reason})`);
    opened.identitySecret.fill(0);
    opened.walletSecret.fill(0);
    if (!(args.credentialId instanceof Uint8Array) || args.credentialId.length === 0) {
        throw new TypeError('credential id must be bytes');
    }
    const nonce = args.nonce ?? newNonce();
    const head = {
        v: 2 as const,
        method: 'passkey' as const,
        did_oc: args.bundle.did_oc,
        credential_id: toB64url(args.credentialId),
        address: args.bundle.address,
        kid: args.bundle.kid,
    };
    const ct = gcm(passkeyKek(args.prfOutput), nonce, lockAad(head)).encrypt(args.bundleKey.key);
    return { ...head, nonce: toB64url(nonce), ciphertext: toB64url(ct) };
}

const ADDRESS = /^bc1q[02-9ac-hj-np-z]{38}$/;
const COPY_KEYS: Record<LockMethod, string[]> = {
    passkey: ['address', 'ciphertext', 'credential_id', 'did_oc', 'method', 'nonce', 'v'],
    phrase: ['address', 'ciphertext', 'did_oc', 'method', 'nonce', 'v'],
};
const KEY_COPY_KEYS = ['address', 'ciphertext', 'credential_id', 'did_oc', 'kid', 'method', 'nonce', 'v'];
const BUNDLE_KEYS = ['address', 'ciphertext', 'did_oc', 'kid', 'nonce', 'v'];

type Failed = { ok: false; reason: OpenFailure };
/** {I, W}, opened. The caller zeroes both. */
export type OpenedPair = { ok: true; identitySecret: Uint8Array; walletSecret: Uint8Array } | Failed;
/** {I, W} and, from a v2 copy, K with its id; null from a v1 copy or the phrase. The caller zeroes them. */
export type Opened = { ok: true; identitySecret: Uint8Array; walletSecret: Uint8Array; bundleKey: BundleKey | null } | Failed;

const malformed: Failed = { ok: false, reason: 'malformed' };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasKeys = (o: object, keys: string[]) => Object.keys(o).sort().join() === keys.join();

function isKid(v: unknown): v is string {
    const b = typeof v === 'string' ? fromB64url(v) : null;
    return b !== null && b.length === 16;
}

/** K as makeBundleKey makes one: 32 bytes and a 16-byte id. */
export function isBundleKey(k: unknown): k is BundleKey {
    return isObject(k) && k.key instanceof Uint8Array && k.key.length === 32 && isKid(k.kid);
}

interface Sealed {
    nonce: Uint8Array;
    ct: Uint8Array;
}

function sealed(c: Record<string, unknown>): Sealed | null {
    const nonce = fromB64url(c.nonce as string);
    const ct = fromB64url(c.ciphertext as string);
    return nonce && nonce.length === 12 && ct ? { nonce, ct } : null;
}

function ofAccount(c: Record<string, unknown>): boolean {
    return isDidOc(c.did_oc) && typeof c.address === 'string' && ADDRESS.test(c.address);
}

function readCopy(copy: unknown, method: LockMethod): (Sealed & { c: LockedCopy }) | null {
    if (!isObject(copy) || !hasKeys(copy, COPY_KEYS[method])) return null;
    if (copy.v !== 1 || copy.method !== method || !ofAccount(copy)) return null;
    if (method === 'passkey') {
        const id = fromB64url(copy.credential_id as string);
        if (!id || id.length === 0) return null;
    }
    const s = sealed(copy);
    return s && { ...s, c: copy as unknown as LockedCopy };
}

function readKeyCopy(copy: unknown): (Sealed & { c: LockedKeyCopy }) | null {
    if (!isObject(copy) || !hasKeys(copy, KEY_COPY_KEYS)) return null;
    if (copy.v !== 2 || copy.method !== 'passkey' || !ofAccount(copy) || !isKid(copy.kid)) return null;
    const id = fromB64url(copy.credential_id as string);
    if (!id || id.length === 0) return null;
    const s = sealed(copy);
    return s && { ...s, c: copy as unknown as LockedKeyCopy };
}

function readBundle(bundle: unknown): (Sealed & { c: LockBundle }) | null {
    if (!isObject(bundle) || !hasKeys(bundle, BUNDLE_KEYS)) return null;
    if (bundle.v !== 2 || !ofAccount(bundle) || !isKid(bundle.kid)) return null;
    const s = sealed(bundle);
    return s && { ...s, c: bundle as unknown as LockBundle };
}

/** A bundle in its exact shape: version 2, its key set, an account, a kid, a 12-byte nonce. It says nothing of what opens it. */
export function isLockBundle(v: unknown): v is LockBundle {
    return readBundle(v) !== null;
}

/** A v2 passkey copy in its exact shape. It says nothing of what opens it. */
export function isLockedKeyCopy(v: unknown): v is LockedKeyCopy {
    return readKeyCopy(v) !== null;
}

function decrypt(key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, ct: Uint8Array): Uint8Array | null {
    try {
        return gcm(key, nonce, aad).decrypt(ct);
    } catch {
        return null;
    }
}

/** Opens I || W under `key`, and checks that I derives `address`. */
function openPair(key: Uint8Array, s: Sealed, aad: Uint8Array, address: string): OpenedPair {
    const plain = decrypt(key, s.nonce, aad, s.ct);
    if (!plain || plain.length !== 64) {
        plain?.fill(0);
        return { ok: false, reason: 'lock_open_failed' };
    }
    const identitySecret = plain.slice(0, 32);
    const walletSecret = plain.slice(32);
    plain.fill(0);
    if (addressOfSecret(identitySecret) !== address) {
        identitySecret.fill(0);
        walletSecret.fill(0);
        return { ok: false, reason: 'bundle_address_mismatch' };
    }
    return { ok: true, identitySecret, walletSecret };
}

/** Open the bundle with K. Never throws on a bad bundle or key. */
export function openBundle(bundle: unknown, bundleKey: BundleKey): OpenedPair {
    const read = readBundle(bundle);
    if (!read || !isBundleKey(bundleKey)) return malformed;
    if (read.c.kid !== bundleKey.kid) return { ok: false, reason: 'bundle_mismatch' };
    return openPair(bundleKey.key, read, bundleAad(read.c), read.c.address);
}

/**
 * Open a passkey copy with that passkey's PRF output: a v1 copy to {I, W}, or a v2 copy to K and, with K, the bundle
 * it names. Never throws on a bad copy or bundle.
 */
export function openWithPasskey(copy: unknown, prfOutput: Uint8Array, bundle?: unknown): Opened {
    if (!(prfOutput instanceof Uint8Array) || prfOutput.length !== 32) return malformed;
    if (isObject(copy) && copy.v === 2) return openKeyCopy(copy, prfOutput, bundle);
    const read = readCopy(copy, 'passkey');
    if (!read) return malformed;
    const pair = openPair(passkeyKek(prfOutput), read, lockAad(read.c), read.c.address);
    return pair.ok ? { ...pair, bundleKey: null } : pair;
}

function openKeyCopy(copy: unknown, prfOutput: Uint8Array, bundle: unknown): Opened {
    const read = readKeyCopy(copy);
    const b = readBundle(bundle);
    if (!read || !b) return malformed;
    if (read.c.did_oc !== b.c.did_oc || read.c.address !== b.c.address || read.c.kid !== b.c.kid) {
        return { ok: false, reason: 'bundle_mismatch' };
    }
    const key = decrypt(passkeyKek(prfOutput), read.nonce, lockAad(read.c), read.ct);
    if (!key || key.length !== 32) {
        key?.fill(0);
        return { ok: false, reason: 'lock_open_failed' };
    }
    const pair = openPair(key, b, bundleAad(b.c), b.c.address);
    if (!pair.ok) {
        key.fill(0);
        return pair;
    }
    return { ...pair, bundleKey: { key, kid: b.c.kid } };
}

/** Open the phrase copy with the 24 words, which are W. Never throws on a bad copy or phrase. */
export function openWithPhrase(copy: unknown, mnemonic: string): Opened {
    const read = readCopy(copy, 'phrase');
    if (!read) return malformed;
    const walletSecret = mnemonicToSecret(mnemonic);
    if (!walletSecret) return { ok: false, reason: 'phrase_invalid' };
    const plain = decrypt(phraseKek(walletSecret), read.nonce, lockAad(read.c), read.ct);
    if (!plain || plain.length !== 32) {
        plain?.fill(0);
        walletSecret.fill(0);
        return { ok: false, reason: 'lock_open_failed' };
    }
    if (addressOfSecret(plain) !== read.c.address) {
        plain.fill(0);
        walletSecret.fill(0);
        return { ok: false, reason: 'bundle_address_mismatch' };
    }
    return { ok: true, identitySecret: plain, walletSecret, bundleKey: null };
}
