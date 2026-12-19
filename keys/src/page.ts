// A page's side of the key window's `sign` (README §11): the request a page posts, the window's answers read, the
// purposes and who may ask each, and the reason words. It imports nothing, so a page loads it without the curve code,
// and the window reads the same request and answers with the same functions, so neither side can rename a field alone.

/**
 * What the window signs for: a re-proof or a wallet link or unlink on ochk.app, or a device's bind or revocation on
 * chat.ochk.io or vault.ochk.io.
 */
export const SIGN_PURPOSES = ['reproof', 'device_bind', 'device_revoke', 'wallet_link', 'wallet_unlink'] as const;
export type SignPurpose = (typeof SIGN_PURPOSES)[number];

/** Who opened the window: the row's `parent` (ochk.app), or an origin in its `signers`. */
export type SignOpener = 'parent' | 'signer';

const ASKS: Readonly<Record<SignOpener, readonly SignPurpose[]>> = {
    parent: ['reproof', 'wallet_link', 'wallet_unlink'],
    signer: ['device_bind', 'device_revoke'],
};

/** Whether `opener` may ask the window to sign for `purpose`. ochk.app binds no device, and a signer re-proves or links nothing. */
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
        throw new TypeError(`signRequest: purpose must be one of ${SIGN_PURPOSES.join(', ')}`);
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

// The page's side of the handshake with the key page, framed or in a window (README §9): one `ready` from the key
// page's own window at its own origin, one `connect` back with a private port, then the request and its answers on
// that port. ochk.app and wallet-adapter run this same code, so neither can drift from the key page alone.

/** The handshake's version, in every `ready` and `connect`. */
export const KEYS_PROTOCOL = 1;

/** A `ready` counts only from the key page's own window, at its own origin. */
export function isFrameReady(
    e: { origin: string; source: unknown; data: unknown },
    frameOrigin: string,
    frameWindow: unknown
): boolean {
    if (e.origin !== frameOrigin || frameWindow == null || e.source !== frameWindow) return false;
    const d = e.data as Record<string, unknown> | null;
    return !!d && typeof d === 'object' && d.oc_keys === KEYS_PROTOCOL && d.type === 'ready';
}

export type FrameMessage =
    | { kind: 'resize'; height: number }
    | { kind: 'progress'; step: string }
    | { kind: 'answer'; answer: Record<string, unknown> & { ok: boolean } };

/** The frame's own height, kept to what a page can hold. */
const MIN_HEIGHT = 96;
const MAX_HEIGHT = 1600;

/** One message on the port, for the request `id`; null for anything else. */
export function readFrameMessage(data: unknown, id: string): FrameMessage | null {
    if (!isObject(data)) return null;
    if (data.event === 'resize') {
        const h = data.height;
        if (typeof h !== 'number' || !Number.isFinite(h)) return null;
        return { kind: 'resize', height: Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(h))) };
    }
    if (data.id !== id) return null;
    if (typeof data.progress === 'string') return { kind: 'progress', step: data.progress };
    if (typeof data.ok === 'boolean') return { kind: 'answer', answer: data as Record<string, unknown> & { ok: boolean } };
    return null;
}

/** Where the page hears the key page's `ready`: its own window. */
export interface FrameHost {
    addEventListener(type: 'message', f: (e: MessageEvent) => void): void;
    removeEventListener(type: 'message', f: (e: MessageEvent) => void): void;
}

/** The key page's window, as the page holds it now: null before it loads. */
export type FrameWindow = {
    postMessage(message: unknown, targetOrigin: string, transfer: Transferable[]): void;
} | null;

export interface FrameRun {
    host: FrameHost;
    frame: () => FrameWindow;
    /** The key page's origin: the row's frame. */
    origin: string;
    /** The operation and its fields: `{op: 'takeover', ticket, expect}`, or a `signRequest` without its id. */
    request: Readonly<Record<string, unknown>> & { op: string };
    theme: () => 'light' | 'dark' | null;
    id: string;
    on: {
        resize(height: number): void;
        step(step: string): void;
        answer(answer: Record<string, unknown> & { ok: boolean }): void;
    };
}

/** The key page's window: one name, so a second attempt reuses it, sized for the passkey prompts. */
export const KEYS_WINDOW_NAME = 'oc-keys';
const KEYS_WINDOW_WIDTH = 480;
const KEYS_WINDOW_HEIGHT = 680;
/** Its size; openKeysWindow adds the left and top that centre it over the opener's window. */
export const KEYS_WINDOW_FEATURES = `popup,width=${KEYS_WINDOW_WIDTH},height=${KEYS_WINDOW_HEIGHT}`;

type WindowPlace = Partial<Pick<Window, 'screenX' | 'screenY' | 'outerWidth' | 'outerHeight'>>;

/** The features, centred over `w`: screenX and screenY count from the desktop's corner, so any monitor works. */
function centredKeysFeatures({ screenX = NaN, screenY = NaN, outerWidth = NaN, outerHeight = NaN }: WindowPlace): string {
    const known = [screenX, screenY, outerWidth, outerHeight].every(Number.isFinite);
    if (!known || outerWidth <= 0 || outerHeight <= 0) return KEYS_WINDOW_FEATURES;
    const left = Math.round(screenX + (outerWidth - KEYS_WINDOW_WIDTH) / 2);
    const top = Math.round(screenY + (outerHeight - KEYS_WINDOW_HEIGHT) / 2);
    return `${KEYS_WINDOW_FEATURES},left=${left},top=${top}`;
}

/**
 * Opens the key page top-level, on the person's click; null when the browser blocked it. Never with noopener or
 * noreferrer: the key page talks only to the window that opened it.
 */
export function openKeysWindow(
    w: { open(url: string, target: string, features: string): Window | null } & WindowPlace,
    origin: string
): Window | null {
    return w.open(`${origin}/`, KEYS_WINDOW_NAME, centredKeysFeatures(w));
}

/** Calls `closed` once, when `win` has closed. Returns the stop. */
export function watchClosed(win: { closed: boolean }, closed: () => void, every = 500): () => void {
    const t = setInterval(() => {
        if (!win.closed) return;
        clearInterval(t);
        closed();
    }, every);
    return () => clearInterval(t);
}

export interface FrameLink {
    /** Cancels an unanswered request and closes the port at once: for unmounting. */
    stop(): void;
    /**
     * Asks the key page to cancel and keeps the port open for its answer, so it can end the attempt at ochk.io
     * before it goes. Answers `cancelled` itself if the key page never connected, or has not answered within
     * `within` ms.
     */
    cancel(within: number): void;
}

/**
 * Connects to the key page on its first `ready` from its own window and origin, sends `request` over a private
 * port, and routes what comes back. Later `ready`s are ignored.
 */
export function connectFrame(run: FrameRun): FrameLink {
    let port: MessagePort | null = null;
    let answered = false;
    let cancelSent = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onMessage = (e: MessageEvent) => {
        const frame = run.frame();
        if (!isFrameReady(e, run.origin, frame)) return;
        const channel = new MessageChannel();
        port = channel.port1;
        port.onmessage = (m: MessageEvent) => {
            const msg = readFrameMessage(m.data, run.id);
            if (!msg) return;
            if (msg.kind === 'resize') run.on.resize(msg.height);
            else if (answered) return;
            else if (msg.kind === 'progress') run.on.step(msg.step);
            else {
                answered = true;
                clearTimeout(timer);
                run.on.answer(msg.answer);
            }
        };
        frame!.postMessage({ oc_keys: KEYS_PROTOCOL, type: 'connect', theme: run.theme() }, run.origin, [channel.port2]);
        port.postMessage({ ...run.request, id: run.id });
        run.host.removeEventListener('message', onMessage);
    };
    run.host.addEventListener('message', onMessage);
    const giveUp = () => {
        if (answered) return;
        answered = true;
        port?.close();
        run.on.answer({ ok: false, reason: 'cancelled' });
    };
    return {
        stop() {
            run.host.removeEventListener('message', onMessage);
            clearTimeout(timer);
            if (port && !answered && !cancelSent) port.postMessage({ id: run.id, op: 'cancel' });
            answered = true;
            port?.close();
        },
        cancel(within) {
            run.host.removeEventListener('message', onMessage);
            if (answered || cancelSent) return;
            if (!port) return giveUp();
            cancelSent = true;
            port.postMessage({ id: run.id, op: 'cancel' });
            timer = setTimeout(giveUp, within);
        },
    };
}
