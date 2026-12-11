import { describe, expect, it } from 'vitest';

import { verifyBond } from './bond.js';
import type { ResolvedBondAttestation, VerifyBondInput } from './bond.js';
import type { DelegationEnvelope } from './types.js';

const PRINCIPAL = 'bc1qprincipal000000000000000000000000000000';
const WALLET = 'bc1qwallet000000000000000000000000000000000';
const ATT_ID = '2'.repeat(64);

const delegation = (bond: unknown = { sats: 500_000, attestation_id: ATT_ID }) =>
    ({ principal: { address: PRINCIPAL, alg: 'bip322' }, bond }) as unknown as DelegationEnvelope;

const resolved = (over: Partial<ResolvedBondAttestation> = {}): ResolvedBondAttestation => ({
    attestation_id: ATT_ID,
    address: PRINCIPAL,
    sats_bonded: 600_000,
    days_unspent: 200,
    ...over,
});

const input = (over: Partial<VerifyBondInput> = {}): VerifyBondInput => ({
    delegation: delegation(),
    policy: { min_sats: 100_000 },
    attestation: resolved(),
    ...over,
});

describe('verifyBond (SPEC §8.4)', () => {
    it("accepts the principal's own attestation that still bonds the declared sats", async () => {
        expect(await verifyBond(input())).toEqual({
            ok: true,
            address: PRINCIPAL,
            by: 'principal',
            sats_bonded: 600_000,
            days_unspent: 200,
        });
    });

    it('step 13: no bond is E_NO_BOND', async () => {
        expect(await verifyBond(input({ delegation: delegation(null) }))).toMatchObject({ ok: false, code: 'E_NO_BOND' });
    });

    it('step 14: declared sats below the policy is E_BOND_UNMET, and equal to it passes', async () => {
        expect(await verifyBond(input({ policy: { min_sats: 500_001 } }))).toMatchObject({ ok: false, code: 'E_BOND_UNMET' });
        expect(await verifyBond(input({ policy: { min_sats: 500_000 } }))).toMatchObject({ ok: true });
    });

    it('step 15a: an attestation that does not resolve, or resolves to another id, is E_BOND_UNVERIFIED', async () => {
        expect(await verifyBond(input({ attestation: null }))).toMatchObject({ ok: false, code: 'E_BOND_UNVERIFIED' });
        expect(await verifyBond(input({ attestation: resolved({ attestation_id: '3'.repeat(64) }) }))).toMatchObject({
            ok: false,
            code: 'E_BOND_UNVERIFIED',
        });
    });

    it("step 15c: fewer sats now than declared is E_BOND_UNVERIFIED, even above the policy's floor", async () => {
        expect(await verifyBond(input({ attestation: resolved({ sats_bonded: 499_999 }) }))).toMatchObject({
            ok: false,
            code: 'E_BOND_UNVERIFIED',
        });
        expect(await verifyBond(input({ attestation: resolved({ sats_bonded: 500_000 }) }))).toMatchObject({ ok: true });
    });

    it('step 15c: days below the policy is E_BOND_UNVERIFIED; with no min_days, days are not held to anything', async () => {
        const young = resolved({ days_unspent: 29 });
        expect(await verifyBond(input({ policy: { min_sats: 1, min_days: 30 }, attestation: young }))).toMatchObject({
            ok: false,
            code: 'E_BOND_UNVERIFIED',
        });
        expect(await verifyBond(input({ policy: { min_sats: 1, min_days: 29 }, attestation: young }))).toMatchObject({ ok: true });
        expect(await verifyBond(input({ attestation: resolved({ days_unspent: 0 }) }))).toMatchObject({ ok: true });
    });

    it('a policy or a resolved attestation that is not counts cannot be shown to be met', async () => {
        for (const min_sats of [Number.NaN, -1, 1.5, '1' as unknown as number]) {
            expect(await verifyBond(input({ policy: { min_sats } }))).toMatchObject({ ok: false, code: 'E_BOND_UNMET' });
        }
        expect(await verifyBond(input({ policy: { min_sats: 1, min_days: Number.NaN } }))).toMatchObject({
            ok: false,
            code: 'E_BOND_UNVERIFIED',
        });
        for (const bad of [{ sats_bonded: Number.NaN }, { days_unspent: -1 }, { address: '' }]) {
            expect(await verifyBond(input({ attestation: resolved(bad) }))).toMatchObject({ ok: false, code: 'E_BOND_UNVERIFIED' });
        }
        expect(await verifyBond(input({ delegation: delegation({ sats: 1, attestation_id: 'none' }) }))).toMatchObject({
            ok: false,
            code: 'E_MALFORMED',
        });
        expect(await verifyBond(undefined as unknown as VerifyBondInput)).toMatchObject({ ok: false, code: 'E_MALFORMED' });
    });
});

describe('verifyBond: a wallet linked to the principal (SPEC §8.4 step 15b)', () => {
    const atWallet = input({ attestation: resolved({ address: WALLET }) });

    it('without linkedNow, an attestation at another address is E_BOND_UNVERIFIED', async () => {
        expect(await verifyBond(atWallet)).toMatchObject({ ok: false, code: 'E_BOND_UNVERIFIED' });
    });

    it('linkedNow true carries the bond, asked as (wallet, principal), and 15c still applies', async () => {
        const calls: [string, string][] = [];
        const linkedNow = (wallet: string, principal: string) => (calls.push([wallet, principal]), true);
        expect(await verifyBond({ ...atWallet, linkedNow })).toEqual({
            ok: true,
            address: WALLET,
            by: 'linked_wallet',
            sats_bonded: 600_000,
            days_unspent: 200,
        });
        expect(calls).toEqual([[WALLET, PRINCIPAL]]);
        const spent = { ...atWallet, attestation: resolved({ address: WALLET, sats_bonded: 0 }), linkedNow };
        expect(await verifyBond(spent)).toMatchObject({ ok: false, code: 'E_BOND_UNVERIFIED' });
    });

    it('anything but true is no link, and a hook that throws is no link', async () => {
        const answers: unknown[] = [false, { accept: true }, 'linked', 1, Promise.resolve(false)];
        for (const answer of answers) {
            const linkedNow = (() => answer) as unknown as VerifyBondInput['linkedNow'];
            expect(await verifyBond({ ...atWallet, linkedNow })).toMatchObject({ ok: false, code: 'E_BOND_UNVERIFIED' });
        }
        const throws = async (): Promise<boolean> => {
            throw new Error('relay read failed');
        };
        expect(await verifyBond({ ...atWallet, linkedNow: throws })).toMatchObject({ ok: false, code: 'E_BOND_UNVERIFIED' });
        expect(await verifyBond({ ...atWallet, linkedNow: async () => true })).toMatchObject({ ok: true });
    });

    it("linkedNow is not asked when the attestation is the principal's own", async () => {
        let asked = 0;
        expect(await verifyBond(input({ linkedNow: () => (asked++, false) }))).toMatchObject({ ok: true, by: 'principal' });
        expect(asked).toBe(0);
    });
});
