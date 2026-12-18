// The read behind @orangecheck/keys/read's relayJudge: a KeyHolderSource over relays and the verifier's own header chain.
import {
    createRelayPool,
    DEFAULT_RELAYS,
    matchFilter,
    queryEvents,
    readRelays,
    relayMaxLimit,
    relayPoolEnabled,
    requestScopedSockets,
    verifyEvent,
    type Filter,
    type NostrEvent,
    type RelayPool,
} from '@orangecheck/nostr-core';
import { blockHashOf, verifiedAnchor, type BlockHeaderSource } from '@orangecheck/stamp-ots';

import { addressSignedWith, handoversReachedWith, ISSUER_TAG, type KeyHolderSource, type SignatureChecks } from './judge';
import { anchorDigest, D_TAG_PREFIX, parseRecord, type Anchored } from './records';

/** Relays that serve a record back before ochk.io counts it published: key records' own write quorum (KEY-HOLDER §9). */
export const WRITE_QUORUM = 3;

/** How many of the relays asked must answer in full before an absence counts: three of five (KEY-HOLDER §7). */
export function readFloor(asked: number): number {
    return Math.max(1, asked - WRITE_QUORUM + 1);
}

/** The most blocks one tag's proofs may read: proofs anyone can publish under a tag cannot read the chain without end. */
export const TAG_HEADER_READS = 16;

/** The most events one read checks as its pages come in, for since blocks the judge can read before the read ends. */
export const EARLY_LOOKS = 64;

type Copy = { envelope: Record<string, unknown> };
type Query = NonNullable<RelaySourceOptions['query']>;

/**
 * How long the process's own relay sockets stay open with nothing on them: well under the 55 s a default relay waited
 * after a ping went unanswered before it dropped the socket (relay.primal.net, 2026-12-09), so a socket a frozen process
 * kept for less than this is still open.
 */
export const PROCESS_POOL_IDLE_MS = 10_000;

/**
 * How long after a refused handshake the process's pool dials that relay once more, as nostr-core's page pool does: a
 * public relay can answer an upgrade with a 429 when one host dials it often (nos.lol and nostr.mom, 2026-12-09), and a
 * second try half a second later often gets through.
 */
const PROCESS_POOL_REDIAL_MS = 500;

let processPool: RelayPool | undefined;

/**
 * The query a read makes when given none: in a page that shares nostr-core's pool, readRelays' own, through that pool;
 * elsewhere one pool for the process, so calls share one socket per relay while it stays open. A relay that refuses the
 * handshake gets one redial, only while the read's deadline leaves room for it, because one refused relay can leave a
 * read short of the floor. What is read and counted is still what fresh sockets read: an answer on the redial is that
 * relay's own answer. No relay that refused is skipped in a later read (no backoff), a read that finds every
 * subscription taken gets a socket of its own, and each record is still read again each call. On Cloudflare Workers no
 * pool: a socket there belongs to the request that opened it, so each read dials its own.
 */
function defaultQuery(): Query | undefined {
    if (relayPoolEnabled() || requestScopedSockets()) return undefined;
    processPool ??= createRelayPool({
        idleMs: PROCESS_POOL_IDLE_MS,
        redialMs: PROCESS_POOL_REDIAL_MS,
        backoffMs: 0,
        overflow: 'direct',
    });
    return processPool.query;
}

export interface RelaySourceOptions {
    /** The first issuer, the address KEY-HOLDER §5 names: the judge's. */
    issuer: string;
    /** The verifier's own header chain, as @orangecheck/stamp-ots reads it. A header read that throws is no answer. */
    headers: BlockHeaderSource;
    /** The relays asked: nostr-core's DEFAULT_RELAYS by default. One listed twice, in any spelling, is asked once. */
    relays?: readonly string[];
    /** When one relay's read, every page of it, is cut off (readRelays' default when absent). */
    timeoutMs?: number;
    /** readRelays' `query`, for a relay pool of your own. Each event it returns is checked again here. */
    query?: NonNullable<Parameters<typeof readRelays>[2]>['query'];
    /** The page size a relay declares (readRelays' `maxLimit`; relayMaxLimit unless you give a `query`), asked as each read starts. */
    maxLimit?: (relay: string) => Promise<number | undefined>;
}

/**
 * `read` and `blockHash` for keyHolderJudge with the same issuer. A tag's read
 * is complete when at least readFloor of the relays asked sent everything they
 * hold under it and the header chain answered for every proof it holds. A copy
 * with no proof, or one that does not check, has anchor null; a proof the chain
 * gave no answer for, or one past TAG_HEADER_READS new blocks, leaves the read
 * short of the floor, never a copy with no anchor. A copy's proof is checked
 * only once a signature gives it standing, and the read holds no other copy:
 * under ISSUER_TAG the hand-overs the issuer reaches, under an address's tag
 * the copies addressSigned keeps for the issuers the judge passes, or for none
 * without. Events anyone can publish with no such key so cost no proof check.
 * A signature does not cover a copy's proof, so anyone can republish a signed
 * record with a proof of their own: one such event, or a flood of events, can
 * leave a tag unread, never with a verdict. Nothing is kept between reads: a
 * tag's read reads each of its blocks once, and `blockHash` reads its header
 * each time, which the judge asks once per block per call. Given `since`, a
 * read passes it the since height of each copy with standing as its pages come
 * in, up to EARLY_LOOKS events checked, so the judge can read that block while
 * relays still answer; what the read returns is the same with or without it.
 */
export function relaySource(o: RelaySourceOptions): KeyHolderSource {
    const relays = distinctRelays(o.relays ?? DEFAULT_RELAYS);
    const ownAsk = o.maxLimit ?? (o.query ? undefined : relayMaxLimit);
    const reader =
        (pick: () => Query | undefined, ask = ownAsk): KeyHolderSource['read'] =>
        async (tag, issuers, since) => {
            const filter: Filter = { kinds: [30078], '#t': [tag] };
            // This read's signature checks and checked events, so a copy the early look checked costs nothing again.
            const checks: SignatureChecks = new Map();
            const events = new WeakMap<object, Copy | null>();
            const copyOf = (e: NostrEvent): Copy | null => {
                if (!e || typeof e !== 'object') return null;
                let c = events.get(e);
                if (c === undefined) {
                    const envelope = verifyEvent(e) && matchFilter(e, filter) ? parsed(e.content) : null;
                    c = envelope === null ? null : { envelope };
                    events.set(e, c);
                }
                return c;
            };
            const standingOf = (copies: readonly Copy[], keys: readonly string[]): Copy[] => {
                if (tag === ISSUER_TAG) return handoversReachedWith(checks, o.issuer, copies);
                if (!tag.startsWith(D_TAG_PREFIX)) return [];
                return addressSignedWith(checks, tag.slice(D_TAG_PREFIX.length), keys, copies);
            };
            const look = since ? earlyLook(copyOf, standingOf, since, issuers) : null;
            const base = pick();
            const query: Query | undefined = look
                ? async (f, rs, ms) => {
                      const res = await (base ?? queryEvents)(f, rs, ms);
                      // The tag's own pages only: the probe for page sizes reads every tag.
                      if (f['#t']) look.page(res?.events);
                      return res;
                  }
                : base;
            // readRelays' page sizes, each asked as the read starts so it runs beside the relay's answer, not after it.
            const declared = new Map(ask ? relays.map((u) => [u, ask(u).catch((): undefined => undefined)] as const) : []);
            const r = await readRelays(filter, relays, {
                ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}),
                ...(query ? { query } : {}),
                ...(ask ? { maxLimit: (u: string) => declared.get(u) ?? ask(u) } : {}),
            }).finally(() => look?.end());
            let complete = r.relayStatus.filter((s) => s.state === 'complete').length >= readFloor(relays.length);
            // This tag's proofs read each block once, and at most TAG_HEADER_READS blocks.
            const blocks = new Map<number, Promise<Uint8Array | null>>();
            const headers: BlockHeaderSource = {
                getHeaderAt: (height) => {
                    let h = blocks.get(height);
                    if (!h) {
                        if (blocks.size >= TAG_HEADER_READS) return Promise.reject(new Error('header reads: bound reached'));
                        h = Promise.resolve().then(() => o.headers.getHeaderAt(height));
                        blocks.set(height, h);
                    }
                    return h;
                },
            };
            const served = r.events.flatMap((e) => {
                const c = copyOf(e);
                return c ? [c] : [];
            });
            const keys = issuers && tag !== ISSUER_TAG && tag.startsWith(D_TAG_PREFIX) ? await issuers.catch((): readonly string[] => []) : [];
            const copies = standingOf(served, keys).map((c) => c.envelope);
            const records: Anchored[] = await Promise.all(
                copies.map(async (envelope) => {
                    const digest = anchorDigest(envelope);
                    const ots = envelope.ots;
                    if (digest === null || typeof ots !== 'string') return { envelope, anchor: null };
                    try {
                        const a = await verifiedAnchor(ots, digest, headers);
                        return { envelope, anchor: a ? { digest, height: a.blockHeight } : null };
                    } catch {
                        complete = false;
                        return { envelope, anchor: null };
                    }
                })
            );
            return { complete, records };
        };
    const read = reader(() => o.query ?? defaultQuery());
    return {
        read,
        // On Cloudflare Workers a socket belongs to the request that opened it: each judge call gets a pool of its own,
        // closed when the call ends, so its reads share one socket per relay and stay inside the runtime's six open
        // connections a request. Each tag is still its own subscription, as it is through the process's pool.
        call: () => {
            if (o.query || !requestScopedSockets()) return { read, end: () => undefined };
            const pool = createRelayPool({ idleMs: PROCESS_POOL_IDLE_MS, redialMs: PROCESS_POOL_REDIAL_MS, backoffMs: 0, overflow: 'direct' });
            // One page-size read per relay a call, its tags sharing it: there nostr-core shares no read under way across requests.
            const asked = new Map<string, Promise<number | undefined>>();
            const ask = (u: string) => {
                let p = asked.get(u);
                if (!p) asked.set(u, (p = relayMaxLimit(u)));
                return p;
            };
            return { read: reader(() => pool.query, o.maxLimit ?? ask), end: () => pool.close() };
        },
        blockHash: async (height) => {
            const h = await o.headers.getHeaderAt(height);
            return h && h.byteLength === 80 ? blockHashOf(h) : undefined;
        },
    };
}

/**
 * A read's look at its pages as they come in: each event checked once, at most EARLY_LOOKS of them, and `since` told
 * each since height a copy with standing names, once; the issuers, once known, give issuer-signed copies standing too.
 * It never throws into the read and stops at the read's end.
 */
function earlyLook(
    copyOf: (e: NostrEvent) => Copy | null,
    standingOf: (copies: readonly Copy[], keys: readonly string[]) => Copy[],
    since: (height: number) => void,
    issuers: Promise<readonly string[]> | undefined
) {
    const ids = new Set<string>();
    const copies: Copy[] = [];
    const named = new Set<number>();
    let keys: readonly string[] = [];
    let done = false;
    const scan = () => {
        try {
            for (const c of standingOf(copies, keys)) {
                const r = parseRecord(c.envelope.record as string);
                if (!r || named.has(r.since.height)) continue;
                named.add(r.since.height);
                since(r.since.height);
            }
        } catch {
            // A look that fails reads nothing early; the read itself is untouched.
        }
    };
    issuers?.then(
        (k) => {
            if (done) return;
            keys = k;
            scan();
        },
        (): void => undefined
    );
    return {
        page(events: unknown) {
            if (done || !Array.isArray(events)) return;
            const before = copies.length;
            try {
                for (const e of events as NostrEvent[]) {
                    if (ids.size >= EARLY_LOOKS) break;
                    const id = e && typeof e === 'object' ? e.id : undefined;
                    if (typeof id !== 'string' || ids.has(id)) continue;
                    ids.add(id);
                    const c = copyOf(e);
                    if (c) copies.push(c);
                }
            } catch {
                // As above.
            }
            if (copies.length > before) scan();
        },
        end() {
            done = true;
        },
    };
}

/** Each relay once, by its URL as a pool tells relays apart: scheme and host in lowercase, no default port or trailing slash. */
export function distinctRelays(relays: readonly string[]): string[] {
    const seen = new Map<string, string>();
    for (const relay of relays) {
        let key = relay.trim();
        try {
            const u = new URL(key);
            key = `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}${u.search}`;
        } catch {
            // Not a URL: asked as given, and twice only when spelled the same.
        }
        if (!seen.has(key)) seen.set(key, relay);
    }
    return [...seen.values()];
}

/** An envelope is a JSON object; anything else under a tag is no record copy. */
function parsed(content: string): Record<string, unknown> | null {
    try {
        const v: unknown = JSON.parse(content);
        return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}
