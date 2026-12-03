/**
 * The `orangecheck` adapter: the account's identity address signs an OC Lock
 * device bind or revocation with the account's own key, which orangecheck's
 * key page opens with the person's passkey (own keys phase 2 note §3.4, §4).
 * The request and the handshake are `@orangecheck/keys/page`'s, which the key
 * page reads, so this file holds no copy of either.
 */
import {
    connectFrame,
    type FrameLink,
    openKeysWindow,
    readSignAnswer,
    SIGN_STEPS,
    type SignStep,
    signRequest,
    watchClosed,
} from '@orangecheck/keys/page';

import { WalletNotFoundError } from './failure';
import type { PasskeyTicket, SignFn, SignOptions } from './types';

/** The two texts a site other than ochk.app may ask the key page for, by their first line. */
const PURPOSES: ReadonlyArray<readonly [string, PasskeyTicket['purpose']]> = [
    ['oc-lock:device-bind:v3\n', 'device_bind'],
    ['oc-lock:device-revoke:v2\n', 'device_revoke'],
];

/** Which ticket purpose `message` needs, or null when the key page signs no such text. */
export function passkeyPurpose(message: string): PasskeyTicket['purpose'] | null {
    return PURPOSES.find(([header]) => message.startsWith(header))?.[1] ?? null;
}

/** How long a closed window's answer may still be on its way before it reads as cancelled. */
const CLOSED_GRACE_MS = 1_000;

/**
 * The key page did not sign. `reason` is its word: `cancelled` when the
 * window closed, `wrong_account`, `expired` or another of keys' refusal words.
 */
export class PasskeySignError extends Error {
    readonly code = 'E_PASSKEY' as const;
    constructor(readonly reason: string) {
        super(`the passkey window did not sign: ${reason}`);
        this.name = 'PasskeySignError';
    }
}

/** The browser blocked the key page's window. It opens only on a click. */
export class WindowBlockedError extends Error {
    readonly code = 'E_WINDOW_BLOCKED' as const;
    constructor() {
        super('the browser blocked the passkey window; it opens only on a click');
        this.name = 'WindowBlockedError';
    }
}

export function signWithPasskey(opts: SignOptions): SignFn {
    return (message) =>
        new Promise<string>((resolve, reject) => {
            const p = opts.passkey;
            if (!p) throw new WalletNotFoundError('No passkey ticket: pass `passkey` from ochk.io\'s sign ticket');
            if (passkeyPurpose(message) !== p.purpose) throw new PasskeySignError('text_refused');
            if (p.address !== opts.address) throw new PasskeySignError('wrong_account');
            const id = crypto.randomUUID();
            const built = signRequest(id, {
                ticket: p.ticket,
                expect: { did_oc: p.did_oc, address: p.address },
                purpose: p.purpose,
                text: message,
            });
            // Before any await: a browser opens a window only inside the person's click.
            const win = openKeysWindow(window, p.keysOrigin);
            if (!win) throw new WindowBlockedError();

            let settled = false;
            let unwatch = () => {};
            let link: FrameLink | null = null;
            const settle = (done: () => void) => {
                if (settled) return;
                settled = true;
                unwatch();
                link?.stop();
                done();
            };
            link = connectFrame({
                host: window,
                frame: () => win,
                origin: p.keysOrigin,
                request: { op: built.op, ticket: built.ticket, expect: built.expect, purpose: built.purpose, text: built.text },
                theme: () => p.theme?.() ?? null,
                id,
                on: {
                    resize: () => {},
                    step: (s) => {
                        if ((SIGN_STEPS as readonly string[]).includes(s)) p.onStep?.(s as SignStep);
                    },
                    answer: (a) => {
                        // The handshake's own `cancelled` carries no id; every other answer is this request's.
                        const read = readSignAnswer({ ...a, id }, { id, address: p.address });
                        if (read && 'ok' in read && read.ok) settle(() => resolve(read.signature));
                        else settle(() => reject(new PasskeySignError(read && 'ok' in read ? read.reason : 'failed')));
                    },
                },
            });
            // A window closed with no answer: one already on its way still counts.
            unwatch = watchClosed(win, () => link?.cancel(CLOSED_GRACE_MS));
        });
}
