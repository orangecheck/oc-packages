// The read behind @orangecheck/keys/read's relayJudge: a KeyHolderSource over relays and the verifier's own header chain.
import { DEFAULT_RELAYS, matchFilter, readRelays, relayMaxLimit, verifyEvent, type Filter } from '@orangecheck/nostr-core';
import { blockHashOf, verifiedAnchor, type BlockHeaderSource } from '@orangecheck/stamp-ots';

import { addressSigned, handoversReached, ISSUER_TAG, type KeyHolderSource } from './judge';
import { anchorDigest, D_TAG_PREFIX, type Anchored } from './records';

/** Relays that serve a record back before ochk.io counts it published (README §4). */
export const WRITE_QUORUM = 2;

/** How many of the relays asked must answer in full before an absence counts: four of five (README §4). */
export function readFloor(asked: number): number {
    return Math.max(1, asked - WRITE_QUORUM + 1);
}

/** The most blocks one tag's proofs may read: proofs anyone can publish under a tag cannot read the chain without end. */
export const TAG_HEADER_READS = 16;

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
 * each time, which the judge asks once per block per call.
 */
export function relaySource(o: RelaySourceOptions): KeyHolderSource {
    const relays = distinctRelays(o.relays ?? DEFAULT_RELAYS);
    return {
        read: async (tag, issuers) => {
            const filter: Filter = { kinds: [30078], '#t': [tag] };
            // readRelays' page sizes, each asked as the read starts so it runs beside the relay's answer, not after it.
            const ask = o.maxLimit ?? (o.query ? undefined : relayMaxLimit);
            const declared = new Map(ask ? relays.map((u) => [u, ask(u).catch((): undefined => undefined)] as const) : []);
            const r = await readRelays(filter, relays, {
                ...(o.timeoutMs !== undefined ? { timeoutMs: o.timeoutMs } : {}),
                ...(o.query ? { query: o.query } : {}),
                ...(ask ? { maxLimit: (u: string) => declared.get(u) ?? ask(u) } : {}),
            });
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
                const envelope = verifyEvent(e) && matchFilter(e, filter) ? parsed(e.content) : null;
                return envelope === null ? [] : [{ envelope }];
            });
            let standing = served;
            if (tag === ISSUER_TAG) standing = handoversReached(o.issuer, served);
            else if (!tag.startsWith(D_TAG_PREFIX)) standing = [];
            else {
                const keys = issuers ? await issuers.catch((): readonly string[] => []) : [];
                standing = addressSigned(tag.slice(D_TAG_PREFIX.length), keys, served);
            }
            const copies = standing.map((c) => c.envelope);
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
        },
        blockHash: async (height) => {
            const h = await o.headers.getHeaderAt(height);
            return h && h.byteLength === 80 ? blockHashOf(h) : undefined;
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
