import { sha256 } from '@noble/hashes/sha2';
import { signMessage } from '@orangecheck/bip322';
import { describe, expect, it } from 'vitest';

import { AUTHORIZE_HEADER, authorizeSign, authorizeText, checkAuthorize } from '../src/authorize';
import { utf8 } from '../src/bytes';
import { identityKeys } from '../src/derive';
import type { BoundState } from '../src/records';

const key = identityKeys(sha256(utf8('oc-keys test authorize')));
const other = identityKeys(sha256(utf8('oc-keys test authorize other')));
const DID = 'did:oc:0123456789abcdef0123456789abcdef';
const fields = { didOc: DID, address: key.address, operation: 'phrase_copy' as const, nonce: 'ab'.repeat(32) };
const step = { id: 'x', since: { height: 1, block: '00'.repeat(32) } };
const userHeld: BoundState = {
    status: 'bound',
    didOc: DID,
    address: key.address,
    nostr: key.nostr,
    born: 'user',
    holder: 'user',
    binding: step,
};

describe('authorize', () => {
    it('signs only with the key of the address it names', () => {
        expect(() => authorizeSign(fields, { address: other.address, addressKey: other.addressKey })).toThrow();
        expect(() => authorizeSign(fields, { address: key.address, addressKey: other.addressKey })).toThrow();
        // Another address's signature over the same text is not the address's.
        const forged = signMessage(other.address, authorizeText(fields), other.addressKey);
        expect(checkAuthorize({ ...fields, addressSig: forged, holder: userHeld })).toEqual({ ok: false, reason: 'sig_invalid' });
    });

    it('accepts its own signature for a user-held address, and refuses it for any other holder', () => {
        const { address_sig } = authorizeSign(fields, key);
        expect(checkAuthorize({ ...fields, addressSig: address_sig, holder: userHeld })).toEqual({ ok: true });
        const held = (h: BoundState['holder']) => ({ ...userHeld, holder: h });
        expect(checkAuthorize({ ...fields, addressSig: address_sig, holder: held('orangecheck') }).ok).toBe(false);
        expect(checkAuthorize({ ...fields, addressSig: address_sig, holder: held('retired') }).ok).toBe(false);
        expect(checkAuthorize({ ...fields, addressSig: address_sig, holder: { status: 'unbound' } }).ok).toBe(false);
        expect(checkAuthorize({ ...fields, addressSig: address_sig, holder: { ...userHeld, address: other.address } }).ok).toBe(false);
    });

    it('refuses a holder state it does not know, from an untyped caller', () => {
        const { address_sig } = authorizeSign(fields, key);
        const unknown = { ...userHeld, status: 'pending' } as unknown as BoundState;
        expect(checkAuthorize({ ...fields, addressSig: address_sig, holder: unknown })).toEqual({ ok: false, reason: 'holder_unresolved' });
    });

    it('carries each of the four operations, a passkey by its credential id, the phrase copy and a rotation by "-"', () => {
        const passkey = (operation: 'add_passkey' | 'remove_passkey') => authorizeText({ ...fields, operation, credentialId: 'AAEC' });
        expect(passkey('add_passkey')).toContain('\noperation: add_passkey\ncredential_id: AAEC\n');
        expect(passkey('remove_passkey')).toContain('\noperation: remove_passkey\ncredential_id: AAEC\n');
        expect(authorizeText(fields)).toContain('\noperation: phrase_copy\ncredential_id: -\n');
        expect(authorizeText({ ...fields, operation: 'wallet_rotate' })).toContain('\noperation: wallet_rotate\ncredential_id: -\n');
        expect(() => authorizeText({ ...fields, operation: 'wallet_rotate', credentialId: 'AAEC' })).toThrow(/wallet_rotate names no credential/);
    });

    it('checks a rotation’s signature as its own: one over the phrase copy’s text does not pass for it', () => {
        const rotate = { ...fields, operation: 'wallet_rotate' as const };
        const { address_sig } = authorizeSign(rotate, key);
        expect(checkAuthorize({ ...rotate, addressSig: address_sig, holder: userHeld })).toEqual({ ok: true });
        const phrase = authorizeSign(fields, key).address_sig;
        expect(checkAuthorize({ ...rotate, addressSig: phrase, holder: userHeld })).toEqual({ ok: false, reason: 'sig_invalid' });
    });

    it('opens with a header no record carries', () => {
        expect(authorizeText(fields).split('\n')[0]).toBe(AUTHORIZE_HEADER);
        expect(AUTHORIZE_HEADER.startsWith('oc-attest-key:')).toBe(false);
    });
});
