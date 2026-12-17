import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { sha256 } from '@noble/hashes/sha2';
import { addressFromPrivateKey } from '@orangecheck/bip322';

import { utf8 } from '../src/bytes';
import { EARLY_READS, ISSUER_TAG, keyHolderJudge, type KeyHolderSource } from '../src/judge';
import { D_TAG_PREFIX, issuerRecord, resolveIssuers, rotationSign, type RecordLookup } from '../src/records';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const file: Any = JSON.parse(readFileSync(join(__dirname, '..', 'test-vectors', 'keys-v1.json'), 'utf8'));
const byId = (id: string): Any => file.vectors.find((v: Any) => v.id === id);
const headers = file.chain.headers as Record<string, string>;
const chain = async (h: number) => headers[String(h)];
const SHORT: RecordLookup = { complete: false, records: [] };

/** A source serving the file's issuer read and one address's read, counting every read by tag. */
function source(address: string, lookup: RecordLookup, over: Partial<KeyHolderSource> = {}) {
    const reads: string[] = [];
    const src: KeyHolderSource = {
        read: async (tag) => {
            reads.push(tag);
            if (tag === ISSUER_TAG) return file.issuer.lookup;
            return tag === D_TAG_PREFIX + address ? lookup : { complete: true, records: [] };
        },
        blockHash: chain,
        ...over,
    };
    return { reads, judges: keyHolderJudge({ issuer: file.issuer.named, ...src }) };
}

// A binding the account names is the auth host's to know; no verb's verifier has one.
const signatureCases: Any[] = file.vectors
    .filter((v: Any) => v.category === 'signature')
    .flatMap((v: Any) => v.cases.map((c: Any, n: number) => ({ id: v.id, n, input: c.input ?? v.input, evidence: c.evidence, expected: c.expected })))
    .filter((c: Any) => !c.input.namedBinding);

const ks = (id: string, n?: number) => {
    const v = byId(id);
    return n === undefined ? v.input : v.cases[n].input;
};

describe('keyHolderJudge', () => {
    it.each(signatureCases)('gives $id case $n its verdict from reads of its tags', async ({ input, evidence, expected }) => {
        // No issuer terms: the issuer read fell short.
        const over: Partial<KeyHolderSource> =
            input.issuers?.length === 0 ? { read: async (tag) => (tag === ISSUER_TAG ? SHORT : input.lookup) } : {};
        const { judges } = source(input.address, input.lookup, over);
        expect(await judges.judge(input.address, evidence)).toEqual(expected);
    });

    it('runs every signature vector but the one with a binding the account names', () => {
        expect(signatureCases).toHaveLength(85);
        expect(signatureCases.every((c) => c.input.issuers === undefined || c.input.issuers.length === 0)).toBe(true);
    });

    it('reads the issuer tag and each address once per call, and judges each signature with its own evidence, in order', async () => {
        const taken = ks('ks02');
        const { reads, judges } = source(taken.address, taken.lookup);
        const free = ks('ks06');
        const out = await judges.judgeMany([
            { address: taken.address },
            { address: free.address },
            { address: taken.address, evidence: { anchoredAt: 977100 } },
        ]);
        expect(out).toEqual([
            { accept: true, reason: 'ambiguous_window' },
            { accept: true, reason: 'unbound' },
            { accept: false, reason: 'before_takeover' },
        ]);
        expect(reads.sort()).toEqual([D_TAG_PREFIX + taken.address, D_TAG_PREFIX + free.address, ISSUER_TAG].sort());
        // A later call reads again: nothing is kept between calls.
        reads.length = 0;
        expect(await judges.judge(taken.address, { anchoredAt: 977002 })).toEqual({ accept: true, reason: 'before_binding' });
        expect(reads.sort()).toEqual([D_TAG_PREFIX + taken.address, ISSUER_TAG].sort());
    });

    it('carries judgeMany on judge, the same one call for many signatures', async () => {
        const taken = ks('ks02');
        const { reads, judges } = source(taken.address, taken.lookup);
        expect(judges.judge.judgeMany).toBe(judges.judgeMany);
        const out = await judges.judge.judgeMany([{ address: taken.address }, { address: taken.address, evidence: { anchoredAt: 977100 } }]);
        expect(out).toEqual([
            { accept: true, reason: 'ambiguous_window' },
            { accept: false, reason: 'before_takeover' },
        ]);
        expect(reads.filter((t) => t === ISSUER_TAG)).toHaveLength(1);
    });

    it('reads each block once in one call, however many addresses ask for it', async () => {
        const taken = ks('ks02');
        const asked: number[] = [];
        const judges = keyHolderJudge({
            issuer: file.issuer.named,
            // A second address served the same records asks for the same blocks.
            read: async (tag) => (tag === ISSUER_TAG ? file.issuer.lookup : taken.lookup),
            blockHash: (h) => (asked.push(h), chain(h)),
        });
        const other = addressFromPrivateKey(sha256(utf8('a second address')), 'p2wpkh');
        await judges.judgeMany([{ address: taken.address }, { address: other }, { address: taken.address, evidence: { anchoredAt: 977100 } }]);
        expect(asked.length).toBeGreaterThan(0);
        expect(asked).toEqual([...new Set(asked)]);
    });

    it("passes each address's read the keys the issuer walk reaches, and the issuer read none", async () => {
        const taken = ks('ks02');
        const got: [string, readonly string[] | undefined][] = [];
        const judges = keyHolderJudge({
            issuer: file.issuer.named,
            read: async (tag, issuers) => {
                got.push([tag, issuers && (await issuers)]);
                return tag === ISSUER_TAG ? file.issuer.lookup : taken.lookup;
            },
            blockHash: chain,
        });
        expect(await judges.judge(taken.address)).toEqual({ accept: true, reason: 'ambiguous_window' });
        const walk = resolveIssuers(file.issuer.named, file.issuer.lookup, (h) => headers[String(h)]);
        expect(walk.ok && walk.terms.length).toBeGreaterThan(1);
        expect(got).toEqual([
            [ISSUER_TAG, undefined],
            [D_TAG_PREFIX + taken.address, walk.ok ? walk.terms.map((t) => t.address) : []],
        ]);
    });

    it("passes an address's read the walk's term issuers and never a suspect, whose retires count for nothing", async () => {
        const { input, expected } = file.vectors.find((v: { id: string }) => v.id === 'ki12').cases[0];
        expect(expected.suspects.length).toBeGreaterThan(0);
        const got: (readonly string[] | undefined)[] = [];
        const judges = keyHolderJudge({
            issuer: input.named,
            read: async (tag, issuers) => {
                if (tag === ISSUER_TAG) return input.lookup;
                got.push(issuers && (await issuers));
                return { complete: true, records: [] };
            },
            blockHash: chain,
        });
        expect(await judges.judge(addressFromPrivateKey(sha256(utf8('an address of no record')), 'p2wpkh'))).toEqual({ accept: true, reason: 'unbound' });
        const terms = expected.terms.map((t: { address: string }) => t.address);
        expect(got).toEqual([terms]);
        expect(terms.filter((a: string) => expected.suspects.includes(a))).toEqual([]);
    });

    it('sees in a later call a takeover published after an earlier one, and a block that answers since', async () => {
        const taken = ks('ks02');
        const [binding] = taken.lookup.records;
        let served: RecordLookup = { complete: true, records: [binding] };
        let down = true;
        const judges = keyHolderJudge({
            issuer: file.issuer.named,
            read: async (tag) => (tag === ISSUER_TAG ? file.issuer.lookup : served),
            blockHash: (h) => {
                if (down && h === 977000) throw new Error('explorer down');
                return chain(h);
            },
        });
        expect(await judges.judge(taken.address, { madeAfter: 977105 })).toEqual({ accept: false, reason: 'unread' });
        down = false;
        expect(await judges.judge(taken.address, { madeAfter: 977105 })).toEqual({ accept: false, reason: 'orangecheck_held' });
        served = taken.lookup;
        expect(await judges.judge(taken.address, { madeAfter: 977105 })).toEqual({ accept: true, reason: 'after_takeover' });
    });

    it('takes an address read that throws as short of the floor: unread, never plain Bitcoin', async () => {
        const held = ks('ks01');
        const { judges } = source(held.address, held.lookup, {
            read: async (tag) => {
                if (tag === ISSUER_TAG) return file.issuer.lookup;
                throw new Error('relay down');
            },
        });
        expect(await judges.judge(held.address)).toEqual({ accept: false, reason: 'unread' });
    });

    it('with issuer terms that do not resolve, an address with a record it signed is unread and one with none is plain Bitcoin', async () => {
        const held = ks('ks01');
        const { judges } = source(held.address, held.lookup, {
            read: async (tag) => {
                if (tag === ISSUER_TAG) throw new Error('relay down');
                return tag === D_TAG_PREFIX + held.address ? held.lookup : { complete: true, records: [] };
            },
        });
        expect(await judges.judge(held.address)).toEqual({ accept: false, reason: 'unread' });
        expect(await judges.judge(ks('ks06').address)).toEqual({ accept: true, reason: 'unbound' });
    });

    it('takes a block read that fails as no answer, which leaves the custodial key unread', async () => {
        const held = ks('ks01');
        const { judges } = source(held.address, held.lookup, { blockHash: async () => Promise.reject(new Error('explorer down')) });
        expect(await judges.judge(held.address)).toEqual({ accept: false, reason: 'unread' });
    });

    it("leaves unread, never refused or accepted, a verdict resting on a takeover's or retire's since block with no answer", async () => {
        // ks02's takeover and ks04's retire name since block 977100; the issuer's and the bindings' are 977000.
        const v02 = byId('ks02');
        const after = v02.cases[2];
        expect(after.expected).toEqual({ accept: true, reason: 'after_takeover' });
        const cases: [Any, Any][] = [
            [v02.cases[2].input ?? v02.input, after.evidence],
            [v02.cases[0].input ?? v02.input, v02.cases[0].evidence],
            [ks('ks04'), {}],
        ];
        for (const [input, evidence] of cases) {
            const down = async (h: number) => (h === 977100 ? Promise.reject(new Error('explorer down')) : chain(h));
            const { judges } = source(input.address, input.lookup, { blockHash: down });
            expect(await judges.judge(input.address, evidence)).toEqual({ accept: false, reason: 'unread' });
            // A block the chain says it lacks is another matter: the record does not verify (README §4 step 8).
            const lacks = async (h: number) => (h === 977100 ? undefined : chain(h));
            const v = await source(input.address, input.lookup, { blockHash: lacks }).judges.judge(input.address, evidence);
            expect(v.accept === false && v.reason !== 'unread').toBe(true);
        }
    });

    it('resolves no issuer terms over a hand-over whose block got no answer: an address with a record is unread, one with none plain Bitcoin', async () => {
        const held = ks('ks03');
        const issuerSince = new Set(file.issuer.lookup.records.map((r: Any) => Number(/since_height: (\d+)/.exec(r.envelope.record)![1])));
        const blockHash = async (h: number) => (issuerSince.has(h) ? Promise.reject(new Error('explorer down')) : chain(h));
        const { judges } = source(held.address, held.lookup, { blockHash });
        expect(await judges.judge(held.address)).toEqual({ accept: false, reason: 'unread' });
        expect(await judges.judge('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')).toEqual({ accept: true, reason: 'unbound' });
    });

    it('reads nothing for an address that cannot have a record', async () => {
        const { reads, judges } = source('', SHORT);
        for (const a of [
            'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx',
            '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2',
            'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr',
            'not an address',
        ]) {
            expect(await judges.judge(a)).toEqual({ accept: true, reason: 'unbound' });
        }
        expect(reads).toEqual([]);
    });

    it('reads bech32 in capitals under its lowercase tag', async () => {
        const held = ks('ks01');
        const { reads, judges } = source(held.address, held.lookup);
        expect(await judges.judge(held.address.toUpperCase())).toEqual({ accept: false, reason: 'orangecheck_held' });
        expect(reads).toContain(D_TAG_PREFIX + held.address);
    });

    it('has no more than eight reads in flight', async () => {
        let now = 0;
        let most = 0;
        const pending: (() => void)[] = [];
        const judges = keyHolderJudge({
            issuer: file.issuer.named,
            blockHash: chain,
            read: (tag) =>
                new Promise<RecordLookup>((done) => {
                    most = Math.max(most, ++now);
                    pending.push(() => {
                        now--;
                        done(tag === ISSUER_TAG ? file.issuer.lookup : { complete: true, records: [] });
                    });
                }),
        });
        const addresses = Array.from({ length: 20 }, (_, i) => addressFromPrivateKey(sha256(utf8(`judge reads ${i}`)), 'p2wpkh'));
        // Two calls at once share the eight.
        const all = Promise.all([
            judges.judgeMany(addresses.slice(0, 10).map((address) => ({ address }))),
            judges.judgeMany(addresses.slice(10).map((address) => ({ address }))),
        ]).then((v) => v.flat());
        for (let i = 0; i < 100 && (pending.length || now); i++) {
            pending.splice(0).forEach((go) => go());
            await new Promise((r) => setTimeout(r, 0));
        }
        expect((await all).every((v) => v.accept && v.reason === 'unbound')).toBe(true);
        expect(most).toBe(8);
    });

    it('asks for no block named by hand-overs between keys outside the issuer walk', async () => {
        const junk = Array.from({ length: 6 }, (_, i) => {
            const [a, b] = [sha256(utf8(`junk old ${i}`)), sha256(utf8(`junk new ${i}`))];
            const record = issuerRecord({
                old: addressFromPrivateKey(a, 'p2wpkh'),
                new: addressFromPrivateKey(b, 'p2wpkh'),
                since: { height: 700000 + i, block: '00'.repeat(32) },
            });
            return { envelope: { record, ...rotationSign(record, a, b) }, anchor: null };
        });
        const lookup: RecordLookup = { complete: true, records: [...file.issuer.lookup.records, ...junk] };
        const asked: number[] = [];
        const blockHash = (h: number) => (asked.push(h), headers[String(h)]);
        // Unfiltered, the walk asks for every one of their blocks.
        resolveIssuers(file.issuer.named, lookup, blockHash);
        expect(asked.filter((h) => h >= 700000 && h < 700006)).toHaveLength(6);
        asked.length = 0;
        const held = ks('ks01');
        const { judges } = source(held.address, held.lookup, {
            read: async (tag) => (tag === ISSUER_TAG ? lookup : held.lookup),
            blockHash,
        });
        expect(await judges.judge(held.address)).toEqual({ accept: false, reason: 'orangecheck_held' });
        expect(asked.filter((h) => h >= 700000 && h < 700006)).toEqual([]);
        expect(asked.length).toBeGreaterThan(0);
    });

    it("still refuses an issuer read whose proofs the caller did not check, a hand-over's outside the walk included", async () => {
        const held = ks('ks01');
        const [hand] = file.issuer.lookup.records;
        const { envelope } = hand;
        const unchecked = { envelope: { ...envelope, record: envelope.record.replace(file.issuer.named, held.address) } };
        const { judges } = source(held.address, held.lookup, {
            read: async (tag) =>
                tag === ISSUER_TAG ? ({ complete: true, records: [hand, unchecked] } as unknown as RecordLookup) : held.lookup,
        });
        expect(await judges.judge(held.address)).toEqual({ accept: false, reason: 'unread' });
    });
});

describe('keyHolderJudge since blocks a read names early', () => {
    const taken = ks('ks02');
    const tick = () => new Promise((go) => setTimeout(go, 5));
    /** A gate a read waits on, opened by the test. */
    const gate = () => {
        let open!: () => void;
        const shut = new Promise<void>((go) => (open = go));
        return { shut, open };
    };

    it('reads a since block a read names while it is still reading, and only once in the call, with the verdict it gives without', async () => {
        const g = gate();
        const asked: number[] = [];
        const judges = keyHolderJudge({
            issuer: file.issuer.named,
            read: async (tag, _issuers, since) => {
                if (tag === ISSUER_TAG) return file.issuer.lookup;
                since?.(977100);
                await g.shut;
                return taken.lookup;
            },
            blockHash: (h) => (asked.push(h), chain(h)),
        });
        const verdict = judges.judge(taken.address, { anchoredAt: 977100 });
        await tick();
        expect(asked).toContain(977100);
        g.open();
        expect(await verdict).toEqual({ accept: false, reason: 'before_takeover' });
        expect(asked).toEqual([...new Set(asked)]);
        // The control: the same call with a read that names nothing early.
        const { judges: plain } = source(taken.address, taken.lookup);
        expect(await plain.judge(taken.address, { anchoredAt: 977100 })).toEqual({ accept: false, reason: 'before_takeover' });
    });

    it(`reads at most ${EARLY_READS} since blocks early in one call, and no height that is not one`, async () => {
        const asked: unknown[] = [];
        let early: unknown[] = [];
        const named = Array.from({ length: EARLY_READS + 5 }, (_, i) => 800_000 + i);
        const judges = keyHolderJudge({
            issuer: file.issuer.named,
            read: async (tag, _issuers, since) => {
                if (tag === ISSUER_TAG) return file.issuer.lookup;
                for (const h of [Number.NaN, -1, 1.5, 2 ** 60, Infinity]) since?.(h);
                for (const h of named) since?.(h);
                await tick();
                early = [...asked];
                return taken.lookup;
            },
            blockHash: (h) => (asked.push(h), chain(h)),
        });
        expect(await judges.judge(taken.address, { anchoredAt: 977100 })).toEqual({ accept: false, reason: 'before_takeover' });
        expect(early.filter((h) => typeof h !== 'number' || !Number.isSafeInteger(h) || h < 0)).toEqual([]);
        expect(early.filter((h) => named.includes(h as number))).toEqual(named.slice(0, EARLY_READS));
        expect(asked.filter((h) => named.includes(h as number))).toEqual(named.slice(0, EARLY_READS));
    });

    it('reads once a block named twice, or named after the walk asked for it', async () => {
        const asked: number[] = [];
        const judges = keyHolderJudge({
            issuer: file.issuer.named,
            read: async (tag, issuers, since) => {
                if (tag === ISSUER_TAG) return file.issuer.lookup;
                // The walk has asked for the hand-over's since block, 977000, by the time it names the issuers.
                await issuers;
                since?.(977000);
                since?.(977100);
                since?.(977100);
                return taken.lookup;
            },
            blockHash: (h) => (asked.push(h), chain(h)),
        });
        expect(await judges.judge(taken.address, { anchoredAt: 977100 })).toEqual({ accept: false, reason: 'before_takeover' });
        expect(asked.filter((h) => h === 977000)).toHaveLength(1);
        expect(asked.filter((h) => h === 977100)).toHaveLength(1);
    });

    it('leaves no rejection unheard from an early read of a block no resolver asks for', async () => {
        const unheard: unknown[] = [];
        const listen = (e: unknown) => unheard.push(e);
        process.on('unhandledRejection', listen);
        try {
            const judges = keyHolderJudge({
                issuer: file.issuer.named,
                read: async (tag, _issuers, since) => {
                    if (tag === ISSUER_TAG) return file.issuer.lookup;
                    since?.(800_000);
                    return taken.lookup;
                },
                blockHash: (h) => (h === 800_000 ? Promise.reject(new Error('explorer down')) : chain(h)),
            });
            expect(await judges.judge(taken.address, { anchoredAt: 977100 })).toEqual({ accept: false, reason: 'before_takeover' });
            await tick();
            expect(unheard).toEqual([]);
        } finally {
            process.off('unhandledRejection', listen);
        }
    });
});

describe('a source that scopes each call', () => {
    const taken = ks('ks02');
    const other = addressFromPrivateKey(sha256(utf8('a second address')), 'p2wpkh');
    const served: KeyHolderSource['read'] = async (tag) => (tag === ISSUER_TAG ? file.issuer.lookup : taken.lookup);
    const plain = keyHolderJudge({ issuer: file.issuer.named, read: served, blockHash: chain });

    it("reads each call through the scope its source gives that call, and ends it once the call's verdicts are in", async () => {
        const log: string[] = [];
        let n = 0;
        const judges = keyHolderJudge({
            issuer: file.issuer.named,
            read: async () => (log.push('unscoped'), SHORT),
            blockHash: chain,
            call: () => {
                const id = ++n;
                return {
                    read: (tag, issuers, since) => (log.push(`read ${id}`), served(tag, issuers, since)),
                    end: () => void log.push(`end ${id}`),
                };
            },
        });
        expect(await judges.judge(taken.address)).toEqual(await plain.judge(taken.address));
        // The issuer's tag and the address's, then the end, all in the call's one scope.
        expect(log).toEqual(['read 1', 'read 1', 'end 1']);
        log.length = 0;
        const batch = [{ address: taken.address }, { address: other }];
        expect(await judges.judgeMany(batch)).toEqual(await plain.judgeMany(batch));
        // One scope for the batch: the issuer read once, each address's once, one end after the last verdict.
        expect(log).toEqual(['read 2', 'read 2', 'read 2', 'end 2']);
    });

    it('reads through the source when a scope cannot be had, and keeps its verdict when one cannot end', async () => {
        const unscoped = keyHolderJudge({
            issuer: file.issuer.named,
            read: served,
            blockHash: chain,
            call: () => {
                throw new Error('no scope');
            },
        });
        expect(await unscoped.judge(taken.address)).toEqual(await plain.judge(taken.address));
        const stuck = keyHolderJudge({
            issuer: file.issuer.named,
            read: async () => SHORT,
            blockHash: chain,
            call: () => ({
                read: served,
                end: () => {
                    throw new Error('cannot end');
                },
            }),
        });
        expect(await stuck.judge(taken.address)).toEqual(await plain.judge(taken.address));
        expect(await stuck.judgeMany([{ address: other }])).toEqual(await plain.judgeMany([{ address: other }]));
    });
});
