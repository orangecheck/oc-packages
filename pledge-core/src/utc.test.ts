// SPEC §0: every time names a real UTC second, each impossible one refused by
// name. sdk-py's tests/pledge/test_utc.py holds the same cases and reasons.
import { describe, expect, it } from 'vitest';

import { readAbandonmentInput, readOutcomeInput, validatePledgeInput } from './canonical.js';
import { validateResolutionQuery } from './resolution.js';
import type { AbandonmentCanonicalInput, OutcomeCanonicalInput, PledgeCanonicalInput } from './types.js';
import { unrealTime } from './utc.js';

const UNREAL: Array<[string, string]> = [
    ['2026-02-30T00:00:00Z', '2026-02 has no day 30'],
    ['2026-02-29T00:00:00Z', '2026-02 has no day 29'],
    ['1900-02-29T00:00:00Z', '1900-02 has no day 29'],
    ['2026-04-31T00:00:00Z', '2026-04 has no day 31'],
    ['2026-01-00T00:00:00Z', '2026-01 has no day 00'],
    ['2026-13-01T00:00:00Z', 'month 13 does not exist'],
    ['2026-00-01T00:00:00Z', 'month 00 does not exist'],
    ['2026-01-01T24:00:00Z', 'hour 24 does not exist'],
    ['2026-01-01T23:60:00Z', 'minute 60 does not exist'],
    ['2026-06-30T23:59:60Z', 'second 60 is refused: this spec has no leap second'],
];
const REAL = [
    '2028-02-29T12:00:00Z',
    '2000-02-29T00:00:00Z',
    '2026-12-31T23:59:59Z',
    '2026-01-01T00:00:00Z',
    '0000-01-01T00:00:00Z',
];

describe('unrealTime (SPEC §0)', () => {
    it.each(UNREAL)('%s is refused: %s', (iso, why) => {
        expect(unrealTime(iso)).toBe(why);
    });

    it.each(REAL)('%s is a real UTC second', (iso) => {
        expect(unrealTime(iso)).toBeNull();
    });
});

const pledge = {
    swearer: 'bc1qcarol000000000000000000000000000000000',
    proposition: 'I will ship it.',
    resolution: { mechanism: 'chain_state', query: 'block(900000).exists' },
    resolves_at: { time: '2026-06-01T00:00:00Z' },
    expires_at: '2026-06-15T00:00:00Z',
    bond: { attestation_id: '3'.repeat(64), min_sats: 1, min_days: 1 },
    counterparty: null,
    dispute: { mechanism: null, params: null },
    remediation: 'breach_recorded',
    sworn_at: '2026-04-20T09:00:00Z',
    nonce: 'fedcba9876543210fedcba9876543210',
} as unknown as PledgeCanonicalInput;

const outcome = {
    pledge_id: 'a'.repeat(64),
    outcome: 'kept',
    resolved_at: '2026-06-02T00:00:00Z',
    resolved_by: 'deterministic',
    evidence: { mechanism: 'chain_state', result: 'true', witness: 'w' },
    dispute_window_ends_at: '2026-06-09T00:00:00Z',
} as unknown as OutcomeCanonicalInput;

const reason = (v: { ok: boolean; reason?: string }) => (v.ok ? null : v.reason);

describe('each time field is refused when it names no real UTC second', () => {
    it('in a pledge', () => {
        expect(validatePledgeInput(pledge).ok).toBe(true);
        expect(reason(validatePledgeInput({ ...pledge, sworn_at: '2026-02-30T09:00:00Z' }))).toBe(
            'sworn_at is not a real UTC time: 2026-02 has no day 30 (SPEC §0)',
        );
        expect(reason(validatePledgeInput({ ...pledge, expires_at: '2026-06-15T24:00:00Z' }))).toBe(
            'expires_at is not a real UTC time: hour 24 does not exist (SPEC §0)',
        );
        expect(
            reason(validatePledgeInput({ ...pledge, resolves_at: { time: '2026-13-01T00:00:00Z' } })),
        ).toBe('resolves_at.time is not a real UTC time: month 13 does not exist (SPEC §0)');
    });

    it('in an outcome and an abandonment', () => {
        expect(readOutcomeInput(outcome).ok).toBe(true);
        expect(reason(readOutcomeInput({ ...outcome, resolved_at: '2026-06-31T00:00:00Z' }))).toBe(
            'resolved_at is not a real UTC time: 2026-06 has no day 31 (SPEC §0)',
        );
        expect(
            reason(readOutcomeInput({ ...outcome, dispute_window_ends_at: '2026-06-09T00:00:60Z' })),
        ).toBe(
            'dispute_window_ends_at is not a real UTC time: second 60 is refused: this spec has no leap second (SPEC §0)',
        );
        const abandonment = {
            pledge_id: 'a'.repeat(64),
            abandoned_at: '2026-05-01T00:60:00Z',
            reason: 'r',
        } as AbandonmentCanonicalInput;
        expect(reason(readAbandonmentInput(abandonment))).toBe(
            'abandoned_at is not a real UTC time: minute 60 does not exist (SPEC §0)',
        );
    });

    it('in a nostr_event_exists query', () => {
        const q = (t: string) => `kind=1 author=${'b'.repeat(64)} created_at_before=${t}`;
        expect(validateResolutionQuery('nostr_event_exists', q('2026-06-01T00:00:00Z')).ok).toBe(true);
        expect(validateResolutionQuery('nostr_event_exists', q('2026-02-30T00:00:00Z'))).toMatchObject({
            ok: false,
            code: 'E_RESOLUTION_NONDETERMINISTIC',
            reason: 'created_at_before is not a real UTC time: 2026-02 has no day 30 (§0)',
        });
    });

    it('expires_at may equal resolves_at, never precede it', () => {
        const at = (expires_at: string) => validatePledgeInput({ ...pledge, expires_at });
        expect(at('2026-06-01T00:00:00Z').ok).toBe(true);
        expect(reason(at('2026-05-31T23:59:59Z'))).toBe(
            'expires_at (2026-05-31T23:59:59Z) is before resolves_at (2026-06-01T00:00:00Z)',
        );
    });
});
