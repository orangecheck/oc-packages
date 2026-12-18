// @orangecheck/keys/host: the key-holder rule as a reader site runs it (README §10). The site passes its flag, the
// first issuer and its relays as written; out comes the judge a verifier takes as its keyHolder, or none under off.
import { mempoolHeaderSource, type BlockHeaderSource } from '@orangecheck/stamp-ots';

import { relayJudge } from './read';
import { isMainnetP2wpkh } from './records';
import { distinctRelays, WRITE_QUORUM } from './relay-source';
import { keyHolderRule, ruledJudge, type KeyHolderRuleLine, type RuledJudge } from './rule';

/** How long the header source may take for one request. */
export const HEADER_READ_MS = 4_000;

/**
 * blockstream.info's API: the same requests as mempool.space's, answered in about 0.3 s from a server function, where
 * mempool.space took about 2.9 s a request (measured 2026-12-06), so one header, two requests, outran a 5 s judgment.
 */
const HEADER_BASE = 'https://blockstream.info/api';

const WSS = /^wss:\/\/[a-z0-9.-]+(?::\d{1,5})?(?:\/[^\s?#]*)?$/i;

export interface HostKeyHolderOptions {
    /** The site's flag as set: `report` or `enforce`, anything else off (keyHolderRule). */
    rule: string | undefined | null;
    /** The first issuer (KEY-HOLDER §5), a mainnet P2WPKH address. Any other value leaves no judge. */
    issuer: string | undefined | null;
    /**
     * The relays asked, as a list or one string split at commas and spaces: nostr-core's DEFAULT_RELAYS when unset or
     * empty. Counted as the judge asks them, once per relay however spelled (case, a trailing slash, :443): fewer than
     * WRITE_QUORUM (three), or one that is not a wss URL, leaves no judge.
     */
    relays?: string | readonly string[] | null;
    /** Names the verifier in each log line. */
    surface: string;
    /** How long one judge call may take before it is unread. */
    budgetMs: number;
    /** Called with every call's line (ruledJudge). */
    log?: (line: KeyHolderRuleLine) => void;
    /**
     * Hears what the site set and cannot be used: `rule` with the value cut to 32 characters, `issuer` or `relays` with
     * none, so a line never holds an address. What it throws reaches the caller.
     */
    unknown?: (what: 'rule' | 'issuer' | 'relays', value?: string) => void;
    /** The header chain proofs and since blocks are checked on: blockstream.info's by default. */
    headers?: BlockHeaderSource;
}

function relayList(v: HostKeyHolderOptions['relays']): readonly string[] | undefined | null {
    const list = typeof v === 'string' ? v.split(/[\s,]+/) : (v ?? []);
    const named = list.map((u) => (typeof u === 'string' ? u.trim() : u)).filter((u) => u !== '');
    if (named.length === 0) return undefined;
    if (!named.every((u) => typeof u === 'string' && WSS.test(u))) return null;
    const asked = distinctRelays(named as string[]);
    return asked.length >= WRITE_QUORUM ? asked : null;
}

/**
 * The judge a verifier is given under the site's rule: none under off; otherwise ruledJudge over relayJudge for the
 * issuer, so `enforce` refuses what the judge refuses and `report` refuses nothing, and both log every call. An issuer
 * or relay list it cannot use leaves the judge missing, which is unread under enforce, never a pass. The options
 * ruledJudge refuses (an empty surface, a budget out of range, a log that is not a function) reject with its
 * TypeError under every rule. It reads no environment. A page that may run with the rule off imports it only after
 * keyHolderRule from `@orangecheck/keys/rule` says on, since this entry carries the relay and OpenTimestamps code.
 */
export async function hostKeyHolder(o: HostKeyHolderOptions): Promise<RuledJudge | undefined> {
    const { surface, budgetMs, log, unknown } = o;
    const rule = keyHolderRule(o.rule, unknown ? (v) => unknown('rule', v) : undefined);
    ruledJudge('off', null, { surface, budgetMs, log });
    if (rule === 'off') return undefined;

    const issuer = typeof o.issuer === 'string' ? o.issuer.trim() : '';
    const relays = relayList(o.relays);
    let judge: ReturnType<typeof relayJudge>['judge'] | null = null;
    if (!isMainnetP2wpkh(issuer)) unknown?.('issuer');
    else if (relays === null) unknown?.('relays');
    else {
        const headers = o.headers ?? mempoolHeaderSource({ baseUrl: HEADER_BASE, timeoutMs: HEADER_READ_MS });
        judge = relayJudge({ issuer, headers, ...(relays ? { relays } : {}) }).judge;
    }
    return ruledJudge(rule, judge, { surface, budgetMs, log });
}
