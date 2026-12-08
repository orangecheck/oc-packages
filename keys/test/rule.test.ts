import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { KEY_HOLDER_REFUSALS, keyHolderRule, ruledJudge, type KeyHolderRuleLine } from '../src/rule';

const ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const HELD = { accept: false, reason: 'orangecheck_held' } as const;
const UNREAD = { accept: false, reason: 'unread' } as const;
const NOT_ENFORCED = { accept: true, reason: 'not_enforced' } as const;
const PARTIAL = { accept: true, reason: 'after_takeover', read: 'partial' } as const;

const answers = (v: unknown) => vi.fn(async () => v);
const lines = () => {
    const got: KeyHolderRuleLine[] = [];
    return { got, log: (l: KeyHolderRuleLine) => void got.push(l) };
};

afterEach(() => vi.useRealTimers());

describe('keyHolderRule', () => {
    it('reads report and enforce as written, trimmed, and anything else as off', () => {
        expect(keyHolderRule('report')).toBe('report');
        expect(keyHolderRule(' enforce\n')).toBe('enforce');
        for (const v of ['off', '', undefined, null, 'Enforce', 'enforced', 'on', 'true']) {
            expect([v, keyHolderRule(v)]).toEqual([v, 'off']);
        }
    });

    it('tells the caller of a value it cannot read, and only of one', () => {
        const unknown = vi.fn();
        for (const v of ['report', 'enforce', 'off', ' off ', '', undefined, null]) keyHolderRule(v, unknown);
        expect(unknown).not.toHaveBeenCalled();
        keyHolderRule('Enforce', unknown);
        keyHolderRule('x'.repeat(100), unknown);
        expect(unknown.mock.calls).toEqual([['Enforce'], ['x'.repeat(32)]]);
    });

    it('lets what unknown throws reach its caller', () => {
        const unknown = () => {
            throw new Error('typo');
        };
        expect(() => keyHolderRule('enforced', unknown)).toThrow('typo');
        expect(keyHolderRule('enforce', unknown)).toBe('enforce');
    });
});

describe('ruledJudge', () => {
    const opts = { budgetMs: 1000, surface: 'test' };

    it('gives no judge under off, so the verifier asks none', () => {
        const judge = answers(HELD);
        expect(ruledJudge('off', judge, opts)).toBeUndefined();
        expect(ruledJudge('off', null, opts)).toBeUndefined();
        expect(judge).not.toHaveBeenCalled();
    });

    it('under enforce, answers what the judge answered, read: partial and refusal reasons kept', async () => {
        for (const v of [{ accept: true, reason: 'unbound' }, PARTIAL, HELD, { accept: false, reason: 'retired' }, UNREAD]) {
            const judge = answers(v);
            const ruled = ruledJudge('enforce', judge, opts)!;
            expect(await ruled(ADDRESS, { anchoredAt: 900_000 })).toEqual(v);
            expect(judge).toHaveBeenCalledWith(ADDRESS, { anchoredAt: 900_000 });
        }
    });

    it('keeps only accept, reason and read: partial of what the judge answered, under enforce and report', async () => {
        const extra = { read: 'full', address: ADDRESS, extra: 1 };
        const cases: [string, unknown, unknown][] = [
            ['enforce', { accept: true, reason: 'unbound', ...extra }, { accept: true, reason: 'unbound' }],
            ['enforce', { ...PARTIAL, address: ADDRESS }, PARTIAL],
            ['enforce', { ...HELD, ...extra, read: 'partial' }, HELD],
            ['report', { accept: true, reason: 'unbound', ...extra }, { accept: true, reason: 'unbound' }],
        ];
        for (const [rule, v, want] of cases) {
            const ruled = ruledJudge(rule as 'enforce' | 'report', answers(v), opts)!;
            expect([rule, await ruled(ADDRESS)]).toStrictEqual([rule, want]);
        }
    });

    it('under enforce, answers unread for a judge that throws, answers no verdict, or is missing', async () => {
        const judges: unknown[] = [
            vi.fn(async () => {
                throw new Error('relay down');
            }),
            () => {
                throw new Error('sync throw');
            },
            answers(null),
            answers({ accept: 'yes', reason: 'x' }),
            answers({ accept: true }),
            answers('accepted'),
            null,
            undefined,
        ];
        for (const j of judges) {
            const ruled = ruledJudge('enforce', j as never, opts)!;
            expect(await ruled(ADDRESS)).toEqual(UNREAD);
        }
    });

    it('under enforce, answers unread for a judge slower than the budget, and leaves no timer', async () => {
        vi.useFakeTimers();
        const { got, log } = lines();
        const ruled = ruledJudge('enforce', () => new Promise(() => {}), { budgetMs: 3000, surface: 'slow', log })!;
        const answer = ruled(ADDRESS);
        await vi.advanceTimersByTimeAsync(2999);
        expect(got).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        expect(await answer).toEqual(UNREAD);
        expect(got).toEqual([
            { surface: 'slow', rule: 'enforce', key_holder: 'unread', signatures: 1, judge_ms: 3000, budget_ms: 3000, timed_out: true, refusals: [] },
        ]);
        const fast = ruledJudge('enforce', answers(HELD), { budgetMs: 3000, surface: 'fast' })!;
        expect(await fast(ADDRESS)).toEqual(HELD);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('under report, refuses nothing: an acceptance as given, anything else not_enforced', async () => {
        vi.useFakeTimers();
        const cases: [unknown, unknown][] = [
            [answers(PARTIAL), PARTIAL],
            [answers(HELD), NOT_ENFORCED],
            [answers(UNREAD), NOT_ENFORCED],
            [answers(null), NOT_ENFORCED],
            [
                vi.fn(async () => {
                    throw new Error('x');
                }),
                NOT_ENFORCED,
            ],
            [null, NOT_ENFORCED],
        ];
        for (const [j, want] of cases) {
            expect(await ruledJudge('report', j as never, opts)!(ADDRESS)).toEqual(want);
        }
        const slow = ruledJudge('report', () => new Promise(() => {}), opts)!(ADDRESS);
        await vi.advanceTimersByTimeAsync(1000);
        expect(await slow).toEqual(NOT_ENFORCED);
    });

    it('logs every call with what the judge found, timed, and never the address', async () => {
        const { got, log } = lines();
        for (const [rule, v] of [
            ['report', HELD],
            ['report', PARTIAL],
            ['enforce', UNREAD],
            ['enforce', { accept: true, reason: 'user_born' }],
        ] as const) {
            await ruledJudge(rule, answers(v), { budgetMs: 3000, surface: 'attest_verify', log })!(ADDRESS);
        }
        await ruledJudge('enforce', null, { budgetMs: 3000, surface: 'attest_verify', log })!(ADDRESS);
        expect(got.map((l) => [l.rule, l.key_holder, l.refusals])).toEqual([
            ['report', 'refused', ['orangecheck_held']],
            ['report', 'accepted', []],
            ['enforce', 'unread', []],
            ['enforce', 'accepted', []],
            ['enforce', 'unread', []],
        ]);
        for (const l of got) {
            expect(Object.keys(l).sort()).toEqual(
                ['budget_ms', 'judge_ms', 'key_holder', 'refusals', 'rule', 'signatures', 'surface', 'timed_out'].sort()
            );
            expect(l).toMatchObject({ surface: 'attest_verify', signatures: 1, budget_ms: 3000, timed_out: false });
            expect(Number.isInteger(l.judge_ms) && l.judge_ms >= 0).toBe(true);
        }
        expect(JSON.stringify(got)).not.toContain(ADDRESS);
    });

    it("logs each of the judge's refusal reasons as given, and any other as other, never its text", async () => {
        expect(KEY_HOLDER_REFUSALS).toEqual(['bad_evidence', 'before_takeover', 'orangecheck_held', 'retired', 'unresolved']);
        const { got, log } = lines();
        for (const reason of KEY_HOLDER_REFUSALS) {
            await ruledJudge('report', answers({ accept: false, reason }), { budgetMs: 3000, surface: 's', log })!(ADDRESS);
        }
        for (const reason of [ADDRESS, 'not_enforced', 'Retired', '']) {
            await ruledJudge('enforce', answers({ accept: false, reason }), { budgetMs: 3000, surface: 's', log })!(ADDRESS);
        }
        expect(got.map((l) => [l.key_holder, l.refusals])).toEqual([
            ...KEY_HOLDER_REFUSALS.map((r) => ['refused', [r]]),
            ['refused', ['other']],
            ['refused', ['other']],
            ['refused', ['other']],
            ['refused', ['other']],
        ]);
        expect(JSON.stringify(got)).not.toContain(ADDRESS);
    });

    it('answers the same when its log throws', async () => {
        const log = () => {
            throw new Error('log down');
        };
        expect(await ruledJudge('enforce', answers(HELD), { ...opts, log })!(ADDRESS)).toEqual(HELD);
        expect(await ruledJudge('report', answers(HELD), { ...opts, log })!(ADDRESS)).toEqual(NOT_ENFORCED);
    });

    it("refuses a caller's mistake with a TypeError, before any judge is asked", () => {
        const judge = answers(HELD);
        const bad: [unknown, unknown, unknown][] = [
            ['enforced', judge, opts],
            ['', judge, opts],
            ['enforce', judge, { ...opts, budgetMs: 0 }],
            ['enforce', judge, { ...opts, budgetMs: -1 }],
            ['enforce', judge, { ...opts, budgetMs: Number.NaN }],
            ['enforce', judge, { ...opts, budgetMs: Number.POSITIVE_INFINITY }],
            ['enforce', judge, { ...opts, budgetMs: 2_147_483_648 }],
            ['enforce', judge, { ...opts, budgetMs: 3e9 }],
            ['enforce', judge, { ...opts, budgetMs: '1000' }],
            ['enforce', judge, { ...opts, surface: '' }],
            ['enforce', judge, { ...opts, log: 'console' }],
            ['enforce', 'judge', opts],
            ['off', judge, { ...opts, budgetMs: 0 }],
        ];
        for (const [rule, j, o] of bad) {
            expect(() => ruledJudge(rule as never, j as never, o as never)).toThrow(TypeError);
        }
        expect(judge).not.toHaveBeenCalled();
    });

    it("takes a budget up to setTimeout's longest delay, and waits for the judge under it", async () => {
        const { got, log } = lines();
        const ruled = ruledJudge('enforce', answers(HELD), { budgetMs: 2_147_483_647, surface: 'longest', log })!;
        expect(await ruled(ADDRESS)).toEqual(HELD);
        expect(got.map((l) => [l.key_holder, l.timed_out, l.budget_ms])).toEqual([['refused', false, 2_147_483_647]]);
    });
});

describe("ruledJudge's judgeMany", () => {
    const sigs = [
        { address: ADDRESS, evidence: { anchoredAt: 1 } },
        { address: 'bc1qaddress2', evidence: {} },
        { address: 'bc1qaddress3', evidence: { live: true } },
    ];
    const many = (vs: unknown) => {
        const judgeMany = vi.fn(async () => vs);
        return { judge: Object.assign(answers(HELD), { judgeMany }), judgeMany };
    };

    it('is there only when the judge has one', () => {
        const opts = { budgetMs: 1000, surface: 'test' };
        expect(ruledJudge('enforce', answers(HELD), opts)!.judgeMany).toBeUndefined();
        expect(typeof ruledJudge('enforce', many([]).judge, opts)!.judgeMany).toBe('function');
    });

    it('under enforce, answers each verdict in order, and one line for the call', async () => {
        const { got, log } = lines();
        const { judge, judgeMany } = many([PARTIAL, HELD, UNREAD]);
        const out = await ruledJudge('enforce', judge, { budgetMs: 1000, surface: 'vote_tally', log })!.judgeMany!(sigs);
        expect(out).toEqual([PARTIAL, HELD, UNREAD]);
        expect(judgeMany).toHaveBeenCalledWith(sigs);
        expect(got).toHaveLength(1);
        expect(got[0]).toMatchObject({ surface: 'vote_tally', rule: 'enforce', key_holder: 'refused', signatures: 3, timed_out: false });
        expect(got[0]!.refusals).toEqual(['orangecheck_held']);
    });

    it("logs the call's refusal reasons once each, in order, with other last and no unread or acceptance", async () => {
        const { got, log } = lines();
        const retired = { accept: false, reason: 'retired' };
        const unresolved = { accept: false, reason: 'unresolved' };
        const odd = { accept: false, reason: 'bc1qaddress2' };
        const five = [odd, unresolved, PARTIAL, retired, UNREAD];
        const sigs5 = five.map((_, i) => ({ address: `bc1qaddress${i}` }));
        await ruledJudge('report', many([...five]).judge, { budgetMs: 1000, surface: 'vote_tally', log })!.judgeMany!(sigs5);
        await ruledJudge('report', many([retired, retired, PARTIAL]).judge, { budgetMs: 1000, surface: 't', log })!.judgeMany!(sigs);
        await ruledJudge('report', many([UNREAD, PARTIAL, PARTIAL]).judge, { budgetMs: 1000, surface: 't', log })!.judgeMany!(sigs);
        await ruledJudge('report', many([PARTIAL]).judge, { budgetMs: 1000, surface: 't', log })!.judgeMany!(sigs);
        expect(got.map((l) => [l.key_holder, l.refusals])).toEqual([
            ['refused', ['retired', 'unresolved', 'other']],
            ['refused', ['retired']],
            ['unread', []],
            ['unread', []],
        ]);
        expect(JSON.stringify(got)).not.toContain('bc1qaddress');
    });

    it('under enforce, answers every one unread for a throw, the wrong count, or a slow call', async () => {
        vi.useFakeTimers();
        const opts = { budgetMs: 1000, surface: 'test' };
        for (const vs of [[PARTIAL], [PARTIAL, HELD, UNREAD, PARTIAL], null, 'no']) {
            expect(await ruledJudge('enforce', many(vs).judge, opts)!.judgeMany!(sigs)).toEqual([UNREAD, UNREAD, UNREAD]);
        }
        const throws = Object.assign(answers(HELD), {
            judgeMany: async () => {
                throw new Error('x');
            },
        });
        expect(await ruledJudge('enforce', throws, opts)!.judgeMany!(sigs)).toEqual([UNREAD, UNREAD, UNREAD]);
        const slow = Object.assign(answers(HELD), { judgeMany: () => new Promise<never>(() => {}) });
        const answer = ruledJudge('enforce', slow, opts)!.judgeMany!(sigs);
        await vi.advanceTimersByTimeAsync(1000);
        expect(await answer).toEqual([UNREAD, UNREAD, UNREAD]);
    });

    it('under report, keeps each acceptance and turns the rest into not_enforced', async () => {
        const { judge } = many([PARTIAL, HELD, { accept: 'x' }]);
        const out = await ruledJudge('report', judge, { budgetMs: 1000, surface: 'test' })!.judgeMany!(sigs);
        expect(out).toEqual([PARTIAL, NOT_ENFORCED, NOT_ENFORCED]);
    });

    it('answers none for none, asking nothing', async () => {
        const { got, log } = lines();
        const { judge, judgeMany } = many([]);
        expect(await ruledJudge('enforce', judge, { budgetMs: 1000, surface: 'test', log })!.judgeMany!([])).toEqual([]);
        expect(judgeMany).not.toHaveBeenCalled();
        expect(got).toEqual([]);
    });
});

// vote-core's own reader, loaded by path as core-types.test.ts compiles it: keys depends on no core.
type Check = { status: string; reason?: string };
interface VoteCoreReader {
    judgeKeyHolder: (judge: unknown, address: string, evidence: object) => Promise<Check>;
    judgeKeyHolders: (judge: unknown, signatures: readonly { address: string; evidence: object }[]) => Promise<Check[]>;
}

describe('a verb core reading the ruled judge', () => {
    const opts = { budgetMs: 1000, surface: 'test' };
    let judgeKeyHolder: VoteCoreReader['judgeKeyHolder'];
    let judgeKeyHolders: VoteCoreReader['judgeKeyHolders'];

    beforeAll(async () => {
        const core = (await import(/* @vite-ignore */ join(__dirname, '..', '..', 'vote-core', 'src', 'key-holder.ts'))) as VoteCoreReader;
        ({ judgeKeyHolder, judgeKeyHolders } = core);
    });

    it('refuses under enforce and accepts under report, one signature or many', async () => {
        const judge = Object.assign(answers(HELD), { judgeMany: async (s: readonly unknown[]) => s.map(() => HELD) });
        expect(await judgeKeyHolder(ruledJudge('enforce', judge, opts)!, ADDRESS, {})).toEqual({
            status: 'refused',
            reason: 'orangecheck_held',
        });
        expect(await judgeKeyHolder(ruledJudge('report', judge, opts)!, ADDRESS, {})).toEqual({
            status: 'accepted',
            reason: 'not_enforced',
        });
        const two = [
            { address: ADDRESS, evidence: {} },
            { address: 'bc1qaddress2', evidence: {} },
        ];
        expect(await judgeKeyHolders(ruledJudge('enforce', judge, opts)!, two)).toEqual([
            { status: 'refused', reason: 'orangecheck_held' },
            { status: 'refused', reason: 'orangecheck_held' },
        ]);
        expect((await judgeKeyHolders(ruledJudge('report', judge, opts)!, two)).map((c) => c.status)).toEqual([
            'accepted',
            'accepted',
        ]);
    });
});

describe('the entry', () => {
    it('imports nothing at run time, so a page loads it without the relay read', () => {
        const src = readFileSync(join(__dirname, '..', 'src', 'rule.ts'), 'utf8');
        expect(src.match(/^\s*(import|export)\b(?!\s+type\b)[^;]*\bfrom\s/gm) ?? []).toEqual([]);
        expect(src).not.toMatch(/\brequire\(|\bimport\(/);
    });
});
