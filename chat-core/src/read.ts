// What a verdict needs from a relay or the chain, and what to say when it is missing.

import type { NostrEvent } from '@orangecheck/lock-device';
import { DEFAULT_RELAYS } from '@orangecheck/nostr-core';

/**
 * A read the verdict depends on got no complete answer, so the empty result
 * proves nothing. A verifier throws this rather than read the silence as "no".
 */
export class UnansweredReadError extends Error {
    constructor(message = 'no relay sent a complete answer') {
        super(message);
        this.name = 'UnansweredReadError';
    }
}

/**
 * How one relay's read ended, in the family's words (the sdk's SubjectReadState,
 * chat's SlotReadState). complete: its last page came back short, so it sent every
 * record it holds there. cut_off: it sent a full page that could not be read
 * past, or it stopped after sending something. no_answer: it sent nothing.
 * Relays answer newest first up to their cap, so only a complete read says what
 * a relay does not hold.
 */
export type RelayReadState = 'complete' | 'cut_off' | 'no_answer';

/**
 * One relay's answer: whether it sent EOSE, and, where the reader knows them, how
 * its read ended (`state`, from a reader that pages each relay) or what it sent
 * (`events` kept and `rejected`, as nostr-core counts them per relay).
 */
export interface RelayAnswer {
    relay?: string;
    eose: boolean;
    state?: RelayReadState;
    events?: number;
    rejected?: number;
}

/** One relay query: the events, and per relay how it answered. */
export interface QueryAnswer {
    events: NostrEvent[];
    relayStatus?: readonly RelayAnswer[];
}

export type Query = (filter: Record<string, unknown>) => Promise<QueryAnswer>;

/** Relays that finished answering (EOSE): enough to take what a read returned. */
export function completeAnswers(status: readonly { eose: boolean }[]): number {
    return status.filter((r) => r.eose).length;
}

/**
 * Whether one relay answered in full: complete by its `state` when the reader
 * paged it; else it sent EOSE and, when the query's `limit` and the relay's
 * counts are known, a short page (a full page has more behind it).
 */
export function answeredInFull(r: RelayAnswer, limit?: number): boolean {
    if (r.state) return r.state === 'complete';
    if (!r.eose) return false;
    if (limit === undefined || r.events === undefined) return true;
    return r.events + (r.rejected ?? 0) < limit;
}

/** How a relay's answer to one query ended, with `limit` the page size asked for. */
export function readState(r: RelayAnswer, limit?: number): RelayReadState {
    if (answeredInFull(r, limit)) return 'complete';
    if (r.state) return r.state;
    return (r.events ?? 0) + (r.rejected ?? 0) > 0 ? 'cut_off' : 'no_answer';
}

/**
 * How many relays must send OK before a binding or revocation counts as published
 * (OC Lock SPEC §3.3). The read floor is derived from it: the two together are
 * what make a revocation hold, and neither alone is enough.
 */
export const WRITE_QUORUM = 2;

/**
 * How many of `asked` relays must finish a read before what it did not return
 * counts as absent (OC Lock SPEC §3.5; OC Attest KEY-HOLDER §7 sets its own,
 * on a quorum of 3): "live", "bound now", "not bound" and "no newer version". It is
 * `asked - WRITE_QUORUM + 1`, at least 1, so the floor plus the quorum exceeds
 * the relays asked. Then a revocation that WRITE_QUORUM of those
 * relays sent OK for is missed only when every one of them is silent in the same
 * read, and that read does not meet the floor. What a read did return needs one
 * relay: a signature or vouch verifying, an earlier version standing on its binding.
 */
export function readFloor(asked: number): number {
    return Math.max(1, asked - WRITE_QUORUM + 1);
}

/**
 * Whether a read's answers meet the read floor (OC Lock SPEC §3.5): at least the
 * floor of the relays asked answered in full, and none was cut off, since a relay
 * cut off may be the one that holds the record. `limit` is the page size the
 * query asked for, so a full page is not taken as a full answer. A read that
 * asked no relay never meets it.
 */
export function meetsReadFloor(status: readonly RelayAnswer[], limit?: number): boolean {
    const states = status.map((r) => readState(r, limit));
    if (states.includes('cut_off')) return false;
    return states.filter((s) => s === 'complete').length >= readFloor(status.length);
}

/**
 * The reference set for OC Lock device records and revocations, OC Chat's session
 * records included (OC Lock SPEC §3.3): nostr-core's DEFAULT_RELAYS, the set OC
 * Lock and OC Vault count their quorum over. Re-exported, never copied, so every
 * family reader and writer of those records counts over one set.
 */
export const DEVICE_RECORD_RELAYS: readonly string[] = DEFAULT_RELAYS;

/**
 * The reference set for OC Chat's own records, its channel versions (§8.3.1): the relays
 * the reference client reads them from. A write elsewhere reaches no reader.
 * relay.damus.io left on 2026-12-09: it answered 394 of the family's 1,344 lookups
 * over 14 days, and took 10 of 40 family events before it rate-limited the sender.
 * nostr-01.yakihonne.com took its place, as it did nostr.oxtr.dev's in nostr-core.
 */
export const CHAT_RELAYS: readonly string[] = [
    'wss://relay.ochk.io',
    'wss://nostr-01.yakihonne.com',
    'wss://nos.lol',
    'wss://relay.primal.net',
];

/** One relay's answer to a write: whether it sent OK. */
export interface WriteAck {
    relay: string;
    ok: boolean;
}

/** A binding or revocation write: published once WRITE_QUORUM reference relays hold it, else not yet. */
export interface WriteOutcome {
    state: 'published' | 'not yet published';
    /** The reference relays that hold it. */
    held: string[];
    /** The reference relays that do not, yet. */
    missing: string[];
}

/**
 * Writes with `publish` to `to` and to every relay of the reference set, until
 * WRITE_QUORUM of the reference set hold it, or `attempts` run out. Only the
 * reference set counts: an OK from any other relay, the writer's own included,
 * reaches no reader. With `readBack`, a reference relay counts only once it serves
 * the write back; without it, on its OK. Each retry goes only to the reference
 * relays that do not hold it yet.
 */
export async function publishToQuorum(
    publish: (relays: readonly string[]) => Promise<readonly WriteAck[]>,
    to: readonly string[],
    opts: {
        /** The relays readers ask: DEVICE_RECORD_RELAYS (the default) for a binding or
         *  revocation, CHAT_RELAYS for a channel version. */
        reference?: readonly string[];
        /** Whether `relay` serves the write back, asked of one relay at a time. */
        readBack?: (relay: string) => Promise<boolean>;
        attempts?: number;
        backoffMs?: number;
        wait?: (ms: number) => Promise<void>;
    } = {}
): Promise<WriteOutcome> {
    const reference = opts.reference ?? DEVICE_RECORD_RELAYS;
    const attempts = opts.attempts ?? 3;
    const wait = opts.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const held = new Set<string>();
    for (let i = 0; i < attempts; i++) {
        if (i > 0) await wait((opts.backoffMs ?? 2000) * 2 ** (i - 1));
        const left = reference.filter((r) => !held.has(r));
        const acks = await publish(i === 0 ? [...new Set([...to, ...reference])] : left);
        const ok = new Set(acks.filter((a) => a.ok).map((a) => a.relay));
        for (const r of left) {
            if (opts.readBack ? await opts.readBack(r).catch(() => false) : ok.has(r)) held.add(r);
        }
        if (held.size >= WRITE_QUORUM) break;
    }
    return {
        state: held.size >= WRITE_QUORUM ? 'published' : 'not yet published',
        held: reference.filter((r) => held.has(r)),
        missing: reference.filter((r) => !held.has(r)),
    };
}

/**
 * The events of a query, or UnansweredReadError when they came back empty from
 * relays that all stopped early. Without `relayStatus` the events are taken as
 * they are.
 */
export function answeredEvents(res: QueryAnswer): NostrEvent[] {
    const events = res.events ?? [];
    if (events.length === 0 && res.relayStatus && completeAnswers(res.relayStatus) === 0) {
        throw new UnansweredReadError();
    }
    return events;
}

/** A BIP-322 verifier, such as @orangecheck/bip322's `verifySignature` wrapped to this shape. */
export type VerifyBip322 = (args: {
    address: string;
    message: string;
    signature: string;
}) => boolean | Promise<boolean>;
