// The authorization for a change to an account's lock (KEY-HOLDER §3.2, README §3): after a
// takeover, adding or removing a passkey, storing the phrase copy or replacing W needs a live
// BIP-322 signature by the identity address over this text, made in the key frame, beside the session.
import { signMessage, verifySignature } from '@orangecheck/bip322';

import { fromB64url } from './bytes';
import { isDidOc, isMainnetP2wpkh, type AddressKey, type KeyHolderState } from './records';

export const AUTHORIZE_HEADER = 'oc-keys:authorize:v1';
/** Every authorization names ochk.io, the one party that checks it, on every stack. */
export const AUTHORIZE_AUDIENCE = 'ochk.io';
export const AUTHORIZE_OPERATIONS = ['add_passkey', 'remove_passkey', 'phrase_copy', 'wallet_rotate'] as const;
export type AuthorizeOperation = (typeof AUTHORIZE_OPERATIONS)[number];

export interface AuthorizeFields {
    didOc: string;
    address: string;
    operation: AuthorizeOperation;
    /** The raw credential id of the passkey added or removed, unpadded base64url. None for phrase_copy or wallet_rotate. */
    credentialId?: string;
    /** ochk.io's one-time challenge, 32 bytes as 64 lowercase hex. */
    nonce: string;
}

const NONCE = /^[0-9a-f]{64}$/;

/** The text the identity address signs. Throws a TypeError on any field the text cannot carry. */
export function authorizeText(a: AuthorizeFields): string {
    if (!isDidOc(a.didOc)) throw new TypeError('did_oc must be did:oc: and 32 lowercase hex digits');
    if (!isMainnetP2wpkh(a.address)) throw new TypeError('address must be a mainnet P2WPKH address');
    if (!(AUTHORIZE_OPERATIONS as readonly string[]).includes(a.operation)) {
        throw new TypeError('operation must be add_passkey, remove_passkey, phrase_copy or wallet_rotate');
    }
    if (typeof a.nonce !== 'string' || !NONCE.test(a.nonce)) throw new TypeError('nonce must be 64 lowercase hex');
    let credential: string;
    // A rotation writes several copies, each checked against the change, so it names none, as the phrase copy.
    if (a.operation === 'phrase_copy' || a.operation === 'wallet_rotate') {
        if (a.credentialId !== undefined) throw new TypeError(`${a.operation} names no credential`);
        credential = '-';
    } else {
        const id = typeof a.credentialId === 'string' ? fromB64url(a.credentialId) : null;
        if (!id || id.length === 0) throw new TypeError(`${a.operation} names its passkey by a credential id, unpadded base64url`);
        credential = a.credentialId!;
    }
    return [
        AUTHORIZE_HEADER,
        `did_oc: ${a.didOc}`,
        `address: ${a.address}`,
        `operation: ${a.operation}`,
        `credential_id: ${credential}`,
        `nonce: ${a.nonce}`,
        `audience: ${AUTHORIZE_AUDIENCE}`,
    ].join('\n') + '\n';
}

/** In the key frame: the identity address's signature over the authorization. */
export function authorizeSign(a: AuthorizeFields, key: AddressKey): { text: string; address_sig: string } {
    if (key.address !== a.address) throw new Error('the key is not the address the authorization names');
    const text = authorizeText(a);
    return { text, address_sig: signMessage(a.address, text, key.addressKey) };
}

export type AuthorizeRefusal =
    | 'malformed' // a field the text cannot carry, or a signature that is not a string
    | 'holder_unresolved' // the address's records are refused, or unread short of the user's key, or held unread (README §4)
    | 'not_user_held' // no binding of this did:oc, orangecheck holds the key, or it is retired
    | 'sig_invalid'; // no signature by the address over exactly the text rebuilt here

export type AuthorizeCheck = { ok: true } | { ok: false; reason: AuthorizeRefusal };

/**
 * At ochk.io: the check behind every change to a lock. Every field is the
 * checker's own (the session's did:oc, the account's identity address, the
 * operation and credential asked for, the nonce it issued); only the signature
 * comes from the frame. Refuses unless the address is held by the user under
 * this did:oc, before checking the signature. The caller accepts each nonce
 * once and never removes the last passkey.
 */
export function checkAuthorize(a: AuthorizeFields & { addressSig: unknown; holder: KeyHolderState }): AuthorizeCheck {
    let text: string;
    try {
        text = authorizeText(a);
    } catch {
        return { ok: false, reason: 'malformed' };
    }
    if (typeof a.addressSig !== 'string' || a.addressSig.length === 0) return { ok: false, reason: 'malformed' };
    const h = a.holder;
    switch (h.status) {
        case 'refused':
        case 'unplaced':
            return { ok: false, reason: 'holder_unresolved' };
        case 'unbound':
            return { ok: false, reason: 'not_user_held' };
        case 'bound':
            // A binding or takeover that no term holds leaves every live signature unread.
            if (h.unplaced || h.unplacedTakeover) return { ok: false, reason: 'holder_unresolved' };
            break;
        default: {
            // A status added later fails to compile here, and anything untyped still refuses at run time.
            const unknown: never = h;
            void unknown;
            return { ok: false, reason: 'holder_unresolved' };
        }
    }
    if (h.holder !== 'user' || h.address !== a.address || h.didOc !== a.didOc) return { ok: false, reason: 'not_user_held' };
    let signed = false;
    try {
        signed = verifySignature(a.address, text, a.addressSig);
    } catch {
        signed = false;
    }
    return signed ? { ok: true } : { ok: false, reason: 'sig_invalid' };
}
