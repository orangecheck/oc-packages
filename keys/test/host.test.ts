import { mempoolHeaderSource } from '@orangecheck/stamp-ots';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HEADER_READ_MS, hostKeyHolder } from '../src/host';
import { relayJudge } from '../src/read';
import type { KeyHolderRuleLine } from '../src/rule';

vi.mock('../src/read', () => ({ relayJudge: vi.fn() }));
const made = vi.mocked(relayJudge);
vi.mock('@orangecheck/stamp-ots', async (real) => {
    const mod = await real<typeof import('@orangecheck/stamp-ots')>();
    return { ...mod, mempoolHeaderSource: vi.fn(mod.mempoolHeaderSource) };
});

const ISSUER = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const ADDRESS = 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3';
const HELD = { accept: false, reason: 'orangecheck_held' } as const;
const UNREAD = { accept: false, reason: 'unread' } as const;
const NOT_ENFORCED = { accept: true, reason: 'not_enforced' } as const;
const HEADERS = { getHeaderAt: vi.fn() } as never;
const R1 = 'wss://relay.ochk.io';
const R2 = 'wss://nos.lol';
const R3 = 'wss://relay.primal.net';

/** A judge that refuses every address, and its judgeMany, as relayJudge would give them. */
function refusing() {
    const judge = Object.assign(
        vi.fn(async () => HELD),
        { judgeMany: vi.fn(async (s: readonly unknown[]) => s.map(() => HELD)) }
    );
    made.mockReturnValue({ judge, judgeMany: judge.judgeMany } as never);
    return judge;
}

const base = { issuer: ISSUER, surface: 'stamp_verify', budgetMs: 1_000, headers: HEADERS };

beforeEach(() => {
    made.mockReset();
    vi.mocked(mempoolHeaderSource).mockClear();
});

describe('hostKeyHolder', () => {
    it('gives no judge and reads nothing under off, unset or a typo, and tells of the typo only', async () => {
        refusing();
        const unknown = vi.fn();
        for (const rule of [undefined, null, '', 'off', ' off ']) {
            expect(await hostKeyHolder({ ...base, rule, unknown })).toBeUndefined();
        }
        expect(unknown).not.toHaveBeenCalled();
        expect(await hostKeyHolder({ ...base, rule: 'Enforce', unknown })).toBeUndefined();
        expect(unknown.mock.calls).toEqual([['rule', 'Enforce']]);
        expect(made).not.toHaveBeenCalled();
    });

    it('under enforce passes the judge refusal through, for one signature and for many', async () => {
        const judge = refusing();
        const k = await hostKeyHolder({ ...base, rule: 'enforce' });
        expect(await k!(ADDRESS, { anchoredAt: 900_000 })).toEqual(HELD);
        expect(judge).toHaveBeenCalledWith(ADDRESS, { anchoredAt: 900_000 });
        expect(await k!.judgeMany!([{ address: ADDRESS }, { address: ADDRESS }])).toEqual([HELD, HELD]);
    });

    it('under report refuses nothing, and logs every call under its surface with no address', async () => {
        refusing();
        const got: KeyHolderRuleLine[] = [];
        const k = await hostKeyHolder({ ...base, rule: ' report ', log: (l) => void got.push(l) });
        expect(await k!(ADDRESS)).toEqual(NOT_ENFORCED);
        expect(got).toHaveLength(1);
        expect(got[0]).toMatchObject({
            surface: 'stamp_verify',
            rule: 'report',
            key_holder: 'refused',
            budget_ms: 1_000,
        });
        expect(JSON.stringify(got)).not.toContain(ADDRESS);
    });

    it('builds the judge for the issuer trimmed, on the headers given, from the default relays if none', async () => {
        refusing();
        for (const relays of [undefined, null, '', ' , ', []]) {
            made.mockClear();
            await hostKeyHolder({ ...base, issuer: ` ${ISSUER}\n`, relays, rule: 'enforce' });
            expect(made.mock.calls).toEqual([[{ issuer: ISSUER, headers: HEADERS }]]);
        }
    });

    it('reads blockstream.info for headers when the site gives none', async () => {
        refusing();
        await hostKeyHolder({ ...base, headers: undefined, rule: 'enforce' });
        const { headers } = made.mock.calls[0]![0];
        expect(headers).not.toBe(HEADERS);
        expect(typeof headers.getHeaderAt).toBe('function');
        expect(vi.mocked(mempoolHeaderSource).mock.calls).toEqual([
            [{ baseUrl: 'https://blockstream.info/api', timeoutMs: HEADER_READ_MS }],
        ]);
        expect(HEADER_READ_MS).toBe(4_000);
    });

    it('takes relays as a list or one string split at commas and spaces, each asked once', async () => {
        refusing();
        await hostKeyHolder({ ...base, rule: 'enforce', relays: ` ${R1}, ${R2}\n${R1} ${R3}` });
        await hostKeyHolder({ ...base, rule: 'enforce', relays: [R1, ` ${R2}`, R1, R3] });
        await hostKeyHolder({ ...base, rule: 'enforce', relays: [R1, 'wss://RELAY.ochk.io:443/', R2, `${R2}/`, R3] });
        expect(made.mock.calls.map(([o]) => o.relays)).toEqual([
            [R1, R2, R3],
            [R1, R2, R3],
            [R1, R2, R3],
        ]);
    });

    it('builds the judge from three distinct relays, the write quorum, and none from two', async () => {
        refusing();
        const unknown = vi.fn();
        const two = await hostKeyHolder({ ...base, relays: [R1, R2], rule: 'enforce', unknown });
        expect(await two!(ADDRESS)).toEqual(UNREAD);
        expect(unknown.mock.calls).toEqual([['relays']]);
        expect(made).not.toHaveBeenCalled();
        const three = await hostKeyHolder({ ...base, relays: [R1, R2, R3], rule: 'enforce', unknown });
        expect(await three!(ADDRESS)).toEqual(HELD);
        expect(made.mock.calls).toEqual([[{ issuer: ISSUER, headers: HEADERS, relays: [R1, R2, R3] }]]);
        expect(unknown.mock.calls).toEqual([['relays']]);
    });

    it('leaves no judge for an issuer of another kind: unread under enforce, no refusal under report', async () => {
        refusing();
        const bad = [
            undefined,
            '',
            'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx',
            'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr',
            ADDRESS,
            '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2',
        ];
        for (const issuer of bad) {
            const unknown = vi.fn();
            const enforce = await hostKeyHolder({ ...base, issuer, rule: 'enforce', unknown });
            expect([issuer, await enforce!(ADDRESS)]).toEqual([issuer, UNREAD]);
            const report = await hostKeyHolder({ ...base, issuer, rule: 'report' });
            expect(await report!(ADDRESS)).toEqual(NOT_ENFORCED);
            expect(unknown.mock.calls).toEqual([['issuer']]);
        }
        expect(made).not.toHaveBeenCalled();
    });

    it('leaves no judge for relays it cannot use: fewer than three, or any that is not a wss URL', async () => {
        refusing();
        const unusable = [
            R1,
            [R1],
            [R1, R2],
            `${R1},${R2}`,
            `${R1},${R2},https://nos.lol`,
            [R1, R3, 'ws://nos.lol'],
            [R1, R2, R3, 'wss://a b'],
            [R1, R2, R3, 7],
            // Two relays, one spelled two ways: the judge would ask it once.
            [R1, R2, 'wss://RELAY.ochk.io'],
            [R1, R2, `${R1}/`],
            [R1, R2, 'wss://relay.ochk.io:443'],
            `${R1} ${R2} WSS://Relay.Ochk.Io:443/`,
        ];
        for (const relays of unusable) {
            const unknown = vi.fn();
            const k = await hostKeyHolder({ ...base, relays: relays as never, rule: 'enforce', unknown });
            expect(await k!(ADDRESS)).toEqual(UNREAD);
            expect(unknown.mock.calls).toEqual([['relays']]);
        }
        expect(made).not.toHaveBeenCalled();
    });

    it('rejects with ruledJudge TypeError for options it refuses, under off as under enforce', async () => {
        for (const rule of ['off', 'enforce']) {
            await expect(hostKeyHolder({ ...base, rule, surface: '' })).rejects.toThrow(TypeError);
            await expect(hostKeyHolder({ ...base, rule, budgetMs: 0 })).rejects.toThrow(TypeError);
            await expect(hostKeyHolder({ ...base, rule, log: 'x' as never })).rejects.toThrow(TypeError);
        }
    });

    it('lets what unknown throws reach its caller', async () => {
        const unknown = () => {
            throw new Error('heard');
        };
        await expect(hostKeyHolder({ ...base, rule: 'on', unknown })).rejects.toThrow('heard');
        await expect(hostKeyHolder({ ...base, rule: 'enforce', issuer: 'x', unknown })).rejects.toThrow('heard');
    });
});
