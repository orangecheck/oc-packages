/**
 * @vitest-environment jsdom
 *
 * With multiAccount off the session is the cookie alone. A tab pin an
 * earlier page left is gone before anything reads it, and no request the
 * provider makes carries one. With it on, the pin is kept and sent as before.
 */

import * as React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchOcLinkedIdentities } from '../linked-identities';
import { OcSessionProvider, useOcSession } from '../provider';
import {
    readTabSession,
    TAB_SESSION_HEADER,
    TAB_SESSION_STORAGE_KEY,
    writeTabSession,
} from '../tab-session';
import type { OcAuthConfig } from '../types';

interface FetchCall {
    url: string;
    init: RequestInit | undefined;
    /** What sessionStorage held under the pin's key as the request went out. */
    stored: string | null;
}

const DID_A = 'did:oc:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const DID_B = 'did:oc:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const ACCOUNT_A = { id: 'acc-a', did_oc: DID_A, display_name: null, primary_btc: null };
const ACCOUNT_B = { id: 'acc-b', did_oc: DID_B, display_name: 'work', primary_btc: null };
type Account = typeof ACCOUNT_A;

/** Which account each token the stand-in host minted belongs to. */
const TOKENS: Record<string, Account> = {
    'tok-a': ACCOUNT_A,
    'tok-old-b': ACCOUNT_B,
    'tok-late': ACCOUNT_A,
    'tok-patched': ACCOUNT_A,
    'tok-switched': ACCOUNT_B,
};

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });
}

function headerOf(init: RequestInit | undefined, name: string): string | null {
    if (!init?.headers) return null;
    return new Headers(init.headers).get(name);
}

/**
 * A stand-in auth host. `/api/auth/me` answers as the pin's account when a
 * request carries one, else as the cookie's; a switch moves the cookie.
 */
function setupFetch(cookie: Account) {
    const calls: FetchCall[] = [];
    let cookieAccount = cookie;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const stored = window.sessionStorage.getItem(TAB_SESSION_STORAGE_KEY);
        calls.push({ url, init, stored });
        const pinned = headerOf(init, TAB_SESSION_HEADER);
        const actor = pinned ? TOKENS[pinned] : cookieAccount;
        if (url.endsWith('/api/auth/me')) return jsonResponse({ account: actor, roster: [] });
        if (url.endsWith('/api/auth/identities')) return jsonResponse({ linked: [] });
        if (url.endsWith('/api/auth/account')) {
            const account = { did_oc: actor.did_oc };
            return jsonResponse({ ok: true, token: 'tok-patched', account });
        }
        if (url.endsWith('/api/auth/switch')) {
            cookieAccount = ACCOUNT_B;
            return jsonResponse({ ok: true, token: 'tok-switched', account: { did_oc: DID_B } });
        }
        if (url.includes('/api/auth/logout')) return jsonResponse({ ok: true });
        return jsonResponse({ ok: false }, 404);
    }) as unknown as typeof fetch;
    return calls;
}

const path = (c: FetchCall) => new URL(c.url, 'http://localhost').pathname;

/** A child that reads the host as OcLinkedIdentities does, from its own mount effect. */
function LinkedProbe() {
    React.useEffect(() => {
        void fetchOcLinkedIdentities().catch(() => undefined);
    }, []);
    return null;
}

function mount(config: OcAuthConfig | undefined, withLinked = false) {
    let captured: ReturnType<typeof useOcSession> | null = null;
    function Probe() {
        captured = useOcSession();
        return null;
    }
    render(
        <OcSessionProvider config={config}>
            <Probe />
            {withLinked ? <LinkedProbe /> : null}
        </OcSessionProvider>
    );
    return () => captured;
}

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
});

/** A child that records the address fragment as its own mount effect sees it. */
function hashSeenByChild(config: OcAuthConfig) {
    const seen: string[] = [];
    function HashProbe() {
        React.useEffect(() => {
            seen.push(window.location.hash);
        }, []);
        return null;
    }
    render(
        <OcSessionProvider config={config}>
            <HashProbe />
        </OcSessionProvider>
    );
    return seen;
}

const ONE_ACCOUNT: OcAuthConfig = { multiAccount: false };

describe('OcSessionProvider · multiAccount off keeps no tab pin', () => {
    it('removes an old pin before any request, then goes by the cookie', async () => {
        writeTabSession({ token: 'tok-old-b', didOc: DID_B });
        const calls = setupFetch(ACCOUNT_A);
        const session = mount(ONE_ACCOUNT, true);

        await waitFor(() => expect(session()?.status).toBe('authenticated'));
        await waitFor(() => expect(calls.map(path)).toContain('/api/auth/identities'));
        expect(session()?.account?.didOc).toBe(DID_A);
        expect(session()?.tabPinned).toBe(false);
        expect(readTabSession()).toBeNull();
        expect(calls.map(path)).toContain('/api/auth/me');
        expect(calls.map(path)).not.toContain('/api/auth/tab');
        for (const c of calls) {
            expect(c.stored, path(c)).toBeNull();
            expect(headerOf(c.init, TAB_SESSION_HEADER), path(c)).toBeNull();
        }
    });

    it('switches by the cookie and stores no pin', async () => {
        const calls = setupFetch(ACCOUNT_A);
        const session = mount(ONE_ACCOUNT);
        await waitFor(() => expect(session()?.account?.didOc).toBe(DID_A));

        await act(async () => {
            await session()?.switchAccount(DID_B);
        });
        await waitFor(() => expect(session()?.account?.didOc).toBe(DID_B));
        expect(window.sessionStorage.getItem(TAB_SESSION_STORAGE_KEY)).toBeNull();
        expect(session()?.tabPinned).toBe(false);
        const sw = calls.find((c) => path(c) === '/api/auth/switch');
        expect(sw).toBeDefined();
        expect(headerOf(sw?.init, TAB_SESSION_HEADER)).toBeNull();
    });

    it('removes an #oc-as hint before page code reads the address, and adopts nothing', async () => {
        window.history.replaceState(null, '', `/unlock?q=1#oc-as=${DID_B}`);
        const calls = setupFetch(ACCOUNT_A);
        const seen = hashSeenByChild(ONE_ACCOUNT);

        expect(seen).toEqual(['']);
        expect(window.location.pathname).toBe('/unlock');
        expect(window.location.search).toBe('?q=1');
        expect(window.location.hash).toBe('');
        await waitFor(() => expect(calls.map(path)).toContain('/api/auth/me'));
        expect(calls.map(path)).not.toContain('/api/auth/tab');
        expect(readTabSession()).toBeNull();
    });

    it('keeps any other fragment, a malformed hint included', async () => {
        for (const hash of ['#v1.abc', '#oc-as=not-a-did', `#section-oc-as=${DID_B}`]) {
            window.history.replaceState(null, '', `/unlock${hash}`);
            setupFetch(ACCOUNT_A);
            const seen = hashSeenByChild(ONE_ACCOUNT);
            expect(seen, hash).toEqual([hash]);
            expect(window.location.hash, hash).toBe(hash);
            cleanup();
        }
    });

    it('removes the hint again when a router writes the loaded address back after mount', async () => {
        window.history.replaceState(null, '', `/reveal/abc#oc-as=${DID_B}`);
        const calls = setupFetch(ACCOUNT_A);
        const session = mount(ONE_ACCOUNT);
        await waitFor(() => expect(session()?.account?.didOc).toBe(DID_A));
        expect(window.location.hash).toBe('');

        // What Next.js does once it hydrates a dynamic page: the address it read at load, then a render.
        window.history.replaceState(null, '', `/reveal/abc?id=abc#oc-as=${DID_B}`);
        await act(async () => {
            await session()?.refresh();
        });

        expect(window.location.pathname).toBe('/reveal/abc');
        expect(window.location.search).toBe('?id=abc');
        expect(window.location.hash).toBe('');
        expect(calls.map(path)).not.toContain('/api/auth/tab');
        expect(readTabSession()).toBeNull();
        expect(session()?.account?.didOc).toBe(DID_A);
    });

    it('sends no pin on any request, even one that appears after mount', async () => {
        const calls = setupFetch(ACCOUNT_A);
        const session = mount(ONE_ACCOUNT);
        await waitFor(() => expect(session()?.account?.didOc).toBe(DID_A));
        writeTabSession({ token: 'tok-late', didOc: DID_A });
        calls.length = 0;

        await act(async () => {
            await session()?.refresh();
        });
        expect(session()?.tabPinned).toBe(false);
        await act(async () => {
            await session()?.setDisplayIdentity('did');
        });
        await act(async () => {
            await session()?.switchAccount(DID_B);
        });
        const stored = window.sessionStorage.getItem(TAB_SESSION_STORAGE_KEY) ?? '';
        expect(stored).not.toContain('tok-patched');
        expect(stored).not.toContain('tok-switched');
        expect(session()?.tabPinned).toBe(false);
        await act(async () => {
            await session()?.trySignOut();
        });

        const paths = calls.map(path);
        for (const p of ['me', 'account', 'switch', 'logout']) {
            expect(paths).toContain(`/api/auth/${p}`);
        }
        for (const c of calls) {
            expect(headerOf(c.init, TAB_SESSION_HEADER), path(c)).toBeNull();
        }
    });
});

describe('OcSessionProvider · multiAccount on keeps the tab pin', () => {
    it('adopts a hint once, and removes the copy a router writes back after mount', async () => {
        window.history.replaceState(null, '', `/reveal/abc?q=1#oc-as=${DID_B}`);
        const calls = setupFetch(ACCOUNT_A);
        const session = mount({ multiAccount: true });
        // The tab route also pins a tab with no body; an adoption names the did.
        const adoptions = () =>
            calls.filter((c) => path(c) === '/api/auth/tab' && String(c.init?.body ?? '').includes(DID_B));
        await waitFor(() => expect(calls.map(path)).toContain('/api/auth/me'));
        expect(window.location.hash).toBe('');
        expect(adoptions()).toHaveLength(1);

        window.history.replaceState(null, '', `/reveal/abc?q=1#oc-as=${DID_B}`);
        await act(async () => {
            await session()?.refresh();
        });

        expect(window.location.search).toBe('?q=1');
        expect(window.location.hash).toBe('');
        expect(adoptions()).toHaveLength(1);
    });

    it.each([
        ['set to true', { multiAccount: true } as OcAuthConfig],
        ['left at its default', undefined],
    ])('keeps a pin and sends it when %s', async (_label, config) => {
        writeTabSession({ token: 'tok-a', didOc: DID_A });
        const calls = setupFetch(ACCOUNT_B);
        const session = mount(config);

        await waitFor(() => expect(session()?.account?.didOc).toBe(DID_A));
        expect(session()?.tabPinned).toBe(true);
        const firstMe = calls.find((c) => path(c) === '/api/auth/me');
        expect(firstMe?.stored).toContain('tok-a');
        expect(headerOf(firstMe?.init, TAB_SESSION_HEADER)).toBe('tok-a');

        await act(async () => {
            await session()?.setDisplayIdentity('did');
        });
        const patch = calls.find((c) => path(c) === '/api/auth/account');
        expect(headerOf(patch?.init, TAB_SESSION_HEADER)).toBe('tok-a');
        expect(readTabSession()).toEqual({ token: 'tok-patched', didOc: DID_A });

        await act(async () => {
            await session()?.switchAccount(DID_B);
        });
        const sw = calls.find((c) => path(c) === '/api/auth/switch');
        expect(headerOf(sw?.init, TAB_SESSION_HEADER)).toBe('tok-patched');
        expect(readTabSession()).toEqual({ token: 'tok-switched', didOc: DID_B });
        await waitFor(() => expect(session()?.account?.didOc).toBe(DID_B));
        expect(session()?.tabPinned).toBe(true);

        await act(async () => {
            await session()?.trySignOut();
        });
        const out = calls.find((c) => path(c) === '/api/auth/logout');
        expect(headerOf(out?.init, TAB_SESSION_HEADER)).toBe('tok-switched');
    });
});
