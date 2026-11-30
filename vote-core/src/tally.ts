// Deterministic tally per SPEC §8.
//
// tally(poll, ballots[], utxosAt, revealSk?) -> { state, basis, snapshot_block, turnout, tallies, counted }
//
// Pure function. Same inputs → byte-identical output across implementations.
// The caller SUPPLIES the BIP-322 verifier, but supplying one is not optional:
// tally throws unless it is given `verify` / `verifyBip322`, or told explicitly
// to skip with `skipSignatures: true` (the test-vector harness, whose fixtures
// carry deliberately fake signatures).

import { canonicalBytes } from './canonical.js';
import { commit as computeCommit } from './commit.js';
import { ballotId, pollId } from './ids.js';
import { POLL_VERSION } from './types.js';
import type {
    Ballot,
    JudgedTallyResult,
    KeyHolderUnreadResult,
    Poll,
    TallyResult,
    TallyResultHead,
    Tiebreak,
    UtxoLookup,
    Utxo,
} from './types.js';
import { judgeKeyHolder, judgeKeyHolders, type KeyHolderCheck, type KeyHolderJudge } from './key-holder.js';
import { anchoredTallyIsFinal, ballotAnchorDigest, isAnchoredPoll, lastAnchorHeight } from './anchor.js';
import { MAX_NESTING_DEPTH, nestedTooDeep } from './depth.js';
import { isBlockHeight, isMainnetAddress, parseUtc, UtxoUnreadError, verifyBallot, VoteError } from './verify.js';
import type { SignatureVerifier } from './verify.js';
import { isSupportedMode, voterWeight } from './weight.js';

export interface TallyOptions {
    poll: Poll;
    /**
     * Every copy of every ballot read, not one per `ballot_id`. `ballot_id`
     * leaves out `sig.value`, so copies with one id can carry different
     * signatures; tally verifies each copy before it picks one ballot per
     * voter. Collapse only byte-identical copies, with `distinctBallotCopies`.
     */
    ballots: Ballot[];
    utxosAt: UtxoLookup;
    /**
     * When `poll.snapshot_block === 'deadline'`, the caller must pre-resolve
     * the deadline to a concrete chain block height and pass it here.
     *
     * Important: do NOT mutate `poll.snapshot_block` to inject the resolved
     * height. The poll's canonical bytes (and therefore `pollId(poll)`)
     * include `snapshot_block` verbatim — overwriting `"deadline"` with a
     * number changes the canonical form, changes the computed pollId, and
     * causes the structural filter below (`b.poll_id !== pid`) to drop
     * every ballot. Use this field instead.
     */
    snapshotBlock?: number;
    /**
     * Secret mode: recover the plaintext option id from a ballot's
     * `secret.envelope` (SPEC §6.4 step 2). Called once per voter, and only on
     * the ballot that survived signature checks and the tiebreak, so a relay
     * cannot substitute another ballot's envelope for a voter; with
     * `keyHolder`, also on each pending ballot that could stand for its voter
     * (SPEC §8 step 2a). Return null or throw when the envelope does not open;
     * the voter is then dropped.
     */
    unseal?: (ballot: Ballot) => Promise<string | null> | string | null;
    /**
     * @deprecated Use `unseal`. A voter-keyed map cannot say WHICH of a
     * voter's ballots it was unsealed from, so a caller that fills it from
     * every relay ballot lets an unsigned ballot's envelope stand in for the
     * voter's signed one. Ignored when `unseal` is supplied.
     */
    revealedOptions?: Record<string, string>;
    /**
     * Current chain tip height. When supplied, `tally` returns
     * `{ state: 'deferred', code: 'E_REORG' }` unless the snapshot block has at
     * least 6 confirmations (SPEC §10.5), which also covers a snapshot that has
     * not been mined. Required for an anchored poll.
     */
    tipHeight?: number;
    /**
     * Anchored polls (SPEC §4.6) only, and required for them: `H_close`, the
     * greatest block whose median_time_past ≤ deadline, or null while no
     * block's median_time_past has passed the deadline (the tally is then
     * provisional). See `resolveCloseBlock`.
     */
    closeHeight?: number | null;
    /**
     * Anchored polls (SPEC §4.6) only, and required for them: the lowest block
     * height at which the caller verified, against Bitcoin block headers, an
     * OpenTimestamps anchor over a stamp whose `content.hash` is
     * `sha256:<anchorDigest>` (OC Stamp §6.3, §7.2), or null when it has none.
     * `tally` asks it only for copies whose signature verified, and a ballot
     * takes the lowest answer over its copies. See `anchorHeightFromStamps`.
     */
    anchorOf?: (anchorDigest: string) => Promise<number | null> | number | null;
    /** Async BIP-322 verifier. Omitting every verifier throws — see `skipSignatures`. */
    /**
     * POSITIONAL, and this package's order is `(address, message, signature)`.
     *
     * BE CAREFUL. Every other package in the family — agent-core, lock-core,
     * stamp-core, pledge-core, stamp-cli — declares this callback as
     * `(msg, signatureB64, address)`. vote-core is the lone outlier, and
     * TypeScript cannot help you: both are
     * `(string, string, string) => Promise<boolean>`, so passing a verifier
     * written for a sibling package compiles cleanly and then verifies the
     * wrong things. That is not hypothetical — it shipped in oc-vote-web,
     * where every signature check silently passed garbage and the live tally
     * counted forged ballots.
     *
     * Prefer `verify` below, which takes a named-argument object and therefore
     * cannot be got wrong. This positional form is kept because changing its
     * order would be a SILENTLY breaking change for existing callers: they
     * would keep compiling and start verifying incorrectly, which is the worst
     * possible way to break an API.
     */
    verifyBip322?: (
        address: string,
        message: string,
        signatureB64: string
    ) => Promise<boolean> | boolean;
    /**
     * Named-argument verifier. Preferred over `verifyBip322` — an object
     * literal cannot silently swap its fields the way three positional strings
     * can. Takes precedence when both are supplied.
     */
    verify?: (args: {
        address: string;
        message: string;
        signature: string;
    }) => Promise<boolean> | boolean;
    /**
     * Skip BIP-322 checks entirely. Required to be EXPLICIT: tally throws when
     * neither this nor a verifier is supplied, rather than quietly tallying
     * unverified ballots. Intended for the spec-conformance harness, whose
     * fixtures carry deliberately fake signatures.
     */
    skipSignatures?: boolean;
    /** Only in JudgedTallyOptions: a key-holder judge widens what `tally` can return. */
    keyHolder?: undefined;
}

/**
 * TallyOptions with a key-holder judge (3.1.0, OC Vote 0.4.0 SPEC §10 items
 * 10–11), such as @orangecheck/keys `keyHolderJudge(...).judge`. The poll is
 * judged for `creator` with no evidence, which covers its reveal: refused,
 * `tally` throws `E_KEY_HOLDER_REFUSED`; unread, the result is
 * `{ state: 'unread', poll: 'key_holder_unread' }`. Each ballot is judged for
 * `voter` with its anchor height as `anchoredAt` in an anchored poll, no
 * evidence otherwise: a refused ballot is dropped, an unread one is pending
 * and never counted. A voter whose pending ballots could change its option is
 * left out of the count, and the result is named only if it holds whichever
 * of them are read (step 5a), with those voters listed under `unread`. A secret
 * poll needs `unseal`.
 */
export interface JudgedTallyOptions extends Omit<TallyOptions, 'keyHolder'> {
    keyHolder: KeyHolderJudge;
}

export function tally(opts: JudgedTallyOptions): Promise<JudgedTallyResult>;
export function tally(opts: TallyOptions): Promise<TallyResult>;
export async function tally(opts: TallyOptions | JudgedTallyOptions): Promise<JudgedTallyResult> {
    const { poll, ballots, utxosAt } = opts;
    const judge = opts.keyHolder;
    if (judge !== undefined && typeof judge !== 'function') throw new TypeError('tally: keyHolder must be a function');
    if (judge && poll.mode === 'secret' && !opts.unseal) {
        throw new Error('tally: a secret poll judged for key holders needs unseal, which opens a pending ballot too');
    }
    // Fail CLOSED on a missing verifier.
    //
    // This used to read `if (!opts.skipSignatures && opts.verifyBip322)`, so a
    // caller who supplied NEITHER got a tally over completely unverified
    // ballots and no indication anything was wrong. agent-core's equivalent
    // has always returned E_BAD_SIG ("no BIP-322 verifier supplied") in the
    // same situation — vote-core was the outlier, and the consequence shipped:
    // oc-vote-web's live poll page tallied forged ballots.
    //
    // Skipping signatures is now an explicit decision the caller has to state.
    if (!opts.skipSignatures && !opts.verify && !opts.verifyBip322) {
        throw new Error(
            'tally requires a signature verifier: pass `verify` (preferred, named arguments) ' +
                'or `verifyBip322`, or set `skipSignatures: true` to state deliberately that ' +
                'signatures are not being checked'
        );
    }
    if (!isSupportedMode(poll.weight_mode)) {
        throw new Error(
            `weight_mode "${poll.weight_mode}" not supported by this client`
        );
    }
    // SPEC §12: "Clients MUST reject polls and ballots whose `v` they do not
    // support." The `v: 0` in types.ts is a TYPE, and types are erased — a poll
    // parsed from a relay event carries whatever integer the publisher wrote,
    // so nothing checked this at runtime. A future v1 that redefines weighting
    // or the canonical form would otherwise be tallied silently under v0 rules.
    // Throws like the weight_mode gate above: an unsupported poll is not a
    // partial tally, it is not a tally.
    if (poll.v !== POLL_VERSION) {
        throw new Error(
            `poll v=${poll.v} not supported by this client (expects ${POLL_VERSION})`
        );
    }

    // SPEC §7: a poll nested deeper than MAX_NESTING_DEPTH is malformed.
    if (nestedTooDeep(poll)) throw new VoteError('E_WRONG_POLL', `poll nests deeper than ${MAX_NESTING_DEPTH} levels`);

    // SPEC §10.1: a poll whose signature fails against `creator` MUST be rejected.
    const pid = pollId(poll);
    if (!opts.skipSignatures) {
        const ok =
            isMainnetAddress(poll.creator) &&
            typeof poll.sig?.value === 'string' &&
            poll.sig.value !== '' &&
            (opts.verify
                ? await opts.verify({ address: poll.creator, message: pid, signature: poll.sig.value })
                : await opts.verifyBip322!(poll.creator, pid, poll.sig.value));
        if (!ok) throw new VoteError('E_BAD_SIG', 'poll signature does not verify against creator');
    }

    // 1. Filter to ballots that structurally belong to this poll and are in time.
    const deadlineMs = parseUtc(poll.deadline);
    if (deadlineMs === null) throw new VoteError('E_WRONG_POLL', 'poll deadline is not iso8601_utc');
    // SPEC §4.6: an anchored poll needs the chain, and is final only at H_close + G + 6.
    const anchored = isAnchoredPoll(poll);
    const { anchorOf } = opts;
    const closeHeight = opts.closeHeight ?? null;
    if (
        anchored &&
        (opts.closeHeight === undefined ||
            (closeHeight !== null && !isBlockHeight(closeHeight)) ||
            !isBlockHeight(opts.tipHeight) ||
            typeof anchorOf !== 'function')
    ) {
        throw new Error(
            'tally: an anchored poll (SPEC §4.6) needs closeHeight (a height, or null while unknown), tipHeight and anchorOf'
        );
    }
    const final = !anchored || anchoredTallyIsFinal(closeHeight, opts.tipHeight!);
    const head: TallyResultHead = anchored
        ? { basis: 'anchored', close_height: closeHeight }
        : { basis: 'voter_clocks' };
    // In time (§4.6): anchored at or below H_close + G, or at all while H_close is unknown.
    const inTime = (h: number | null): boolean =>
        h !== null && (closeHeight === null || h <= lastAnchorHeight(closeHeight));
    // A secret anchored poll is never provisional: its reveal counts only once final (§10.3).
    const awaitingReveal = anchored && !final && poll.mode === 'secret';
    // Each ballot id's lowest anchor over its copies that passed every check (§4.6, §8).
    const heights = new Map<string, number | null>();
    const verifier: SignatureVerifier = opts.skipSignatures
        ? () => true
        : (opts.verify ?? ((a) => opts.verifyBip322!(a.address, a.message, a.signature)));
    const checked: Ballot[] = [];
    // The poll's key holder, with no evidence: a poll carries no anchor (SPEC §10 item 10). A refusal throws.
    const pollStands = (k: KeyHolderCheck | { status: 'refused'; reason: string }): boolean => {
        if (k.status === 'refused') {
            throw new VoteError('E_KEY_HOLDER_REFUSED', `the key holder of ${poll.creator} refuses the poll (${k.reason})`);
        }
        return k.status !== 'unread';
    };
    // A judge with judgeMany judges the poll and its ballots in one call once the ballots are read, the poll's verdict
    // first: what a ballot's check throws is thrown only if the poll stands. Any other judge is asked for the poll
    // first, and for nothing more unless it stands.
    const judgeAll = judge !== undefined && typeof judge.judgeMany === 'function';
    if (judge && !judgeAll && !pollStands(await judgeKeyHolder(judge, poll.creator, {}))) {
        return { ...head, state: 'unread', poll: 'key_holder_unread' };
    }
    let thrown: { error: unknown } | null = null;
    try {
        for (const b of awaitingReveal ? [] : ballots) {
            if (!b || b.poll_id !== pid) continue;
            // SPEC §0, §4.3: a created_at that is not iso8601_utc is not a time. Read
            // leniently it compares as NaN, or in the tallier's own time zone, and
            // two talliers stop agreeing.
            const createdAt = parseUtc(b.created_at);
            if (createdAt === null || createdAt > deadlineMs) continue;

            if (poll.mode === 'secret') {
                if (b.secret == null) continue;
            } else {
                if (b.option == null) continue;
                if (
                    b.option !== 'withdraw' &&
                    !poll.options.some((o) => o.id === b.option)
                ) {
                    continue;
                }
            }

            // Version, mainnet voter (SPEC §4.3), shape and signature: the checks
            // verifyBallot makes on a ballot read on its own. A version this client
            // does not speak is dropped, not thrown, so one publisher on another
            // format cannot void everyone else's tally.
            if (!(await verifyBallot(b, verifier)).ok) continue;

            if (anchored) {
                // Each copy by its own digest, and only a copy whose signature verified.
                const id = ballotId(b);
                const digest = ballotAnchorDigest(b);
                const h = digest === null ? null : await anchorOf!(digest);
                const height = isBlockHeight(h) ? h : null;
                const lowest = heights.get(id) ?? null;
                heights.set(id, height === null ? lowest : lowest === null ? height : Math.min(lowest, height));
            }

            checked.push(b);
        }
    } catch (error) {
        if (!judgeAll) throw error;
        thrown = { error };
    }
    // 1a. Each ballot's key holder once its anchor is known, and the poll's where one call judges both (SPEC §10
    // item 10).
    const kh = new Map<string, 'accept' | 'refuse' | 'unread'>();
    if (judge) {
        const byId = thrown ? [] : [...new Map(checked.map((b) => [ballotId(b), b.voter]))];
        const signed = byId.map(([id, voter]) => {
            const at = anchored ? (heights.get(id) ?? null) : null;
            return { address: voter, evidence: at === null ? {} : { anchoredAt: at } };
        });
        const checks = await judgeKeyHolders(judge, judgeAll ? [{ address: poll.creator, evidence: {} }, ...signed] : signed);
        if (judgeAll && !pollStands(checks[0]!)) return { ...head, state: 'unread', poll: 'key_holder_unread' };
        const first = judgeAll ? 1 : 0;
        byId.forEach(([id], i) => {
            const c = checks[i + first]!;
            kh.set(id, c.status === 'accepted' ? 'accept' : c.status === 'refused' ? 'refuse' : 'unread');
        });
    }
    if (thrown) throw thrown.error;
    if (awaitingReveal) return { state: 'awaiting_reveal', ...head };
    const verdictOf = (b: Ballot) => kh.get(ballotId(b)) ?? 'accept';
    // E_NOT_ANCHORED: a final tally counts only ballots anchored by H_close + G. A refused ballot is neither kind.
    const valid = checked.filter((b) => !anchored || !final || inTime(heights.get(ballotId(b)) ?? null));
    const pending = valid.filter((b) => verdictOf(b) === 'unread');
    const filtered = valid.filter((b) => verdictOf(b) === 'accept');

    // 2. De-duplicate per voter using poll.tiebreak.
    const perVoter = new Map<string, Ballot>();
    for (const b of filtered) {
        const existing = perVoter.get(b.voter);
        if (!existing) {
            perVoter.set(b.voter, b);
        } else {
            perVoter.set(b.voter, chooseByTiebreak(existing, b, poll.tiebreak, anchored ? heights : null));
        }
    }

    // The id of each voter's standing ballot, taken before step 3 substitutes its option.
    const standing = new Map<string, string>();
    for (const [voter, b] of perVoter) standing.set(voter, ballotId(b));
    const standingBallot = new Map(perVoter);

    // 2a. What a voter's pending ballots could change (SPEC §10 item 11): its
    //     standing ballot, or none, and each pending ballot the tiebreak picks over it.
    const could = new Map<string, (Ballot | null)[]>();
    for (const b of pending) {
        const s = perVoter.get(b.voter) ?? null;
        if (s === null || chooseByTiebreak(s, b, poll.tiebreak, anchored ? heights : null) === b) {
            const list = could.get(b.voter) ?? [s];
            list.push(b);
            could.set(b.voter, list);
        }
    }

    // A secret ballot's option once its envelope opens and its commit binds it, or null (SPEC §4.4).
    const opened = async (b: Ballot, voter: string): Promise<string | null> => {
        const { unseal, revealedOptions } = opts;
        let option: string | null = null;
        if (unseal) {
            try {
                option = await unseal(b);
            } catch {
                option = null;
            }
        } else if (revealedOptions && hasOwn(revealedOptions, voter)) {
            option = revealedOptions[voter] ?? null;
        }
        // E_UNKNOWN_OPTION: the plaintext must name one of the poll's options.
        if (typeof option !== 'string' || !b.secret || (option !== 'withdraw' && !poll.options.some((o) => o.id === option))) {
            return null;
        }
        return computeCommit(b.poll_id, voter, option) === b.secret.commit ? option : null; // else E_COMMIT_MISMATCH
    };

    // 3. Reveal: if secret mode, unseal each voter's surviving ballot and
    //    verify the commit binding per SPEC §4.4.
    if (poll.mode === 'secret') {
        if (!opts.unseal && !opts.revealedOptions) return { state: 'awaiting_reveal', ...head };
        for (const [voter, b] of Array.from(perVoter.entries())) {
            const option = await opened(b, voter);
            if (option === null) perVoter.delete(voter);
            // non-destructively substitute the option
            else perVoter.set(voter, { ...b, option });
        }
    }

    // What ballot c gives its voter if it stands: null for none or a withdrawal.
    const outcome = async (c: Ballot | null, voter: string): Promise<string | null> => {
        if (c === null) return null;
        const o =
            c === standingBallot.get(voter)
                ? (perVoter.get(voter)?.option ?? null)
                : poll.mode === 'secret'
                  ? await opened(c, voter)
                  : c.option;
        return o === 'withdraw' ? null : o;
    };
    // A voter all of whose candidates give one outcome counts by its standing ballot, as before.
    const outcomes = new Map<string, Set<string | null>>();
    for (const [voter, cs] of could) {
        const set = new Set<string | null>();
        for (const c of cs) set.add(await outcome(c, voter));
        if (set.size > 1) {
            outcomes.set(voter, set);
            perVoter.delete(voter); // counted only once its pending ballots are read
        }
    }

    // 4. Resolve snapshot block. For poll.snapshot_block === 'deadline' that is
    //    H_close: an anchored poll's closeHeight, otherwise `opts.snapshotBlock`,
    //    which the caller MUST pass — see the option doc for why mutating
    //    poll.snapshot_block is unsafe (changes pollId).
    let H: number;
    if (typeof poll.snapshot_block === 'number') {
        H = poll.snapshot_block;
    } else if (poll.snapshot_block === 'deadline' && anchored) {
        if (opts.snapshotBlock !== undefined && opts.snapshotBlock !== closeHeight) {
            throw new Error('tally: opts.snapshotBlock differs from closeHeight, which is H_close for this poll');
        }
        // H_close not yet known: the snapshot is not either (SPEC §10.5).
        if (closeHeight === null) return { state: 'deferred', code: 'E_REORG', ...head };
        H = closeHeight;
    } else if (poll.snapshot_block === 'deadline' && typeof opts.snapshotBlock === 'number') {
        H = opts.snapshotBlock;
    } else {
        throw new Error(
            'tally: poll.snapshot_block === "deadline" but opts.snapshotBlock was not provided. ' +
                'Pass the resolved block height via opts.snapshotBlock — do NOT mutate poll.snapshot_block.'
        );
    }
    if (!isBlockHeight(H)) {
        throw new VoteError('E_WRONG_POLL', `snapshot block ${String(H)} is not a positive integer`);
    }
    if (opts.tipHeight !== undefined) {
        if (!isBlockHeight(opts.tipHeight)) throw new Error('tally: tipHeight must be a positive integer');
        if (opts.tipHeight - H + 1 < 6) return { state: 'deferred', code: 'E_REORG', ...head };
    }

    // 5. Sum weights per option. Deterministic iteration order by voter (sorted).
    // fromEntries defines own properties, so an option id such as "__proto__"
    // is a key like any other; membership is tested with hasOwn, never `in`.
    const tallies: Record<string, number> = Object.fromEntries(
        poll.options.map((o) => [o.id, 0])
    );
    let turnoutVoters = 0;
    let turnoutWeight = 0;
    // Voters whose coins the chain did not give: unread, never weighed 0.
    const unread: KeyHolderUnreadResult['unread'] = [];
    const voters = Array.from(perVoter.keys()).sort();
    for (const voter of voters) {
        const b = perVoter.get(voter);
        if (!b) continue;
        if (b.option === 'withdraw' || b.option == null) continue;
        if (!hasOwn(tallies, b.option)) continue;
        let utxos: Utxo[];
        try {
            utxos = await Promise.resolve(utxosAt(voter, H));
        } catch (err) {
            if (!(err instanceof UtxoUnreadError)) throw err;
            unread.push({ voter, reason: err.reason });
            continue;
        }
        const w = voterWeight({
            utxos,
            snapshot: H,
            minSats: poll.min_sats,
            minDays: poll.min_days,
            mode: poll.weight_mode,
            params: poll.weight_params,
        });
        if (w === 0) continue;
        tallies[b.option] = (tallies[b.option] ?? 0) + w;
        turnoutVoters++;
        turnoutWeight += w;
    }

    // The weight of each voter its pending ballots could move (SPEC §8 step 5).
    const pendingWeight = new Map<string, number>();
    for (const voter of [...outcomes.keys()].sort()) {
        let utxos: Utxo[];
        try {
            utxos = await Promise.resolve(utxosAt(voter, H));
        } catch (err) {
            if (!(err instanceof UtxoUnreadError)) throw err;
            unread.push({ voter, reason: err.reason });
            continue;
        }
        pendingWeight.set(
            voter,
            voterWeight({
                utxos,
                snapshot: H,
                minSats: poll.min_sats,
                minDays: poll.min_days,
                mode: poll.weight_mode,
                params: poll.weight_params,
            })
        );
    }

    // No count while a counted voter is unread (SPEC §8): only who could not be read.
    if (unread.length > 0) {
        unread.sort((a, b) => (a.voter < b.voter ? -1 : a.voter > b.voter ? 1 : 0));
        return { state: 'unread', ...head, snapshot_block: H, unread };
    }

    // 5a. Name a result only if it holds for every subset of the pending ballots (SPEC §10 item 11).
    const pendingUnread = [...outcomes.keys()].sort().map((voter) => ({ voter, reason: 'key_holder_unread' as const }));
    if (outcomes.size > 0) {
        const reach = (o: string) =>
            tallies[o]! + [...outcomes].reduce((sum, [v, set]) => sum + (set.has(o) ? pendingWeight.get(v)! : 0), 0);
        const ids = Object.keys(tallies);
        const holds = ids.some((l) => ids.every((r) => r === l || tallies[l]! > reach(r)));
        if (!holds) return { state: 'unread', ...head, snapshot_block: H, unread: pendingUnread };
    }

    const counted = voters.map((v) => standing.get(v)!).sort();
    return {
        state: final ? 'tallied' : 'provisional',
        ...head,
        snapshot_block: H,
        turnout: { voters: turnoutVoters, weight: turnoutWeight },
        tallies,
        counted,
        ...(pendingUnread.length > 0 ? { unread: pendingUnread } : {}),
        ...(final ? {} : { unanchored: counted.filter((id) => !inTime(heights.get(id) ?? null)).length }),
    };
}

/**
 * The ballots read from relays with byte-identical copies (signature included)
 * collapsed, in first-seen order. Copies that differ in anything, `sig.value`
 * included, are all kept: pass them all to `tally`, which verifies each.
 */
export function distinctBallotCopies(ballots: Ballot[]): Ballot[] {
    const seen = new Set<string>();
    const out: Ballot[] = [];
    for (const b of ballots) {
        let key: string;
        try {
            key = canonicalBytes(b);
        } catch {
            continue;
        }
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(b);
    }
    return out;
}

function hasOwn(obj: object, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

/**
 * SPEC §8: order a voter's ballots by (anchor height, created_at, ballot_id) in
 * an anchored poll, by (created_at, ballot_id) otherwise; `latest` takes the
 * greater key, `first` the lesser. An unanchored ballot's height sorts after
 * every height (it can only be present in a provisional tally).
 */
function chooseByTiebreak(
    a: Ballot,
    b: Ballot,
    t: Tiebreak,
    heights: Map<string, number | null> | null
): Ballot {
    const key = (x: Ballot): [number, number, string] => {
        const id = ballotId(x);
        // Both passed step 1, so created_at parses.
        return [heights ? (heights.get(id) ?? Infinity) : 0, parseUtc(x.created_at)!, id];
    };
    const ka = key(a);
    const kb = key(b);
    let cmp = 0;
    for (let i = 0; i < 3 && cmp === 0; i++) cmp = kb[i]! > ka[i]! ? 1 : kb[i]! < ka[i]! ? -1 : 0;
    if (t === 'latest') return cmp > 0 ? b : a;
    return cmp < 0 ? b : a;
}

// Re-export so callers can `import { pollId, ballotId } from '@orangecheck/vote-core/tally'`
export { ballotId, pollId } from './ids.js';
export { commit, buildCommitMessage } from './commit.js';
export { canonicalBytes, canonicalize } from './canonical.js';
