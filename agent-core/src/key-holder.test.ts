// The optional key-holder check (SPEC §8.1 step 5a, §8.2 step 8a, SUB-DELEGATION.md §2.2 step 3c, FEDERATION.md §3.3 step 9).
import { describe, expect, it } from 'vitest';

import { AGENT, NOW, PRINCIPAL, SUBAGENT, action, delegation, federation, revocation, subdelegation } from './envelopes.test-helper.js';
import { verifyFederationDelegation } from './federation.js';
import type { KeyHolderVerdict } from './types.js';
import { verifyAction, verifyActionAsOfSignedAt, verifyDelegation, verifySubdelegation } from './verify.js';

const opts = { skipSignatureVerification: true } as const;

/** A judge that answers from `by` per address (accepting any other) and records every call. */
function judge(by: Record<string, KeyHolderVerdict | Error> = {}) {
    const calls: [string, object][] = [];
    const keyHolder = async (address: string, evidence: object): Promise<KeyHolderVerdict> => {
        calls.push([address, evidence]);
        const v = by[address] ?? { accept: true, reason: 'unbound' };
        if (v instanceof Error) throw v;
        return v;
    };
    return { calls, keyHolder };
}

const HELD: KeyHolderVerdict = { accept: false, reason: 'orangecheck_held' };
const UNREAD: KeyHolderVerdict = { accept: false, reason: 'unread' };

describe('verifyDelegation: key holder (step 5a)', () => {
    const base = { envelope: delegation(), skipRevocationCheck: true, now: NOW, ...opts };

    it('says unchecked without a judge', async () => {
        expect(await verifyDelegation(base)).toMatchObject({ ok: true, keyHolder: { status: 'unchecked' } });
    });

    it("judges the principal with no evidence, and refuses with E_KEY_HOLDER_REFUSED", async () => {
        const j = judge({ [PRINCIPAL]: HELD });
        expect(await verifyDelegation({ ...base, keyHolder: j.keyHolder })).toMatchObject({ ok: false, code: 'E_KEY_HOLDER_REFUSED' });
        expect(j.calls).toEqual([[PRINCIPAL, {}]]);
    });

    it('takes unread and a judge that throws as unread, never refused', async () => {
        for (const v of [UNREAD, new Error('relays down')]) {
            const r = await verifyDelegation({ ...base, keyHolder: judge({ [PRINCIPAL]: v }).keyHolder });
            expect(r).toMatchObject({ ok: true, keyHolder: { status: 'unread' } });
        }
    });

    it('throws a TypeError for a keyHolder that is not a function, before any check', async () => {
        for (const keyHolder of ['yes', 1, null]) {
            await expect(verifyDelegation({ ...base, keyHolder: keyHolder as never })).rejects.toThrow(TypeError);
            await expect(verifyDelegation({ ...base, now: 'never' as never, keyHolder: keyHolder as never })).rejects.toThrow(TypeError);
        }
    });

    it('never judges a revocation: one by a held key still revokes', async () => {
        const d = delegation();
        const j = judge({ [PRINCIPAL]: { accept: true, reason: 'ambiguous_window' } });
        const r = await verifyDelegation({ envelope: d, revocations: [revocation(d.id)], now: NOW, ...opts, keyHolder: j.keyHolder });
        expect(r).toMatchObject({ ok: false, code: 'E_REVOKED' });
        expect(j.calls).toEqual([[PRINCIPAL, {}]]);
    });
});

describe('verifyAction: every link and the action (steps 5a, 3c, 8a)', () => {
    const root = delegation();
    const sub = subdelegation(root);
    const base = { action: action(sub.id, SUBAGENT), delegation: root, subdelegationChain: [sub], skipRevocationCheck: true, now: NOW, ...opts };

    it('judges the root principal, each link principal and the agent, the action with no anchor given none', async () => {
        const j = judge({ [SUBAGENT]: { accept: true, reason: 'user_born' } });
        expect(await verifyAction({ ...base, keyHolder: j.keyHolder })).toMatchObject({
            ok: true,
            keyHolder: { status: 'accepted', reason: 'user_born' },
        });
        expect(j.calls).toEqual([
            [PRINCIPAL, {}],
            [AGENT, {}],
            [SUBAGENT, {}],
        ]);
    });

    it('refuses on a link whose principal is refused, and judges nothing after it', async () => {
        const j = judge({ [AGENT]: HELD });
        expect(await verifyAction({ ...base, keyHolder: j.keyHolder })).toMatchObject({ ok: false, code: 'E_KEY_HOLDER_REFUSED' });
        expect(j.calls.map(([a]) => a)).toEqual([PRINCIPAL, AGENT]);
    });

    it('is unread when any link is unread, though the action is accepted', async () => {
        expect(await verifyAction({ ...base, keyHolder: judge({ [AGENT]: UNREAD }).keyHolder })).toMatchObject({
            ok: true,
            keyHolder: { status: 'unread' },
        });
    });

    it('says unchecked without a judge', async () => {
        expect(await verifyAction(base)).toMatchObject({ ok: true, keyHolder: { status: 'unchecked' } });
    });

    it('judges a lone sub-delegation link with no evidence', async () => {
        const j = judge({ [AGENT]: HELD });
        expect(await verifySubdelegation({ envelope: sub, parent: root, now: NOW, ...opts, keyHolder: j.keyHolder })).toMatchObject({
            ok: false,
            code: 'E_KEY_HOLDER_REFUSED',
        });
        expect(j.calls).toEqual([[AGENT, {}]]);
    });

    it('throws a TypeError for a keyHolder that is not a function, in the action forms and a lone link, before any check', async () => {
        for (const keyHolder of ['yes', 1, null]) {
            const bad = keyHolder as never;
            await expect(verifyAction({ ...base, now: 'never' as never, keyHolder: bad })).rejects.toThrow(TypeError);
            await expect(verifyActionAsOfSignedAt({ ...base, action: 'no action' as never, keyHolder: bad })).rejects.toThrow(TypeError);
            await expect(verifySubdelegation({ envelope: sub, parent: root, now: 'never' as never, ...opts, keyHolder: bad })).rejects.toThrow(TypeError);
        }
    });
});

describe('verifyFederationDelegation: step 9', () => {
    const { del, rev } = federation();
    const guardians = del.sig.signatures.map((s) => s.guardian_address);
    const base = { envelope: del, skipTemporalCheck: true, ...opts };

    it('judges each guardian once with no evidence, and never a revocation', async () => {
        const j = judge();
        const r = await verifyFederationDelegation({ ...base, revocations: [rev], keyHolder: j.keyHolder });
        expect(r).toMatchObject({ ok: false, code: 'E_REVOKED' });
        expect(j.calls).toEqual(guardians.map((g) => [g, {}]));
    });

    it('says unchecked without a judge, and accepted with the threshold met', async () => {
        expect(await verifyFederationDelegation({ ...base, skipRevocationCheck: true })).toMatchObject({ ok: true, keyHolder: { status: 'unchecked' } });
        expect(await verifyFederationDelegation({ ...base, skipRevocationCheck: true, keyHolder: judge().keyHolder })).toMatchObject({
            ok: true,
            keyHolder: { status: 'accepted' },
        });
    });

    it('throws a TypeError for a keyHolder that is not a function, before any check', async () => {
        for (const keyHolder of ['yes', 1, null]) {
            await expect(verifyFederationDelegation({ ...base, skipRevocationCheck: true, keyHolder: keyHolder as never })).rejects.toThrow(TypeError);
            await expect(
                verifyFederationDelegation({ ...base, envelope: { ...base.envelope, id: '0'.repeat(64) }, skipRevocationCheck: true, keyHolder: keyHolder as never })
            ).rejects.toThrow(TypeError);
        }
    });
});
