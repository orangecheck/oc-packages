// Pure-function state machine — SPEC §4.4.
//
// Transition table (paraphrased):
//
//   abandonment present      → broken (always; no honorable exit, §5.4)
//   contradictory outcomes   → disputed (§4.5): the resolver's own contradiction
//                              dated before the earliest settling outcome's
//                              dispute_window_ends_at, or any swearer counter-claim
//                              in force; with no dispute mechanism it times out to
//                              expired_unresolved at expires_at
//   outcome present          → the earliest settling outcome's outcome; a swearer
//                              counter-claim alone settles nothing
//   now >= expires_at        → expired_unresolved
//   now >= resolves_at       → resolvable
//   else                     → pending
//
// `resolves_at` normalization (§4.4):
//   - time-typed: use the wall-clock timestamp directly.
//   - block-typed: use the wall-clock time of that block. If chain.blockTimes
//     names it, use that. Else if chain.tip_height >= block, conservatively
//     use chain.tip_time (the block has been mined). Else +infinity (the
//     block hasn't been mined yet → still pending).

import type {
    ClassifyStateInput,
    JudgedClassifyStateInput,
    JudgedPledgeState,
    OutcomeEnvelope,
    PledgeEnvelope,
    PledgeState,
} from './types.js';

export function classifyState(input: JudgedClassifyStateInput): JudgedPledgeState;
export function classifyState(input: ClassifyStateInput): PledgeState;
export function classifyState(input: ClassifyStateInput | JudgedClassifyStateInput): JudgedPledgeState {
    // SPEC §11 item 16: an unread key holder is never ignored, so no state rests on it.
    if (input.keyHolders?.some((k) => k.status === 'unread')) return 'unchecked';
    const { pledge, now } = input;
    const nowMs = parseUtc(now);

    // Envelopes about another pledge say nothing about this one, and only the
    // swearer can abandon (SPEC §5.3). Signatures are the caller's job via
    // verifyAbandonment()/verifyOutcome() with the pledge supplied.
    // An outcome dated after `now` describes a resolution that has not happened
    // yet, so it does not classify the pledge until then. A signed outcome dated
    // at or after expires_at comes too late (§3.4.2); anyone can still compute a
    // deterministic one after it.
    const expiresAtMs = parseUtc(pledge.expires_at);
    const inForce = (o: OutcomeEnvelope) =>
        o.pledge_id === pledge.id &&
        !datedAfter(o.resolved_at, nowMs) &&
        (o.resolved_by === 'deterministic' || datedBefore(o.resolved_at, expiresAtMs));
    // Only the pledge's resolver settles it (§4.3): the counterparty under
    // counterparty_signs, else the deterministic computation. Under
    // counterparty_signs the swearer may counter-claim (§4.5): that contradicts
    // the counterparty's outcome but never settles the pledge alone.
    const settles = (o: OutcomeEnvelope) =>
        pledge.resolution.mechanism === 'counterparty_signs'
            ? pledge.counterparty !== null && o.resolved_by === pledge.counterparty
            : o.resolved_by === 'deterministic';
    const counterClaims = (o: OutcomeEnvelope) =>
        pledge.resolution.mechanism === 'counterparty_signs' &&
        o.resolved_by === pledge.swearer.address &&
        !settles(o);
    // Every outcome in force, earliest first: the order the caller passes them in
    // must not change the state (§4.4: same inputs, same classification).
    const outcomes = [input.outcome, ...(input.contradictoryOutcomes ?? [])]
        .filter(
            (o): o is OutcomeEnvelope =>
                o !== null && o !== undefined && inForce(o) && (settles(o) || counterClaims(o)),
        )
        .map((o, i) => ({ o, i, at: parseUtc(o.resolved_at) }))
        .sort((a, b) => a.at - b.at || a.i - b.i)
        .map(({ o }) => o);
    const outcome = outcomes.find(settles) ?? null;
    const abandonment =
        input.abandonment &&
        input.abandonment.pledge_id === pledge.id &&
        input.abandonment.sig.pubkey === pledge.swearer.address
            ? input.abandonment
            : null;

    // Abandonment trumps everything: SPEC §5.4 — no honorable-exit path.
    if (abandonment !== null) {
        return 'broken';
    }

    // The earliest settling outcome's window bounds only the resolver's own later
    // contradictions (§4.4). A swearer counter-claim contradicts whenever it is in
    // force: every date in an outcome is its signer's own claim, so a window the
    // counterparty sets and dates cannot bound the swearer (§4.5). A window that
    // cannot be read never closes.
    if (outcome !== null) {
        const windowEndsMs = parseUtcOr(outcome.dispute_window_ends_at, Infinity);
        const contradicted = outcomes.some(
            (other) =>
                other.outcome !== outcome.outcome &&
                (counterClaims(other) || datedBefore(other.resolved_at, windowEndsMs)),
        );
        if (contradicted) {
            // §4.5: with no dispute mechanism, a dispute times out at expires_at.
            if (pledge.dispute.mechanism === null && nowMs >= expiresAtMs) {
                return 'expired_unresolved';
            }
            return 'disputed';
        }
    }

    if (outcome !== null) {
        // Note: outcome.outcome can be 'expired_unresolved' or 'disputed' too;
        // the state machine just returns whatever the resolver classified.
        // The dispute_window_ends_at gate is informational here — verifiers
        // wanting "provisional vs final" distinction should branch on it
        // themselves; we return the eventual classification.
        return outcome.outcome;
    }

    if (nowMs >= expiresAtMs) {
        return 'expired_unresolved';
    }

    const resolvesAtMs = normalizeResolvesAt(pledge, input.chain);
    if (resolvesAtMs !== null && nowMs >= resolvesAtMs) {
        return 'resolvable';
    }

    return 'pending';
}

function normalizeResolvesAt(
    pledge: PledgeEnvelope,
    chain?: ClassifyStateInput['chain'],
): number | null {
    const r = pledge.resolves_at;
    if ('time' in r) return parseUtc(r.time);
    if ('block' in r) {
        if (!chain) return null; // +infinity — pledge stays pending without chain context
        if (chain.blockTimes && chain.blockTimes[r.block]) {
            return parseUtc(chain.blockTimes[r.block]!);
        }
        if (chain.tip_height >= r.block) {
            // Block has been mined; we don't know its exact time but we know
            // it's been mined by `tip_time`. Conservative: use tip_time as an
            // upper bound on the resolves moment. Verifiers wanting a precise
            // wall-clock SHOULD inject blockTimes[r.block].
            return parseUtc(chain.tip_time);
        }
        return null; // not yet mined
    }
    return null;
}

/**
 * Parse a strict ISO 8601 UTC timestamp (YYYY-MM-DDTHH:MM:SSZ) into epoch ms.
 * No fractional seconds, no offsets other than `Z` — SPEC §0.
 */
function parseUtc(s: string): number {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/.exec(s);
    if (!m) throw new Error(`invalid ISO 8601 UTC string: ${s}`);
    const [, y, mo, d, h, mi, se] = m;
    return Date.UTC(
        Number(y),
        Number(mo) - 1,
        Number(d),
        Number(h),
        Number(mi),
        Number(se),
    );
}

/** `iso` in epoch ms, or `fallback` when it is not a timestamp. */
function parseUtcOr(iso: string, fallback: number): number {
    try {
        return parseUtc(iso);
    } catch {
        return fallback;
    }
}

/** True when `iso` is a timestamp earlier than `ms`. */
function datedBefore(iso: string, ms: number): boolean {
    try {
        return parseUtc(iso) < ms;
    } catch {
        return false;
    }
}

/** True when `iso` is later than `nowMs`, or not a timestamp at all. */
function datedAfter(iso: string, nowMs: number): boolean {
    try {
        return parseUtc(iso) > nowMs;
    } catch {
        return true;
    }
}

/**
 * Detect whether two outcome envelopes for the same pledge are contradictory.
 * Two outcomes contradict when they reference the same pledge_id AND classify
 * to different outcome values (kept vs broken etc).
 */
export function outcomesContradict(a: OutcomeEnvelope, b: OutcomeEnvelope): boolean {
    if (a.pledge_id !== b.pledge_id) return false;
    return a.outcome !== b.outcome;
}
