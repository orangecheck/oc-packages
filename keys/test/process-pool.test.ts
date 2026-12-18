import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { closeRelayPool, configureRelayPool } from '@orangecheck/nostr-core';
import type { BlockHeaderSource } from '@orangecheck/stamp-ots';

import { hostKeyHolder } from '../src/host';
import { D_TAG_PREFIX } from '../src/records';
import { relayJudge } from '../src/read';
import { PROCESS_POOL_IDLE_MS, relaySource } from '../src/relay-source';
import type { KeyHolderRuleLine } from '../src/rule';

const ISSUER = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const headers: BlockHeaderSource = { getHeaderAt: async () => null };

/** A fake relay per URL: sockets dialled, subscriptions asked, and how it answers. */
interface Relay {
    connections: number;
    reqs: number;
    /** How many handshakes, from the first, it refuses; `refuseAfterMs` after the dial. */
    refuseFirst: number;
    refuseAfterMs: number;
    /** Handshakes it refuses by number, the first dial being 1. */
    refuseAt: number[];
    /** Past its refusals, a handshake that never completes and never fails. */
    dead: boolean;
    /** A socket takes sends only in the request that opened it, as on Cloudflare Workers. */
    requestBound: boolean;
    hold: boolean;
    sockets: FakeSocket[];
    dials: number[];
    refusedAt: number[];
}
const relays = new Map<string, Relay>();
function relay(url: string, cfg: Partial<Relay> = {}): Relay {
    const r: Relay = {
        connections: 0,
        reqs: 0,
        refuseFirst: 0,
        refuseAfterMs: 0,
        refuseAt: [],
        dead: false,
        requestBound: false,
        hold: false,
        sockets: [],
        dials: [],
        refusedAt: [],
        ...cfg,
    };
    relays.set(url, r);
    return r;
}

/** The request now running, for a relay whose sockets are bound to one. */
let request = 0;

class FakeSocket {
    onopen: (() => void) | null = null;
    onmessage: ((ev: { data: string }) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;
    onclose: (() => void) | null = null;
    closed = false;
    private readonly r: Relay;
    private readonly held: string[] = [];
    private readonly request = request;
    constructor(readonly url: string) {
        this.r = relays.get(url)!;
        const n = ++this.r.connections;
        this.r.sockets.push(this);
        this.r.dials.push(Date.now());
        if (n <= this.r.refuseFirst || this.r.refuseAt.includes(n)) {
            const refuse = () => {
                // A 429 at the handshake: error, then close, never open.
                this.r.refusedAt.push(Date.now());
                this.onerror?.({});
                this.onclose?.();
            };
            if (this.r.refuseAfterMs > 0) setTimeout(refuse, this.r.refuseAfterMs);
            else queueMicrotask(refuse);
        } else if (!this.r.dead) queueMicrotask(() => this.onopen?.());
    }
    send(raw: string) {
        if (this.r.requestBound && this.request !== request) throw new Error('Cannot perform I/O on behalf of a different request.');
        const frame = JSON.parse(raw) as unknown[];
        if (frame[0] !== 'REQ') return;
        this.r.reqs++;
        const sub = frame[1] as string;
        if (this.r.hold) this.held.push(sub);
        else queueMicrotask(() => this.eose(sub));
    }
    eose(sub: string) {
        if (!this.closed) this.onmessage?.({ data: JSON.stringify(['EOSE', sub]) });
    }
    release() {
        for (const sub of this.held.splice(0)) this.eose(sub);
    }
    close() {
        this.closed = true;
    }
}

/** Five relays of this test's own: the process's pool outlives each test. */
const fresh = (name: string) => [1, 2, 3, 4, 5].map((i) => `wss://${name}-${i}.example`);
const read = (urls: string[], address = ISSUER, since?: (h: number) => void, timeoutMs = 1000) =>
    relaySource({ issuer: ISSUER, headers, relays: urls, timeoutMs }).read(D_TAG_PREFIX + address, undefined, since);
const ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';

beforeEach(() => {
    relays.clear();
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ limitation: { max_limit: 500 } })));
});

afterEach(() => {
    vi.useRealTimers();
    configureRelayPool({ enabled: false });
    vi.unstubAllGlobals();
});

describe('relaySource with no query of its own', () => {
    it("shares one socket per relay among a process's reads, across sources and calls, when the page's pool is off", async () => {
        const urls = fresh('shared');
        const rs = urls.map((u) => relay(u));
        // The second as the judge reads, naming since blocks as pages come in.
        const both = await Promise.all([read(urls), read(urls, 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', () => undefined)]);
        expect(both.every((l) => l.complete)).toBe(true);
        expect((await read(urls)).complete).toBe(true);
        expect(rs.map((r) => r.connections)).toEqual([1, 1, 1, 1, 1]);
        expect(rs.every((r) => r.reqs >= 3)).toBe(true);
    });

    it(`dials afresh once a socket sat idle ${PROCESS_POOL_IDLE_MS / 1000} s by the clock`, async () => {
        const urls = fresh('idle');
        const rs = urls.map((u) => relay(u));
        await read(urls);
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(Date.now() + PROCESS_POOL_IDLE_MS - 1000);
        await read(urls);
        expect(rs.map((r) => r.connections)).toEqual([1, 1, 1, 1, 1]);
        vi.setSystemTime(Date.now() + PROCESS_POOL_IDLE_MS + 1);
        expect((await read(urls)).complete).toBe(true);
        expect(rs.map((r) => r.connections)).toEqual([2, 2, 2, 2, 2]);
    });

    it('keeps a socket idle well under the 55 s a default relay gave an unanswered ping before it dropped the socket', () => {
        // relay.primal.net, 2026-12-09: pinged at 56.1 s, closed at 111.8 s; relay.ochk.io waited 65 s, nos.lol past 300 s.
        expect(PROCESS_POOL_IDLE_MS).toBeLessThanOrEqual(55_000 / 2);
    });

    it("reads through the page's pool in a page that shares one", async () => {
        configureRelayPool({ enabled: true });
        const urls = fresh('page');
        const rs = urls.map((u) => relay(u));
        expect((await read(urls)).complete).toBe(true);
        // Closing the page's pool closes these sockets: they are its own.
        closeRelayPool();
        expect(rs.every((r) => r.sockets.length === 1 && r.sockets[0]!.closed)).toBe(true);
    });

    it('dials a relay that refused the handshake once more half a second later, and counts its answer', async () => {
        // Two relays never answer, as relay.primal.net did not on 2026-12-09, so the floor of three needs every other one.
        const urls = fresh('redial');
        const rs = urls.map((u, i) => relay(u, { refuseFirst: i === 0 ? 1 : 0, dead: i === 1 || i === 2 }));
        expect((await read(urls)).complete).toBe(true);
        expect(rs[0]!.connections).toBe(2);
        expect(rs[0]!.reqs).toBeGreaterThan(0);
        const wait = rs[0]!.dials[1]! - rs[0]!.refusedAt[0]!;
        expect(wait).toBeGreaterThanOrEqual(499);
        expect(wait).toBeLessThan(900);
    });

    it('dials a relay that refused twice no more in that read, which ends at its second refusal', async () => {
        // nostr-core's own 4 s deadline: room for a redial every half second, were more than one allowed.
        const urls = fresh('twice');
        const rs = urls.map((u, i) => relay(u, { refuseFirst: i === 0 ? 2 : 0 }));
        const start = Date.now();
        const lookup = await read(urls, ISSUER, undefined, 4000);
        expect(Date.now() - start).toBeLessThan(2000);
        expect(lookup.complete).toBe(true);
        expect(rs[0]!.connections).toBe(2);
        expect(rs[0]!.reqs).toBe(0);
    });

    it('gives a relay that refuses again after its socket opened its own redial, as after a frozen process sat idle', async () => {
        // Dial 1 is refused and dial 2 opens; past the idle window by the clock the next read dials again: 3 is refused, 4 opens.
        const urls = fresh('again-idle');
        const rs = urls.map((u, i) => relay(u, { refuseAt: i === 0 ? [1, 3] : [], dead: i === 1 || i === 2 }));
        expect((await read(urls)).complete).toBe(true);
        expect(rs[0]!.connections).toBe(2);
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(Date.now() + PROCESS_POOL_IDLE_MS + 1);
        expect((await read(urls)).complete).toBe(true);
        expect(rs[0]!.connections).toBe(4);
    });

    it('makes no redial when the read deadline leaves less than half a second after the refusal', async () => {
        // Refused at 3.6 s of a 4 s read: a redial at 4.1 s could not be read, so the relay ends at its refusal.
        const urls = fresh('no-room');
        const rs = urls.map((u, i) => relay(u, { refuseFirst: i === 0 ? 1 : 0, refuseAfterMs: 3_600 }));
        const start = Date.now();
        const lookup = await read(urls, ISSUER, undefined, 4000);
        // Waiting out the deadline ends at 4 s at the earliest, however busy the box; ending at the refusal ends before it.
        expect(Date.now() - start).toBeLessThan(3_950);
        expect(lookup.complete).toBe(true);
        expect(rs[0]!.connections).toBe(1);
    }, 10_000);

    it('skips no relay that refused: the next read dials it again and counts it', async () => {
        const urls = fresh('again');
        const rs = urls.map((u, i) => relay(u, { refuseFirst: i === 0 ? 2 : 0 }));
        await read(urls);
        expect(rs[0]!.connections).toBe(2);
        expect((await read(urls)).complete).toBe(true);
        expect(rs[0]!.connections).toBe(3);
        expect(rs[0]!.reqs).toBeGreaterThan(0);
    });

    it("ends a late refusal's redial inside the read deadline, so a site's judgment stays inside its 5 s budget", async () => {
        // Two dead relays, and one that refuses at 2.5 s and whose redial never completes: the read waits out 4 s, no more.
        // The refusal sits a second clear of the 3.5 s past which no redial fits, so a busy box's late timer still redials.
        const urls = fresh('late');
        const rs = urls.map((u, i) => relay(u, { dead: i <= 2, refuseFirst: i === 1 ? 1 : 0, refuseAfterMs: 2_500 }));
        let line: KeyHolderRuleLine | undefined;
        const judge = await hostKeyHolder({
            rule: 'report',
            issuer: ISSUER,
            surface: 'pool_test',
            budgetMs: 5_000,
            relays: urls,
            headers,
            log: (l) => (line = l),
        });
        await judge!(ADDRESS);
        expect(rs[1]!.connections).toBe(2);
        expect(rs[1]!.dials[1]! - rs[1]!.refusedAt[0]!).toBeGreaterThanOrEqual(499);
        expect(line).toMatchObject({ key_holder: 'unread', timed_out: false, budget_ms: 5_000 });
        expect(line!.judge_ms).toBeGreaterThanOrEqual(3_950);
        expect(line!.judge_ms).toBeLessThan(5_000);
    }, 10_000);

    it('gives a read that finds every subscription on a socket taken a socket of its own, so none waits', async () => {
        const urls = fresh('full');
        const rs = urls.map((u) => relay(u, { hold: true }));
        const reads = Array.from({ length: 11 }, (_, i) => read(urls, `bc1q${String(i).padStart(38, 'q')}`));
        await new Promise((go) => setTimeout(go, 20));
        expect(rs.map((r) => r.reqs)).toEqual([11, 11, 11, 11, 11]);
        expect(rs.map((r) => r.connections)).toEqual([2, 2, 2, 2, 2]);
        for (const r of rs) for (const s of r.sockets) s.release();
        expect((await Promise.all(reads)).every((l) => l.complete)).toBe(true);
    });
});

describe('relaySource where a socket belongs to the request that opened it', () => {
    /** Each NIP-11 read asked, by relay; each answers once `open` is called. */
    const sizes = () => {
        const asked: string[] = [];
        let open!: () => void;
        const gate = new Promise<void>((r) => (open = r));
        vi.stubGlobal('fetch', async (u: string) => {
            asked.push(String(u));
            await gate;
            return new Response(JSON.stringify({ limitation: { max_limit: 500 } }));
        });
        return { asked, open };
    };

    it("reads each relay's page size once a call on Workers, shared by its tags, and not again once read", async () => {
        vi.stubGlobal('WebSocketPair', class {});
        const urls = fresh('workers-sizes');
        urls.forEach((u) => relay(u, { requestBound: true }));
        const { asked, open } = sizes();
        const { judge } = relayJudge({ issuer: ISSUER, headers, relays: urls, timeoutMs: 3_000 });
        const first = judge(ADDRESS);
        await vi.waitFor(() => expect(asked).toHaveLength(5));
        open();
        expect((await first).reason).not.toBe('unread');
        expect([...asked].sort()).toEqual(urls.map((u) => u.replace('wss:', 'https:')).sort());
        request++;
        expect((await judge(ADDRESS)).reason).not.toBe('unread');
        expect(asked).toHaveLength(5);
    });

    it("asks a caller's own maxLimit on Workers, and reads no NIP-11 itself", async () => {
        vi.stubGlobal('WebSocketPair', class {});
        const urls = fresh('workers-own-sizes');
        urls.forEach((u) => relay(u, { requestBound: true }));
        const { asked, open } = sizes();
        open();
        const own: string[] = [];
        const maxLimit = async (u: string) => (own.push(u), 500);
        expect((await relayJudge({ issuer: ISSUER, headers, relays: urls, timeoutMs: 3_000, maxLimit }).judge(ADDRESS)).reason).not.toBe('unread');
        expect(new Set(own)).toEqual(new Set(urls));
        expect(asked).toEqual([]);
    });

    it('lets two calls at once on Workers each read the page sizes, never one waiting on the other', async () => {
        vi.stubGlobal('WebSocketPair', class {});
        const urls = fresh('workers-two');
        urls.forEach((u) => relay(u, { requestBound: true }));
        const { asked, open } = sizes();
        const { judge } = relayJudge({ issuer: ISSUER, headers, relays: urls, timeoutMs: 3_000 });
        const both = Promise.all([judge(ADDRESS), judge(ADDRESS)]);
        // Each call's own five, asked before either is answered.
        await vi.waitFor(() => expect(asked).toHaveLength(10));
        open();
        expect((await both).map((v) => v.reason)).not.toContain('unread');
        expect(new Set(urls.map((u) => asked.filter((a) => a === u.replace('wss:', 'https:')).length))).toEqual(new Set([2]));
    });

    it("leaves a later request's read short through the process's pool, without a Workers signal", async () => {
        const urls = fresh('bound');
        urls.forEach((u) => relay(u, { requestBound: true }));
        expect((await read(urls)).complete).toBe(true);
        request++;
        expect((await read(urls, ISSUER, undefined, 300)).complete).toBe(false);
    });

    it.each([
        ['navigator.userAgent', () => vi.stubGlobal('navigator', { userAgent: 'Cloudflare-Workers' })],
        ['WebSocketPair', () => vi.stubGlobal('WebSocketPair', class {})],
    ])('dials its own sockets for each read on Cloudflare Workers, told by %s', async (by, workers) => {
        workers();
        const urls = fresh(`workers-${by.length}`);
        const rs = urls.map((u) => relay(u, { requestBound: true }));
        expect((await read(urls)).complete).toBe(true);
        request++;
        const t0 = Date.now();
        expect((await read(urls, ISSUER, undefined, 3_000)).complete).toBe(true);
        expect(Date.now() - t0).toBeLessThan(1_000);
        expect(rs.map((r) => r.connections)).toEqual([2, 2, 2, 2, 2]);
    });

    it("shares one socket per relay among one judge call's reads on Cloudflare Workers, closed when the call ends", async () => {
        vi.stubGlobal('WebSocketPair', class {});
        const urls = fresh('workers-call');
        const rs = urls.map((u) => relay(u, { requestBound: true }));
        const { judge, judgeMany } = relayJudge({ issuer: ISSUER, headers, relays: urls, timeoutMs: 3_000 });
        const first = await judge(ADDRESS);
        expect(first.reason).not.toBe('unread');
        // The issuer's tag and the address's: two subscriptions, one socket a relay, under the runtime's six.
        expect(rs.map((r) => [r.connections, r.reqs])).toEqual(urls.map(() => [1, 2]));
        expect(rs.flatMap((r) => r.sockets).every((s) => s.closed)).toBe(true);
        // A later request's call dials afresh and reads in full: no socket outlives the call that opened it.
        request++;
        const t0 = Date.now();
        expect(await judge(ADDRESS)).toEqual(first);
        expect(Date.now() - t0).toBeLessThan(1_000);
        expect(rs.map((r) => r.connections)).toEqual([2, 2, 2, 2, 2]);
        // A batch: the issuer's tag and each address's, three subscriptions on the call's one socket a relay.
        request++;
        const batch = await judgeMany([ISSUER, ADDRESS].map((address) => ({ address })));
        expect(batch.map((v) => v.reason)).not.toContain('unread');
        expect(rs.map((r) => [r.connections, r.reqs])).toEqual(urls.map(() => [3, 7]));
    });

    it("redials a relay that refused the handshake once within a call on Workers, as the process's pool does", async () => {
        vi.stubGlobal('WebSocketPair', class {});
        const urls = fresh('workers-redial');
        const rs = urls.map((u, i) => relay(u, { requestBound: true, refuseFirst: i === 0 ? 1 : 0 }));
        expect((await relayJudge({ issuer: ISSUER, headers, relays: urls, timeoutMs: 3_000 }).judge(ADDRESS)).reason).not.toBe('unread');
        // Refused, dialled once more half a second later, and both tags asked on the one socket that opened.
        expect(rs[0]!.connections).toBe(2);
        expect(rs[0]!.dials[1]! - rs[0]!.refusedAt[0]!).toBeGreaterThanOrEqual(499);
        expect(rs[0]!.reqs).toBe(2);
        expect(rs.slice(1).map((r) => r.connections)).toEqual([1, 1, 1, 1]);
    });

    it("reads a caller's own query on Workers, with no socket of its own", async () => {
        vi.stubGlobal('WebSocketPair', class {});
        const urls = fresh('workers-own');
        const rs = urls.map((u) => relay(u, { requestBound: true }));
        const tags: string[] = [];
        const query = async (f: { '#t'?: string[] }, asked: readonly string[]) => {
            tags.push(...(f['#t'] ?? []));
            return { events: [], relayStatus: asked.map((r) => ({ relay: r, eose: true, events: 0, rejected: 0 })) };
        };
        const v = await relayJudge({ issuer: ISSUER, headers, relays: urls, timeoutMs: 3_000, query: query as never }).judge(ADDRESS);
        expect(v.reason).not.toBe('unread');
        expect([...new Set(tags)].sort()).toEqual([D_TAG_PREFIX + ADDRESS, 'oc-attest-key-issuer'].sort());
        expect(rs.map((r) => r.connections)).toEqual([0, 0, 0, 0, 0]);
    });

    it("leaves a call off Workers on the process's pool: one socket a relay, kept open for the next", async () => {
        const urls = fresh('node-call');
        const rs = urls.map((u) => relay(u));
        expect((await relayJudge({ issuer: ISSUER, headers, relays: urls, timeoutMs: 3_000 }).judge(ADDRESS)).reason).not.toBe('unread');
        // The process's pool, as before: one socket a relay, left open for the next call.
        expect(rs.map((r) => r.connections)).toEqual([1, 1, 1, 1, 1]);
        expect(rs.flatMap((r) => r.sockets).some((s) => s.closed)).toBe(false);
    });
});
