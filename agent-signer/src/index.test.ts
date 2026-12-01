import { describe, expect, it } from 'vitest';

import * as core from '@orangecheck/agent-core';
import { verifyAction, verifyDelegation, verifyRevocation } from '@orangecheck/agent-core';

import {
    actionAnchorDigest,
    createDelegation,
    createReplayGuard,
    DEFAULT_MAX_SKEW_MS,
    revocationAnchorDigest,
    revoke,
    signAsAgent,
    verifyAction as signerVerifyAction,
    verifyActionAsOfSignedAt,
} from './index.js';

// Fake BIP-322 signer/verifier: the signer just base64-encodes "sig:<address>:<hex(msg)>",
// and the verifier confirms the pattern. This is enough to exercise the envelope
// plumbing; real signatures need a wallet-adapter.
const fakeSign = (address: string) => async (msg: string) => {
    const payload = `sig:${address}:${msg}`;
    return Buffer.from(payload, 'utf8').toString('base64');
};
const fakeVerify = async (msg: string, sig: string, address: string) => {
    const expected = Buffer.from(`sig:${address}:${msg}`, 'utf8').toString('base64');
    return sig === expected;
};

const PRINCIPAL = 'bc1qprincipal000000000000000000000000000000';
const AGENT = 'bc1qagent0000000000000000000000000000000000';

describe('createDelegation', () => {
    it('produces a delegation envelope that verifies', async () => {
        const envelope = await createDelegation({
            principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            agentAddress: AGENT,
            scopes: ['lock:seal(recipient=bc1qalice000000000000000000000000000000000)'],
            ttlMs: 24 * 60 * 60 * 1000,
        });
        expect(envelope.kind).toBe('agent-delegation');
        expect(envelope.id).toMatch(/^[0-9a-f]{64}$/);
        expect(envelope.scopes).toHaveLength(1);

        const r = await verifyDelegation({ envelope, verifyBip322: fakeVerify, skipRevocationCheck: true });
        expect(r.ok).toBe(true);
    });

    it('rejects unregistered scopes by default (strict)', async () => {
        await expect(
            createDelegation({
                principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
                agentAddress: AGENT,
                scopes: ['made_up:scope'],
                ttlMs: 60_000,
            })
        ).rejects.toThrow();
    });

    it('throws when scopes is empty', async () => {
        await expect(
            createDelegation({
                principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
                agentAddress: AGENT,
                scopes: [],
            })
        ).rejects.toThrow(/at least one scope/);
    });

    it('normalizes nonce default and scope order', async () => {
        const env = await createDelegation({
            principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            agentAddress: AGENT,
            scopes: ['stamp:sign(mime=text/markdown)', 'lock:seal(recipient=bc1qalice000000000000000000000000000000000)'],
            ttlMs: 60_000,
        });
        expect(env.scopes[0]!.startsWith('lock:')).toBe(true);
        expect(/^[0-9a-f]{32}$/.test(env.nonce)).toBe(true);
    });
});

describe('signAsAgent', () => {
    it('produces an action that verifies against its delegation', async () => {
        const delegation = await createDelegation({
            principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            agentAddress: AGENT,
            scopes: ['lock:seal(recipient=bc1qalice000000000000000000000000000000000)'],
            ttlMs: 60 * 60 * 1000,
        });

        const content = new TextEncoder().encode('hello agent');
        const action = await signAsAgent({
            agent: { address: AGENT, signMessage: fakeSign(AGENT) },
            delegation,
            content,
            mime: 'text/plain',
            scopeExercised: 'lock:seal(recipient=bc1qalice000000000000000000000000000000000)',
        });
        expect(action.kind).toBe('agent-action');
        expect(action.delegation_id).toBe(delegation.id);

        const r = await verifyAction({
            skipRevocationCheck: true, // offline test — no relay to query
            action,
            delegation,
            verifyBip322: fakeVerify,
        });
        expect(r.ok).toBe(true);
    });

    it('rejects when signer address does not match delegation.agent', async () => {
        const delegation = await createDelegation({
            principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            agentAddress: AGENT,
            scopes: ['stamp:sign(mime=text/markdown)'],
            ttlMs: 60_000,
        });
        await expect(
            signAsAgent({
                agent: { address: 'bc1qotheragent', signMessage: fakeSign('bc1qotheragent') },
                delegation,
                content: new Uint8Array([1, 2, 3]),
                mime: 'text/plain',
                scopeExercised: 'stamp:sign(mime=text/markdown)',
            })
        ).rejects.toThrow(/delegation.agent/);
    });

    it('fails verification when exercised scope is not a sub-scope', async () => {
        const delegation = await createDelegation({
            principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            agentAddress: AGENT,
            scopes: ['stamp:sign(mime=text/markdown)'],
            ttlMs: 60 * 60 * 1000,
        });
        const action = await signAsAgent({
            agent: { address: AGENT, signMessage: fakeSign(AGENT) },
            delegation,
            content: new TextEncoder().encode('x'),
            mime: 'application/pdf',
            scopeExercised: 'stamp:sign(mime=application/pdf)',
        });
        const r = await verifyAction({ action, delegation, verifyBip322: fakeVerify, skipRevocationCheck: true });
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.code).toBe('E_SCOPE_DENIED');
    });
});

describe('revoke', () => {
    it('produces a revocation that verifies and applies to the delegation', async () => {
        const delegation = await createDelegation({
            principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            agentAddress: AGENT,
            scopes: ['lock:seal(recipient=bc1qalice000000000000000000000000000000000)'],
            ttlMs: 60 * 60 * 1000,
        });
        const rev = await revoke({
            signer: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            delegation,
            reason: 'key rotated',
        });
        const r = await verifyRevocation({ envelope: rev, delegation, verifyBip322: fakeVerify });
        expect(r.ok).toBe(true);
    });

    it('refuses a reason the spec refuses, before it asks for a signature', async () => {
        const delegation = await createDelegation({
            principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            agentAddress: AGENT,
            scopes: ['stamp:sign(mime=text/markdown)'],
            ttlMs: 60_000,
        });
        let asked = 0;
        const signer = {
            address: PRINCIPAL,
            signMessage: async (m: string) => {
                asked++;
                return fakeSign(PRINCIPAL)(m);
            },
        };
        for (const [reason, why] of [
            ['x'.repeat(129), /at most 128 bytes/],
            ['\u00e9'.repeat(128), /must be ASCII/],
            ['key lost\nsigned_at: 2020-01-01T00:00:00Z', /control character/],
            ['tab\there', /control character/],
        ] as const) {
            await expect(revoke({ signer, delegation, reason })).rejects.toThrow(why);
        }
        expect(asked).toBe(0);
        const rev = await revoke({ signer, delegation, reason: 'x'.repeat(128) });
        expect(rev.reason).toHaveLength(128);
        expect(asked).toBe(1);
    });

    it('rejects a revocation from a signer who is neither principal nor agent', async () => {
        const OTHER = 'bc1qother0000000000000000000000000000000000';
        const delegation = await createDelegation({
            principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            agentAddress: AGENT,
            scopes: ['stamp:sign(mime=text/markdown)'],
            ttlMs: 60_000,
        });
        await expect(
            revoke({ signer: { address: OTHER, signMessage: fakeSign(OTHER) }, delegation })
        ).rejects.toThrow(/not authorized/);
    });

    for (const revocationHolders of [undefined, ['principal'] as const, ['principal', 'agent'] as const]) {
        it(`lets the agent revoke whatever holders says (${JSON.stringify(revocationHolders)})`, async () => {
            const delegation = await createDelegation({
                principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
                agentAddress: AGENT,
                scopes: ['stamp:sign(mime=text/markdown)'],
                ttlMs: 60_000,
                ...(revocationHolders ? { revocationHolders: [...revocationHolders] } : {}),
            });
            const rev = await revoke({
                signer: { address: AGENT, signMessage: fakeSign(AGENT) },
                delegation,
                reason: 'self-revoke',
            });
            const r = await verifyRevocation({ envelope: rev, delegation, verifyBip322: fakeVerify });
            expect(r.ok).toBe(true);
        });
    }
});

describe('re-exported verifiers', () => {
    // An action dated before a revocation that is already in effect.
    const NOW = new Date('2026-10-21T12:00:00Z');
    const SCOPE = 'lock:seal(recipient=bc1qalice000000000000000000000000000000000)';
    async function revokedAndBackdated() {
        const delegation = await createDelegation({
            principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            agentAddress: AGENT,
            scopes: [SCOPE],
            issuedAt: new Date('2026-10-21T00:00:00Z'),
            expiresAt: new Date('2026-10-22T00:00:00Z'),
        });
        const revocation = await revoke({
            signer: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            delegation,
            signedAt: new Date('2026-10-21T11:50:00Z'),
        });
        const action = await signAsAgent({
            agent: { address: AGENT, signMessage: fakeSign(AGENT) },
            delegation,
            content: new TextEncoder().encode('hello agent'),
            mime: 'text/plain',
            scopeExercised: SCOPE,
            signedAt: new Date('2026-10-21T11:40:00Z'),
        });
        return { delegation, revocation, action };
    }

    it('verifyAction refuses it as of now', async () => {
        const { delegation, revocation, action } = await revokedAndBackdated();
        const live = await signerVerifyAction({
            action,
            delegation,
            revocations: [revocation],
            verifyBip322: fakeVerify,
            now: NOW,
            maxSkewMs: 60 * 60 * 1000,
        });
        expect(live).toMatchObject({ ok: false, code: 'E_REVOKED' });
        const fresh = await signerVerifyAction({
            action,
            delegation,
            revocations: [revocation],
            verifyBip322: fakeVerify,
            now: NOW,
        });
        expect(fresh.ok).toBe(false);
    });

    it('verifyActionAsOfSignedAt answers for the time it was signed', async () => {
        const { delegation, revocation, action } = await revokedAndBackdated();
        const audit = await verifyActionAsOfSignedAt({
            action,
            delegation,
            revocations: [revocation],
            verifyBip322: fakeVerify,
        });
        expect(audit).toMatchObject({ ok: true, asOf: { basis: 'signed_at' } });
    });

    it('createReplayGuard admits an action once while it is fresh', async () => {
        const { action } = await revokedAndBackdated();
        const guard = createReplayGuard(DEFAULT_MAX_SKEW_MS);
        const at = new Date('2026-10-21T11:41:00Z'); // a minute after it was signed
        expect(guard.firstUse(action, at)).toBe(true);
        expect(guard.firstUse(action, at)).toBe(false);
    });
});

// SPEC §8.3 step 12a: a verifier reads content-bound keys from the content, so the
// signer refuses content its own claim, or the grant, does not cover.
describe('signAsAgent and content-bound keys', () => {
    const GRANT = 'stamp:sign(content_hash_prefix=ab,max_bytes<=10,mime=text/plain)';
    const grant = () =>
        createDelegation({
            principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            agentAddress: AGENT,
            scopes: [GRANT],
            ttlMs: 60 * 60 * 1000,
        });
    const sign = async (content: { hash: string; length: number }, mime: string, scopeExercised = GRANT) =>
        signAsAgent({
            agent: { address: AGENT, signMessage: fakeSign(AGENT) },
            delegation: await grant(),
            content,
            mime,
            scopeExercised,
        });
    const AB = 'sha256:ab' + 'e'.repeat(62);

    it('signs content the claim and the grant cover, and it verifies', async () => {
        const delegation = await grant();
        const action = await signAsAgent({
            agent: { address: AGENT, signMessage: fakeSign(AGENT) },
            delegation,
            content: { hash: AB, length: 5 },
            mime: 'text/plain',
            scopeExercised: GRANT,
        });
        const r = await verifyAction({ action, delegation, verifyBip322: fakeVerify, skipRevocationCheck: true });
        expect(r.ok).toBe(true);
    });

    it('refuses oversize content, another mime, or a hash outside the prefix', async () => {
        await expect(sign({ hash: AB, length: 999999 }, 'text/plain')).rejects.toThrow(/outside/);
        await expect(sign({ hash: AB, length: 5 }, 'text/html')).rejects.toThrow(/outside/);
        await expect(sign({ hash: 'sha256:' + '9'.repeat(64), length: 5 }, 'text/plain')).rejects.toThrow(/outside/);
    });

    it('refuses content outside a narrower claim it makes', async () => {
        await expect(
            sign({ hash: AB, length: 8 }, 'text/plain', 'stamp:sign(content_hash_prefix=abe,max_bytes<=5,mime=text/plain)')
        ).rejects.toThrow(/outside/);
    });
});

describe('createDelegation is strict', () => {
    it('refuses scopeMode "permissive"', async () => {
        await expect(
            createDelegation({
                principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
                agentAddress: AGENT,
                scopes: ['acme:deploy(region=eu)'],
                ttlMs: 60_000,
                scopeMode: 'permissive' as never,
            })
        ).rejects.toThrow(/strict/);
    });
});

describe('re-exported anchor digests', () => {
    it('answer as agent-core does, for an action and a revocation', async () => {
        const SCOPE = 'lock:seal(recipient=bc1qalice000000000000000000000000000000000)';
        const delegation = await createDelegation({
            principal: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            agentAddress: AGENT,
            scopes: [SCOPE],
            ttlMs: 60 * 60 * 1000,
        });
        const action = await signAsAgent({
            agent: { address: AGENT, signMessage: fakeSign(AGENT) },
            delegation,
            content: new TextEncoder().encode('anchor me'),
            mime: 'text/plain',
            scopeExercised: SCOPE,
        });
        const rev = await revoke({
            signer: { address: PRINCIPAL, signMessage: fakeSign(PRINCIPAL) },
            delegation,
            reason: 'key rotated',
        });
        const a = actionAnchorDigest(action);
        const r = revocationAnchorDigest(rev);
        expect(a).toMatch(/^[0-9a-f]{64}$/);
        expect(r).toMatch(/^[0-9a-f]{64}$/);
        expect(a).toBe(core.actionAnchorDigest(action));
        expect(r).toBe(core.revocationAnchorDigest(rev));
        // Each digest covers its own envelope's signature.
        expect(actionAnchorDigest({ ...action, sig: { ...action.sig, value: rev.sig.value } })).not.toBe(a);
    });
});
