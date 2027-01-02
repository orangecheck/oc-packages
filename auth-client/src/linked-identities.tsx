'use client';

/**
 * @orangecheck/auth-client · OcLinkedIdentities
 *
 * The shared linked-identities management surface for every `X.ochk.io`
 * consumer. A signed-in user sees their linked email + Bitcoin address,
 * can reveal/hide each raw value, unlink a non-primary identity, and
 * link a new one. Linking a Bitcoin address that's already on another
 * OC account offers a dual-proof transfer; the same is now true for
 * email (auth host F4). Consolidated (`merged_from`) accounts render in
 * a tombstone panel.
 *
 * This generalizes me.ochk.io's bespoke `LinkedIdentitiesPanel` so
 * linking is no longer a single-product, one-tab feature — any family
 * site can drop in `<OcLinkedIdentities />`. See AUTH-PLAN.md §5.
 *
 * All endpoints live on the auth host (`ochk.io`); calls are
 * cross-origin with `credentials: 'include'` and rely on the auth
 * host's family-CORS — the same posture `OcSignIn` uses. No local
 * proxy route is needed (AUTH-AUDIT.md F6: direct-to-host is the
 * intended design).
 *
 * Style: inline, CSS-variable-themed (same approach as `OcSignIn`), so
 * the component carries zero CSS dependency and themes to each site.
 * Every block carries a `data-oc-li-*` attribute so a site may
 * override via its own stylesheet.
 */

import { normalizeEmail } from '@orangecheck/auth-core/identifiers';
import * as React from 'react';
import {
    handleSudoRequired,
    isSudoAccountMismatch,
    SUDO_ACCOUNT_MISMATCH_MESSAGE,
} from './sudo';

import {
    SIGNIN_BUTTON_RADIUS,
    SIGNIN_CASE,
    SIGNIN_FONT,
    signinRadius,
    signinSize,
    signinTracking,
} from './appearance';
import { addressInputValue } from './address';
import { capText } from './caps';
import { failureMessage } from './refusal';
import { tabSessionHeader } from './tab-session';

const DEFAULT_AUTH_ORIGIN = 'https://ochk.io';

/* --- types --- */

export interface OcLinkedIdentity {
    id: string;
    kind: 'email' | 'btc';
    /** Raw value · null when the identity is pending recovery. */
    value: string | null;
    verified_at: string | null;
    verification_method: 'email-otp' | 'bip322' | null;
    /** The signup-time identity for its kind · cannot be unlinked here. */
    is_primary: boolean;
}

interface MergedFromEntry {
    did_oc: string;
    created_at: string;
    last_signed_in_at: string | null;
}

interface IdentitiesResp {
    ok: boolean;
    account_id?: string;
    did_oc?: string | null;
    linked?: OcLinkedIdentity[];
    merged_from?: MergedFromEntry[];
    reason?: string;
}

/**
 * Fetch the signed-in user's linked identities from the auth host —
 * the same data `<OcLinkedIdentities>` renders, exposed as a plain
 * function for surfaces that need the list without the full
 * management UI (notably `<OcAccountMenu>`'s badge-identity promote
 * list). Returns `[]` when anonymous; throws on network / server
 * error so the caller can show a deferred state.
 */
export async function fetchOcLinkedIdentities(opts?: {
    authOrigin?: string;
}): Promise<OcLinkedIdentity[]> {
    const authOrigin = opts?.authOrigin ?? DEFAULT_AUTH_ORIGIN;
    // Per-tab pinning: forward the tab's session JWT so the host resolves
    // the SAME account this tab displays (its chip reads /api/auth/me
    // tab-aware). Without this, a pinned tab's show-as list is the shared
    // cookie account's identities — a menu that disagrees with itself.
    // Unpinned tabs send no header → unchanged cookie-default behavior.
    const r = await fetch(`${authOrigin}/api/auth/identities`, {
        credentials: 'include',
        headers: { ...tabSessionHeader() },
    });
    if (r.status === 401) return [];
    if (!r.ok) throw new Error(`identities fetch failed: http_${r.status}`);
    const body = (await r.json()) as IdentitiesResp;
    return body.linked ?? [];
}

export interface OcLinkedIdentitiesProps {
    /** Auth host origin. Defaults to `https://ochk.io`. */
    authOrigin?: string;
    /** Outer container className. */
    className?: string;
    /** Called after every successful link / unlink / transfer. */
    onChange?: () => void;
    /**
     * Show the "portable attestation" card that links out to attest.ochk.io.
     * Defaults to `true`. Pass `false` on a page that already hosts its own
     * attestation builder (ochk.io's dashboard), or the same action is offered
     * twice, one panel apart.
     */
    attestationLink?: boolean;
}

/* --- main --- */

export function OcLinkedIdentities({
    authOrigin = DEFAULT_AUTH_ORIGIN,
    className,
    onChange,
    attestationLink = true,
}: OcLinkedIdentitiesProps): React.ReactElement {
    const [resp, setResp] = React.useState<IdentitiesResp | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const [showEmailLink, setShowEmailLink] = React.useState(false);
    const [showBtcLink, setShowBtcLink] = React.useState(false);

    const refresh = React.useCallback(async () => {
        setError(null);
        try {
            const r = await fetch(`${authOrigin}/api/auth/identities`, {
                credentials: 'include',
                headers: { ...tabSessionHeader() },
            });
            if (!r.ok) {
                if (r.status === 401) {
                    setError('not signed in');
                    return;
                }
                throw new Error(`http_${r.status}`);
            }
            setResp((await r.json()) as IdentitiesResp);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'load failed');
        }
    }, [authOrigin]);

    React.useEffect(() => {
        void refresh();
    }, [refresh]);

    const afterChange = React.useCallback(() => {
        setShowEmailLink(false);
        setShowBtcLink(false);
        void refresh();
        onChange?.();
    }, [refresh, onChange]);

    if (error) {
        return (
            <div className={className} data-oc-li="" style={panelStyle('warn')} role="alert">
                <SectionLabel tone="warn">§ identities · load deferred</SectionLabel>
                <p style={bodyStyle}>
                    Couldn&apos;t reach the auth host ({error}). Linking is temporarily
                    unavailable; your signed-in identity still works as normal.
                </p>
                <button type="button" onClick={() => void refresh()} style={ghostBtnStyle(false)}>
                    retry
                </button>
            </div>
        );
    }

    if (!resp) {
        return (
            <div className={className} data-oc-li="" style={panelStyle()}>
                <span style={hintStyle}>loading…</span>
            </div>
        );
    }

    const linked = resp.linked ?? [];
    const emailRows = linked.filter((i) => i.kind === 'email');
    const btcRows = linked.filter((i) => i.kind === 'btc');
    const hasEmail = emailRows.some((i) => i.value);
    const hasBtc = btcRows.some((i) => i.value);
    const mergedFrom = resp.merged_from ?? [];

    return (
        <div className={className} data-oc-li="" style={{ display: 'grid', gap: 16 }}>
            <div style={panelStyle()}>
                <SectionLabel>§ what this is</SectionLabel>
                <p style={bodyStyle}>
                    These are the ways you can sign in to this account. An app you sign in to
                    sees one only if you grant it. Linking a second one is also your way back
                    in: lose one, and the other still signs you in.
                </p>
            </div>

            {mergedFrom.length > 0 && <ConsolidationPanel entries={mergedFrom} />}

            <div style={panelStyle('plain')} data-oc-li-rows="">
                <IdentityGroup
                    kind="email"
                    title="email"
                    rows={emailRows}
                    authOrigin={authOrigin}
                    onChange={afterChange}
                    addCta={hasEmail ? null : 'link an email'}
                    onAdd={() => {
                        setShowEmailLink((v) => !v);
                        setShowBtcLink(false);
                    }}
                />
                <div style={{ borderTop: `1px solid ${V.border}` }} />
                <IdentityGroup
                    kind="btc"
                    title="bitcoin address"
                    rows={btcRows}
                    authOrigin={authOrigin}
                    onChange={afterChange}
                    addCta={hasBtc ? null : 'link a Bitcoin address'}
                    onAdd={() => {
                        setShowBtcLink((v) => !v);
                        setShowEmailLink(false);
                    }}
                />
            </div>

            {showEmailLink && (
                <EmailLinkForm
                    authOrigin={authOrigin}
                    onDone={afterChange}
                    onCancel={() => setShowEmailLink(false)}
                />
            )}
            {showBtcLink && (
                <BtcLinkForm
                    authOrigin={authOrigin}
                    didOc={resp.did_oc ?? null}
                    onDone={afterChange}
                    onCancel={() => setShowBtcLink(false)}
                />
            )}

            {hasBtc && attestationLink && <AttestationLink />}
        </div>
    );
}

/* --- identity group (rows for one kind, or an empty-state add CTA) --- */

function IdentityGroup({
    kind,
    title,
    rows,
    authOrigin,
    onChange,
    addCta,
    onAdd,
}: {
    kind: 'email' | 'btc';
    title: string;
    rows: OcLinkedIdentity[];
    authOrigin: string;
    onChange: () => void;
    addCta: string | null;
    onAdd: () => void;
}): React.ReactElement {
    if (rows.length === 0) {
        return (
            <div style={rowStyle}>
                <div>
                    <div style={rowLabelStyle}>§ {title}</div>
                    <div style={{ ...bodyStyle, marginTop: 4 }}>none linked</div>
                </div>
                {addCta && (
                    <button type="button" onClick={onAdd} style={primaryChipStyle}>
                        + {addCta}
                    </button>
                )}
            </div>
        );
    }
    return (
        <>
            {rows.map((r) => (
                <IdentityRow
                    key={r.id}
                    row={r}
                    kind={kind}
                    authOrigin={authOrigin}
                    onChange={onChange}
                />
            ))}
        </>
    );
}

/* --- single identity row --- */

function IdentityRow({
    row,
    kind,
    authOrigin,
    onChange,
}: {
    row: OcLinkedIdentity;
    kind: 'email' | 'btc';
    authOrigin: string;
    onChange: () => void;
}): React.ReactElement {
    const [shown, setShown] = React.useState(false);
    const [confirming, setConfirming] = React.useState(false);
    const [busy, setBusy] = React.useState(false);
    const [err, setErr] = React.useState<string | null>(null);

    const masked = row.value ? mask(row.value, kind) : '— pending recovery —';
    const display = shown && row.value ? row.value : masked;

    async function unlink(): Promise<void> {
        if (row.is_primary) return;
        setBusy(true);
        setErr(null);
        try {
            const r = await fetch(
                `${authOrigin}/api/auth/identities?id=${encodeURIComponent(row.id)}`,
                { method: 'DELETE', credentials: 'include' }
            );
            if (!r.ok) {
                const j = (await r.json().catch(() => ({}))) as { reason?: string };
                if (handleSudoRequired(j, { purpose: 'remove a way to sign in' })) return;
                if (isSudoAccountMismatch(j)) throw new Error(SUDO_ACCOUNT_MISMATCH_MESSAGE);
                throw new Error(j.reason ?? `http_${r.status}`);
            }
            onChange();
        } catch (e) {
            setErr(failureMessage(e, 'wallet', 'challenge', authOrigin));
            setBusy(false);
            setConfirming(false);
        }
    }

    return (
        <div style={rowStyle} data-oc-li-row={kind}>
            <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
                    <span style={rowLabelStyle}>
                        § {kind === 'email' ? 'email' : 'bitcoin address'}
                    </span>
                    {row.is_primary && (
                        <span style={{ ...rowLabelStyle, color: V.primary }}>
                            primary · signup-time
                        </span>
                    )}
                </div>
                <div
                    style={{
                        marginTop: 4,
                        color: V.foreground,
                        fontFamily: SIGNIN_FONT,
                        fontSize: signinSize(12),
                        wordBreak: 'break-all',
                    }}
                >
                    {display}
                </div>
                {row.verified_at && (
                    <div style={{ ...hintStyle, marginTop: 4 }}>
                        verified · {new Date(row.verified_at).toUTCString()}
                    </div>
                )}
                {err && <ErrorLine>{err}</ErrorLine>}
            </div>
            <div style={{ display: 'flex', flexShrink: 0, gap: 8, flexWrap: 'wrap' }}>
                {row.value && (
                    <button
                        type="button"
                        onClick={() => setShown((s) => !s)}
                        style={ghostBtnStyle(false)}
                    >
                        {shown ? 'hide' : 'show'}
                    </button>
                )}
                {!row.is_primary && !confirming && (
                    <button
                        type="button"
                        onClick={() => setConfirming(true)}
                        style={dangerBtnStyle(false)}
                    >
                        unlink
                    </button>
                )}
                {!row.is_primary && confirming && (
                    <>
                        <button
                            type="button"
                            onClick={() => void unlink()}
                            disabled={busy}
                            style={dangerBtnStyle(busy)}
                        >
                            {busy ? 'unlinking…' : 'confirm unlink'}
                        </button>
                        <button
                            type="button"
                            onClick={() => setConfirming(false)}
                            disabled={busy}
                            style={ghostBtnStyle(busy)}
                        >
                            cancel
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}

/* --- consolidated-accounts tombstone panel --- */

function ConsolidationPanel({ entries }: { entries: MergedFromEntry[] }): React.ReactElement {
    return (
        <div style={panelStyle('success')} data-oc-li-consolidated="">
            <SectionLabel tone="success">
                § consolidated accounts · {entries.length}
            </SectionLabel>
            <p style={bodyStyle}>
                {entries.length === 1 ? 'A previous OC account' : 'Previous OC accounts'} you
                signed up with, folded into this one under dual proof of control. Historical
                activity is unioned into this account automatically;{' '}
                {entries.length === 1 ? 'it' : 'they'} can no longer sign in.
            </p>
            <ul style={{ listStyle: 'none', margin: '12px 0 0', padding: 0 }}>
                {entries.map((e) => (
                    <li
                        key={e.did_oc}
                        style={{
                            display: 'flex',
                            flexWrap: 'wrap',
                            gap: 8,
                            padding: '8px 0',
                            borderTop: `1px solid ${V.border}`,
                            fontFamily: SIGNIN_FONT,
                            fontSize: signinSize(11),
                        }}
                    >
                        <code style={{ color: V.foreground, wordBreak: 'break-all' }}>
                            {e.did_oc}
                        </code>
                        <span style={{ ...hintStyle, marginLeft: 'auto' }}>
                            created {new Date(e.created_at).toLocaleDateString()}
                        </span>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/* --- portable-attestation pointer --- */

/**
 * A thin pointer to the OC Attest builder. The portable, self-sovereign
 * form of identity linking is a standard OrangeCheck attestation — one
 * BIP-322 signature by the Bitcoin address binding it to its handles,
 * published to Nostr. That ceremony already lives at
 * `attest.ochk.io/create` (which pre-fills the address from the signed-in
 * session); this panel routes the user there rather than re-implementing
 * it. Shown once the account has a linked Bitcoin address to attest with.
 */
function AttestationLink(): React.ReactElement {
    return (
        <div style={panelStyle()} data-oc-li-attest="">
            <SectionLabel>§ portable attestation</SectionLabel>
            <p style={bodyStyle}>
                Make your identity links portable: publish a standard OrangeCheck
                attestation — one Bitcoin-wallet signature (BIP-322) binding your address
                to your handles (Nostr, GitHub, …). It is published to Nostr and verifies
                with zero trust in OrangeCheck, so it outlives any single service.
            </p>
            <a
                href="https://attest.ochk.io/create"
                target="_blank"
                rel="noreferrer"
                style={{ ...primaryChipStyle, textDecoration: 'none', display: 'inline-block' }}
                data-oc-li-attest-link=""
            >
                open the attestation builder ↗
            </a>
        </div>
    );
}

/* --- post-sign-in link prompt (used by OcSignIn) --- */

/** Where the ways to sign in are managed: ochk.app, which replaces me.ochk.io's pages. */
const ACCOUNT_WAYS_URL = 'https://ochk.app/me/account#ways';

/**
 * Shown by `<OcSignIn>` after a successful sign-in *when the user ticked
 * the "also link my other identity" checkbox on the sign-in form*. It runs
 * the complementary identity's link ceremony inline — BIP-322 for a
 * Bitcoin address, OTP for an email.
 *
 * Skipping is first-class: even though the user opted in at the form, they
 * may change their mind here — an explicit "skip, I'll do this later"
 * control exits cleanly and tells them where to link later. `onResolved`
 * (linked, or skipped) hands control back to OcSignIn's post-sign-in
 * navigation.
 */
export function LinkPromptStep({
    method,
    didOc,
    authOrigin,
    onResolved,
}: {
    /** The complementary identity to link — the opposite of the sign-in method. */
    method: 'btc' | 'email';
    didOc: string;
    authOrigin: string;
    /** Called once the user has linked the identity, or skipped. */
    onResolved: () => void;
}): React.ReactElement {
    const what = method === 'btc' ? 'a Bitcoin address' : 'an email';
    return (
        <div data-oc-linkprompt={method}>
            <div style={{ ...panelStyle('success'), marginBottom: 16 }}>
                <SectionLabel tone="success">§ signed in</SectionLabel>
                <p style={{ ...bodyStyle, margin: 0 }}>
                    You chose to also link {what}. Complete it below — or skip for now; it is
                    entirely optional and changes nothing about the sign-in you just completed.
                </p>
            </div>
            {method === 'btc' ? (
                <BtcLinkForm
                    authOrigin={authOrigin}
                    didOc={didOc}
                    onDone={onResolved}
                    onCancel={onResolved}
                />
            ) : (
                <EmailLinkForm authOrigin={authOrigin} onDone={onResolved} onCancel={onResolved} />
            )}
            <div
                data-oc-linkprompt-skip=""
                style={{ marginTop: 14, paddingTop: 14, borderTop: `1px solid ${V.border}` }}
            >
                <button type="button" onClick={onResolved} style={ghostBtnStyle(false)}>
                    skip — I&apos;ll do this later
                </button>
                <p style={{ ...hintStyle, marginTop: 8 }}>
                    Changed your mind? Skipping continues you straight on — your sign-in is
                    unaffected. You can link {what} anytime later from your account page,{' '}
                    <a
                        href={ACCOUNT_WAYS_URL}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: 'inherit' }}
                        data-oc-linkprompt-account=""
                    >
                        ochk.app/me/account
                    </a>
                    .
                </p>
            </div>
        </div>
    );
}

/* --- email link form --- */

function EmailLinkForm({
    authOrigin,
    onDone,
    onCancel,
}: {
    authOrigin: string;
    onDone: () => void;
    onCancel: () => void;
}): React.ReactElement {
    const [step, setStep] = React.useState<'email' | 'code'>('email');
    const [email, setEmail] = React.useState('');
    const [code, setCode] = React.useState('');
    const [token, setToken] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [err, setErr] = React.useState<string | null>(null);
    // Set when the auth host reports the email is linked elsewhere — the
    // user can confirm a dual-proof transfer (session + verified OTP).
    const [transfer, setTransfer] = React.useState(false);
    // The answer spent the code, so moving it here takes a new one.
    const [moving, setMoving] = React.useState(false);

    async function start(): Promise<void> {
        setBusy(true);
        setErr(null);
        try {
            // A code for this account and this address, which can only link it.
            const r = await fetch(`${authOrigin}/api/auth/link/email-code`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: normalizeEmail(email) }),
            });
            const j = (await r.json()) as {
                ok?: boolean;
                token?: string;
                reason?: string;
                retry_at?: unknown;
            };
            // ochk.io asks who you are before it sends a code.
            if (handleSudoRequired(j, { purpose: 'link an email' })) return;
            if (isSudoAccountMismatch(j)) {
                setErr(SUDO_ACCOUNT_MISMATCH_MESSAGE);
                return;
            }
            if (!r.ok || !j.token) {
                const reason = j.reason ?? `http_${r.status}`;
                throw new Error(capText(reason, j.retry_at, 'link a Bitcoin wallet instead') ?? reason);
            }
            setToken(j.token);
            setStep('code');
        } catch (e) {
            setErr(failureMessage(e, 'email', 'challenge', authOrigin));
        } finally {
            setBusy(false);
        }
    }

    async function verify(confirmTransfer: boolean): Promise<void> {
        setBusy(true);
        setErr(null);
        try {
            const r = await fetch(`${authOrigin}/api/auth/link/email`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: normalizeEmail(email),
                    code: code.trim(),
                    token,
                    ...(confirmTransfer ? { confirm_transfer: true } : {}),
                }),
            });
            const j = (await r.json()) as { ok?: boolean; reason?: string; retry_at?: unknown };
            if (r.status === 409 && j.reason === 'email_linked_elsewhere') {
                setTransfer(true);
                setBusy(false);
                return;
            }
            if (handleSudoRequired(j, { purpose: 'link an email' })) return;
            if (isSudoAccountMismatch(j)) {
                setErr(SUDO_ACCOUNT_MISMATCH_MESSAGE);
                setBusy(false);
                return;
            }
            if (!r.ok || !j.ok) {
                const reason = j.reason ?? `http_${r.status}`;
                throw new Error(capText(reason, j.retry_at, 'link a Bitcoin wallet instead') ?? reason);
            }
            onDone();
        } catch (e) {
            setErr(failureMessage(e, 'email', 'submit', authOrigin));
            setBusy(false);
        }
    }

    return (
        <div style={panelStyle('accent')} data-oc-li-form="email">
            <SectionLabel>§ link an email</SectionLabel>
            {step === 'email' ? (
                <>
                    <input
                        data-oca-field=""
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        style={inputStyle}
                    />
                    {err && <ErrorLine>{err}</ErrorLine>}
                    <FormButtons>
                        <button
                            type="button"
                            onClick={() => void start()}
                            disabled={busy || email.trim().length < 5}
                            style={primaryBtnStyle(busy || email.trim().length < 5)}
                        >
                            {busy ? 'sending…' : 'send code'}
                        </button>
                        <button type="button" onClick={onCancel} style={ghostBtnStyle(busy)}>
                            cancel
                        </button>
                    </FormButtons>
                </>
            ) : transfer ? (
                <TransferConfirm
                    what="email"
                    next="we send one more code to it"
                    busy={busy}
                    onConfirm={() => {
                        setTransfer(false);
                        setMoving(true);
                        setCode('');
                        void start();
                    }}
                    onCancel={onCancel}
                    err={err}
                />
            ) : (
                <>
                    <p style={bodyStyle}>
                        {moving
                            ? `Enter the new 6-digit code sent to ${email} to move it here.`
                            : `Enter the 6-digit code sent to ${email}.`}
                    </p>
                    <input
                        data-oca-field=""
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        value={code}
                        onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="123456"
                        style={{ ...inputStyle, letterSpacing: '0.3em' }}
                    />
                    {err && <ErrorLine>{err}</ErrorLine>}
                    <FormButtons>
                        <button
                            type="button"
                            onClick={() => void verify(moving)}
                            disabled={busy || code.length !== 6}
                            style={primaryBtnStyle(busy || code.length !== 6)}
                        >
                            {busy ? 'linking…' : moving ? 'verify + transfer' : 'verify + link'}
                        </button>
                        <button
                            type="button"
                            onClick={() => {
                                setStep('email');
                                setMoving(false);
                            }}
                            disabled={busy}
                            style={ghostBtnStyle(busy)}
                        >
                            back
                        </button>
                    </FormButtons>
                </>
            )}
        </div>
    );
}

/* --- btc link form --- */

function BtcLinkForm({
    authOrigin,
    didOc,
    onDone,
    onCancel,
}: {
    authOrigin: string;
    didOc: string | null;
    onDone: () => void;
    onCancel: () => void;
}): React.ReactElement {
    const [step, setStep] = React.useState<'request' | 'sign'>('request');
    const [addr, setAddr] = React.useState('');
    const [challenge, setChallenge] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [err, setErr] = React.useState<string | null>(null);
    // Set when the address is already linked to another account.
    const [elsewhere, setElsewhere] = React.useState(false);
    // Every answer spends the message, so moving it here signs a new one.
    const [moving, setMoving] = React.useState(false);

    async function getChallenge(keepErr = false): Promise<void> {
        if (!didOc) {
            setErr('session not loaded yet · refresh and retry');
            return;
        }
        setBusy(true);
        if (!keepErr) setErr(null);
        try {
            // /api/challenge is a public primitive — no session needed.
            // audience MUST be the caller's did_oc: the link endpoint
            // verifies expectedAudience=session.did_oc, so a signature
            // obtained here can't be replayed against another account.
            const r = await fetch(
                `${authOrigin}/api/challenge?addr=${encodeURIComponent(addr)}` +
                    `&purpose=link&audience=${encodeURIComponent(didOc)}`
            );
            const j = (await r.json()) as {
                message?: string;
                reason?: string;
                error?: string;
                retry_at?: unknown;
            };
            if (!r.ok || !j.message) {
                const reason = j.reason ?? j.error ?? `http_${r.status}`;
                throw new Error(capText(reason, j.retry_at, 'link an email instead') ?? reason);
            }
            setChallenge(j.message);
            setStep('sign');
        } catch (e) {
            setErr(failureMessage(e, 'wallet', 'challenge', authOrigin));
        } finally {
            setBusy(false);
        }
    }

    async function postLink(sig: string, confirmTransfer: boolean): Promise<void> {
        setBusy(true);
        setErr(null);
        let answered = false;
        try {
            const r = await fetch(`${authOrigin}/api/auth/link/btc`, {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    message: challenge,
                    signature: sig,
                    ...(confirmTransfer ? { confirm_transfer: true } : {}),
                }),
            });
            const j = (await r.json()) as { ok?: boolean; reason?: string };
            if (r.status === 409 && j.reason === 'address_linked_elsewhere') {
                setElsewhere(true);
                setBusy(false);
                return;
            }
            if (handleSudoRequired(j, { purpose: 'link a Bitcoin address' })) return;
            if (isSudoAccountMismatch(j)) {
                setErr(SUDO_ACCOUNT_MISMATCH_MESSAGE);
                setBusy(false);
                return;
            }
            if (!r.ok || !j.ok) {
                answered = true;
                throw new Error(j.reason ?? `http_${r.status}`);
            }
            onDone();
        } catch (e) {
            setErr(failureMessage(e, 'wallet', 'submit', authOrigin));
            setBusy(false);
            // The refusal spent the message; the next signature needs a new one.
            if (answered) await getChallenge(true);
        }
    }

    return (
        <div style={panelStyle('accent')} data-oc-li-form="btc">
            <SectionLabel>§ link a Bitcoin address</SectionLabel>
            {step === 'request' ? (
                <>
                    <p style={bodyStyle}>
                        Enter a Bitcoin address you control. We generate a challenge and your
                        wallet signs it (BIP-322).
                    </p>
                    <input
                        data-oca-field=""
                        type="text"
                        value={addr}
                        onChange={(e) => setAddr(addressInputValue(e.target.value.trim()))}
                        placeholder="bc1q…"
                        autoCapitalize="none"
                        spellCheck={false}
                        style={{ ...inputStyle, fontFamily: SIGNIN_FONT }}
                    />
                    {err && <ErrorLine>{err}</ErrorLine>}
                    <FormButtons>
                        <button
                            type="button"
                            onClick={() => void getChallenge()}
                            disabled={busy || addr.length < 14}
                            style={primaryBtnStyle(busy || addr.length < 14)}
                        >
                            {busy ? 'requesting…' : 'get challenge'}
                        </button>
                        <button type="button" onClick={onCancel} style={ghostBtnStyle(busy)}>
                            cancel
                        </button>
                    </FormButtons>
                </>
            ) : elsewhere ? (
                <TransferConfirm
                    what="bitcoin address"
                    next="you sign one more message with it"
                    busy={busy}
                    onConfirm={() => {
                        setElsewhere(false);
                        setMoving(true);
                        void getChallenge();
                    }}
                    onCancel={onCancel}
                    err={err}
                />
            ) : (
                <>
                    <p style={bodyStyle}>
                        {moving
                            ? 'Sign one more message with the wallet that controls '
                            : 'Sign the challenge with the wallet that controls '}
                        <span style={{ fontFamily: SIGNIN_FONT, wordBreak: 'break-all' }}>{addr}</span>
                        {moving ? ' to move it here.' : '.'}
                    </p>
                    <LazyWalletButton
                        address={addr}
                        message={challenge}
                        showManual
                        layout="list"
                        heading={null}
                        onSigned={(sig: string) => void postLink(sig, moving)}
                        onError={(e: { message?: string }) =>
                            setErr(e?.message ?? 'wallet rejected')
                        }
                    />
                    {err && <ErrorLine>{err}</ErrorLine>}
                    <FormButtons>
                        <button
                            type="button"
                            onClick={() => {
                                setStep('request');
                                setErr(null);
                                setMoving(false);
                            }}
                            disabled={busy}
                            style={ghostBtnStyle(busy)}
                        >
                            back
                        </button>
                    </FormButtons>
                </>
            )}
        </div>
    );
}

/* --- transfer-under-dual-proof confirm --- */

function TransferConfirm({
    what,
    next,
    busy,
    onConfirm,
    onCancel,
    err,
}: {
    what: string;
    /** The one more proof a move takes: ochk.io spent the first one answering. */
    next: string;
    busy: boolean;
    onConfirm: () => void;
    onCancel: () => void;
    err: string | null;
}): React.ReactElement {
    return (
        <>
            <p style={bodyStyle}>
                This {what} is already linked to another OrangeCheck account. You can transfer the
                link to this account under dual proof of control: {next}. The other account loses
                this sign-in path; its history stays verifiable. Continue?
            </p>
            {err && <ErrorLine>{err}</ErrorLine>}
            <FormButtons>
                <button
                    type="button"
                    onClick={onConfirm}
                    disabled={busy}
                    style={dangerBtnStyle(busy)}
                >
                    {busy ? 'transferring…' : 'transfer link here'}
                </button>
                <button type="button" onClick={onCancel} disabled={busy} style={ghostBtnStyle(busy)}>
                    cancel
                </button>
            </FormButtons>
        </>
    );
}

/* --- lazy wallet button · wallet-adapter loads on demand, not with the page --- */

interface WalletButtonProps {
    address: string;
    message: string;
    showManual?: boolean;
    layout?: string;
    heading?: React.ReactNode;
    onSigned: (sig: string) => void;
    onError: (err: { message?: string }, walletId?: string) => void;
}

type FailureText = (err: unknown, opts?: { paste?: boolean }) => string;

export function LazyWalletButton(props: WalletButtonProps): React.ReactElement {
    const [loaded, setLoaded] = React.useState<{
        Button: React.ComponentType<WalletButtonProps>;
        text: FailureText;
    } | null>(null);
    const [failed, setFailed] = React.useState(false);

    React.useEffect(() => {
        let alive = true;
        // A bundler resolves these specifiers at build time, so wallet-adapter
        // is a real dependency; only the chunk is deferred.
        Promise.all([
            import('@orangecheck/wallet-adapter/react'),
            import('@orangecheck/wallet-adapter'),
        ])
            .then(([r, m]) => {
                if (alive) {
                    setLoaded({
                        Button: (r as { OcWalletButton: React.ComponentType<WalletButtonProps> })
                            .OcWalletButton,
                        text: (m as { walletFailureText: FailureText }).walletFailureText,
                    });
                }
            })
            .catch(() => {
                if (alive) setFailed(true);
            });
        return () => {
            alive = false;
        };
    }, []);

    if (failed) {
        return (
            <ErrorLine>
                could not load wallet support · refresh to try again
            </ErrorLine>
        );
    }
    if (!loaded) return <span style={hintStyle}>loading wallet options…</span>;
    const { Button, text } = loaded;
    // A refusal reaches the page as the adapter's sentence for a person, not the wallet's own text.
    const onError = (err: unknown, walletId?: string) =>
        props.onError({ message: text(err, { paste: !!props.showManual }) }, walletId);
    // A new message is a new signing: nothing typed or chosen for the last one carries over.
    return <Button key={props.message} {...props} onError={onError} />;
}

/* --- helpers --- */

function mask(value: string, kind: 'email' | 'btc'): string {
    if (kind === 'email') {
        const [user, host] = value.split('@');
        if (!user || !host) return '••••';
        const m =
            user.length <= 2
                ? '•'.repeat(user.length)
                : user[0] + '•'.repeat(user.length - 2) + user.slice(-1);
        return `${m}@${host}`;
    }
    if (value.length <= 12) return '•'.repeat(value.length);
    return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

/* --- presentational atoms · also used by bond.tsx; not re-exported from index --- */

export function SectionLabel({
    children,
    tone = 'primary',
}: {
    children: React.ReactNode;
    tone?: 'primary' | 'success' | 'warn';
}): React.ReactElement {
    const color = tone === 'success' ? V.success : tone === 'warn' ? V.warn : V.primary;
    return (
        <div
            style={{
                color,
                fontFamily: SIGNIN_FONT,
                fontSize: signinSize(10),
                letterSpacing: signinTracking('0.18em'),
                textTransform: SIGNIN_CASE,
                marginBottom: 8,
            }}
        >
            {children}
        </div>
    );
}

export function ErrorLine({ children }: { children: React.ReactNode }): React.ReactElement {
    return (
        <p
            role="alert"
            style={{
                margin: '8px 0 0',
                color: V.destructive,
                fontFamily: SIGNIN_FONT,
                fontSize: signinSize(11),
            }}
        >
            {children}
        </p>
    );
}

export function FormButtons({ children }: { children: React.ReactNode }): React.ReactElement {
    return (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>{children}</div>
    );
}

/* --- style tokens (CSS-variable-themed, same approach as OcSignIn) --- */


export const V = {
    primary: 'var(--primary, #f97316)',
    foreground: 'var(--foreground, #fafafa)',
    muted: 'var(--muted-foreground, #a1a1aa)',
    background: 'var(--background, #0a0a0a)',
    card: 'var(--card, #111113)',
    border: 'var(--border, #27272a)',
    destructive: 'var(--destructive, #ef4444)',
    success: 'var(--success, #22c55e)',
    warn: 'var(--warning, #eab308)',
} as const;

export function panelStyle(tone: 'plain' | 'accent' | 'success' | 'warn' | 'default' = 'default'): React.CSSProperties {
    const base: React.CSSProperties = {
        background: V.card,
        border: `1px solid ${V.border}`,
        padding: '1.25rem',
    };
    if (tone === 'plain') return { ...base, padding: 0 };
    if (tone === 'accent') return { ...base, borderColor: V.primary, background: 'var(--card, #111113)' };
    if (tone === 'success') return { ...base, borderColor: V.success };
    if (tone === 'warn') return { ...base, borderColor: V.warn };
    return base;
}

export const bodyStyle: React.CSSProperties = {
    color: V.muted,
    fontSize: 13,
    lineHeight: 1.55,
    margin: '0 0 12px',
};

export const hintStyle: React.CSSProperties = {
    color: V.muted,
    fontFamily: SIGNIN_FONT,
    fontSize: signinSize(10.5),
    opacity: 0.8,
};

const rowStyle: React.CSSProperties = {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: '1rem',
};

const rowLabelStyle: React.CSSProperties = {
    color: V.foreground,
    fontFamily: SIGNIN_FONT,
    fontSize: signinSize(10.5),
    letterSpacing: signinTracking('0.12em'),
    textTransform: SIGNIN_CASE,
    opacity: 0.8,
};

export const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '0.55rem 0.75rem',
    background: V.background,
    color: V.foreground,
    border: `1px solid ${V.border}`,
    borderRadius: signinRadius(6),
    fontFamily: SIGNIN_FONT,
    // 16px — never lower · suppresses iOS Safari focus auto-zoom.
    fontSize: 16,
    boxSizing: 'border-box',
};

function btnBase(disabled: boolean): React.CSSProperties {
    return {
        padding: '0.5rem 0.875rem',
        borderRadius: SIGNIN_BUTTON_RADIUS,
        fontFamily: SIGNIN_FONT,
        fontSize: signinSize(10.5),
        letterSpacing: signinTracking('0.12em'),
        textTransform: SIGNIN_CASE,
        cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.5 : 1,
    };
}

export function primaryBtnStyle(disabled: boolean): React.CSSProperties {
    return {
        ...btnBase(disabled),
        background: V.primary,
        color: 'var(--primary-foreground, #0a0a0a)',
        border: `1px solid ${V.primary}`,
        fontWeight: 600,
    };
}

export function ghostBtnStyle(disabled: boolean): React.CSSProperties {
    return {
        ...btnBase(disabled),
        background: V.background,
        color: V.foreground,
        border: `1px solid ${V.border}`,
    };
}

export function dangerBtnStyle(disabled: boolean): React.CSSProperties {
    return {
        ...btnBase(disabled),
        background: 'transparent',
        color: V.destructive,
        border: `1px solid ${V.destructive}`,
    };
}

const primaryChipStyle: React.CSSProperties = {
    ...btnBase(false),
    background: 'transparent',
    color: V.primary,
    border: `1px solid ${V.primary}`,
};
