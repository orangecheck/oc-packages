// The key-holder rule (README §5) as one call a verifier makes: read an
// address's records and the issuer terms through the caller's own relay read
// and header chain, then judge a signature that already verifies.
import { normalizeAddress, verifySignature } from '@orangecheck/bip322';

import {
    D_TAG_PREFIX,
    isMainnetP2wpkh,
    judgeSignature,
    parseRecord,
    resolveIssuers,
    resolveKeyHolder,
    type Anchor,
    type IssuerTerm,
    type KeyHolderState,
    type RecordLookup,
    type SignatureEvidence,
    type SignatureVerdict,
} from './records';

/** The tag every issuer record is published under (publicationTags). */
export const ISSUER_TAG = 'oc-attest-key-issuer';

/** The most relay reads one judge has in flight. */
const READS_AT_ONCE = 8;

/** The most passes over one read: each asks for the since blocks the last one could not check. */
const PASSES = 4;

/** The most since blocks one call reads as a read names them, before a resolver asks for them. */
export const EARLY_READS = 16;

export interface KeyHolderSource {
    /**
     * The record copies relays served under one `t` tag, `oc-attest-key:<address>` or ISSUER_TAG, each with the proof
     * the caller checked against its own header chain (Anchored), and whether the read reached the floor (README §4).
     * Check a copy's proof only once a signature gives it standing, and leave out every other copy: under ISSUER_TAG a
     * hand-over handoversReached keeps, under an address's tag a copy addressSigned keeps, where the judge passes
     * `issuers`, the keys its walk of the issuer read reaches. Read each tag on its own, so a flood under one cannot
     * cut another's read. A read that throws is short of the floor. A read may pass `since` the since height of a copy
     * with standing as soon as it sees one, before it ends: the judge then reads that block at once, still once a call.
     */
    read: (tag: string, issuers?: Promise<readonly string[]>, since?: (height: number) => void) => Promise<RecordLookup>;
    /** The hash of the block at `height` on the caller's header chain, or undefined where it has none. */
    blockHash: (height: number) => Promise<string | undefined> | string | undefined;
    /**
     * A `read` for one judge call, ended once the call has its verdicts: where a socket belongs to the request that
     * opened it, the call's reads share theirs this way. Absent, or if it throws, the call reads through `read`.
     */
    call?: () => { read: KeyHolderSource['read']; end: () => void };
}

export interface KeyHolderJudgeOptions extends KeyHolderSource {
    /** The first issuer, the address KEY-HOLDER §5 names. */
    issuer: string;
}

/** judge for each signature, in order, in one call: each address is read once, under its own tag. */
export type KeyHolderJudgeMany = (
    signatures: readonly { address: string; evidence?: SignatureEvidence }[]
) => Promise<SignatureVerdict[]>;

/**
 * The rule for a signature that already verifies for `address`, with the evidence its artifact carries. keyHolderJudge's
 * carries its judgeMany, so a verb's core given only the judge can judge many signatures in one call.
 */
export type KeyHolderJudge = ((address: string, evidence?: SignatureEvidence) => Promise<SignatureVerdict>) & {
    judgeMany?: KeyHolderJudgeMany;
};

export interface KeyHolderJudges {
    judge: KeyHolderJudge & { judgeMany: KeyHolderJudgeMany };
    judgeMany: KeyHolderJudgeMany;
}

const SHORT: RecordLookup = { complete: false, records: [] };

/**
 * Each call, of judge or of judgeMany, reads the issuer tag once, each
 * address's tag once and each block once, and keeps nothing after it: a later
 * call reads again, so it sees a takeover published since. Reads stay eight at
 * a time across calls. Issuer terms that do not resolve leave none, so an
 * address with a record it signed is unread and one with none is plain Bitcoin
 * (README §4). An address that cannot have a record, any but a mainnet P2WPKH
 * one, is plain Bitcoin with no read.
 */
export function keyHolderJudge(o: KeyHolderJudgeOptions): KeyHolderJudges {
    let active = 0;
    const waiting: (() => void)[] = [];
    const limited = async <T>(f: () => Promise<T>): Promise<T> => {
        if (active < READS_AT_ONCE) active++;
        else await new Promise<void>((go) => waiting.push(go));
        try {
            return await f();
        } finally {
            // The slot passes straight to the next read, so none starts past the limit.
            const next = waiting.shift();
            if (next) next();
            else active--;
        }
    };
    const reader =
        (from: KeyHolderSource['read']) =>
        (tag: string, issuers: Promise<readonly string[]> | undefined, since: (height: number) => void): Promise<RecordLookup> =>
            limited(async () => {
                try {
                    const l = await from(tag, issuers, since);
                    return l && typeof l.complete === 'boolean' && Array.isArray(l.records) ? l : SHORT;
                } catch {
                    return SHORT;
                }
            });
    const scope = (): { read: KeyHolderSource['read']; end: () => void } => {
        try {
            const s = o.call?.();
            if (s && typeof s.read === 'function' && typeof s.end === 'function') return s;
        } catch {
            // No scope for this call: it reads through the source's own read.
        }
        return { read: o.read, end: () => undefined };
    };
    const ended = (s: { end: () => void }) => () => {
        try {
            s.end();
        } catch {
            // A scope that cannot end changes no verdict.
        }
    };

    // What one call reads, memoized for that call only, through its own scope.
    const call = (s: { read: KeyHolderSource['read'] }): KeyHolderJudge => {
        const read = reader(s.read);
        const hashes = new Map<number, string | undefined>();
        // Blocks whose read threw: the chain gave no answer, which is not a block it lacks.
        const unanswered = new Set<number>();
        // Each block's one read, held while in flight: two addresses that ask for one block share it.
        const reading = new Map<number, Promise<void>>();
        // Since blocks a read named before it ended, each read then; hash takes its read from here, so it is still one.
        const early = new Map<number, Promise<unknown>>();
        const since = (h: number): void => {
            if (!Number.isSafeInteger(h) || h < 0 || reading.has(h) || early.has(h) || early.size >= EARLY_READS) return;
            const r = Promise.resolve().then(() => o.blockHash(h));
            r.catch((): void => undefined);
            early.set(h, r);
        };
        const hash = (h: number): Promise<void> => {
            let r = reading.get(h);
            if (!r) {
                r = (async () => {
                    let v: unknown;
                    try {
                        v = await (early.get(h) ?? o.blockHash(h));
                    } catch {
                        unanswered.add(h);
                    }
                    hashes.set(h, typeof v === 'string' ? v : undefined);
                })();
                reading.set(h, r);
            }
            return r;
        };
        // The resolvers are pure and take the chain synchronously: run one, read the blocks it asked for, and run it again.
        // `unread` when the answer rests on a block the chain gave no answer for, or one never read in PASSES.
        const withChain = async <T>(run: (blockHash: (h: number) => string | undefined) => T): Promise<{ out: T; unread: boolean }> => {
            for (let pass = 0; ; pass++) {
                const wanted = new Set<number>();
                let unread = false;
                const out = run((h) => {
                    if (!hashes.has(h)) {
                        if (pass === PASSES) unread = true;
                        else wanted.add(h);
                        return undefined;
                    }
                    if (unanswered.has(h)) unread = true;
                    return hashes.get(h);
                });
                if (!wanted.size) return { out, unread };
                await Promise.all([...wanted].map(hash));
            }
        };

        let terms: Promise<{ issuers: IssuerTerm[]; suspects: string[] }> | undefined;
        const issuerTerms = () =>
            (terms ??= read(ISSUER_TAG, undefined, since).then(async (lookup) => {
                // A hand-over whose since block got no answer cannot end a term, so the walk fails; one set aside names a suspect either way.
                const { out: r } = await withChain((blockHash) => resolveIssuers(o.issuer, reached(o.issuer, lookup), blockHash));
                return r.ok ? { issuers: r.terms, suspects: r.suspects } : { issuers: [], suspects: [] };
            }));

        const states = new Map<string, Promise<{ out: KeyHolderState; unread: boolean }>>();
        const state = (address: string): Promise<{ out: KeyHolderState; unread: boolean }> => {
            let s = states.get(address);
            if (!s) {
                // The address's read starts at once, and checks proofs only once the walk names the issuers.
                const issuers = issuerTerms().then((t) => t.issuers.map((i) => i.address), (): string[] => []);
                s = Promise.all([issuerTerms(), read(D_TAG_PREFIX + address, issuers, since)]).then(([ctx, lookup]) =>
                    withChain((blockHash) => resolveKeyHolder(address, lookup, { ...ctx, blockHash }))
                );
                states.set(address, s);
            }
            return s;
        };

        return async (address, evidence = {}) => {
            // Bech32 in capitals is the same address; records are only ever written in lowercase.
            const a = typeof address === 'string' ? normalizeAddress(address) : null;
            if (a === null || !isMainnetP2wpkh(a)) return { accept: true, reason: 'unbound' };
            const { out, unread } = await state(a);
            // A record's since block the chain gave no answer for is not one it lacks (README §4 step 8): no verdict rests on it.
            return unread ? { accept: false, reason: 'unread' } : judgeSignature(out, evidence);
        };
    };
    const judgeMany: KeyHolderJudgeMany = (signatures) => {
        const s = scope();
        const judge = call(s);
        return Promise.all(signatures.map((g) => judge(g.address, g.evidence))).finally(ended(s));
    };
    const judge = Object.assign(
        (address: string, evidence?: SignatureEvidence) => {
            const s = scope();
            return call(s)(address, evidence).finally(ended(s));
        },
        { judgeMany }
    );
    return { judge, judgeMany };
}

/** Whether the caller checked a copy's proof: a proof, or null for none (Anchored). */
const checked = (a: unknown): boolean =>
    a === null || (!!a && typeof a === 'object' && typeof (a as Anchor).digest === 'string' && typeof (a as Anchor).height === 'number');

/** BIP-322 checks made, by key, text and signature: whoever holds one makes each check once. */
export type SignatureChecks = Map<string, boolean>;

function checkedBy(checks: SignatureChecks, key: string, text: string, sig: unknown): boolean {
    if (typeof sig !== 'string') return false;
    const k = JSON.stringify([key, text, sig]);
    let ok = checks.get(k);
    if (ok === undefined) {
        ok = verifySignature(key, text, sig);
        checks.set(k, ok);
    }
    return ok;
}

/**
 * The hand-overs out of a key `first` reaches, each signed by both its keys: the only ones resolveIssuers can walk or
 * name a suspect by. Anyone can sign the rest with two keys of their own, so they cost no signature check, ask for no
 * block, and, in @orangecheck/keys/read, have no proof checked. Copies of one record cost one check.
 */
export function handoversReached<T extends { envelope: unknown }>(first: string, copies: readonly T[]): T[] {
    return handoversReachedWith(new Map(), first, copies);
}

/** handoversReached making its checks through `checks`, which the caller may pass again. */
export function handoversReachedWith<T extends { envelope: unknown }>(checks: SignatureChecks, first: string, copies: readonly T[]): T[] {
    const keep: T[] = [];
    const reach = new Set([first]);
    let rest = copies.flatMap((c) => {
        const e = c.envelope as Record<string, unknown> | null;
        if (!e || typeof e !== 'object' || typeof e.record !== 'string') return [];
        const r = parseRecord(e.record);
        return r?.type === 'issuer' && typeof e.old_sig === 'string' && typeof e.new_sig === 'string'
            ? [{ c, r, text: e.record, oldSig: e.old_sig, newSig: e.new_sig }]
            : [];
    });
    for (let grew = true; grew; ) {
        grew = false;
        rest = rest.filter((x) => {
            if (!reach.has(x.r.old)) return true;
            if (checkedBy(checks, x.r.old, x.text, x.oldSig) && checkedBy(checks, x.r.new, x.text, x.newSig)) {
                keep.push(x.c);
                reach.add(x.r.new);
                grew = true;
            }
            return false;
        });
    }
    return keep;
}

/**
 * Under `address`'s tag, the copies a signature gives standing: of a binding, takeover or retire of `address`, signed
 * by the address's own key (address_sig) or by one of `issuers` (issuer_sig), the keys the issuer walk reaches. Any
 * other copy anyone can make with no key of these, so it costs no proof check and asks for no block. resolveKeyHolder
 * counts no copy this leaves out. Copies of one record cost one check of each signature.
 */
export function addressSigned<T extends { envelope: unknown }>(address: string, issuers: readonly string[], copies: readonly T[]): T[] {
    return addressSignedWith(new Map(), address, issuers, copies);
}

/** addressSigned making its checks through `checks`, which the caller may pass again. */
export function addressSignedWith<T extends { envelope: unknown }>(
    checks: SignatureChecks,
    address: string,
    issuers: readonly string[],
    copies: readonly T[]
): T[] {
    const by = new Set(issuers);
    const verified = (key: string, text: string, sig: unknown) => checkedBy(checks, key, text, sig);
    return copies.filter((c) => {
        const e = c.envelope as Record<string, unknown> | null;
        if (!e || typeof e !== 'object' || typeof e.record !== 'string') return false;
        const r = parseRecord(e.record);
        if (!r || (r.type !== 'binding' && r.type !== 'takeover' && r.type !== 'retire') || r.address !== address) return false;
        return (by.has(r.issuer) && verified(r.issuer, e.record, e.issuer_sig)) || verified(r.address, e.record, e.address_sig);
    });
}

/** The issuer read cut to handoversReached. A copy whose proof the caller did not check is kept, for resolveIssuers to refuse the read. */
function reached(first: string, lookup: RecordLookup): RecordLookup {
    return {
        complete: lookup.complete,
        records: [...lookup.records.filter((c) => !checked(c.anchor)), ...handoversReached(first, lookup.records.filter((c) => checked(c.anchor)))],
    };
}
