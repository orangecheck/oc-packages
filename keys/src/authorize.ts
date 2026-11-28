// The authorization for a change to an account's lock credentials (README §8): after takeover,
// adding a passkey or making the phrase copy needs a live BIP-322 signature by the identity
// address over this text, made in the key frame, beside the session.
import { fromB64url } from './bytes';
import { isDidOc, isMainnetP2wpkh } from './records';

export const AUTHORIZE_HEADER = 'oc-keys:authorize:v1';
/** Every authorization names ochk.io, the one party that checks it, on every stack. */
export const AUTHORIZE_AUDIENCE = 'ochk.io';

export type AuthorizeOperation = 'add_passkey' | 'phrase_copy';

const NONCE = /^[0-9a-f]{64}$/;

/** The text the identity address signs: add_passkey names the new passkey's credential id, phrase_copy names none. */
export function authorizeText(a: {
    didOc: string;
    address: string;
    operation: AuthorizeOperation;
    /** The new passkey's raw credential id, unpadded base64url. */
    credentialId?: string;
    /** ochk.io's one-time challenge, 32 bytes as 64 lowercase hex. */
    nonce: string;
}): string {
    if (!isDidOc(a.didOc)) throw new TypeError('did_oc must be did:oc: and 32 lowercase hex digits');
    if (!isMainnetP2wpkh(a.address)) throw new TypeError('address must be a mainnet P2WPKH address');
    if (typeof a.nonce !== 'string' || !NONCE.test(a.nonce)) throw new TypeError('nonce must be 64 lowercase hex');
    let credential: string;
    if (a.operation === 'add_passkey') {
        const id = a.credentialId === undefined ? null : fromB64url(a.credentialId);
        if (!id || id.length === 0) throw new TypeError('add_passkey names the new passkey by its credential id');
        credential = a.credentialId!;
    } else if (a.operation === 'phrase_copy') {
        if (a.credentialId !== undefined) throw new TypeError('phrase_copy names no credential');
        credential = '-';
    } else {
        throw new TypeError('operation must be add_passkey or phrase_copy');
    }
    const lines = [
        AUTHORIZE_HEADER,
        `did_oc: ${a.didOc}`,
        `address: ${a.address}`,
        `operation: ${a.operation}`,
        `credential_id: ${credential}`,
        `nonce: ${a.nonce}`,
        `audience: ${AUTHORIZE_AUDIENCE}`,
    ];
    return lines.join('\n') + '\n';
}
