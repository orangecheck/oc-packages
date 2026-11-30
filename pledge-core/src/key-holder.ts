// The key-holder rule's types, structural so this package needs none of
// @orangecheck/keys; keys' own tests check that its judge fits them. No imports.

/** What a verifier knows of when a signature was made (OC Attest KEY-HOLDER.md §8). No pledge, outcome or abandonment carries any. */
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
 * SPEC §11 item 16: `unchecked` when no judge was passed or there is no
 * signature to judge, `unread` when the signer's records could not be read in
 * full, which is not a refusal and makes the state unchecked, else the judge's
 * acceptance. A refusal fails the envelope's check.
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
