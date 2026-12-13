// The closed set of texts the key window signs (README §11): a re-proof challenge and a wallet link or unlink for
// ochk.app, and a device's bind or revocation for chat.ochk.io and vault.ochk.io. The page or ochk.io builds the text;
// the window only checks that it is exactly one of these, for the account it opened, and signs it.
import { signMessage } from '@orangecheck/bip322';

import { SIGN_PURPOSES, type SignPurpose } from './page';
import { isDidOc, isMainnetP2wpkh, parseRecord, recordId, type AddressKey } from './records';

/** OC Attest SPEC A.1's ack line. */
const AUTH_ACK = 'I authorize this session under the OrangeCheck auth challenge.';
const NONCE = /^[0-9a-f]{32}$/;
const HEX_32_BYTES = /^[0-9a-f]{64}$/;
const HEX_16_BYTES = /^[0-9a-f]{32}$/;
/** A.1 rule 6: whole seconds, UTC. */
const CHALLENGE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
/** What lock-device writes (toISOString), or whole seconds. */
const STATEMENT_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

const CHALLENGE_SPAN_MS = 10 * 60_000;
const ISSUED_AHEAD_MS = 2 * 60_000;
const STATEMENT_SKEW_MS = 10 * 60_000;

/** The account the window opened for, and its clock in Unix milliseconds. */
export interface SignContext {
    didOc: string;
    address: string;
    now: number;
    /** For a wallet link or unlink: the record id ochk.io's sign start named (README §11), the only text it may sign. */
    textSha256?: string;
}

export type SignCheck = { ok: true } | { ok: false; reason: 'purpose_refused' | 'text_refused' };
export type SignResult =
    | { ok: true; address: string; signature: string }
    | { ok: false; reason: 'purpose_refused' | 'text_refused' | 'wrong_account' };

/** A time in `form` that names a real instant, in milliseconds, or null. */
function instant(s: string, form: RegExp): number | null {
    if (!form.test(s)) return null;
    const ms = Date.parse(s);
    if (!Number.isFinite(ms)) return null;
    return new Date(ms).toISOString() === (s.length === 20 ? `${s.slice(0, 19)}.000Z` : s) ? ms : null;
}

/** The text's `n` lines, if it has exactly those, each ended by one LF. A CR fails the exact match of whichever line holds it. */
function lines(text: string, n: number): string[] | null {
    if (!text.endsWith('\n')) return null;
    const ls = text.slice(0, -1).split('\n');
    return ls.length === n ? ls : null;
}

/** The values after `head`, one per key, in order, each line `key: value`. */
function values(text: string, head: string, keys: readonly string[]): string[] | null {
    const ls = lines(text, keys.length + 1);
    if (!ls || ls[0] !== head) return null;
    const out: string[] = [];
    for (const [i, key] of keys.entries()) {
        const line = ls[i + 1]!;
        if (!line.startsWith(`${key}: `)) return null;
        out.push(line.slice(key.length + 2));
    }
    return out;
}

const REPROOF = ['address', 'nonce', 'issued_at', 'expires_at', 'ack', 'audience', 'purpose'] as const;
const BIND = ['address', 'device_pk', 'nostr_pk', 'device_id', 'created_at'] as const;
const REVOKE = ['address', 'device_id', 'revoked_at'] as const;

/** OC Attest A.1, for this address, audience this did:oc, purpose sudo and no other extension, live and short. */
function reproof(text: string, { didOc, address, now }: SignContext): boolean {
    const v = values(text, 'orangecheck-auth', REPROOF);
    if (!v) return false;
    const [a, nonce, issued, expires, ack, audience, purpose] = v;
    if (a !== address || !NONCE.test(nonce!) || ack !== AUTH_ACK || audience !== didOc || purpose !== 'sudo') return false;
    const i = instant(issued!, CHALLENGE_TIME);
    const e = instant(expires!, CHALLENGE_TIME);
    if (i === null || e === null) return false;
    return e > i && e - i <= CHALLENGE_SPAN_MS && now <= e && i <= now + ISSUED_AHEAD_MS;
}

/** OC Lock §3.2 v3, for this address, made within ten minutes of now. */
function bind(text: string, { address, now }: SignContext): boolean {
    const v = values(text, 'oc-lock:device-bind:v3', BIND);
    if (!v) return false;
    const [a, devicePk, nostrPk, deviceId, created] = v;
    const t = instant(created!, STATEMENT_TIME);
    return (
        a === address &&
        HEX_32_BYTES.test(devicePk!) &&
        HEX_32_BYTES.test(nostrPk!) &&
        HEX_16_BYTES.test(deviceId!) &&
        t !== null &&
        Math.abs(t - now) <= STATEMENT_SKEW_MS
    );
}

/** OC Lock §3.5 v2, for this address, dated within ten minutes of now. */
function revoke(text: string, { address, now }: SignContext): boolean {
    const v = values(text, 'oc-lock:device-revoke:v2', REVOKE);
    if (!v) return false;
    const [a, deviceId, revoked] = v;
    const t = instant(revoked!, STATEMENT_TIME);
    return a === address && HEX_16_BYTES.test(deviceId!) && t !== null && Math.abs(t - now) <= STATEMENT_SKEW_MS;
}

/** KEY-HOLDER §2.6 or §2.7, for this account, and exactly the record ochk.io built for the ticket. */
function walletRecord(type: 'wallet-link' | 'wallet-unlink') {
    return (text: string, { didOc, address, textSha256 }: SignContext): boolean => {
        const r = parseRecord(text);
        if (r?.type !== type) return false;
        return r.didOc === didOc && r.address === address && recordId(text) === textSha256;
    };
}

const WALLET_PURPOSES: readonly SignPurpose[] = ['wallet_link', 'wallet_unlink'];

const CHECKS: Record<SignPurpose, (text: string, ctx: SignContext) => boolean> = {
    reproof,
    device_bind: bind,
    device_revoke: revoke,
    wallet_link: walletRecord('wallet-link'),
    wallet_unlink: walletRecord('wallet-unlink'),
};

/**
 * Whether the window may sign `text` for `purpose`, for the account in `ctx`: exactly one of the five forms, in its
 * canonical bytes, ending in one LF. `purpose_refused` for a purpose that is not one of the five, and `text_refused`
 * for any text that is not exactly its form. A context that names no account, or no clock, or a wallet purpose's
 * context with no record id, is the caller's mistake: a TypeError.
 */
export function signable(purpose: SignPurpose, text: string, ctx: SignContext): SignCheck {
    if (!isDidOc(ctx?.didOc)) throw new TypeError('signable: ctx.didOc must be did:oc: and 32 lowercase hex digits');
    if (!isMainnetP2wpkh(ctx.address)) throw new TypeError('signable: ctx.address must be a mainnet P2WPKH address');
    if (typeof ctx.now !== 'number' || !Number.isFinite(ctx.now)) throw new TypeError('signable: ctx.now must be Unix ms');
    if (!(SIGN_PURPOSES as readonly unknown[]).includes(purpose)) return { ok: false, reason: 'purpose_refused' };
    if (WALLET_PURPOSES.includes(purpose) && !(typeof ctx.textSha256 === 'string' && HEX_32_BYTES.test(ctx.textSha256))) {
        throw new TypeError('signable: ctx.textSha256 must be the record id, 64 lowercase hex digits');
    }
    if (typeof text !== 'string' || !CHECKS[purpose](text, ctx)) return { ok: false, reason: 'text_refused' };
    return { ok: true };
}

/**
 * The identity address's signature over `text`, by `key`, if `signable` takes it: `signMessage` over the text's bytes,
 * as `authorizeSign` signs. Whatever `signable` refuses, and `wrong_account` for a key of another address.
 */
export function signFor(purpose: SignPurpose, text: string, key: AddressKey, ctx: SignContext): SignResult {
    const check = signable(purpose, text, ctx);
    if (!check.ok) return check;
    if (key.address !== ctx.address) return { ok: false, reason: 'wrong_account' };
    return { ok: true, address: ctx.address, signature: signMessage(ctx.address, text, key.addressKey) };
}
