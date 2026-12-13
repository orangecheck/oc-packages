// Builds test-vectors/keys-v1.json from fixed inputs with the reference
// implementation. Every input is derived from a published label, so every key
// here is a disclosed burn key: it guards nothing and must never hold funds.
// BIP-322 P2WPKH signatures (RFC 6979), BIP-340 with fixed aux bytes and
// AES-GCM under fixed nonces are deterministic, and so is HPKE with a fixed
// ephemeral key, so a rebuild is byte-identical.
import { Aes256Gcm, CipherSuite, HkdfSha256 } from '@hpke/core';
import { DhkemX25519HkdfSha256 } from '@hpke/dhkem-x25519';
import { addressFromPrivateKey, signMessage } from '@orangecheck/bip322';
import { gcm } from '@noble/ciphers/aes';
import { ed25519 } from '@noble/curves/ed25519';
import { schnorr } from '@noble/curves/secp256k1';
import { sha256 } from '@noble/hashes/sha2';

import { concat, fromHex, toB64url, toHex, utf8 } from '../src/bytes';
import {
    deriveIdentity,
    deriveWallet,
    fedimintClientSecret,
    fedimintRootSecret,
    identityKeys,
    secretToMnemonic,
    walletKey,
} from '../src/derive';
import { authorizeSign, authorizeText, type AuthorizeFields } from '../src/authorize';
import { CUSTODY_SEAL_INFO, custodySealAad, HANDOVER_INFO, handoverAad, sealHandoverWith } from '../src/handover';
import {
    bundleAad,
    lockAad,
    lockBundle,
    lockKeyWithPasskey,
    lockWithPasskey,
    lockWithPhrase,
    passkeyKek,
    PRF_SALT,
    phraseKek,
    type BundleKey,
    type LockBundle,
    type PasskeyCopy,
} from '../src/lock';
import { rotateLock, type RotateDepth } from '../src/rotate';
import { jobText, requestText, resealJobText, type OpenerJobFields, type ResealJobFields } from '../src/opener';
import {
    anchorDigest,
    bindingRecord,
    CUSTODIAL_TRUST,
    identitySign,
    issuerRecord,
    parseRecord,
    possessionSign,
    publicationTags,
    recordId,
    retireRecord,
    rotationSign,
    takeoverRecord,
    walletLinkRecord,
    walletLinkSign,
    walletUnlinkRecord,
    walletUnlinkSign,
    type AddressKey,
    type Anchored,
    type SignedIssuerRecord,
    type SignedRecord,
    type SignedWalletRecord,
    type Since,
} from '../src/records';

/** A record copy with a checked proof of its own anchor digest at `height`, or null where it has none. */
const copy = (envelope: unknown, height: number | null): Anchored => ({
    envelope,
    anchor: height === null ? null : { digest: anchorDigest(envelope)!, height },
});
/** Its text stamped before anyone signed it: a proof of the record id, which no copy's anchor digest is. */
const prestamped = (envelope: { record: string }, height: number): Anchored => ({
    envelope,
    anchor: { digest: recordId(envelope.record), height },
});
/** A copy carrying another copy's proof. */
const carrying = (envelope: unknown, other: unknown, height: number): Anchored => ({
    envelope,
    anchor: { digest: anchorDigest(other)!, height },
});

// The anchor digest's input, framed here apart from src: tag, id, then each signature slot, each with a 4-byte length.
const SLOTS = {
    address: ['issuer_sig', 'address_sig', 'nostr_sig'],
    issuer: ['old_sig', 'new_sig'],
    wallet: ['address_sig', 'wallet_sig'],
};
const frame = (b: Uint8Array) => concat(new Uint8Array([b.length >>> 24, (b.length >>> 16) & 255, (b.length >>> 8) & 255, b.length & 255]), b);
const sigBytes = (slot: string, v: string | undefined) =>
    v === undefined ? new Uint8Array() : slot === 'nostr_sig' ? fromHex(v)! : Uint8Array.from(Buffer.from(v, 'base64'));
const digestCase = (name: string, envelope: object, slots: string[]) => {
    const e = envelope as Record<string, string | undefined>;
    const preimage = concat(...[utf8('oc-attest-key:anchor:v1'), sha256(utf8(e.record!)), ...slots.map((k) => sigBytes(k, e[k]))].map(frame));
    return { name, input: envelope, expected: { slots, preimage: toHex(preimage), digest: toHex(sha256(preimage)) } };
};

// The same ECDSA signature with s replaced by n - s: valid on the curve, refused by BIP-322 (low s only).
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const highS = (sig: string): string => {
    const w = Uint8Array.from(Buffer.from(sig, 'base64'));
    const der = w.subarray(2, 2 + w[1]!);
    const rl = der[3]!;
    const r = der.subarray(4, 4 + rl);
    const s = BigInt('0x' + toHex(der.subarray(6 + rl, 6 + rl + der[5 + rl]!)));
    let hs = fromHex((N - s).toString(16).padStart(64, '0'))!;
    while (hs.length > 1 && hs[0] === 0 && !(hs[1]! & 0x80)) hs = hs.subarray(1);
    if (hs[0]! & 0x80) hs = concat(new Uint8Array([0]), hs);
    const body = concat(new Uint8Array([0x02, r.length]), r, new Uint8Array([0x02, hs.length]), hs);
    const sighash = der.subarray(der.length - 1);
    const newDer = concat(new Uint8Array([0x30, body.length]), body, sighash);
    const pub = w.subarray(2 + w[1]!);
    return Buffer.from(concat(new Uint8Array([2, newDer.length]), newDer, pub)).toString('base64');
};

const label = (s: string) => sha256(utf8(`oc-keys vector ${s}`));

/** Mainnet blocks (mempool.space and blockstream.info agree on each). */
export const HEADERS: Record<string, string> = {
    '976900': '00000000000000000000c00783f0f06030c8d46616a43715335b7b30e5b7d8b1',
    '977000': '00000000000000000001d9ed66ca43dc7765b3d6e9767304247fca17a4b085da',
    '977100': '00000000000000000000886598c890976f4cd4a493bb1c56d2021e8925525783',
    '977200': '000000000000000000016b62f76491f2263475ccb36871294632ace78c53a947',
};
const at = (h: number): Since => ({ height: h, block: HEADERS[String(h)]! });

const AUX = label('bip340 aux');
const FEDERATION_ID = toHex(label('federation id'));

// The issuer here is a placeholder burn key: the spec names the real one, and
// OLD_ISSUER is the one it took over from.
const ISSUER_KEY = label('issuer');
const ISSUER = addressFromPrivateKey(ISSUER_KEY, 'p2wpkh');
const OLD_ISSUER_KEY = label('old issuer');
const OLD_ISSUER = addressFromPrivateKey(OLD_ISSUER_KEY, 'p2wpkh');
const STRANGER_KEY = label('stranger issuer');
const STRANGER = addressFromPrivateKey(STRANGER_KEY, 'p2wpkh');
// Two keys of one stranger's own, which sign hand-overs between themselves.
const JUNK_X_KEY = label('junk issuer x');
const JUNK_X = addressFromPrivateKey(JUNK_X_KEY, 'p2wpkh');
const JUNK_Y_KEY = label('junk issuer y');
const JUNK_Y = addressFromPrivateKey(JUNK_Y_KEY, 'p2wpkh');

// A: custodial first, then taken over. B: passkey first. C: custodial, then
// retired. D: custodial, bound by the old issuer. E: no record at all.
const DID_A = 'did:oc:0123456789abcdef0123456789abcdef';
const DID_B = 'did:oc:fedcba9876543210fedcba9876543210';
const DID_C = 'did:oc:00112233445566778899aabbccddeeff';
const DID_D = 'did:oc:0f1e2d3c4b5a69788796a5b4c3d2e1f0';
const DID_E = 'did:oc:e0e1e2e3e4e5e6e7e8e9eaebecedeeef';
const I_A = label('identity A');
const W_A = label('wallet A');
const I_B = label('identity B');
const W_B = label('wallet B');
const I_C = label('identity C');
const I_D = label('identity D');
const I_E = label('identity E');
const KEYS_A = identityKeys(I_A);
const KEYS_B = identityKeys(I_B);
const KEYS_C = identityKeys(I_C);
const KEYS_D = identityKeys(I_D);
const KEYS_E = identityKeys(I_E);
// The first receive address of each wallet secret, which a wallet link names.
const WALLET_A = walletKey(W_A);
const WALLET_B = walletKey(W_B);

const PRF_1 = label('prf passkey 1');
const PRF_2 = label('prf passkey 2');
const CRED_1 = label('credential 1').slice(0, 16);
const CRED_2 = label('credential 2').slice(0, 16);
const PRF_3 = label('prf passkey 3');
const CRED_3 = label('credential 3').slice(0, 16);
const nonce = (s: string) => label(`nonce ${s}`).slice(0, 12);
/** An account key K and its id, from a label: a disclosed burn key like every secret here. */
const bundleKey = (s: string): BundleKey => ({ key: label(`bundle key ${s}`), kid: toB64url(label(`bundle kid ${s}`).slice(0, 16)) });

/** The issuer's signature, and the identity's two where given: possessionSign at mint, identitySign in the browser. */
function signed(record: string, issuerKey = ISSUER_KEY, identity?: typeof KEYS_A): SignedRecord {
    const env: SignedRecord = { record, issuer_sig: issuerSignAs(record, issuerKey) };
    if (identity) {
        const custodial = record.includes('\nkey_holder: orangecheck\n');
        Object.assign(env, (custodial ? possessionSign : identitySign)(record, identity, AUX));
    }
    return env;
}

/** A BIP-322 signature by the given key's own P2WPKH address, whatever the record names. */
function issuerSignAs(record: string, key: Uint8Array): string {
    return signMessage(addressFromPrivateKey(key, 'p2wpkh'), record, key);
}

function flipBit(b64url: string): string {
    const bytes = Uint8Array.from(Buffer.from(b64url, 'base64url'));
    bytes[0]! ^= 0x01;
    return toB64url(bytes);
}

// The handover's keys: X25519 pairs from HPKE's own DeriveKeyPair over a label.
const HPKE = new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Aes256Gcm() });
const SEAL_KID = 'kx-1';
/** The next seal key's kid, which kx06 re-seals to. */
const NEXT_SEAL_KID = 'kx-2';
const TAKEOVER_ID = '6f1e2d3c-4b5a-4978-8796-a5b4c3d2e1f0';
const OTHER_TAKEOVER_ID = '0f1e2d3c-4b5a-4978-8796-a5b4c3d2e1f0';

async function x25519Pair(name: string) {
    const ikm = label(`${name} ikm`);
    const pair = await HPKE.kem.deriveKeyPair(ikm);
    return {
        ikm,
        privateKey: new Uint8Array(await HPKE.kem.serializePrivateKey(pair.privateKey)),
        publicKey: new Uint8Array(await HPKE.kem.serializePublicKey(pair.publicKey)),
    };
}

async function hpkeSeal(to: Uint8Array, info: string, ekm: Uint8Array, plain: Uint8Array, aad: Uint8Array) {
    const recipientPublicKey = await HPKE.kem.deserializePublicKey(to);
    const { enc, ct } = await HPKE.seal({ recipientPublicKey, info: utf8(info), ekm }, plain, aad);
    return { enc: toB64url(new Uint8Array(enc)), ct: toB64url(new Uint8Array(ct)) };
}

// The key window's closed set of texts (README §11): what each page builds a text from, the text, and the clock the
// window reads it at. sign.test.ts rebuilds every accepted text with the builders the pages use.
const SIGN_NOW = Date.UTC(2026, 11, 3, 12, 0, 0);
const signAt = (ms: number, fraction = false) => {
    const s = new Date(SIGN_NOW + ms).toISOString();
    return fraction ? s : `${s.slice(0, 19)}Z`;
};
const SIGN_CTX = { did_oc: DID_A, address: KEYS_A.address, now: SIGN_NOW };
/** A kg02 case: the window's context gains the record id sign start named for a wallet purpose. */
type SignCase = { name: string; input: { purpose: string; text: string; ctx: object }; expected: { ok: false; reason: string } };
const AUTH_ACK_LINE = 'ack: I authorize this session under the OrangeCheck auth challenge.';
type ReproofFields = { address: string; nonce: string; issued_at: string; expires_at: string; audience: string; purpose: string };
const reproofText = (f: ReproofFields, extra = '') =>
    [
        'orangecheck-auth',
        `address: ${f.address}`,
        `nonce: ${f.nonce}`,
        `issued_at: ${f.issued_at}`,
        `expires_at: ${f.expires_at}`,
        AUTH_ACK_LINE,
        `audience: ${f.audience}`,
        `purpose: ${f.purpose}`,
    ].join('\n') +
    '\n' +
    extra;
type BindFields = { address: string; device_pk: string; nostr_pk: string; device_id: string; created_at: string };
const bindText = (f: BindFields) =>
    [
        'oc-lock:device-bind:v3',
        `address: ${f.address}`,
        `device_pk: ${f.device_pk}`,
        `nostr_pk: ${f.nostr_pk}`,
        `device_id: ${f.device_id}`,
        `created_at: ${f.created_at}`,
    ].join('\n') + '\n';
type RevokeFields = { address: string; device_id: string; revoked_at: string };
const revokeText = (f: RevokeFields, version = 'v2') =>
    [`oc-lock:device-revoke:${version}`, `address: ${f.address}`, `device_id: ${f.device_id}`, `revoked_at: ${f.revoked_at}`].join('\n') +
    '\n';
const REPROOF: ReproofFields = {
    address: KEYS_A.address,
    nonce: toHex(label('sign reproof nonce')).slice(0, 32),
    issued_at: signAt(-60_000),
    expires_at: signAt(240_000),
    audience: DID_A,
    purpose: 'sudo',
};
const BIND: BindFields = {
    address: KEYS_A.address,
    device_pk: toHex(label('sign device_pk')),
    nostr_pk: toHex(label('sign nostr_pk')),
    device_id: toHex(label('sign device_id')).slice(0, 32),
    created_at: signAt(-29_655, true),
};
const REVOKE: RevokeFields = { address: KEYS_A.address, device_id: BIND.device_id, revoked_at: signAt(5_678, true) };

export async function buildVectors(): Promise<unknown> {
    const idA = deriveIdentity(I_A);
    const idB = deriveIdentity(I_B);
    const idC = deriveIdentity(I_C);
    const idD = deriveIdentity(I_D);
    const idE = deriveIdentity(I_E);

    // ── records ──
    const bind = (id: typeof idA, didOc: string, keyHolder: 'orangecheck' | 'user', since: Since, issuer = ISSUER) =>
        bindingRecord({ didOc, address: id.address, nostr: id.nostr, keyHolder, issuer, since });
    const takeOver = (id: typeof idA, didOc: string, binding: string, since: Since) =>
        takeoverRecord({ didOc, address: id.address, nostr: id.nostr, binding, issuer: ISSUER, since });

    const bindingA = bind(idA, DID_A, 'orangecheck', at(977000));
    const takeoverA = takeOver(idA, DID_A, recordId(bindingA), at(977100));
    const bindingB = bind(idB, DID_B, 'user', at(977000));
    const bindingC = bind(idC, DID_C, 'orangecheck', at(977000));
    const retireC = retireRecord({
        didOc: DID_C,
        address: idC.address,
        binding: recordId(bindingC),
        issuer: ISSUER,
        since: at(977100),
        reason: 'own_wallet',
    });
    // D was bound by the issuer before the current one, before that issuer handed over.
    const bindingD = bind(idD, DID_D, 'orangecheck', at(977000), OLD_ISSUER);

    // Every binding carries its key's proof of possession; a retire, the issuer's signature alone.
    const envBindingA = signed(bindingA, ISSUER_KEY, KEYS_A);
    const envTakeoverA = signed(takeoverA, ISSUER_KEY, KEYS_A);
    const envBindingB = signed(bindingB, ISSUER_KEY, KEYS_B);
    const envBindingC = signed(bindingC, ISSUER_KEY, KEYS_C);
    const envRetireC = signed(retireC);
    const envBindingD = signed(bindingD, OLD_ISSUER_KEY, KEYS_D);

    // The issuer record: the old issuer hands over to the current one.
    const rotation = issuerRecord({ old: OLD_ISSUER, new: ISSUER, since: at(977000) });
    const envRotation: SignedIssuerRecord = { record: rotation, ...rotationSign(rotation, OLD_ISSUER_KEY, ISSUER_KEY) };
    const ROTATION_ANCHOR = 977002;
    // The terms the file's issuer read resolves to: the first issuer until the hand-over's anchor, then the current one.
    const ROTATED = [
        { address: OLD_ISSUER, from: 0, until: { since: 977000, anchoredAt: ROTATION_ANCHOR } },
        { address: ISSUER, from: 977000 },
    ];

    // The anchors the vectors' verifier checked (OpenTimestamps, against its own headers).
    const ANCHOR = { bindingA: 977003, takeoverA: 977105, bindingB: 977004, bindingC: 977003, retireC: 977104 };
    // A's binding with a second good BIP-340 signature: another copy of the same record.
    const envBindingA2: SignedRecord = {
        ...envBindingA,
        nostr_sig: toHex(schnorr.sign(fromHex(recordId(bindingA))!, KEYS_A.nostrKey, label('bip340 aux 2'))),
    };
    // A taken over at since 977100, the takeover anchored, as the key-holder vectors write it.
    const TAKEN_OVER_A = {
        status: 'bound',
        born: 'orangecheck',
        holder: 'user',
        binding: recordId(bindingA),
        takeover: recordId(takeoverA),
        takeover_since: 977100,
        takeover_anchored_at: ANCHOR.takeoverA,
    };
    // A's custodial binding alone, and B's user binding, as the key-holder vectors write them.
    const HELD_A = { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(bindingA) };
    const USER_B = { status: 'bound', born: 'user', holder: 'user', binding: recordId(bindingB) };
    const RETIRED_C = {
        status: 'bound',
        born: 'orangecheck',
        holder: 'retired',
        binding: recordId(bindingC),
        retire: recordId(retireC),
        retire_reason: 'own_wallet',
    };
    // A refusal and the record it comes from: a signature anchored below that record's anchor reads as `without`.
    const refusedBy = (reason: string, record: string, anchoredAt: number | null, without: object) => ({
        status: 'refused',
        reason,
        cause: recordId(record),
        ...(anchoredAt === null ? {} : { cause_anchored_at: anchoredAt }),
        without,
    });

    // ── negatives built from the positives ──
    const takeoverWrongAddressSig: SignedRecord = {
        ...envTakeoverA,
        address_sig: signMessage(idB.address, takeoverA, KEYS_B.addressKey),
    };
    // A's binding without its proof of possession, or with a signature by another key.
    const { address_sig: _noAddress, ...bindingNoAddressSig } = envBindingA;
    const { nostr_sig: _noNostr, ...bindingNoNostrSig } = envBindingA;
    const bindingOtherAddressSig: SignedRecord = { ...envBindingA, address_sig: signMessage(idB.address, bindingA, KEYS_B.addressKey) };
    const bindingOtherNostrSig: SignedRecord = { ...envBindingA, nostr_sig: envBindingB.nostr_sig! };
    // A's mint-time signatures, presented beside records other than the binding they sign.
    const mint = { address_sig: envBindingA.address_sig!, nostr_sig: envBindingA.nostr_sig! };
    const bindA2 = bind(idA, DID_B, 'orangecheck', at(977000));
    // Signatures by a key over a record its signers refuse to sign: what a custodial key must never make.
    const identitySignAny = (record: string, keys: typeof KEYS_A) => ({
        address_sig: signMessage(keys.address, record, keys.addressKey),
        nostr_sig: toHex(schnorr.sign(sha256(utf8(record)), keys.nostrKey, AUX)),
    });
    // The issuer alone, binding addresses whose keys it does not hold: B's wallet, and E's.
    const walletBBinding = bindingRecord({
        didOc: DID_C,
        address: WALLET_B.address,
        nostr: idE.nostr,
        keyHolder: 'orangecheck',
        issuer: ISSUER,
        since: at(977100),
    });
    const envWalletBBinding = signed(walletBBinding);
    const envWalletBBindingIssuerKey: SignedRecord = {
        ...envWalletBBinding,
        address_sig: issuerSignAs(walletBBinding, ISSUER_KEY),
        nostr_sig: identitySignAny(walletBBinding, KEYS_C).nostr_sig,
    };
    // Records the issuer alone can make, aimed at addresses it does not hold.
    const retireOfNothing = retireRecord({
        didOc: DID_C,
        address: idE.address,
        binding: recordId(walletBBinding),
        issuer: ISSUER,
        since: at(977100),
        reason: 'deleted',
    });
    const retireOfUserB = retireRecord({
        didOc: DID_B,
        address: idB.address,
        binding: recordId(bindingB),
        issuer: ISSUER,
        since: at(977100),
        reason: 'deleted',
    });
    const retireOtherDidA = retireRecord({
        didOc: DID_B,
        address: idA.address,
        binding: recordId(bindingA),
        issuer: ISSUER,
        since: at(977200),
        reason: 'merged',
    });
    const retireOtherBindingA = retireRecord({
        didOc: DID_A,
        address: idA.address,
        binding: recordId(bindA2),
        issuer: ISSUER,
        since: at(977200),
        reason: 'withdrawn',
    });
    const retireOffChainUserB = retireRecord({
        didOc: DID_B,
        address: idB.address,
        binding: recordId(bindingB),
        issuer: ISSUER,
        since: { height: 977100, block: HEADERS['977200']! },
        reason: 'deleted',
    });
    const retireOffChainA = retireRecord({
        didOc: DID_A,
        address: idA.address,
        binding: recordId(bindingA),
        issuer: ISSUER,
        since: { height: 977100, block: HEADERS['977200']! },
        reason: 'withdrawn',
    });
    const strangerBinding = bind(idA, DID_A, 'orangecheck', at(977000), STRANGER);
    const envStrangerBinding = signed(strangerBinding, STRANGER_KEY);
    const forgedIssuerSig: SignedRecord = { ...envBindingA, issuer_sig: signMessage(STRANGER, bindingA, STRANGER_KEY) };
    const nostrWrongKey: SignedRecord = {
        ...envTakeoverA,
        nostr_sig: identitySign(takeOver(idB, DID_B, recordId(bindingB), at(977100)), KEYS_B, AUX).nostr_sig,
    };
    const { nostr_sig: _dropped, ...takeoverStripped } = envTakeoverA;
    const userMissingAddressSig: SignedRecord = { record: bindingB, issuer_sig: envBindingB.issuer_sig };
    const offChain = bind(idA, DID_A, 'orangecheck', { height: 977000, block: HEADERS['977100']! });
    const unknownHeight = bind(idA, DID_A, 'orangecheck', { height: 977300, block: HEADERS['977200']! });
    // Signed by the current issuer, but naming a block from before its term began.
    const tooEarly = bind(idA, DID_A, 'orangecheck', at(976900));
    // A user binding for A's address beside its custodial one, with no takeover between.
    const flipA = bind(idA, DID_A, 'user', at(977100));
    const takeoverOfUser = takeOver(idB, DID_B, recordId(bindingB), at(977100));
    const takeoverOfMissing = takeOver(idA, DID_A, recordId(bindingC), at(977100));
    const retireA = retireRecord({
        didOc: DID_A,
        address: idA.address,
        binding: recordId(bindingA),
        issuer: ISSUER,
        since: at(977200),
        reason: 'withdrawn',
    });
    const retireEarlyA = retireRecord({
        didOc: DID_A,
        address: idA.address,
        binding: recordId(bindingA),
        issuer: ISSUER,
        since: at(977000),
        reason: 'withdrawn',
    });
    const bindingLateA = bind(idA, DID_A, 'orangecheck', at(977200));
    const takeoverEarlyA = takeOver(idA, DID_A, recordId(bindingLateA), at(977100));
    const retireEarlyLateA = retireRecord({
        didOc: DID_A,
        address: idA.address,
        binding: recordId(bindingLateA),
        issuer: ISSUER,
        since: at(977100),
        reason: 'withdrawn',
    });
    const takeoverAtBindingA = takeOver(idA, DID_A, recordId(bindingA), at(977000));
    const takeoverOtherNostrA = takeoverRecord({
        didOc: DID_A,
        address: idA.address,
        nostr: idB.nostr,
        binding: recordId(bindingA),
        issuer: ISSUER,
        since: at(977100),
    });
    const takeoverOtherDidA = takeOver(idA, DID_B, recordId(bindingA), at(977100));
    // Bindings the address's own key signed, under an issuer the verifier does not hold.
    // E's owner signs a custodial binding for E's plain address, with an issuer part no trusted issuer made.
    const ownerBindingE = (issuer: string) => bind(idE, DID_E, 'orangecheck', at(977100), issuer);
    const lateBindingE = (since: number, issuer: string) => bind(idE, DID_E, 'orangecheck', at(since), issuer);
    const lateOldE = lateBindingE(977000, OLD_ISSUER);
    const lateInTermE = lateBindingE(977000, ISSUER);
    // A takeover of A by the old issuer, after its hand-over: outside its term.
    const oldIssuerTakeoverA = takeoverRecord({
        didOc: DID_A,
        address: idA.address,
        nostr: idA.nostr,
        binding: recordId(bindingA),
        issuer: OLD_ISSUER,
        since: at(977100),
    });
    // The same takeover with a since block below the binding's, with another did:oc, and a later one.
    const oldTakeoverA = (since: number, didOc = DID_A) =>
        takeoverRecord({ didOc, address: idA.address, nostr: idA.nostr, binding: recordId(bindingA), issuer: OLD_ISSUER, since: at(since) });
    const belowBindingTakeoverA = oldTakeoverA(976900);
    const otherDidTakeoverA = oldTakeoverA(977100, DID_B);
    const laterOldTakeoverA = oldTakeoverA(977200);
    const envStrangerUserBindingB = signed(bind(idB, DID_B, 'user', at(977000), STRANGER), STRANGER_KEY, KEYS_B);
    const strangerTakeoverA = takeoverRecord({
        didOc: DID_A,
        address: idA.address,
        nostr: idA.nostr,
        binding: recordId(bindingA),
        issuer: STRANGER,
        since: at(977100),
    });
    // Bindings no term holds, each signed by its address's own key: the old issuer's after its term.
    const lateOldA = bind(idA, DID_A, 'orangecheck', at(977000), OLD_ISSUER);
    const lateOldB = bind(idB, DID_B, 'orangecheck', at(977000), OLD_ISSUER);
    const laterOldB = bind(idB, DID_B, 'orangecheck', at(977100), OLD_ISSUER);
    const lateUserE = bind(idE, DID_E, 'user', at(977000), OLD_ISSUER);
    const pastTipOldE = bind(idE, DID_E, 'orangecheck', { height: 977300, block: HEADERS['977200']! }, OLD_ISSUER);
    // The old issuer's, after its term: a binding of E naming a block off the chain, and a takeover of A naming one past the tip.
    const offChainOldE = bind(idE, DID_E, 'orangecheck', { height: 977100, block: 'cd'.repeat(32) }, OLD_ISSUER);
    const pastTipTakeoverA = takeoverRecord({
        didOc: DID_A,
        address: idA.address,
        nostr: idA.nostr,
        binding: recordId(bindingA),
        issuer: OLD_ISSUER,
        since: { height: 977300, block: HEADERS['977200']! },
    });
    const { nostr_sig: _lateOldBNostr, ...lateOldBNoNostr } = signed(lateOldB, OLD_ISSUER_KEY, KEYS_B);
    const { address_sig: _lateOldEAddress, nostr_sig: _lateOldENostr, ...lateOldEIssuerAlone } = signed(lateOldE, OLD_ISSUER_KEY, KEYS_E);
    const offChainOldB = bind(idB, DID_B, 'orangecheck', { height: 977100, block: 'cd'.repeat(32) }, OLD_ISSUER);
    const { nostr_sig: _bindingDNostr, ...bindingDNoNostr } = envBindingD;
    const { nostr_sig: _oldTakeoverANostr, ...oldIssuerTakeoverANoNostr } = signed(oldIssuerTakeoverA, OLD_ISSUER_KEY, KEYS_A);
    // The current issuer with B's own key: a second binding of B's user-held address.
    const secondBindingB = bind(idB, DID_B, 'orangecheck', at(977100));
    // A second retire of C's binding, and a second takeover of A's by the current issuer with A's own key.
    const retireC2 = retireRecord({
        didOc: DID_C,
        address: idC.address,
        binding: recordId(bindingC),
        issuer: ISSUER,
        since: at(977200),
        reason: 'withdrawn',
    });
    const secondTakeoverA = takeOver(idA, DID_A, recordId(bindingA), at(977200));
    // Issuer records that must not be followed.
    const strangerRotation = issuerRecord({ old: STRANGER, new: ISSUER, since: at(977000) });
    const envStrangerRotation: SignedIssuerRecord = {
        record: strangerRotation,
        ...rotationSign(strangerRotation, STRANGER_KEY, ISSUER_KEY),
    };
    const backRotation = issuerRecord({ old: ISSUER, new: OLD_ISSUER, since: at(977100) });
    const envBackRotation: SignedIssuerRecord = {
        record: backRotation,
        ...rotationSign(backRotation, ISSUER_KEY, OLD_ISSUER_KEY),
    };
    // Hand-overs out of the first issuer to a third key, out of the current one onward, and into the first from a third key.
    const strangerHandover = issuerRecord({ old: OLD_ISSUER, new: STRANGER, since: at(977000) });
    const envStrangerHandover: SignedIssuerRecord = {
        record: strangerHandover,
        ...rotationSign(strangerHandover, OLD_ISSUER_KEY, STRANGER_KEY),
    };
    const onwardHandover = issuerRecord({ old: ISSUER, new: STRANGER, since: at(977100) });
    const envOnwardHandover: SignedIssuerRecord = { record: onwardHandover, ...rotationSign(onwardHandover, ISSUER_KEY, STRANGER_KEY) };
    const lateHandover = issuerRecord({ old: OLD_ISSUER, new: STRANGER, since: at(977100) });
    const envLateHandover: SignedIssuerRecord = { record: lateHandover, ...rotationSign(lateHandover, OLD_ISSUER_KEY, STRANGER_KEY) };
    const earlyOnward = issuerRecord({ old: ISSUER, new: STRANGER, since: at(976900) });
    const envEarlyOnward: SignedIssuerRecord = { record: earlyOnward, ...rotationSign(earlyOnward, ISSUER_KEY, STRANGER_KEY) };
    const strangerOnward = issuerRecord({ old: STRANGER, new: JUNK_X, since: at(977100) });
    const envStrangerOnward: SignedIssuerRecord = { record: strangerOnward, ...rotationSign(strangerOnward, STRANGER_KEY, JUNK_X_KEY) };
    const intoFirst = issuerRecord({ old: STRANGER, new: OLD_ISSUER, since: at(977100) });
    const envIntoFirst: SignedIssuerRecord = { record: intoFirst, ...rotationSign(intoFirst, STRANGER_KEY, OLD_ISSUER_KEY) };
    const junk = (since: Since) => {
        const record = issuerRecord({ old: JUNK_X, new: JUNK_Y, since });
        return { record, ...rotationSign(record, JUNK_X_KEY, JUNK_Y_KEY) };
    };
    const offChainRotation = issuerRecord({ old: OLD_ISSUER, new: ISSUER, since: { height: 977000, block: HEADERS['977100']! } });
    const envOffChainRotation: SignedIssuerRecord = {
        record: offChainRotation,
        ...rotationSign(offChainRotation, OLD_ISSUER_KEY, ISSUER_KEY),
    };
    const envForgedRotation: SignedIssuerRecord = {
        ...envRotation,
        new_sig: signMessage(STRANGER, rotation, STRANGER_KEY),
    };

    // A read of a tag: each copy's anchor is a proof the caller checked, or null where it has none that verifies.
    const read = (records: Anchored[], complete = true) => ({ complete, records });
    const found = (records: [unknown, number?][], complete = true) => ({
        complete,
        records: records.map(([envelope, height]) => copy(envelope, height ?? null)),
    });
    // A copy whose anchor the caller did not check: neither a proof nor null, which the type forbids.
    const unchecked = (envelope: unknown) => ({ envelope }) as unknown as Anchored;
    const A_SET = found([
        [envBindingA, ANCHOR.bindingA],
        [envTakeoverA, ANCHOR.takeoverA],
    ]);
    const B_SET = found([[envBindingB, ANCHOR.bindingB]]);
    const A_HELD = found([[envBindingA, ANCHOR.bindingA]]);

    // ── lock authorizations (KEY-HOLDER §3.2) ──
    const authInput = (f: AuthorizeFields) => ({
        did_oc: f.didOc,
        address: f.address,
        operation: f.operation,
        ...(f.credentialId !== undefined ? { credential_id: f.credentialId } : {}),
        nonce: f.nonce,
    });
    const authNonce = (op: string) => toHex(label(`authorize nonce ${op}`));
    const AUTH_ADD: AuthorizeFields = {
        didOc: DID_A,
        address: idA.address,
        operation: 'add_passkey',
        credentialId: toB64url(CRED_2),
        nonce: authNonce('add_passkey'),
    };
    const AUTH_REMOVE: AuthorizeFields = {
        ...AUTH_ADD,
        operation: 'remove_passkey',
        credentialId: toB64url(CRED_1),
        nonce: authNonce('remove_passkey'),
    };
    const AUTH_PHRASE: AuthorizeFields = { didOc: DID_A, address: idA.address, operation: 'phrase_copy', nonce: authNonce('phrase_copy') };
    const AUTH_ROTATE: AuthorizeFields = { didOc: DID_A, address: idA.address, operation: 'wallet_rotate', nonce: authNonce('wallet_rotate') };
    /** A case for checkAuthorize: what ochk.io rebuilds, and a signature by signer over signedText (by default, the same text). */
    const authCheck = (
        name: string,
        f: AuthorizeFields,
        lookup: unknown,
        expected: object,
        signer: { address: string; addressKey: Uint8Array } = KEYS_A,
        signedText = authorizeText(f)
    ) => ({
        name,
        input: {
            authorize: authInput(f),
            address_sig: signMessage(signer.address, signedText, signer.addressKey),
            signed_by: signer.address,
            signed_text: signedText,
            lookup,
        },
        expected,
    });

    // ── wallet links ──
    const link = (id: { address: string }, didOc: string, wallet: string, binding: string, since: Since) =>
        walletLinkRecord({ didOc, address: id.address, wallet, binding, since });
    const linked = (record: string, identity: AddressKey, wallet: AddressKey): SignedWalletRecord => ({
        record,
        ...walletLinkSign(record, identity, wallet),
    });
    const unlinked = (record: string, key: AddressKey): SignedWalletRecord => ({ record, ...walletUnlinkSign(record, key) });

    // A links its wallet after the takeover; B, passkey first, links its own.
    const linkA = link(idA, DID_A, WALLET_A.address, recordId(bindingA), at(977200));
    const envLinkA = linked(linkA, KEYS_A, WALLET_A);
    const linkB = link(idB, DID_B, WALLET_B.address, recordId(bindingB), at(977000));
    const envLinkB = linked(linkB, KEYS_B, WALLET_B);
    // A's wallet linked to B too.
    const linkAWalletToB = link(idB, DID_B, WALLET_A.address, recordId(bindingB), at(977200));
    const envLinkAWalletToB = linked(linkAWalletToB, KEYS_B, WALLET_A);
    // Ending A's link, by the wallet or by the identity.
    const unlinkA = walletUnlinkRecord({
        didOc: DID_A,
        address: idA.address,
        wallet: WALLET_A.address,
        link: recordId(linkA),
        since: at(977200),
    });
    const envUnlinkByWallet = unlinked(unlinkA, WALLET_A);
    const envUnlinkByIdentity = unlinked(unlinkA, KEYS_A);
    // B's own unlink naming A's link: not B's to end.
    const strangerUnlink = walletUnlinkRecord({
        didOc: DID_B,
        address: idB.address,
        wallet: WALLET_A.address,
        link: recordId(linkA),
        since: at(977200),
    });
    const envStrangerUnlink = unlinked(strangerUnlink, KEYS_B);
    // A link whose since block is before the takeover's; one made in the window; one naming C's binding.
    const linkEarlyA = link(idA, DID_A, WALLET_A.address, recordId(bindingA), at(977000));
    const linkWindowA = link(idA, DID_A, WALLET_A.address, recordId(bindingA), at(977100));
    const linkWrongBinding = link(idA, DID_A, WALLET_A.address, recordId(bindingC), at(977200));
    // C's address as the wallet: a key orangecheck holds.
    const linkToHeld = link(idA, DID_A, idC.address, recordId(bindingA), at(977200));
    const envLinkToHeld = linked(linkToHeld, KEYS_A, KEYS_C);
    const linkOffChain = link(idA, DID_A, WALLET_A.address, recordId(bindingA), {
        height: 977200,
        block: HEADERS['977100']!,
    });
    const LINK_ANCHOR = { linkA: 977203, unlinkA: 977204, linkAWalletToB: 977205, linkB: 977010 };
    const walletCase = (
        address: string,
        addressRecords: ReturnType<typeof found>,
        walletRecords: { complete: boolean; records: Anchored[] },
        expected: unknown,
        extra: { name?: string; at?: number; wallet?: string } = {}
    ) => ({
        ...(extra.name ? { name: extra.name } : {}),
        input: {
            address,
            wallet: extra.wallet ?? WALLET_A.address,
            address_records: addressRecords,
            wallet_records: walletRecords,
            ...(extra.at !== undefined ? { at: extra.at } : {}),
        },
        expected,
    });
    const linkedTo = (id: { address: string }, record: string, anchoredAt: number) => ({
        status: 'linked',
        address: id.address,
        link: recordId(record),
        anchored_at: anchoredAt,
    });
    const accept = { accept: true, reason: 'linked' };
    const refusedAs = (reason: string) => ({ accept: false, reason });

    // ── locks ──
    const lockA1 = lockWithPasskey({
        identitySecret: I_A,
        walletSecret: W_A,
        prfOutput: PRF_1,
        credentialId: CRED_1,
        didOc: DID_A,
        nonce: nonce('A passkey 1'),
    });
    const lockA2 = lockWithPasskey({
        identitySecret: I_A,
        walletSecret: W_A,
        prfOutput: PRF_2,
        credentialId: CRED_2,
        didOc: DID_A,
        nonce: nonce('A passkey 2'),
    });
    const phraseA = lockWithPhrase({ identitySecret: I_A, walletSecret: W_A, didOc: DID_A, nonce: nonce('A phrase') });
    // Sealed correctly under passkey 1, but holding B's identity secret beside A's address.
    const mismatchHead = { method: 'passkey' as const, did_oc: DID_A, credential_id: toB64url(CRED_1), address: idA.address };
    const mismatchNonce = nonce('mismatch');
    const lockMismatch = {
        v: 1,
        ...mismatchHead,
        nonce: toB64url(mismatchNonce),
        ciphertext: toB64url(
            gcm(passkeyKek(PRF_1), mismatchNonce, lockAad(mismatchHead)).encrypt(concat(I_B, W_A))
        ),
    };

    // Sealed correctly under A's phrase, but holding B's identity secret beside A's address.
    const phraseHead = { method: 'phrase' as const, did_oc: DID_A, address: idA.address };
    const phraseMismatchNonce = nonce('phrase mismatch');
    const phraseMismatch = {
        v: 1,
        ...phraseHead,
        nonce: toB64url(phraseMismatchNonce),
        ciphertext: toB64url(gcm(phraseKek(W_A), phraseMismatchNonce, lockAad(phraseHead)).encrypt(I_B)),
    };

    // ── lock v2: A's bundle under K, and each passkey's copy of K ──
    const K_A = bundleKey('A');
    const bundleA = lockBundle({ identitySecret: I_A, walletSecret: W_A, didOc: DID_A, bundleKey: K_A, nonce: nonce('A bundle') });
    const keyCopy = (bundle: LockBundle, k: BundleKey, prf: Uint8Array, cred: Uint8Array, n: string) =>
        lockKeyWithPasskey({ bundle, bundleKey: k, prfOutput: prf, credentialId: cred, nonce: nonce(n) });
    const keyA1 = keyCopy(bundleA, K_A, PRF_1, CRED_1, 'A passkey 1 v2');
    const keyA2 = keyCopy(bundleA, K_A, PRF_2, CRED_2, 'A passkey 2 v2');
    // Sealed correctly under K and bundleA's own fields, but holding B's identity secret beside A's address.
    const bundleMismatchNonce = nonce('bundle mismatch');
    const bundleMismatch = {
        ...bundleA,
        nonce: toB64url(bundleMismatchNonce),
        ciphertext: toB64url(gcm(K_A.key, bundleMismatchNonce, bundleAad(bundleA)).encrypt(concat(I_B, W_A))),
    };

    // ── rotations of A (wallet_rotate), each with the draws it was given ──
    const W_A_WORDS = label('wallet A new words');
    const W_A_LOCK = label('wallet A new lock');
    const K_A_LOCK = bundleKey('A new lock');
    const K_A_RESTORE = bundleKey('A restore');
    const K_A_V1 = bundleKey('A v1 new words');
    const rotateA = (
        depth: RotateDepth,
        from: BundleKey | null,
        draws: { w?: Uint8Array; k?: BundleKey },
        n: string,
        passkeys: [Uint8Array, Uint8Array, string][]
    ) => {
        const r = rotateLock({
            depth,
            didOc: DID_A,
            identitySecret: I_A,
            walletSecret: W_A,
            bundleKey: from,
            ...(draws.w ? { newWalletSecret: draws.w } : {}),
            ...(draws.k ? { newBundleKey: draws.k } : {}),
            nonce: nonce(n),
        });
        const copies = passkeys.map(([prf, cred, cn]) => ({ credential_id: toB64url(cred), copy: keyCopy(r.bundle, r.bundleKey, prf, cred, cn), prf, cn }));
        const vector = {
            input: {
                depth,
                did_oc: DID_A,
                identity_secret: toHex(I_A),
                wallet_secret: toHex(W_A),
                bundle_key: from ? toHex(from.key) : null,
                kid: from ? from.kid : null,
                ...(draws.w ? { new_wallet_secret: toHex(draws.w) } : {}),
                ...(draws.k ? { new_bundle_key: toHex(draws.k.key), new_kid: draws.k.kid } : {}),
                nonce: toB64url(nonce(n)),
                copies: copies.map((c) => ({ credential_id: c.credential_id, prf_output: toHex(c.prf), nonce: toB64url(nonce(c.cn)) })),
            },
            expected: {
                bundle: r.bundle,
                aad: new TextDecoder().decode(bundleAad(r.bundle)),
                bundle_key: toHex(r.bundleKey.key),
                kid: r.bundleKey.kid,
                wallet_secret: toHex(r.walletSecret),
                phrase: secretToMnemonic(r.walletSecret),
                copies: copies.map((c) => ({ credential_id: c.credential_id, copy: c.copy })),
                opens: { ok: true, identity_secret: toHex(I_A), wallet_secret: toHex(r.walletSecret) },
            },
        };
        return { ...r, copies: copies.map((c) => ({ credential_id: c.credential_id, copy: c.copy })), vector };
    };
    const words = rotateA('new_words', K_A, { w: W_A_WORDS }, 'A new words', []);
    const wordsV1 = rotateA('new_words', null, { w: W_A_WORDS, k: K_A_V1 }, 'A v1 new words', [[PRF_1, CRED_1, 'A v1 new words passkey 1']]);
    const newLock = rotateA('new_lock', K_A, { w: W_A_LOCK, k: K_A_LOCK }, 'A new lock', [[PRF_1, CRED_1, 'A new lock passkey 1']]);
    const restore = rotateA('restore', null, { k: K_A_RESTORE }, 'A restore', [[PRF_3, CRED_3, 'A restore passkey 3']]);
    const ID_1 = toB64url(CRED_1);
    const ID_2 = toB64url(CRED_2);
    const ID_3 = toB64url(CRED_3);
    const held = (copy: PasskeyCopy) => ({ credential_id: copy.credential_id!, copy });
    /** A's lock at ochk.io: v2 (bundleA, passkeys 1 and 2) or v1 (passkeys 1 and 2), with the phrase copy unless said. */
    const V2_STATE = { bundle: bundleA, copies: [held(keyA1), held(keyA2)], phrase: true };
    const V1_STATE = { bundle: null, copies: [held(lockA1), held(lockA2)], phrase: true };
    const commitCase = (
        name: string,
        depth: RotateDepth,
        state: object,
        bundle: unknown,
        copies: unknown,
        expected: object,
        newCredential?: string
    ) => ({
        name,
        input: { depth, did_oc: DID_A, address: idA.address, state, ...(newCredential ? { new_credential: newCredential } : {}), bundle, copies },
        expected,
    });
    const committed = (store: string[], remove: string[], restoring = false) => ({
        ok: true,
        store,
        remove,
        phrase: restoring ? 'keep' : 'delete',
        phrase_removed: restoring ? 'keep' : 'clear',
    });
    const refused = (reason: string) => ({ ok: false, reason });

    // ── the handover ──
    // ochk.io's custody seal of A's I, the handover of I to a frame for one takeover of A's
    // binding, and what the frame then signs.
    const sealKey = await x25519Pair('custody seal key');
    const frameKey = await x25519Pair('frame key');
    const otherFrameKey = await x25519Pair('other frame key');
    const SEAL_EKM = label('custody seal ephemeral');
    const HANDOVER_EKM = label('handover ephemeral');
    const sealBound = { did_oc: DID_A, address: idA.address };
    const sealAadA = custodySealAad({ didOc: DID_A, address: idA.address, kid: SEAL_KID });
    const sealA = await hpkeSeal(sealKey.publicKey, CUSTODY_SEAL_INFO, SEAL_EKM, I_A, sealAadA);
    const custodySealA = { v: 1, kid: SEAL_KID, enc: sealA.enc, ct: sealA.ct };
    // B's identity secret, sealed correctly beside A's account and address.
    const sealB = await hpkeSeal(sealKey.publicKey, CUSTODY_SEAL_INFO, label('custody seal mismatch ephemeral'), I_B, sealAadA);
    const custodySealMismatch = { v: 1, kid: SEAL_KID, enc: sealB.enc, ct: sealB.ct };
    // The re-seal: A's I, opened from kx01's seal, sealed again to the next seal key.
    const nextSealKey = await x25519Pair('next custody seal key');
    const RESEAL_EKM = label('custody reseal ephemeral');
    const resealAadA = custodySealAad({ didOc: DID_A, address: idA.address, kid: NEXT_SEAL_KID });
    const resealA = await hpkeSeal(nextSealKey.publicKey, CUSTODY_SEAL_INFO, RESEAL_EKM, I_A, resealAadA);
    const custodyResealA = { v: 1, kid: NEXT_SEAL_KID, enc: resealA.enc, ct: resealA.ct };
    const handoverFields = {
        didOc: DID_A,
        address: idA.address,
        binding: recordId(bindingA),
        takeoverId: TAKEOVER_ID,
        frameKey: toB64url(frameKey.publicKey),
    };
    const lines = (f: typeof handoverFields) => ({
        did_oc: f.didOc,
        address: f.address,
        binding: f.binding,
        takeover_id: f.takeoverId,
        frame_key: f.frameKey,
    });
    const handoverA = await sealHandoverWith(I_A, handoverFields, HANDOVER_EKM);
    // B's identity secret, sealed correctly to the frame under A's fields.
    const handoverB = await hpkeSeal(
        frameKey.publicKey,
        HANDOVER_INFO,
        label('handover mismatch ephemeral'),
        I_B,
        handoverAad(handoverFields)
    );
    const handoverInput = (f = handoverFields, handover: object = handoverA, key = frameKey.privateKey) => ({
        handover,
        fields: lines(f),
        frame_private_key: toHex(key),
    });
    // ── the opener's texts ──
    // The job ochk.io signs for kx03's handover, and the opener's calls, each by its own Ed25519 key.
    const HANDOVER_SIGNER = { kid: 'ko-handover-1', seed: label('handover signing key') };
    const OPENER_SIGNER = { kid: 'ko-opener-1', seed: label('opener signing key') };
    const edPublic = (k: { seed: Uint8Array }) => toB64url(ed25519.getPublicKey(k.seed));
    const edSign = (text: string, k: { seed: Uint8Array }) => toB64url(ed25519.sign(utf8(text), k.seed));
    const HANDOVER_ID = '3a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
    const jobA: OpenerJobFields = {
        handover_id: HANDOVER_ID,
        takeover_id: TAKEOVER_ID,
        did_oc: DID_A,
        address: idA.address,
        binding: JSON.stringify(envBindingA),
        binding_id: recordId(bindingA),
        sealed: custodySealA,
        frame_key: toB64url(frameKey.publicKey),
        not_after: '2026-11-28T12:15:00.000Z',
    };
    const jobTextA = jobText(HANDOVER_SIGNER.kid, jobA);
    const jobSigA = edSign(jobTextA, HANDOVER_SIGNER);
    // The re-seal job ochk.io signs for kx06, by the same handover key.
    const resealJobA: ResealJobFields = {
        reseal_id: '7c6b5a49-3827-4165-9483-a2b1c0d9e8f7',
        did_oc: DID_A,
        address: idA.address,
        binding: JSON.stringify(envBindingA),
        binding_id: recordId(bindingA),
        sealed: custodySealA,
        to_kid: NEXT_SEAL_KID,
        not_after: '2026-11-28T13:00:00.000Z',
    };
    const resealTextA = resealJobText(HANDOVER_SIGNER.kid, resealJobA);
    const resealSigA = edSign(resealTextA, HANDOVER_SIGNER);
    const resealCase = (name: string, kid: string, job: ResealJobFields, sig = resealSigA) => ({
        name,
        input: { kid, job, sig },
        expected: { verifies: false },
    });
    const jobCase = (name: string, kid: string, job: OpenerJobFields, sig = jobSigA) => ({
        name,
        input: { kid, job, sig },
        expected: { verifies: false },
    });
    const POLL_PATH = '/api/internal/keys/handovers';
    const ANSWER_PATH = `/api/internal/keys/handovers/${HANDOVER_ID}`;
    const requestCase = (name: string, method: string, path: string, ts: string, body: string) => {
        const text = requestText(OPENER_SIGNER.kid, method, path, ts, utf8(body));
        return {
            name,
            input: { kid: OPENER_SIGNER.kid, method, path, ts, body },
            expected: { body_sha256: toHex(sha256(utf8(body))), text, sig: edSign(text, OPENER_SIGNER) },
        };
    };
    const requests = [
        requestCase("the opener's poll", 'GET', POLL_PATH, '1795867200', ''),
        requestCase(
            'its answer, the handover',
            'POST',
            ANSWER_PATH,
            '1795867203',
            JSON.stringify({ takeover_id: TAKEOVER_ID, handover: handoverA })
        ),
        requestCase(
            'its answer, a refusal',
            'POST',
            ANSWER_PATH,
            '1795867204',
            JSON.stringify({ takeover_id: TAKEOVER_ID, refused: 'not_custodial' })
        ),
    ];
    const answer = requests[1]!;
    const requestRefused = (name: string, change: Partial<typeof answer.input>, sig = answer.expected.sig) => ({
        name,
        input: { ...answer.input, ...change, sig },
        expected: { verifies: false },
    });

    // kr03's envelope before the issuer signs it: what signTakeover gives, with fixed BIP-340 aux bytes.
    const { issuer_sig: _issuerSig, ...takeoverRequestA } = envTakeoverA;

    const derivation = (id: string, I: Uint8Array, W: Uint8Array, description: string) => {
        const identity = deriveIdentity(I);
        const main = deriveWallet(W, 'mainnet');
        const test = deriveWallet(W, 'testnet');
        return {
            id,
            category: 'derivation',
            description,
            input: { identity_secret: toHex(I), wallet_secret: toHex(W), federation_id: FEDERATION_ID },
            expected: {
                identity: {
                    mnemonic: secretToMnemonic(I),
                    address: identity.address,
                    nostr: identity.nostr,
                    npub: identity.npub,
                },
                wallet: {
                    mnemonic: main.mnemonic,
                    fingerprint: main.fingerprint,
                    mainnet: {
                        account_path: main.accountPath,
                        account_xpub: main.accountXpub,
                        receive_0: main.address(0, 0),
                        change_0: main.address(1, 0),
                    },
                    testnet: {
                        account_path: test.accountPath,
                        account_xpub: test.accountXpub,
                        receive_0: test.address(0, 0),
                        change_0: test.address(1, 0),
                    },
                    fedimint_root_prk: toHex(fedimintRootSecret(W)),
                    fedimint_client_prk: toHex(fedimintClientSecret(W, FEDERATION_ID)),
                },
            },
        };
    };

    return {
        version: 'oc-keys/v1',
        note: 'Every secret and private key here is a disclosed burn key, derived from a published label (keys/test/vectors.build.ts). None guards anything; never send funds to these addresses. Rebuild with `yarn vectors` in keys/.',
        constants: {
            prf_salt: toHex(PRF_SALT),
            passkey_kek_info: 'oc-keys/v1 passkey kek',
            phrase_kek_info: 'oc-keys/v1 phrase kek',
            identity_path: "m/84'/0'/0'/0/0",
            nostr_path: "m/44'/1237'/0'/0/0",
            fedimint_client_salt: 'Fedimint Client Salt',
            hpke_suite: { kem_id: 0x20, kdf_id: 0x01, aead_id: 0x02 },
            custody_seal_info: CUSTODY_SEAL_INFO,
            handover_info: HANDOVER_INFO,
        },
        chain: { headers: HEADERS },
        issuer: {
            note: 'A placeholder for the first issuer, the address the spec names. Every record and key-holder vector is checked against the terms this name and this complete read resolve to (ki01).',
            named: OLD_ISSUER,
            lookup: read([copy(envRotation, ROTATION_ANCHOR)]),
        },
        burn_keys: {
            issuer: { private_key: toHex(ISSUER_KEY), address: ISSUER },
            old_issuer: { private_key: toHex(OLD_ISSUER_KEY), address: OLD_ISSUER },
            stranger_issuer: { private_key: toHex(STRANGER_KEY), address: STRANGER },
            bip340_aux: toHex(AUX),
            custody_seal: {
                kid: SEAL_KID,
                ikm: toHex(sealKey.ikm),
                private_key: toHex(sealKey.privateKey),
                public_key: toB64url(sealKey.publicKey),
            },
            frame: { ikm: toHex(frameKey.ikm), private_key: toHex(frameKey.privateKey), public_key: toB64url(frameKey.publicKey) },
            other_frame: {
                ikm: toHex(otherFrameKey.ikm),
                private_key: toHex(otherFrameKey.privateKey),
                public_key: toB64url(otherFrameKey.publicKey),
            },
            next_custody_seal: {
                kid: NEXT_SEAL_KID,
                ikm: toHex(nextSealKey.ikm),
                private_key: toHex(nextSealKey.privateKey),
                public_key: toB64url(nextSealKey.publicKey),
            },
            handover_signer: { kid: HANDOVER_SIGNER.kid, seed: toHex(HANDOVER_SIGNER.seed), public_key: edPublic(HANDOVER_SIGNER) },
            opener: { kid: OPENER_SIGNER.kid, seed: toHex(OPENER_SIGNER.seed), public_key: edPublic(OPENER_SIGNER) },
        },
        vectors: [
            derivation('kd01', I_A, W_A, 'account A: identity address, Nostr key, wallet and Fedimint root'),
            derivation('kd02', I_B, W_B, 'account B: the same derivations for another pair of secrets'),

            {
                id: 'kl01',
                category: 'lock',
                description: 'passkey 1 locks {I, W}; its PRF output opens it',
                input: {
                    identity_secret: toHex(I_A),
                    wallet_secret: toHex(W_A),
                    did_oc: DID_A,
                    credential_id: toB64url(CRED_1),
                    prf_output: toHex(PRF_1),
                    nonce: toB64url(nonce('A passkey 1')),
                },
                expected: {
                    kek: toHex(passkeyKek(PRF_1)),
                    aad: new TextDecoder().decode(lockAad(lockA1)),
                    copy: lockA1,
                    opens: { ok: true, identity_secret: toHex(I_A), wallet_secret: toHex(W_A) },
                },
            },
            {
                id: 'kl02',
                category: 'lock',
                description: 'a second passkey locks the same {I, W} and opens to the same secrets',
                input: {
                    identity_secret: toHex(I_A),
                    wallet_secret: toHex(W_A),
                    did_oc: DID_A,
                    credential_id: toB64url(CRED_2),
                    prf_output: toHex(PRF_2),
                    nonce: toB64url(nonce('A passkey 2')),
                },
                expected: {
                    kek: toHex(passkeyKek(PRF_2)),
                    aad: new TextDecoder().decode(lockAad(lockA2)),
                    copy: lockA2,
                    opens: { ok: true, identity_secret: toHex(I_A), wallet_secret: toHex(W_A) },
                },
            },
            {
                id: 'kl03',
                category: 'lock_phrase',
                description: "the recovery phrase is W's 24 words; it opens the copy of I locked under W",
                input: {
                    identity_secret: toHex(I_A),
                    wallet_secret: toHex(W_A),
                    did_oc: DID_A,
                    nonce: toB64url(nonce('A phrase')),
                },
                expected: {
                    phrase: secretToMnemonic(W_A),
                    kek: toHex(phraseKek(W_A)),
                    aad: new TextDecoder().decode(lockAad(phraseA)),
                    copy: phraseA,
                    opens: { ok: true, identity_secret: toHex(I_A), wallet_secret: toHex(W_A) },
                },
            },
            {
                id: 'kl04',
                category: 'open',
                description: "wrong credential: passkey 2's PRF output does not open passkey 1's copy",
                input: { copy: lockA1, prf_output: toHex(PRF_2) },
                expected: { ok: false, reason: 'lock_open_failed' },
            },
            {
                id: 'kl05',
                category: 'open',
                description: 'tampered ciphertext: one bit flipped',
                input: { copy: { ...lockA1, ciphertext: flipBit(lockA1.ciphertext) }, prf_output: toHex(PRF_1) },
                expected: { ok: false, reason: 'lock_open_failed' },
            },
            {
                id: 'kl06',
                category: 'open',
                description: 'wrong AAD: the copy is unchanged but a field it is bound to says something else',
                cases: [
                    {
                        name: 'another did:oc',
                        input: { copy: { ...lockA1, did_oc: DID_B }, prf_output: toHex(PRF_1) },
                        expected: { ok: false, reason: 'lock_open_failed' },
                    },
                    {
                        name: 'another identity address',
                        input: { copy: { ...lockA1, address: idB.address }, prf_output: toHex(PRF_1) },
                        expected: { ok: false, reason: 'lock_open_failed' },
                    },
                    {
                        name: "passkey 2's credential id",
                        input: { copy: { ...lockA1, credential_id: toB64url(CRED_2) }, prf_output: toHex(PRF_1) },
                        expected: { ok: false, reason: 'lock_open_failed' },
                    },
                ],
            },
            {
                id: 'kl07',
                category: 'open_phrase',
                description: 'the phrase copy opens only with W',
                cases: [
                    {
                        name: "B's valid phrase",
                        input: { copy: phraseA, phrase: secretToMnemonic(W_B) },
                        expected: { ok: false, reason: 'lock_open_failed' },
                    },
                    {
                        name: 'a bad checksum',
                        input: {
                            copy: phraseA,
                            phrase: secretToMnemonic(W_A).split(' ').reverse().join(' '),
                        },
                        expected: { ok: false, reason: 'phrase_invalid' },
                    },
                    {
                        name: 'a valid 12-word phrase',
                        input: { copy: phraseA, phrase: `${'abandon '.repeat(11)}about` },
                        expected: { ok: false, reason: 'phrase_invalid' },
                    },
                ],
            },
            {
                id: 'kl08',
                category: 'open',
                description: "sealed correctly, but the identity secret inside is not the copy's address",
                input: { copy: lockMismatch, prf_output: toHex(PRF_1) },
                expected: { ok: false, reason: 'bundle_address_mismatch' },
            },

            {
                id: 'kl09',
                category: 'open_phrase',
                description: "sealed correctly under A's phrase, but the identity secret inside is not the copy's address",
                cases: [
                    {
                        name: "B's identity secret",
                        input: { copy: phraseMismatch, phrase: secretToMnemonic(W_A) },
                        expected: { ok: false, reason: 'bundle_address_mismatch' },
                    },
                ],
            },

            {
                id: 'kl10',
                category: 'lock_bundle',
                description: "v2: A's bundle, {I, W} under the account key K, one per account. The bundle names K by its kid",
                input: {
                    identity_secret: toHex(I_A),
                    wallet_secret: toHex(W_A),
                    did_oc: DID_A,
                    bundle_key: toHex(K_A.key),
                    kid: K_A.kid,
                    nonce: toB64url(nonce('A bundle')),
                },
                expected: {
                    aad: new TextDecoder().decode(bundleAad(bundleA)),
                    bundle: bundleA,
                    opens: { ok: true, identity_secret: toHex(I_A), wallet_secret: toHex(W_A) },
                },
            },
            ...(
                [
                    ['kl11', 'v2: passkey 1 locks K, not the pair; its PRF output opens K, and K the bundle', keyA1, PRF_1, CRED_1, 'A passkey 1 v2'],
                    ['kl12', 'v2: a second passkey locks the same K, and opens to the same secrets', keyA2, PRF_2, CRED_2, 'A passkey 2 v2'],
                ] as const
            ).map(([id, description, copy, prf, cred, n]) => ({
                id,
                category: 'lock_v2',
                description,
                input: {
                    bundle: bundleA,
                    bundle_key: toHex(K_A.key),
                    kid: K_A.kid,
                    credential_id: toB64url(cred),
                    prf_output: toHex(prf),
                    nonce: toB64url(nonce(n)),
                },
                expected: {
                    kek: toHex(passkeyKek(prf)),
                    aad: new TextDecoder().decode(lockAad(copy)),
                    copy,
                    opens: { ok: true, identity_secret: toHex(I_A), wallet_secret: toHex(W_A), kid: K_A.kid },
                },
            })),
            {
                id: 'kl13',
                category: 'open_v2',
                description: 'a v2 copy opens only with its passkey, beside the bundle of the K it holds, each unchanged',
                cases: (
                    [
                        ["passkey 2's PRF output on passkey 1's copy", keyA1, PRF_2, bundleA, 'lock_open_failed'],
                        ["the copy's ciphertext with one bit flipped", { ...keyA1, ciphertext: flipBit(keyA1.ciphertext) }, PRF_1, bundleA, 'lock_open_failed'],
                        ["the bundle's ciphertext with one bit flipped", keyA1, PRF_1, { ...bundleA, ciphertext: flipBit(bundleA.ciphertext) }, 'lock_open_failed'],
                        ["passkey 2's credential id on passkey 1's copy", { ...keyA1, credential_id: toB64url(CRED_2) }, PRF_1, bundleA, 'lock_open_failed'],
                        [
                            'the copy and the bundle both naming another kid',
                            { ...keyA1, kid: K_A_LOCK.kid },
                            PRF_1,
                            { ...bundleA, kid: K_A_LOCK.kid },
                            'lock_open_failed',
                        ],
                        ["passkey 1's v1 copy, called v2 under K's kid", { ...lockA1, v: 2, kid: K_A.kid }, PRF_1, bundleA, 'lock_open_failed'],
                        ["passkey 1's copy beside the bundle of another K", keyA1, PRF_1, newLock.bundle, 'bundle_mismatch'],
                        ["passkey 1's copy beside B's address", keyA1, PRF_1, { ...bundleA, address: idB.address }, 'bundle_mismatch'],
                        ["passkey 1's copy and no bundle", keyA1, PRF_1, null, 'malformed'],
                        ["sealed correctly under K, with B's identity secret beside A's address", keyA1, PRF_1, bundleMismatch, 'bundle_address_mismatch'],
                    ] as [string, unknown, Uint8Array, unknown, string][]
                ).map(([name, copy, prf, bundle, reason]) => ({
                    name,
                    input: { copy, prf_output: toHex(prf), bundle },
                    expected: { ok: false, reason },
                })),
            },

            {
                id: 'kz01',
                category: 'rotate',
                description: "new words on A's v2 lock: a new W under the same K, so every v2 copy still opens it and no copy is made",
                ...words.vector,
            },
            {
                id: 'kz02',
                category: 'rotate',
                description: "new words on A's v1 lock: the rotation first makes K, and the passkey that unlocked gets a v2 copy of it",
                ...wordsV1.vector,
            },
            {
                id: 'kz03',
                category: 'rotate',
                description: "new lock on A's v2 lock: a new W under a new K, wrapped under the passkey that unlocked",
                ...newLock.vector,
            },
            {
                id: 'kz04',
                category: 'rotate',
                description: 'restore with the recovery words: the same I and W under a new K, wrapped under the new passkey 3; the words stay the same',
                ...restore.vector,
            },
            {
                id: 'kz05',
                category: 'rotate_commit',
                description:
                    "what ochk.io's commit stores, keeps and deletes for each depth, from its own state and the finish's bundle and copies alone, or the first refusal",
                cases: [
                    commitCase('new words on the v2 lock: both v2 copies kept, the phrase copy deleted', 'new_words', V2_STATE, words.bundle, [], committed([], [])),
                    commitCase(
                        "new words on the v1 lock: passkey 1's copy of the new K stored, passkey 2's v1 copy deleted",
                        'new_words',
                        V1_STATE,
                        wordsV1.bundle,
                        wordsV1.copies,
                        committed([ID_1], [ID_2])
                    ),
                    commitCase('new words on the v1 lock with no copy of the new K', 'new_words', V1_STATE, wordsV1.bundle, [], refused('last_way_in')),
                    commitCase("new lock: passkey 1's copy of K' stored, passkey 2's copy of K deleted", 'new_lock', V2_STATE, newLock.bundle, newLock.copies, committed([ID_1], [ID_2])),
                    commitCase('new lock with no copy of the new K', 'new_lock', V2_STATE, newLock.bundle, [], refused('last_way_in')),
                    commitCase(
                        "restore: the new passkey's copy stored, every other copy deleted, the phrase copy kept",
                        'restore',
                        V2_STATE,
                        restore.bundle,
                        restore.copies,
                        committed([ID_3], [ID_1, ID_2], true),
                        ID_3
                    ),
                    commitCase(
                        "restore of the v1 lock: the same",
                        'restore',
                        V1_STATE,
                        restore.bundle,
                        restore.copies,
                        committed([ID_3], [ID_1, ID_2], true),
                        ID_3
                    ),
                    commitCase(
                        "restore naming the new passkey, with no copy for it",
                        'restore',
                        V2_STATE,
                        restore.bundle,
                        [],
                        refused('last_way_in'),
                        ID_3
                    ),
                    commitCase('restore with no phrase copy to restore from', 'restore', { ...V2_STATE, phrase: false }, restore.bundle, restore.copies, refused('no_phrase'), ID_3),
                    commitCase('new words finishing with the bundle of a new K', 'new_words', V2_STATE, newLock.bundle, newLock.copies, refused('depth_mismatch')),
                    commitCase('new lock finishing with the bundle of the same K', 'new_lock', V2_STATE, words.bundle, [], refused('depth_mismatch')),
                    commitCase(
                        'restore finishing with the bundle of the same K',
                        'restore',
                        V2_STATE,
                        words.bundle,
                        [held(keyCopy(words.bundle, K_A, PRF_3, CRED_3, 'A same K passkey 3'))],
                        refused('depth_mismatch'),
                        ID_3
                    ),
                    commitCase(
                        'new lock with a copy for passkey 3, which A does not have',
                        'new_lock',
                        V2_STATE,
                        newLock.bundle,
                        [held(keyCopy(newLock.bundle, K_A_LOCK, PRF_3, CRED_3, 'A new lock passkey 3'))],
                        refused('unknown_credential')
                    ),
                    commitCase("new lock with passkey 1's copy of the old K", 'new_lock', V2_STATE, newLock.bundle, [held(keyA1)], refused('malformed')),
                    commitCase("new lock with passkey 1's v1 copy", 'new_lock', V2_STATE, newLock.bundle, [held(lockA1)], refused('malformed')),
                    commitCase('new lock with the same passkey twice', 'new_lock', V2_STATE, newLock.bundle, [...newLock.copies, ...newLock.copies], refused('malformed')),
                    commitCase(
                        "new lock with a copy filed under passkey 2's credential id",
                        'new_lock',
                        V2_STATE,
                        newLock.bundle,
                        [{ credential_id: ID_2, copy: newLock.copies[0]!.copy }],
                        refused('malformed')
                    ),
                    commitCase("new lock with a bundle of B's address", 'new_lock', V2_STATE, { ...newLock.bundle, address: idB.address }, newLock.copies, refused('malformed')),
                    commitCase('restore naming no new passkey', 'restore', V2_STATE, restore.bundle, restore.copies, refused('malformed')),
                    commitCase('new lock naming a new passkey, which only a restore makes', 'new_lock', V2_STATE, newLock.bundle, newLock.copies, refused('malformed'), ID_3),
                ],
            },

            {
                id: 'kr01',
                category: 'record',
                description: 'custodial binding: the issuer, and the key orangecheck made, which signs only this binding, once, at mint',
                input: copy(envBindingA, ANCHOR.bindingA),
                expected: { ok: true, id: recordId(bindingA), type: 'binding', signed: { issuer: true, address: true } },
            },
            {
                id: 'kr02',
                category: 'record',
                description: 'user binding (passkey first): issuer, identity address and Nostr key',
                input: copy(envBindingB, null),
                expected: { ok: true, id: recordId(bindingB), type: 'binding', signed: { issuer: true, address: true } },
            },
            {
                id: 'kr03',
                category: 'record',
                description: "takeover of A's custodial binding",
                input: copy(envTakeoverA, ANCHOR.takeoverA),
                expected: { ok: true, id: recordId(takeoverA), type: 'takeover', signed: { issuer: true, address: true } },
            },
            {
                id: 'kr04',
                category: 'record',
                description: "retire of C's custodial binding: the issuer's signature alone",
                input: copy(envRetireC, null),
                expected: { ok: true, id: recordId(retireC), type: 'retire', signed: { issuer: true, address: false } },
            },
            {
                id: 'kr05',
                category: 'record',
                description: "signature by the wrong address: the takeover's address_sig is B's",
                input: copy(takeoverWrongAddressSig, null),
                expected: { ok: false, reason: 'address_sig_invalid', signed: { issuer: true, address: false } },
            },
            {
                id: 'kr06',
                category: 'record',
                description: "a custodial binding without its key's proof of possession: refused, so an issuer binds only a key it holds",
                cases: [
                    {
                        name: 'no address_sig',
                        input: copy(bindingNoAddressSig, null),
                        expected: { ok: false, reason: 'address_sig_missing', signed: { issuer: true, address: false } },
                    },
                    {
                        name: 'no nostr_sig',
                        input: copy(bindingNoNostrSig, null),
                        expected: { ok: false, reason: 'nostr_sig_missing', signed: { issuer: true, address: true } },
                    },
                    {
                        name: "address_sig by B's address",
                        input: copy(bindingOtherAddressSig, null),
                        expected: { ok: false, reason: 'address_sig_invalid', signed: { issuer: true, address: false } },
                    },
                    {
                        name: "nostr_sig by B's Nostr key",
                        input: copy(bindingOtherNostrSig, null),
                        expected: { ok: false, reason: 'nostr_sig_invalid', signed: { issuer: true, address: true } },
                    },
                ],
            },
            {
                id: 'kr07',
                category: 'record',
                description: 'issued and signed by an issuer the verifier does not trust',
                input: copy(envStrangerBinding, null),
                expected: { ok: false, reason: 'issuer_unknown', signed: { issuer: false, address: false } },
            },
            {
                id: 'kr08',
                category: 'record',
                description: "names the trusted issuer, but the issuer signature is another key's",
                input: copy(forgedIssuerSig, null),
                expected: { ok: false, reason: 'issuer_sig_invalid', signed: { issuer: false, address: true } },
            },
            {
                id: 'kr09',
                category: 'record',
                description: 'not canonical text',
                cases: [
                    ['CRLF line ends', bindingA.replace(/\n/g, '\r\n')],
                    ['no final LF', bindingA.slice(0, -1)],
                    ['two final LFs', `${bindingA}\n`],
                    ['a padded value', bindingA.replace('key_holder: orangecheck', 'key_holder: orangecheck ')],
                    ['fields out of order', bindingA.replace(/(address: .*\n)(nostr: .*\n)/, '$2$1')],
                    ['capital key holder', bindingA.replace('key_holder: orangecheck', 'key_holder: Orangecheck')],
                    ['the funds word in place of the key holder', bindingA.replace('key_holder: orangecheck', 'custody: orangecheck')],
                    ['height with a leading zero', bindingA.replace('since_height: 977000', 'since_height: 0977000')],
                    ['an unknown field', bindingA.replace('key_holder:', 'note: hi\nkey_holder:')],
                    ['uppercase address', bindingA.replace(idA.address, idA.address.toUpperCase())],
                    ['a custodial binding without its trust line', bindingA.replace(/trust: .*\n/, '')],
                    ['a user binding with the custodial trust line', `${bindingB}trust: ${CUSTODIAL_TRUST}\n`],
                    ['changed takeover trust line', takeoverA.replace('cannot be proven', 'can be proven')],
                    ['an issuer record as an address record', rotation],
                    ['a wallet link as an address record', linkA],
                ].map(([name, record]) => ({
                    name,
                    input: copy({ record, issuer_sig: issuerSignAs(record!, ISSUER_KEY) }, null),
                    expected: { ok: false, reason: 'not_canonical', signed: { issuer: false, address: false } },
                })),
            },
            {
                id: 'kr10',
                category: 'record',
                description: "since: the named block must be the verifier's block at that height",
                cases: [
                    {
                        name: "977100's hash at height 977000",
                        input: copy(signed(offChain, ISSUER_KEY, KEYS_A), null),
                        expected: { ok: false, reason: 'since_not_on_chain', signed: { issuer: true, address: true } },
                    },
                    {
                        name: 'a height the verifier has no header for',
                        input: copy(signed(unknownHeight, ISSUER_KEY, KEYS_A), null),
                        expected: { ok: false, reason: 'since_unverified', signed: { issuer: true, address: true } },
                    },
                ],
            },
            {
                id: 'kr11',
                category: 'record',
                description: "the takeover's nostr_sig is by B's Nostr key",
                input: copy(nostrWrongKey, null),
                expected: { ok: false, reason: 'nostr_sig_invalid', signed: { issuer: true, address: true } },
            },
            {
                id: 'kr12',
                category: 'record',
                description: 'a user binding with no identity signature',
                input: copy(userMissingAddressSig, null),
                expected: { ok: false, reason: 'address_sig_missing', signed: { issuer: true, address: false } },
            },
            {
                id: 'kr13',
                category: 'record',
                description: `issuer terms: the old issuer's record counts only where its anchor is at or below the hand-over's (${ROTATION_ANCHOR}); the current issuer's only from the hand-over's since block`,
                cases: [
                    {
                        name: 'old issuer, anchored before the hand-over was',
                        input: copy(envBindingD, 977001),
                        expected: { ok: true, id: recordId(bindingD), type: 'binding', signed: { issuer: true, address: true } },
                    },
                    {
                        name: 'old issuer, anchored at the same block',
                        input: copy(envBindingD, ROTATION_ANCHOR),
                        expected: { ok: true, id: recordId(bindingD), type: 'binding', signed: { issuer: true, address: true } },
                    },
                    {
                        name: 'old issuer, anchored after',
                        input: copy(envBindingD, 977010),
                        expected: { ok: false, reason: 'issuer_retired', signed: { issuer: false, address: true } },
                    },
                    {
                        name: 'old issuer, no anchor',
                        input: copy(envBindingD, null),
                        expected: { ok: false, reason: 'issuer_retired', signed: { issuer: false, address: true } },
                    },
                    {
                        name: 'current issuer, a since block before its term',
                        input: copy(signed(tooEarly, ISSUER_KEY, KEYS_A), null),
                        expected: { ok: false, reason: 'issuer_not_yet', signed: { issuer: false, address: true } },
                    },
                ],
            },
            {
                id: 'kr14',
                category: 'record',
                description: 'the anchor: one at or below the since block cannot be, and the caller gives a height it checked or null, never nothing',
                cases: [
                    {
                        name: 'anchored at its since block',
                        input: copy(envBindingA, 977000),
                        expected: { ok: false, reason: 'bad_anchor', signed: { issuer: true, address: true } },
                    },
                    {
                        name: 'its anchor not checked',
                        input: unchecked(envBindingA),
                        expected: { ok: false, reason: 'anchor_unchecked', signed: { issuer: true, address: true } },
                    },
                ],
            },
            {
                id: 'kr15',
                category: 'record',
                description: "a custodial key's mint-time signatures, over its binding, prove nothing beside any other record",
                cases: [
                    {
                        name: "A's binding signatures on A's takeover",
                        input: copy({ ...envTakeoverA, ...mint }, null),
                        expected: { ok: false, reason: 'address_sig_invalid', signed: { issuer: true, address: false } },
                    },
                    {
                        name: "A's binding nostr_sig on A's takeover",
                        input: copy({ ...envTakeoverA, nostr_sig: mint.nostr_sig }, null),
                        expected: { ok: false, reason: 'nostr_sig_invalid', signed: { issuer: true, address: true } },
                    },
                    {
                        name: "A's binding signatures on a binding of A's address to another did:oc",
                        input: copy({ ...signed(bindA2), ...mint }, null),
                        expected: { ok: false, reason: 'address_sig_invalid', signed: { issuer: true, address: false } },
                    },
                    {
                        name: "A's binding signatures on a user binding of A's address",
                        input: copy({ ...signed(flipA), ...mint }, null),
                        expected: { ok: false, reason: 'address_sig_invalid', signed: { issuer: true, address: false } },
                    },
                    {
                        name: "A's binding signatures on a retire of A's binding",
                        input: copy({ ...signed(retireA), ...mint }, null),
                        expected: { ok: false, reason: 'custodial_key_signed', signed: { issuer: true, address: false } },
                    },
                    {
                        name: "a retire of C's binding signed by C's own key",
                        input: copy({ ...envRetireC, ...identitySignAny(retireC, KEYS_C) }, null),
                        expected: { ok: false, reason: 'custodial_key_signed', signed: { issuer: true, address: true } },
                    },
                ],
            },

            {
                id: 'kr16',
                category: 'record',
                description: "whether the issuer's term holds a copy is checked before its anchor, and an anchor at or below a since block only counts against one on the chain",
                cases: [
                    {
                        name: "the old issuer's binding of E after its term, anchored at its own since block: outside the term",
                        input: copy(signed(ownerBindingE(OLD_ISSUER), OLD_ISSUER_KEY, KEYS_E), 977100),
                        expected: { ok: false, reason: 'issuer_retired', signed: { issuer: false, address: true } },
                    },
                    {
                        name: 'naming a since block off the chain, anchored below the height it names: the chain decides',
                        input: copy(signed(offChain, ISSUER_KEY, KEYS_A), 976990),
                        expected: { ok: false, reason: 'since_not_on_chain', signed: { issuer: true, address: true } },
                    },
                ],
            },

            {
                id: 'ki01',
                category: 'issuers',
                description: "the first issuer and three copies of its hand-over with different proofs: the first term ends at the earliest anchor",
                input: {
                    named: OLD_ISSUER,
                    lookup: read([
                        copy(envRotation, ROTATION_ANCHOR + 2),
                        copy(envRotation, ROTATION_ANCHOR),
                        copy(envRotation, ROTATION_ANCHOR + 3),
                    ]),
                },
                expected: { ok: true, terms: ROTATED, suspects: [] },
            },
            {
                id: 'ki02',
                category: 'issuers',
                description: 'a hand-over into the first issuer is never followed, whoever signed it: nothing gives the first issuer one before it',
                cases: [
                    {
                        name: 'into the first issuer, signed by its key and a third',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envIntoFirst, 977102),
                            ]),
                        },
                        expected: { ok: true, terms: ROTATED, suspects: [] },
                    },
                    {
                        name: 'a verifier that names the current issuer as the first: the hand-over into it is not followed',
                        input: { named: ISSUER, lookup: read([copy(envRotation, ROTATION_ANCHOR)]) },
                        expected: { ok: true, terms: [{ address: ISSUER, from: 0 }], suspects: [] },
                    },
                ],
            },
            {
                id: 'ki03',
                category: 'issuers',
                description: 'a hand-over the new issuer did not sign is ignored',
                input: { named: OLD_ISSUER, lookup: read([copy(envForgedRotation, ROTATION_ANCHOR)]) },
                expected: { ok: true, terms: [{ address: OLD_ISSUER, from: 0 }], suspects: [] },
            },
            {
                id: 'ki04',
                category: 'issuers',
                description: 'a second hand-over into an issuer, out of an address off the walk, is ignored',
                input: {
                    named: OLD_ISSUER,
                    lookup: read([
                        copy(envRotation, ROTATION_ANCHOR),
                        copy(envStrangerRotation, 977001),
                    ]),
                },
                expected: { ok: true, terms: ROTATED, suspects: [] },
            },
            {
                id: 'ki05',
                category: 'issuers',
                description: 'a hand-over and one back: refused',
                input: {
                    named: OLD_ISSUER,
                    lookup: read([
                        copy(envRotation, ROTATION_ANCHOR),
                        copy(envBackRotation, 977102),
                    ]),
                },
                expected: { ok: false, reason: 'issuer_loop' },
            },
            {
                id: 'ki06',
                category: 'issuers',
                description: 'a hand-over signed by both whose since block is not on the chain: refused where it ends a term, noise where it was made after',
                cases: [
                    {
                        name: 'it ends the first term',
                        input: { named: OLD_ISSUER, lookup: read([copy(envOffChainRotation, ROTATION_ANCHOR)]) },
                        expected: { ok: false, reason: 'issuer_record_unverified' },
                    },
                    {
                        name: 'anchored after the hand-over that ended the term',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envOffChainRotation, 977150),
                            ]),
                        },
                        expected: { ok: true, terms: ROTATED, suspects: [] },
                    },
                    {
                        name: 'anchored first, at a height below the one it names: off the chain, any height can be, and it ends the term',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envOffChainRotation, 977000),
                            ]),
                        },
                        expected: { ok: false, reason: 'issuer_record_unverified' },
                    },
                ],
            },
            {
                id: 'ki07',
                category: 'issuers',
                description: 'a hand-over between two keys off the walk from the first issuer is ignored, whatever is wrong with it: anyone with two keys can sign one',
                cases: (
                    [
                        ['its since block is not on the chain', copy(junk({ height: 977000, block: HEADERS['977100']! }), null)],
                        ['its since height is past the tip', copy(junk({ height: 977300, block: HEADERS['977200']! }), null)],
                        ['anchored at its own since block', copy(junk(at(977000)), 977000)],
                    ] as const
                ).map(([name, record]) => ({
                    name,
                    input: { named: OLD_ISSUER, lookup: read([copy(envRotation, ROTATION_ANCHOR), record]) },
                    expected: { ok: true, terms: ROTATED, suspects: [] },
                })),
            },
            {
                id: 'ki08',
                category: 'issuers',
                description:
                    'a copy of a hand-over out of an issuer on the walk anchored at its since block, or one whose anchor the caller did not check, beside a good copy: refused, in any order',
                cases: [
                    {
                        name: 'the bad copy first',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, 977000),
                                copy(envRotation, ROTATION_ANCHOR),
                            ]),
                        },
                        expected: { ok: false, reason: 'bad_anchor' },
                    },
                    {
                        name: 'the bad copy last',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envRotation, 977000),
                            ]),
                        },
                        expected: { ok: false, reason: 'bad_anchor' },
                    },
                    {
                        name: 'on a later hand-over out of the first issuer, not the one that ends its term: no proof that verifies can put it there',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envLateHandover, 977100),
                            ]),
                        },
                        expected: { ok: false, reason: 'bad_anchor' },
                    },
                    {
                        name: 'a copy whose anchor was not checked',
                        input: {
                            named: OLD_ISSUER,
                            lookup: { complete: true, records: [copy(envRotation, ROTATION_ANCHOR), unchecked(envRotation)] },
                        },
                        expected: { ok: false, reason: 'anchor_unchecked' },
                    },
                ],
            },
            {
                id: 'ki09',
                category: 'issuers',
                description:
                    "a read of the issuer tag short of the floor resolves nothing, whatever it found: a hand-over it missed would leave a term's bindings unknown",
                cases: [
                    {
                        name: 'nothing found',
                        input: { named: OLD_ISSUER, lookup: read([], false) },
                        expected: { ok: false, reason: 'unavailable' },
                    },
                    {
                        name: 'the hand-over found',
                        input: { named: OLD_ISSUER, lookup: read([copy(envRotation, ROTATION_ANCHOR)], false) },
                        expected: { ok: false, reason: 'unavailable' },
                    },
                    {
                        name: 'the hand-over found, not yet anchored',
                        input: { named: OLD_ISSUER, lookup: read([copy(envRotation, null)], false) },
                        expected: { ok: false, reason: 'unavailable' },
                    },
                ],
            },
            {
                id: 'ki10',
                category: 'issuers',
                description:
                    'a hand-over out of the last issuer with no anchor yet resolves nothing: where the term ends is unknown until it has one',
                cases: [
                    {
                        name: 'out of the first issuer',
                        input: { named: OLD_ISSUER, lookup: read([copy(envRotation, null)]) },
                        expected: { ok: false, reason: 'handover_unanchored' },
                    },
                    {
                        name: 'out of the current issuer',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([copy(envRotation, ROTATION_ANCHOR), copy(envOnwardHandover, null)]),
                        },
                        expected: { ok: false, reason: 'handover_unanchored' },
                    },
                    {
                        name: 'out of the current issuer, anchored: its term ends there, and the key it names is an issuer from its since block',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envOnwardHandover, 977102),
                            ]),
                        },
                        expected: {
                            ok: true,
                            terms: [
                                ROTATED[0],
                                { address: ISSUER, from: 977000, until: { since: 977100, anchoredAt: 977102 } },
                                { address: STRANGER, from: 977100 },
                            ],
                            suspects: [],
                        },
                    },
                ],
            },
            {
                id: 'ki11',
                category: 'issuers',
                description:
                    "two hand-overs out of one issuer: the earliest anchored ends the term, and one anchored later or not at all was made outside it and names a suspect",
                cases: [
                    {
                        name: 'the second anchored later',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envStrangerHandover, 977050),
                            ]),
                        },
                        expected: { ok: true, terms: ROTATED, suspects: [STRANGER] },
                    },
                    {
                        name: 'the second not anchored: it names a suspect too',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([copy(envStrangerHandover, null), copy(envRotation, ROTATION_ANCHOR)]),
                        },
                        expected: { ok: true, terms: ROTATED, suspects: [STRANGER] },
                    },
                    {
                        name: 'the second anchored first: it is the hand-over',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envStrangerHandover, 977001),
                            ]),
                        },
                        expected: {
                            ok: true,
                            terms: [
                                { address: OLD_ISSUER, from: 0, until: { since: 977000, anchoredAt: 977001 } },
                                { address: STRANGER, from: 977000 },
                            ],
                            // The hand-over it set aside names a suspect.
                            suspects: [ISSUER],
                        },
                    },
                    {
                        name: "out of the current issuer, naming a block below its term: outside the term, so noise",
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envEarlyOnward, 977101),
                            ]),
                        },
                        expected: { ok: true, terms: ROTATED, suspects: [STRANGER] },
                    },
                    {
                        name: 'the same with no anchor: it names a suspect too',
                        input: { named: OLD_ISSUER, lookup: read([copy(envRotation, ROTATION_ANCHOR), copy(envEarlyOnward, null)]) },
                        expected: { ok: true, terms: ROTATED, suspects: [STRANGER] },
                    },
                    {
                        name: 'both anchored in one block: refused',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envStrangerHandover, ROTATION_ANCHOR),
                            ]),
                        },
                        expected: { ok: false, reason: 'conflicting_issuer_records' },
                    },
                ],
            },

            {
                id: 'ki12',
                category: 'issuers',
                description:
                    'suspects: a hand-over the walk sets aside names one, anchored or not, and so does each hand-over out of a suspect; a term issuer is never one',
                cases: [
                    {
                        name: 'set aside, and onward from it',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envStrangerHandover, 977050),
                                copy(envStrangerOnward, 977150),
                            ]),
                        },
                        expected: { ok: true, terms: ROTATED, suspects: [JUNK_X, STRANGER].sort() },
                    },
                    {
                        name: 'onward with no anchor',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envStrangerHandover, 977050),
                                copy(envStrangerOnward, null),
                            ]),
                        },
                        expected: { ok: true, terms: ROTATED, suspects: [JUNK_X, STRANGER].sort() },
                    },
                    {
                        name: 'set aside with no anchor, and onward from it with none',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envStrangerHandover, null),
                                copy(envStrangerOnward, null),
                            ]),
                        },
                        expected: { ok: true, terms: ROTATED, suspects: [JUNK_X, STRANGER].sort() },
                    },
                    {
                        name: 'a suspect handing on to a term issuer: it stays an issuer',
                        input: {
                            named: OLD_ISSUER,
                            lookup: read([
                                copy(envRotation, ROTATION_ANCHOR),
                                copy(envStrangerHandover, 977050),
                                copy(envStrangerRotation, 977060),
                            ]),
                        },
                        expected: { ok: true, terms: ROTATED, suspects: [STRANGER] },
                    },
                ],
            },

            {
                id: 'kh01',
                category: 'key_holder',
                description: 'a custodial binding alone: orangecheck holds the key',
                input: { address: idA.address, lookup: found([[envBindingA, ANCHOR.bindingA]]) },
                expected: { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(bindingA) },
            },
            {
                id: 'kh02',
                category: 'key_holder',
                description: 'a custodial binding and its takeover: the user holds the key, and orangecheck held it until the takeover',
                input: { address: idA.address, lookup: A_SET },
                expected: {
                    status: 'bound',
                    born: 'orangecheck',
                    holder: 'user',
                    binding: recordId(bindingA),
                    takeover: recordId(takeoverA),
                    takeover_since: 977100,
                    takeover_anchored_at: ANCHOR.takeoverA,
                },
            },
            {
                id: 'kh03',
                category: 'key_holder',
                description: 'a user binding alone: the user from the start',
                input: { address: idB.address, lookup: found([[envBindingB, ANCHOR.bindingB]]) },
                expected: { status: 'bound', born: 'user', holder: 'user', binding: recordId(bindingB) },
            },
            {
                id: 'kh04',
                category: 'key_holder',
                description: 'a custodial binding and its retire: retired',
                input: {
                    address: idC.address,
                    lookup: found([
                        [envBindingC, ANCHOR.bindingC],
                        [envRetireC, ANCHOR.retireC],
                    ]),
                },
                expected: {
                    status: 'bound',
                    born: 'orangecheck',
                    holder: 'retired',
                    binding: recordId(bindingC),
                    retire: recordId(retireC),
                    retire_reason: 'own_wallet',
                },
            },
            {
                id: 'kh05',
                category: 'key_holder',
                description: 'no record, and the read reached the floor: plain Bitcoin',
                input: { address: idE.address, lookup: found([]) },
                expected: { status: 'unbound' },
            },
            {
                id: 'kh06',
                category: 'key_holder',
                description: 'a bound address whose record cannot be fetched: refused',
                cases: [
                    {
                        name: 'the read did not reach the floor',
                        input: { address: idA.address, lookup: found([], false) },
                        expected: { status: 'refused', reason: 'unavailable' },
                    },
                    {
                        name: "the account's did:oc names a binding no relay served",
                        input: { address: idA.address, lookup: found([]), namedBinding: recordId(bindingA) },
                        expected: { status: 'refused', reason: 'named_binding_missing' },
                    },
                    {
                        name: 'the did:oc names a binding other than the one served',
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA, ANCHOR.bindingA]]),
                            namedBinding: recordId(bindingC),
                        },
                        expected: { status: 'refused', reason: 'named_binding_missing' },
                    },
                ],
            },
            {
                id: 'kh07',
                category: 'key_holder',
                description: 'a takeover with no binding before it: refused',
                cases: [
                    {
                        name: 'a takeover alone',
                        input: { address: idA.address, lookup: found([[envTakeoverA, ANCHOR.takeoverA]]) },
                        expected: refusedBy('takeover_without_binding', takeoverA, ANCHOR.takeoverA, { status: 'unbound' }),
                    },
                    {
                        name: "a takeover naming a binding that is not this address's",
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA], [signed(takeoverOfMissing, ISSUER_KEY, KEYS_A)]]),
                        },
                        expected: refusedBy('takeover_without_binding', takeoverOfMissing, null, HELD_A),
                    },
                ],
            },
            {
                id: 'kh08',
                category: 'key_holder',
                description: "a record the issuer and the address's key signed, no copy of which verifies here: refused, not read as absent",
                cases: [
                    {
                        name: 'the only copy of the takeover lost its Nostr signature',
                        input: { address: idA.address, lookup: found([[envBindingA], [takeoverStripped]]) },
                        expected: refusedBy('record_unverified', takeoverA, null, HELD_A),
                    },
                    {
                        name: 'the same, beside a good copy: the good copy counts',
                        input: { address: idA.address, lookup: found([[envBindingA], [takeoverStripped], [envTakeoverA]]) },
                        expected: {
                            status: 'bound',
                            born: 'orangecheck',
                            holder: 'user',
                            binding: recordId(bindingA),
                            takeover: recordId(takeoverA),
                            takeover_since: 977100,
                        },
                    },
                    {
                        name: "a binding whose since block the verifier's chain does not have yet",
                        input: { address: idA.address, lookup: found([[signed(unknownHeight, ISSUER_KEY, KEYS_A)]]) },
                        expected: refusedBy('record_unverified', unknownHeight, null, { status: 'unbound' }),
                    },
                ],
            },
            {
                id: 'kh09',
                category: 'key_holder',
                description: 'records no trusted issuer signed are ignored: anyone can publish one',
                cases: [
                    {
                        name: "a stranger's binding alone: plain Bitcoin",
                        input: { address: idA.address, lookup: found([[envStrangerBinding]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "a stranger's binding beside the real one",
                        input: { address: idA.address, lookup: found([[envStrangerBinding], [envBindingA]]) },
                        expected: { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(bindingA) },
                    },
                    {
                        name: 'a record for another address in the set',
                        input: { address: idA.address, lookup: found([[envBindingA], [envBindingB]]) },
                        expected: { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(bindingA) },
                    },
                ],
            },
            {
                id: 'kh10',
                category: 'key_holder',
                description: 'two bindings for one address, a user one beside the custodial one with no takeover: refused',
                input: { address: idA.address, lookup: found([[envBindingA], [signed(flipA, ISSUER_KEY, KEYS_A)]]) },
                // Neither has an anchor yet, so the cause is the one with the higher id.
                expected: refusedBy('conflicting_bindings', flipA, null, HELD_A),
            },
            {
                id: 'kh11',
                category: 'key_holder',
                description: 'a takeover of a binding orangecheck never held',
                input: {
                    address: idB.address,
                    lookup: found([[envBindingB], [signed(takeoverOfUser, ISSUER_KEY, KEYS_B)]]),
                },
                expected: refusedBy('takeover_of_user_binding', takeoverOfUser, null, USER_B),
            },
            {
                id: 'kh12',
                category: 'key_holder',
                description: 'a retire and a takeover of one binding, ordered by their anchors',
                cases: [
                    {
                        name: 'a retire made after the takeover has no effect: the key is the user’s',
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [envTakeoverA, ANCHOR.takeoverA],
                                [signed(retireA), 977205],
                            ]),
                        },
                        expected: {
                            status: 'bound',
                            born: 'orangecheck',
                            holder: 'user',
                            binding: recordId(bindingA),
                            takeover: recordId(takeoverA),
                            takeover_since: 977100,
                            takeover_anchored_at: ANCHOR.takeoverA,
                        },
                    },
                    {
                        name: 'a retire with no anchor cannot be shown to come first: the takeover stands',
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA], [envTakeoverA, ANCHOR.takeoverA], [signed(retireEarlyA)]]),
                        },
                        expected: {
                            status: 'bound',
                            born: 'orangecheck',
                            holder: 'user',
                            binding: recordId(bindingA),
                            takeover: recordId(takeoverA),
                            takeover_since: 977100,
                            takeover_anchored_at: ANCHOR.takeoverA,
                        },
                    },
                    {
                        name: 'a retire anchored before the takeover was made: refused',
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA], [envTakeoverA, ANCHOR.takeoverA], [signed(retireEarlyA), 977050]]),
                        },
                        expected: refusedBy('takeover_after_retire', takeoverA, ANCHOR.takeoverA, {
                            status: 'bound',
                            born: 'orangecheck',
                            holder: 'retired',
                            binding: recordId(bindingA),
                            retire: recordId(retireEarlyA),
                            retire_reason: 'withdrawn',
                        }),
                    },
                    {
                        name: "a retire anchored at the takeover's since block: refused",
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA], [envTakeoverA, ANCHOR.takeoverA], [signed(retireEarlyA), 977100]]),
                        },
                        expected: refusedBy('takeover_after_retire', takeoverA, ANCHOR.takeoverA, {
                            status: 'bound',
                            born: 'orangecheck',
                            holder: 'retired',
                            binding: recordId(bindingA),
                            retire: recordId(retireEarlyA),
                            retire_reason: 'withdrawn',
                        }),
                    },
                ],
            },
            {
                id: 'kh13',
                category: 'key_holder',
                description: 'a takeover or a retire whose since block is below its binding’s: refused; one at it counts',
                cases: [
                    {
                        name: 'a takeover below',
                        input: {
                            address: idA.address,
                            lookup: found([[signed(bindingLateA, ISSUER_KEY, KEYS_A)], [signed(takeoverEarlyA, ISSUER_KEY, KEYS_A)]]),
                        },
                        expected: refusedBy('takeover_before_binding', takeoverEarlyA, null, { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(bindingLateA) }),
                    },
                    {
                        name: 'a takeover at the same block',
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [signed(takeoverAtBindingA, ISSUER_KEY, KEYS_A), 977050],
                            ]),
                        },
                        expected: {
                            status: 'bound',
                            born: 'orangecheck',
                            holder: 'user',
                            binding: recordId(bindingA),
                            takeover: recordId(takeoverAtBindingA),
                            takeover_since: 977000,
                            takeover_anchored_at: 977050,
                        },
                    },
                    {
                        name: 'a retire below',
                        input: {
                            address: idA.address,
                            lookup: found([[signed(bindingLateA, ISSUER_KEY, KEYS_A)], [signed(retireEarlyLateA)]]),
                        },
                        expected: refusedBy('retire_before_binding', retireEarlyLateA, null, { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(bindingLateA) }),
                    },
                ],
            },
            {
                id: 'kh14',
                category: 'key_holder',
                description:
                    "the old issuer's binding: counted when anchored before the hand-over; outside its term when not, where a binding its own key signed is never noise and holds what it reaches unread; a copy whose anchor the caller did not check refuses the read",
                cases: [
                    {
                        name: 'anchored before',
                        input: { address: idD.address, lookup: found([[envBindingD, 977001]]) },
                        expected: { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(bindingD) },
                    },
                    {
                        name: "anchored at the hand-over's own anchor",
                        input: { address: idD.address, lookup: found([[envBindingD, ROTATION_ANCHOR]]) },
                        expected: { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(bindingD) },
                    },
                    {
                        name: 'anchored after: unread from its anchor',
                        input: { address: idD.address, lookup: found([[envBindingD, 977010]]) },
                        expected: { status: 'unplaced', unplaced: recordId(bindingD), unplaced_anchored_at: 977010 },
                    },
                    {
                        name: 'no proof that verifies: every signature unread until one does, so the hand-over waits for every old record to be anchored',
                        input: { address: idD.address, lookup: found([[envBindingD]]) },
                        expected: { status: 'unplaced', unplaced: recordId(bindingD) },
                    },
                    {
                        name: 'its anchor not checked: refused, never plain Bitcoin',
                        input: { address: idD.address, lookup: { complete: true, records: [unchecked(envBindingD)] } },
                        expected: { status: 'refused', reason: 'anchor_unchecked' },
                    },
                ],
            },

            {
                id: 'kh15',
                category: 'key_holder',
                description: 'three copies of the takeover with different proofs, the earliest between the others: the earliest anchor counts',
                input: {
                    address: idA.address,
                    lookup: found([
                        [envBindingA, ANCHOR.bindingA],
                        [envTakeoverA, 977110],
                        [envTakeoverA, ANCHOR.takeoverA],
                        [envTakeoverA, 977120],
                    ]),
                },
                expected: {
                    status: 'bound',
                    born: 'orangecheck',
                    holder: 'user',
                    binding: recordId(bindingA),
                    takeover: recordId(takeoverA),
                    takeover_since: 977100,
                    takeover_anchored_at: ANCHOR.takeoverA,
                },
            },

            {
                id: 'kh16',
                category: 'key_holder',
                description: "the issuer alone binds nothing: a binding without the address's own signature is ignored, whoever signed it",
                cases: [
                    {
                        name: "the issuer's binding of B's wallet, which it never held: plain Bitcoin",
                        input: { address: WALLET_B.address, lookup: found([[envWalletBBinding, 977103]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: 'the same, carrying signatures by keys that are not the address\'s',
                        input: { address: WALLET_B.address, lookup: found([[envWalletBBindingIssuerKey, 977103]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "A's binding stripped of its proof, alone: plain Bitcoin",
                        input: { address: idA.address, lookup: found([[bindingNoAddressSig, ANCHOR.bindingA]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "an issuer-only binding of A's address to another did:oc, beside A's: ignored, not conflicting",
                        input: { address: idA.address, lookup: found([[envBindingA, ANCHOR.bindingA], [signed(bindA2)]]) },
                        expected: { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(bindingA) },
                    },
                    {
                        name: "an issuer-only takeover of B's user binding: ignored",
                        input: { address: idB.address, lookup: found([[envBindingB], [signed(takeoverOfUser)]]) },
                        expected: { status: 'bound', born: 'user', holder: 'user', binding: recordId(bindingB) },
                    },
                ],
            },
            {
                id: 'kh17',
                category: 'key_holder',
                description: 'a retire, which the issuer alone signs, counts only against the custodial binding it names, before any takeover',
                cases: [
                    {
                        name: 'a retire of an address with no binding: plain Bitcoin',
                        input: { address: idE.address, lookup: found([[signed(retireOfNothing), 977104]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "a retire of B's user binding: no effect",
                        input: { address: idB.address, lookup: found([[envBindingB], [signed(retireOfUserB), 977104]]) },
                        expected: { status: 'bound', born: 'user', holder: 'user', binding: recordId(bindingB) },
                    },
                    {
                        name: "a retire of A's address naming another binding than A's: no effect",
                        input: { address: idA.address, lookup: found([[envBindingA, ANCHOR.bindingA], [signed(retireOtherBindingA), 977205]]) },
                        expected: { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(bindingA) },
                    },
                    {
                        name: "a retire of B's user binding whose since block is not on the chain: no effect",
                        input: { address: idB.address, lookup: found([[envBindingB], [signed(retireOffChainUserB)]]) },
                        expected: { status: 'bound', born: 'user', holder: 'user', binding: recordId(bindingB) },
                    },
                    {
                        name: "after A's takeover, a retire naming another did:oc: no effect",
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [envTakeoverA, ANCHOR.takeoverA],
                                [signed(retireOtherDidA), 977205],
                            ]),
                        },
                        expected: {
                            status: 'bound',
                            born: 'orangecheck',
                            holder: 'user',
                            binding: recordId(bindingA),
                            takeover: recordId(takeoverA),
                            takeover_since: 977100,
                            takeover_anchored_at: ANCHOR.takeoverA,
                        },
                    },
                    {
                        name: "after A's takeover, two retires: no effect",
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [envTakeoverA, ANCHOR.takeoverA],
                                [signed(retireA), 977205],
                                [signed(retireOtherDidA), 977206],
                            ]),
                        },
                        expected: {
                            status: 'bound',
                            born: 'orangecheck',
                            holder: 'user',
                            binding: recordId(bindingA),
                            takeover: recordId(takeoverA),
                            takeover_since: 977100,
                            takeover_anchored_at: ANCHOR.takeoverA,
                        },
                    },
                    {
                        name: "a retire of A's custodial binding whose since block is not on the chain: refused, A's own record",
                        input: { address: idA.address, lookup: found([[envBindingA, ANCHOR.bindingA], [signed(retireOffChainA)]]) },
                        expected: refusedBy('record_unverified', retireOffChainA, null, HELD_A),
                    },
                    {
                        name: "a retire of A's custodial binding naming another did:oc, with no takeover: refused",
                        input: { address: idA.address, lookup: found([[envBindingA, ANCHOR.bindingA], [signed(retireOtherDidA), 977205]]) },
                        expected: refusedBy('retire_mismatch', retireOtherDidA, 977205, HELD_A),
                    },
                ],
            },
            {
                id: 'kh18',
                category: 'key_holder',
                description:
                    "a custodial binding the address's own key signed counts only where a trusted issuer signed it inside that issuer's term; one that issuer signed outside it is never noise and holds what it reaches unread; anything else is noise, since the owner of any plain address can make one",
                cases: [
                    {
                        name: "naming a block before its issuer's term: outside it, and with no anchor every signature unread",
                        input: { address: idA.address, lookup: found([[signed(tooEarly, ISSUER_KEY, KEYS_A)]]) },
                        expected: { status: 'unplaced', unplaced: recordId(tooEarly) },
                    },
                    {
                        name: "E's owner, with an issuer signature by E's own key naming the issuer: plain Bitcoin",
                        input: { address: idE.address, lookup: found([[signed(ownerBindingE(ISSUER), KEYS_E.addressKey, KEYS_E)]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "E's owner, naming the old issuer: plain Bitcoin",
                        input: { address: idE.address, lookup: found([[signed(ownerBindingE(OLD_ISSUER), KEYS_E.addressKey, KEYS_E)]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "E's owner, with a second key of its own as the issuer: plain Bitcoin",
                        input: { address: idE.address, lookup: found([[signed(ownerBindingE(JUNK_X), JUNK_X_KEY, KEYS_E)]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "A's binding with an issuer signature by another key, alone: noise",
                        input: { address: idA.address, lookup: found([[forgedIssuerSig]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "a user binding naming a block before its issuer's term: noise, since the user's key signed it",
                        input: {
                            address: idB.address,
                            lookup: found([[signed(bind(idB, DID_B, 'user', at(976900)), ISSUER_KEY, KEYS_B)]]),
                        },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "a takeover outside its issuer's term, beside A's binding: orangecheck holds A's key as far as the records show, and above the takeover's since block nothing is known",
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [signed(oldIssuerTakeoverA, OLD_ISSUER_KEY, KEYS_A), ANCHOR.takeoverA],
                            ]),
                        },
                        expected: { ...HELD_A, unplaced_takeover: recordId(oldIssuerTakeoverA), unplaced_takeover_since: 977100 },
                    },
                    {
                        name: 'a user binding under an issuer the verifier does not hold: ignored',
                        input: { address: idB.address, lookup: found([[envStrangerUserBindingB]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "a takeover under an issuer the verifier does not hold, beside A's binding: ignored",
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [signed(strangerTakeoverA, STRANGER_KEY, KEYS_A), ANCHOR.takeoverA],
                            ]),
                        },
                        expected: { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(bindingA) },
                    },
                ],
            },
            {
                id: 'kh19',
                category: 'key_holder',
                description: "a takeover naming another did:oc or Nostr key than its binding's: refused",
                cases: [
                    {
                        name: 'another Nostr key',
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [signed(takeoverOtherNostrA, ISSUER_KEY, { ...KEYS_A, nostrKey: KEYS_B.nostrKey }), ANCHOR.takeoverA],
                            ]),
                        },
                        expected: refusedBy('takeover_mismatch', takeoverOtherNostrA, ANCHOR.takeoverA, HELD_A),
                    },
                    {
                        name: 'another did:oc',
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [signed(takeoverOtherDidA, ISSUER_KEY, KEYS_A), ANCHOR.takeoverA],
                            ]),
                        },
                        expected: refusedBy('takeover_mismatch', takeoverOtherDidA, ANCHOR.takeoverA, HELD_A),
                    },
                ],
            },
            {
                id: 'kh20',
                category: 'key_holder',
                description:
                    "with no issuer terms (an issuer read short of the floor, or a refused set) only a binding or takeover the address's own key signed could count: one in the read leaves the address unavailable, as does a binding its account names; a read without one is plain Bitcoin, terms or not",
                cases: [
                    {
                        name: "A's custodial binding",
                        input: { address: idA.address, issuers: [], lookup: found([[envBindingA, ANCHOR.bindingA]]) },
                        expected: { status: 'refused', reason: 'unavailable' },
                    },
                    {
                        name: "A's takeover alone",
                        input: { address: idA.address, issuers: [], lookup: found([[envTakeoverA, ANCHOR.takeoverA]]) },
                        expected: { status: 'refused', reason: 'unavailable' },
                    },
                    {
                        name: "E's owner's own binding, with a second key of its own as the issuer: unavailable until the terms are read",
                        input: { address: idE.address, issuers: [], lookup: found([[signed(ownerBindingE(JUNK_X), JUNK_X_KEY, KEYS_E)]]) },
                        expected: { status: 'refused', reason: 'unavailable' },
                    },
                    {
                        name: "the account names a binding, and the read holds none",
                        input: { address: idA.address, issuers: [], lookup: found([]), namedBinding: recordId(bindingA) },
                        expected: { status: 'refused', reason: 'unavailable' },
                    },
                    {
                        name: "a record under E's tag that is noise by its shape: plain Bitcoin",
                        input: { address: idE.address, issuers: [], lookup: found([[{ record: 'noise', issuer_sig: '' }]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "A's binding with B's address signature: no signature by A's key, so plain Bitcoin",
                        input: { address: idA.address, issuers: [], lookup: found([[bindingOtherAddressSig, ANCHOR.bindingA]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "A's binding under E's tag: a record for another address",
                        input: { address: idE.address, issuers: [], lookup: found([[envBindingA, ANCHOR.bindingA]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "C's retire alone: a retire counts only against a binding",
                        input: { address: idC.address, issuers: [], lookup: found([[envRetireC, ANCHOR.retireC]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: 'an address with no record: plain Bitcoin',
                        input: { address: idE.address, issuers: [], lookup: found([]) },
                        expected: { status: 'unbound' },
                    },
                ],
            },
            {
                id: 'kh21',
                category: 'key_holder',
                description:
                    "a read short of the floor: the user's key resolves from the records in hand (read: partial), since a record it missed could only be a conflict the issuer made; anything else is unavailable, never a refusal and never plain Bitcoin",
                cases: [
                    {
                        name: "A's binding and takeover",
                        input: {
                            address: idA.address,
                            lookup: found(
                                [
                                    [envBindingA, ANCHOR.bindingA],
                                    [envTakeoverA, ANCHOR.takeoverA],
                                ],
                                false
                            ),
                        },
                        expected: {
                            status: 'bound',
                            born: 'orangecheck',
                            holder: 'user',
                            binding: recordId(bindingA),
                            takeover: recordId(takeoverA),
                            takeover_since: 977100,
                            takeover_anchored_at: ANCHOR.takeoverA,
                            read: 'partial',
                        },
                    },
                    {
                        name: "B's binding, the user's from the start",
                        input: { address: idB.address, lookup: found([[envBindingB, ANCHOR.bindingB]], false) },
                        expected: { status: 'bound', born: 'user', holder: 'user', binding: recordId(bindingB), read: 'partial' },
                    },
                    {
                        name: "A's custodial binding alone: a takeover may be missing",
                        input: { address: idA.address, lookup: found([[envBindingA, ANCHOR.bindingA]], false) },
                        expected: { status: 'refused', reason: 'unavailable' },
                    },
                    {
                        name: "C's binding and retire",
                        input: { address: idC.address, lookup: found([[envBindingC, ANCHOR.bindingC], [envRetireC, ANCHOR.retireC]], false) },
                        expected: { status: 'refused', reason: 'unavailable' },
                    },
                    {
                        name: 'two bindings for A: a conflict in a partial read refuses nothing',
                        input: { address: idA.address, lookup: found([[envBindingA], [signed(flipA, ISSUER_KEY, KEYS_A)]], false) },
                        expected: { status: 'refused', reason: 'unavailable' },
                    },
                    {
                        name: 'a retire anchored before the takeover was made: refuses nothing from a partial read',
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA], [envTakeoverA, ANCHOR.takeoverA], [signed(retireEarlyA), 977050]], false),
                        },
                        expected: { status: 'refused', reason: 'unavailable' },
                    },
                    {
                        name: "noise alone under E's tag: not plain Bitcoin",
                        input: { address: idE.address, lookup: found([[signed(ownerBindingE(JUNK_X), JUNK_X_KEY, KEYS_E)]], false) },
                        expected: { status: 'refused', reason: 'unavailable' },
                    },
                ],
            },
            {
                id: 'kh22',
                category: 'key_holder',
                description:
                    "a late custodial binding of a plain address, its owner holding an issuer key: outside that issuer's term it refuses nothing, and holds unread every signature not anchored below it; held inside it, where the signature rule narrows it",
                cases: [
                    {
                        name: "the current issuer's key, its since block below the current term: unread from its anchor",
                        input: { address: idE.address, lookup: found([[signed(lateBindingE(976900, ISSUER), ISSUER_KEY, KEYS_E), 977050]]) },
                        expected: { status: 'unplaced', unplaced: recordId(lateBindingE(976900, ISSUER)), unplaced_anchored_at: 977050 },
                    },
                    {
                        name: 'the same, unanchored: every signature unread until a proof covers it',
                        input: { address: idE.address, lookup: found([[signed(lateBindingE(976900, ISSUER), ISSUER_KEY, KEYS_E)]]) },
                        expected: { status: 'unplaced', unplaced: recordId(lateBindingE(976900, ISSUER)) },
                    },
                    {
                        name: "the old issuer's key, anchored after the hand-over: unread from its anchor",
                        input: { address: idE.address, lookup: found([[signed(lateOldE, OLD_ISSUER_KEY, KEYS_E), 977050]]) },
                        expected: { status: 'unplaced', unplaced: recordId(lateOldE), unplaced_anchored_at: 977050 },
                    },
                    {
                        name: "the current issuer's key, its since block in the term: held",
                        input: { address: idE.address, lookup: found([[signed(lateInTermE, ISSUER_KEY, KEYS_E), 977050]]) },
                        expected: { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(lateInTermE) },
                    },
                ],
            },

            {
                id: 'kh23',
                category: 'key_holder',
                description:
                    "a custodial binding no term holds, its address's own key on it, beside the records that count: their reading stands, and the binding holds unread every signature not anchored below it; a suspect's is one",
                cases: [
                    {
                        name: "a suspect's binding of E's plain address",
                        input: { address: idE.address, suspects: [STRANGER], lookup: found([[signed(ownerBindingE(STRANGER), STRANGER_KEY, KEYS_E), 977150]]) },
                        expected: { status: 'unplaced', unplaced: recordId(ownerBindingE(STRANGER)), unplaced_anchored_at: 977150 },
                    },
                    {
                        name: 'the same key when the walk names no suspect: noise',
                        input: { address: idE.address, lookup: found([[signed(ownerBindingE(STRANGER), STRANGER_KEY, KEYS_E), 977150]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "B's own key and the old issuer's, after its term: B's user binding stands",
                        input: { address: idB.address, lookup: found([[envBindingB, ANCHOR.bindingB], [signed(lateOldB, OLD_ISSUER_KEY, KEYS_B), 977150]]) },
                        expected: { ...USER_B, unplaced: recordId(lateOldB), unplaced_anchored_at: 977150 },
                    },
                    {
                        name: "A taken over, and the old issuer's binding of A after its term",
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [envTakeoverA, ANCHOR.takeoverA],
                                [signed(lateOldA, OLD_ISSUER_KEY, KEYS_A), 977150],
                            ]),
                        },
                        expected: { ...TAKEN_OVER_A, unplaced: recordId(lateOldA), unplaced_anchored_at: 977150 },
                    },
                    {
                        name: 'two of them: the one no proof covers yet reaches the most',
                        input: {
                            address: idB.address,
                            lookup: found([
                                [envBindingB, ANCHOR.bindingB],
                                [signed(lateOldB, OLD_ISSUER_KEY, KEYS_B), 977150],
                                [signed(laterOldB, OLD_ISSUER_KEY, KEYS_B)],
                            ]),
                        },
                        expected: { ...USER_B, unplaced: recordId(laterOldB) },
                    },
                    {
                        name: 'two anchored: the earlier reaches the most',
                        input: {
                            address: idB.address,
                            lookup: found([
                                [envBindingB, ANCHOR.bindingB],
                                [signed(laterOldB, OLD_ISSUER_KEY, KEYS_B), 977160],
                                [signed(lateOldB, OLD_ISSUER_KEY, KEYS_B), 977150],
                            ]),
                        },
                        expected: { ...USER_B, unplaced: recordId(lateOldB), unplaced_anchored_at: 977150 },
                    },
                    {
                        name: 'anchored at its own since block, which no proof can be: the proof check failed, so every signature is refused',
                        input: { address: idE.address, lookup: found([[signed(ownerBindingE(OLD_ISSUER), OLD_ISSUER_KEY, KEYS_E), 977100]]) },
                        expected: { status: 'refused', reason: 'bad_anchor' },
                    },
                    {
                        name: 'naming a since block past the tip, anchored below it: not a bad anchor; unchecked, it holds unread from its anchor',
                        input: { address: idE.address, lookup: found([[signed(pastTipOldE, OLD_ISSUER_KEY, KEYS_E), 977150]]) },
                        expected: { status: 'unplaced', unplaced: recordId(pastTipOldE), unplaced_anchored_at: 977150 },
                    },
                    {
                        name: 'a user binding outside its term: noise',
                        input: { address: idE.address, lookup: found([[signed(lateUserE, OLD_ISSUER_KEY, KEYS_E), 977150]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: 'a copy of a record that counts, anchored after the term: a later proof of it, nothing more',
                        input: { address: idD.address, lookup: found([[envBindingD, 977001], [envBindingD, 977150]]) },
                        expected: { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(bindingD) },
                    },
                ],
            },
            {
                id: 'kh24',
                category: 'key_holder',
                description:
                    'a takeover no term holds, of a custodial binding: never noise and never a refusal; a retire anchored at or below its since block stands, and any other gives way to it, as to a takeover',
                cases: [
                    {
                        name: 'a retire anchored before the takeover could be made: retired',
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [signed(oldIssuerTakeoverA, OLD_ISSUER_KEY, KEYS_A), ANCHOR.takeoverA],
                                [signed(retireEarlyA), 977050],
                            ]),
                        },
                        expected: { ...HELD_A, holder: 'retired', retire: recordId(retireEarlyA), retire_reason: 'withdrawn' },
                    },
                    {
                        name: 'a retire anchored later: it gives way',
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [signed(oldIssuerTakeoverA, OLD_ISSUER_KEY, KEYS_A), ANCHOR.takeoverA],
                                [signed(retireA), 977205],
                            ]),
                        },
                        expected: { ...HELD_A, unplaced_takeover: recordId(oldIssuerTakeoverA), unplaced_takeover_since: 977100 },
                    },
                    {
                        name: "a suspect's takeover",
                        input: {
                            address: idA.address,
                            suspects: [STRANGER],
                            lookup: found([[envBindingA, ANCHOR.bindingA], [signed(strangerTakeoverA, STRANGER_KEY, KEYS_A), ANCHOR.takeoverA]]),
                        },
                        expected: { ...HELD_A, unplaced_takeover: recordId(strangerTakeoverA), unplaced_takeover_since: 977100 },
                    },
                    {
                        name: 'two of them: the lowest since block reaches the most',
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [signed(laterOldTakeoverA, OLD_ISSUER_KEY, KEYS_A), 977205],
                                [signed(oldIssuerTakeoverA, OLD_ISSUER_KEY, KEYS_A), 977205],
                            ]),
                        },
                        expected: { ...HELD_A, unplaced_takeover: recordId(oldIssuerTakeoverA), unplaced_takeover_since: 977100 },
                    },
                    {
                        name: "one naming a since block below the binding's: no takeover of it",
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA, ANCHOR.bindingA], [signed(belowBindingTakeoverA, OLD_ISSUER_KEY, KEYS_A), ANCHOR.takeoverA]]),
                        },
                        expected: HELD_A,
                    },
                    {
                        name: "one naming another did:oc than the binding's: no takeover of it",
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA, ANCHOR.bindingA], [signed(otherDidTakeoverA, OLD_ISSUER_KEY, KEYS_A), ANCHOR.takeoverA]]),
                        },
                        expected: HELD_A,
                    },
                    {
                        name: 'beside a takeover that counts: that one decides',
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [envTakeoverA, ANCHOR.takeoverA],
                                [signed(oldIssuerTakeoverA, OLD_ISSUER_KEY, KEYS_A), 977106],
                            ]),
                        },
                        expected: TAKEN_OVER_A,
                    },
                ],
            },
            {
                id: 'kh25',
                category: 'key_holder',
                description:
                    'a refusal names the record it comes from: of records that refuse together, the latest anchored, one no proof covers above all; a bad anchor names none',
                cases: [
                    {
                        name: "a custodial binding of B's address beside B's user binding, anchored later",
                        input: { address: idB.address, lookup: found([[envBindingB, ANCHOR.bindingB], [signed(secondBindingB, ISSUER_KEY, KEYS_B), 977150]]) },
                        expected: refusedBy('conflicting_bindings', secondBindingB, 977150, USER_B),
                    },
                    {
                        name: "the same, anchored before B's: B's is the later",
                        input: { address: idB.address, lookup: found([[envBindingB, 977150], [signed(secondBindingB, ISSUER_KEY, KEYS_B), 977104]]) },
                        expected: refusedBy('conflicting_bindings', bindingB, 977150, {
                            status: 'bound',
                            born: 'orangecheck',
                            holder: 'orangecheck',
                            binding: recordId(secondBindingB),
                        }),
                    },
                    {
                        name: 'the same, the custodial one not yet anchored',
                        input: { address: idB.address, lookup: found([[envBindingB, ANCHOR.bindingB], [signed(secondBindingB, ISSUER_KEY, KEYS_B)]]) },
                        expected: refusedBy('conflicting_bindings', secondBindingB, null, USER_B),
                    },
                    {
                        name: "a second retire of C's binding",
                        input: { address: idC.address, lookup: found([[envBindingC, ANCHOR.bindingC], [envRetireC, ANCHOR.retireC], [signed(retireC2), 977205]]) },
                        expected: refusedBy('conflicting_retires', retireC2, 977205, RETIRED_C),
                    },
                    {
                        name: "a copy of A's binding anchored at its since block: refused, naming no record",
                        input: { address: idA.address, lookup: found([[envBindingA, 977000]]) },
                        expected: { status: 'refused', reason: 'bad_anchor' },
                    },
                ],
            },
            {
                id: 'kh26',
                category: 'key_holder',
                description:
                    "a custodial binding or takeover no term holds that its issuer and the address's own key signed, of which no copy verifies: never noise; with a bad anchor every signature is refused, and otherwise it holds unread what it reaches from its anchor, as in term it refuses",
                cases: [
                    {
                        name: 'a binding naming a since block off the chain: unread from its anchor',
                        input: { address: idE.address, lookup: found([[signed(offChainOldE, OLD_ISSUER_KEY, KEYS_E), 977150]]) },
                        expected: { status: 'unplaced', unplaced: recordId(offChainOldE), unplaced_anchored_at: 977150 },
                    },
                    {
                        name: 'the same with no anchor: every signature',
                        input: { address: idE.address, lookup: found([[signed(offChainOldE, OLD_ISSUER_KEY, KEYS_E)]]) },
                        expected: { status: 'unplaced', unplaced: recordId(offChainOldE) },
                    },
                    {
                        name: 'a binding without its Nostr signature, beside B\'s user binding',
                        input: { address: idB.address, lookup: found([[envBindingB, ANCHOR.bindingB], [lateOldBNoNostr, 977150]]) },
                        expected: { ...USER_B, unplaced: recordId(lateOldB), unplaced_anchored_at: 977150 },
                    },
                    {
                        name: 'the same beside a copy of it that verifies: that copy stands for the record, its anchor too',
                        input: {
                            address: idB.address,
                            lookup: found([
                                [envBindingB, ANCHOR.bindingB],
                                [lateOldBNoNostr, 977140],
                                [signed(lateOldB, OLD_ISSUER_KEY, KEYS_B), 977150],
                            ]),
                        },
                        expected: { ...USER_B, unplaced: recordId(lateOldB), unplaced_anchored_at: 977150 },
                    },
                    ...[
                        ['read first', [[lateOldBNoNostr, 977150], [lateOldBNoNostr, 977190]]],
                        ['read last', [[lateOldBNoNostr, 977190], [lateOldBNoNostr, 977150]]],
                    ].map(([order, copies]) => ({
                        name: `two copies of that binding, the earlier anchored ${order}: unread from the earlier anchor, whatever stamp comes later`,
                        input: {
                            address: idB.address,
                            lookup: found([[envBindingB, ANCHOR.bindingB], ...(copies as [unknown, number][])]),
                        },
                        expected: { ...USER_B, unplaced: recordId(lateOldB), unplaced_anchored_at: 977150 },
                    })),
                    {
                        name: "a takeover of A naming a since block past the tip: unread from it",
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA, ANCHOR.bindingA], [signed(pastTipTakeoverA, OLD_ISSUER_KEY, KEYS_A), ANCHOR.takeoverA]]),
                        },
                        expected: { ...HELD_A, unplaced_takeover: recordId(pastTipTakeoverA), unplaced_takeover_since: 977300 },
                    },
                    {
                        name: 'a takeover of A anchored at its own since block',
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA, ANCHOR.bindingA], [signed(oldIssuerTakeoverA, OLD_ISSUER_KEY, KEYS_A), 977100]]),
                        },
                        expected: { status: 'refused', reason: 'bad_anchor' },
                    },
                    ...[
                        ['read first', [[signed(oldIssuerTakeoverA, OLD_ISSUER_KEY, KEYS_A), 977100], [oldIssuerTakeoverANoNostr, 977150]]],
                        ['read last', [[oldIssuerTakeoverANoNostr, 977150], [signed(oldIssuerTakeoverA, OLD_ISSUER_KEY, KEYS_A), 977100]]],
                    ].map(([order, copies]) => ({
                        name: `that takeover's copy at its own since block ${order}, beside a later copy without its Nostr signature: a bad anchor on any copy refuses`,
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA, ANCHOR.bindingA], ...(copies as [unknown, number][])]),
                        },
                        expected: { status: 'refused', reason: 'bad_anchor' },
                    })),
                    {
                        name: "the issuer's signature alone, its since block on the chain: noise",
                        input: { address: idE.address, lookup: found([[lateOldEIssuerAlone, 977150]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "B's, served under E's tag: no record of E's key",
                        input: { address: idE.address, lookup: found([[signed(offChainOldB, OLD_ISSUER_KEY, KEYS_B), 977150]]) },
                        expected: { status: 'unbound' },
                    },
                    {
                        name: "a copy of D's binding, which counts, anchored after the term without its Nostr signature: nothing more",
                        input: { address: idD.address, lookup: found([[envBindingD, 977001], [bindingDNoNostr, 977150]]) },
                        expected: { status: 'bound', born: 'orangecheck', holder: 'orangecheck', binding: recordId(bindingD) },
                    },
                ],
            },

            {
                id: 'ks01',
                category: 'signature',
                description: 'orangecheck holds the key: every signature is refused, a live sign-in included',
                input: { address: idA.address, lookup: found([[envBindingA, ANCHOR.bindingA]]) },
                cases: [
                    { evidence: {}, expected: { accept: false, reason: 'orangecheck_held' } },
                    { evidence: { anchoredAt: 977200 }, expected: { accept: false, reason: 'orangecheck_held' } },
                    { evidence: { live: true }, expected: { accept: false, reason: 'orangecheck_held' } },
                ],
            },
            {
                id: 'ks02',
                category: 'signature',
                description: `taken over at since 977100, the takeover anchored at ${ANCHOR.takeoverA}: before it, after it, or in the window between`,
                input: { address: idA.address, lookup: A_SET },
                cases: [
                    { evidence: { anchoredAt: 977050 }, expected: { accept: false, reason: 'before_takeover' } },
                    { evidence: { anchoredAt: 977100 }, expected: { accept: false, reason: 'before_takeover' } },
                    { evidence: { madeAfter: ANCHOR.takeoverA }, expected: { accept: true, reason: 'after_takeover' } },
                    {
                        evidence: { madeAfter: 977150, anchoredAt: 977160 },
                        expected: { accept: true, reason: 'after_takeover' },
                    },
                    { evidence: { live: true }, expected: { accept: true, reason: 'after_takeover' } },
                    { evidence: { madeAfter: 977104 }, expected: { accept: true, reason: 'ambiguous_window' } },
                    { evidence: { anchoredAt: 977101 }, expected: { accept: true, reason: 'ambiguous_window' } },
                    { evidence: { anchoredAt: ANCHOR.takeoverA }, expected: { accept: true, reason: 'ambiguous_window' } },
                    { evidence: {}, expected: { accept: true, reason: 'ambiguous_window' } },
                ],
            },
            {
                id: 'ks03',
                category: 'signature',
                description: 'the user from the start: accepted',
                input: { address: idB.address, lookup: found([[envBindingB]]) },
                cases: [
                    { evidence: {}, expected: { accept: true, reason: 'user_born' } },
                    { evidence: { anchoredAt: 976990 }, expected: { accept: true, reason: 'user_born' } },
                ],
            },
            {
                id: 'ks04',
                category: 'signature',
                description: 'retired: refused',
                input: { address: idC.address, lookup: found([[envBindingC], [envRetireC]]) },
                cases: [
                    { evidence: {}, expected: { accept: false, reason: 'retired' } },
                    { evidence: { live: true }, expected: { accept: false, reason: 'retired' } },
                ],
            },
            {
                id: 'ks05',
                category: 'signature',
                description: 'evidence that cannot be true is refused, not ignored',
                input: { address: idA.address, lookup: A_SET },
                cases: [
                    {
                        evidence: { madeAfter: 977150, anchoredAt: 977150 },
                        expected: { accept: false, reason: 'bad_evidence' },
                    },
                    { evidence: { anchoredAt: -1 }, expected: { accept: false, reason: 'bad_evidence' } },
                ],
            },
            {
                id: 'ks06',
                category: 'signature',
                description: 'an address with no ochk.io record: plain Bitcoin, accepted as today',
                input: { address: idE.address, lookup: found([]) },
                cases: [
                    { evidence: {}, expected: { accept: true, reason: 'unbound' } },
                    { evidence: { live: true }, expected: { accept: true, reason: 'unbound' } },
                ],
            },
            {
                id: 'ks07',
                category: 'signature',
                description: 'a read short of the floor, or with no issuer terms and a record the address signed: unread, never plain Bitcoin and never final',
                cases: [
                    { input: { address: idA.address, lookup: found([], false) }, evidence: {}, expected: { accept: false, reason: 'unread' } },
                    {
                        input: { address: idA.address, lookup: found([], false) },
                        evidence: { live: true },
                        expected: { accept: false, reason: 'unread' },
                    },
                    {
                        name: 'no issuer terms',
                        input: { address: idA.address, issuers: [], lookup: A_SET },
                        evidence: { madeAfter: ANCHOR.takeoverA },
                        expected: { accept: false, reason: 'unread' },
                    },
                ],
            },
            {
                id: 'ks08',
                category: 'signature',
                description: 'records that conflict, or a binding the account names that a complete read lacks: refused as unresolved, never unread',
                cases: [
                    {
                        name: 'two bindings',
                        input: { address: idA.address, lookup: found([[envBindingA], [signed(flipA, ISSUER_KEY, KEYS_A)]]) },
                        evidence: {},
                        expected: { accept: false, reason: 'unresolved' },
                    },
                    {
                        name: 'a retire anchored before the takeover was made',
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA], [envTakeoverA, ANCHOR.takeoverA], [signed(retireEarlyA), 977050]]),
                        },
                        evidence: { madeAfter: ANCHOR.takeoverA },
                        expected: { accept: false, reason: 'unresolved' },
                    },
                    {
                        name: "the account's did:oc names a binding no relay served",
                        input: { address: idA.address, lookup: found([]), namedBinding: recordId(bindingA) },
                        evidence: {},
                        expected: { accept: false, reason: 'unresolved' },
                    },
                ],
            },
            {
                id: 'ks09',
                category: 'signature',
                description: "a read short of the floor: the user's key is judged from the records in hand and only an acceptance stands (read: partial); anything else is unread",
                cases: [
                    ...[
                        [{ madeAfter: ANCHOR.takeoverA }, { accept: true, reason: 'after_takeover', read: 'partial' }],
                        [{}, { accept: true, reason: 'ambiguous_window', read: 'partial' }],
                        [{ anchoredAt: 977100 }, { accept: false, reason: 'unread' }],
                        [{ madeAfter: 977150, anchoredAt: 977150 }, { accept: false, reason: 'bad_evidence' }],
                    ].map(([evidence, expected]) => ({
                        input: { address: idA.address, lookup: { ...A_SET, complete: false } },
                        evidence,
                        expected,
                    })),
                    {
                        name: 'the user from the start',
                        input: { address: idB.address, lookup: found([[envBindingB, ANCHOR.bindingB]], false) },
                        evidence: {},
                        expected: { accept: true, reason: 'user_born', read: 'partial' },
                    },
                    {
                        name: "A's custodial binding alone: a takeover may be missing",
                        input: { address: idA.address, lookup: found([[envBindingA, ANCHOR.bindingA]], false) },
                        evidence: { live: true },
                        expected: { accept: false, reason: 'unread' },
                    },
                ],
            },
            {
                id: 'ks10',
                category: 'signature',
                description:
                    "a signature anchored below the custodial binding's own anchor existed before any record: plain Bitcoin (before_binding), held, retired or taken over; at or above it, or with no anchor on the binding, the rule as before",
                cases: [
                    ...[
                        [{ anchoredAt: 977002 }, { accept: true, reason: 'before_binding' }],
                        [{ anchoredAt: ANCHOR.bindingA }, { accept: false, reason: 'orangecheck_held' }],
                        [{ madeAfter: 976990, anchoredAt: 977000 }, { accept: true, reason: 'before_binding' }],
                    ].map(([evidence, expected]) => ({
                        name: 'held',
                        input: { address: idA.address, lookup: found([[envBindingA, ANCHOR.bindingA]]) },
                        evidence,
                        expected,
                    })),
                    {
                        name: 'held, the binding unanchored',
                        input: { address: idA.address, lookup: found([[envBindingA]]) },
                        evidence: { anchoredAt: 977002 },
                        expected: { accept: false, reason: 'orangecheck_held' },
                    },
                    ...[
                        [{ anchoredAt: 977002 }, { accept: true, reason: 'before_binding' }],
                        [{ anchoredAt: ANCHOR.bindingC }, { accept: false, reason: 'retired' }],
                    ].map(([evidence, expected]) => ({
                        name: 'retired',
                        input: { address: idC.address, lookup: found([[envBindingC, ANCHOR.bindingC], [envRetireC, ANCHOR.retireC]]) },
                        evidence,
                        expected,
                    })),
                    ...[
                        [{ anchoredAt: 977002 }, { accept: true, reason: 'before_binding' }],
                        [{ anchoredAt: ANCHOR.bindingA }, { accept: false, reason: 'before_takeover' }],
                    ].map(([evidence, expected]) => ({ name: 'taken over', input: { address: idA.address, lookup: A_SET }, evidence, expected })),
                    {
                        name: 'the user from the start: user_born, whatever the anchor',
                        input: { address: idB.address, lookup: found([[envBindingB, ANCHOR.bindingB]]) },
                        evidence: { anchoredAt: 977001 },
                        expected: { accept: true, reason: 'user_born' },
                    },
                ],
            },

            {
                id: 'ks11',
                category: 'signature',
                description:
                    'a refusal reaches only signatures not anchored below the record it comes from: an earlier one reads as without that record',
                cases: [
                    ...(
                        [
                            [{ anchoredAt: 977100 }, { accept: true, reason: 'user_born' }],
                            [{ anchoredAt: 977149 }, { accept: true, reason: 'user_born' }],
                            [{ anchoredAt: 977150 }, { accept: false, reason: 'unresolved' }],
                            [{}, { accept: false, reason: 'unresolved' }],
                            [{ live: true }, { accept: false, reason: 'unresolved' }],
                            [{ anchoredAt: -1 }, { accept: false, reason: 'bad_evidence' }],
                        ] as const
                    ).map(([evidence, expected]) => ({
                        name: "B's user binding, and a custodial one anchored at 977150",
                        input: { address: idB.address, lookup: found([[envBindingB, ANCHOR.bindingB], [signed(secondBindingB, ISSUER_KEY, KEYS_B), 977150]]) },
                        evidence,
                        expected,
                    })),
                    ...(
                        [
                            [{ anchoredAt: 977002 }, { accept: true, reason: 'before_binding' }],
                            [{ anchoredAt: 977104 }, { accept: false, reason: 'retired' }],
                            [{ anchoredAt: 977205 }, { accept: false, reason: 'unresolved' }],
                        ] as const
                    ).map(([evidence, expected]) => ({
                        name: "C's two retires, the second anchored at 977205",
                        input: { address: idC.address, lookup: found([[envBindingC, ANCHOR.bindingC], [envRetireC, ANCHOR.retireC], [signed(retireC2), 977205]]) },
                        evidence,
                        expected,
                    })),
                    ...(
                        [
                            [{ anchoredAt: 977002 }, { accept: true, reason: 'before_binding' }],
                            [{ anchoredAt: 977104 }, { accept: false, reason: 'orangecheck_held' }],
                            [{ anchoredAt: ANCHOR.takeoverA }, { accept: false, reason: 'unresolved' }],
                        ] as const
                    ).map(([evidence, expected]) => ({
                        name: "A's takeover naming another did:oc, anchored at 977105",
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA, ANCHOR.bindingA], [signed(takeoverOtherDidA, ISSUER_KEY, KEYS_A), ANCHOR.takeoverA]]),
                        },
                        evidence,
                        expected,
                    })),
                    {
                        name: 'a bad anchor names no record: it refuses every signature',
                        input: { address: idA.address, lookup: found([[envBindingA, 977000]]) },
                        evidence: { anchoredAt: 976990 },
                        expected: { accept: false, reason: 'unresolved' },
                    },
                ],
            },
            {
                id: 'ks12',
                category: 'signature',
                description: 'while no proof covers the record a refusal comes from, it makes an anchored signature at most unread',
                cases: [
                    ...(
                        [
                            [{ anchoredAt: 977100 }, { accept: false, reason: 'unread' }],
                            [{}, { accept: false, reason: 'unresolved' }],
                        ] as const
                    ).map(([evidence, expected]) => ({
                        name: "B's user binding, and a custodial one not yet anchored",
                        input: { address: idB.address, lookup: found([[envBindingB, ANCHOR.bindingB], [signed(secondBindingB, ISSUER_KEY, KEYS_B)]]) },
                        evidence,
                        expected,
                    })),
                    ...(
                        [
                            [{ anchoredAt: 977002 }, { accept: false, reason: 'unread' }],
                            [{ anchoredAt: 977100 }, { accept: false, reason: 'orangecheck_held' }],
                        ] as const
                    ).map(([evidence, expected]) => ({
                        name: "a retire of A's custodial binding whose since block is not on the chain, with no anchor",
                        input: { address: idA.address, lookup: found([[envBindingA, ANCHOR.bindingA], [signed(retireOffChainA)]]) },
                        evidence,
                        expected,
                    })),
                ],
            },
            {
                id: 'ks13',
                category: 'signature',
                description:
                    'a custodial binding no term holds: a signature anchored below it reads as without it; one at or above it, or with no anchor, is unread; while no proof covers the binding, every one is',
                cases: [
                    ...(
                        [
                            [{ anchoredAt: 977049 }, { accept: true, reason: 'before_binding' }],
                            [{ anchoredAt: 977050 }, { accept: false, reason: 'unread' }],
                            [{}, { accept: false, reason: 'unread' }],
                            [{ live: true }, { accept: false, reason: 'unread' }],
                        ] as const
                    ).map(([evidence, expected]) => ({
                        name: "E's plain address, the old issuer's binding anchored at 977050",
                        input: { address: idE.address, lookup: found([[signed(lateOldE, OLD_ISSUER_KEY, KEYS_E), 977050]]) },
                        evidence,
                        expected,
                    })),
                    {
                        name: 'the same binding with no anchor',
                        input: { address: idE.address, lookup: found([[signed(lateOldE, OLD_ISSUER_KEY, KEYS_E)]]) },
                        evidence: { anchoredAt: 977001 },
                        expected: { accept: false, reason: 'unread' },
                    },
                    ...(
                        [
                            [{ anchoredAt: 977100 }, { accept: true, reason: 'user_born' }],
                            [{ anchoredAt: 977150 }, { accept: false, reason: 'unread' }],
                            [{ live: true }, { accept: false, reason: 'unread' }],
                        ] as const
                    ).map(([evidence, expected]) => ({
                        name: "B's user binding, and the old issuer's anchored at 977150",
                        input: { address: idB.address, lookup: found([[envBindingB, ANCHOR.bindingB], [signed(lateOldB, OLD_ISSUER_KEY, KEYS_B), 977150]]) },
                        evidence,
                        expected,
                    })),
                    ...(
                        [
                            [{ anchoredAt: 977120 }, { accept: true, reason: 'ambiguous_window' }],
                            [{ madeAfter: ANCHOR.takeoverA }, { accept: false, reason: 'unread' }],
                            [{ madeAfter: ANCHOR.takeoverA, anchoredAt: 977149 }, { accept: true, reason: 'after_takeover' }],
                        ] as const
                    ).map(([evidence, expected]) => ({
                        name: "A taken over, and the old issuer's binding of A anchored at 977150",
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [envTakeoverA, ANCHOR.takeoverA],
                                [signed(lateOldA, OLD_ISSUER_KEY, KEYS_A), 977150],
                            ]),
                        },
                        evidence,
                        expected,
                    })),
                ],
            },
            {
                id: 'ks14',
                category: 'signature',
                description:
                    "a takeover no term holds: a signature anchored at or below its since block reads as without it; above it, or with no anchor, unread",
                cases: [
                    ...(
                        [
                            [{ anchoredAt: 977002 }, { accept: true, reason: 'before_binding' }],
                            [{ anchoredAt: 977100 }, { accept: false, reason: 'orangecheck_held' }],
                            [{ anchoredAt: 977101 }, { accept: false, reason: 'unread' }],
                            [{}, { accept: false, reason: 'unread' }],
                            [{ live: true }, { accept: false, reason: 'unread' }],
                        ] as const
                    ).map(([evidence, expected]) => ({
                        name: "the old issuer's takeover of A",
                        input: {
                            address: idA.address,
                            lookup: found([[envBindingA, ANCHOR.bindingA], [signed(oldIssuerTakeoverA, OLD_ISSUER_KEY, KEYS_A), ANCHOR.takeoverA]]),
                        },
                        evidence,
                        expected,
                    })),
                    ...(
                        [
                            [{ anchoredAt: 977050 }, { accept: false, reason: 'orangecheck_held' }],
                            [{ anchoredAt: 977205 }, { accept: false, reason: 'unread' }],
                        ] as const
                    ).map(([evidence, expected]) => ({
                        name: 'the same, and a retire anchored after its since block',
                        input: {
                            address: idA.address,
                            lookup: found([
                                [envBindingA, ANCHOR.bindingA],
                                [signed(oldIssuerTakeoverA, OLD_ISSUER_KEY, KEYS_A), ANCHOR.takeoverA],
                                [signed(retireA), 977205],
                            ]),
                        },
                        evidence,
                        expected,
                    })),
                ],
            },

            {
                id: 'ka01',
                category: 'authorize',
                description: "the text A's identity address signs, after the takeover, to change what opens A's lock, and that signature",
                cases: [AUTH_ADD, AUTH_REMOVE, AUTH_PHRASE, AUTH_ROTATE].map((f) => ({
                    name: f.operation,
                    input: authInput(f),
                    expected: authorizeSign(f, KEYS_A),
                })),
            },
            {
                id: 'ka02',
                category: 'authorize_check',
                description:
                    'what ochk.io decides from its own fields, the signature and a read of the address: the key holder first, then a signature over exactly the rebuilt text',
                cases: [
                    authCheck('A adds a passkey after the takeover', AUTH_ADD, A_SET, { ok: true }),
                    authCheck('A removes a passkey', AUTH_REMOVE, A_SET, { ok: true }),
                    authCheck('A stores the phrase copy', AUTH_PHRASE, A_SET, { ok: true }),
                    authCheck('A replaces W', AUTH_ROTATE, A_SET, { ok: true }),
                    authCheck(
                        "the phrase copy's signature, checked as replacing W",
                        AUTH_ROTATE,
                        A_SET,
                        { ok: false, reason: 'sig_invalid' },
                        KEYS_A,
                        authorizeText({ ...AUTH_PHRASE, nonce: AUTH_ROTATE.nonce })
                    ),
                    authCheck(
                        'B, the user from the start, adds a passkey',
                        { ...AUTH_ADD, didOc: DID_B, address: idB.address },
                        B_SET,
                        { ok: true },
                        KEYS_B
                    ),
                    authCheck("orangecheck holds A's key: refused, though the signature is good", AUTH_ADD, A_HELD, {
                        ok: false,
                        reason: 'not_user_held',
                    }),
                    authCheck(
                        'C is retired',
                        { ...AUTH_ADD, didOc: DID_C, address: idC.address },
                        found([[envBindingC], [envRetireC]]),
                        { ok: false, reason: 'not_user_held' },
                        KEYS_C
                    ),
                    authCheck(
                        'E has no record: no account key to authorize with',
                        { ...AUTH_ADD, didOc: DID_E, address: idE.address },
                        found([]),
                        { ok: false, reason: 'not_user_held' },
                        KEYS_E
                    ),
                    authCheck("A's records cannot be read", AUTH_ADD, found([], false), { ok: false, reason: 'holder_unresolved' }),
                    authCheck("a read short of the floor holding A's binding and takeover: the user's key, from the records in hand", AUTH_REMOVE, {
                        ...A_SET,
                        complete: false,
                    }, { ok: true }),
                    authCheck("a read short of the floor holding only A's custodial binding", AUTH_REMOVE, found([[envBindingA, ANCHOR.bindingA]], false), {
                        ok: false,
                        reason: 'holder_unresolved',
                    }),
                    authCheck(
                        "orangecheck holds A's key and the signature is over another nonce: the key holder is read first",
                        { ...AUTH_ADD, nonce: authNonce('another') },
                        A_HELD,
                        { ok: false, reason: 'not_user_held' },
                        KEYS_A,
                        authorizeText(AUTH_ADD)
                    ),
                    authCheck("B's did:oc with A's address", { ...AUTH_ADD, didOc: DID_B }, A_SET, { ok: false, reason: 'not_user_held' }),
                    authCheck(
                        'the signature for adding a passkey, checked as removing it',
                        { ...AUTH_ADD, operation: 'remove_passkey' },
                        A_SET,
                        { ok: false, reason: 'sig_invalid' },
                        KEYS_A,
                        authorizeText(AUTH_ADD)
                    ),
                    authCheck(
                        'the signature over another credential',
                        { ...AUTH_ADD, credentialId: toB64url(CRED_1) },
                        A_SET,
                        { ok: false, reason: 'sig_invalid' },
                        KEYS_A,
                        authorizeText(AUTH_ADD)
                    ),
                    authCheck(
                        'the signature over another nonce',
                        { ...AUTH_ADD, nonce: authNonce('another') },
                        A_SET,
                        { ok: false, reason: 'sig_invalid' },
                        KEYS_A,
                        authorizeText(AUTH_ADD)
                    ),
                    authCheck(
                        'the signature over the text without its final LF',
                        AUTH_ADD,
                        A_SET,
                        { ok: false, reason: 'sig_invalid' },
                        KEYS_A,
                        authorizeText(AUTH_ADD).slice(0, -1)
                    ),
                    authCheck("B's address signed A's text", AUTH_ADD, A_SET, { ok: false, reason: 'sig_invalid' }, KEYS_B),
                    authCheck(
                        "only a custodial binding of A's address that no term holds: unread, so unresolved",
                        AUTH_ADD,
                        found([[signed(lateOldA, OLD_ISSUER_KEY, KEYS_A), 977150]]),
                        { ok: false, reason: 'holder_unresolved' }
                    ),
                    authCheck(
                        'A taken over, beside such a binding: a live signature is unread',
                        AUTH_ADD,
                        { ...A_SET, records: [...A_SET.records, copy(signed(lateOldA, OLD_ISSUER_KEY, KEYS_A), 977150)] },
                        { ok: false, reason: 'holder_unresolved' }
                    ),
                    authCheck(
                        "orangecheck holds A's key beside a takeover no term holds: a live signature is unread",
                        AUTH_ADD,
                        found([[envBindingA, ANCHOR.bindingA], [signed(oldIssuerTakeoverA, OLD_ISSUER_KEY, KEYS_A), ANCHOR.takeoverA]]),
                        { ok: false, reason: 'holder_unresolved' }
                    ),
                    {
                        name: 'no signature',
                        input: { authorize: authInput(AUTH_ADD), address_sig: '', lookup: A_SET },
                        expected: { ok: false, reason: 'malformed' },
                    },
                ],
            },
            {
                id: 'ka03',
                category: 'authorize_malformed',
                description: 'fields the text cannot carry: no text is built, and the check refuses before reading anything',
                cases: (
                    [
                        ['a nonce in upper case', { ...authInput(AUTH_ADD), nonce: authNonce('add_passkey').toUpperCase() }],
                        ['a nonce of 31 bytes', { ...authInput(AUTH_ADD), nonce: authNonce('add_passkey').slice(2) }],
                        ['an operation the text does not have', { ...authInput(AUTH_ADD), operation: 'rotate_phrase' }],
                        ['add_passkey naming no credential', { ...authInput(AUTH_PHRASE), operation: 'add_passkey' }],
                        ['remove_passkey naming no credential', { ...authInput(AUTH_PHRASE), operation: 'remove_passkey' }],
                        ['phrase_copy naming a credential', { ...authInput(AUTH_ADD), operation: 'phrase_copy' }],
                        ['phrase_copy naming "-" itself', { ...authInput(AUTH_PHRASE), credential_id: '-' }],
                        ['wallet_rotate naming a credential', { ...authInput(AUTH_ADD), operation: 'wallet_rotate' }],
                        ['wallet_rotate naming "-" itself', { ...authInput(AUTH_ROTATE), credential_id: '-' }],
                        ['a padded credential id', { ...authInput(AUTH_ADD), credential_id: `${toB64url(CRED_2)}==` }],
                        ['a credential id in standard base64', { ...authInput(AUTH_ADD), credential_id: 'ab+/' }],
                        ['a credential id of a length base64 cannot have', { ...authInput(AUTH_ADD), credential_id: 'A' }],
                        ['a credential id with stray bits after its last byte', { ...authInput(AUTH_ADD), credential_id: 'AB' }],
                        [
                            'a credential id carrying a second line',
                            { ...authInput(AUTH_ADD), credential_id: `${toB64url(CRED_2)}\nnonce: 00` },
                        ],
                        ['a did:oc in upper case', { ...authInput(AUTH_ADD), did_oc: DID_A.toUpperCase() }],
                        [
                            "A's key as a taproot address",
                            { ...authInput(AUTH_ADD), address: addressFromPrivateKey(KEYS_A.addressKey, 'p2tr') },
                        ],
                        ["A's address in upper case", { ...authInput(AUTH_ADD), address: idA.address.toUpperCase() }],
                        [
                            "A's address with its last character changed",
                            { ...authInput(AUTH_ADD), address: idA.address.slice(0, -1) + (idA.address.endsWith('q') ? 'p' : 'q') },
                        ],
                    ] as [string, Record<string, string>][]
                ).map(([name, input]) => ({ name, input, expected: { ok: false, reason: 'malformed' } })),
            },
            {
                id: 'kg01',
                category: 'sign',
                description:
                    "the five texts the key window signs for A at its clock, each built as the page or ochk.io builds it, and the signature by A's identity address over its bytes; a wallet link or unlink only with the record id sign start named",
                cases: [
                    ...(
                        [
                            ['reproof', REPROOF, reproofText(REPROOF)],
                            ['device_bind', BIND, bindText(BIND)],
                            ['device_revoke', REVOKE, revokeText(REVOKE)],
                        ] as const
                    ).map(([purpose, fields, text]) => ({ purpose, fields: fields as object, text, ctx: SIGN_CTX as object })),
                    ...(
                        [
                            ['wallet_link', linkA],
                            ['wallet_unlink', unlinkA],
                        ] as const
                    ).map(([purpose, text]) => ({
                        purpose,
                        fields: parseRecord(text)!,
                        text,
                        ctx: { ...SIGN_CTX, text_sha256: recordId(text) },
                    })),
                ].map(({ purpose, fields, text, ctx }) => ({
                    name: purpose,
                    input: { purpose, text, ctx, fields },
                    expected: { ok: true, address: KEYS_A.address, signature: signMessage(KEYS_A.address, text, KEYS_A.addressKey) },
                })),
            },
            {
                id: 'kg02',
                category: 'sign_refused',
                description: "texts the key window refuses for A at the same clock, each one condition away from kg01's",
                cases: (
                    [
                        ['a purpose the window does not have: login', 'login', reproofText(REPROOF), 'purpose_refused'],
                        ['a login challenge', 'reproof', reproofText({ ...REPROOF, purpose: 'login' }), 'text_refused'],
                        ['an extension after purpose', 'reproof', reproofText(REPROOF, 'zone: keys\n'), 'text_refused'],
                        [
                            'no audience',
                            'reproof',
                            reproofText(REPROOF).replace(`audience: ${DID_A}\n`, ''),
                            'text_refused',
                        ],
                        ["B's address", 'reproof', reproofText({ ...REPROOF, address: KEYS_B.address }), 'text_refused'],
                        ["B's did:oc as the audience", 'reproof', reproofText({ ...REPROOF, audience: DID_B }), 'text_refused'],
                        [
                            'a 30-minute window',
                            'reproof',
                            reproofText({ ...REPROOF, expires_at: signAt(1_740_000) }),
                            'text_refused',
                        ],
                        [
                            'expired a second ago',
                            'reproof',
                            reproofText({ ...REPROOF, issued_at: signAt(-301_000), expires_at: signAt(-1_000) }),
                            'text_refused',
                        ],
                        [
                            'issued three minutes ahead',
                            'reproof',
                            reproofText({ ...REPROOF, issued_at: signAt(180_000), expires_at: signAt(480_000) }),
                            'text_refused',
                        ],
                        [
                            'times with milliseconds',
                            'reproof',
                            reproofText({ ...REPROOF, issued_at: signAt(-60_000, true), expires_at: signAt(240_000, true) }),
                            'text_refused',
                        ],
                        ['a nonce in upper case', 'reproof', reproofText({ ...REPROOF, nonce: REPROOF.nonce.toUpperCase() }), 'text_refused'],
                        ['another ack', 'reproof', reproofText(REPROOF).replace('this session', 'this login'), 'text_refused'],
                        ['no final LF', 'reproof', reproofText(REPROOF).slice(0, -1), 'text_refused'],
                        ['CR LF line ends', 'reproof', reproofText(REPROOF).replace(/\n/g, '\r\n'), 'text_refused'],
                        ['two LFs at the end', 'reproof', `${reproofText(REPROOF)}\n`, 'text_refused'],
                        ['a re-proof asked as a bind', 'device_bind', reproofText(REPROOF), 'text_refused'],
                        ["a bind of B's address", 'device_bind', bindText({ ...BIND, address: KEYS_B.address }), 'text_refused'],
                        [
                            'a v2 bind, with no nostr_pk',
                            'device_bind',
                            bindText(BIND).replace('device-bind:v3', 'device-bind:v2').replace(`nostr_pk: ${BIND.nostr_pk}\n`, ''),
                            'text_refused',
                        ],
                        ['a v2 header over the v3 lines', 'device_bind', bindText(BIND).replace('device-bind:v3', 'device-bind:v2'), 'text_refused'],
                        ['a bind made 11 minutes ago', 'device_bind', bindText({ ...BIND, created_at: signAt(-660_000, true) }), 'text_refused'],
                        ['a bind dated 11 minutes ahead', 'device_bind', bindText({ ...BIND, created_at: signAt(660_000, true) }), 'text_refused'],
                        ['a device_pk in upper case', 'device_bind', bindText({ ...BIND, device_pk: BIND.device_pk.toUpperCase() }), 'text_refused'],
                        ['a nostr_pk in upper case', 'device_bind', bindText({ ...BIND, nostr_pk: BIND.nostr_pk.toUpperCase() }), 'text_refused'],
                        ['a nostr_pk of 31 bytes', 'device_bind', bindText({ ...BIND, nostr_pk: BIND.nostr_pk.slice(2) }), 'text_refused'],
                        ['a device_id of 15 bytes', 'device_bind', bindText({ ...BIND, device_id: BIND.device_id.slice(2) }), 'text_refused'],
                        ['a created_at on February 30', 'device_bind', bindText({ ...BIND, created_at: '2026-02-30T12:00:00.000Z' }), 'text_refused'],
                        ['a created_at with an offset', 'device_bind', bindText({ ...BIND, created_at: '2026-12-03T11:59:30+00:00' }), 'text_refused'],
                        ["a revocation of B's address", 'device_revoke', revokeText({ ...REVOKE, address: KEYS_B.address }), 'text_refused'],
                        [
                            'a revocation dated 11 minutes ago',
                            'device_revoke',
                            revokeText({ ...REVOKE, revoked_at: signAt(-660_000, true) }),
                            'text_refused',
                        ],
                        [
                            'a device_id in upper case',
                            'device_revoke',
                            revokeText({ ...REVOKE, device_id: REVOKE.device_id.toUpperCase() }),
                            'text_refused',
                        ],
                        ['a v1 revocation', 'device_revoke', revokeText(REVOKE, 'v1'), 'text_refused'],
                    ] as const
                )
                    .map(([name, purpose, text, reason]): SignCase => ({
                        name,
                        input: { purpose, text, ctx: SIGN_CTX },
                        expected: { ok: false, reason },
                    }))
                    .concat(
                        (
                            [
                                ["a link of A's wallet to B", 'wallet_link', linkAWalletToB, recordId(linkAWalletToB)],
                                ["B's unlink of A's link", 'wallet_unlink', strangerUnlink, recordId(strangerUnlink)],
                                ['another link than the one sign start named', 'wallet_link', linkA, recordId(linkEarlyA)],
                                ['a link asked as an unlink', 'wallet_unlink', linkA, recordId(linkA)],
                                ['an unlink asked as a link', 'wallet_link', unlinkA, recordId(unlinkA)],
                                ['a re-proof asked as a link', 'wallet_link', reproofText(REPROOF), recordId(reproofText(REPROOF))],
                                ['a link with two LFs at the end', 'wallet_link', `${linkA}\n`, recordId(`${linkA}\n`)],
                                [
                                    'a link whose wallet is its own address',
                                    'wallet_link',
                                    linkA.replace(`wallet: ${WALLET_A.address}\n`, `wallet: ${KEYS_A.address}\n`),
                                    recordId(linkA.replace(`wallet: ${WALLET_A.address}\n`, `wallet: ${KEYS_A.address}\n`)),
                                ],
                            ] as const
                        ).map(([name, purpose, text, id]): SignCase => ({
                            name,
                            input: { purpose, text, ctx: { ...SIGN_CTX, text_sha256: id } },
                            expected: { ok: false, reason: 'text_refused' },
                        }))
                    ),
            },

            {
                id: 'kw01',
                category: 'wallet_record',
                description: 'a wallet link: signed by the identity address and the wallet address, no issuer',
                input: copy(envLinkA, LINK_ANCHOR.linkA),
                expected: { ok: true, id: recordId(linkA), type: 'wallet-link', signed: { address: true, wallet: true } },
            },
            {
                id: 'kw02',
                category: 'wallet_record',
                description: 'a wallet unlink: either address alone signs it',
                cases: [
                    {
                        name: 'by the wallet',
                        input: copy(envUnlinkByWallet, LINK_ANCHOR.unlinkA),
                        expected: { ok: true, id: recordId(unlinkA), type: 'wallet-unlink', signed: { address: false, wallet: true } },
                    },
                    {
                        name: 'by the identity',
                        input: copy(envUnlinkByIdentity, null),
                        expected: { ok: true, id: recordId(unlinkA), type: 'wallet-unlink', signed: { address: true, wallet: false } },
                    },
                ],
            },
            {
                id: 'kw03',
                category: 'wallet_record',
                description: 'a link needs both signatures: the wallet alone (a did:oc with no identity key) links nothing',
                cases: [
                    {
                        name: 'no identity signature',
                        input: copy({ record: linkA, wallet_sig: envLinkA.wallet_sig }, null),
                        expected: { ok: false, reason: 'address_sig_missing', signed: { address: false, wallet: true } },
                    },
                    {
                        name: 'no wallet signature',
                        input: copy({ record: linkA, address_sig: envLinkA.address_sig }, null),
                        expected: { ok: false, reason: 'wallet_sig_missing', signed: { address: true, wallet: false } },
                    },
                    {
                        name: "the wallet signature is B's wallet's",
                        input: copy({ ...envLinkA, wallet_sig: signMessage(WALLET_B.address, linkA, WALLET_B.addressKey) }, null),
                        expected: { ok: false, reason: 'wallet_sig_invalid', signed: { address: true, wallet: false } },
                    },
                    {
                        name: 'an unlink with neither',
                        input: copy({ record: unlinkA }, null),
                        expected: { ok: false, reason: 'unsigned', signed: { address: false, wallet: false } },
                    },
                ],
            },
            {
                id: 'kw04',
                category: 'wallet_record',
                description: 'not canonical text',
                cases: [
                    ['the wallet is the identity address', linkA.split(WALLET_A.address).join(idA.address)],
                    ['no ack line', linkA.replace(/ack: .*\n/, '')],
                    ['a changed ack line', linkA.replace('until either key', 'until the identity')],
                    ['an issuer field', linkA.replace('binding:', `issuer: ${ISSUER}\nbinding:`)],
                    ['a binding that is not an id', linkA.replace(recordId(bindingA), 'x'.repeat(64))],
                    ['an address record as a wallet record', bindingA],
                ].map(([name, record]) => ({
                    name,
                    input: copy({ record, address_sig: signMessage(idA.address, record!, KEYS_A.addressKey) }, null),
                    expected: { ok: false, reason: 'not_canonical', signed: { address: false, wallet: false } },
                })),
            },
            {
                id: 'kw05',
                category: 'wallet_record',
                description: "the since block and the anchor, as for every record",
                cases: [
                    {
                        name: "977100's hash at height 977200",
                        input: copy(linked(linkOffChain, KEYS_A, WALLET_A), null),
                        expected: { ok: false, reason: 'since_not_on_chain', signed: { address: true, wallet: true } },
                    },
                    {
                        name: 'anchored at its since block',
                        input: copy(envLinkA, 977200),
                        expected: { ok: false, reason: 'bad_anchor', signed: { address: true, wallet: true } },
                    },
                    {
                        name: 'its anchor not checked',
                        input: unchecked(envLinkA),
                        expected: { ok: false, reason: 'anchor_unchecked', signed: { address: true, wallet: true } },
                    },
                ],
            },
            {
                id: 'kw06',
                category: 'wallet_record',
                description: "A's mint-time address_sig, over its binding, as a wallet link's or unlink's: refused",
                cases: [
                    {
                        name: 'on a link',
                        input: copy({ ...envLinkA, address_sig: mint.address_sig }, null),
                        expected: { ok: false, reason: 'address_sig_invalid', signed: { address: false, wallet: true } },
                    },
                    {
                        name: 'on an unlink',
                        input: copy({ record: unlinkA, address_sig: mint.address_sig }, null),
                        expected: { ok: false, reason: 'address_sig_invalid', signed: { address: false, wallet: false } },
                    },
                ],
            },

            {
                id: 'kb01',
                category: 'wallet_link',
                description: "A links its wallet after the takeover: the wallet's coins count for A",
                ...walletCase(idA.address, A_SET, found([[envLinkA, LINK_ANCHOR.linkA]]), {
                    link: linkedTo(idA, linkA, LINK_ANCHOR.linkA),
                    verdict: accept,
                }),
            },
            {
                id: 'kb02',
                category: 'wallet_link',
                description: 'B, passkey first, links its own wallet',
                ...walletCase(
                    idB.address,
                    B_SET,
                    found([[envLinkB, LINK_ANCHOR.linkB]]),
                    { link: linkedTo(idB, linkB, LINK_ANCHOR.linkB), verdict: accept },
                    { wallet: WALLET_B.address }
                ),
            },
            {
                id: 'kb03',
                category: 'wallet_link',
                description: 'a link signed while orangecheck holds the identity key: refused, since that key signs nothing',
                cases: [
                    walletCase(idA.address, A_HELD, found([[envLinkA, LINK_ANCHOR.linkA]]), {
                        link: linkedTo(idA, linkA, LINK_ANCHOR.linkA),
                        verdict: refusedAs('orangecheck_held'),
                    }),
                    walletCase(
                        idA.address,
                        found([[envBindingA, 977210]]),
                        found([[envLinkA, LINK_ANCHOR.linkA]]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: refusedAs('orangecheck_held') },
                        { name: "anchored below the binding's own anchor: the link names the binding, so it is never from before it" }
                    ),
                ],
            },
            {
                id: 'kb04',
                category: 'wallet_link',
                description: 'a link from before the takeover: refused',
                cases: [
                    walletCase(
                        idA.address,
                        A_SET,
                        found([[linked(linkEarlyA, KEYS_A, WALLET_A), 977050]]),
                        { link: linkedTo(idA, linkEarlyA, 977050), verdict: refusedAs('before_takeover') },
                        { name: 'anchored before the takeover was made' }
                    ),
                    walletCase(
                        idA.address,
                        A_SET,
                        found([[linked(linkEarlyA, KEYS_A, WALLET_A), 977150]]),
                        { link: linkedTo(idA, linkEarlyA, 977150), verdict: refusedAs('before_takeover') },
                        { name: "anchored after, but naming a since block below the takeover's" }
                    ),
                ],
            },
            {
                id: 'kb05',
                category: 'wallet_link',
                description: 'a link made in the window between the takeover and its anchor: accepted, since orangecheck never held the wallet key',
                ...walletCase(idA.address, A_SET, found([[linked(linkWindowA, KEYS_A, WALLET_A), 977104]]), {
                    link: linkedTo(idA, linkWindowA, 977104),
                    verdict: accept,
                }),
            },
            {
                id: 'kb06',
                category: 'wallet_link',
                description: 'no link: the coins count only for the wallet address itself, as today',
                ...walletCase(idA.address, A_SET, found([]), { link: { status: 'none' }, verdict: refusedAs('not_linked') }),
            },
            {
                id: 'kb07',
                category: 'wallet_link',
                description:
                    'a read of the wallet that did not reach the floor: unread, since a missed link or unlink could only make another count wrongly; one holding a copy whose anchor was not checked: refused',
                cases: [
                    walletCase(
                        idA.address,
                        A_SET,
                        found([[envLinkA, LINK_ANCHOR.linkA]], false),
                        { link: { status: 'refused', reason: 'unavailable' }, verdict: refusedAs('unread') },
                        { name: 'short of the floor' }
                    ),
                    walletCase(
                        idA.address,
                        A_SET,
                        { complete: true, records: [...found([[envLinkA, LINK_ANCHOR.linkA]]).records, unchecked(envLinkA)] },
                        { link: { status: 'refused', reason: 'anchor_unchecked' }, verdict: refusedAs('unresolved') },
                        { name: 'a copy whose anchor was not checked' }
                    ),
                ],
            },
            {
                id: 'kb08',
                category: 'wallet_link',
                description: "the identity read short of the floor: unread, unless the records in hand give the user's key",
                cases: [
                    walletCase(
                        idA.address,
                        found([], false),
                        found([[envLinkA, LINK_ANCHOR.linkA]]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: refusedAs('unread') },
                        { name: 'not read' }
                    ),
                    walletCase(
                        idA.address,
                        { ...A_SET, complete: false },
                        found([[envLinkA, LINK_ANCHOR.linkA]]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: { ...accept, read: 'partial' } },
                        { name: "A's binding and takeover in hand: linked, from a partial read" }
                    ),
                    walletCase(
                        idA.address,
                        found([]),
                        found([[envLinkA, LINK_ANCHOR.linkA]]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: refusedAs('unresolved') },
                        { name: 'read in full with no binding, though the link names one: not plain Bitcoin' }
                    ),
                ],
            },
            {
                id: 'kb09',
                category: 'wallet_link',
                description: 'one wallet, two identities: the first link anchored counts, the later one never does',
                cases: [
                    walletCase(
                        idA.address,
                        A_SET,
                        found([
                            [envLinkA, LINK_ANCHOR.linkA],
                            [envLinkAWalletToB, LINK_ANCHOR.linkAWalletToB],
                        ]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: accept },
                        { name: 'for A' }
                    ),
                    walletCase(
                        idB.address,
                        B_SET,
                        found([
                            [envLinkA, LINK_ANCHOR.linkA],
                            [envLinkAWalletToB, LINK_ANCHOR.linkAWalletToB],
                        ]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: refusedAs('linked_elsewhere') },
                        { name: 'for B' }
                    ),
                ],
            },
            {
                id: 'kb10',
                category: 'wallet_link',
                description: `unlinked at ${LINK_ANCHOR.unlinkA}, then linked to B at ${LINK_ANCHOR.linkAWalletToB}: each identity in its own span, asked now or at a height`,
                cases: [
                    ['now, for B', idB.address, B_SET, undefined, linkedTo(idB, linkAWalletToB, LINK_ANCHOR.linkAWalletToB), accept],
                    [
                        'now, for A',
                        idA.address,
                        A_SET,
                        undefined,
                        linkedTo(idB, linkAWalletToB, LINK_ANCHOR.linkAWalletToB),
                        refusedAs('linked_elsewhere'),
                    ],
                    ['at 977203, for A', idA.address, A_SET, 977203, linkedTo(idA, linkA, LINK_ANCHOR.linkA), accept],
                    ['at 977204, for A: the unlink is anchored', idA.address, A_SET, 977204, { status: 'none' }, refusedAs('not_linked')],
                ].map(([name, address, records, height, state, verdict]) =>
                    walletCase(
                        address as string,
                        records as ReturnType<typeof found>,
                        found([
                            [envLinkA, LINK_ANCHOR.linkA],
                            [envUnlinkByWallet, LINK_ANCHOR.unlinkA],
                            [envLinkAWalletToB, LINK_ANCHOR.linkAWalletToB],
                        ]),
                        { link: state, verdict },
                        { name: name as string, ...(height !== undefined ? { at: height as number } : {}) }
                    )
                ),
            },
            {
                id: 'kb11',
                category: 'wallet_link',
                description: 'an unlink by the identity, not yet anchored: it ends the link now, but not at a height already past',
                cases: [
                    walletCase(
                        idA.address,
                        A_SET,
                        found([[envLinkA, LINK_ANCHOR.linkA], [envUnlinkByIdentity]]),
                        { link: { status: 'none' }, verdict: refusedAs('not_linked') },
                        { name: 'now' }
                    ),
                    walletCase(
                        idA.address,
                        A_SET,
                        found([[envLinkA, LINK_ANCHOR.linkA], [envUnlinkByIdentity]]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: accept },
                        { name: 'at 977210', at: 977210 }
                    ),
                    walletCase(
                        idA.address,
                        A_SET,
                        found([
                            [envLinkA, LINK_ANCHOR.linkA],
                            [envUnlinkByIdentity, 977206],
                            [envUnlinkByIdentity, 977204],
                            [envUnlinkByIdentity, 977207],
                        ]),
                        { link: { status: 'none' }, verdict: refusedAs('not_linked') },
                        { name: 'copies anchored at 977206, 977204 and 977207, asked at 977205: ended at the earliest', at: 977205 }
                    ),
                ],
            },
            {
                id: 'kb12',
                category: 'wallet_link',
                description: 'two links anchored in one block: neither counts',
                ...walletCase(
                    idA.address,
                    A_SET,
                    found([
                        [envLinkA, LINK_ANCHOR.linkA],
                        [envLinkAWalletToB, LINK_ANCHOR.linkA],
                    ]),
                    { link: { status: 'none' }, verdict: refusedAs('not_linked') }
                ),
            },
            {
                id: 'kb13',
                category: 'wallet_link',
                description: 'unlinks of a link the read does not hold',
                cases: [
                    walletCase(
                        idA.address,
                        A_SET,
                        found([[envUnlinkByWallet, LINK_ANCHOR.unlinkA]]),
                        { link: { status: 'refused', reason: 'unlink_without_link' }, verdict: refusedAs('unresolved') },
                        { name: 'by the wallet: a link exists that the read missed, so refused' }
                    ),
                    walletCase(
                        idA.address,
                        A_SET,
                        found([[envUnlinkByIdentity, LINK_ANCHOR.unlinkA]]),
                        { link: { status: 'none' }, verdict: refusedAs('not_linked') },
                        { name: 'by an identity alone: ignored, since anyone can sign for their own address' }
                    ),
                    ...[
                        ["two copies, the wallet's first: the wallet signed it, so refused", envUnlinkByWallet, envUnlinkByIdentity],
                        ["two copies, the identity's first: the same", envUnlinkByIdentity, envUnlinkByWallet],
                    ].map(([name, first, second]) =>
                        walletCase(
                            idA.address,
                            A_SET,
                            found([
                                [first as SignedWalletRecord, LINK_ANCHOR.unlinkA],
                                [second as SignedWalletRecord, LINK_ANCHOR.unlinkA],
                            ]),
                            { link: { status: 'refused', reason: 'unlink_without_link' }, verdict: refusedAs('unresolved') },
                            { name: name as string }
                        )
                    ),
                ],
            },
            {
                id: 'kb14',
                category: 'wallet_link',
                description: 'the wallet is an address orangecheck holds: refused',
                ...walletCase(
                    idA.address,
                    A_SET,
                    found([
                        [envBindingC, ANCHOR.bindingC],
                        [envLinkToHeld, LINK_ANCHOR.linkA],
                    ]),
                    { link: linkedTo(idA, linkToHeld, LINK_ANCHOR.linkA), verdict: refusedAs('wallet_key_refused') },
                    { wallet: idC.address }
                ),
            },
            {
                id: 'kb15',
                category: 'wallet_link',
                description: 'a link counts from its earliest anchor, and not before it is anchored',
                cases: [
                    walletCase(idA.address, A_SET, found([[envLinkA]]), { link: { status: 'none' }, verdict: refusedAs('not_linked') }, { name: 'not yet anchored' }),
                    walletCase(
                        idA.address,
                        A_SET,
                        found([
                            [envLinkA, 977206],
                            [envLinkA, LINK_ANCHOR.linkA],
                            [envLinkA, 977207],
                        ]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: accept },
                        { name: `copies anchored at 977206, ${LINK_ANCHOR.linkA} and 977207, asked at 977204: linked since ${LINK_ANCHOR.linkA}`, at: 977204 }
                    ),
                ],
            },
            {
                id: 'kb16',
                category: 'wallet_link',
                description: "a link naming another binding than the identity's: refused",
                ...walletCase(idA.address, A_SET, found([[linked(linkWrongBinding, KEYS_A, WALLET_A), LINK_ANCHOR.linkA]]), {
                    link: linkedTo(idA, linkWrongBinding, LINK_ANCHOR.linkA),
                    verdict: refusedAs('link_mismatch'),
                }),
            },

            {
                id: 'kb17',
                category: 'wallet_link',
                description:
                    "a refusal of the identity by a record anchored after the link reads as without it, one anchored in the link's block or before it stands, and while no proof covers that record the link is unread; a binding no term holds reaches the link from its anchor",
                cases: [
                    walletCase(
                        idA.address,
                        { ...A_SET, records: [...A_SET.records, copy(signed(secondTakeoverA, ISSUER_KEY, KEYS_A), 977250)] },
                        found([[envLinkA, LINK_ANCHOR.linkA]]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: accept },
                        { name: 'a second takeover of A anchored after the link: the link stands' }
                    ),
                    walletCase(
                        idA.address,
                        { ...A_SET, records: [...A_SET.records, copy(signed(secondTakeoverA, ISSUER_KEY, KEYS_A), null)] },
                        found([[envLinkA, LINK_ANCHOR.linkA]]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: refusedAs('unread') },
                        { name: 'the same, not yet anchored' }
                    ),
                    walletCase(
                        idA.address,
                        { ...A_SET, records: [...A_SET.records, copy(signed(secondTakeoverA, ISSUER_KEY, KEYS_A), 977201)] },
                        found([[envLinkA, LINK_ANCHOR.linkA]]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: refusedAs('unresolved') },
                        { name: 'the same, anchored before the link' }
                    ),
                    walletCase(
                        idA.address,
                        { ...A_SET, records: [...A_SET.records, copy(signed(secondTakeoverA, ISSUER_KEY, KEYS_A), LINK_ANCHOR.linkA)] },
                        found([[envLinkA, LINK_ANCHOR.linkA]]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: refusedAs('unresolved') },
                        { name: 'the same, anchored in the link\'s block: the link is not below it, so the refusal stands' }
                    ),
                    walletCase(
                        idA.address,
                        { ...A_SET, records: [...A_SET.records, copy(signed(lateOldA, OLD_ISSUER_KEY, KEYS_A), 977150)] },
                        found([[envLinkA, LINK_ANCHOR.linkA]]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: refusedAs('unread') },
                        { name: "the old issuer's binding of A, anchored before the link" }
                    ),
                    walletCase(
                        idA.address,
                        { ...A_SET, records: [...A_SET.records, copy(signed(lateOldA, OLD_ISSUER_KEY, KEYS_A), 977250)] },
                        found([[envLinkA, LINK_ANCHOR.linkA]]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: accept },
                        { name: 'the same, anchored after the link' }
                    ),
                    walletCase(
                        idA.address,
                        found([[signed(lateOldA, OLD_ISSUER_KEY, KEYS_A), 977150]]),
                        found([[envLinkA, LINK_ANCHOR.linkA]]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: refusedAs('unread') },
                        { name: 'only that binding: unread' }
                    ),
                ],
            },

            {
                id: 'kc01',
                category: 'wallet_link_copies',
                description: "a link copy whose wallet signature is another key's: noise, ignored",
                cases: [
                    walletCase(
                        idA.address,
                        A_SET,
                        found([[{ ...envLinkA, wallet_sig: signMessage(WALLET_B.address, linkA, WALLET_B.addressKey) }, LINK_ANCHOR.linkA]]),
                        { link: { status: 'none' }, verdict: refusedAs('not_linked') },
                        { name: 'alone' }
                    ),
                    walletCase(
                        idA.address,
                        A_SET,
                        found([
                            [{ ...envLinkA, wallet_sig: signMessage(WALLET_B.address, linkA, WALLET_B.addressKey) }, LINK_ANCHOR.linkA],
                            [envLinkA, LINK_ANCHOR.linkA],
                        ]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: accept },
                        { name: 'beside a good copy' }
                    ),
                ],
            },
            {
                id: 'kc02',
                category: 'wallet_link_copies',
                description: 'the wallet signature alone: no link',
                ...walletCase(idA.address, A_SET, found([[{ record: linkA, wallet_sig: envLinkA.wallet_sig }, LINK_ANCHOR.linkA]]), {
                    link: { status: 'none' },
                    verdict: refusedAs('not_linked'),
                }),
            },
            {
                id: 'kc03',
                category: 'wallet_link_copies',
                description: 'a link both keys signed whose since block is not on the chain: refused, not ignored',
                ...walletCase(idA.address, A_SET, found([[linked(linkOffChain, KEYS_A, WALLET_A), LINK_ANCHOR.linkA]]), {
                    link: { status: 'refused', reason: 'record_unverified' },
                    verdict: refusedAs('unresolved'),
                }),
            },
            {
                id: 'kc04',
                category: 'wallet_link_copies',
                description: 'a copy with an anchor at its since block',
                cases: [
                    walletCase(
                        idA.address,
                        A_SET,
                        found([[envLinkA, 977200]]),
                        { link: { status: 'refused', reason: 'bad_anchor' }, verdict: refusedAs('unresolved') },
                        { name: 'alone' }
                    ),
                    walletCase(
                        idA.address,
                        A_SET,
                        found([
                            [envLinkA, 977200],
                            [envLinkA, LINK_ANCHOR.linkA],
                        ]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: accept },
                        { name: 'beside a good copy' }
                    ),
                ],
            },
            {
                id: 'kc05',
                category: 'wallet_link_copies',
                description: "B's unlink naming A's link, signed by B: not B's to end, ignored",
                ...walletCase(
                    idA.address,
                    A_SET,
                    found([
                        [envLinkA, LINK_ANCHOR.linkA],
                        [envStrangerUnlink, LINK_ANCHOR.unlinkA],
                    ]),
                    { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: accept }
                ),
            },
            {
                id: 'kc06',
                category: 'wallet_link_copies',
                description: "another wallet's link served under this wallet's tag: ignored",
                ...walletCase(idB.address, B_SET, found([[envLinkB, LINK_ANCHOR.linkB]]), {
                    link: { status: 'none' },
                    verdict: refusedAs('not_linked'),
                }),
            },

            {
                id: 'kt01',
                category: 'anchor_digest',
                description:
                    "what a record copy's OpenTimestamps proof stamps: SHA-256 over the tag, the id and each signature in its kind's fixed order, each framed by a 4-byte big-endian length, a missing one as length 0",
                cases: [
                    digestCase("A's custodial binding: the issuer's, the address's and the Nostr signature", envBindingA, SLOTS.address),
                    digestCase("A's takeover", envTakeoverA, SLOTS.address),
                    digestCase("C's retire: the issuer's alone, the other two as length 0", envRetireC, SLOTS.address),
                    digestCase('the hand-over from the old issuer: both issuer keys', envRotation, SLOTS.issuer),
                    digestCase("A's wallet link: the address's and the wallet's", envLinkA, SLOTS.wallet),
                    digestCase("A's unlink, by the wallet: the address's slot as length 0", envUnlinkByWallet, SLOTS.wallet),
                    digestCase("the same unlink by the identity: one id, another digest", envUnlinkByIdentity, SLOTS.wallet),
                    digestCase(
                        "A's binding with its fields in another order: the digest is of the parsed fields, so the same",
                        {
                            nostr_sig: envBindingA.nostr_sig!,
                            address_sig: envBindingA.address_sig!,
                            issuer_sig: envBindingA.issuer_sig,
                            record: envBindingA.record,
                        },
                        SLOTS.address
                    ),
                    digestCase("A's binding with another good BIP-340 signature: another copy, another digest", envBindingA2, SLOTS.address),
                ],
            },
            {
                id: 'kt02',
                category: 'anchor_digest',
                description:
                    'no digest, so no proof covers the copy: a text that is not canonical, or a signature that is empty or in any spelling but its one canonical one, even where BIP-322 reads it',
                cases: [
                    { name: 'a text with an extra line', input: { ...envBindingA, record: envBindingA.record + '\n' }, expected: { digest: null } },
                    { name: 'an issuer signature with padding it does not need', input: { ...envBindingA, issuer_sig: envBindingA.issuer_sig + '=' }, expected: { digest: null } },
                    { name: 'an issuer signature with a line break', input: { ...envBindingA, issuer_sig: envBindingA.issuer_sig + '\n' }, expected: { digest: null } },
                    { name: "an issuer signature with BIP-322's smp prefix", input: { ...envBindingA, issuer_sig: 'smp' + envBindingA.issuer_sig }, expected: { digest: null } },
                    { name: 'a Nostr signature in upper case', input: { ...envBindingA, nostr_sig: envBindingA.nostr_sig!.toUpperCase() }, expected: { digest: null } },
                    { name: 'a signature that is not a string', input: { ...envRetireC, issuer_sig: 7 }, expected: { digest: null } },
                    { name: "an empty signature in C's retire, which frames apart from the missing one", input: { ...envRetireC, address_sig: '' }, expected: { digest: null } },
                    { name: 'an empty issuer signature', input: { ...envBindingA, issuer_sig: '' }, expected: { digest: null } },
                ],
            },
            {
                id: 'kp01',
                category: 'issuers',
                prestamp: true,
                description:
                    "the walk: a hand-over out of the old issuer, its text stamped before the term's own hand-over and signed later, ends no term; set aside, it names a suspect",
                cases: [
                    {
                        name: 'pre-stamped at 977001',
                        input: { named: OLD_ISSUER, lookup: read([copy(envRotation, ROTATION_ANCHOR), prestamped(envStrangerHandover, 977001)]) },
                        expected: { ok: true, terms: ROTATED, suspects: [STRANGER] },
                    },
                    {
                        name: 'no anchor',
                        input: { named: OLD_ISSUER, lookup: read([copy(envRotation, ROTATION_ANCHOR), copy(envStrangerHandover, null)]) },
                        expected: { ok: true, terms: ROTATED, suspects: [STRANGER] },
                    },
                ],
            },
            {
                id: 'kp02',
                category: 'record',
                prestamp: true,
                description: "term placement: D's binding by the old issuer, its text stamped inside the old term and signed after it ended",
                cases: [
                    {
                        name: 'pre-stamped at 977001',
                        input: prestamped(envBindingD, 977001),
                        expected: { ok: false, reason: 'issuer_retired', signed: { issuer: false, address: true } },
                    },
                    {
                        name: 'no anchor',
                        input: copy(envBindingD, null),
                        expected: { ok: false, reason: 'issuer_retired', signed: { issuer: false, address: true } },
                    },
                ],
            },
            {
                id: 'kp03',
                category: 'key_holder',
                prestamp: true,
                description: "a retire against a takeover: the retire's text stamped before the takeover could be made, and signed later",
                cases: [
                    {
                        name: 'pre-stamped at 977050',
                        input: {
                            address: idA.address,
                            lookup: read([copy(envBindingA, null), copy(envTakeoverA, ANCHOR.takeoverA), prestamped(signed(retireEarlyA), 977050)]),
                        },
                        expected: TAKEN_OVER_A,
                    },
                    {
                        name: 'no anchor',
                        input: {
                            address: idA.address,
                            lookup: read([copy(envBindingA, null), copy(envTakeoverA, ANCHOR.takeoverA), copy(signed(retireEarlyA), null)]),
                        },
                        expected: TAKEN_OVER_A,
                    },
                ],
            },
            {
                id: 'kp04',
                category: 'signature',
                prestamp: true,
                description: "the takeover's anchor: its text stamped early gives no anchor, so a signature made after that height is still in the window",
                cases: [
                    {
                        name: `pre-stamped at ${ANCHOR.takeoverA}`,
                        input: { address: idA.address, lookup: read([copy(envBindingA, ANCHOR.bindingA), prestamped(envTakeoverA, ANCHOR.takeoverA)]) },
                        evidence: { madeAfter: ANCHOR.takeoverA },
                        expected: { accept: true, reason: 'ambiguous_window' },
                    },
                    {
                        name: 'no anchor',
                        input: { address: idA.address, lookup: read([copy(envBindingA, ANCHOR.bindingA), copy(envTakeoverA, null)]) },
                        evidence: { madeAfter: ANCHOR.takeoverA },
                        expected: { accept: true, reason: 'ambiguous_window' },
                    },
                ],
            },
            {
                id: 'kp05',
                category: 'wallet_link',
                prestamp: true,
                description: "link precedence: A's wallet linked to B, the link's text stamped before A's link was anchored and signed later",
                cases: [
                    walletCase(
                        idA.address,
                        A_SET,
                        read([copy(envLinkA, LINK_ANCHOR.linkA), prestamped(envLinkAWalletToB, LINK_ANCHOR.linkA - 2)]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: accept },
                        { name: `pre-stamped at ${LINK_ANCHOR.linkA - 2}` }
                    ),
                    walletCase(
                        idA.address,
                        A_SET,
                        read([copy(envLinkA, LINK_ANCHOR.linkA), copy(envLinkAWalletToB, null)]),
                        { link: linkedTo(idA, linkA, LINK_ANCHOR.linkA), verdict: accept },
                        { name: 'no anchor' }
                    ),
                ],
            },
            {
                id: 'kp06',
                category: 'wallet_link',
                prestamp: true,
                description: "an unlink's anchor: its text stamped early ends A's link at no height, so B's link, anchored while A's was in force, never counts",
                cases: [
                    walletCase(
                        idB.address,
                        B_SET,
                        read([
                            copy(envLinkA, LINK_ANCHOR.linkA),
                            prestamped(envUnlinkByIdentity, LINK_ANCHOR.unlinkA),
                            copy(envLinkAWalletToB, LINK_ANCHOR.linkAWalletToB),
                        ]),
                        { link: { status: 'none' }, verdict: refusedAs('not_linked') },
                        { name: `pre-stamped at ${LINK_ANCHOR.unlinkA}` }
                    ),
                    walletCase(
                        idB.address,
                        B_SET,
                        read([
                            copy(envLinkA, LINK_ANCHOR.linkA),
                            copy(envUnlinkByIdentity, null),
                            copy(envLinkAWalletToB, LINK_ANCHOR.linkAWalletToB),
                        ]),
                        { link: { status: 'none' }, verdict: refusedAs('not_linked') },
                        { name: 'no anchor' }
                    ),
                ],
            },
            {
                id: 'kp07',
                category: 'signature',
                prestamp: true,
                description: "the binding's anchor: its text stamped early puts no signature before the binding",
                cases: [
                    {
                        name: 'pre-stamped at 977001',
                        input: { address: idA.address, lookup: read([prestamped(envBindingA, 977001)]) },
                        evidence: { anchoredAt: 977002 },
                        expected: { accept: false, reason: 'orangecheck_held' },
                    },
                    {
                        name: 'no anchor',
                        input: { address: idA.address, lookup: read([copy(envBindingA, null)]) },
                        evidence: { anchoredAt: 977002 },
                        expected: { accept: false, reason: 'orangecheck_held' },
                    },
                ],
            },
            {
                id: 'kv01',
                category: 'signature',
                description: `a proof that is not the copy's own is no proof from that copy, never a refusal: A's binding is anchored at ${ANCHOR.bindingA} by its good copy`,
                cases: [
                    {
                        name: 'a copy carrying a proof of its id at 977001, beside the good copy',
                        input: { address: idA.address, lookup: read([prestamped(envBindingA, 977001), copy(envBindingA, ANCHOR.bindingA)]) },
                        evidence: { anchoredAt: 977002 },
                        expected: { accept: true, reason: 'before_binding' },
                    },
                    {
                        name: 'the only copy, carrying a proof of another digest',
                        input: { address: idA.address, lookup: read([{ envelope: envBindingA, anchor: { digest: '00'.repeat(32), height: 977001 } }]) },
                        evidence: { anchoredAt: 977002 },
                        expected: { accept: false, reason: 'orangecheck_held' },
                    },
                ],
            },
            {
                id: 'kv02',
                category: 'signature',
                description:
                    "two copies of one binding with different BIP-340 signatures: each proof counts only for its own copy, and the earliest that does is the record's",
                cases: [
                    {
                        name: "the second copy carrying the first copy's proof at 977001",
                        input: {
                            address: idA.address,
                            lookup: read([copy(envBindingA, ANCHOR.bindingA), carrying(envBindingA2, envBindingA, 977001)]),
                        },
                        evidence: { anchoredAt: 977002 },
                        expected: { accept: true, reason: 'before_binding' },
                    },
                    {
                        name: 'the second copy with its own proof at 977001',
                        input: { address: idA.address, lookup: read([copy(envBindingA, ANCHOR.bindingA), copy(envBindingA2, 977001)]) },
                        evidence: { anchoredAt: 977002 },
                        expected: { accept: false, reason: 'orangecheck_held' },
                    },
                ],
            },
            {
                id: 'kv03',
                category: 'signature',
                description: "a high-s copy of the issuer's signature carrying the good copy's proof at 977001: BIP-322 refuses it, and the proof is not its own",
                input: {
                    address: idA.address,
                    lookup: read([carrying({ ...envBindingA, issuer_sig: highS(envBindingA.issuer_sig) }, envBindingA, 977001), copy(envBindingA, ANCHOR.bindingA)]),
                },
                cases: [{ evidence: { anchoredAt: 977002 }, expected: { accept: true, reason: 'before_binding' } }],
            },
            {
                id: 'kv04',
                category: 'key_holder',
                description: 'records stamped over their ids, as before anchor digests: no anchor counts, so each copy is stamped again over its anchor digest',
                input: { address: idA.address, lookup: read([prestamped(envBindingA, ANCHOR.bindingA), prestamped(envTakeoverA, ANCHOR.takeoverA)]) },
                expected: {
                    status: 'bound',
                    born: 'orangecheck',
                    holder: 'user',
                    binding: recordId(bindingA),
                    takeover: recordId(takeoverA),
                    takeover_since: 977100,
                },
            },
            {
                id: 'kv05',
                category: 'signature',
                description: "A's binding served with its fields in another order and its own proof: the same copy, anchored",
                input: {
                    address: idA.address,
                    lookup: read([
                        copy(
                            { nostr_sig: envBindingA.nostr_sig, address_sig: envBindingA.address_sig, issuer_sig: envBindingA.issuer_sig, record: bindingA },
                            ANCHOR.bindingA
                        ),
                    ]),
                },
                cases: [{ evidence: { anchoredAt: 977002 }, expected: { accept: true, reason: 'before_binding' } }],
            },

            {
                id: 'kn01',
                category: 'publication',
                description:
                    'kind 30078 tags: a d tag per record, so none replaces another whoever publishes it, and a t tag oc-attest-key:<address> to read them by',
                cases: [
                    { name: 'binding', input: bindingA, expected: publicationTags(bindingA) },
                    { name: 'takeover', input: takeoverA, expected: publicationTags(takeoverA) },
                    { name: 'retire', input: retireC, expected: publicationTags(retireC) },
                    { name: 'issuer record', input: rotation, expected: publicationTags(rotation) },
                    { name: 'wallet link', input: linkA, expected: publicationTags(linkA) },
                    { name: 'wallet unlink', input: unlinkA, expected: publicationTags(unlinkA) },
                ],
            },
            {
                id: 'kn02',
                category: 'publication_no_bare_address',
                description:
                    "no published t tag is a bare address, so attest's address query (SPEC §6.2) returns attestations and never these records",
                cases: (
                    [
                        ['binding', bindingA],
                        ['takeover', takeoverA],
                        ['retire', retireC],
                        ['issuer record', rotation],
                        ['wallet link', linkA],
                        ['wallet unlink', unlinkA],
                    ] as const
                ).map(([name, input]) => ({ name, input, expected: { bare_address_tags: [] } })),
            },

            {
                id: 'kx01',
                category: 'custody_seal',
                description:
                    "ochk.io's custody seal of A's identity secret opens, with the private key its kid names, to that secret",
                input: {
                    sealed: custodySealA,
                    bound: sealBound,
                    seal_private_key: toHex(sealKey.privateKey),
                    ephemeral_ikm: toHex(SEAL_EKM),
                },
                expected: { aad: toHex(sealAadA), ok: true, identity_secret: toHex(I_A) },
            },
            {
                id: 'kx02',
                category: 'custody_seal_refused',
                description: 'a custody seal opens only for the account, address and kid it is bound to, and only to their key',
                cases: [
                    ['another account', custodySealA, { ...sealBound, did_oc: DID_B }, 'open_failed'],
                    ['another address', custodySealA, { ...sealBound, address: idB.address }, 'open_failed'],
                    ['another kid', { ...custodySealA, kid: 'kx-2' }, sealBound, 'open_failed'],
                    ['ciphertext bit flipped', { ...custodySealA, ct: flipBit(custodySealA.ct) }, sealBound, 'open_failed'],
                    ["B's identity secret beside A's address", custodySealMismatch, sealBound, 'bundle_address_mismatch'],
                    ['not a seal of this version', { ...custodySealA, v: 2 }, sealBound, 'malformed'],
                ].map(([name, sealed, bound, reason]) => ({
                    name,
                    input: { sealed, bound, seal_private_key: toHex(sealKey.privateKey) },
                    expected: { ok: false, reason },
                })),
            },
            {
                id: 'kx03',
                category: 'handover',
                description:
                    "the opener hands A's identity secret to the frame for one takeover of A's binding; the frame's key opens it",
                input: { ...handoverInput(), identity_secret: toHex(I_A), ephemeral_ikm: toHex(HANDOVER_EKM) },
                expected: {
                    aad: new TextDecoder().decode(handoverAad(handoverFields)),
                    handover: handoverA,
                    ok: true,
                    identity_secret: toHex(I_A),
                },
            },
            {
                id: 'kx04',
                category: 'handover_refused',
                description: 'a handover opens only under every line it is bound to, with the frame key it was sealed to',
                cases: [
                    ['did_oc changed', handoverInput({ ...handoverFields, didOc: DID_B }), 'open_failed'],
                    ['address changed', handoverInput({ ...handoverFields, address: idB.address }), 'open_failed'],
                    ['binding changed', handoverInput({ ...handoverFields, binding: recordId(bindingB) }), 'open_failed'],
                    ['takeover_id changed', handoverInput({ ...handoverFields, takeoverId: OTHER_TAKEOVER_ID }), 'open_failed'],
                    [
                        'frame_key changed',
                        handoverInput({ ...handoverFields, frameKey: toB64url(otherFrameKey.publicKey) }),
                        'open_failed',
                    ],
                    [
                        "another frame's private key",
                        handoverInput(handoverFields, handoverA, otherFrameKey.privateKey),
                        'open_failed',
                    ],
                    [
                        'ciphertext bit flipped',
                        handoverInput(handoverFields, { ...handoverA, ciphertext: flipBit(handoverA.ciphertext) }),
                        'open_failed',
                    ],
                    [
                        "B's identity secret under A's fields",
                        handoverInput(handoverFields, { enc: handoverB.enc, ciphertext: handoverB.ct }),
                        'bundle_address_mismatch',
                    ],
                    ['not a handover', handoverInput(handoverFields, { ...handoverA, v: 1 }), 'malformed'],
                ].map(([name, input, reason]) => ({ name, input, expected: { ok: false, reason } })),
            },
            {
                id: 'kx05',
                category: 'takeover_request',
                description:
                    "what the frame sends once it holds A's identity secret: kr03's takeover and A's two signatures, before the issuer's. BIP-340 draws fresh aux bytes, so another nostr_sig that verifies is as good",
                input: {
                    binding: envBindingA,
                    identity_secret: toHex(I_A),
                    issuer: ISSUER,
                    since: at(977100),
                },
                expected: takeoverRequestA,
            },
            {
                id: 'kx06',
                category: 'custody_reseal',
                description:
                    "the opener re-seals A's identity secret from kx01's seal to the next seal key: bound to the new kid, it opens only with that key",
                input: {
                    sealed: custodySealA,
                    bound: sealBound,
                    seal_private_key: toHex(sealKey.privateKey),
                    to: { kid: NEXT_SEAL_KID, public_key: toB64url(nextSealKey.publicKey) },
                    ephemeral_ikm: toHex(RESEAL_EKM),
                },
                expected: {
                    aad: toHex(resealAadA),
                    resealed: custodyResealA,
                    opens_with: toHex(nextSealKey.privateKey),
                    identity_secret: toHex(I_A),
                    old_key_opens: false,
                },
            },

            {
                id: 'ko01',
                category: 'opener_job',
                description:
                    "the job ochk.io signs with its handover key for kx03's handover: its text, the stored binding by its SHA-256, and the Ed25519 signature the opener checks against its pin",
                input: { kid: HANDOVER_SIGNER.kid, job: jobA },
                expected: { binding_sha256: toHex(sha256(utf8(jobA.binding))), text: jobTextA, sig: jobSigA },
            },
            {
                id: 'ko02',
                category: 'opener_job_refused',
                description: "ko01's signature verifies over no other job: every line is bound, and only the handover key signs one",
                cases: [
                    jobCase('another kid', 'ko-handover-2', jobA),
                    jobCase('another handover_id', HANDOVER_SIGNER.kid, { ...jobA, handover_id: '3a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4e' }),
                    jobCase('another takeover_id', HANDOVER_SIGNER.kid, { ...jobA, takeover_id: OTHER_TAKEOVER_ID }),
                    jobCase('another did_oc', HANDOVER_SIGNER.kid, { ...jobA, did_oc: DID_B }),
                    jobCase('another address', HANDOVER_SIGNER.kid, { ...jobA, address: idB.address }),
                    jobCase('the binding with one more space', HANDOVER_SIGNER.kid, { ...jobA, binding: `${jobA.binding} ` }),
                    jobCase('another binding_id', HANDOVER_SIGNER.kid, { ...jobA, binding_id: recordId(bindingB) }),
                    jobCase('another seal kid', HANDOVER_SIGNER.kid, { ...jobA, sealed: { ...custodySealA, kid: 'kx-2' } }),
                    jobCase('another enc', HANDOVER_SIGNER.kid, { ...jobA, sealed: { ...custodySealA, enc: custodySealMismatch.enc } }),
                    jobCase('another ct', HANDOVER_SIGNER.kid, { ...jobA, sealed: { ...custodySealA, ct: flipBit(custodySealA.ct) } }),
                    jobCase('another frame_key', HANDOVER_SIGNER.kid, { ...jobA, frame_key: toB64url(otherFrameKey.publicKey) }),
                    jobCase('a later not_after', HANDOVER_SIGNER.kid, { ...jobA, not_after: '2026-11-28T12:15:01.000Z' }),
                    jobCase("signed by the opener's key", HANDOVER_SIGNER.kid, jobA, edSign(jobTextA, OPENER_SIGNER)),
                    jobCase("ko05's re-seal job signature", HANDOVER_SIGNER.kid, jobA, resealSigA),
                ],
            },
            {
                id: 'ko03',
                category: 'opener_request',
                description:
                    "the opener's calls to ochk.io: each text, the body by the SHA-256 of its exact bytes, and the Ed25519 signature ochk.io checks against its pin",
                cases: requests,
            },
            {
                id: 'ko04',
                category: 'opener_request_refused',
                description: "ko03's answer signature verifies over no other call: every line is bound, and only the opener's key signs one",
                cases: [
                    requestRefused('another kid', { kid: 'ko-opener-2' }),
                    requestRefused('another method', { method: 'PUT' }),
                    requestRefused('another path', { path: POLL_PATH }),
                    requestRefused('a later time', { ts: '1795867205' }),
                    requestRefused('the body with one more space', { body: `${answer.input.body} ` }),
                    requestRefused("signed by the handover key", {}, edSign(answer.expected.text, HANDOVER_SIGNER)),
                ],
            },
            {
                id: 'ko05',
                category: 'opener_reseal_job',
                description:
                    "the re-seal job ochk.io signs with its handover key for kx06: its text, the stored binding by its SHA-256, and the signature the opener checks against its pin",
                input: { kid: HANDOVER_SIGNER.kid, job: resealJobA },
                expected: { binding_sha256: toHex(sha256(utf8(resealJobA.binding))), text: resealTextA, sig: resealSigA },
            },
            {
                id: 'ko06',
                category: 'opener_reseal_job_refused',
                description:
                    "ko05's signature verifies over no other re-seal job, and a handover job's over none: every line is bound, and only the handover key signs one",
                cases: [
                    resealCase('another kid', 'ko-handover-2', resealJobA),
                    resealCase('another reseal_id', HANDOVER_SIGNER.kid, { ...resealJobA, reseal_id: '7c6b5a49-3827-4165-9483-a2b1c0d9e8f8' }),
                    resealCase('another did_oc', HANDOVER_SIGNER.kid, { ...resealJobA, did_oc: DID_B }),
                    resealCase('another address', HANDOVER_SIGNER.kid, { ...resealJobA, address: idB.address }),
                    resealCase('the binding with one more space', HANDOVER_SIGNER.kid, { ...resealJobA, binding: `${resealJobA.binding} ` }),
                    resealCase('another binding_id', HANDOVER_SIGNER.kid, { ...resealJobA, binding_id: recordId(bindingB) }),
                    resealCase('another seal kid', HANDOVER_SIGNER.kid, { ...resealJobA, sealed: { ...custodySealA, kid: NEXT_SEAL_KID } }),
                    resealCase('another enc', HANDOVER_SIGNER.kid, { ...resealJobA, sealed: { ...custodySealA, enc: custodySealMismatch.enc } }),
                    resealCase('another ct', HANDOVER_SIGNER.kid, { ...resealJobA, sealed: { ...custodySealA, ct: flipBit(custodySealA.ct) } }),
                    resealCase('another to_kid', HANDOVER_SIGNER.kid, { ...resealJobA, to_kid: 'kx-3' }),
                    resealCase('a later not_after', HANDOVER_SIGNER.kid, { ...resealJobA, not_after: '2026-11-28T13:00:01.000Z' }),
                    resealCase("signed by the opener's key", HANDOVER_SIGNER.kid, resealJobA, edSign(resealTextA, OPENER_SIGNER)),
                    resealCase("ko01's handover job signature", HANDOVER_SIGNER.kid, resealJobA, jobSigA),
                ],
            },
        ],
    };
}
