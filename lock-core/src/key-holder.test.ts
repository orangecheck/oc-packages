// The optional sender key-holder check (SPEC §4.3 step 2, OC Lock 2.7.0).
import { describe, expect, it } from 'vitest';

import { generateX25519KeyPair, hexEncode } from '@orangecheck/lock-crypto';

import { seal, unseal } from './seal.js';
import type { KeyHolderVerdict } from './types.js';

async function sealed() {
    const kp = generateX25519KeyPair();
    const env = await seal({
        payload: new TextEncoder().encode('hi'),
        sender: { address: 'bc1qalice', signMessage: async () => 'c2ln' },
        recipients: [{ address: 'bc1qbob', device_id: 'bob-dev', device_pk: hexEncode(kp.public) }],
    });
    return { env, device: { device_id: 'bob-dev', secretKey: kp.secret } };
}

const judge = (v: KeyHolderVerdict | Error) => {
    const calls: [string, object][] = [];
    const keyHolder = async (address: string, evidence: object) => {
        calls.push([address, evidence]);
        if (v instanceof Error) throw v;
        return v;
    };
    return { calls, keyHolder };
};

describe('unseal: the sender key holder', () => {
    it('authenticates an accepted sender, judged once with no evidence', async () => {
        const { env, device } = await sealed();
        const j = judge({ accept: true, reason: 'unbound' });
        const out = await unseal({ envelope: env, device, verifyBip322: async () => true, keyHolder: j.keyHolder });
        expect(out).toMatchObject({ authenticated: true, keyHolder: { status: 'accepted', reason: 'unbound' } });
        expect(j.calls).toEqual([['bc1qalice', {}]]);
    });

    it('opens a refused, an unread and a throwing judge, never authenticated', async () => {
        for (const [v, status] of [
            [{ accept: false, reason: 'orangecheck_held' }, 'refused'],
            [{ accept: false, reason: 'unread' }, 'unread'],
            [new Error('relays down'), 'unread'],
        ] as const) {
            const { env, device } = await sealed();
            const out = await unseal({ envelope: env, device, verifyBip322: async () => true, keyHolder: judge(v).keyHolder });
            expect(new TextDecoder().decode(out.payload)).toBe('hi');
            expect(out).toMatchObject({ authenticated: false, keyHolder: { status } });
        }
    });

    it('judges nothing when the signature is not verified, or the envelope is not addressed to the device', async () => {
        const { env, device } = await sealed();
        const j = judge({ accept: false, reason: 'orangecheck_held' });
        const out = await unseal({ envelope: env, device, skipSenderVerification: true, keyHolder: j.keyHolder });
        expect(out).toMatchObject({ authenticated: false, keyHolder: { status: 'unchecked' } });
        await expect(
            unseal({ envelope: env, device: { ...device, device_id: 'other' }, verifyBip322: async () => true, keyHolder: j.keyHolder })
        ).rejects.toMatchObject({ code: 'E_NOT_ADDRESSED' });
        expect(j.calls).toEqual([]);
    });

    it('says unchecked without a judge, and refuses a keyHolder that is not a function', async () => {
        const { env, device } = await sealed();
        expect(await unseal({ envelope: env, device, verifyBip322: async () => true })).toMatchObject({
            authenticated: true,
            keyHolder: { status: 'unchecked' },
        });
        for (const keyHolder of ['yes', 1, null]) {
            await expect(unseal({ envelope: env, device, verifyBip322: async () => true, keyHolder: keyHolder as never })).rejects.toThrow(TypeError);
            // Before any check: an envelope of another version is refused only after it.
            await expect(unseal({ envelope: { ...env, v: 99 } as never, device, verifyBip322: async () => true, keyHolder: keyHolder as never })).rejects.toThrow(TypeError);
        }
    });
});
