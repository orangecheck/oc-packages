/**
 * Browser only: `signInWithOc` opens the orangecheck sign-in popup and resolves
 * with a token bound to your origin; `signInWithOcOutcome` says why when it
 * does not. Verify the token on your server with
 * [`@orangecheck/me-client/server`](/sdk/me-client/server/README).
 *
 * @packageDocumentation
 */

/**
 * @orangecheck/me-client/popup
 *
 * Browser-side helper that opens the OC sign-in popup, listens for the
 * postMessage from me.ochk.io, and resolves with the verified session.
 *
 *   import { signInWithOc } from '@orangecheck/me-client/popup';
 *
 *   document.querySelector('#oc-signin')!.addEventListener('click', async () => {
 *       const result = await signInWithOc();
 *       if (!result) return;
 *       // Your server verifies it and keeps it in an httpOnly cookie.
 *       const r = await fetch('/api/auth/session', {
 *           method: 'POST',
 *           headers: { Authorization: `Bearer ${result.token}` },
 *       });
 *       if (r.ok) location.assign('/app');
 *   });
 *
 * Why this lives in a separate entry point: it's browser-only (uses
 * window.open / addEventListener) and integrators that only need the
 * server-side verifier shouldn't pull popup orchestration into their
 * server bundle.
 */

import { inheritedKeys } from './own-options';

const DEFAULT_POPUP_ORIGIN = 'https://me.ochk.io';
const DEFAULT_POPUP_PATH = '/popup/signin';
const POPUP_WIDTH = 480;
const POPUP_HEIGHT = 720;
/** The popup's challenge nonce: base64url, 16 to 128 characters. */
const CHALLENGE_NONCE = /^[A-Za-z0-9_-]{16,128}$/;
/** A window that reads closed this soon was cut off by the page's opener policy: browsers do it in well under a second, a person takes longer. */
const CUT_OFF_WITHIN_MS = 3000;
const OPENER_POLICY_DOCS = 'https://ochk.io/docs/me/quickstart#2--add-the-sign-in-popup';

/** The default window, centred over the page's own: screenX and screenY count from the desktop's corner, so any monitor works. */
function centredFeatures(w: Pick<Window, 'screenX' | 'screenY' | 'outerWidth' | 'outerHeight'>): string {
    const size = `width=${POPUP_WIDTH},height=${POPUP_HEIGHT},resizable=yes,scrollbars=yes`;
    const { screenX, screenY, outerWidth, outerHeight } = w;
    if (![screenX, screenY, outerWidth, outerHeight].every(Number.isFinite) || outerWidth <= 0 || outerHeight <= 0) {
        return size;
    }
    const left = Math.round(screenX + (outerWidth - POPUP_WIDTH) / 2);
    const top = Math.round(screenY + (outerHeight - POPUP_HEIGHT) / 2);
    return `${size},left=${left},top=${top}`;
}

/** The account the sign-in popup hands your page, the same on every way of
 *  signing in: who signed in, and nothing more. An email or a Bitcoin address
 *  is never in it; your server reads those through the API, with a scope the
 *  person grants and proves again. */
export interface OcPopupAccount {
    /** The account's id at me.ochk.io. */
    id: string;
    /** Opaque public identity, `did:oc:<32-hex>`: the same at every site and
     *  stable across linking. */
    did_oc: string;
    /** The name the person set, only for one of orangecheck's own sites (the
     *  family origins @orangecheck/auth-core lists). Always null for any other
     *  site: the popup never tells it a name. */
    display_name: string | null;
    /** The person's Nostr npub, for a family site only, like `display_name`. */
    nostr_npub: string | null;
}

export interface OcPopupResult {
    /** Account payload from the auth host, unsigned: trust only the
     *  verified token. `did_oc` is the account's opaque identifier, the
     *  same at every site. */
    account: OcPopupAccount;
    /** The session JWT, bound to your origin. Hand it once to your own
     *  server, which verifies it and keeps it in an httpOnly cookie; never
     *  in localStorage, where any script on the page can read it. Family
     *  sites (*.ochk.io) can ignore it: the Domain=.ochk.io cookie rides
     *  home on its own. */
    token: string;
}

export interface SignInWithOcOptions {
    /** Origin of the OC popup page. Defaults to https://me.ochk.io.
     *  Override only for staging / preview environments. */
    popupOrigin?: string;
    /** Path on the popup origin. Defaults to /popup/signin. */
    popupPath?: string;
    /** window.open features string. Defaults to a 480x720 resizable
     *  popup with scrollbars, centred over the page's window. */
    features?: string;
    /** AbortSignal that cancels the wait and closes the popup. */
    signal?: AbortSignal;
}

/**
 * How a sign-in popup ended:
 *   - `signed_in` · the person signed in; `account` and `token` as from signInWithOc.
 *   - `blocked`   · the browser refused to open the window. Ask the person to
 *                   allow pop-ups for your site, then try again from a click.
 *   - `closed`    · the person closed the window without signing in. Also what a
 *                   page served with `Cross-Origin-Opener-Policy: same-origin` sees
 *                   at once, since that header cuts it off from the window it opened
 *                   (the console says so).
 *   - `aborted`   · your AbortSignal fired.
 *   - `failed`    · not in a browser, or the popup's answer was malformed.
 */
export type OcPopupOutcome =
    | ({ status: 'signed_in' } & OcPopupResult)
    | { status: 'blocked' }
    | { status: 'closed' }
    | { status: 'aborted' }
    | { status: 'failed' };

const POPUP_OPTIONS: ReadonlySet<string> = new Set<keyof SignInWithOcOptions>(['popupOrigin', 'popupPath', 'features', 'signal']);

/** Throw on a mistake in the call: the popup's origin decides whose answer is trusted, so it must be the caller's own. */
function checkPopupOptions(options: SignInWithOcOptions): void {
    if (options === null || typeof options !== 'object') {
        throw new TypeError('@orangecheck/me-client: signInWithOc: options must be an object');
    }
    const unknown = Object.keys(options).filter((k) => !POPUP_OPTIONS.has(k));
    if (unknown.length > 0) {
        throw new TypeError(
            `@orangecheck/me-client: signInWithOc: unknown option ${unknown.join(', ')}. ` +
                `It reads only ${[...POPUP_OPTIONS].join(', ')}.`
        );
    }
    const inherited = inheritedKeys(options, POPUP_OPTIONS);
    if (inherited.length > 0) {
        throw new TypeError(
            `@orangecheck/me-client: signInWithOc: option ${inherited.join(', ')} is inherited, not set by the caller`
        );
    }
}

/**
 * Open the OC signin popup and resolve with how it ended (OcPopupOutcome),
 * so a blocked window and a closed one can be told apart.
 *
 * MUST be called inside a user-gesture handler (e.g. a button onClick).
 * Browsers block `window.open` outside of user gestures.
 *
 * The page that calls it must not send `Cross-Origin-Opener-Policy: same-origin`:
 * that header cuts the page off from the window it opens, so the sign-in can never
 * reach it. Send `same-origin-allow-popups`, or no such header.
 */
export async function signInWithOcOutcome(options: SignInWithOcOptions = {}): Promise<OcPopupOutcome> {
    checkPopupOptions(options);
    const popupOrigin = options.popupOrigin ?? DEFAULT_POPUP_ORIGIN;
    const popupPath = options.popupPath ?? DEFAULT_POPUP_PATH;

    return new Promise((resolve) => {
        if (typeof window === 'undefined') {
            resolve({ status: 'failed' });
            return;
        }

        const url = new URL(popupPath, popupOrigin);
        url.searchParams.set('opener_origin', window.location.origin);
        const features = options.features ?? centredFeatures(window);
        const popup = window.open(url.toString(), 'oc-signin', features);
        if (!popup) {
            resolve({ status: 'blocked' });
            return;
        }
        popup.focus();
        const openedAt = Date.now();

        let settled = false;
        const cleanup = () => {
            window.removeEventListener('message', onMessage);
            clearInterval(closedTimer);
            if (options.signal) options.signal.removeEventListener('abort', onAbort);
        };

        function settle(value: OcPopupOutcome) {
            if (settled) return;
            settled = true;
            cleanup();
            try {
                if (popup && !popup.closed) popup.close();
            } catch {
                /* popup may have closed itself first */
            }
            resolve(value);
        }

        function onMessage(event: MessageEvent) {
            // Origin pinning is necessary but not sufficient — same-origin
            // pages other than our popup can post the same shape. Pin both
            // origin AND source window so only the popup we opened can
            // settle this promise.
            if (event.origin !== popupOrigin) return;
            if (event.source !== popup) return;
            const data = event.data as
                | { type?: string; account?: OcPopupAccount; token?: string; nonce?: unknown }
                | null;
            if (data?.type === 'oc-signin-challenge') {
                answerChallenge(data.nonce);
                return;
            }
            if (!data || data.type !== 'oc-signin-success') return;
            if (!data.account || !data.token) {
                settle({ status: 'failed' });
                return;
            }
            settle({ status: 'signed_in', account: data.account, token: data.token });
        }

        // The popup proves its opener is this page before it signs anything: only this page
        // receives the nonce it posts to opener_origin, so sending it back is the proof.
        function answerChallenge(nonce: unknown) {
            if (typeof nonce !== 'string' || !CHALLENGE_NONCE.test(nonce)) return;
            try {
                popup?.postMessage({ type: 'oc-signin-echo', nonce }, popupOrigin);
            } catch {
                /* the popup closed first */
            }
        }

        function onAbort() {
            settle({ status: 'aborted' });
        }

        window.addEventListener('message', onMessage);
        if (options.signal) {
            if (options.signal.aborted) {
                settle({ status: 'aborted' });
                return;
            }
            options.signal.addEventListener('abort', onAbort);
        }

        // Detect the person closing the popup without completing signin.
        const closedTimer = setInterval(() => {
            if (!popup || !popup.closed) return;
            if (Date.now() - openedAt < CUT_OFF_WITHIN_MS) {
                console.warn(
                    `@orangecheck/me-client: the sign-in window read as closed ${Date.now() - openedAt} ms after it opened. ` +
                        'If no one closed it, this page is served with Cross-Origin-Opener-Policy: same-origin, which cuts it off ' +
                        `from every window it opens; send same-origin-allow-popups instead. ${OPENER_POLICY_DOCS}`
                );
            }
            settle({ status: 'closed' });
        }, 500);
    });
}

/**
 * Open the OC signin popup and resolve with the session result. Returns
 * `null` if the user closed the popup without completing signin, if the
 * browser blocked it, or if the AbortSignal fired. To tell those apart,
 * use signInWithOcOutcome.
 *
 * MUST be called inside a user-gesture handler (e.g. a button onClick).
 * Browsers block `window.open` outside of user gestures.
 */
export async function signInWithOc(options: SignInWithOcOptions = {}): Promise<OcPopupResult | null> {
    const outcome = await signInWithOcOutcome(options);
    return outcome.status === 'signed_in' ? { account: outcome.account, token: outcome.token } : null;
}
