import { describe, expect, it } from 'vitest';

import { authorizeText } from '../src/authorize';
import { deriveIdentity } from '../src/derive';

const DID = 'did:oc:0123456789abcdef0123456789abcdef';
const ADDRESS = deriveIdentity(new Uint8Array(32).fill(1)).address;
const NONCE = '0f'.repeat(32);
const CRED = 'hUQZxs9EaalhNhYmMDg49A';

describe('the authorization text', () => {
    it('names the new passkey for add_passkey', () => {
        expect(authorizeText({ didOc: DID, address: ADDRESS, operation: 'add_passkey', credentialId: CRED, nonce: NONCE })).toBe(
            'oc-keys:authorize:v1\n' +
                `did_oc: ${DID}\n` +
                `address: ${ADDRESS}\n` +
                'operation: add_passkey\n' +
                `credential_id: ${CRED}\n` +
                `nonce: ${NONCE}\n` +
                'audience: ochk.io\n'
        );
    });

    it('names no credential for phrase_copy', () => {
        expect(authorizeText({ didOc: DID, address: ADDRESS, operation: 'phrase_copy', nonce: NONCE })).toBe(
            'oc-keys:authorize:v1\n' +
                `did_oc: ${DID}\n` +
                `address: ${ADDRESS}\n` +
                'operation: phrase_copy\n' +
                'credential_id: -\n' +
                `nonce: ${NONCE}\n` +
                'audience: ochk.io\n'
        );
    });

    it('refuses fields that would make another text', () => {
        const ok = { didOc: DID, address: ADDRESS, operation: 'add_passkey' as const, credentialId: CRED, nonce: NONCE };
        const bad: Record<string, unknown>[] = [
            { didOc: 'did:oc:0123' },
            { address: 'bc1pexample' },
            { nonce: NONCE.toUpperCase() },
            { nonce: NONCE.slice(2) },
            { credentialId: undefined },
            { credentialId: '' },
            { credentialId: CRED + '=' },
            { credentialId: '-' },
            { operation: 'remove_passkey' },
        ];
        for (const b of bad) expect(() => authorizeText({ ...ok, ...b } as never)).toThrow(TypeError);
        const phraseWithCredential = { didOc: DID, address: ADDRESS, operation: 'phrase_copy' as const, credentialId: CRED, nonce: NONCE };
        expect(() => authorizeText(phraseWithCredential)).toThrow('phrase_copy names no credential');
    });
});
