// Anchored polls (SPEC §4.6): whether a ballot is in time is decided by the
// Bitcoin block whose OpenTimestamps proof commits to the signed ballot.

import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import { canonicalSignature } from '@orangecheck/bip322';

import { canonicalBytes } from './canonical.js';
import type { Ballot, Poll } from './types.js';
import { isBlockHeight, parseUtc } from './verify.js';

/** A poll whose deadline is at or after this instant is an anchored poll. */
export const ANCHOR_CUTOVER = '2026-11-15T00:00:00Z';
/** `G`: blocks after `H_close` in which an anchor still counts. */
export const ANCHOR_GRACE_BLOCKS = 36;
/** Confirmations the last anchorable block needs before a tally is final. */
export const ANCHOR_FINAL_CONFIRMATIONS = 6;
/** `content.mime` of an OC Stamp over a ballot. */
export const BALLOT_STAMP_MIME = 'application/vnd.oc-vote.ballot+json';

/** Whether `poll` is anchored (SPEC §4.6). A deadline that does not parse is not. */
export function isAnchoredPoll(poll: Pick<Poll, 'deadline'>): boolean {
    const deadline = parseUtc(poll.deadline);
    return deadline !== null && deadline >= Date.parse(ANCHOR_CUTOVER);
}

/** The highest block an anchor may sit in and still count: `H_close + G`. */
export function lastAnchorHeight(closeHeight: number): number {
    return closeHeight + ANCHOR_GRACE_BLOCKS;
}

/**
 * Whether a tally of an anchored poll is final at `tipHeight`: `H_close` is
 * known and the tip is at least `H_close + G + 6`. A null `closeHeight` means
 * no block's median_time_past has passed the deadline yet.
 */
export function anchoredTallyIsFinal(closeHeight: number | null, tipHeight: number): boolean {
    return closeHeight !== null && tipHeight >= closeHeight + ANCHOR_GRACE_BLOCKS + ANCHOR_FINAL_CONFIRMATIONS;
}

/**
 * `anchor_digest` (SPEC §7.4): the SHA-256 of the ballot's canonical bytes with
 * its signature in canonical text, so every base64 text of one signature has
 * one digest. Null when `sig.value` does not decode. Compute it only for a copy
 * whose signature verified: a stamp over any other copy anchors nothing.
 */
export function ballotAnchorDigest(ballot: Ballot): string | null {
    const value = typeof ballot.sig?.value === 'string' ? canonicalSignature(ballot.sig.value) : null;
    if (value === null) return null;
    const bytes = new TextEncoder().encode(canonicalBytes({ ...ballot, sig: { ...ballot.sig, value } }));
    return bytesToHex(sha256(bytes));
}

/**
 * The `content` an OC Stamp over `ballot` carries (SPEC §4.6): the signed
 * ballot's canonical bytes, its signature in canonical text. Throws on a
 * ballot that is not signed yet, whose stamp would anchor nothing.
 */
export function ballotStampContent(ballot: Ballot): { hash: string; length: number; mime: string } {
    const value = typeof ballot.sig?.value === 'string' ? canonicalSignature(ballot.sig.value) : null;
    if (value === null) {
        throw new Error('ballotStampContent: stamp a ballot only once it is signed (SPEC §4.6)');
    }
    const bytes = new TextEncoder().encode(canonicalBytes({ ...ballot, sig: { ...ballot.sig, value } }));
    return { hash: `sha256:${bytesToHex(sha256(bytes))}`, length: bytes.length, mime: BALLOT_STAMP_MIME };
}

/**
 * The lowest anchor over one copy of a ballot (SPEC §4.6), the `anchorOf` that
 * `tally` takes, from every stamp copy read from every relay: the lowest height
 * among stamps whose `content.hash` is `sha256:<anchorDigest>` and whose anchor
 * `verifyAnchor` confirms. A stamp over the ballot's `ballot_id` never matches.
 * `verifyAnchor` must rebuild the stamp's id from the same object, check the
 * stamp's signature, and only then walk its OpenTimestamps proof to a block
 * header the caller checked, returning that header's height or null, as
 * stamp-core `verify` does: a copy no key signed then costs no header read. It must throw when it cannot check (headers
 * unreachable), and then this rejects too, even if another copy verified: the
 * copy that could not be checked may hold the lowest anchor, and a failed
 * lookup is never a missing anchor. Never pass one copy per ballot or per `d`
 * tag: copies of one stamp carry different proofs.
 */
export async function anchorHeightFromStamps(
    anchorDigest: string,
    stamps: readonly unknown[],
    verifyAnchor: (stamp: { content: { hash: string } }) => Promise<number | null> | number | null
): Promise<number | null> {
    const want = `sha256:${anchorDigest}`;
    let lowest: number | null = null;
    for (const stamp of stamps) {
        const hash = (stamp as { content?: { hash?: unknown } } | null)?.content?.hash;
        if (hash !== want) continue;
        const height = await verifyAnchor(stamp as { content: { hash: string } });
        if (isBlockHeight(height) && (lowest === null || height < lowest)) lowest = height;
    }
    return lowest;
}
