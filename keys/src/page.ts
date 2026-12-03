// A page's side of the key window's `sign` (README §11): the request a page posts, the window's answers read, the
// purposes and who may ask each, and the reason words. It imports nothing, so a page loads it without the curve code,
// and the window reads the same request and answers with the same functions, so neither side can rename a field alone.

/** What the window signs for: a re-proof on ochk.app, or a device's bind or revocation on chat.ochk.io or vault.ochk.io. */
export const SIGN_PURPOSES = ['reproof', 'device_bind', 'device_revoke'] as const;
export type SignPurpose = (typeof SIGN_PURPOSES)[number];

/** Who opened the window: the row's `parent` (ochk.app), or an origin in its `signers`. */
export type SignOpener = 'parent' | 'signer';

const ASKS: Readonly<Record<SignOpener, readonly SignPurpose[]>> = {
    parent: ['reproof'],
    signer: ['device_bind', 'device_revoke'],
};

/** Whether `opener` may ask the window to sign for `purpose`. ochk.app binds no device, and a signer re-proves nothing. */
export function mayAsk(opener: SignOpener, purpose: unknown): purpose is SignPurpose {
    const asks: readonly unknown[] = opener === 'parent' || opener === 'signer' ? ASKS[opener] : [];
    return asks.includes(purpose);
}

/** The window's own refusals. */
export const SIGN_REFUSALS = [
    'cancelled',
    'wrong_account',
    'wrong_opener',
    'text_refused',
    'purpose_refused',
    'prf_unsupported',
    'prf_unstable',
    // An assertion without the UV flag: no server checks the window's unlock,
    // so the window holds it to `required` itself.
    'uv_required',
    'busy',
] as const;

/** ochk.io's refusals of the ticket or the start, which the window passes on unchanged. */
export const SIGN_PASSED_REASONS = [
    'closed',
    'not_taken_over',
    'takeover_not_public',
    'passkey_sign_in',
    'not_eligible',
    'expired',
    'rate_limited',
    'unavailable',
] as const;

/** The window's steps, in order, posted as progress. */
export const SIGN_STEPS = ['ready', 'unlock', 'signing'] as const;
export type SignStep = (typeof SIGN_STEPS)[number];

export interface SignRequest {
    id: string;
    op: 'sign';
    ticket: string;
    expect: { did_oc: string; address: string };
    purpose: SignPurpose;
    text: string;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const TICKET = /^[A-Za-z0-9_-]{16,256}$/;
const WORD = /^[a-z][a-z0-9_]{0,63}$/;
const SIGNATURE = /^[A-Za-z0-9+/]{4,2048}={0,2}$/;
const TEXT_MAX = 2048;

const isObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= TEXT_MAX;
const isName = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 128 && !/\s/.test(v);

/** The message a page posts to the window. A field it cannot carry is the caller's mistake: a TypeError. */
export function signRequest(
    id: string,
    a: { ticket: string; expect: { did_oc: string; address: string }; purpose: SignPurpose; text: string }
): SignRequest {
    if (typeof id !== 'string' || !ID.test(id)) throw new TypeError('signRequest: id must be 1 to 64 of A-Z a-z 0-9 _ -');
    if (typeof a?.ticket !== 'string' || !TICKET.test(a.ticket)) throw new TypeError('signRequest: ticket must be base64url');
    if (!isObject(a.expect) || !isName(a.expect.did_oc) || !isName(a.expect.address)) {
        throw new TypeError('signRequest: expect must name the did_oc and the address');
    }
    if (!(SIGN_PURPOSES as readonly unknown[]).includes(a.purpose)) {
        throw new TypeError('signRequest: purpose must be reproof, device_bind or device_revoke');
    }
    if (!isText(a.text)) throw new TypeError(`signRequest: text must be 1 to ${TEXT_MAX} characters`);
    return {
        id,
        op: 'sign',
        ticket: a.ticket,
        expect: { did_oc: a.expect.did_oc, address: a.expect.address },
        purpose: a.purpose,
        text: a.text,
    };
}

/** The window's read of a request: what `signRequest` builds, or null. It never throws. */
export function readSignRequest(v: unknown): SignRequest | null {
    if (!isObject(v) || v.op !== 'sign' || typeof v.id !== 'string' || !ID.test(v.id)) return null;
    if (typeof v.ticket !== 'string' || !TICKET.test(v.ticket)) return null;
    const e = v.expect;
    if (!isObject(e) || !isName(e.did_oc) || !isName(e.address)) return null;
    if (!(SIGN_PURPOSES as readonly unknown[]).includes(v.purpose) || !isText(v.text)) return null;
    return {
        id: v.id,
        op: 'sign',
        ticket: v.ticket,
        expect: { did_oc: e.did_oc, address: e.address },
        purpose: v.purpose as SignPurpose,
        text: v.text,
    };
}

export type SignAnswer =
    | { step: SignStep }
    | { ok: true; address: string; signature: string }
    | { ok: false; reason: string };

/**
 * A message from the window, read for the request `expect.id`: a step, the signature by `expect.address`, or a
 * refusal word. A signature by another address answers `wrong_account`. Null for a message about another request,
 * or one this cannot read. It never throws.
 */
export function readSignAnswer(v: unknown, expect: { id: string; address: string }): SignAnswer | null {
    if (!isObject(v) || v.id !== expect.id) return null;
    if ('progress' in v) {
        if ('ok' in v || !(SIGN_STEPS as readonly unknown[]).includes(v.progress)) return null;
        return { step: v.progress as SignStep };
    }
    if (v.ok === true) {
        if (typeof v.address !== 'string' || typeof v.signature !== 'string' || !SIGNATURE.test(v.signature)) return null;
        if (v.address !== expect.address) return { ok: false, reason: 'wrong_account' };
        return { ok: true, address: v.address, signature: v.signature };
    }
    if (v.ok === false && typeof v.reason === 'string' && WORD.test(v.reason)) return { ok: false, reason: v.reason };
    return null;
}
