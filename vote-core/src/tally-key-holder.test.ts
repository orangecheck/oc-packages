// The optional key-holder steps of the tally (SPEC §8 steps 1a, 2a, 5a; §10 items 10-11), beyond the spec vectors.
import { join } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { ballotAnchorDigest } from './anchor.js';
import { commit } from './commit.js';
import { judgeKeyHolders } from './key-holder.js';
import { pollId } from './ids.js';
import { tally } from './tally.js';
import type { Ballot, KeyHolderVerdict, Poll, Utxo } from './types.js';
import { UtxoUnreadError } from './verify.js';

const CREATOR = 'bc1qcreator0000000000000000000000000000000';
const [ANN, BEN, CAT, DAN, EVE] = ['ann', 'ben', 'cat', 'dan', 'eve'].map((n) => `bc1q${n}`.padEnd(42, '0'));

const pollOf = (mode: 'public' | 'secret' = 'public'): Poll => ({
    v: 0,
    kind: 'oc-vote/poll',
    creator: CREATOR,
    question: 'ship?',
    options: [
        { id: 'yes', label: 'yes' },
        { id: 'no', label: 'no' },
    ],
    deadline: '2026-11-01T00:00:00Z',
    snapshot_block: 900000,
    weight_mode: 'one_per_address',
    weight_params: null,
    min_sats: 0,
    min_days: 0,
    mode,
    reveal_pk: mode === 'secret' ? 'aa'.repeat(32) : null,
    tiebreak: 'latest',
    notes: null,
    created_at: '2026-06-01T00:00:00Z',
    sig: { alg: 'bip322', pubkey: CREATOR, value: 'good' },
});

const ballotOf = (poll: Poll, voter: string, option: string, at = '2026-06-02T00:00:00Z'): Ballot => {
    const secret = poll.mode === 'secret';
    return {
        v: 0,
        kind: 'oc-vote/ballot',
        poll_id: pollId(poll),
        voter,
        option: secret ? null : option,
        attestation_id: null,
        secret: secret ? { envelope: { option }, commit: commit(pollId(poll), voter, option) } : null,
        created_at: at,
        sig: { alg: 'bip322', pubkey: voter, value: Buffer.from(`good ${voter} ${at}`).toString('base64') },
    };
};

const coins: Utxo[] = [{ value: 100_000, confirmed_height: 800_000 }];
/** A judge from verdicts per address (accepting the rest); an Error is thrown. */
const judgeOf = (by: Record<string, KeyHolderVerdict | Error>) => async (address: string) => {
    const v = by[address] ?? { accept: true, reason: 'unbound' };
    if (v instanceof Error) throw v;
    return v;
};
const UNREAD: KeyHolderVerdict = { accept: false, reason: 'unread' };
/** judgeOf carrying judgeMany, as @orangecheck/keys' judge does, recording each call; each call of either reads the issuer tag once. */
const manyJudgeOf = (by: Record<string, KeyHolderVerdict>) => {
    const many: [string, object][][] = [];
    let single = 0;
    const one = judgeOf(by);
    const keyHolder = Object.assign(async (address: string) => (single++, one(address)), {
        judgeMany: async (signatures: readonly { address: string; evidence: object }[]) => {
            many.push(signatures.map((s) => [s.address, s.evidence]));
            return Promise.all(signatures.map((s) => one(s.address)));
        },
    });
    return { keyHolder, many, issuerReads: () => single + many.length };
};
const base = (poll: Poll, ballots: Ballot[]) => ({ poll, ballots, utxosAt: async () => coins, skipSignatures: true as const });

describe('tally with a key-holder judge', () => {
    const poll = pollOf();

    it('drops a refused ballot without a code, and lists no pending voter', async () => {
        const ballots = [ballotOf(poll, ANN, 'yes'), ballotOf(poll, BEN, 'no')];
        const r = await tally({ ...base(poll, ballots), keyHolder: judgeOf({ [BEN]: { accept: false, reason: 'orangecheck_held' } }) });
        expect(r).toMatchObject({ state: 'tallied', tallies: { yes: 1, no: 0 }, turnout: { voters: 1 } });
        expect(r).not.toHaveProperty('unread');
    });

    it('takes a judge that throws as unread: pending, and a result that holds keeps its state', async () => {
        const ballots = [ANN, BEN, CAT].map((v) => ballotOf(poll, v, 'yes')).concat([ballotOf(poll, DAN, 'no'), ballotOf(poll, EVE, 'no')]);
        const r = await tally({ ...base(poll, ballots), keyHolder: judgeOf({ [EVE]: new Error('relays down') }) });
        // yes 3 > no 1 + eve 1: yes leads whichever way eve's ballot reads.
        expect(r).toEqual({
            state: 'tallied',
            basis: 'voter_clocks',
            snapshot_block: 900000,
            turnout: { voters: 4, weight: 4 },
            tallies: { yes: 3, no: 1 },
            counted: expect.any(Array),
            unread: [{ voter: EVE, reason: 'key_holder_unread' }],
        });
    });

    it("merges a pending voter whose coins were not read into the chain's unread list, ascending", async () => {
        const ballots = [ballotOf(poll, ANN, 'no'), ballotOf(poll, BEN, 'yes'), ballotOf(poll, CAT, 'no')];
        const r = await tally({
            ...base(poll, ballots),
            utxosAt: async (a: string) => {
                if (a === CAT || a === ANN) throw new UtxoUnreadError('chain_unread');
                return coins;
            },
            keyHolder: judgeOf({ [ANN]: UNREAD }),
        });
        expect(r).toEqual({
            state: 'unread',
            basis: 'voter_clocks',
            snapshot_block: 900000,
            unread: [
                { voter: ANN, reason: 'chain_unread' },
                { voter: CAT, reason: 'chain_unread' },
            ],
        });
    });

    it('counts a pending withdrawal by a voter with no read ballot as no ballot: one outcome, no pending voter', async () => {
        const ballots = [ballotOf(poll, ANN, 'yes'), ballotOf(poll, BEN, 'no'), ballotOf(poll, CAT, 'withdraw')];
        const r = await tally({ ...base(poll, ballots), keyHolder: judgeOf({ [CAT]: UNREAD }) });
        expect(r).toMatchObject({ state: 'tallied', tallies: { yes: 1, no: 1 } });
        expect(r).not.toHaveProperty('unread');
    });

    it('refuses a poll the judge refuses, and gives no count for one it could not read', async () => {
        const ballots = [ballotOf(poll, ANN, 'yes')];
        await expect(tally({ ...base(poll, ballots), keyHolder: judgeOf({ [CREATOR]: { accept: false, reason: 'unresolved' } }) })).rejects.toMatchObject({
            code: 'E_KEY_HOLDER_REFUSED',
        });
        expect(await tally({ ...base(poll, ballots), keyHolder: judgeOf({ [CREATOR]: UNREAD }) })).toEqual({
            state: 'unread',
            basis: 'voter_clocks',
            poll: 'key_holder_unread',
        });
    });

    it('asks a judge without judgeMany for the poll first, and for nothing more unless the poll stands', async () => {
        const ballots = [ballotOf(poll, ANN, 'yes'), ballotOf(poll, BEN, 'no')];
        const asking = (by: Record<string, KeyHolderVerdict>) => {
            const asked: string[] = [];
            const one = judgeOf(by);
            return { asked, keyHolder: async (address: string) => (asked.push(address), one(address)) };
        };
        const refused = asking({ [CREATOR]: { accept: false, reason: 'unresolved' } });
        await expect(tally({ ...base(poll, ballots), keyHolder: refused.keyHolder })).rejects.toMatchObject({ code: 'E_KEY_HOLDER_REFUSED' });
        const unread = asking({ [CREATOR]: UNREAD });
        expect(await tally({ ...base(poll, ballots), keyHolder: unread.keyHolder })).toMatchObject({ state: 'unread', poll: 'key_holder_unread' });
        expect([refused.asked, unread.asked]).toEqual([[CREATOR], [CREATOR]]);
        const stands = asking({});
        expect(await tally({ ...base(poll, ballots), keyHolder: stands.keyHolder })).toMatchObject({ state: 'tallied' });
        expect(stands.asked).toEqual([CREATOR, ANN, BEN]);
    });

    it('judges the poll, then each ballot, in one judgeMany: one issuer read for the tally', async () => {
        const ballots = [ballotOf(poll, ANN, 'yes'), ballotOf(poll, BEN, 'no'), ballotOf(poll, ANN, 'no', '2026-06-03T00:00:00Z')];
        const j = manyJudgeOf({ [BEN]: { accept: false, reason: 'orangecheck_held' } });
        expect(await tally({ ...base(poll, ballots), keyHolder: j.keyHolder })).toMatchObject({ state: 'tallied', tallies: { yes: 0, no: 1 } });
        expect(j.many).toEqual([[[CREATOR, {}], [ANN, {}], [BEN, {}], [ANN, {}]]]);
        expect(j.issuerReads()).toBe(1);
    });

    it("still refuses a refused poll, or gives no count for an unread one, ahead of what a ballot's check throws", async () => {
        const anchoredPoll = { ...poll, deadline: '2026-12-01T00:00:00Z' };
        const thrown = new Error('explorer down');
        // Ann's ballot is read in full; Ben's anchor read throws.
        const [ann, ben] = [ballotOf(anchoredPoll, ANN, 'yes'), ballotOf(anchoredPoll, BEN, 'no')];
        const opts = {
            ...base(anchoredPoll, [ann, ben]),
            closeHeight: 977150,
            tipHeight: 977200,
            anchorOf: (d: string) => (d === ballotAnchorDigest(ann) ? Promise.resolve(977002) : Promise.reject(thrown)),
        };
        await expect(tally({ ...opts, keyHolder: manyJudgeOf({ [CREATOR]: { accept: false, reason: 'unresolved' } }).keyHolder })).rejects.toMatchObject({
            code: 'E_KEY_HOLDER_REFUSED',
        });
        expect(await tally({ ...opts, keyHolder: manyJudgeOf({ [CREATOR]: UNREAD }).keyHolder })).toMatchObject({ state: 'unread', poll: 'key_holder_unread' });
        const j = manyJudgeOf({});
        await expect(tally({ ...opts, keyHolder: j.keyHolder })).rejects.toBe(thrown);
        expect(j.many).toEqual([[[CREATOR, {}]]]);
        await expect(tally(opts)).rejects.toBe(thrown);
    });

    it('judges the poll alone while a secret anchored poll awaits its reveal', async () => {
        const secret = { ...pollOf('secret'), deadline: '2026-12-01T00:00:00Z' };
        const opts = { ...base(secret, [ballotOf(secret, ANN, 'yes')]), unseal: () => 'yes', closeHeight: null, tipHeight: 977200, anchorOf: () => 977002 };
        const j = manyJudgeOf({});
        expect(await tally({ ...opts, keyHolder: j.keyHolder })).toEqual({ state: 'awaiting_reveal', basis: 'anchored', close_height: null });
        expect(j.many).toEqual([[[CREATOR, {}]]]);
        await expect(tally({ ...opts, keyHolder: manyJudgeOf({ [CREATOR]: { accept: false, reason: 'retired' } }).keyHolder })).rejects.toMatchObject({
            code: 'E_KEY_HOLDER_REFUSED',
        });
    });

    it('takes a judgeMany that throws, or answers short, as unread for the poll', async () => {
        for (const judgeMany of [() => Promise.reject(new Error('relays down')), async () => [{ accept: true, reason: 'unbound' }], async () => null]) {
            const keyHolder = Object.assign(judgeOf({}), { judgeMany: judgeMany as never });
            expect(await tally({ ...base(poll, [ballotOf(poll, ANN, 'yes')]), keyHolder })).toMatchObject({ state: 'unread', poll: 'key_holder_unread' });
        }
    });

    it('refuses a keyHolder that is not a function, and a secret poll with no unseal', async () => {
        for (const keyHolder of ['yes', 1, null]) {
            await expect(tally({ ...base(poll, []), keyHolder: keyHolder as never })).rejects.toThrow(TypeError);
        }
        const secret = pollOf('secret');
        await expect(
            tally({ ...base(secret, []), revealedOptions: {}, keyHolder: judgeOf({}) } as never)
        ).rejects.toThrow(/needs unseal/);
    });
});

describe('a secret poll: a pending ballot is opened to see what it could give', () => {
    const poll = pollOf('secret');
    const unseal = (b: Ballot) => ((b.secret?.envelope as { option?: string }).option === 'sealed shut' ? null : ((b.secret?.envelope as { option: string }).option));

    it("is unread when an opened pending ballot could carry a voter past the lead", async () => {
        const ballots = [ballotOf(poll, ANN, 'yes'), ballotOf(poll, BEN, 'no'), ballotOf(poll, CAT, 'no')];
        const r = await tally({ ...base(poll, ballots), unseal, keyHolder: judgeOf({ [CAT]: UNREAD }) });
        expect(r).toEqual({ state: 'unread', basis: 'voter_clocks', snapshot_block: 900000, unread: [{ voter: CAT, reason: 'key_holder_unread' }] });
    });

    it('counts a voter by its read ballot when its later pending one opens to the same option (anchored)', async () => {
        // One set of records for cat: the earlier anchor reads, the later one does not, as keys-v1 ks14 gives.
        const anchoredPoll = { ...poll, deadline: '2026-12-01T00:00:00Z' };
        const ballots = [
            ballotOf(anchoredPoll, ANN, 'yes'),
            ballotOf(anchoredPoll, BEN, 'no'),
            ballotOf(anchoredPoll, CAT, 'yes'),
            ballotOf(anchoredPoll, CAT, 'yes', '2026-06-03T00:00:00Z'),
        ];
        const heights = new Map(ballots.map((b, i) => [ballotAnchorDigest(b)!, i === 3 ? 977101 : 977002]));
        expect(heights.size).toBe(4);
        const keyHolder = async (address: string, evidence: { anchoredAt?: number }) =>
            address === CAT && evidence.anchoredAt === 977101 ? UNREAD : ({ accept: true, reason: 'before_binding' } as const);
        const r = await tally({
            ...base(anchoredPoll, ballots),
            unseal,
            closeHeight: 977150,
            tipHeight: 977200,
            anchorOf: (d: string) => heights.get(d) ?? null,
            keyHolder,
        });
        expect(r).toMatchObject({ state: 'tallied', tallies: { yes: 2, no: 1 } });
        expect(r).not.toHaveProperty('unread');
    });

    it('counts as before when the pending ballot does not open: it gives no ballot, as the voter has', async () => {
        const ballots = [ballotOf(poll, ANN, 'yes'), ballotOf(poll, BEN, 'no'), ballotOf(poll, CAT, 'sealed shut')];
        const r = await tally({ ...base(poll, ballots), unseal, keyHolder: judgeOf({ [CAT]: UNREAD }) });
        expect(r).toMatchObject({ state: 'tallied', tallies: { yes: 1, no: 1 } });
        expect(r).not.toHaveProperty('unread');
    });
});

describe('the result type widens only when a judge is passed', () => {
    const PROBE = join(__dirname, '__tally_types_probe__.ts');
    const body = [
        `import { tally } from './tally';`,
        `import type { JudgedTallyResult, KeyHolderJudge, Poll, TallyResult } from './types';`,
        `declare const poll: Poll; declare const judge: KeyHolderJudge; declare const maybe: KeyHolderJudge | undefined;`,
        `const base = { poll, ballots: [], utxosAt: async () => [], skipSignatures: true as const };`,
        `export async function probe() {`,
        `    const plain: TallyResult = await tally(base);`,
        `    const judged: JudgedTallyResult = await tally({ ...base, keyHolder: judge });`,
        `    // @ts-expect-error A judged tally can be unread in ways TallyResult does not name.`,
        `    const narrow: TallyResult = await tally({ ...base, keyHolder: judge });`,
        `    // @ts-expect-error A judge that may be undefined fits neither overload.`,
        `    await tally({ ...base, keyHolder: maybe });`,
        `    return [plain, judged, narrow];`,
        `}`,
    ].join('\n');

    // A whole program compile: seconds of CPU, more on a loaded box.
    it('compiles with every expected error and no other', { timeout: 60_000 }, () => {
        const host = ts.createCompilerHost({});
        const read = host.readFile.bind(host);
        host.readFile = (f) => (f === PROBE ? body : read(f));
        const exists = host.fileExists.bind(host);
        host.fileExists = (f) => f === PROBE || exists(f);
        const program = ts.createProgram({
            rootNames: [PROBE],
            options: { strict: true, noEmit: true, skipLibCheck: true, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2020 },
            host,
        });
        const errors = ts.getPreEmitDiagnostics(program, program.getSourceFile(PROBE)).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '));
        expect(errors).toEqual([]);
    });
});

describe('judgeKeyHolders', () => {
    it('makes no call for no signatures, and one judgeMany call for many', async () => {
        let calls = 0;
        const verdict = { accept: true as const, reason: 'unbound' };
        const keyHolder = Object.assign(async () => (calls++, verdict), {
            judgeMany: async (signatures: readonly unknown[]) => (calls++, signatures.map(() => verdict)),
        });
        expect(await judgeKeyHolders(keyHolder, [])).toEqual([]);
        expect(calls).toBe(0);
        const two = [{ address: 'bc1qone', evidence: {} }, { address: 'bc1qtwo', evidence: {} }];
        expect(await judgeKeyHolders(keyHolder, two)).toEqual([{ status: 'accepted', reason: 'unbound' }, { status: 'accepted', reason: 'unbound' }]);
        expect(calls).toBe(1);
    });
});
