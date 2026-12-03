// The key frame's calls to ochk.io (README §9). The frame builds each request with these and reads each
// answer with these, and ochk.io's tests send the same requests and read their answers with the same
// readers, so a field renamed on either side fails the other's tests. Each reader takes what JSON.parse
// gave and never throws.
import { fromB64url } from './bytes';
import type { TakeoverRequest } from './issue';
import type { LockedCopy } from './lock';
import type { SignPurpose } from './page';
import { isDidOc, isMainnetP2wpkh, parseRecord, verifyRecord, type SignedRecord, type Since } from './records';

/** Carries the attempt's one-time ticket on every call but the two abandons, which carry it in the body. */
export const TICKET_HEADER = 'x-oc-takeover-ticket';

/** ochk.io's routes, on its own origin. */
export const FRAME_ROUTES = {
    takeover: {
        start: '/api/auth/keys/takeover/start',
        handover: '/api/auth/keys/takeover/handover',
        copy: '/api/auth/keys/takeover/copy',
        finish: '/api/auth/keys/takeover/finish',
        abandon: '/api/auth/keys/takeover/abandon',
    },
    lock: {
        start: '/api/auth/keys/lock/start',
        finish: '/api/auth/keys/lock/finish',
        abandon: '/api/auth/keys/lock/abandon',
    },
    sign: {
        ticket: '/api/auth/keys/sign/ticket',
        start: '/api/auth/keys/sign/start',
    },
} as const;

/** The fewest bytes a finish challenge may have. */
export const FINISH_CHALLENGE_MIN = 16;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const WORD = /^[a-z][a-z0-9_]{0,63}$/;

const isObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);

/** A refusal word in ochk.io's form (lower case, digits and underscores), or null for anything else. */
export function reasonWord(v: unknown): string | null {
    return typeof v === 'string' && WORD.test(v) ? v : null;
}

// Requests.

/** The handover's poll and the copy's read are GETs that name the attempt in the query. */
export function attemptPath(path: string, takeoverId: string): string {
    return `${path}?takeover_id=${encodeURIComponent(takeoverId)}`;
}

/** POST handover: the frame key the opener seals I to, and the new passkey's registration (WebAuthn JSON). */
export function handoverRequest(takeoverId: string, frameKey: string, registration: unknown) {
    return { takeover_id: takeoverId, frame_key: frameKey, registration };
}

/** PUT copy: the copy of {I, W} locked to the new passkey. */
export function copyRequest(takeoverId: string, copy: LockedCopy) {
    return { takeover_id: takeoverId, copy };
}

/** POST finish: the assertion over the finish challenge (WebAuthn JSON), and the signed takeover request. */
export function finishRequest(takeoverId: string, assertion: unknown, request: TakeoverRequest) {
    return { takeover_id: takeoverId, assertion, request };
}

/** POST lock finish for add_passkey: the registration, the copy locked to it, and the authorize signature. */
export function lockFinishRequest(
    changeId: string,
    b: { registration: unknown; copy: LockedCopy; addressSig: string }
) {
    return { change_id: changeId, registration: b.registration, copy: b.copy, address_sig: b.addressSig };
}

/** An abandon's body, sent as text/plain: the attempt or change, and the ticket. */
export function leaveBody(id: { takeover_id: string } | { change_id: string }, ticket: string): string {
    return JSON.stringify({ ...id, ticket });
}

// Answers.

/** What start answers: the attempt, which the frame checks before it makes a passkey. */
export interface FrameAttempt {
    takeover_id: string;
    did_oc: string;
    address: string;
    nostr: string;
    /** The custodial binding being taken over, as its signed envelope. */
    binding: SignedRecord;
    issuer: string;
    since: Since;
    /** The passkey's creation options (WebAuthn JSON), for the frame to check against its own rp ID. */
    create: Record<string, unknown>;
}

export type AttemptFailure = 'wrong_account' | 'attempt_invalid';

/**
 * Reads start's answer. Offline: the binding's canonical form, its three signatures and its issuer. The
 * issuer's terms and the header chain are ochk.io's countersign's to check, at finish.
 */
export function readAttempt(
    v: unknown,
    expect: { did_oc: string; address: string }
): { ok: true; attempt: FrameAttempt } | { ok: false; reason: AttemptFailure } {
    const bad = { ok: false as const, reason: 'attempt_invalid' as const };
    if (!isObject(v)) return bad;
    const a = v as Partial<Record<keyof FrameAttempt, unknown>>;
    if (typeof a.takeover_id !== 'string' || !UUID.test(a.takeover_id)) return bad;
    if (!isDidOc(a.did_oc) || !isMainnetP2wpkh(a.address)) return bad;
    if (typeof a.nostr !== 'string' || !HEX64.test(a.nostr)) return bad;
    if (a.did_oc !== expect.did_oc || a.address !== expect.address) return { ok: false, reason: 'wrong_account' };
    if (!isMainnetP2wpkh(a.issuer) || !isObject(a.create)) return bad;
    const s = a.since as Partial<Since> | undefined;
    if (!isObject(s) || !Number.isSafeInteger(s.height) || s.height! < 0) return bad;
    if (typeof s.block !== 'string' || !HEX64.test(s.block)) return bad;
    const r = parseRecord(isObject(a.binding) ? a.binding.record : undefined);
    if (!r || r.type !== 'binding' || r.keyHolder !== 'orangecheck') return bad;
    if (r.didOc !== a.did_oc || r.address !== a.address || r.nostr !== a.nostr) return bad;
    if (s.height! < r.since.height) return bad;
    // The signatures only, with the attempt's issuer as the one term (a binding by another issuer is
    // issuer_unknown), the binding's own since block as the chain, and no anchor.
    const checked = verifyRecord(
        a.binding,
        {
            issuers: [{ address: a.issuer, from: 0 }],
            suspects: [],
            blockHash: (h) => (h === r.since.height ? r.since.block : undefined),
        },
        null
    );
    // A binding verifies only with the issuer's and the address's signatures.
    if (!checked.ok) return bad;
    return {
        ok: true,
        attempt: {
            takeover_id: a.takeover_id,
            did_oc: a.did_oc,
            address: a.address,
            nostr: a.nostr,
            binding: a.binding as SignedRecord,
            issuer: a.issuer,
            since: { height: s.height!, block: s.block },
            create: a.create,
        },
    };
}

/** What a POST handover or a PUT copy answers when ochk.io took it: the state it moved to. */
export function answeredState(v: unknown, state: 'awaiting_handover' | 'copy_stored'): boolean {
    return isObject(v) && v.state === state;
}

/** What the handover's poll answers. */
export type HandoverPoll =
    | { state: 'awaiting_handover' }
    | { state: 'handed_over'; handover: { enc: string; ciphertext: string } }
    /** Refused or ended: ochk.io's word, `expired` for an attempt past its time, or `unavailable`. */
    | { state: 'ended'; reason: string };

export function readHandoverPoll(v: unknown): HandoverPoll {
    if (!isObject(v)) return { state: 'ended', reason: 'unavailable' };
    const h = v.handover;
    if (isObject(h) && typeof h.enc === 'string' && typeof h.ciphertext === 'string') {
        return { state: 'handed_over', handover: { enc: h.enc, ciphertext: h.ciphertext } };
    }
    if (v.state === 'awaiting_handover') return { state: 'awaiting_handover' };
    return { state: 'ended', reason: reasonWord(v.reason) ?? (v.state === 'expired' ? 'expired' : 'unavailable') };
}

const COPY_KEYS = ['address', 'ciphertext', 'credential_id', 'did_oc', 'method', 'nonce', 'v'];

/** The copy ochk.io returned is, field by field, the copy the frame sent. */
export function sameCopy(sent: LockedCopy, got: unknown): boolean {
    if (!isObject(got)) return false;
    if (Object.keys(got).sort().join() !== COPY_KEYS.join()) return false;
    return COPY_KEYS.every((k) => got[k] === (sent as unknown as Record<string, unknown>)[k]);
}

/**
 * Reads the copy's GET: the copy ochk.io keeps, which must be the one sent, and the request options for
 * the passkey's check, whose challenge (FINISH_CHALLENGE_MIN bytes or more) the finish's assertion signs.
 */
export function readStoredCopy(
    v: unknown,
    sent: LockedCopy
):
    | { ok: true; copy: LockedCopy; challenge: Uint8Array; timeout?: number }
    | { ok: false; reason: 'copy_invalid' | 'attempt_invalid' } {
    if (!isObject(v) || !sameCopy(sent, v.copy)) return { ok: false, reason: 'copy_invalid' };
    const get: Record<string, unknown> = isObject(v.get) ? v.get : {};
    const challenge = typeof get.challenge === 'string' ? fromB64url(get.challenge) : null;
    if (!challenge || challenge.length < FINISH_CHALLENGE_MIN) return { ok: false, reason: 'attempt_invalid' };
    const t = get.timeout;
    const timeout = typeof t === 'number' && Number.isSafeInteger(t) && t > 0 ? t : undefined;
    return { ok: true, copy: v.copy as LockedCopy, challenge, ...(timeout ? { timeout } : {}) };
}

/** What finish answers once the takeover is committed, the first time or again: whether its record is public yet. */
export function readFinished(v: unknown): { record_published: boolean } | null {
    if (!isObject(v) || v.state !== 'taken_over' || typeof v.record_published !== 'boolean') return null;
    return { record_published: v.record_published };
}

/** One lock passkey's copy, as lock start lists it, with its credential id's bytes. */
export interface LockChangeCopy {
    id: Uint8Array;
    credential_id: string;
    transports?: string[];
    copy: LockedCopy;
}

/** What lock start answers for add_passkey, read. */
export interface FrameLockChange {
    change_id: string;
    operation: 'add_passkey';
    did_oc: string;
    address: string;
    nonce: string;
    copies: LockChangeCopy[];
    /** The new passkey's creation options (WebAuthn JSON), when ochk.io sent them. */
    create?: Record<string, unknown>;
}

/** Each live passkey's copy, as lock start and sign start list them: at least one, each a passkey copy of this account. */
function readCopies(list: unknown, didOc: string, address: string): LockChangeCopy[] | null {
    if (!Array.isArray(list) || list.length === 0) return null;
    const copies: LockChangeCopy[] = [];
    for (const x of list as unknown[]) {
        if (!isObject(x) || typeof x.credential_id !== 'string') return null;
        const id = fromB64url(x.credential_id);
        const t = x.transports;
        if (!id || id.length === 0) return null;
        if (t !== undefined && !(Array.isArray(t) && t.every((s) => typeof s === 'string'))) return null;
        const copy = x.copy;
        if (!isObject(copy) || copy.method !== 'passkey' || copy.credential_id !== x.credential_id) return null;
        if (copy.did_oc !== didOc || copy.address !== address) return null;
        copies.push({
            id,
            credential_id: x.credential_id,
            ...(t === undefined ? {} : { transports: t as string[] }),
            copy: copy as unknown as LockedCopy,
        });
    }
    return copies;
}

/** Reads lock start's answer for add_passkey: its account, nonce and each live passkey's copy. */
export function readLockChange(
    v: unknown,
    expect: { did_oc: string; address: string }
): { ok: true; change: FrameLockChange } | { ok: false; reason: AttemptFailure } {
    const bad = { ok: false as const, reason: 'attempt_invalid' as const };
    if (!isObject(v)) return bad;
    if (typeof v.change_id !== 'string' || !UUID.test(v.change_id)) return bad;
    if (v.operation !== 'add_passkey' || !isDidOc(v.did_oc) || !isMainnetP2wpkh(v.address)) return bad;
    if (v.did_oc !== expect.did_oc || v.address !== expect.address) return { ok: false, reason: 'wrong_account' };
    if (typeof v.nonce !== 'string' || !HEX64.test(v.nonce)) return bad;
    if (v.create !== undefined && !isObject(v.create)) return bad;
    const copies = readCopies(v.copies, v.did_oc, v.address);
    if (!copies) return bad;
    return {
        ok: true,
        change: {
            change_id: v.change_id,
            operation: 'add_passkey',
            did_oc: v.did_oc,
            address: v.address,
            nonce: v.nonce,
            copies,
            ...(v.create === undefined ? {} : { create: v.create as Record<string, unknown> }),
        },
    };
}

/** What sign start answers, read: the ticket spent, for this account, purpose and opener. */
export interface FrameSignStart {
    sign_id: string;
    purpose: SignPurpose;
    /** The origin the ticket was issued to, which must be the window's opener. */
    opener: string;
    did_oc: string;
    address: string;
    copies: LockChangeCopy[];
    /** The unlock's get() challenge, 16 bytes or more. ochk.io never sees the assertion. */
    challenge: Uint8Array;
}

/**
 * Reads sign start's answer: `wrong_account` for another account than `expect` names, `wrong_opener` for a ticket
 * issued to another origin than the one that opened the window, and `attempt_invalid` for anything else it refuses,
 * a missing opener or another purpose than the one asked included.
 */
export function readSignStart(
    v: unknown,
    expect: { did_oc: string; address: string; opener: string },
    purpose: SignPurpose
): { ok: true; start: FrameSignStart } | { ok: false; reason: AttemptFailure | 'wrong_opener' } {
    const bad = { ok: false as const, reason: 'attempt_invalid' as const };
    if (!isObject(v)) return bad;
    if (typeof v.sign_id !== 'string' || !UUID.test(v.sign_id) || v.purpose !== purpose) return bad;
    if (!isDidOc(v.did_oc) || !isMainnetP2wpkh(v.address)) return bad;
    if (typeof v.opener !== 'string' || !isOrigin(v.opener)) return bad;
    if (v.did_oc !== expect.did_oc || v.address !== expect.address) return { ok: false, reason: 'wrong_account' };
    if (v.opener !== expect.opener) return { ok: false, reason: 'wrong_opener' };
    const get: Record<string, unknown> = isObject(v.get) ? v.get : {};
    const challenge = typeof get.challenge === 'string' ? fromB64url(get.challenge) : null;
    if (!challenge || challenge.length < FINISH_CHALLENGE_MIN) return bad;
    const copies = readCopies(v.copies, v.did_oc, v.address);
    if (!copies) return bad;
    return {
        ok: true,
        start: { sign_id: v.sign_id, purpose, opener: v.opener, did_oc: v.did_oc, address: v.address, copies, challenge },
    };
}

/** An origin as a browser writes one: scheme, host and port, nothing after. */
function isOrigin(v: string): boolean {
    try {
        return new URL(v).origin === v;
    } catch {
        return false;
    }
}

/** What lock finish answers once add_passkey is committed for exactly the passkey sent, or null. */
export function readLockFinished(v: unknown, credentialId: string): { another_device: boolean } | null {
    if (!isObject(v) || v.state !== 'committed' || v.credential_id !== credentialId) return null;
    if (typeof v.another_device !== 'boolean') return null;
    return { another_device: v.another_device };
}
