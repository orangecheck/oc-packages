import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { closeRelayPool, configureRelayPool } from '@orangecheck/nostr-core';
import type { BlockHeaderSource } from '@orangecheck/stamp-ots';

import { D_TAG_PREFIX } from '../src/records';
import { PROCESS_POOL_IDLE_MS, relaySource } from '../src/relay-source';

const ISSUER = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const headers: BlockHeaderSource = { getHeaderAt: async () => null };

/** A fake relay per URL: sockets dialled, subscriptions asked, and how it answers. */
interface Relay {
    connections: number;
    reqs: number;
    refuseFirst: number;
    hold: boolean;
    sockets: FakeSocket[];
}
const relays = new Map<string, Relay>();
function relay(url: string, cfg: Partial<Relay> = {}): Relay {
    const r: Relay = { connections: 0, reqs: 0, refuseFirst: 0, hold: false, sockets: [], ...cfg };
    relays.set(url, r);
    return r;
}

class FakeSocket {
    onopen: (() => void) | null = null;
    onmessage: ((ev: { data: string }) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;
    onclose: (() => void) | null = null;
    closed = false;
    private readonly r: Relay;
    private readonly held: string[] = [];
    constructor(readonly url: string) {
        this.r = relays.get(url)!;
        this.r.connections++;
        this.r.sockets.push(this);
        queueMicrotask(() => {
            if (this.r.connections <= this.r.refuseFirst) {
                // A 429 at the handshake: error, then close, never open.
                this.onerror?.({});
                this.onclose?.();
            } else this.onopen?.();
        });
    }
    send(raw: string) {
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
const read = (urls: string[], address = ISSUER, since?: (h: number) => void) =>
    relaySource({ issuer: ISSUER, headers, relays: urls, timeoutMs: 1000 }).read(D_TAG_PREFIX + address, undefined, since);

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

    it('adds no redial after a refused handshake and skips no relay that refused', async () => {
        const urls = fresh('refused');
        const rs = urls.map((u, i) => relay(u, { refuseFirst: i === 0 ? 1 : 0 }));
        const first = await read(urls);
        // Four of five answered: the floor, as fresh sockets would read it.
        expect(first.complete).toBe(true);
        expect(rs[0]!.connections).toBe(1);
        expect(rs[0]!.reqs).toBe(0);
        await read(urls);
        expect(rs[0]!.connections).toBe(2);
        expect(rs[0]!.reqs).toBeGreaterThan(0);
    });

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
