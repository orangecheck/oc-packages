/**
 * @orangecheck/auth-client · OcSignIn
 *
 * In-place dual-path signin component for every `X.ochk.io` consumer site.
 * Calls the cross-subdomain auth host (`ochk.io`) via family-CORS so the
 * `.ochk.io` session cookie lands without any redirect.
 *
 * Two paths, one component:
 *
 *   1. Bitcoin wallet · BIP-322
 *      - Paste address, in-page wallet extension signs a challenge
 *      - POSTs { message, signature, expectedNonce, expectedAudience,
 *        expectedPurpose } to ochk.io/api/auth/signin
 *      - Identity is `did:oc:<rand>` linked to the BTC address
 *
 *   2. Email · OTP
 *      - Enter email → ochk.io/api/auth/email-otp/start delivers a code
 *      - Enter code → ochk.io/api/auth/email-otp/verify lands the cookie
 *      - Identity is `did:oc:<rand>`. No wallet is created here: a Fedimint
 *        wallet is provisioned client-side on first /me visit, and its sats
 *        are held by the FEDERATION'S GUARDIANS — not by OrangeCheck, which
 *        coordinates and never custodies (see oc-www's email-otp/verify
 *        route). Naming the custodian is family invariant 8; the old wording
 *        here and in the form copy said "a custodial wallet" with no subject,
 *        which reads as OC holding it and contradicts the charter.
 *
 * **Both paths resolve to the same did:oc canonical identity** via the
 * auth host's account-linking logic — a user who started with email can
 * later link their BTC address (and vice versa). One identity, two doors,
 * persistent across every family subdomain.
 *
 * On success, the component **hard-navigates** (window.location.assign)
 * rather than calling onSuccess + relying on the consumer to route. This
 * is non-negotiable: OcSessionProvider does not auto-refetch /api/auth/me
 * on client-side route changes, so a soft redirect leaves it with stale
 * `status: 'anonymous'`. Hard nav forces the provider to remount with
 * the fresh cookie. Override via onSuccess if you must.
 */

import { isFamilyOrigin } from '@orangecheck/auth-core/family-origins';
import { normalizeEmail } from '@orangecheck/auth-core/identifiers';
import { browserSupportsWebAuthnAutofill } from '@simplewebauthn/browser';
import * as React from 'react';

import { addressInputValue } from './address';
import { capText } from './caps';
import { DesignCheckbox } from './controls';
import {
    FINAL_LINK_REFUSALS,
    heldLinkRefusalText,
    LINK_FRAGMENT,
    linkBind,
    maskEmail,
    parseHeldLink,
    readLinkKey,
} from './held-link';
import type { HeldLink } from './held-link';
import { LinkPromptStep } from './linked-identities';
import { cancelPasskeyAutofill, passkeyCeremony } from './passkey';
import type { PasskeyPath } from './passkey';
import { useOptionalOcSession } from './provider';
import {
    endedSigninText,
    failureMessage,
    humanSigninError,
    isSeveralSessions,
    networkError,
    SEVERAL_SESSIONS_TEXT,
} from './refusal';
import { stripFragment } from './return-to';
import { clearTabSession } from './tab-session';
import type { OcAccount } from './types';
import {
    SIGNIN_ARROW,
    SIGNIN_BUTTON_RADIUS,
    SIGNIN_CASE,
    SIGNIN_FONT,
    SIGNIN_STRONG,
    signinRadius,
    signinRoleSize,
    signinSize,
    signinTracking,
} from './appearance';

/* --- props --- */

interface OcSignInBaseProps {
    /**
     * Consumer-site audience URL passed as `expectedAudience` on the
     * BIP-322 challenge. e.g. `'https://vault.ochk.io'`. Required —
     * the challenge nonce is bound to this audience.
     */
    audience: string;
    /**
     * Where to navigate after success. Defaults to `'/'`.
     * Open-redirect-safe: a same-origin path (must start with `/`, NOT
     * `//`) or an absolute URL on a listed family site (`isFamilyOrigin`;
     * not any name under .ochk.io). The add-another-account flow starts on a consumer subdomain and
     * must round-trip back to it, including through the OAuth provider
     * hop. Anything else is ignored. When omitted, the component reads
     * `?return_to=` (or `?next=`) from the page URL — so the auth
     * host's `/signin?add=1&return_to=…` entry point Just Works, the
     * same way the `add` prop auto-detects `?add=1`.
     */
    returnTo?: string;
    /**
     * Override the default hard-navigation behavior. When provided,
     * called with the account and the session JWT. The component will
     * NOT navigate — the caller is responsible. Use for custom
     * post-signin routing — e.g. /popup/signin postMessages
     * `{ account, token }` to its opener so a cross-domain integrator
     * (different eTLD+1 from .ochk.io, which the HttpOnly cookie can't
     * reach) can verify the session via JWKS.
     */
    onSuccess?: (account: OcAccount, token?: string) => void;
    /**
     * Async post-success routing. When provided (and `onSuccess` is
     * not), the component awaits `resolveReturnTo(account)` and
     * hard-navigates to the result instead of the static `returnTo`.
     *
     * This is the seam that lets a site keep persona-aware routing
     * without forking the ceremony — e.g. me.ochk.io resolves
     * `/api/me/intent` and routes to `/me/developer` | `/me/operator`
     * | `/me`. The returned value is open-redirect-checked exactly
     * like `returnTo` (same-origin paths only); on a resolver throw
     * the component falls back to the static `returnTo`.
     */
    resolveReturnTo?: (account: OcAccount) => string | Promise<string>;
    /**
     * Override the auth host. Defaults to `'https://ochk.io'`. For
     * preview / dev / staging only.
     */
    authOrigin?: string;
    /**
     * Initial visible tab. Defaults to `'email'` (since {@link providersFirst}
     * is on by default); resolves to `'wallet'` only when
     * `providersFirst={false}` and this is left unspecified.
     */
    initialPath?: 'wallet' | 'email';
    /**
     * Re-order the ceremony so the third-party providers (Google / GitHub)
     * render **above** the wallet + email panel, and the email path is the
     * default active tab. **On by default — the family standard.** A
     * first-time, non-Bitcoiner visitor sees the most familiar on-ramp
     * (Google / GitHub / email one-time code) first; the BIP-322 wallet path
     * stays one tab away, reframed as the most-sovereign option.
     *
     * Pass `providersFirst={false}` for the legacy bitcoin-first ordering.
     * Honors family rule #3 — email / OAuth is the easy bridge, the Bitcoin
     * address remains the canonical identity it resolves to.
     */
    providersFirst?: boolean;
    /**
     * Disable one of the two paths. Default is both enabled.
     * Useful for B2B-only sites that don't want to expose email-OTP.
     */
    paths?: { wallet?: boolean; email?: boolean };
    /**
     * Offer a passkey. `off`, the default, offers none. `with` adds a "Sign in
     * with a passkey" button, and the passkey in the email field's autofill.
     * `only` offers the passkey alone. `layered` signs in with the wallet,
     * then asks for the passkey, and calls `onSuccess` only after both: left
     * there, the sign-in hands the site nothing. Only a passkey its account's
     * Bitcoin address has signed for can sign in. The page follows it; the
     * site's server still checks the session (auth-core `satisfiesSignInRule`).
     */
    passkey?: PasskeyPath;
    /**
     * Whether to show the "also link my other identity" checkbox on the
     * sign-in form. **On by default.** The checkbox is optional and
     * unchecked by default; it is shown on both the wallet and email
     * paths. If the user ticks it, the complementary identity's link
     * ceremony (BIP-322 for a wallet, OTP for an email) runs inline
     * immediately after a successful sign-in — before `onSuccess` /
     * `returnTo`, so it composes with custom routing — because the
     * sign-in just proved one credential and the link ceremony proves
     * the second. Pass `linkPrompt={false}` to omit the checkbox.
     */
    linkPrompt?: boolean;
    /**
     * Multi-account · when `true`, the sign-in is performed in "add"
     * mode: the resulting session is appended to the browser's existing
     * roster instead of replacing it. The previously-active account
     * stays signed in and remains a switch target on the auth host. Off
     * by default (back-compat). The component also reads `?add=1` from
     * the URL search params and treats it the same — so the auth host's
     * `/signin?add=1` entry point Just Works without any extra prop.
     *
     * The `add` flag is forwarded as a body field to the host's
     * `/api/auth/signin` and `/api/auth/email-otp/verify`; if the host
     * hasn't deployed the multi-account migration yet it silently
     * ignores the field and the call falls back to ordinary signin.
     */
    add?: boolean;
    /**
     * Reads the site's session again when ochk.io refused an add because this
     * browser sent more than one ochk.io sign-in (`several_sessions`). ochk.io
     * cleared the extra cookies, so the account left signed in may not be the
     * one the page showed. Defaults to the wrapping OcSessionProvider's refresh.
     */
    onSeveralSessions?: () => unknown;
    /** className for the outer container. */
    className?: string;
}

/**
 * Where the ceremony's session goes.
 *
 * `family` (default): a `*.ochk.io` site. The auth host sets the shared
 * `.ochk.io` cookie and the component navigates.
 *
 * `first-party`: orangecheck's own site on another domain (ochk.app). Every
 * call to the auth host omits credentials, so the family cookie is neither
 * sent nor set; the host answers with a token bound to `audience`, handed to
 * `onSuccess` for the site to turn into its own cookie. No add-account or
 * link prompts (there is no family session to add to), and provider buttons
 * appear only when `providerHref` says where the site starts each one.
 */
export type OcSignInProps = OcSignInBaseProps &
    (
        | { mode?: 'family'; providerHref?: undefined }
        | {
              mode: 'first-party';
              onSuccess: (account: OcAccount, token?: string) => void;
              /** The site's own start URL for a provider (`google`, `github`). */
              providerHref?: (providerId: string) => string;
              /** `layered` adds to a family session, which a first-party site does not have. */
              passkey?: Exclude<PasskeyPath, 'layered'>;
          }
    );

/* --- shared types --- */

interface SigninJsonOk {
    ok: true;
    account: OcAccount;
    /**
     * The session JWT, echoed alongside the `Set-Cookie`. Cross-domain
     * integrators capture this to verify the session via JWKS — the
     * HttpOnly `.ochk.io` cookie never reaches their origin. Family
     * `.ochk.io` sites ignore it and rely on the cookie.
     */
    token?: string;
    /**
     * An email code that started a new account, for an address an account
     * made with Google or GitHub lists without having confirmed it. Names no
     * account; the form says so before it goes on.
     */
    also_listed_unconfirmed?: boolean;
}

interface SigninJsonErr {
    ok?: false;
    reason?: string;
    error?: string;
    issues?: unknown;
    /** Unix seconds, on a cap's 429 (`otp_network_cap`, `new_accounts_capped`). */
    retry_at?: unknown;
}

type SigninJson = SigninJsonOk | SigninJsonErr;

/* --- helpers --- */

/**
 * A relative path is same-origin only if it RESOLVES to this origin.
 *
 * Prefix checks are not enough. `startsWith('/') && !startsWith('//')` accepts
 * `/\evil.example`, and the WHATWG URL parser treats a backslash as a slash in
 * special schemes, so the browser resolves it to `https://evil.example/`:
 *
 *     new URL('/\evil.example', 'https://attest.ochk.io').href
 *       -> 'https://evil.example/'
 *
 * Since hardNavigate() below hands its argument to window.location.assign,
 * that was a post-authentication open redirect on every consumer of this
 * package — the user completes a real sign-in on a real ochk.io domain and
 * lands on an attacker's page. `\t`, `\n` and `\r` are stripped by the parser
 * too, so `/\t/evil.example` is the same trick with different bytes.
 *
 * So instead of blacklisting characters, resolve and compare: whatever the URL
 * parser makes of the input is what the browser will navigate to, and that is
 * the thing that has to be same-origin.
 */
function isSameOriginPath(candidate: string, origin: string): boolean {
    try {
        return new URL(candidate, origin).origin === origin;
    } catch {
        return false;
    }
}

/** Origin to resolve relative candidates against. Any absolute https origin
 *  works for the comparison; on the server there is no window to read. */
function resolutionOrigin(): string {
    return typeof window === 'undefined' ? 'https://ochk.io' : window.location.origin;
}

export function safeReturnTo(input: string | undefined): string {
    const candidate = input ?? '/';
    if (typeof candidate !== 'string') return '/';
    if (!candidate.startsWith('/')) return '/';
    return isSameOriginPath(candidate, resolutionOrigin()) ? stripFragment(candidate) : '/';
}

/**
 * Family-aware return target. Accepts a same-origin relative path
 * (exactly like {@link safeReturnTo}) OR an absolute URL on a family site
 * (`isFamilyOrigin` from `@orangecheck/auth-core/family-origins`; a name under
 * .ochk.io that is not listed, such as btcpay.ochk.io, is not one). Returns
 * `undefined` when the input is neither, so callers can layer fallbacks.
 * Either way the target comes back without its fragment (return-to.ts).
 */
export function familyReturnTarget(input: string | undefined | null): string | undefined {
    if (typeof input !== 'string' || input.length === 0) return undefined;
    // Same-origin relative path — resolved, not prefix-matched. See
    // isSameOriginPath for why `/\evil.example` defeated the old check.
    if (input.startsWith('/') && isSameOriginPath(input, resolutionOrigin())) {
        return stripFragment(input);
    }
    try {
        const u = new URL(input);
        if (isFamilyOrigin(u.origin, false)) return stripFragment(u.toString());
    } catch {
        // not an absolute URL either
    }
    return undefined;
}

function hardNavigate(target: string): void {
    if (typeof window === 'undefined') return;
    window.location.assign(target);
}

/* --- failures people can act on --- */

/** The sentence a refused sign-in throws: a cap says when, any other reason stays a code. */
function signinRefusal(json: SigninJsonErr, fallback: string): string {
    const reason = json.reason || json.error || fallback;
    return capText(reason, json.retry_at) ?? reason;
}

const BECH32_ADDRESS = /^(bc1|tb1|bcrt1)[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{8,87}$/i;
const BASE58_ADDRESS = /^[123mn][1-9A-HJ-NP-Za-km-z]{25,34}$/;

/**
 * Shape check only, so a typo fails here with a clear message instead of
 * fetching a challenge for it and then blaming a missing wallet extension.
 * The host still verifies the signature against the real address.
 */
export function looksLikeBitcoinAddress(input: string): boolean {
    const s = input.trim();
    // BIP-173: bech32 is all lowercase or all uppercase, never mixed.
    if (BECH32_ADDRESS.test(s)) return s === s.toLowerCase() || s === s.toUpperCase();
    return BASE58_ADDRESS.test(s);
}

/* --- main component --- */

/** Provider refusals whose way back in is an email code. */
const OAUTH_EMAIL_CODE_REASONS = new Set(['email_code_required', 'account_mismatch']);

/** The providers a refusal may name (`?oauth_provider=`); any other value names none. */
const OAUTH_PROVIDER_NAMES = new Map([
    ['google', 'Google'],
    ['github', 'GitHub'],
]);

/** What a refused provider sign-in (`?oauth_error=`) says to the person. */
function oauthErrorText(reason: string, retryAt: unknown, provider: string | null): string {
    const cap = capText(reason, retryAt);
    if (cap) return cap;
    const ended = endedSigninText(reason);
    if (ended) return ended;
    if (reason === 'several_sessions') return SEVERAL_SESSIONS_TEXT;
    if (reason === 'email_code_required') {
        return 'This email already has an orangecheck account. Sign in to it with an email code below.';
    }
    if (reason === 'account_mismatch') {
        return `A different ${provider ?? 'Google or GitHub'} account is already linked to this email. Use that one, or sign in with an email code below.`;
    }
    return `That ${provider ? `${provider} ` : ''}sign-in didn't finish. Try again, or use another way below.`;
}

export function OcSignIn({
    audience,
    returnTo,
    onSuccess,
    resolveReturnTo,
    linkPrompt: linkPromptProp = true,
    add: addProp,
    onSeveralSessions,
    authOrigin = 'https://ochk.io',
    initialPath,
    providersFirst = true,
    paths,
    className,
    mode,
    providerHref,
    passkey = 'off',
}: OcSignInProps): React.ReactElement {
    const passkeyOnly = passkey === 'only';
    // Layered starts with the wallet: an email code is a bridge, not a second factor.
    const layered = passkey === 'layered';
    const walletEnabled = !passkeyOnly && (paths?.wallet ?? true);
    const emailEnabled = !passkeyOnly && !layered && (paths?.email ?? true);
    const firstParty = mode === 'first-party';
    // First-party: the family cookie must be neither sent nor set.
    const credentials: RequestCredentials = firstParty ? 'omit' : 'include';
    const linkPrompt = linkPromptProp && !firstParty && !passkeyOnly && !layered;
    // Layered: the wallet signed in, and the sign-in waits on the passkey.
    const [layering, setLayering] = React.useState(false);
    const providerSession = useOptionalOcSession();
    const recheck = onSeveralSessions ?? providerSession?.refresh;

    // Return target · prop wins; otherwise honor `?return_to=` / `?next=`
    // from the URL — the auth host's `/signin?add=1&return_to=…` entry
    // point needs the OAuth provider hop to carry the same target the
    // embedding page honors (the add-another-account fix: a vault user
    // adding an account via Google must land back on vault, not on the
    // host's homepage). Absolute URLs on a listed family site are allowed;
    // everything else clamps to `/`.
    const [resolvedReturn, setResolvedReturn] = React.useState<string>(
        () => familyReturnTarget(returnTo) ?? safeReturnTo(returnTo)
    );
    React.useEffect(() => {
        const fromProp = familyReturnTarget(returnTo);
        if (fromProp) {
            setResolvedReturn(fromProp);
            return;
        }
        if (typeof window === 'undefined') return;
        const q = new URLSearchParams(window.location.search);
        const fromQuery =
            familyReturnTarget(q.get('return_to')) ?? familyReturnTarget(q.get('next'));
        setResolvedReturn(fromQuery ?? '/');
    }, [returnTo]);

    // Multi-account · prop wins; otherwise honor `?add=1` from the URL
    // so the auth host's /signin?add=1 entry point doesn't need any
    // extra wiring on every consumer's sign-in page.
    const [addMode, setAddMode] = React.useState<boolean>(Boolean(addProp) && !firstParty);
    React.useEffect(() => {
        if (typeof window === 'undefined') return;
        if (firstParty) {
            setAddMode(false);
            return;
        }
        if (addProp !== undefined) {
            setAddMode(Boolean(addProp));
            return;
        }
        setAddMode(new URLSearchParams(window.location.search).get('add') === '1');
    }, [addProp, firstParty]);

    // When providers lead the ceremony (ochk.io homepage), the email path
    // is the friendlier default tab; otherwise the canonical bitcoin-first
    // default holds. An explicit `initialPath` always wins.
    const [path, setPath] = React.useState<'wallet' | 'email'>(
        initialPath ?? (providersFirst ? 'email' : 'wallet')
    );
    // The two methods are one tablist: one Tab stop, arrows and Home/End move
    // between them, and moving selects (both are always offered).
    const tabsId = React.useId();
    const tabOrder: Array<'wallet' | 'email'> = providersFirst
        ? ['email', 'wallet']
        : ['wallet', 'email'];
    const tabRefs = React.useRef<Partial<Record<'wallet' | 'email', HTMLButtonElement | null>>>({});
    const onTabKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
        const i = tabOrder.indexOf(path);
        const last = tabOrder.length - 1;
        const to =
            e.key === 'ArrowRight' ? (i + 1) % tabOrder.length
            : e.key === 'ArrowLeft' ? (i + last) % tabOrder.length
            : e.key === 'Home' ? 0
            : e.key === 'End' ? last
            : -1;
        if (to < 0) return;
        e.preventDefault();
        const next = tabOrder[to]!;
        setPath(next);
        tabRefs.current[next]?.focus();
    };
    // Set once sign-in succeeds and the account is missing its
    // complementary identity — the component then renders the focused
    // link step (LinkPromptStep) before running `proceed`.
    const [signedIn, setSignedIn] = React.useState<{
        method: 'btc' | 'email';
        didOc: string;
        proceed: () => void;
    } | null>(null);
    // The optional "also link my other identity" checkbox on the form.
    const [linkAlso, setLinkAlso] = React.useState(false);
    // Set when the user is bounced back here after a failed provider
    // (e.g. Google) sign-in — the auth host redirects to
    // `/signin?oauth_error=…`.
    const [oauthError, setOauthError] = React.useState<{
        reason: string;
        retryAt: unknown;
        provider: string | null;
    } | null>(null);
    React.useEffect(() => {
        if (typeof window === 'undefined') return;
        const params = new URLSearchParams(window.location.search);
        const reason = params.get('oauth_error');
        if (reason === null) return;
        const retryAt = params.get('retry_at');
        setOauthError({
            reason,
            retryAt: retryAt === null ? null : Number(retryAt),
            provider: OAUTH_PROVIDER_NAMES.get(params.get('oauth_provider') ?? '') ?? null,
        });
        // The way back in is an email code, so open on it.
        if (OAUTH_EMAIL_CODE_REASONS.has(reason) && emailEnabled) setPath('email');
    }, [emailEnabled]);

    // First-party: the sign-in link ochk.io mailed a held address opens here as
    // `#oc-link=…`. Read once, and the secret leaves the address bar at once.
    const [heldLink, setHeldLink] = React.useState<{ link: HeldLink | null } | null>(null);
    React.useEffect(() => {
        if (!firstParty || typeof window === 'undefined') return;
        const { hash, pathname, search } = window.location;
        if (!hash.startsWith(LINK_FRAGMENT)) return;
        window.history.replaceState(window.history.state, '', `${pathname}${search}`);
        setHeldLink({ link: parseHeldLink(hash) });
    }, [firstParty]);

    const navigate = React.useCallback(
        async (account: OcAccount) => {
            if (resolveReturnTo) {
                try {
                    const resolved = familyReturnTarget(await resolveReturnTo(account));
                    hardNavigate(resolved ?? resolvedReturn);
                    return;
                } catch {
                    // resolver failed — fall through to the static returnTo
                }
            }
            hardNavigate(resolvedReturn);
        },
        [resolveReturnTo, resolvedReturn]
    );

    const handleSuccess = React.useCallback(
        async (account: OcAccount, token: string | undefined, via: 'wallet' | 'email' | 'passkey') => {
            // The post-sign-in handoff — custom `onSuccess`, else navigation.
            const proceed = () => {
                // Per-tab · the user just completed a ceremony IN this tab —
                // it must adopt the new identity, not keep a stale pin.
                clearTabSession();
                if (onSuccess) onSuccess(account, token);
                else void navigate(account);
            };

            // Linking is opt-in via the form checkbox. Unchecked (or the
            // checkbox suppressed) → ordinary sign-in. A passkey that signs
            // in already has the account's wallet behind it.
            if (!linkPrompt || !linkAlso || via === 'passkey') {
                proceed();
                return;
            }

            // Checked: run the complementary identity's link ceremony now.
            // /api/auth/me resolves the did:oc the BIP-322 link challenge is
            // bound to; a failure here must not strand the signed-in user.
            try {
                const meRes = await fetch(`${authOrigin}/api/auth/me`, {
                    credentials: 'include',
                    headers: { Accept: 'application/json' },
                });
                const me = meRes.ok
                    ? ((await meRes.json()) as { account?: { did_oc?: string } })
                    : null;
                const didOc = me?.account?.did_oc;
                if (didOc) {
                    setSignedIn({
                        method: via === 'email' ? 'btc' : 'email',
                        didOc,
                        proceed,
                    });
                    return;
                }
            } catch {
                // /api/auth/me unreachable — proceed without the link step.
            }
            proceed();
        },
        [onSuccess, linkPrompt, linkAlso, navigate, authOrigin]
    );

    const onPasskey = (a: OcAccount, t?: string) => void handleSuccess(a, t, 'passkey');

    if (passkeyOnly) {
        return (
            <div className={className} data-oc-signin="">
                <PasskeyButton
                    authOrigin={authOrigin}
                    add={addMode}
                    credentials={credentials}
                    onSuccess={onPasskey}
                />
            </div>
        );
    }

    if (layered && firstParty) {
        return (
            <ConfigNote className={className}>
                <code>passkey=&quot;layered&quot;</code> adds to a family session; a first-party
                site uses <code>&quot;with&quot;</code> or <code>&quot;only&quot;</code>
            </ConfigNote>
        );
    }

    if (layering) {
        return (
            <div className={className} data-oc-signin="">
                <PasskeyLayerStep
                    authOrigin={authOrigin}
                    credentials={credentials}
                    onSuccess={onPasskey}
                />
            </div>
        );
    }

    if (!walletEnabled && !emailEnabled) {
        return (
            <ConfigNote className={className}>
                no signin paths enabled — set <code>paths.wallet</code> or{' '}
                <code>paths.email</code> to <code>true</code>
            </ConfigNote>
        );
    }

    if (heldLink) {
        return (
            <div className={className} data-oc-signin="">
                <HeldLinkStep
                    link={heldLink.link}
                    authOrigin={authOrigin}
                    onSuccess={(a, t) => void handleSuccess(a, t, 'email')}
                    onBack={() => setHeldLink(null)}
                />
            </div>
        );
    }

    if (signedIn) {
        return (
            <div className={className} data-oc-signin="">
                <LinkPromptStep
                    method={signedIn.method}
                    didOc={signedIn.didOc}
                    authOrigin={authOrigin}
                    onResolved={signedIn.proceed}
                />
            </div>
        );
    }

    const showWallet = walletEnabled && (path === 'wallet' || !emailEnabled);
    const showEmail = emailEnabled && (path === 'email' || !walletEnabled);
    const bothEnabled = walletEnabled && emailEnabled;
    // The method the user will actually sign in with — the active tab,
    // clamped when only one path is enabled. Drives the checkbox wording.
    const activeMethod: 'wallet' | 'email' = !emailEnabled
        ? 'wallet'
        : !walletEnabled
          ? 'email'
          : path;

    return (
        <div className={className} data-oc-signin="">
            {oauthError && (
                <div
                    data-oc-signin-oauth-error=""
                    role="alert"
                    style={{
                        marginBottom: 14,
                        padding: '0.6rem 0.75rem',
                        border: '1px solid var(--destructive, #ef4444)',
                        borderRadius: signinRadius(6),
                        color: 'var(--destructive, #ef4444)',
                        fontFamily: SIGNIN_FONT,
                        fontSize: signinRoleSize('text', signinSize(11)),
                    }}
                >
                    {oauthErrorText(oauthError.reason, oauthError.retryAt, oauthError.provider)}
                </div>
            )}
            {addMode && (
                <div
                    data-oc-signin-add-mode=""
                    style={{
                        marginBottom: 14,
                        padding: '0.6rem 0.75rem',
                        border: '1px solid var(--primary, #f97316)',
                        borderLeftWidth: 3,
                        borderRadius: signinRadius(4),
                        background: 'color-mix(in srgb, var(--primary, #f97316) 8%, transparent)',
                        color: 'var(--foreground, #fafafa)',
                        fontFamily: SIGNIN_FONT,
                        fontSize: signinRoleSize('text', signinSize(11)),
                        lineHeight: 1.6,
                    }}
                >
                    <strong
                        style={{
                            color: 'var(--primary, #f97316)',
                            letterSpacing: signinTracking('0.12em'),
                            textTransform: SIGNIN_CASE,
                            fontSize: signinSize(10),
                            display: 'block',
                            marginBottom: 3,
                        }}
                    >
                        § adding another account
                    </strong>
                    Your current OrangeCheck account stays signed in. The new account joins your
                    browser&apos;s roster; you can switch between them anytime from the account
                    menu.
                </div>
            )}
            {passkey === 'with' && (
                <div style={{ marginBottom: 16 }}>
                    <PasskeyButton
                        authOrigin={authOrigin}
                        add={addMode}
                        credentials={credentials}
                        onSuccess={onPasskey}
                        quiet
                    />
                </div>
            )}
            {/* Providers-first (ochk.io homepage): the familiar Google /
                GitHub on-ramp leads, with the wallet/email panel below the
                divider. Everywhere else this block stays at the bottom. */}
            {providersFirst && !layered && (
                <ProviderSignIn
                    authOrigin={authOrigin}
                    returnTo={resolvedReturn}
                    add={addMode}
                    credentials={credentials}
                    firstParty={firstParty}
                    providerHref={providerHref}
                    first
                />
            )}
            {bothEnabled && (
                <div
                    role="tablist"
                    aria-label="Sign-in method"
                    data-oc-signin-tabs=""
                    style={{
                        display: 'flex',
                        gap: 8,
                        marginBottom: 16,
                        borderBottom: '1px solid var(--border, #27272a)',
                    }}
                >
                    {/* When providers lead, the easy email path reads first
                        and the wallet path sits beside it as the upgrade. */}
                    {tabOrder.map((p) => (
                        <SigninTab
                            key={p}
                            id={`${tabsId}-${p}`}
                            controls={`${tabsId}-panel`}
                            active={path === p}
                            onClick={() => setPath(p)}
                            onKeyDown={onTabKey}
                            ref={(el) => {
                                tabRefs.current[p] = el;
                            }}
                        >
                            {p === 'email' ? 'Email' : 'Bitcoin wallet'}
                        </SigninTab>
                    ))}
                </div>
            )}

            <div
                data-oc-signin-panel=""
                {...(bothEnabled
                    ? {
                          id: `${tabsId}-panel`,
                          role: 'tabpanel',
                          'aria-labelledby': `${tabsId}-${path}`,
                      }
                    : {})}
            >
                {showWallet && (
                    <WalletFlow
                        authOrigin={authOrigin}
                        audience={audience}
                        add={addMode}
                        credentials={credentials}
                        onSeveralSessions={recheck}
                        onSuccess={
                            layered
                                ? () => setLayering(true)
                                : (a, t) => void handleSuccess(a, t, 'wallet')
                        }
                    />
                )}
                {showEmail && (
                    <EmailFlow
                        authOrigin={authOrigin}
                        add={addMode}
                        credentials={credentials}
                        firstParty={firstParty}
                        onSeveralSessions={recheck}
                        onSuccess={(a, t) => void handleSuccess(a, t, 'email')}
                        onPasskey={passkey === 'with' ? onPasskey : undefined}
                    />
                )}
            </div>

            {!providersFirst && !layered && (
                <ProviderSignIn
                    authOrigin={authOrigin}
                    returnTo={resolvedReturn}
                    add={addMode}
                    credentials={credentials}
                    firstParty={firstParty}
                    providerHref={providerHref}
                />
            )}

            {linkPrompt && (
                <label data-oc-signin-linkalso="" style={linkAlsoStyle}>
                    <DesignCheckbox checked={linkAlso} onChange={(e) => setLinkAlso(e.target.checked)} />
                    <span>
                        After signing in, also link{' '}
                        {activeMethod === 'email' ? 'a Bitcoin wallet' : 'an email'}{' '}
                        <span>— optional, one more signature.</span>
                    </span>
                </label>
            )}
        </div>
    );
}

/** A note to the site's developer in place of a form that cannot work as configured. */
function ConfigNote({
    className,
    children,
}: {
    className?: string;
    children: React.ReactNode;
}): React.ReactElement {
    return (
        <div
            className={className}
            data-oc-signin=""
            style={{
                padding: '1rem',
                border: '1px solid var(--border, #27272a)',
                color: 'var(--foreground, #fafafa)',
                fontFamily: SIGNIN_FONT,
                fontSize: signinSize(12),
            }}
        >
            {children}
        </div>
    );
}

/* --- tab --- */

const SigninTab = React.forwardRef<
    HTMLButtonElement,
    {
        id: string;
        controls: string;
        active: boolean;
        onClick: () => void;
        onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => void;
        children: React.ReactNode;
    }
>(function SigninTab({ id, controls, active, onClick, onKeyDown, children }, ref) {
    return (
        <button
            ref={ref}
            type="button"
            role="tab"
            id={id}
            aria-selected={active}
            aria-controls={controls}
            tabIndex={active ? 0 : -1}
            onClick={onClick}
            onKeyDown={onKeyDown}
            data-oc-signin-tab={active ? 'active' : 'inactive'}
            style={{
                minHeight: 44,
                padding: '0.6rem 0.875rem',
                background: 'transparent',
                border: 'none',
                borderBottom: active
                    ? '2px solid var(--primary, #f97316)'
                    : '2px solid transparent',
                color: active
                    ? 'var(--foreground, #fafafa)'
                    : 'var(--muted-foreground, #a1a1aa)',
                fontFamily: SIGNIN_FONT,
                fontSize: signinRoleSize('label', signinSize(11)),
                letterSpacing: signinTracking('0.12em'),
                textTransform: SIGNIN_CASE,
                cursor: 'pointer',
                marginBottom: -1,
            }}
        >
            {children}
        </button>
    );
});

/* --- third-party provider sign-in --- */

interface OAuthProviderEntry {
    id: string;
    label: string;
}

/**
 * Brand glyph for a known OAuth provider — rendered inside the
 * provider button so each entry is visually recognisable, but drawn
 * in `currentColor` so it picks up the OC muted-foreground theme
 * (the family palette wins over each vendor's brand colours by
 * design). Unknown providers fall through to no icon — the button
 * still renders, just text-only, so the registry is forward-compatible.
 */
function ProviderIcon({ id }: { id: string }): React.ReactElement | null {
    const common = {
        width: 14,
        height: 14,
        viewBox: '0 0 24 24',
        fill: 'currentColor',
        'aria-hidden': true,
        style: { flex: '0 0 auto' } as React.CSSProperties,
    } as const;
    if (id === 'google') {
        return (
            <svg {...common}>
                <path d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z" />
            </svg>
        );
    }
    if (id === 'github') {
        return (
            <svg {...common}>
                <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
            </svg>
        );
    }
    return null;
}

/**
 * The secondary sign-in block — rendered below BIP-322 and email-OTP,
 * visibly less prominent. Each button is a plain navigation to the
 * auth host, which runs the OAuth dance and mints the family
 * `.ochk.io` session.
 *
 * The provider list is fetched from the auth host's
 * `/api/auth/providers` — a button appears only once that provider's
 * credentials are configured host-side. So enabling GitHub / Apple
 * later is a host env change, not a redeploy of every consumer site.
 * With no providers configured the whole block renders nothing.
 */
function ProviderSignIn({
    authOrigin,
    returnTo,
    add,
    credentials,
    firstParty,
    providerHref,
    first = false,
}: {
    authOrigin: string;
    returnTo: string;
    add: boolean;
    credentials: RequestCredentials;
    /** See OcSignInProps.mode: buttons only where the site starts them. */
    firstParty: boolean;
    providerHref?: (providerId: string) => string;
    /**
     * Render this block at the TOP of the ceremony (above the wallet/email
     * panel) rather than the default bottom. The "or" divider then sits
     * below the provider buttons, and the block reserves space beneath
     * itself instead of above. Set by {@link OcSignIn} when
     * `providersFirst` is on.
     */
    first?: boolean;
}): React.ReactElement | null {
    // null while the list loads; [] once the host says none are configured.
    const [providers, setProviders] = React.useState<OAuthProviderEntry[] | null>(null);
    // A provider sign-in redirects THROUGH the auth host, so its final
    // redirect must carry an ABSOLUTE return target — a bare path would
    // resolve against ochk.io and strand a subdomain user there. The
    // origin is only knowable client-side.
    const [origin, setOrigin] = React.useState('');
    // A first-party site with no start route of its own has no provider path.
    const hidden = firstParty && !providerHref;

    React.useEffect(() => {
        setOrigin(window.location.origin);
        if (hidden) return;
        let cancelled = false;
        fetch(`${authOrigin}/api/auth/providers`, { credentials })
            .then((r) => (r.ok ? (r.json() as Promise<{ providers?: OAuthProviderEntry[] }>) : null))
            .then((body) => {
                if (!cancelled) setProviders(body?.providers ?? []);
            })
            .catch(() => {
                // auth host unreachable — no provider buttons; the
                // BIP-322 / email-OTP paths are unaffected.
                if (!cancelled) setProviders([]);
            });
        return () => {
            cancelled = true;
        };
    }, [authOrigin, credentials, hidden]);

    if (hidden) return null;
    if (providers !== null && providers.length === 0) return null;

    // An absolute family URL (the add-another-account round trip back to
    // a consumer subdomain) is carried verbatim through the OAuth hop;
    // a relative path is anchored to THIS page's origin.
    // It rides in the provider's start URL, so never with its fragment.
    const providerReturnTo = stripFragment(
        returnTo.startsWith('/') ? (origin ? `${origin}${returnTo}` : returnTo) : returnTo
    );
    const line = { flex: 1, height: 1, background: 'var(--border, #27272a)' } as const;
    // Vertical rhythm. The "or" divider is a horizontal rule between two
    // blocks, so it must sit EQUIDISTANT from both — otherwise it reads as
    // belonging to whichever block it is closer to. It previously ran
    // 14px above / 4px below (plus 4px of container margin), which glued the
    // rule to the panel beneath it and left the provider buttons floating.
    // BLOCK_GAP matches the tab row's own 16px marginBottom so the whole
    // ceremony sits on one 4px-scale rhythm rather than an ad-hoc
    // 0/4/8/14/16/20 mix.
    const BLOCK_GAP = 16;
    const BUTTON_GAP = 8; // siblings group tighter than blocks separate
    const divider = (
        <div
            style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                // Symmetric in both orderings: in `first` mode the divider
                // owns the gap on both sides; at the bottom the container's
                // marginTop owns the gap above, so the divider only pads below.
                margin: first ? `${BLOCK_GAP}px 0` : `0 0 ${BLOCK_GAP}px`,
                color: 'var(--muted-foreground, #a1a1aa)',
                fontFamily: SIGNIN_FONT,
                fontSize: signinRoleSize('hint', signinSize(10)),
                letterSpacing: signinTracking('0.16em'),
                textTransform: SIGNIN_CASE,
            }}
        >
            <span style={line} />
            or
            <span style={line} />
        </div>
    );
    const buttonStyle = (i: number): React.CSSProperties => ({
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        boxSizing: 'border-box',
        width: '100%',
        minHeight: 44,
        marginTop: i === 0 ? 0 : BUTTON_GAP,
        padding: '0.6rem 0.875rem',
        border: '1px solid var(--border, #27272a)',
        borderRadius: SIGNIN_BUTTON_RADIUS,
        background: 'transparent',
        color: 'var(--muted-foreground, #a1a1aa)',
        fontFamily: SIGNIN_FONT,
        fontSize: signinSize(12),
        textDecoration: 'none',
    });
    // While the list loads, hold the space two buttons will take. Rendering
    // nothing and then inserting them above the form pushed it down after
    // first paint: most of /signin?add=1's CLS (0.11 at 390).
    if (providers === null) {
        if (!first) return null;
        return (
            <div data-oc-signin-providers="" aria-hidden="true">
                {[0, 1].map((i) => (
                    <div key={i} style={{ ...buttonStyle(i), visibility: 'hidden' }}>
                        &nbsp;
                    </div>
                ))}
                {divider}
            </div>
        );
    }
    const buttons = providers.map((p, i) => (
        <a
            key={p.id}
            href={
                providerHref
                    ? providerHref(p.id)
                    : `${authOrigin}/api/auth/${p.id}/start?return_to=${encodeURIComponent(
                          providerReturnTo
                      )}${add ? '&add=1' : ''}`
            }
            data-oc-signin-provider={p.id}
            style={buttonStyle(i)}
        >
            <ProviderIcon id={p.id} />
            <span>{p.label}</span>
        </a>
    ));
    // first → providers lead: buttons, then the "or" divider before the
    // wallet/email panel below. Otherwise the canonical bottom placement:
    // divider, then buttons.
    return (
        <div
            data-oc-signin-providers=""
            style={first ? { marginBottom: 0 } : { marginTop: BLOCK_GAP }}
        >
            {first ? (
                <>
                    {buttons}
                    {divider}
                </>
            ) : (
                <>
                    {divider}
                    {buttons}
                </>
            )}
        </div>
    );
}

/* --- passkey --- */

/** Beside the other ways in, quiet like the provider buttons; alone, the form's one primary button. */
const quietPasskeyStyle: React.CSSProperties = {
    boxSizing: 'border-box',
    width: '100%',
    minHeight: 44,
    padding: '0.6rem 0.875rem',
    border: '1px solid var(--border, #27272a)',
    borderRadius: SIGNIN_BUTTON_RADIUS,
    background: 'transparent',
    color: 'var(--foreground, #fafafa)',
    fontFamily: SIGNIN_FONT,
    fontSize: signinSize(12),
    cursor: 'pointer',
};

function PasskeyButton({
    authOrigin,
    add,
    credentials,
    onSuccess,
    quiet = false,
}: Omit<FlowProps, 'onSeveralSessions'> & { quiet?: boolean }): React.ReactElement {
    const uid = React.useId();
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);

    async function run() {
        if (busy) return;
        setError(null);
        setBusy(true);
        try {
            const r = await passkeyCeremony({ authOrigin, kind: 'signin', credentials, add });
            if (r.ok) {
                onSuccess(r.account, r.token);
                return;
            }
            setError(humanSigninError(r.reason, 'passkey'));
        } catch (err) {
            setError(failureMessage(err, 'passkey', 'submit', authOrigin));
        } finally {
            setBusy(false);
        }
    }

    return (
        <div data-oc-signin-passkey="">
            <button
                type="button"
                onClick={() => void run()}
                aria-disabled={busy || undefined}
                aria-describedby={describedBy(error && `${uid}-error`)}
                style={
                    quiet
                        ? { ...quietPasskeyStyle, opacity: busy ? 0.5 : 1 }
                        : { ...submitStyle(busy), marginTop: 0 }
                }
            >
                {busy ? 'Waiting for your passkey…' : quiet ? 'Sign in with a passkey' : <Submit>Sign in with a passkey</Submit>}
            </button>
            {error && <ErrorLine id={`${uid}-error`}>{error}</ErrorLine>}
            <Busy>{busy ? 'Waiting for your passkey…' : null}</Busy>
        </div>
    );
}

/** Layered: the wallet has signed in, and the passkey finishes the sign-in. A tap
 *  starts it, because a browser wants a fresh gesture for the passkey prompt. */
function PasskeyLayerStep({
    authOrigin,
    credentials,
    onSuccess,
}: Pick<FlowProps, 'authOrigin' | 'credentials' | 'onSuccess'>): React.ReactElement {
    const uid = React.useId();
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);

    async function run() {
        if (busy) return;
        setError(null);
        setBusy(true);
        try {
            const r = await passkeyCeremony({ authOrigin, kind: 'layer', credentials });
            if (r.ok) {
                onSuccess(r.account, r.token);
                return;
            }
            setError(humanSigninError(r.reason, 'passkey'));
        } catch (err) {
            setError(failureMessage(err, 'passkey', 'submit', authOrigin));
        } finally {
            setBusy(false);
        }
    }

    return (
        <div data-oc-signin-passkey-layer="">
            <FlowHeader>
                Your wallet signed you in. This site also asks for your passkey.
            </FlowHeader>
            <button
                type="button"
                onClick={() => void run()}
                aria-disabled={busy || undefined}
                aria-describedby={describedBy(error && `${uid}-error`)}
                style={submitStyle(busy)}
            >
                {busy ? 'Waiting for your passkey…' : <Submit>Confirm with your passkey</Submit>}
            </button>
            {error && <ErrorLine id={`${uid}-error`}>{error}</ErrorLine>}
            <Busy>{busy ? 'Waiting for your passkey…' : null}</Busy>
        </div>
    );
}

/* --- wallet flow --- */

interface FlowProps {
    authOrigin: string;
    /** Multi-account add-mode · see OcSignIn.add. */
    add?: boolean;
    /** `omit` in first-party mode · see OcSignInProps.mode. */
    credentials: RequestCredentials;
    onSuccess: (account: OcAccount, token?: string) => void;
    /** See OcSignInProps.onSeveralSessions. */
    onSeveralSessions?: () => unknown;
}

/** A refusal ochk.io answered, as against no answer at all; `reason` is its code. */
class Answered extends Error {
    readonly reason: string | undefined;
    constructor(message: string, reason: string | undefined) {
        super(message);
        this.reason = reason;
    }
}

/** After ochk.io refused an add for several sign-ins, the site reads its session again. */
function recheckAfter(err: unknown, recheck: (() => unknown) | undefined): void {
    if (!recheck || !isSeveralSessions(err)) return;
    void Promise.resolve()
        .then(recheck)
        .catch(() => {});
}

interface WalletFlowProps extends FlowProps {
    audience: string;
}

type AdapterShape = {
    detectWallets: () => Array<{ id: string; name: string; detected: boolean }>;
    getSigner: (id: string, opts: { address: string }) => (message: string) => Promise<string>;
    walletFailureText: (err: unknown, opts?: { paste?: boolean }) => string;
};

async function loadAdapter(): Promise<AdapterShape> {
    // A dependency, not an optional peer: this is a *static* dynamic import, so
    // the consumer's bundler must resolve it at build time and a missing package
    // fails the build. The old `Function('m','return import(m)')` trick produced
    // a runtime bare-specifier `import()` the browser cannot resolve without an
    // import map — which is what broke sign-in everywhere.
    return (await import('@orangecheck/wallet-adapter')) as unknown as AdapterShape;
}

type DetectedWallet = { id: string; name: string };

async function detectBrowserWallets(): Promise<DetectedWallet[]> {
    return (await loadAdapter())
        .detectWallets()
        .filter((w) => w.detected && w.id !== 'manual')
        .map((w) => ({ id: w.id, name: w.name }));
}

function WalletFlow({
    authOrigin,
    audience,
    add,
    credentials,
    onSuccess,
    onSeveralSessions,
}: WalletFlowProps): React.ReactElement {
    const uid = React.useId();
    const ids = {
        address: `${uid}-address`,
        wallet: `${uid}-wallet`,
        message: `${uid}-message`,
        signature: `${uid}-signature`,
        prompt: `${uid}-prompt`,
        error: `${uid}-error`,
        renewed: `${uid}-renewed`,
    };
    const [address, setAddress] = React.useState('');
    const [error, setError] = React.useState<string | null>(null);
    const [submitting, setSubmitting] = React.useState(false);
    // Back from the message to sign: the address field takes focus, or it would fall to the page.
    const [back, setBack] = React.useState(false);
    // Browser wallets on this device; null until the adapter has loaded.
    const [wallets, setWallets] = React.useState<DetectedWallet[] | null>(null);
    const [walletId, setWalletId] = React.useState<string | null>(null);
    // No browser wallet (every phone, Sparrow, hardware wallets): show the
    // challenge to sign elsewhere and take the signature back. This used to
    // end in "no BIP-322 wallet extension detected · install one and refresh".
    const [manual, setManual] = React.useState<{ message: string; nonce: string } | null>(null);
    const [pasted, setPasted] = React.useState('');
    const [copied, setCopied] = React.useState<'idle' | 'copied' | 'failed'>('idle');
    // The message on show replaced one ochk.io answered: a signature of the old one is spent.
    const [renewed, setRenewed] = React.useState(false);
    const signatureField = React.useRef<HTMLTextAreaElement>(null);
    // The pressed button waits for a new signature, so the next step is the field.
    React.useEffect(() => {
        if (renewed) signatureField.current?.focus();
    }, [renewed, manual]);

    React.useEffect(() => {
        let cancelled = false;
        detectBrowserWallets()
            .then((found) => {
                if (cancelled) return;
                setWallets(found);
                setWalletId(found[0]?.id ?? null);
            })
            .catch(() => {
                if (!cancelled) setWallets([]);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    async function fetchChallenge(addr: string): Promise<{ message: string; nonce: string }> {
        const res = await fetch(
            `${authOrigin}/api/challenge?addr=${encodeURIComponent(addr)}&audience=${encodeURIComponent(audience)}&purpose=login`
        );
        const json = (await res.json()) as {
            message?: string;
            nonce?: string;
            error?: string;
            retry_at?: unknown;
        };
        if (!res.ok || !json.message || !json.nonce) {
            throw new Error(signinRefusal(json, 'challenge_failed'));
        }
        return { message: json.message, nonce: json.nonce };
    }

    /**
     * POST the signature. A browser wallet signs BIP-322, so that path names
     * the scheme; a pasted one may be legacy BIP-137, so the manual path names
     * none. The host decides from the signature's bytes either way.
     */
    async function submitSignature(
        message: string,
        nonce: string,
        signature: string,
        scheme: 'bip322' | undefined
    ): Promise<void> {
        // Family-CORS lets the .ochk.io session cookie land cross-origin.
        const res = await fetch(`${authOrigin}/api/auth/signin`, {
            method: 'POST',
            credentials,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                message,
                signature,
                ...(scheme ? { scheme } : {}),
                expectedNonce: nonce,
                expectedAudience: audience,
                expectedPurpose: 'login',
                // Multi-account add-mode · the auth host preserves the current
                // roster_id when set, instead of minting a fresh one.
                ...(add ? { add: true } : {}),
            }),
        });
        const json = (await res.json()) as SigninJson;
        if (!res.ok || !('ok' in json) || !json.ok || !json.account) {
            const refused = json as SigninJsonErr;
            const code = refused.reason || refused.error;
            throw new Answered(signinRefusal(refused, 'verify_failed'), code);
        }
        onSuccess(json.account, json.token);
    }

    /** Back to the address, whose next press fetches a message; the address field takes focus. */
    function toAddress(): void {
        setManual(null);
        setPasted('');
        setCopied('idle');
        setRenewed(false);
        setBack(true);
    }

    /** A new message for the pasted path, or, with none to be had, back to the address. */
    async function renewMessage(): Promise<void> {
        let next: { message: string; nonce: string } | null = null;
        try {
            next = await fetchChallenge(address.trim());
        } catch {
            // The refusal's words stay; the new message waits for the next press.
        }
        if (!next) return toAddress();
        setManual(next);
        setPasted('');
        setCopied((c) => (c === 'copied' ? 'idle' : c));
        setRenewed(true);
    }

    async function signIn(e: React.FormEvent): Promise<void> {
        e.preventDefault();
        if (submitting) return;
        const addr = address.trim();
        if (!addr) {
            setError('Paste your Bitcoin address.');
            return;
        }
        if (!looksLikeBitcoinAddress(addr)) {
            setError(humanSigninError('bad_request', 'wallet'));
            return;
        }
        setError(null);
        setSubmitting(true);
        let step: 'challenge' | 'submit' = 'challenge';
        try {
            // Submitting before detection finished must not send someone with
            // an extension to the paste-a-signature path.
            let id = walletId;
            if (wallets === null) {
                const found = await detectBrowserWallets().catch(() => []);
                setWallets(found);
                id = found[0]?.id ?? null;
                setWalletId(id);
            }
            const challenge = await fetchChallenge(addr);
            if (!id) {
                setManual(challenge);
                setSubmitting(false);
                return;
            }
            const adapter = await loadAdapter();
            let signature: string;
            try {
                signature = await adapter.getSigner(id, { address: addr })(challenge.message);
            } catch (err) {
                // The wallet's own words never reach a person; the adapter names the cause.
                setError(adapter.walletFailureText(err));
                setSubmitting(false);
                return;
            }
            step = 'submit';
            await submitSignature(challenge.message, challenge.nonce, signature, 'bip322');
        } catch (err) {
            setError(failureMessage(err, 'wallet', step, authOrigin));
            setSubmitting(false);
            recheckAfter(err, onSeveralSessions);
        }
    }

    async function signInManual(e: React.FormEvent): Promise<void> {
        e.preventDefault();
        if (!manual || submitting) return;
        const sig = pasted.trim();
        if (!sig) {
            setError('Paste the signature your wallet gave you.');
            return;
        }
        setError(null);
        setSubmitting(true);
        try {
            await submitSignature(manual.message, manual.nonce, sig, undefined);
        } catch (err) {
            setError(failureMessage(err, 'wallet', 'submit', authOrigin));
            recheckAfter(err, onSeveralSessions);
            // An answer may spend the message; key_held answers every one from this address alike.
            if (err instanceof Answered) {
                if (err.reason === 'key_held') toAddress();
                else await renewMessage();
            }
            setSubmitting(false);
        }
    }

    async function copyMessage(): Promise<void> {
        if (!manual) return;
        try {
            await navigator.clipboard.writeText(manual.message);
            setCopied('copied');
        } catch {
            setCopied('failed');
        }
    }

    if (manual) {
        return (
            <form onSubmit={signInManual} data-oc-signin-wallet-manual="">
                <FlowHeader id={ids.prompt}>
                    In your wallet, use “sign message” (BIP-322) with {address.trim()}, sign the
                    text below, and paste the signature back here. Nothing is spent.
                </FlowHeader>
                <Label htmlFor={ids.message}>Message to sign</Label>
                <textarea
                    data-oca-field=""
                    id={ids.message}
                    readOnly
                    value={manual.message}
                    rows={5}
                    onFocus={(e) => e.currentTarget.select()}
                    style={{ ...inputStyle, resize: 'vertical' }}
                />
                <button type="button" onClick={() => void copyMessage()} style={linkButtonStyle}>
                    {copied === 'copied' ? 'Copied' : 'Copy message'}
                </button>
                {copied === 'failed' && (
                    <Hint>Couldn&apos;t copy here. Select the text above and copy it.</Hint>
                )}
                <div style={{ marginTop: 14 }}>
                    <Label htmlFor={ids.signature}>Signature</Label>
                    <textarea
                        data-oca-field=""
                        id={ids.signature}
                        ref={signatureField}
                        value={pasted}
                        onChange={(e) => {
                            setPasted(e.target.value);
                            if (error) setError(null);
                        }}
                        rows={3}
                        placeholder="paste the signature"
                        spellCheck={false}
                        autoFocus
                        aria-invalid={error ? true : undefined}
                        // Focus lands here, past the instruction and the message: both are read with it.
                        aria-describedby={describedBy(
                            ids.prompt,
                            ids.message,
                            error && ids.error,
                            renewed && ids.renewed
                        )}
                        style={{ ...inputStyle, resize: 'vertical' }}
                    />
                </div>
                <button
                    type="submit"
                    disabled={!pasted.trim()}
                    aria-disabled={submitting || undefined}
                    style={submitStyle(submitting || !pasted.trim())}
                >
                    {submitting ? 'Checking…' : <Submit>Sign me in</Submit>}
                </button>
                {error && <ErrorLine id={ids.error}>{error}</ErrorLine>}
                {/* Under the button, like the error, so the button never moves. */}
                {renewed && (
                    <div id={ids.renewed}>
                        <Hint>This is a new message. Sign it, then paste the new signature.</Hint>
                    </div>
                )}
                <Busy>{submitting ? 'Checking…' : null}</Busy>
                <button
                    type="button"
                    onClick={() => {
                        toAddress();
                        setError(null);
                    }}
                    style={linkButtonStyle}
                >
                    Use a different address
                </button>
            </form>
        );
    }

    const noBrowserWallet = wallets !== null && wallets.length === 0;
    return (
        <form onSubmit={signIn} data-oc-signin-wallet="">
            <FlowHeader>
                Your wallet signs a short message to prove you hold the address. Nothing is spent
                and your key never leaves the wallet. Works with browser wallets, or any wallet that
                can sign a message, like Sparrow.
            </FlowHeader>
            <Label htmlFor={ids.address}>Bitcoin address</Label>
            <input
                data-oca-field=""
                id={ids.address}
                type="text"
                value={address}
                onChange={(e) => {
                    setAddress(addressInputValue(e.target.value));
                    if (error) setError(null);
                }}
                placeholder="bc1q… · 3… · 1…"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                autoFocus={back}
                aria-invalid={error ? true : undefined}
                aria-describedby={describedBy(error && ids.error)}
                style={inputStyle}
            />
            {wallets && wallets.length > 1 && (
                <div style={{ marginTop: 12 }}>
                    <Label htmlFor={ids.wallet}>Sign with</Label>
                    <select
                        id={ids.wallet}
                        value={walletId ?? ''}
                        onChange={(e) => setWalletId(e.target.value)}
                        style={inputStyle}
                    >
                        {wallets.map((w) => (
                            <option key={w.id} value={w.id}>
                                {w.name}
                            </option>
                        ))}
                    </select>
                </div>
            )}
            <button
                type="submit"
                disabled={!address.trim()}
                aria-disabled={submitting || undefined}
                style={submitStyle(submitting || !address.trim())}
            >
                {submitting
                    ? 'Waiting for wallet…'
                    : noBrowserWallet
                      ? <Submit>Get the message to sign</Submit>
                      : <Submit>Sign in with wallet</Submit>}
            </button>
            {error && <ErrorLine id={ids.error}>{error}</ErrorLine>}
            <Busy>{submitting ? 'Waiting for wallet…' : null}</Busy>
            {noBrowserWallet && (
                <Hint>No browser wallet found here. You can sign with any wallet and paste.</Hint>
            )}
        </form>
    );
}

/* --- email flow --- */

type EmailStage = 'enter' | 'code' | 'listed';

const ALSO_LISTED_TEXT =
    'An account made with Google or GitHub also lists this email. If that account is yours, sign in with Google or GitHub and add this email there to confirm it.';

function EmailFlow({
    authOrigin,
    add,
    credentials,
    firstParty,
    onSuccess,
    onSeveralSessions,
    onPasskey,
}: FlowProps & {
    firstParty: boolean;
    /** Set when the site offers a passkey: the email field offers it in autofill too. */
    onPasskey?: (account: OcAccount, token?: string) => void;
}): React.ReactElement {
    const uid = React.useId();
    const [stage, setStage] = React.useState<EmailStage>('enter');
    const [email, setEmail] = React.useState('');
    const [emailError, setEmailError] = React.useState<string | null>(null);
    const [code, setCode] = React.useState('');
    const [codeError, setCodeError] = React.useState<string | null>(null);
    const [token, setToken] = React.useState<string | null>(null);
    const [submitting, setSubmitting] = React.useState(false);
    const [resent, setResent] = React.useState(false);
    // Back from the code step: the email field takes focus, or it would fall to the page.
    const [back, setBack] = React.useState(false);
    // Signed in, held until the person has read that another account lists this email.
    const [listed, setListed] = React.useState<{ account: OcAccount; token?: string } | null>(
        null
    );
    const ids = {
        emailError: `${uid}-email-error`,
        codeError: `${uid}-code-error`,
        listed: `${uid}-listed`,
    };

    // Autofill offers a passkey while the email field is on screen, and stops when it goes.
    const onPasskeyRef = React.useRef(onPasskey);
    React.useEffect(() => {
        onPasskeyRef.current = onPasskey;
    });
    const autofill = onPasskey !== undefined && stage === 'enter';
    React.useEffect(() => {
        if (!autofill) return;
        let live = true;
        void (async () => {
            try {
                if (!(await browserSupportsWebAuthnAutofill()) || !live) return;
                const r = await passkeyCeremony({ authOrigin, kind: 'signin', credentials, add, autofill: true });
                // A verify that answered ok has signed the person in, so the host hears of it
                // even when the field has gone; a refusal by then has no field to show in.
                if (r.ok) onPasskeyRef.current?.(r.account, r.token);
                else if (live && r.step === 'verify') setEmailError(humanSigninError(r.reason, 'passkey'));
            } catch {
                // Autofill is an extra: the field works without it.
            }
        })();
        return () => {
            live = false;
            cancelPasskeyAutofill();
        };
    }, [autofill, authOrigin, credentials, add]);

    /** Ask the host to email a code. Returns a human error, or null on success. */
    async function sendCode(address: string): Promise<string | null> {
        try {
            // First-party: a link to a held address will sign in only this browser (held-link.ts).
            const bind = firstParty ? await linkBind() : undefined;
            const res = await fetch(`${authOrigin}/api/auth/email-otp/start`, {
                method: 'POST',
                credentials,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: address, ...(bind ? { link_bind: bind } : {}) }),
            });
            const json = (await res.json()) as {
                ok?: boolean;
                token?: string;
                reason?: string;
                retry_at?: unknown;
            };
            const cap = json.reason ? capText(json.reason, json.retry_at) : null;
            if (cap) return cap;
            if (!res.ok || !json.token) return humanSigninError(json.reason ?? 'server_error', 'email');
            setToken(json.token);
            return null;
        } catch {
            return networkError(authOrigin);
        }
    }

    async function start(e: React.FormEvent): Promise<void> {
        e.preventDefault();
        if (submitting) return;
        const trimmed = normalizeEmail(email);
        if (!trimmed || !/.+@.+\..+/.test(trimmed)) {
            setEmailError(humanSigninError('invalid_email', 'email'));
            return;
        }
        setEmailError(null);
        setSubmitting(true);
        const err = await sendCode(trimmed);
        setSubmitting(false);
        if (err) {
            setEmailError(err);
            return;
        }
        setEmail(trimmed);
        setStage('code');
    }

    async function resend(): Promise<void> {
        if (submitting) return;
        setCodeError(null);
        setResent(false);
        setSubmitting(true);
        const err = await sendCode(email);
        setSubmitting(false);
        setCode('');
        if (err) setCodeError(err);
        else setResent(true);
    }

    async function verify(e: React.FormEvent): Promise<void> {
        e.preventDefault();
        if (!token || submitting) return;
        if (code.length !== 6) {
            setCodeError('The code is 6 digits.');
            return;
        }
        setCodeError(null);
        setSubmitting(true);
        try {
            const res = await fetch(`${authOrigin}/api/auth/email-otp/verify`, {
                method: 'POST',
                credentials,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email,
                    code,
                    token,
                    // Multi-account add-mode · see WalletFlow.
                    ...(add ? { add: true } : {}),
                }),
            });
            const json = (await res.json()) as SigninJson;
            if (!res.ok || !('ok' in json) || !json.ok || !json.account) {
                throw new Error(signinRefusal(json as SigninJsonErr, 'server_error'));
            }
            if (json.also_listed_unconfirmed === true) {
                setListed({ account: json.account, token: json.token });
                setStage('listed');
                return;
            }
            onSuccess(json.account, json.token);
        } catch (err) {
            setCodeError(failureMessage(err, 'email', 'submit', authOrigin));
            recheckAfter(err, onSeveralSessions);
        } finally {
            setSubmitting(false);
        }
    }

    if (stage === 'listed' && listed) {
        return (
            <div data-oc-signin-email="" data-oc-signin-listed="">
                <FlowHeader id={ids.listed}>{ALSO_LISTED_TEXT}</FlowHeader>
                <button
                    type="button"
                    autoFocus
                    aria-describedby={ids.listed}
                    onClick={() => onSuccess(listed.account, listed.token)}
                    style={submitStyle(false)}
                >
                    <Submit>Continue</Submit>
                </button>
            </div>
        );
    }

    if (stage === 'enter') {
        return (
            <form key="enter" onSubmit={start} noValidate data-oc-signin-email="">
                <FlowHeader>
                    We email you a 6-digit code. No password, and no wallet needed to start. Add a
                    Bitcoin address any time: a way in that only you hold.
                </FlowHeader>
                <Label htmlFor={`${uid}-email`}>Email</Label>
                <input
                    data-oca-field=""
                    id={`${uid}-email`}
                    type="email"
                    autoComplete={onPasskey ? 'username webauthn' : 'email'}
                    value={email}
                    onChange={(e) => {
                        setEmail(e.target.value);
                        if (emailError) setEmailError(null);
                    }}
                    placeholder="you@example.com"
                    required
                    autoFocus={back}
                    aria-invalid={emailError ? true : undefined}
                    aria-describedby={describedBy(emailError && ids.emailError)}
                    style={inputStyle}
                />
                <button
                    type="submit"
                    aria-disabled={submitting || undefined}
                    style={submitStyle(submitting)}
                >
                    {submitting ? 'Sending…' : <Submit>Send one-time code</Submit>}
                </button>
                {emailError && <ErrorLine id={ids.emailError}>{emailError}</ErrorLine>}
                <Busy>{submitting ? 'Sending…' : null}</Busy>
            </form>
        );
    }

    return (
        <form key="code" onSubmit={verify} data-oc-signin-email-verify="">
            <FlowHeader>
                {resent ? 'Sent a new code to ' : 'Sent a 6-digit code to '}
                <span style={{ color: 'var(--foreground, #fafafa)' }}>{email}</span>. It expires in
                10 minutes.
            </FlowHeader>
            <Label htmlFor={`${uid}-code`}>One-time code</Label>
            <input
                data-oca-field=""
                id={`${uid}-code`}
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                    if (codeError) setCodeError(null);
                }}
                placeholder="6 digits"
                required
                autoFocus
                aria-invalid={codeError ? true : undefined}
                aria-describedby={describedBy(codeError && ids.codeError)}
                style={{ ...inputStyle, letterSpacing: '0.4em', fontSize: 16 }}
            />
            <button
                type="submit"
                disabled={code.length !== 6}
                aria-disabled={submitting || undefined}
                style={submitStyle(submitting || code.length !== 6)}
            >
                {submitting ? 'Verifying…' : <Submit>Verify · sign me in</Submit>}
            </button>
            {codeError && <ErrorLine id={ids.codeError}>{codeError}</ErrorLine>}
            <Busy>{submitting ? 'Verifying…' : null}</Busy>
            <div>
                <button
                    type="button"
                    onClick={() => void resend()}
                    aria-disabled={submitting || undefined}
                    style={linkButtonStyle}
                >
                    Send a new code
                </button>
                <button
                    type="button"
                    onClick={() => {
                        setBack(true);
                        setStage('enter');
                        setCode('');
                        setToken(null);
                        setResent(false);
                    }}
                    style={linkButtonStyle}
                >
                    Use a different email
                </button>
            </div>
        </form>
    );
}

/* --- held-address link (first-party) --- */

type LinkPress =
    | { kind: 'idle' }
    | { kind: 'sending' }
    | { kind: 'refused'; text: string }
    | { kind: 'final'; text: string };

/**
 * The link ochk.io mailed a held address, opened on the first-party site that
 * asked. Nothing is sent until the press, so a mail scanner opening the link
 * signs no one in; the press sends this browser's key, so only the browser
 * that asked can sign in with it.
 */
function HeldLinkStep({
    link,
    authOrigin,
    onSuccess,
    onBack,
}: {
    link: HeldLink | null;
    authOrigin: string;
    onSuccess: (account: OcAccount, token?: string) => void;
    onBack: () => void;
}): React.ReactElement {
    const uid = React.useId();
    const [press, setPress] = React.useState<LinkPress>(() => {
        if (!link) return { kind: 'final', text: heldLinkRefusalText('wrong_link') };
        if (link.exp * 1000 <= Date.now()) {
            return { kind: 'final', text: heldLinkRefusalText('expired') };
        }
        if (!readLinkKey()) return { kind: 'final', text: heldLinkRefusalText('wrong_browser') };
        return { kind: 'idle' };
    });

    async function signIn(l: HeldLink): Promise<void> {
        setPress({ kind: 'sending' });
        let reason: string | undefined;
        try {
            const res = await fetch(`${authOrigin}/api/auth/email-otp/verify`, {
                method: 'POST',
                credentials: 'omit',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: l.email,
                    token: l.token,
                    link_secret: l.secret,
                    link_key: readLinkKey(),
                }),
            });
            const json = (await res.json().catch(() => ({}))) as SigninJson;
            if (res.ok && 'ok' in json && json.ok && json.account) {
                onSuccess(json.account, json.token);
                return;
            }
            reason = (json as SigninJsonErr).reason;
        } catch {
            reason = undefined;
        }
        const text = heldLinkRefusalText(reason);
        const final = reason !== undefined && FINAL_LINK_REFUSALS.has(reason);
        setPress(final ? { kind: 'final', text } : { kind: 'refused', text });
    }

    if (press.kind === 'final' || !link) {
        return (
            <div data-oc-signin-held-link="">
                <ErrorLine id={`${uid}-error`}>
                    {press.kind === 'final' ? press.text : heldLinkRefusalText('wrong_link')}
                </ErrorLine>
                <button type="button" onClick={onBack} style={submitStyle(false)}>
                    <Submit>Ask for a new link</Submit>
                </button>
            </div>
        );
    }

    const sending = press.kind === 'sending';
    return (
        <div data-oc-signin-held-link="">
            <FlowHeader>
                Sign in as{' '}
                <span style={{ color: 'var(--foreground, #fafafa)' }}>{maskEmail(link.email)}</span>{' '}
                with the link from your email. Nothing happens until you press the button.
            </FlowHeader>
            <button
                type="button"
                onClick={() => void signIn(link)}
                aria-disabled={sending || undefined}
                aria-describedby={press.kind === 'refused' ? `${uid}-error` : undefined}
                disabled={sending}
                style={submitStyle(sending)}
            >
                {sending ? 'Signing in…' : <Submit>Sign in</Submit>}
            </button>
            {press.kind === 'refused' && <ErrorLine id={`${uid}-error`}>{press.text}</ErrorLine>}
            <Busy>{sending ? 'Signing in…' : null}</Busy>
        </div>
    );
}

/* --- shared subcomponents --- */

/** A submit label and its arrow, which a site can hide (--oc-signin-arrow). */
function Submit({ children }: { children: string }): React.ReactElement {
    return (
        <>
            {children}
            <span aria-hidden="true" style={{ display: SIGNIN_ARROW }}>
                {' →'}
            </span>
        </>
    );
}

function FlowHeader({
    id,
    label,
    children,
}: {
    /** For a field to be described by the instruction. */
    id?: string;
    /** Omitted where the active tab already names the method. */
    label?: string;
    children: React.ReactNode;
}): React.ReactElement {
    return (
        <div style={{ marginBottom: 16 }}>
            {label && (
                <div
                    style={{
                        color: 'var(--primary, #f97316)',
                        fontFamily: SIGNIN_FONT,
                        fontSize: signinSize(10),
                        letterSpacing: signinTracking('0.18em'),
                        textTransform: SIGNIN_CASE,
                        marginBottom: 6,
                    }}
                >
                    {label}
                </div>
            )}
            <p
                id={id}
                style={{
                    color: 'var(--muted-foreground, #a1a1aa)',
                    fontSize: signinRoleSize('text', '13px'),
                    lineHeight: 1.55,
                    margin: 0,
                }}
            >
                {children}
            </p>
        </div>
    );
}

const linkButtonStyle: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: 44,
    marginTop: 4,
    marginRight: 16,
    background: 'transparent',
    border: 'none',
    color: 'var(--muted-foreground, #a1a1aa)',
    fontFamily: SIGNIN_FONT,
    fontSize: signinRoleSize('button', signinSize(11)),
    letterSpacing: signinTracking('0.12em'),
    textTransform: SIGNIN_CASE,
    cursor: 'pointer',
    padding: 0,
};

function Label({
    htmlFor,
    children,
}: {
    htmlFor: string;
    children: React.ReactNode;
}): React.ReactElement {
    return (
        <label
            htmlFor={htmlFor}
            style={{
                display: 'block',
                color: 'var(--foreground, #fafafa)',
                fontFamily: SIGNIN_FONT,
                fontSize: signinRoleSize('label', signinSize(11)),
                letterSpacing: signinTracking('0.12em'),
                textTransform: SIGNIN_CASE,
                marginBottom: 6,
            }}
        >
            {children}
        </label>
    );
}

const inputStyle: React.CSSProperties = {
    width: '100%',
    // 44px to a thumb, as the submit buttons are: one line drew the email field 43.6. The padding and border sit
    // inside it, so a host without a border-box reset gets 44 too.
    boxSizing: 'border-box',
    minHeight: 44,
    padding: '0.55rem 0.75rem',
    background: 'var(--background, #0a0a0a)',
    color: 'var(--foreground, #fafafa)',
    border: '1px solid var(--input, #27272a)',
    borderRadius: signinRadius(6),
    fontFamily: SIGNIN_FONT,
    // 16px — never below it. A sub-16px font-size makes iOS Safari
    // auto-zoom the viewport on focus; the family rule is >=16px on
    // every form field. Desktop reads fine at 16 too.
    fontSize: 16,
};

const linkAlsoStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    // The whole row is the checkbox's hit area; the 13px box alone was not.
    minHeight: 44,
    gap: 8,
    marginTop: 16,
    paddingTop: 14,
    borderTop: '1px solid var(--border, #27272a)',
    color: 'var(--muted-foreground, #a1a1aa)',
    fontFamily: SIGNIN_FONT,
    fontSize: signinRoleSize('text', signinSize(12)),
    lineHeight: 1.5,
    cursor: 'pointer',
};

function submitStyle(disabled: boolean): React.CSSProperties {
    return {
        marginTop: 12,
        // 44px to a thumb, as the tabs are: the padding round one line drew it 42.
        minHeight: 44,
        padding: '0.6rem 1rem',
        background: 'var(--primary, #f97316)',
        color: 'var(--primary-foreground, #0a0a0a)',
        border: 'none',
        borderRadius: SIGNIN_BUTTON_RADIUS,
        fontFamily: SIGNIN_FONT,
        fontSize: signinRoleSize('button', signinSize(11)),
        letterSpacing: signinTracking('0.14em'),
        textTransform: SIGNIN_CASE,
        fontWeight: SIGNIN_STRONG,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        width: '100%',
    };
}

// Said under the submit button, so a refusal never moves the button that was pressed.
function ErrorLine({ id, children }: { id?: string; children: React.ReactNode }): React.ReactElement {
    return (
        <p
            id={id}
            role="alert"
            style={{
                marginTop: 8,
                marginBottom: 0,
                color: 'var(--destructive, #ef4444)',
                fontFamily: SIGNIN_FONT,
                fontSize: signinRoleSize('hint', signinSize(11)),
                letterSpacing: '0.04em',
            }}
        >
            {children}
        </p>
    );
}

/** The ids that describe a field, or none. */
function describedBy(...ids: Array<string | false | null | undefined>): string | undefined {
    return ids.filter(Boolean).join(' ') || undefined;
}

/** Reads out what a busy button is doing: a label change on the focused button may not be. */
function Busy({ children }: { children: string | null }): React.ReactElement {
    return (
        <span
            role="status"
            style={{
                position: 'absolute',
                width: 1,
                height: 1,
                margin: -1,
                padding: 0,
                overflow: 'hidden',
                clip: 'rect(0 0 0 0)',
                whiteSpace: 'nowrap',
                border: 0,
            }}
        >
            {children ?? ''}
        </span>
    );
}

function Hint({ children }: { children: React.ReactNode }): React.ReactElement {
    return (
        <p
            style={{
                marginTop: 12,
                marginBottom: 0,
                color: 'var(--muted-foreground, #a1a1aa)',
                fontFamily: SIGNIN_FONT,
                fontSize: signinRoleSize('hint', '10.5px'),
                lineHeight: 1.55,
            }}
        >
            {children}
        </p>
    );
}
