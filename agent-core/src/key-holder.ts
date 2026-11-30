// The key-holder rule's types, structural so this package needs none of
// @orangecheck/keys; keys' own tests check that its judge fits them. No imports.

/** What a verifier knows of when a signature was made (OC Attest KEY-HOLDER.md §8). A delegation carries none; an action, its verified anchor. */
export interface KeyHolderEvidence {
    anchoredAt?: number;
    madeAfter?: number;
    live?: boolean;
}

/** OC Attest KEY-HOLDER.md §8's verdict. `{ accept: false, reason: 'unread' }` is not a refusal: check again later. */
export type KeyHolderVerdict = { accept: true; reason: string; read?: 'partial' } | { accept: false; reason: string };

/** The key-holder rule for a signature that already verifies for `address`, as @orangecheck/keys `keyHolderJudge` gives it. */
export type KeyHolderJudge = (address: string, evidence: KeyHolderEvidence) => Promise<KeyHolderVerdict>;

/**
 * SPEC §8.1 step 5a, §8.2 step 8a: `unchecked` when no judge was passed, `unread` when a
 * signer's records could not be read in full, which is not a refusal, else the
 * judge's acceptance. A refusal is `E_KEY_HOLDER_REFUSED`.
 */
export type KeyHolderCheck =
    | { status: 'unchecked' }
    | { status: 'unread' }
    | { status: 'accepted'; reason: string; read?: 'partial' };

/** The judge's answer, or `unread` where it threw or answered nothing a verdict looks like. */
export async function judgeKeyHolder(
    judge: KeyHolderJudge,
    address: string,
    evidence: KeyHolderEvidence
): Promise<KeyHolderCheck | { status: 'refused'; reason: string }> {
    let v: unknown;
    try {
        v = await judge(address, evidence);
    } catch {
        return { status: 'unread' };
    }
    if (!v || typeof v !== 'object') return { status: 'unread' };
    const { accept, reason, read } = v as Record<string, unknown>;
    if (typeof accept !== 'boolean' || typeof reason !== 'string') return { status: 'unread' };
    if (!accept) return reason === 'unread' ? { status: 'unread' } : { status: 'refused', reason };
    return read === 'partial' ? { status: 'accepted', reason, read } : { status: 'accepted', reason };
}

/** A keyHolder that is not a function is the caller's mistake, never a verdict on the artifact: a TypeError. */
export function checkKeyHolder(input: { keyHolder?: unknown }, where: string): void {
    if (input.keyHolder !== undefined && typeof input.keyHolder !== 'function') {
        throw new TypeError(`${where}: keyHolder must be a function`);
    }
}
