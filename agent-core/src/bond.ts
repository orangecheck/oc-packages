// SPEC §8.4, steps 13 to 15: a delegation's declared bond, held to the caller's
// policy and to its attestation as resolved now. Optional, and separate from
// verifyDelegation: run it on a delegation that verifies, the root of a chain.

import { isHex64, isPlainObject, isText, shown } from './guards.js';
import type { AgentErrorCode, DelegationEnvelope } from './types.js';

/** What the caller requires of a bond. */
export interface BondPolicy {
    /** Step 14: `D.bond.sats` must be at least this. */
    min_sats: number;
    /** Step 15c: the attestation's `days_unspent` now must be at least this. No delegation declares days. */
    min_days?: number;
}

/** `D.bond.attestation_id` resolved now, as `@orangecheck/sdk` `verify` resolves it against chain state. */
export interface ResolvedBondAttestation {
    attestation_id: string;
    /** The address the attestation is signed by. */
    address: string;
    sats_bonded: number;
    days_unspent: number;
}

export interface VerifyBondInput {
    delegation: DelegationEnvelope;
    policy: BondPolicy;
    /** null when the attestation does not resolve. */
    attestation: ResolvedBondAttestation | null;
    /**
     * Optional (step 15b): whether `wallet`, the attestation's address, is
     * linked to `principal` now, under OC Attest KEY-HOLDER.md §8.1. Return true
     * only for an accept verdict, such as `@orangecheck/keys`
     * `judgeWalletLink(...)`'s; anything short of accept, a read short of the
     * floor included, is false, and so is a hook that throws. Without it, an
     * attestation at any address other than the principal's is refused.
     */
    linkedNow?: (wallet: string, principal: string) => Promise<boolean> | boolean;
}

export type VerifyBondResult =
    | {
          ok: true;
          /** The attestation's address: the principal's, or a wallet linked to it now. */
          address: string;
          by: 'principal' | 'linked_wallet';
          sats_bonded: number;
          days_unspent: number;
      }
    | {
          ok: false;
          code: Extract<AgentErrorCode, 'E_MALFORMED' | 'E_NO_BOND' | 'E_BOND_UNMET' | 'E_BOND_UNVERIFIED'>;
          message: string;
      };

const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

const fail = (code: Extract<VerifyBondResult, { ok: false }>['code'], message: string): VerifyBondResult => ({
    ok: false,
    code,
    message,
});

/**
 * Whether the delegation's bond meets `policy` and is still staked now:
 * E_NO_BOND (step 13), E_BOND_UNMET (step 14), else E_BOND_UNVERIFIED unless
 * the attestation resolves to `D.bond.attestation_id` (15a), is the
 * principal's or a wallet `linkedNow` says is linked to it (15b), and still
 * bonds at least `D.bond.sats`, and `policy.min_days` days when given (15c).
 * A `min_sats` or `min_days` that is not a non-negative integer cannot be shown
 * to be met. Answers a result, never throws.
 */
export async function verifyBond(input: VerifyBondInput): Promise<VerifyBondResult> {
    const given = (isPlainObject(input) ? input : {}) as Partial<VerifyBondInput>;
    const { delegation: d, policy, attestation: a, linkedNow } = given;
    if (!isPlainObject(d) || !isPlainObject(d.principal) || !isText(d.principal.address)) {
        return fail('E_MALFORMED', 'delegation.principal.address is missing');
    }
    const principal = d.principal.address;
    const minSats = isPlainObject(policy) ? policy.min_sats : undefined;
    if (!isPlainObject(policy) || !isCount(minSats)) {
        return fail('E_BOND_UNMET', `policy.min_sats (${shown(minSats)}) is not a non-negative integer`);
    }
    if (policy.min_days !== undefined && !isCount(policy.min_days)) {
        return fail('E_BOND_UNVERIFIED', `policy.min_days (${shown(policy.min_days)}) is not a non-negative integer`);
    }

    const bond = d.bond as unknown;
    if (bond === null || bond === undefined) {
        return fail('E_NO_BOND', 'the policy requires a bond and the delegation has none');
    }
    if (!isPlainObject(bond) || !isCount(bond.sats) || !isHex64(bond.attestation_id)) {
        return fail('E_MALFORMED', 'delegation.bond needs sats as a non-negative integer and a 64-hex attestation_id');
    }
    if (bond.sats < policy.min_sats) {
        return fail('E_BOND_UNMET', `bond.sats ${bond.sats} is below the policy's ${policy.min_sats}`);
    }

    if (!isPlainObject(a)) return fail('E_BOND_UNVERIFIED', `attestation ${bond.attestation_id} does not resolve`);
    if (a.attestation_id !== bond.attestation_id) {
        return fail(
            'E_BOND_UNVERIFIED',
            `the resolved attestation is ${shown(a.attestation_id)}, not ${bond.attestation_id}`
        );
    }
    if (!isText(a.address) || !isCount(a.sats_bonded) || !isCount(a.days_unspent)) {
        return fail(
            'E_BOND_UNVERIFIED',
            'the resolved attestation needs an address, and sats_bonded and days_unspent as non-negative integers'
        );
    }
    const linked = a.address !== principal && linkedNow !== undefined && (await isLinked(linkedNow, a.address, principal));
    if (a.address !== principal && !linked) {
        return fail(
            'E_BOND_UNVERIFIED',
            `attestation address ${shown(a.address)} is not principal.address ${shown(principal)}${
                linkedNow === undefined ? '' : ', and is not a wallet linked to it now'
            }`
        );
    }
    if (a.sats_bonded < bond.sats) {
        return fail(
            'E_BOND_UNVERIFIED',
            `the attestation bonds ${a.sats_bonded} sats now, below the declared ${bond.sats}`
        );
    }
    if (policy.min_days !== undefined && a.days_unspent < policy.min_days) {
        return fail(
            'E_BOND_UNVERIFIED',
            `the attestation's days_unspent ${a.days_unspent} is below the policy's ${policy.min_days}`
        );
    }
    return {
        ok: true,
        address: a.address,
        by: a.address === principal ? 'principal' : 'linked_wallet',
        sats_bonded: a.sats_bonded,
        days_unspent: a.days_unspent,
    };
}

async function isLinked(
    linkedNow: NonNullable<VerifyBondInput['linkedNow']>,
    wallet: string,
    principal: string
): Promise<boolean> {
    try {
        return (await linkedNow(wallet, principal)) === true;
    } catch {
        return false;
    }
}
