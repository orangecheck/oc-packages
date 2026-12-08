// The key-holder rule as a host runs it (README §10): off, report or enforce, and the judge a verifier is given under
// it. The caller reads its own flag; this reads no environment and imports nothing, so a page loads it without the relay
// read. Its types are structural, as the cores' are, so keys' judge goes in and each core takes what comes out.

/** `off` asks no judge. `report` judges, logs, and refuses nothing. `enforce` refuses what the judge refuses. */
export type KeyHolderRule = 'off' | 'report' | 'enforce';

/** What a verifier knows of when a signature was made (README §5). */
export interface RuleEvidence {
    anchoredAt?: number;
    madeAfter?: number;
    live?: boolean;
}

/** The judge's verdict. `{ accept: false, reason: 'unread' }` is not a refusal: check again later. */
export type RuleVerdict = { accept: true; reason: string; read?: 'partial' } | { accept: false; reason: string };

/** Why keys' judge refuses a signature (README §5). A line names any other refusal an inner judge gives `other`. */
export const KEY_HOLDER_REFUSALS = ['bad_evidence', 'before_takeover', 'orangecheck_held', 'retired', 'unresolved'] as const;
export type KeyHolderRefusal = (typeof KEY_HOLDER_REFUSALS)[number] | 'other';

/** Any key-holder judge: keys' keyHolderJudge, or one a test makes. What it answers is read, never trusted. */
export type InnerJudge = ((address: string, evidence?: RuleEvidence) => Promise<unknown>) & {
    judgeMany?: (signatures: readonly { address: string; evidence?: RuleEvidence }[]) => Promise<unknown>;
};

/** The judge a verifier is given. It always answers a verdict, and never throws. */
export type RuledJudge = ((address: string, evidence?: RuleEvidence) => Promise<RuleVerdict>) & {
    judgeMany?: (signatures: readonly { address: string; evidence?: RuleEvidence }[]) => Promise<readonly RuleVerdict[]>;
};

/** One line per call of the judge, or of its judgeMany. It never holds an address. */
export interface KeyHolderRuleLine {
    surface: string;
    rule: 'report' | 'enforce';
    /** What the judge found: for many signatures the worst, refused before unread before accepted. */
    key_holder: 'accepted' | 'refused' | 'unread';
    signatures: number;
    judge_ms: number;
    budget_ms: number;
    timed_out: boolean;
    /** Each refused signature's reason, once, in KEY_HOLDER_REFUSALS order with `other` last; empty when none was refused. */
    refusals: KeyHolderRefusal[];
}

export interface RuledJudgeOptions {
    /** How long one call may take. A slower one is unread: under enforce never passed, under report not enforced. */
    budgetMs: number;
    /** Names the verifier in each log line, as `attest_verify` or `challenge`. */
    surface: string;
    /** Called with every call's line. What it throws is ignored. */
    log?: (line: KeyHolderRuleLine) => void;
}

const RULES: readonly KeyHolderRule[] = ['off', 'report', 'enforce'];
/** setTimeout's longest delay. A longer one fires at once, so every judge would be late. */
const MAX_BUDGET_MS = 2_147_483_647;
const UNREAD: RuleVerdict = { accept: false, reason: 'unread' };
/** Under report, what any answer but an acceptance becomes: accepted, and saying it was not enforced. */
const NOT_ENFORCED: RuleVerdict = { accept: true, reason: 'not_enforced' };

/**
 * A host's flag, read: `report` and `enforce` as written, trimmed, and anything else `off`. `unknown` hears a value
 * that is set but none of the three, cut to 32 characters, so a typo can be logged rather than silently run as off.
 * What `unknown` throws reaches the caller.
 */
export function keyHolderRule(value: string | undefined | null, unknown?: (value: string) => void): KeyHolderRule {
    const v = typeof value === 'string' ? value.trim() : '';
    if (v === 'report' || v === 'enforce') return v;
    if (v !== '' && v !== 'off') unknown?.(v.slice(0, 32));
    return 'off';
}

type Found = 'accepted' | 'refused' | 'unread';

function read(v: unknown): { found: Found; verdict: RuleVerdict } {
    if (!v || typeof v !== 'object') return { found: 'unread', verdict: UNREAD };
    const { accept, reason, read } = v as Record<string, unknown>;
    if (typeof accept !== 'boolean' || typeof reason !== 'string') return { found: 'unread', verdict: UNREAD };
    if (accept) return { found: 'accepted', verdict: read === 'partial' ? { accept, reason, read } : { accept, reason } };
    return { found: reason === 'unread' ? 'unread' : 'refused', verdict: { accept, reason } };
}

/** `call()`'s answer, or `late` once `ms` pass first; a throw, sync or async, is undefined. No timer outlives it. */
async function within(call: () => Promise<unknown>, ms: number): Promise<unknown> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<typeof LATE>((resolve) => {
        timer = setTimeout(() => resolve(LATE), ms);
    });
    try {
        return await Promise.race([Promise.resolve().then(call), late]);
    } catch {
        return undefined;
    } finally {
        clearTimeout(timer);
    }
}
const LATE = Symbol('late');

const WORST: Found[] = ['refused', 'unread', 'accepted'];
const REFUSAL_ORDER: readonly KeyHolderRefusal[] = [...KEY_HOLDER_REFUSALS, 'other'];

/** A refusal's reason as a line may carry it: one of the judge's own, or `other`, so no text an inner judge made is logged. */
function refusal(reason: string): KeyHolderRefusal {
    return (KEY_HOLDER_REFUSALS as readonly string[]).includes(reason) ? (reason as KeyHolderRefusal) : 'other';
}

/**
 * The judge a verifier is given under `rule`: none under `off`, so the verifier asks none. Under `enforce` it answers
 * the judge's verdict, and unread for a judge that is missing, throws, answers no verdict, or takes longer than
 * `budgetMs`. Under `report` it answers an acceptance as the judge gave it and `{ accept: true, reason: 'not_enforced' }`
 * for anything else. Both log every call. It carries judgeMany only where the judge does. A rule that is none of the
 * three, a budget that is not a positive number of at most 2147483647 ms, an empty surface, or a judge or log that is
 * not a function is the caller's mistake: a TypeError.
 */
export function ruledJudge(
    rule: KeyHolderRule,
    judge: InnerJudge | null | undefined,
    { budgetMs, surface, log }: RuledJudgeOptions
): RuledJudge | undefined {
    if (!RULES.includes(rule)) throw new TypeError('ruledJudge: rule must be off, report or enforce');
    if (typeof budgetMs !== 'number' || !(budgetMs > 0 && budgetMs <= MAX_BUDGET_MS)) {
        throw new TypeError('ruledJudge: budgetMs must be a positive number of milliseconds, at most 2147483647');
    }
    if (typeof surface !== 'string' || surface === '') throw new TypeError('ruledJudge: surface must be a word');
    if (judge !== null && judge !== undefined && typeof judge !== 'function') {
        throw new TypeError('ruledJudge: judge must be a function');
    }
    if (log !== undefined && typeof log !== 'function') throw new TypeError('ruledJudge: log must be a function');
    if (rule === 'off') return undefined;

    const answer = ({ found, verdict }: { found: Found; verdict: RuleVerdict }): RuleVerdict =>
        rule === 'enforce' ? verdict : found === 'accepted' ? verdict : NOT_ENFORCED;

    const timed = async (call: (() => Promise<unknown>) | null, signatures: number) => {
        const started = Date.now();
        const got = call ? await within(call, budgetMs) : undefined;
        return { got, signatures, judge_ms: Math.max(0, Math.round(Date.now() - started)), timed_out: got === LATE };
    };

    const note = (rs: { found: Found; verdict: RuleVerdict }[], t: { signatures: number; judge_ms: number; timed_out: boolean }) => {
        const key_holder = WORST.find((w) => rs.some((r) => r.found === w)) ?? 'accepted';
        const refused = new Set(rs.filter((r) => r.found === 'refused').map((r) => refusal(r.verdict.reason)));
        const refusals = REFUSAL_ORDER.filter((x) => refused.has(x));
        try {
            log?.({ surface, rule, key_holder, signatures: t.signatures, judge_ms: t.judge_ms, budget_ms: budgetMs, timed_out: t.timed_out, refusals });
        } catch {
            // A log that fails never changes a verdict.
        }
    };

    const one = async (address: string, evidence: RuleEvidence = {}): Promise<RuleVerdict> => {
        const t = await timed(judge ? () => judge(address, evidence) : null, 1);
        const r = read(t.got);
        note([r], t);
        return answer(r);
    };

    const inner = judge?.judgeMany;
    if (!judge || typeof inner !== 'function') return one;

    const many = async (signatures: readonly { address: string; evidence?: RuleEvidence }[]): Promise<RuleVerdict[]> => {
        if (signatures.length === 0) return [];
        const t = await timed(() => inner.call(judge, signatures), signatures.length);
        const rs =
            Array.isArray(t.got) && t.got.length === signatures.length
                ? t.got.map(read)
                : signatures.map(() => read(undefined));
        note(rs, t);
        return rs.map(answer);
    };
    return Object.assign(one, { judgeMany: many });
}
