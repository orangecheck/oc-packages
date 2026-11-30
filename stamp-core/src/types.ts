// Wire types for OC Stamp v1 envelopes. See SPEC.md §4.

import type { KeyHolderCheck, KeyHolderJudge } from './key-holder.js';

export type { KeyHolderCheck, KeyHolderEvidence, KeyHolderJudge, KeyHolderVerdict } from './key-holder.js';

export const ENVELOPE_VERSION = 1 as const;

export type EnvelopeKind = 'stamp';

export interface StampContent {
    /** "sha256:<64-hex>" */
    hash: string;
    length: number;
    /** RFC 6838 media type. "application/octet-stream" if unknown. */
    mime: string;
    /** Optional pointer — not cryptographic. */
    ref: string | null;
}

export interface StampSigner {
    address: string;
    alg: 'bip322';
}

export interface StampStake {
    /** SHA-256 hex of an OrangeCheck canonical message. */
    attestation_id: string;
    sats_bonded: number;
    days_unspent: number;
}

export type OtsStatus = 'pending' | 'confirmed';

export interface StampOts {
    status: OtsStatus;
    /** Base64-encoded OpenTimestamps proof. */
    proof: string;
    calendars: string[];
    block_height: number | null;
    block_hash: string | null;
    /** ISO 8601 UTC of the upgrade; null while pending. */
    upgraded_at: string | null;
}

export interface StampSignature {
    alg: 'bip322';
    pubkey: string; // MUST equal signer.address
    value: string; // base64 BIP-322 signature over hex(id)
}

export interface StampEnvelope {
    v: typeof ENVELOPE_VERSION;
    kind: EnvelopeKind;
    id: string; // 64-hex of sha256(canonical_message)
    content: StampContent;
    signer: StampSigner;
    signed_at: string; // ISO 8601 UTC
    stake: StampStake | null;
    ots: StampOts | null;
    sig: StampSignature;
}

// Inputs to stamp() / verify().

export interface CanonicalMessageInput {
    address: string;
    /** "sha256:<64-hex>" */
    content_hash: string;
    content_length: number;
    /** "application/octet-stream" if unknown. */
    content_mime: string;
    /** `YYYY-MM-DDTHH:MM:SSZ` or `YYYY-MM-DDTHH:MM:SS.sssZ` (SPEC §0). */
    signed_at: string;
}

export interface StampInput {
    /** The bytes being stamped, or their pre-computed hash. Exactly one is required. */
    content: Uint8Array | { hash: string; length: number };
    mime: string;
    ref?: string | null;
    signer: {
        address: string;
        /**
         * Returns a BIP-322 base64 signature of the given message bytes as UTF-8.
         * The caller supplies the wallet adapter. Called once per stamp() invocation.
         */
        signMessage: (msg: string) => Promise<string>;
    };
    stake?: StampStake | null;
    /**
     * When it was signed. Defaults to now.
     *
     * - A `Date` keeps its milliseconds: `2026-04-24T18:30:00.123Z`, or
     *   `2026-04-24T18:30:00Z` when they are zero.
     * - A string must already be `YYYY-MM-DDTHH:MM:SSZ` or
     *   `YYYY-MM-DDTHH:MM:SS.sssZ` (SPEC §0) and is used exactly as given.
     *
     * stamp() never rounds or reformats it; anything else throws E_MALFORMED.
     */
    signedAt?: Date | string;
}

export interface VerifyInput {
    envelope: StampEnvelope;
    /**
     * Optional: the content bytes. If present, verify() additionally checks that
     * sha256(content) matches envelope.content.hash.
     */
    content?: Uint8Array;
    /**
     * Verifier for BIP-322. Plugged in by the caller because signature verification
     * libraries differ across Node, browser, and CLI environments.
     *
     * Called as `verifyBip322(message, signatureB64, address)`, where `message`
     * is the envelope id as 64 lowercase hex characters (SPEC §4.5).
     *
     * Required unless `skipSignatureVerification` is true: without it, verify()
     * fails closed with `E_BAD_SIG` ("no BIP-322 verifier supplied").
     */
    verifyBip322?: (msg: string, signatureB64: string, address: string) => Promise<boolean>;
    /**
     * Optional hook for OTS anchor verification. If present and ots.status === "confirmed",
     * the caller-supplied function walks the proof and returns true iff it chains to a
     * real Bitcoin block header at the declared height.
     *
     * `envelopeId` is the 64-char hex envelope id (equals the 32-byte digest committed
     * by the OTS proof, hex-encoded). Passing it explicitly lets the verifier avoid
     * the broken "look up the digest from the block hash" dance the old adapter
     * tried to do.
     *
     * Without this hook a confirmed proof is reported as `claimed`: the `ots` block is
     * not covered by the signature, so its block is the envelope's say-so until a
     * verifier walks the proof (SPEC §6.3). Only a passing hook yields `confirmed`.
     *
     * Resolve `false` only for a decided no: the header was read and the proof does
     * not lead to it (`E_BAD_ANCHOR`). Throw when the check could not be made, for
     * example when the header source did not answer: the anchor is then reported as
     * `unchecked`, with the reason, never as `E_BAD_ANCHOR` (SPEC §8.1 step 5).
     */
    verifyOtsAnchor?: (
        proofB64: string,
        blockHeight: number,
        blockHash: string,
        envelopeId: string
    ) => Promise<boolean>;
    /**
     * Skip the BIP-322 signature verification. Default false. Useful for test vectors
     * where signatures are placeholders, or for preview UIs that re-verify separately.
     */
    skipSignatureVerification?: boolean;
    /**
     * Optional: judge the signer's key holder (SPEC §8.1 step 8) with no
     * evidence. A judge that throws leaves it `unread`. Without one the result
     * says `keyHolder: { status: 'unchecked' }`.
     */
    keyHolder?: KeyHolderJudge;
}

export type VerifyErrorCode =
    | 'E_UNSUPPORTED_VERSION'
    | 'E_MALFORMED'
    | 'E_BAD_ID'
    | 'E_BAD_SIG'
    | 'E_BAD_ANCHOR'
    | 'E_NO_ANCHOR'
    | 'E_BAD_CONTENT'
    | 'E_STAKE_UNMET'
    | 'E_CALENDAR_UNREACHABLE'
    | 'E_KEY_HOLDER_REFUSED';

export interface VerifyOk {
    ok: true;
    envelope: StampEnvelope;
    canonicalMessage: string;
    id: string;
    anchor:
        | { status: 'none' }
        | { status: 'pending' }
        | { status: 'claimed'; blockHeight: number; blockHash: string; verified: false }
        /** `verifyOtsAnchor` could not make the check (headers unreachable); try again. */
        | { status: 'unchecked'; blockHeight: number; blockHash: string; verified: false; reason: string }
        | { status: 'confirmed'; blockHeight: number; blockHash: string; verified: true };
    keyHolder: KeyHolderCheck;
}

export interface VerifyErr {
    ok: false;
    code: VerifyErrorCode;
    message: string;
}

export type VerifyResult = VerifyOk | VerifyErr;
