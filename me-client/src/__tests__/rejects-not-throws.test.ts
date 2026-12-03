import { afterEach, describe, expect, it, vi } from 'vitest';

import { connectClaimLink, connectDelete, connectProvision } from '../connect';
import { signInWithOcOutcome } from '../popup';
import { revokeToken, spendOnce } from '../tokens';

/**
 * Each returns a promise, so a mistake in the call rejects it: code that only
 * calls .catch() must see the mistake too, and nothing is sent.
 */
const MISTAKES: Array<[string, () => Promise<unknown>]> = [
    ['connectProvision', () => connectProvision({ apiKey: '', userId: 'u' })],
    ['connectClaimLink', () => connectClaimLink({ apiKey: '', userId: 'u' })],
    ['connectDelete', () => connectDelete({ apiKey: '', userId: 'u' })],
    ['spendOnce', () => spendOnce('', 1, { add: () => true })],
    ['revokeToken', () => revokeToken('a.b.c', { timeoutMs: 0 })],
    ['signInWithOcOutcome', () => signInWithOcOutcome({ popupOrign: 'https://me.ochk.io' } as never)],
];

describe('a mistake in the call rejects the promise, never throws', () => {
    afterEach(() => vi.unstubAllGlobals());
    for (const [name, call] of MISTAKES) {
        it(name, async () => {
            const fetch = vi.fn(() => Promise.reject(new Error('offline')));
            vi.stubGlobal('fetch', fetch);
            let pending: Promise<unknown> | undefined;
            expect(() => {
                pending = call();
            }).not.toThrow();
            expect(pending).toBeInstanceOf(Promise);
            const seen = await pending!.then(
                () => null,
                (e: unknown) => e
            );
            expect(seen).toBeInstanceOf(TypeError);
            expect(String((seen as Error).message)).toMatch(/^@orangecheck\/me-client: /);
            expect(fetch).not.toHaveBeenCalled();
        });
    }
});
