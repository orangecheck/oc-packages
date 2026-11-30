// Types for oc-vote-protocol v0 objects.
// Mirrors the schemas in SPEC.md §3 (poll), §4 (ballot), §6.3 (reveal).

/** SPEC §12. The `v: 0` on each interface below is a compile-time literal, and
 *  types are erased — these constants are what the runtime gates compare
 *  against, the same role `ENVELOPE_VERSION` plays in lock/stamp/pledge/agent. */
export type { KeyHolderCheck, KeyHolderEvidence, KeyHolderJudge, KeyHolderVerdict } from './key-holder.js';

export const POLL_VERSION = 0 as const;
export const BALLOT_VERSION = 0 as const;
export const REVEAL_VERSION = 0 as const;

export type WeightMode = 'one_per_address' | 'sats' | 'sats_days' | string;
export type PollMode = 'public' | 'secret';
export type Tiebreak = 'latest' | 'first';

export interface PollOption {
    id: string;
    label: string;
}

export interface BipSig {
    alg: 'bip322';
    pubkey: string;
    value: string;
}

export interface WeightParams {
    cap_days?: number;
    [k: string]: unknown;
}

export interface Poll {
    v: 0;
    kind: 'oc-vote/poll';
    creator: string;
    question: string;
    options: PollOption[];
    deadline: string;
    snapshot_block: number | 'deadline';
    weight_mode: WeightMode;
    weight_params: WeightParams | null;
    min_sats: number;
    min_days: number;
    mode: PollMode;
    reveal_pk: string | null;
    tiebreak: Tiebreak;
    notes: string | null;
    created_at: string;
    sig: BipSig;
}

export interface BallotSecret {
    /** OC Lock v2 envelope encrypting the chosen option id to the poll's reveal_pk. */
    envelope: Record<string, unknown>;
    /** SHA-256 of `oc-vote/v0/commit\npoll_id: …\nvoter: …\noption: …\n`. */
    commit: string;
}

export interface Ballot {
    v: 0;
    kind: 'oc-vote/ballot';
    poll_id: string;
    voter: string;
    /** In public mode: the chosen option id, or "withdraw". In secret mode: null. */
    option: string | null;
    attestation_id: string | null;
    secret: BallotSecret | null;
    created_at: string;
    sig: BipSig;
}

export interface Reveal {
    v: 0;
    kind: 'oc-vote/reveal';
    poll_id: string;
    reveal_sk: string;
    revealed_at: string;
    sig: BipSig;
}

/** A UTXO at a snapshot block, for weight computation. */
export interface Utxo {
    value: number;
    confirmed_height: number;
}

/**
 * `(addr, snapshot_height) -> list of UTXOs controlled by addr at that height`.
 * When the chain could not be read for that address, throw `UtxoUnreadError`:
 * the voter is then unread, never weighed 0, and the tally is `unread`. Any
 * other throw aborts the tally, as before.
 */
export type UtxoLookup = (addr: string, snapshot: number) => Utxo[] | Promise<Utxo[]>;

/**
 * Why a voter's coins were not read: no chain API answered (`chain_unread`; ask
 * again), the address holds more coins than the API lists (`utxo_cap_unread`;
 * asking again does not help), or the API refused the lookup
 * (`provider_refused_unread`). The names are @orangecheck/sdk 1.21.0's.
 */
export type UtxoUnreadReason = 'chain_unread' | 'utxo_cap_unread' | 'provider_refused_unread';

export interface TallyTurnout {
    voters: number;
    weight: number;
}

/** Fields every tally result carries (SPEC §8). */
export interface TallyResultHead {
    /** What decided whether a ballot was in time: its anchor, or the voter's own `created_at`. */
    basis: 'anchored' | 'voter_clocks';
    /** `H_close` for an anchored poll, null until a block's median_time_past passes the deadline; absent otherwise. */
    close_height?: number | null;
}

export interface TalliedResult extends TallyResultHead {
    /** `provisional` until an anchored poll's tip reaches `H_close + G + 6` (SPEC §4.6, §8). */
    state: 'tallied' | 'provisional';
    snapshot_block: number;
    turnout: TallyTurnout;
    tallies: Record<string, number>;
    /** Ascending `ballot_id` of the ballot that stood for each voter, withdrawals and zero weights included. */
    counted: string[];
    /** Provisional tallies only: how many counted ballots have no anchor at or below `H_close + G` yet. */
    unanchored?: number;
    /**
     * With a key-holder judge only (SPEC §8 step 5a): the voters left out
     * because their pending ballots could change their option, ascending.
     * `tallies` are then the settled figures, not final counts: never show
     * them as final. Absent when there are none.
     */
    unread?: { voter: string; reason: 'key_holder_unread' }[];
}

export interface AwaitingRevealResult extends TallyResultHead {
    state: 'awaiting_reveal';
}

/** The snapshot block is not yet known or has fewer than 6 confirmations (SPEC §10.5). */
export interface DeferredResult extends TallyResultHead {
    state: 'deferred';
    code: 'E_REORG';
}

/**
 * Some counted voters' coins could not be read at the snapshot (SPEC §8): there
 * is no count, as for a ballot read that fell short, only who could not be read.
 * Never weighed 0 and never final; tally again once the chain answers.
 */
export interface UnreadResult extends TallyResultHead {
    state: 'unread';
    snapshot_block: number;
    /** Ascending by voter: the voters whose coins could not be read, and why. */
    unread: { voter: string; reason: UtxoUnreadReason }[];
}

export type TallyResult = TalliedResult | AwaitingRevealResult | DeferredResult | UnreadResult;

/** With a key-holder judge: `unread` also lists voters whose pending ballots could change the result (SPEC §8 step 5a). */
export interface KeyHolderUnreadResult extends TallyResultHead {
    state: 'unread';
    snapshot_block: number;
    /** Ascending by voter. */
    unread: { voter: string; reason: UtxoUnreadReason | 'key_holder_unread' }[];
}

/** The poll's creator's key holder could not be read: no count (SPEC §8 step 1, §10 item 10). */
export interface PollUnreadResult extends TallyResultHead {
    state: 'unread';
    poll: 'key_holder_unread';
}

/** What `tally` gives when passed `keyHolder`: TallyResult's states, and two more ways to be unread. */
export type JudgedTallyResult = TalliedResult | AwaitingRevealResult | DeferredResult | KeyHolderUnreadResult | PollUnreadResult;

/** Error codes per SPEC §9. Non-weight-returning conditions. */
export type VoteErrorCode =
    | 'E_BAD_SIG'
    | 'E_WRONG_POLL'
    | 'E_PAST_DEADLINE'
    | 'E_UNKNOWN_OPTION'
    | 'E_COMMIT_MISMATCH'
    | 'E_BELOW_THRESHOLD'
    | 'E_NO_REVEAL'
    | 'E_NOT_ANCHORED'
    | 'E_REORG'
    | 'E_UNSUPPORTED_MODE'
    /** OC Attest KEY-HOLDER.md §8 refuses the poll's signature (SPEC §10 item 10; 3.1.0). */
    | 'E_KEY_HOLDER_REFUSED';
