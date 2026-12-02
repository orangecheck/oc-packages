// The key-holder rule's types, structural so this package needs none of
// @orangecheck/keys; keys' own tests check that its judge fits them. No imports.

/** What a verifier knows of when a signature was made (KEY-HOLDER.md §8). An attestation carries none. */
export interface KeyHolderEvidence {
    anchoredAt?: number;
    madeAfter?: number;
    live?: boolean;
}

/** KEY-HOLDER.md §8's verdict. `{ accept: false, reason: 'unread' }` is not a refusal: check again later. */
export type KeyHolderVerdict = { accept: true; reason: string; read?: 'partial' } | { accept: false; reason: string };

/** The key-holder rule for a signature that already verifies for `address`, as @orangecheck/keys `keyHolderJudge` gives it. */
export type KeyHolderJudge = (address: string, evidence: KeyHolderEvidence) => Promise<KeyHolderVerdict>;

/** The judge's answer: `unread` where it threw or answered nothing a verdict looks like. */
export async function judgeKeyHolder(
    judge: KeyHolderJudge,
    address: string,
    evidence: KeyHolderEvidence
): Promise<'accepted' | 'refused' | 'unread'> {
    let v: unknown;
    try {
        v = await judge(address, evidence);
    } catch {
        return 'unread';
    }
    if (!v || typeof v !== 'object') return 'unread';
    const { accept, reason } = v as Record<string, unknown>;
    if (typeof accept !== 'boolean' || typeof reason !== 'string') return 'unread';
    if (accept) return 'accepted';
    return reason === 'unread' ? 'unread' : 'refused';
}

/** A keyHolder that is not a function is the caller's mistake, never a verdict on what is checked: a TypeError. */
export function checkKeyHolder(opts: { keyHolder?: unknown }, where: string): void {
    if (opts.keyHolder !== undefined && typeof opts.keyHolder !== 'function') {
        throw new TypeError(`${where}: keyHolder must be a function`);
    }
}
