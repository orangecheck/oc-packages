import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

// Every event and signature check a read makes, counted through the real checks.
const counts = vi.hoisted(() => ({ events: 0, signatures: 0 }));
vi.mock('@orangecheck/nostr-core', async (importOriginal) => {
    const real = await importOriginal<typeof import('@orangecheck/nostr-core')>();
    return { ...real, verifyEvent: (...a: Parameters<typeof real.verifyEvent>) => (counts.events++, real.verifyEvent(...a)) };
});
vi.mock('@orangecheck/bip322', async (importOriginal) => {
    const real = await importOriginal<typeof import('@orangecheck/bip322')>();
    return { ...real, verifySignature: (...a: Parameters<typeof real.verifySignature>) => (counts.signatures++, real.verifySignature(...a)) };
});

import { schnorr } from '@noble/curves/secp256k1';
import { addressFromPrivateKey } from '@orangecheck/bip322';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { getEventHash, matchFilter, MIN_PAGE, type Filter, type NostrEvent } from '@orangecheck/nostr-core';
import { base64Encode, blockHashOf, serializeTimestamp, type BlockHeaderSource } from '@orangecheck/stamp-ots';

import { ISSUER_TAG, keyHolderJudge } from '../src/judge';
import { readFloor, relayJudge, TAG_HEADER_READS, WRITE_QUORUM } from '../src/read';
import { EARLY_LOOKS, relaySource as source, type RelaySourceOptions } from '../src/relay-source';
import { identityKeys } from '../src/derive';
import { issueCustodialBinding } from '../src/issue';
import { anchorDigest, D_TAG_PREFIX, issuerRecord, namedIssuer, rotationSign } from '../src/records';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const file: Any = JSON.parse(readFileSync(join(__dirname, '..', 'test-vectors', 'keys-v1.json'), 'utf8'));
const byId = (id: string): Any => file.vectors.find((v: Any) => v.id === id);
const RELAYS = ['wss://a.example', 'wss://b.example', 'wss://c.example', 'wss://d.example', 'wss://e.example'];
const PUBLISHER = new Uint8Array(32).fill(5);
const relaySource = (o: Omit<RelaySourceOptions, 'issuer'>) => source({ issuer: file.issuer.named, ...o });

/** A kind-30078 event under `tag` carrying `envelope`, signed by a throwaway key, as ochk.io publishes a record. */
function event(tag: string, envelope: object, at = 1_790_000_000): NostrEvent {
    const unsigned = {
        pubkey: bytesToHex(schnorr.getPublicKey(PUBLISHER)),
        created_at: at,
        kind: 30078,
        tags: [['t', tag]],
        content: JSON.stringify(envelope),
    };
    const id = getEventHash(unsigned);
    return { ...unsigned, id, sig: bytesToHex(schnorr.sign(id, PUBLISHER)) };
}

/** An OpenTimestamps proof that `digest` is the Merkle root of the block at `height`. */
const proof = (digest: string, height: number) =>
    base64Encode(serializeTimestamp({ msg: hexToBytes(digest), attestations: [{ kind: 'bitcoin', height }], ops: [] }));

/** An 80-byte header whose Merkle root is `root`. */
function headerWith(root: string): Uint8Array {
    const h = new Uint8Array(80);
    h.set(hexToBytes(root), 36);
    return h;
}

/** Headers by height, counting every read; `down` heights throw, as a source with no answer. */
function chainOf(roots: Record<number, string>, down: number[] = []) {
    const asked: number[] = [];
    const headers: BlockHeaderSource = {
        getHeaderAt: async (height) => {
            asked.push(height);
            if (down.includes(height)) throw new Error('explorer down');
            return roots[height] ? headerWith(roots[height]!) : null;
        },
    };
    return { asked, headers };
}

/** readRelays' query over relays that hold `held`; a relay in `silent` sends nothing. */
function relaysHolding(held: NostrEvent[], silent: string[] = []) {
    return async (filter: Filter, relays: readonly string[]) => {
        const relay = relays[0]!;
        if (silent.includes(relay)) return { events: [], relayStatus: [{ relay, eose: false, events: 0, rejected: 0 }] };
        const events = held.filter((e) => matchFilter(e, filter));
        return { events, relayStatus: [{ relay, eose: true, events: events.length, rejected: 0 }] };
    };
}

/** A vector's copies as relays serve them: each with a proof of its anchor, where it has one. */
function served(tag: string, records: Any[]): { events: NostrEvent[]; roots: Record<number, string> } {
    const roots: Record<number, string> = {};
    const events = records.map((r: Any, i: number) => {
        if (!r.anchor) return event(tag, r.envelope, 1_790_000_000 + i);
        roots[r.anchor.height] = r.anchor.digest;
        return event(tag, { ...r.envelope, ots: proof(r.anchor.digest, r.anchor.height) }, 1_790_000_000 + i);
    });
    return { events, roots };
}

describe('readFloor', () => {
    it('is the number asked less the write quorum, plus one, and never under one', () => {
        expect([1, 2, 3, 5, 7].map(readFloor)).toEqual([1, 1, 1, 3, 5]);
    });

    it("rests on key records' own write quorum of 3, so the floor and the quorum together exceed the relays asked", () => {
        expect(WRITE_QUORUM).toBe(3);
        for (let asked = WRITE_QUORUM; asked <= 7; asked++) expect(readFloor(asked) + WRITE_QUORUM).toBe(asked + 1);
    });
});

describe('relaySource', () => {
    const ks02 = byId('ks02');
    const input = ks02.input ?? ks02.cases[0].input;
    const tag = D_TAG_PREFIX + input.address;

    it("gives each copy the anchor its proof checks to, so the judge reads the vector's verdicts", async () => {
        const address = served(tag, input.lookup.records);
        const issuer = served(ISSUER_TAG, file.issuer.lookup.records);
        const { headers } = chainOf({ ...address.roots, ...issuer.roots });
        const src = relaySource({ headers, relays: RELAYS, query: relaysHolding([...address.events, ...issuer.events]) });
        const lookup = await src.read(tag);
        expect(lookup.complete).toBe(true);
        // Relays serve newest first; the order is no part of a lookup.
        const byHeight = (a: Any[]) => [...a].sort((x, y) => x.height - y.height);
        expect(byHeight(lookup.records.map((r) => r.anchor))).toEqual(byHeight(input.lookup.records.map((r: Any) => r.anchor)));
        // The vector's chain gives the since blocks; the copies and their anchors come from the read.
        const { judge } = keyHolderJudge({ issuer: file.issuer.named, read: src.read, blockHash: (h) => file.chain.headers[String(h)] });
        for (const c of ks02.cases) expect(await judge(input.address, c.evidence)).toEqual(c.expected);
    });

    it('is complete at the read floor, three relays of five, and short of it at two', async () => {
        const { events, roots } = served(tag, input.lookup.records);
        const { headers } = chainOf(roots);
        const at = (silent: string[]) => relaySource({ headers, relays: RELAYS, query: relaysHolding(events, silent) }).read(tag);
        expect((await at(RELAYS.slice(0, 2))).complete).toBe(true);
        expect((await at(RELAYS.slice(0, 3))).complete).toBe(false);
    });

    it('judges an address read from three relays of five, two never answering, as from all five', async () => {
        const address = served(tag, input.lookup.records);
        const issuer = served(ISSUER_TAG, file.issuer.lookup.records);
        const { headers } = chainOf({ ...address.roots, ...issuer.roots });
        // Two relays send nothing under either tag.
        const src = relaySource({ headers, relays: RELAYS, query: relaysHolding([...address.events, ...issuer.events], RELAYS.slice(0, 2)) });
        const lookup = await src.read(tag);
        expect(lookup.complete).toBe(true);
        expect(lookup.records).toHaveLength(input.lookup.records.length);
        const { judge } = keyHolderJudge({ issuer: file.issuer.named, read: src.read, blockHash: (h) => file.chain.headers[String(h)] });
        for (const c of ks02.cases) expect(await judge(input.address, c.evidence)).toEqual(c.expected);
    });

    it('judges an address read from two relays of five only in part: an acceptance is partial, a refusal unread', async () => {
        const address = served(tag, input.lookup.records);
        const issuer = served(ISSUER_TAG, file.issuer.lookup.records);
        const { headers } = chainOf({ ...address.roots, ...issuer.roots });
        const short = relaysHolding([...address.events, ...issuer.events], RELAYS.slice(0, 3));
        const full = relaysHolding(issuer.events);
        const blockHash = (h: number) => file.chain.headers[String(h)];
        // Short of the floor under the address's tag alone: the issuer's is read in full.
        const query = async (f: Filter, relays: readonly string[]) => ((f['#t'] ?? []).includes(tag) ? short : full)(f, relays);
        const src = relaySource({ headers, relays: RELAYS, query });
        expect((await src.read(tag)).complete).toBe(false);
        const { judge } = keyHolderJudge({ issuer: file.issuer.named, read: src.read, blockHash });
        for (const c of ks02.cases) {
            expect(await judge(input.address, c.evidence)).toEqual(c.expected.accept ? { ...c.expected, read: 'partial' } : { accept: false, reason: 'unread' });
        }
        // Short under both tags, no issuer terms resolve: every signature is unread.
        const both = keyHolderJudge({ issuer: file.issuer.named, read: relaySource({ headers, relays: RELAYS, query: short }).read, blockHash });
        for (const c of ks02.cases) expect(await both.judge(input.address, c.evidence)).toEqual({ accept: false, reason: 'unread' });
    });

    it('reads a copy only the slowest relay serves, though its other holders answer at once and empty', async () => {
        // Published to three relays, the write quorum; two (as the issuer's own relay could) now answer empty. A read
        // that ended at the floor would miss the copies and read the address as unbound (ruling 2026-12-09).
        const address = served(tag, input.lookup.records);
        const issuer = served(ISSUER_TAG, file.issuer.lookup.records);
        const { headers } = chainOf({ ...address.roots, ...issuer.roots });
        const query = async (filter: Filter, relays: readonly string[]) => {
            const relay = relays[0]!;
            const ofAddress = (filter['#t'] ?? []).includes(tag);
            if (ofAddress && relay === RELAYS[4]) await new Promise((go) => setTimeout(go, 300));
            const held = ofAddress ? (relay === RELAYS[4] ? address.events : []) : issuer.events;
            const sent = held.filter((e) => matchFilter(e, filter));
            return { events: sent, relayStatus: [{ relay, eose: true, events: sent.length, rejected: 0 }] };
        };
        const src = relaySource({ headers, relays: RELAYS, query });
        const lookup = await src.read(tag);
        expect(lookup.complete).toBe(true);
        expect(lookup.records).toHaveLength(input.lookup.records.length);
        const { judge } = keyHolderJudge({ issuer: file.issuer.named, read: src.read, blockHash: (h) => file.chain.headers[String(h)] });
        for (const c of ks02.cases) expect(await judge(input.address, c.evidence)).toEqual(c.expected);
    }, 10_000);

    it('gives anchor null to a copy with no proof and to one whose proof does not check, and the read stays complete', async () => {
        const [binding, takeover] = input.lookup.records;
        const events = [event(tag, binding.envelope), event(tag, { ...takeover.envelope, ots: proof(takeover.anchor.digest, 977105) })];
        // The block at 977105 has another root: the proof does not check.
        const { headers } = chainOf({ 977105: '11'.repeat(32) });
        const lookup = await relaySource({ headers, relays: RELAYS, query: relaysHolding(events) }).read(tag);
        expect(lookup).toEqual({ complete: true, records: [{ envelope: binding.envelope, anchor: null }, { envelope: expect.anything(), anchor: null }] });
    });

    it('leaves the read short of the floor when the chain gives no answer for a proof, never a copy with no anchor', async () => {
        const { events, roots } = served(tag, input.lookup.records);
        const { headers } = chainOf(roots, [977105]);
        const lookup = await relaySource({ headers, relays: RELAYS, query: relaysHolding(events) }).read(tag);
        expect(lookup.complete).toBe(false);
    });

    it(`reads at most ${TAG_HEADER_READS} new blocks for one tag's proofs, then leaves it short of the floor`, async () => {
        const [binding] = input.lookup.records;
        const flood = (n: number) => Array.from({ length: n }, (_, i) => event(tag, { ...binding.envelope, ots: proof(binding.anchor.digest, 900_000 + i) }, 1_790_000_000 + i));
        for (const [n, complete] of [[TAG_HEADER_READS, true], [TAG_HEADER_READS + 1, false]] as const) {
            const { asked, headers } = chainOf({});
            const lookup = await relaySource({ headers, relays: RELAYS, query: relaysHolding(flood(n)) }).read(tag);
            expect(lookup.complete).toBe(complete);
            expect(asked.length).toBe(TAG_HEADER_READS);
        }
    });

    it('reads each block once per tag read, counts a block read before in it against no bound, and keeps nothing after', async () => {
        const [binding] = input.lookup.records;
        const copy = { ...binding.envelope, ots: proof(binding.anchor.digest, binding.anchor.height) };
        const events = Array.from({ length: TAG_HEADER_READS + 4 }, (_, i) => event(tag, copy, i + 1));
        const { asked, headers } = chainOf({ [binding.anchor.height]: binding.anchor.digest });
        const src = relaySource({ headers, relays: RELAYS, query: relaysHolding(events) });
        const lookup = await src.read(tag);
        expect(lookup.complete).toBe(true);
        expect(lookup.records.map((r) => r.anchor)).toEqual(Array(TAG_HEADER_READS + 4).fill(binding.anchor));
        expect(asked).toEqual([binding.anchor.height]);
        await src.read(tag);
        await src.blockHash(binding.anchor.height);
        expect(asked).toEqual(Array(3).fill(binding.anchor.height));
    });

    it('holds under the issuer tag only the hand-overs the issuer reaches, and checks no other proof', async () => {
        const [handover] = file.issuer.lookup.records;
        const text: string = handover.envelope.record;
        const other = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
        // Out of the issuer to another key, its signatures the vector's (so not this record's); out of a key it never reaches.
        const unsigned = { ...handover.envelope, record: text.replace(/^new: .*$/m, `new: ${other}`), ots: proof('33'.repeat(32), 977010) };
        const elsewhere = { ...handover.envelope, record: text.replace(/^old: .*$/m, `old: ${other}`), ots: proof('44'.repeat(32), 977011) };
        const real = { ...handover.envelope, ots: proof(handover.anchor.digest, handover.anchor.height) };
        const events = [event(ISSUER_TAG, unsigned, 1), event(ISSUER_TAG, elsewhere, 2), event(ISSUER_TAG, real, 3)];
        const { asked, headers } = chainOf({ [handover.anchor.height]: handover.anchor.digest });
        const lookup = await relaySource({ headers, relays: RELAYS, query: relaysHolding(events) }).read(ISSUER_TAG);
        expect(lookup).toEqual({ complete: true, records: [{ envelope: real, anchor: handover.anchor }] });
        expect(asked).toEqual([handover.anchor.height]);
    });

    it('relayJudge judges from relays and a header chain alone, and leaves unread what either gave no answer for', async () => {
        const key = (n: number) => new Uint8Array(32).fill(n);
        const [first, next] = [7, 8].map((n) => ({ address: addressFromPrivateKey(key(n), 'p2wpkh'), addressKey: key(n) }));
        const keys = identityKeys(key(1));
        // The first issuer hands over at since 90, anchored at 92; the next issues the binding at since 100, anchored at 103.
        const roots: Record<number, string> = { 90: '66'.repeat(32), 100: '55'.repeat(32) };
        const at = (h: number) => ({ height: h, block: blockHashOf(headerWith(roots[h]!)) });
        const record = issuerRecord({ old: first!.address, new: next!.address, since: at(90) });
        const handover = { record, ...rotationSign(record, first!.addressKey, next!.addressKey) };
        const ctx = { issuers: namedIssuer(next!.address), suspects: [], blockHash: (h: number) => (h === 100 ? at(100).block : undefined) };
        const bound = issueCustodialBinding({ didOc: 'did:oc:0123456789abcdef0123456789abcdef', keys, issuer: next!, since: at(100), ctx });
        roots[92] = anchorDigest(handover)!;
        roots[103] = bound.anchorDigest;
        const events = [
            event(ISSUER_TAG, { ...handover, ots: proof(roots[92]!, 92) }),
            event(D_TAG_PREFIX + keys.address, { ...bound.envelope, ots: proof(roots[103]!, 103) }),
        ];
        const judged = (down: number[]) => {
            const { headers } = chainOf(roots, down);
            return relayJudge({ issuer: first!.address, headers, relays: RELAYS, query: relaysHolding(events) }).judge(keys.address, {});
        };
        expect(await judged([])).toEqual({ accept: false, reason: 'orangecheck_held' });
        for (const h of [92, 103, 90, 100]) expect(await judged([h])).toEqual({ accept: false, reason: 'unread' });
        // One judge, built once: a block with no answer in one call is asked again in the next.
        for (const h of [92, 103, 90, 100]) {
            const down = [h];
            const { headers } = chainOf(roots, down);
            const { judge } = relayJudge({ issuer: first!.address, headers, relays: RELAYS, query: relaysHolding(events) });
            expect(await judge(keys.address, {})).toEqual({ accept: false, reason: 'unread' });
            down.length = 0;
            expect(await judge(keys.address, {})).toEqual({ accept: false, reason: 'orangecheck_held' });
        }
    });

    it("checks no proof of a copy no signature gives standing, so a stranger's events leave a plain address plain", async () => {
        const plain = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
        const [binding] = input.lookup.records;
        const heights = Array.from({ length: TAG_HEADER_READS + 1 }, (_, i) => 700_000 + i);
        /** Copies of `envelope` under `address`'s tag, one proof naming every height, or one event per height. */
        const floods = (address: string, envelope: Any) => {
            const ots = (hs: number[]) =>
                base64Encode(serializeTimestamp({ msg: hexToBytes(anchorDigest(envelope)!), attestations: hs.map((height) => ({ kind: 'bitcoin' as const, height })), ops: [] }));
            const t = D_TAG_PREFIX + address;
            return [[event(t, { ...envelope, ots: ots(heights) })], heights.map((h, i) => event(t, { ...envelope, ots: ots([h]) }, 1_790_000_000 + i))];
        };
        const judgeWith = async (address: string, events: NostrEvent[]) => {
            const { asked, headers } = chainOf({});
            const { judge } = relayJudge({ issuer: file.issuer.named, headers, relays: RELAYS, query: relaysHolding(events) });
            return { verdict: await judge(address, {}), flooded: asked.filter((h) => heights.includes(h)).length };
        };
        // ks02's binding with its address line changed: neither of its signatures covers the new text.
        const moved = { ...binding.envelope, record: binding.envelope.record.replace(input.address, plain) };
        for (const events of floods(plain, moved)) {
            expect(await judgeWith(plain, events)).toEqual({ verdict: { accept: true, reason: 'unbound' }, flooded: 0 });
        }
        // The control: the binding as signed, under its own address, has every proof checked, and the flood leaves it unread.
        for (const events of floods(input.address, binding.envelope)) {
            expect(await judgeWith(input.address, events)).toEqual({ verdict: { accept: false, reason: 'unread' }, flooded: TAG_HEADER_READS });
        }
    });

    it("keeps under an address's tag a copy only an issuer signed when the judge passes that issuer, and not without", async () => {
        const ks04 = byId('ks04');
        const own = ks04.input ?? ks04.cases[0].input;
        const t = D_TAG_PREFIX + own.address;
        const issuer = /^issuer: (\S+)$/m.exec(own.lookup.records[1].envelope.record)![1]!;
        const { events, roots } = served(t, own.lookup.records);
        const { headers } = chainOf(roots);
        const src = relaySource({ headers, relays: RELAYS, query: relaysHolding(events) });
        // The records each kept copy carries, in any order.
        const kept = async (issuers?: Promise<readonly string[]>) =>
            (await src.read(t, issuers)).records.map((r) => (r.envelope as { record: string }).record).sort();
        const [binding, retire] = own.lookup.records.map((r: Any) => r.envelope.record as string);
        expect(await kept(Promise.resolve([issuer]))).toEqual([binding, retire].sort());
        expect(await kept()).toEqual([binding]);
        expect(await kept(Promise.reject(new Error('no walk')))).toEqual([binding]);
    });

    it('asks a relay listed twice, in any spelling, once', async () => {
        const asked: string[] = [];
        const query = async (_f: Filter, relays: readonly string[]) => {
            asked.push(relays[0]!);
            return { events: [], relayStatus: [{ relay: relays[0]!, eose: true, events: 0, rejected: 0 }] };
        };
        const { headers } = chainOf({});
        const relays = ['wss://a.example', 'WSS://A.EXAMPLE/', 'wss://a.example:443', ' wss://a.example ', 'wss://b.example'];
        expect((await relaySource({ headers, relays, query }).read(tag)).complete).toBe(true);
        expect(asked).toEqual(['wss://a.example', 'wss://b.example']);
    });

    it('asks a relay with a path once, with or without its trailing slash, and keeps the path apart from the host', async () => {
        const asked: string[] = [];
        const query = async (_f: Filter, relays: readonly string[]) => {
            asked.push(relays[0]!);
            return { events: [], relayStatus: [{ relay: relays[0]!, eose: true, events: 0, rejected: 0 }] };
        };
        const { headers } = chainOf({});
        const relays = [
            'wss://c.example/nostr',
            'wss://c.example/nostr/',
            'WSS://C.EXAMPLE:443/nostr//',
            'wss://c.example',
            'wss://c.example/Nostr',
        ];
        expect((await relaySource({ headers, relays, query }).read(tag)).complete).toBe(true);
        // The path is the relay's own, so another case of it is another relay, as a pool reads it.
        expect(asked).toEqual(['wss://c.example/nostr', 'wss://c.example', 'wss://c.example/Nostr']);
    });

    it('drops an event whose signature does not verify or that is not under the tag', async () => {
        const [binding] = input.lookup.records;
        const forged = { ...event(tag, binding.envelope), sig: '00'.repeat(64) };
        const other = event(D_TAG_PREFIX + 'bc1qother', binding.envelope);
        const query = async (_f: Filter, relays: readonly string[]) => ({
            events: [forged, other],
            relayStatus: [{ relay: relays[0]!, eose: true, events: 2, rejected: 0 }],
        });
        const { headers } = chainOf({});
        expect((await relaySource({ headers, relays: RELAYS, query }).read(tag)).records).toEqual([]);
    });

    it("gives a block's hash from its header, undefined where the chain has none, and throws where it gave no answer", async () => {
        const root = '22'.repeat(32);
        const { headers } = chainOf({ 5: root }, [6]);
        const src = relaySource({ headers, relays: RELAYS, query: relaysHolding([]) });
        expect(await src.blockHash(5)).toBe(blockHashOf(headerWith(root)));
        expect(await src.blockHash(7)).toBeUndefined();
        const short = relaySource({ headers: { getHeaderAt: async () => new Uint8Array(79) }, relays: RELAYS, query: relaysHolding([]) });
        expect(await short.blockHash(5)).toBeUndefined();
        await expect(Promise.resolve(src.blockHash(6))).rejects.toThrow('explorer down');
    });
});

describe('relaySource page sizes', () => {
    const ks02 = byId('ks02');
    const input = ks02.input ?? ks02.cases[0].input;
    const tag = D_TAG_PREFIX + input.address;

    it("asks each relay's page size once, as the read starts, before any relay has answered", async () => {
        const { events, roots } = served(tag, input.lookup.records);
        const { headers } = chainOf(roots);
        let open!: () => void;
        const gate = new Promise<void>((r) => (open = r));
        const held = relaysHolding(events);
        const query = async (f: Filter, relays: readonly string[]) => {
            await gate;
            return held(f, relays);
        };
        const asked: string[] = [];
        const maxLimit = async (relay: string) => {
            asked.push(relay);
            return 500;
        };
        const read = relaySource({ headers, relays: RELAYS, query, maxLimit }).read(tag);
        await new Promise((r) => setTimeout(r, 0));
        expect(asked).toEqual(RELAYS);
        open();
        expect((await read).complete).toBe(true);
        expect(asked).toEqual(RELAYS);
    });

    it('cuts off a relay that sent the tag and declares a page size under MIN_PAGE, so three such leave it short of the floor', async () => {
        const { events, roots } = served(tag, input.lookup.records);
        const { headers } = chainOf(roots);
        const at = (small: string[]) =>
            relaySource({ headers, relays: RELAYS, query: relaysHolding(events), maxLimit: async (u) => (small.includes(u) ? MIN_PAGE - 1 : MIN_PAGE) }).read(tag);
        expect((await at(RELAYS.slice(0, 2))).complete).toBe(true);
        expect((await at(RELAYS.slice(0, 3))).complete).toBe(false);
    });

    it('takes a page size that fails as none declared, and leaves no rejection unheard, even for a relay that never answers', async () => {
        const { events, roots } = served(tag, input.lookup.records);
        const { headers } = chainOf(roots);
        const unheard: unknown[] = [];
        const hear = (e: unknown) => unheard.push(e);
        process.on('unhandledRejection', hear);
        try {
            const maxLimit = async (): Promise<number | undefined> => {
                throw new Error('NIP-11 down');
            };
            const held = relaysHolding(events);
            // The first relay answers nothing at all, so the read never asks its page size again.
            const query = async (f: Filter, relays: readonly string[]) => {
                await new Promise((r) => setTimeout(r, 5));
                return relays[0] === RELAYS[0] ? { events: [] } : held(f, relays);
            };
            const lookup = await relaySource({ headers, relays: RELAYS, query, maxLimit }).read(tag);
            expect(lookup.complete).toBe(true);
            await new Promise((r) => setTimeout(r, 10));
            expect(unheard).toEqual([]);
        } finally {
            process.off('unhandledRejection', hear);
        }
    });

    it("reads no NIP-11 document for a pool of your own given no maxLimit, as readRelays doesn't", async () => {
        const { events, roots } = served(tag, input.lookup.records);
        const { headers } = chainOf(roots);
        const fetch = vi.fn(async () => new Response('{}'));
        vi.stubGlobal('fetch', fetch);
        try {
            expect((await relaySource({ headers, relays: RELAYS, query: relaysHolding(events) }).read(tag)).complete).toBe(true);
            expect(fetch).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("asks each relay's NIP-11 document before opening any socket when it reads the relays itself", async () => {
        // relayMaxLimit keeps a page size for the process, so these relays are this test's own.
        const relays = RELAYS.map((u) => u.replace('.example', '-nip11.example'));
        const log: string[] = [];
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string) => {
                log.push('nip11 ' + url);
                return new Response(JSON.stringify({ limitation: { max_limit: 500 } }));
            }),
        );
        vi.stubGlobal(
            'WebSocket',
            class {
                constructor(url: string) {
                    log.push('socket ' + url);
                    throw new Error('no network in tests');
                }
            },
        );
        try {
            const lookup = await relaySource({ headers: chainOf({}).headers, relays, timeoutMs: 200 }).read(tag);
            expect(lookup.complete).toBe(false);
            expect(log.slice(0, relays.length)).toEqual(relays.map((u) => 'nip11 ' + u.replace('wss:', 'https:')));
            expect(log.filter((l) => l.startsWith('socket ')).length).toBeGreaterThanOrEqual(relays.length);
        } finally {
            vi.unstubAllGlobals();
        }
    });
});

describe('relaySource since', () => {
    const ks02 = byId('ks02');
    const taken = ks02.input ?? ks02.cases[0].input;
    const ks04 = byId('ks04');
    const retired = ks04.input ?? ks04.cases[0].input;
    const sinceOf = (r: Any) => Number(/^since_height: (\d+)$/m.exec(r.envelope.record)![1]);
    const tick = () => new Promise((go) => setTimeout(go, 5));
    /** relaysHolding, but every relay after the first waits for the gate. */
    function gated(held: NostrEvent[]) {
        let open!: () => void;
        const shut = new Promise<void>((go) => (open = go));
        const all = relaysHolding(held);
        return {
            open,
            query: async (f: Filter, relays: readonly string[]) => {
                if (relays[0] !== RELAYS[0]) await shut;
                return all(f, relays);
            },
        };
    }
    /** What a read returns, with the since heights it named and when. */
    async function readWith(tag: string, records: Any[], o: { issuers?: Promise<readonly string[]>; since?: (h: number) => void } = {}) {
        const { events, roots } = served(tag, records);
        const { headers } = chainOf(roots);
        return relaySource({ headers, relays: RELAYS, query: relaysHolding(events) }).read(tag, o.issuers, o.since);
    }

    it("names each since block of a copy its address signed while relays still answer, once, and returns what it would without", async () => {
        const tag = D_TAG_PREFIX + taken.address;
        const { events, roots } = served(tag, taken.lookup.records);
        const { headers } = chainOf(roots);
        const g = gated(events);
        const named: number[] = [];
        const read = relaySource({ headers, relays: RELAYS, query: g.query }).read(tag, undefined, (h) => named.push(h));
        await tick();
        const heights = taken.lookup.records.filter((r: Any) => 'address_sig' in r.envelope).map(sinceOf);
        expect(heights).toEqual([977000, 977100]);
        expect([...named].sort()).toEqual(heights);
        g.open();
        const lookup = await read;
        expect(named.sort()).toEqual(heights);
        expect(lookup).toEqual(await readWith(tag, taken.lookup.records));
    });

    it('names the since block of a copy only an issuer signed once the issuers arrive, and of a copy no key signed never', async () => {
        const tag = D_TAG_PREFIX + retired.address;
        const issuer = /^issuer: (\S+)$/m.exec(retired.lookup.records[1].envelope.record)![1]!;
        const [binding, retire] = retired.lookup.records.map(sinceOf);
        expect([binding, retire]).toEqual([977000, 977100]);
        const { events, roots } = served(tag, retired.lookup.records);
        const g = gated(events);
        let give!: (k: readonly string[]) => void;
        const issuers = new Promise<readonly string[]>((go) => (give = go));
        const named: number[] = [];
        const read = relaySource({ headers: chainOf(roots).headers, relays: RELAYS, query: g.query }).read(tag, issuers, (h) => named.push(h));
        await tick();
        expect(named).toEqual([binding]);
        give([issuer]);
        await tick();
        expect(named).toEqual([binding, retire]);
        g.open();
        expect((await read).records).toHaveLength(2);

        // The binding with its address line changed: neither signature covers the new text.
        const plain = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
        const moved = { envelope: { ...taken.lookup.records[0].envelope, record: taken.lookup.records[0].envelope.record.replace(taken.address, plain) } };
        const none: number[] = [];
        const lookup = await readWith(D_TAG_PREFIX + plain, [moved], { issuers: Promise.resolve([issuer]), since: (h) => none.push(h) });
        expect(none).toEqual([]);
        expect(lookup.records).toEqual([]);
    });

    it('names nothing after the read ends, though the issuers arrive after it', async () => {
        const tag = D_TAG_PREFIX + retired.address;
        const issuer = /^issuer: (\S+)$/m.exec(retired.lookup.records[1].envelope.record)![1]!;
        let give!: (k: readonly string[]) => void;
        const issuers = new Promise<readonly string[]>((go) => (give = go));
        const named: number[] = [];
        const read = readWith(tag, retired.lookup.records, { issuers, since: (h) => named.push(h) });
        // Every relay has answered: the read waits on the issuers alone.
        await tick();
        give([issuer]);
        expect((await read).records).toHaveLength(2);
        await tick();
        expect(named).toEqual([977000]);
    });

    it("looks only at the tag's own pages, not at the page-size probe's, which reads every tag", async () => {
        const tag = D_TAG_PREFIX + taken.address;
        const { events, roots } = served(tag, taken.lookup.records);
        // A full page at one second, then nothing below it: readPages asks the probe whether that second held more.
        const junk = event(tag, { note: 'a stranger' }, 1_790_000_500);
        const asked: Filter[] = [];
        const query = async (f: Filter, relays: readonly string[]) => {
            asked.push(f);
            const sent = !f['#t'] ? events : f.until === undefined ? Array<NostrEvent>(MIN_PAGE).fill(junk) : [];
            return { events: sent, relayStatus: [{ relay: relays[0]!, eose: true, events: sent.length, rejected: 0 }] };
        };
        const named: number[] = [];
        await relaySource({ headers: chainOf(roots).headers, relays: RELAYS, query }).read(tag, undefined, (h) => named.push(h));
        expect(asked.some((f) => !f['#t'])).toBe(true);
        expect(named).toEqual([]);
    });

    it(`checks at most ${EARLY_LOOKS} events early, and the read itself is left whole`, async () => {
        const tag = D_TAG_PREFIX + taken.address;
        const [binding] = taken.lookup.records;
        // Newest first, as relays send them: the strangers' events, then the binding.
        const junk = Array.from({ length: EARLY_LOOKS }, (_, i) => event(tag, { note: i }, 1_790_000_100 - i));
        const real = served(tag, [binding]);
        const named: number[] = [];
        const lookup = await relaySource({ headers: chainOf(real.roots).headers, relays: RELAYS, query: relaysHolding([...junk, ...real.events]) }).read(
            tag,
            undefined,
            (h) => named.push(h)
        );
        expect(named).toEqual([]);
        expect(lookup.records.map((r) => r.envelope)).toEqual([real.events.map((e) => JSON.parse(e.content))[0]]);
    });

    it('leaves the read as it is when since throws', async () => {
        const tag = D_TAG_PREFIX + taken.address;
        const thrown = await readWith(tag, taken.lookup.records, {
            since: () => {
                throw new Error('a caller of its own');
            },
        });
        expect(thrown).toEqual(await readWith(tag, taken.lookup.records));
        expect(thrown.complete).toBe(true);
    });

    it('checks each event and each signature once, whether it looked early or not', async () => {
        const tag = D_TAG_PREFIX + retired.address;
        const issuer = /^issuer: (\S+)$/m.exec(retired.lookup.records[1].envelope.record)![1]!;
        const counted = async (since?: (h: number) => void) => {
            counts.events = 0;
            counts.signatures = 0;
            const lookup = await readWith(tag, retired.lookup.records, { issuers: Promise.resolve([issuer]), ...(since ? { since } : {}) });
            return { lookup, events: counts.events, signatures: counts.signatures };
        };
        const without = await counted();
        expect(without.events).toBeGreaterThan(0);
        expect(without.signatures).toBeGreaterThan(0);
        expect(await counted(() => undefined)).toEqual(without);
    });
});
