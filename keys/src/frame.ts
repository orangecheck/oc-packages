// The key frame's calls to ochk.io (README §9). The frame builds each request with these and reads each
// answer with these, and ochk.io's tests send the same requests and read their answers with the same
// readers, so a field renamed on either side fails the other's tests. Each reader takes what JSON.parse
// gave and never throws.
import { fromB64url } from './bytes';
import type { TakeoverRequest } from './issue';
import { isLockBundle, type LockBundle, type LockedCopy, type LockedKeyCopy, type PasskeyCopy } from './lock';
import type { SignPurpose } from './page';
import { isDidOc, isMainnetP2wpkh, parseRecord, verifyRecord, type SignedRecord, type Since } from './records';
import { isRotateDepth, type RotateDepth } from './rotate';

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
    // Sign-in with a lock passkey, framed on ochk.app's /signin: options take no ticket, verify takes theirs.
    signin: {
        options: '/api/auth/keys/signin/options',
        verify: '/api/auth/keys/signin/verify',
    },
} as const;

/** The fewest bytes a finish challenge may have. */
export const FINISH_CHALLENGE_MIN = 16;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const B64URL_43 = /^[A-Za-z0-9_-]{43}$/;
const TICKET = /^[A-Za-z0-9_-]{16,512}$/;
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

/** PUT copy: the new passkey's copy, and with a v2 copy the bundle it opens. */
export function copyRequest(takeoverId: string, copy: PasskeyCopy, bundle?: LockBundle) {
    return { takeover_id: takeoverId, copy, ...(bundle ? { bundle } : {}) };
}

/** POST finish: the assertion over the finish challenge (WebAuthn JSON), and the signed takeover request. */
export function finishRequest(takeoverId: string, assertion: unknown, request: TakeoverRequest) {
    return { takeover_id: takeoverId, assertion, request };
}

/** POST lock finish for add_passkey: the registration, the copy locked to it (v2 once the account has a bundle), and the authorize signature. */
export function lockFinishRequest(
    changeId: string,
    b: { registration: unknown; copy: PasskeyCopy; addressSig: string }
) {
    return { change_id: changeId, registration: b.registration, copy: b.copy, address_sig: b.addressSig };
}

/** POST lock finish for phrase_copy: the copy of I locked under W, and the authorize signature. */
export function phraseFinishRequest(changeId: string, b: { copy: LockedCopy; addressSig: string }) {
    return { change_id: changeId, copy: b.copy, address_sig: b.addressSig };
}

/**
 * POST lock finish for wallet_rotate: the new bundle, each passkey's copy of its K, a restore's new passkey's
 * registration, and the authorize signature.
 */
export function rotateFinishRequest(
    changeId: string,
    b: {
        bundle: LockBundle;
        copies: { credential_id: string; copy: LockedKeyCopy }[];
        registration?: unknown;
        addressSig: string;
    }
) {
    return {
        change_id: changeId,
        bundle: b.bundle,
        copies: b.copies,
        ...(b.registration === undefined ? {} : { registration: b.registration }),
        address_sig: b.addressSig,
    };
}

/** POST signin options: ochk.app's PKCE S256 challenge, which the one-time code redeems only with its verifier. */
export function signInOptionsRequest(codeChallenge: string) {
    return { code_challenge: codeChallenge };
}

/** POST signin verify, under the options' ticket: the assertion (WebAuthn JSON). */
export function signInVerifyRequest(assertion: unknown) {
    return { assertion };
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
export function answeredState(v: unknown, state: 'awaiting_handover' | 'copy_stored' | 'committed'): boolean {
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

const sameFields = (sent: object, got: unknown): boolean => {
    if (!isObject(got)) return false;
    const keys = Object.keys(sent).sort();
    return Object.keys(got).sort().join() === keys.join() && keys.every((k) => got[k] === (sent as Record<string, unknown>)[k]);
};

/** The copy ochk.io returned is, field by field, the copy the frame sent. */
export function sameCopy(sent: PasskeyCopy, got: unknown): boolean {
    return sameFields(sent, got);
}

/**
 * Reads the copy's GET: the copy ochk.io keeps, which must be the one sent, and the request options for
 * the passkey's check, whose challenge (FINISH_CHALLENGE_MIN bytes or more) the finish's assertion signs.
 */
export function readStoredCopy(
    v: unknown,
    sent: PasskeyCopy,
    sentBundle?: LockBundle
):
    | { ok: true; copy: PasskeyCopy; challenge: Uint8Array; timeout?: number }
    | { ok: false; reason: 'copy_invalid' | 'attempt_invalid' } {
    if (!isObject(v) || !sameCopy(sent, v.copy)) return { ok: false, reason: 'copy_invalid' };
    // The bundle sent with a v2 copy, field by field; none with a v1 copy.
    if (sentBundle ? !sameFields(sentBundle, v.bundle) : v.bundle !== undefined && v.bundle !== null) {
        return { ok: false, reason: 'copy_invalid' };
    }
    const get: Record<string, unknown> = isObject(v.get) ? v.get : {};
    const challenge = typeof get.challenge === 'string' ? fromB64url(get.challenge) : null;
    if (!challenge || challenge.length < FINISH_CHALLENGE_MIN) return { ok: false, reason: 'attempt_invalid' };
    const t = get.timeout;
    const timeout = typeof t === 'number' && Number.isSafeInteger(t) && t > 0 ? t : undefined;
    return { ok: true, copy: v.copy as PasskeyCopy, challenge, ...(timeout ? { timeout } : {}) };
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
    /** v1 while the account has no bundle, v2 under the bundle's K once it has one. */
    copy: PasskeyCopy;
}

/**
 * The changes lock start opens: a passkey added (on a v1 account, a restore with the phrase too), the phrase copy
 * made, or W replaced at the change's depth.
 */
export type LockOperation = 'add_passkey' | 'phrase_copy' | 'wallet_rotate';

/** What lock start answers, read. */
export interface FrameLockChange {
    change_id: string;
    operation: LockOperation;
    did_oc: string;
    address: string;
    nonce: string;
    copies: LockChangeCopy[];
    /** The account's bundle, which each v2 copy's K opens; null while it has only v1 copies. */
    bundle: LockBundle | null;
    /** The account's phrase copy of I, which the 24 words open; null when it has none. */
    phrase: LockedCopy | null;
    /** wallet_rotate's depth, fixed at its ticket; never for another operation. */
    depth?: RotateDepth;
    /** The new passkey's creation options (WebAuthn JSON), when ochk.io sent them; only for add_passkey or a restore. */
    create?: Record<string, unknown>;
}

/**
 * Each live passkey's copy, as lock start and sign start list them: at least one, each a passkey copy of this account,
 * all v1 while it has no bundle and all v2 of the bundle's K once it has one.
 */
function readCopies(list: unknown, didOc: string, address: string, bundle: LockBundle | null): LockChangeCopy[] | null {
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
        if (bundle ? copy.v !== 2 || copy.kid !== bundle.kid : copy.v !== 1) return null;
        copies.push({
            id,
            credential_id: x.credential_id,
            ...(t === undefined ? {} : { transports: t as string[] }),
            copy: copy as unknown as PasskeyCopy,
        });
    }
    return copies;
}

/** The bundle as lock start and sign start send it: null for none, else a bundle of this account in its exact shape. */
function readBundleField(v: unknown, didOc: string, address: string): LockBundle | null | undefined {
    if (v === undefined || v === null) return null;
    return isLockBundle(v) && v.did_oc === didOc && v.address === address ? v : undefined;
}

/** The phrase copy as lock start sends it: null for none, else a phrase copy of this account under no credential. */
function readPhraseCopy(v: unknown, didOc: string, address: string): LockedCopy | null | undefined {
    if (v === undefined || v === null) return null;
    if (!isObject(v) || v.method !== 'phrase' || v.did_oc !== didOc || v.address !== address) return undefined;
    if (v.credential_id !== undefined) return undefined;
    return v as unknown as LockedCopy;
}

/**
 * Reads lock start's answer for the change `operation` names: its account, nonce, each live passkey's copy, the
 * bundle, the phrase copy and, for wallet_rotate, its depth. A change of another operation than the one asked is
 * `attempt_invalid`.
 */
export function readLockChange(
    v: unknown,
    expect: { did_oc: string; address: string },
    operation: LockOperation = 'add_passkey'
): { ok: true; change: FrameLockChange } | { ok: false; reason: AttemptFailure } {
    const bad = { ok: false as const, reason: 'attempt_invalid' as const };
    if (!isObject(v)) return bad;
    if (typeof v.change_id !== 'string' || !UUID.test(v.change_id)) return bad;
    if (v.operation !== operation || !isDidOc(v.did_oc) || !isMainnetP2wpkh(v.address)) return bad;
    if (v.did_oc !== expect.did_oc || v.address !== expect.address) return { ok: false, reason: 'wrong_account' };
    if (typeof v.nonce !== 'string' || !HEX64.test(v.nonce)) return bad;
    if (operation === 'wallet_rotate' ? !isRotateDepth(v.depth) : v.depth !== undefined) return bad;
    const depth = v.depth as RotateDepth | undefined;
    if (v.create !== undefined && (!isObject(v.create) || !(operation === 'add_passkey' || depth === 'restore'))) return bad;
    const bundle = readBundleField(v.bundle, v.did_oc, v.address);
    if (bundle === undefined) return bad;
    const copies = readCopies(v.copies, v.did_oc, v.address, bundle);
    if (!copies) return bad;
    const phrase = readPhraseCopy(v.phrase, v.did_oc, v.address);
    if (phrase === undefined) return bad;
    return {
        ok: true,
        change: {
            change_id: v.change_id,
            operation,
            did_oc: v.did_oc,
            address: v.address,
            nonce: v.nonce,
            copies,
            bundle,
            phrase,
            ...(depth === undefined ? {} : { depth }),
            ...(v.create === undefined ? {} : { create: v.create as Record<string, unknown> }),
        },
    };
}

/** What signin options answers, read: the verify's ticket, and the get()'s rp ID and challenge. */
export interface FrameSignInOptions {
    ticket: string;
    /** The rp ID ochk.io verifies against, which must be the frame's own host. */
    rpId: string;
    challenge: Uint8Array;
    timeout?: number;
}

/** Reads signin options' answer, or null. The frame sets everything else the get() asks itself. */
export function readSignInOptions(v: unknown): FrameSignInOptions | null {
    if (!isObject(v) || typeof v.ticket !== 'string' || !TICKET.test(v.ticket) || !isObject(v.get)) return null;
    const get = v.get;
    if (typeof get.rpId !== 'string' || get.rpId.length === 0) return null;
    const challenge = typeof get.challenge === 'string' ? fromB64url(get.challenge) : null;
    if (!challenge || challenge.length < FINISH_CHALLENGE_MIN) return null;
    const t = get.timeout;
    const timeout = typeof t === 'number' && Number.isSafeInteger(t) && t > 0 ? t : undefined;
    return { ticket: v.ticket, rpId: get.rpId, challenge, ...(timeout ? { timeout } : {}) };
}

/** Reads signin verify's answer: the one-time code for ochk.app (32 bytes, base64url), or null. */
export function readSignInCode(v: unknown): { code: string } | null {
    if (!isObject(v) || typeof v.code !== 'string' || !B64URL_43.test(v.code)) return null;
    return { code: v.code };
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
    /** The account's bundle, which each v2 copy's K opens; null while it has only v1 copies. */
    bundle: LockBundle | null;
    /** The unlock's get() challenge, 16 bytes or more. ochk.io never sees the assertion. */
    challenge: Uint8Array;
    /** For a wallet link or unlink, the id of the record ochk.io built for the ticket; null for the other purposes. */
    text_sha256: string | null;
}

/**
 * Reads sign start's answer: `wrong_account` for another account than `expect` names, `wrong_opener` for a ticket
 * issued to another origin than the one that opened the window, and `attempt_invalid` for anything else it refuses,
 * a missing opener, another purpose than the one asked, a wallet purpose's missing record id, or a record id for
 * another purpose included.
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
    const wallet = purpose === 'wallet_link' || purpose === 'wallet_unlink';
    if (wallet ? typeof v.text_sha256 !== 'string' || !HEX64.test(v.text_sha256) : v.text_sha256 != null) return bad;
    const get: Record<string, unknown> = isObject(v.get) ? v.get : {};
    const challenge = typeof get.challenge === 'string' ? fromB64url(get.challenge) : null;
    if (!challenge || challenge.length < FINISH_CHALLENGE_MIN) return bad;
    const bundle = readBundleField(v.bundle, v.did_oc, v.address);
    if (bundle === undefined) return bad;
    const copies = readCopies(v.copies, v.did_oc, v.address, bundle);
    if (!copies) return bad;
    return {
        ok: true,
        start: {
            sign_id: v.sign_id,
            purpose,
            opener: v.opener,
            did_oc: v.did_oc,
            address: v.address,
            copies,
            bundle,
            challenge,
            text_sha256: wallet ? (v.text_sha256 as string) : null,
        },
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
