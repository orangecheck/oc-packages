/**
 * @vitest-environment jsdom
 *
 * OcSignIn is the front door of every ochk.io site. These pin what a person
 * sees when something goes wrong: a sentence and a next step, never a reason
 * code, and a way to finish on a device with no wallet extension.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@orangecheck/wallet-adapter', () => ({
    detectWallets: () => [{ id: 'manual', name: 'Manual', detected: true }],
    getSigner: () => async () => 'unused',
}));

import { inputStyle as linkedInputStyle, LinkPromptStep } from '../linked-identities';
import { newAccountsCapText, otpNetworkCapText } from '../caps';
import { humanSigninError } from '../refusal';
import { looksLikeBitcoinAddress, OcSignIn } from '../signin';

type Route = (url: string, init?: RequestInit) => { status?: number; body: unknown } | undefined;

function stubFetch(route: Route) {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        calls.push(String(url));
        const hit = route(String(url), init) ?? { status: 404, body: {} };
        return new Response(JSON.stringify(hit.body), { status: hit.status ?? 200 });
    }) as unknown as typeof fetch;
    return calls;
}

const ADDR = 'bc1qmr7qn2t0ahj56ztpdswt54kn2r863ukd8wadj8';

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

describe('humanSigninError', () => {
    it('turns a host reason into a sentence', () => {
        expect(humanSigninError('bad_request', 'wallet')).toMatch(/Bitcoin address/);
        expect(humanSigninError('wrong_code', 'email')).toMatch(/code isn't right/);
    });

    it('reads "expired" in the context of the path', () => {
        expect(humanSigninError('expired', 'email')).toMatch(/Send a new one/);
        expect(humanSigninError('expired', 'wallet')).toMatch(/fresh one/);
    });

    it('never echoes an unknown code', () => {
        expect(humanSigninError('verify_failed_401', 'wallet')).not.toMatch(/_/);
    });

    it("says ochk.io's key-holder answers, at sign-in and at the link form", () => {
        for (const step of ['challenge', 'submit'] as const) {
            expect(humanSigninError('key_held', 'wallet', step)).toMatch(
                /orangecheck holds its key or retired it.*Use an address whose key you hold\./
            );
            expect(humanSigninError('key_unread', 'wallet', step)).toMatch(
                /couldn't check who holds this address's key.*Wait a minute, then try again\./
            );
        }
    });

    it('passes a sentence through', () => {
        expect(humanSigninError('Your session ended.', 'wallet')).toBe('Your session ended.');
    });
});

describe('looksLikeBitcoinAddress', () => {
    it('accepts the address shapes a wallet hands out', () => {
        expect(looksLikeBitcoinAddress(ADDR)).toBe(true);
        expect(looksLikeBitcoinAddress('3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy')).toBe(true);
        expect(looksLikeBitcoinAddress('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2')).toBe(true);
    });

    it('rejects what is not one', () => {
        expect(looksLikeBitcoinAddress('hello')).toBe(false);
        expect(looksLikeBitcoinAddress('BC1Q' + ADDR.slice(4))).toBe(false);
        expect(looksLikeBitcoinAddress('not-a-real-address-at-all')).toBe(false);
    });
});

describe('OcSignIn · wallet path', () => {
    const SIG = 'AkcwRAIgXk3o9vTq0b1c2d3e4f5g6h7i8j9kAiBvOvnMEzFhPq';

    function openWalletTab(signin: { status: number; body: unknown }) {
        const posts: Array<Record<string, unknown>> = [];
        stubFetch((url, init) => {
            if (url.endsWith('/api/auth/providers')) return { body: { providers: [] } };
            if (url.includes('/api/challenge'))
                return { body: { message: 'sign this', nonce: 'n1' } };
            if (url.endsWith('/api/auth/signin')) {
                posts.push(JSON.parse(String(init?.body)));
                return signin;
            }
            return undefined;
        });
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.click(screen.getByRole('tab', { name: 'Bitcoin wallet' }));
        return posts;
    }

    async function pasteSignature(sig: string) {
        await act(async () => {});
        fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: ADDR } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
        expect(screen.getByLabelText('Message to sign')).toHaveProperty('value', 'sign this');
        fireEvent.change(screen.getByLabelText('Signature'), { target: { value: sig } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Sign me in/ }));
        });
    }

    it('fetches the challenge for the canonical spelling of an address scanned in capitals', async () => {
        // A QR code carries bech32 in capitals; only the lowercase spelling verifies.
        const canonical = 'bc1q9vza2e8x573nczrlzms0wvx3gsqjx7vavgkx0l';
        openWalletTab({ status: 401, body: { ok: false, reason: 'sig_invalid' } });
        await act(async () => {});
        const field = screen.getByLabelText('Bitcoin address');
        fireEvent.change(field, { target: { value: canonical.toUpperCase() } });
        expect(field).toHaveProperty('value', canonical);
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
        const fetched = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls;
        const challenge = fetched.map((c) => String(c[0])).find((u) => u.includes('/api/challenge'));
        expect(challenge).toContain(`addr=${canonical}&`);
    });

    it('leaves mixed case as typed, and refuses it without fetching', async () => {
        openWalletTab({ status: 401, body: { ok: false, reason: 'sig_invalid' } });
        await act(async () => {});
        const mixed = 'BC1Q9vza2e8x573nczrlzms0wvx3gsqjx7vavgkx0l';
        fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: mixed } });
        expect(screen.getByLabelText('Bitcoin address')).toHaveProperty('value', mixed);
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
        expect(screen.getByRole('alert').textContent).toMatch(/doesn't look like a Bitcoin address/);
        const fetched = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls;
        expect(fetched.some((c) => String(c[0]).includes('/api/challenge'))).toBe(false);
    });

    it('refuses a typo without fetching a challenge', async () => {
        openWalletTab({ status: 401, body: { ok: false, reason: 'sig_invalid' } });
        fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: 'hello' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign|Sign in with wallet/ }));
        });
        expect(screen.getByRole('alert').textContent).toMatch(/doesn't look like a Bitcoin address/);
        const fetched = (globalThis.fetch as unknown as { mock: { calls: unknown[][] } }).mock.calls;
        expect(fetched.some((c) => String(c[0]).includes('/api/challenge'))).toBe(false);
    });

    it('with no browser wallet, takes a pasted signature and names no scheme', async () => {
        const posts = openWalletTab({ status: 401, body: { ok: false, reason: 'sig_invalid' } });
        await pasteSignature(SIG);
        // No scheme: a pasted signature may be legacy BIP-137; the host decides from its bytes.
        expect(posts).toEqual([
            {
                message: 'sign this',
                signature: SIG,
                expectedNonce: 'n1',
                expectedAudience: 'https://ochk.io',
                expectedPurpose: 'login',
            },
        ]);
        expect(screen.getByRole('alert').textContent).toMatch(/doesn't match this address/);
        expect(screen.queryByText(/sig_invalid/)).toBeNull();
    });

    it('a malformed paste is about the signature, not the address', async () => {
        openWalletTab({ status: 400, body: { error: 'bad_request' } });
        await pasteSignature('AkcwRAIg');
        expect(screen.getByRole('alert').textContent).toMatch(/signature couldn't be read/);
    });
});

describe('OcSignIn · email path', () => {
    it('shows a sentence, not the reason code, and can send a new code', async () => {
        stubFetch((url) => {
            if (url.endsWith('/api/auth/providers')) return { body: { providers: [] } };
            if (url.endsWith('/email-otp/start')) return { body: { ok: true, token: 't1' } };
            if (url.endsWith('/email-otp/verify'))
                return { status: 401, body: { ok: false, reason: 'expired' } };
            return undefined;
        });
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), {
            target: { value: 'a@example.com' },
        });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Send one-time code/ }));
        });
        fireEvent.change(screen.getByLabelText('One-time code'), { target: { value: '123456' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Verify/ }));
        });
        expect(screen.getByRole('alert').textContent).toBe('That code expired. Send a new one.');
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Send a new code' }));
        });
        expect(screen.getByText(/Sent a new code to/)).toBeTruthy();
    });
});

describe('OcSignIn · a limit on codes', () => {
    async function refusedWith(body: object) {
        stubFetch((url) => {
            if (url.endsWith('/api/auth/providers')) return { body: { providers: [] } };
            if (url.endsWith('/email-otp/start')) return { status: 429, body };
            return undefined;
        });
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), {
            target: { value: 'a@example.com' },
        });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Send one-time code/ }));
        });
        return screen.getByRole('alert').textContent;
    }

    it('says when it ends, where the host does', async () => {
        const retryAt = Math.floor(Date.now() / 1000) + 2400;
        const at = new Date(retryAt * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        expect(await refusedWith({ ok: false, reason: 'rate_limited', retry_at: retryAt })).toBe(
            `Too many tries. Try again after ${at}, or sign in another way.`
        );
    });

    it('keeps its sentence where the host gives no time', async () => {
        expect(await refusedWith({ ok: false, reason: 'rate_limited' })).toBe(
            'Too many tries. Wait a minute, then try again.'
        );
    });
});

describe('OcSignIn · a network past its hour of codes', () => {
    it('says so, and when the next code frees, never "wait a minute"', async () => {
        const retryAt = Math.floor(Date.now() / 1000) + 1800;
        stubFetch((url) => {
            if (url.endsWith('/api/auth/providers')) return { body: { providers: [] } };
            if (url.endsWith('/email-otp/start'))
                return { status: 429, body: { ok: false, reason: 'otp_network_cap', retry_at: retryAt } };
            return undefined;
        });
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), {
            target: { value: 'a@example.com' },
        });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Send one-time code/ }));
        });
        const at = new Date(retryAt * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        expect(screen.getByRole('alert').textContent).toBe(
            `Too many codes were sent from your network in the last hour. Sign in another way, or try again after ${at}.`
        );
    });

    it('says "within the hour" when the time is unreadable', () => {
        expect(otpNetworkCapText(undefined, 'Confirm with your wallet')).toBe(
            'Too many codes were sent from your network in the last hour. Confirm with your wallet, or try again within the hour.'
        );
        // A time sent as text is not trusted, even a reachable one.
        expect(otpNetworkCapText(String(Math.floor(Date.now() / 1000) + 600))).toMatch(/try again within the hour\.$/);
    });
});

describe('OcSignIn · the auth host refuses the address or the signed text', () => {
    function wallet(challenge: { status: number; body: unknown }, signin: { status: number; body: unknown }) {
        stubFetch((url) => {
            if (url.endsWith('/api/auth/providers')) return { body: { providers: [] } };
            if (url.includes('/api/challenge')) return challenge;
            if (url.endsWith('/api/auth/signin')) return signin;
            return undefined;
        });
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.click(screen.getByRole('tab', { name: 'Bitcoin wallet' }));
    }

    async function askForMessage() {
        await act(async () => {});
        fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: ADDR } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
    }

    it('a challenge refused for a test-network address asks for a mainnet one', async () => {
        wallet({ status: 400, body: { error: 'mainnet_only' } }, { status: 500, body: {} });
        await askForMessage();
        expect(screen.getByRole('alert').textContent).toBe('Sign in with a mainnet Bitcoin address.');
    });

    it('a signed text that is not the one issued asks for a new message', async () => {
        wallet(
            { status: 200, body: { message: 'sign this', nonce: 'n1' } },
            { status: 401, body: { ok: false, reason: 'challenge_mismatch' } }
        );
        await askForMessage();
        fireEvent.change(screen.getByLabelText('Signature'), { target: { value: 'AkcwRAIgXk3o9vTq0b1c2d3e4f5g6h7i8j9kAiBvOvnMEzFhPq' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Sign me in/ }));
        });
        expect(screen.getByRole('alert').textContent).toBe(
            'That sign-in message changed after it was issued. Get a new one and sign it again.'
        );
    });

    it.each([
        [401, 'key_held', /orangecheck holds its key or retired it/],
        [503, 'key_unread', /Wait a minute, then try again\./],
    ])('a signature answered %i %s says so in words', async (status, reason, words) => {
        wallet(
            { status: 200, body: { message: 'sign this', nonce: 'n1' } },
            { status, body: { ok: false, reason } }
        );
        await askForMessage();
        fireEvent.change(screen.getByLabelText('Signature'), { target: { value: 'AkcwRAIgXk3o9vTq0b1c2d3e4f5g6h7i8j9kAiBvOvnMEzFhPq' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Sign me in/ }));
        });
        expect(screen.getByRole('alert').textContent).toMatch(words);
    });
});

describe('OcSignIn · a pasted signature ochk.io answers takes a new message', () => {
    const SIG = 'AkcwRAIgXk3o9vTq0b1c2d3e4f5g6h7i8j9kAiBvOvnMEzFhPq';
    const NEW = /This is a new message\. Sign it, then paste the new signature\./;

    /** Each challenge is a new message, but those numbered in `refused`; `signin` answers each post in turn. */
    function wallet(
        signin: Array<{ status: number; body: unknown } | 'offline'>,
        refused: number[] = []
    ) {
        let issued = 0;
        const posts: Array<Record<string, unknown>> = [];
        globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
            const u = String(url);
            let hit: { status?: number; body: unknown } = { status: 404, body: {} };
            if (u.endsWith('/api/auth/providers')) hit = { body: { providers: [] } };
            else if (u.includes('/api/challenge')) {
                issued += 1;
                hit =
                    refused.includes(issued)
                        ? { status: 429, body: { error: 'rate_limited' } }
                        : { body: { message: `sign this ${issued}`, nonce: `n${issued}` } };
            } else if (u.endsWith('/api/auth/signin')) {
                posts.push(JSON.parse(String(init?.body)));
                const next = signin[Math.min(posts.length, signin.length) - 1]!;
                if (next === 'offline') throw new TypeError('Failed to fetch');
                hit = next;
            }
            return new Response(JSON.stringify(hit.body), { status: hit.status ?? 200 });
        }) as unknown as typeof fetch;
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.click(screen.getByRole('tab', { name: 'Bitcoin wallet' }));
        return { posts, issued: () => issued };
    }

    async function getMessage() {
        await act(async () => {});
        fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: ADDR } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
    }

    async function signWith(sig: string) {
        fireEvent.change(screen.getByLabelText('Signature'), { target: { value: sig } });
        // A press focuses the button, as a click or Enter on it does in a browser.
        const button = screen.getByRole('button', { name: /Sign me in/ });
        button.focus();
        await act(async () => {
            fireEvent.click(button);
        });
    }

    it.each([
        [503, { ok: false, reason: 'key_unread' }, /Wait a minute, then try again\./],
        [401, { ok: false, reason: 'sig_invalid' }, /doesn't match this address/],
        [401, { ok: false, reason: 'challenge_unknown' }, /./],
        [429, { error: 'rate_limited' }, /./],
    ])('after %i %o, the next try signs a new message', async (status, body, words) => {
        const { posts } = wallet([{ status, body }]);
        await getMessage();
        await signWith(SIG);
        expect(screen.getByRole('alert').textContent).toMatch(words);
        // The new message is on show, the old signature is gone, and the field waits for the new one.
        expect(screen.getByLabelText('Message to sign')).toHaveProperty('value', 'sign this 2');
        const field = screen.getByLabelText('Signature');
        expect(field).toHaveProperty('value', '');
        expect(document.activeElement).toBe(field);
        expect(screen.getByText(NEW)).toBeTruthy();
        expect(field.getAttribute('aria-describedby')).toContain(screen.getByText(NEW).parentElement!.id);

        await signWith(SIG);
        expect(posts.map((p) => [p.message, p.expectedNonce])).toEqual([
            ['sign this 1', 'n1'],
            ['sign this 2', 'n2'],
        ]);
    });

    it('a try that got no answer keeps the message and the signature', async () => {
        const { issued } = wallet(['offline']);
        await getMessage();
        await signWith(SIG);
        expect(issued()).toBe(1);
        expect(screen.getByLabelText('Message to sign')).toHaveProperty('value', 'sign this 1');
        expect(screen.getByLabelText('Signature')).toHaveProperty('value', SIG);
        expect(screen.queryByText(NEW)).toBeNull();
    });

    it('with no new message to be had, goes back to the address, whose next press fetches one', async () => {
        const { issued } = wallet([{ status: 503, body: { ok: false, reason: 'key_unread' } }], [2]);
        await getMessage();
        await signWith(SIG);
        expect(issued()).toBe(2);
        expect(screen.queryByLabelText('Message to sign')).toBeNull();
        const field = screen.getByLabelText('Bitcoin address');
        expect(field).toHaveProperty('value', ADDR);
        expect(document.activeElement).toBe(field);
        expect(screen.getByRole('alert').textContent).toMatch(/Wait a minute, then try again\./);
        // Then a press fetches one, which is the first on show: no word of a new message.
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
        expect(screen.getByLabelText('Message to sign')).toHaveProperty('value', 'sign this 3');
        expect(screen.queryByText(NEW)).toBeNull();
    });

    it('after key_held, goes back to the address and fetches no message: it answers them all', async () => {
        const { posts, issued } = wallet([{ status: 401, body: { ok: false, reason: 'key_held' } }]);
        await getMessage();
        await signWith(SIG);
        expect(issued()).toBe(1);
        expect(posts).toHaveLength(1);
        expect(screen.queryByLabelText('Message to sign')).toBeNull();
        expect(screen.queryByText(NEW)).toBeNull();
        const field = screen.getByLabelText('Bitcoin address');
        expect(field).toHaveProperty('value', ADDR);
        expect(document.activeElement).toBe(field);
        expect(screen.getByRole('alert').textContent).toMatch(
            /orangecheck holds its key or retired it.*Use an address whose key you hold\./
        );
    });

    it('a new address starts plain: no word of a new message', async () => {
        wallet([{ status: 401, body: { ok: false, reason: 'sig_invalid' } }]);
        await getMessage();
        await signWith(SIG);
        expect(screen.getByText(NEW)).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Use a different address' }));
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
        expect(screen.getByLabelText('Message to sign')).toHaveProperty('value', 'sign this 3');
        expect(screen.queryByText(NEW)).toBeNull();
    });
});

describe('OcSignIn · a sign-in that a sign-out or deletion ends while it mints', () => {
    const SIGNED_OUT = { status: 401, body: { ok: false, reason: 'signed_out' } };
    const DELETED = { status: 410, body: { ok: false, reason: 'account_deleted' } };

    async function walletAnswered(signin: { status: number; body: unknown }): Promise<string | null> {
        stubFetch((url) => {
            if (url.endsWith('/api/auth/providers')) return { body: { providers: [] } };
            if (url.includes('/api/challenge')) return { body: { message: 'sign this', nonce: 'n1' } };
            if (url.endsWith('/api/auth/signin')) return signin;
            return undefined;
        });
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.click(screen.getByRole('tab', { name: 'Bitcoin wallet' }));
        await act(async () => {});
        fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: ADDR } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
        fireEvent.change(screen.getByLabelText('Signature'), { target: { value: 'AkcwRAIgXk3o9vTq0b1c2d3e4f5g6h7i8j9kAiBvOvnMEzFhPq' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Sign me in/ }));
        });
        return screen.getByRole('alert').textContent;
    }

    async function emailAnswered(verify: { status: number; body: unknown }): Promise<string | null> {
        stubFetch((url) => {
            if (url.endsWith('/api/auth/providers')) return { body: { providers: [] } };
            if (url.endsWith('/email-otp/start')) return { body: { ok: true, token: 't1' } };
            if (url.endsWith('/email-otp/verify')) return verify;
            return undefined;
        });
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'a@example.com' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Send one-time code/ }));
        });
        fireEvent.change(screen.getByLabelText('One-time code'), { target: { value: '123456' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Verify/ }));
        });
        return screen.getByRole('alert').textContent;
    }

    it('a Bitcoin sign-in says the person was signed out, and to sign in again', async () => {
        expect(await walletAnswered(SIGNED_OUT)).toBe('You were signed out while signing in. Sign in again.');
    });

    it('an email sign-in says so, and that the next try needs a new code', async () => {
        expect(await emailAnswered(SIGNED_OUT)).toBe(
            'You were signed out while signing in. Send a new code to sign in again.'
        );
    });

    it('says a sign-out elsewhere in this browser while it minted meant nothing was kept, on either path', async () => {
        const NO_ROSTER = { status: 409, body: { ok: false, reason: 'no_roster' } };
        expect(await walletAnswered(NO_ROSTER)).toBe(
            "An account in this browser was signed out while you were signing in, so this sign-in wasn't kept. Sign in again."
        );
        cleanup();
        expect(await emailAnswered(NO_ROSTER)).toBe(
            "An account in this browser was signed out while you were signing in, so this sign-in wasn't kept. Send a new code to sign in again."
        );
    });

    it('says the account is being deleted, on either path', async () => {
        expect(await walletAnswered(DELETED)).toBe("This account is being deleted, so you can't sign in to it.");
        cleanup();
        expect(await emailAnswered(DELETED)).toBe("This account is being deleted, so you can't sign in to it.");
    });
});

describe('OcSignIn · a network past its count of new accounts or sign-in attempts', () => {
    const RETRY = Math.floor(Date.now() / 1000) + 3600;
    const AT = new Date(RETRY * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const NEW_ACCOUNTS = `Too many new accounts were made from this network recently. Try again after ${AT}, or sign in to an account you already have.`;

    function wallet(challenge: { status: number; body: unknown }, signin: { status: number; body: unknown }) {
        stubFetch((url) => {
            if (url.endsWith('/api/auth/providers')) return { body: { providers: [] } };
            if (url.includes('/api/challenge')) return challenge;
            if (url.endsWith('/api/auth/signin')) return signin;
            return undefined;
        });
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.click(screen.getByRole('tab', { name: 'Bitcoin wallet' }));
    }

    async function askForMessage() {
        await act(async () => {});
        fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: ADDR } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
    }

    it('says when a new account can be made, and that an existing one still signs in', () => {
        expect(newAccountsCapText(RETRY)).toBe(NEW_ACCOUNTS);
        expect(newAccountsCapText('soon')).toBe(
            'Too many new accounts were made from this network recently. Try again later, or sign in to an account you already have.'
        );
    });

    it('shows no time it cannot trust: not a number, empty, past, unreadable or over a day away', () => {
        const now = Math.floor(Date.now() / 1000);
        for (const bad of [Number('abc'), Number(''), now - 60, 1e300, now + 2 * 86_400, 'soon', null]) {
            expect(newAccountsCapText(bad), String(bad)).toMatch(/Try again later, or sign in to an account/);
            expect(otpNetworkCapText(bad), String(bad)).toMatch(/or try again within the hour\.$/);
        }
    });

    it('wallet: a capped new account reads as that sentence, not the code', async () => {
        wallet(
            { status: 200, body: { message: 'sign this', nonce: 'n1' } },
            { status: 429, body: { error: 'new_accounts_capped', retry_at: RETRY } }
        );
        await askForMessage();
        fireEvent.change(screen.getByLabelText('Signature'), { target: { value: 'AkcwRAIgXk3o9vTq0b1c2d3e4f5g6h7i8j9kAiBvOvnMEzFhPq' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Sign me in/ }));
        });
        expect(screen.getByRole('alert').textContent).toBe(NEW_ACCOUNTS);
    });

    it('wallet: a capped challenge says whose limit it is, and when', async () => {
        wallet({ status: 429, body: { error: 'challenges_capped', retry_at: RETRY } }, { status: 500, body: {} });
        await askForMessage();
        expect(screen.getByRole('alert').textContent).toBe(
            `Too many wallet sign-in attempts from this connection. Try again after ${AT}, or sign in another way.`
        );
        cleanup();
        wallet({ status: 429, body: { error: 'network_challenges_capped', retry_at: RETRY } }, { status: 500, body: {} });
        await askForMessage();
        expect(screen.getByRole('alert').textContent).toBe(
            `Too many wallet sign-in attempts from this network. Try again after ${AT}, or sign in another way.`
        );
        cleanup();
        wallet({ status: 503, body: { error: 'cap_unavailable' } }, { status: 500, body: {} });
        await askForMessage();
        expect(screen.getByRole('alert').textContent).toBe(
            "We couldn't start a wallet sign-in just now. Try again in a minute, or sign in another way."
        );
    });

    it('wallet: a count it cannot read refuses to make the account, and says so', async () => {
        wallet(
            { status: 200, body: { message: 'sign this', nonce: 'n1' } },
            { status: 503, body: { error: 'new_account_cap_unavailable' } }
        );
        await askForMessage();
        fireEvent.change(screen.getByLabelText('Signature'), { target: { value: 'AkcwRAIgXk3o9vTq0b1c2d3e4f5g6h7i8j9kAiBvOvnMEzFhPq' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Sign me in/ }));
        });
        expect(screen.getByRole('alert').textContent).toBe(
            "We couldn't finish making your account just now. Try again in a minute."
        );
    });

    it('email: a capped new account at verify reads as that sentence', async () => {
        stubFetch((url) => {
            if (url.endsWith('/api/auth/providers')) return { body: { providers: [] } };
            if (url.endsWith('/email-otp/start')) return { body: { ok: true, token: 't1' } };
            if (url.endsWith('/email-otp/verify'))
                return { status: 429, body: { ok: false, reason: 'new_accounts_capped', retry_at: RETRY } };
            return undefined;
        });
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), {
            target: { value: 'a@example.com' },
        });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Send one-time code/ }));
        });
        fireEvent.change(screen.getByLabelText('One-time code'), { target: { value: '123456' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Verify/ }));
        });
        expect(screen.getByRole('alert').textContent).toBe(NEW_ACCOUNTS);
    });

    it('Google or GitHub: the redirect back says the same, with its time', async () => {
        stubFetch((url) => (url.endsWith('/api/auth/providers') ? { body: { providers: [] } } : undefined));
        window.history.replaceState(null, '', `/signin?oauth_error=new_accounts_capped&retry_at=${RETRY}`);
        try {
            render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
            await act(async () => {});
            expect(document.querySelector('[data-oc-signin-oauth-error]')?.textContent).toBe(NEW_ACCOUNTS);
            // A link's retry_at is anyone's text: an empty or impossible one names no time.
            for (const bad of ['', '1e300', 'abc']) {
                cleanup();
                window.history.replaceState(null, '', `/signin?oauth_error=new_accounts_capped&retry_at=${bad}`);
                render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
                await act(async () => {});
                expect(document.querySelector('[data-oc-signin-oauth-error]')?.textContent).toMatch(/Try again later,/);
            }
        } finally {
            window.history.replaceState(null, '', '/');
        }
    });
});

describe('OcSignIn · network failure', () => {
    function unreachable() {
        globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
            if (String(url).endsWith('/api/auth/providers')) {
                return new Response(JSON.stringify({ providers: [] }));
            }
            throw new TypeError('Failed to fetch');
        }) as unknown as typeof fetch;
    }

    async function sendCode() {
        fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'a@example.com' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Send one-time code/ }));
        });
    }

    it('names the sign-in service it could not reach instead of printing "Failed to fetch"', async () => {
        unreachable();
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        await sendCode();
        expect(screen.getByRole('alert').textContent).toBe(
            "We couldn't reach the orangecheck sign-in service at ochk.io. Check your connection, then try again."
        );
        expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    });

    it('takes the host from the auth origin it was given', async () => {
        unreachable();
        render(
            <OcSignIn
                audience="https://ochk.io"
                authOrigin="https://auth.staging.example:8443"
                linkPrompt={false}
            />
        );
        await sendCode();
        expect(screen.getByRole('alert').textContent).toMatch(
            /sign-in service at auth\.staging\.example:8443\./
        );
    });
});

describe('OcSignIn · method tabs by keyboard', () => {
    function renderTabs(props: Partial<React.ComponentProps<typeof OcSignIn>> = {}) {
        stubFetch((url) => (url.endsWith('/api/auth/providers') ? { body: { providers: [] } } : undefined));
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} {...props} />);
        const list = screen.getByRole('tablist', { name: 'Sign-in method' });
        const tab = (name: string) => screen.getByRole('tab', { name });
        return { list, tab };
    }

    it('is one Tab stop: only the selected tab is in the Tab order', () => {
        const { tab } = renderTabs();
        expect(tab('Email').tabIndex).toBe(0);
        expect(tab('Bitcoin wallet').tabIndex).toBe(-1);
    });

    it('arrows move to the other method, select it and keep focus on it, wrapping at the ends', () => {
        const { tab } = renderTabs();
        tab('Email').focus();
        fireEvent.keyDown(tab('Email'), { key: 'ArrowRight' });
        expect(tab('Bitcoin wallet').getAttribute('aria-selected')).toBe('true');
        expect(document.activeElement).toBe(tab('Bitcoin wallet'));
        expect(tab('Bitcoin wallet').tabIndex).toBe(0);
        expect(screen.getByLabelText('Bitcoin address')).toBeTruthy();

        fireEvent.keyDown(tab('Bitcoin wallet'), { key: 'ArrowRight' });
        expect(document.activeElement).toBe(tab('Email'));
        expect(screen.getByRole('textbox', { name: 'Email' })).toBeTruthy();

        fireEvent.keyDown(tab('Email'), { key: 'ArrowLeft' });
        expect(document.activeElement).toBe(tab('Bitcoin wallet'));
    });

    it('Home and End go to the first and last method', () => {
        const { tab } = renderTabs({ providersFirst: false });
        tab('Bitcoin wallet').focus();
        fireEvent.keyDown(tab('Bitcoin wallet'), { key: 'End' });
        expect(document.activeElement).toBe(tab('Email'));
        expect(tab('Email').getAttribute('aria-selected')).toBe('true');
        fireEvent.keyDown(tab('Email'), { key: 'Home' });
        expect(document.activeElement).toBe(tab('Bitcoin wallet'));
    });

    it('a click still switches method, and the panel is named by the selected tab', () => {
        const { tab } = renderTabs();
        fireEvent.click(tab('Bitcoin wallet'));
        const panel = screen.getByRole('tabpanel');
        expect(tab('Bitcoin wallet').getAttribute('aria-controls')).toBe(panel.id);
        expect(panel.getAttribute('aria-labelledby')).toBe(tab('Bitcoin wallet').id);
    });
});

describe('OcSignIn · fields show the page focus ring', () => {
    it('no field turns the outline off inline', () => {
        stubFetch((url) => (url.endsWith('/api/auth/providers') ? { body: { providers: [] } } : undefined));
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        const fields = () => [...document.querySelectorAll<HTMLElement>('[data-oc-signin] input, [data-oc-signin] textarea')];
        const email = fields();
        fireEvent.click(screen.getByRole('tab', { name: 'Bitcoin wallet' }));
        const wallet = fields();
        expect(email.length + wallet.length).toBeGreaterThan(1);
        for (const f of [...email, ...wallet]) {
            expect(f.getAttribute('style') ?? '').not.toMatch(/outline\s*:\s*none/);
        }
    });

    it('every text field wears the family field focus (data-oca-field), through each step', async () => {
        stubFetch((url) => {
            if (url.endsWith('/api/auth/providers')) return { body: { providers: [] } };
            if (url.includes('/api/challenge')) return { body: { message: 'sign this', nonce: 'n1' } };
            if (url.endsWith('/api/auth/email-otp/start')) return { body: { ok: true, token: 't'.repeat(48) } };
            return undefined;
        });
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        const seen = new Set<string>();
        const check = () => {
            const fields = [
                ...document.querySelectorAll<HTMLElement>(
                    '[data-oc-signin] input:not([type=checkbox]):not([type=radio]), [data-oc-signin] textarea'
                ),
            ];
            for (const f of fields) {
                seen.add(f.id);
                expect(f.hasAttribute('data-oca-field'), `${f.tagName} #${f.id}`).toBe(true);
            }
        };
        check();
        fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'a@example.com' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Send one-time code/ }));
        });
        check();
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} initialPath="wallet" />);
        await act(async () => {});
        check();
        fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: ADDR } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
        check();
        // Email, the code, the address, the message to sign and the signature.
        expect(seen.size).toBeGreaterThanOrEqual(5);
    });

    it('the link step that follows sign-in wears it too', () => {
        stubFetch(() => undefined);
        for (const method of ['email', 'btc'] as const) {
            const { unmount } = render(
                <LinkPromptStep method={method} didOc="did:oc:x" authOrigin="https://ochk.io" onResolved={() => {}} />
            );
            const fields = [...document.querySelectorAll<HTMLElement>('[data-oc-linkprompt] input, [data-oc-linkprompt] textarea')];
            expect(fields.length).toBeGreaterThan(0);
            for (const f of fields) expect(f.hasAttribute('data-oca-field')).toBe(true);
            unmount();
        }
    });

    it('the shared field style used by linked identities does not either', () => {
        expect(linkedInputStyle.outline).toBeUndefined();
        expect(linkedInputStyle.outlineStyle).toBeUndefined();
    });
});

describe('OcSignIn · focus and what a screen reader hears', () => {
    /** The accessible description: each referenced node's text, a text field's value. */
    const described = (el: Element) =>
        (el.getAttribute('aria-describedby') ?? '')
            .split(/\s+/)
            .filter(Boolean)
            .map((id) => {
                const n = document.getElementById(id);
                return n instanceof HTMLTextAreaElement ? n.value : (n?.textContent ?? '');
            })
            .join(' ');

    /** A fetch whose challenge or code request waits until the test lets it go. */
    function held(route: Route, holdWhen: (url: string) => boolean) {
        let release!: () => void;
        const gate = new Promise<void>((r) => (release = r));
        const calls: string[] = [];
        globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
            calls.push(String(url));
            if (holdWhen(String(url))) await gate;
            const hit = route(String(url), init) ?? { status: 404, body: {} };
            return new Response(JSON.stringify(hit.body), { status: hit.status ?? 200 });
        }) as unknown as typeof fetch;
        return { calls, release };
    }

    const walletRoute: Route = (url) => {
        if (url.endsWith('/api/auth/providers')) return { body: { providers: [] } };
        if (url.includes('/api/challenge')) return { body: { message: 'sign this', nonce: 'n1' } };
        if (url.endsWith('/api/auth/signin')) return { status: 400, body: { error: 'bad_request' } };
        return undefined;
    };

    async function walletMessage() {
        stubFetch(walletRoute);
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.click(screen.getByRole('tab', { name: 'Bitcoin wallet' }));
        await act(async () => {});
        fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: ADDR } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
    }

    it('the signature field is described by the instruction and the message to sign', async () => {
        await walletMessage();
        const sig = screen.getByLabelText('Signature');
        expect(document.activeElement).toBe(sig);
        expect(described(sig)).toMatch(/sign the\s+text below/);
        expect(described(sig)).toContain('sign this');
    });

    it('"Use a different address" puts focus in the address field, with the address kept', async () => {
        await walletMessage();
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Use a different address' }));
        });
        const field = screen.getByLabelText('Bitcoin address') as HTMLInputElement;
        expect(document.activeElement).toBe(field);
        expect(field.value).toBe(ADDR);
    });

    it('an error is part of its field\'s description: address, then signature', async () => {
        stubFetch(walletRoute);
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.click(screen.getByRole('tab', { name: 'Bitcoin wallet' }));
        await act(async () => {});
        const address = screen.getByLabelText('Bitcoin address');
        expect(described(address)).toBe('');
        fireEvent.change(address, { target: { value: 'notanaddress' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
        expect(described(address)).toBe(screen.getByRole('alert').textContent);

        fireEvent.change(address, { target: { value: ADDR } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
        const sig = screen.getByLabelText('Signature');
        fireEvent.change(sig, { target: { value: 'AkcwRAIg' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Sign me in/ }));
        });
        expect(described(sig)).toContain(screen.getByRole('alert').textContent);
    });

    it('the wallet button keeps focus while it works, says so, and works once', async () => {
        const { calls, release } = held(walletRoute, (u) => u.includes('/api/challenge'));
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.click(screen.getByRole('tab', { name: 'Bitcoin wallet' }));
        await act(async () => {});
        fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: ADDR } });
        const form = document.querySelector<HTMLFormElement>('[data-oc-signin-wallet]')!;
        const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
        const status = form.querySelector('[role="status"]');
        expect(status?.textContent).toBe('');
        await act(async () => {
            fireEvent.click(button);
        });
        // A disabled button drops the keyboard's focus to the page; this one stays a stop.
        expect(button.disabled).toBe(false);
        expect(button.getAttribute('aria-disabled')).toBe('true');
        expect(status?.textContent).toBe('Waiting for wallet…');
        await act(async () => {
            fireEvent.click(button);
        });
        expect(calls.filter((u) => u.includes('/api/challenge'))).toHaveLength(1);
        await act(async () => release());
        expect(screen.getByLabelText('Message to sign')).toBeTruthy();
    });

    describe('email', () => {
        const emailRoute: Route = (url) => {
            if (url.endsWith('/api/auth/providers')) return { body: { providers: [] } };
            if (url.endsWith('/email-otp/start')) return { body: { ok: true, token: 't1' } };
            return undefined;
        };

        it('the send button keeps focus while it sends, says so, and sends once', async () => {
            const { calls, release } = held(emailRoute, (u) => u.endsWith('/email-otp/start'));
            render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
            fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'a@example.com' } });
            const form = document.querySelector<HTMLFormElement>('[data-oc-signin-email]')!;
            const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
            await act(async () => {
                fireEvent.click(button);
            });
            expect(button.disabled).toBe(false);
            expect(button.getAttribute('aria-disabled')).toBe('true');
            expect(form.querySelector('[role="status"]')?.textContent).toBe('Sending…');
            await act(async () => {
                fireEvent.click(button);
            });
            expect(calls.filter((u) => u.endsWith('/email-otp/start'))).toHaveLength(1);
            await act(async () => release());
            expect(screen.getByLabelText('One-time code')).toBeTruthy();
        });

        it('a refused email is its field\'s description', async () => {
            stubFetch(emailRoute);
            render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
            const field = screen.getByRole('textbox', { name: 'Email' });
            fireEvent.change(field, { target: { value: 'a@b' } });
            await act(async () => {
                fireEvent.click(screen.getByRole('button', { name: /Send one-time code/ }));
            });
            expect(described(field)).toBe(screen.getByRole('alert').textContent);
        });

        it('a malformed email is refused in the form\'s own words, not the browser\'s bubble', async () => {
            stubFetch(emailRoute);
            render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
            const field = screen.getByRole('textbox', { name: 'Email' });
            fireEvent.change(field, { target: { value: 'notanemail' } });
            const form = document.querySelector<HTMLFormElement>('[data-oc-signin-email]')!;
            await act(async () => form.requestSubmit());
            expect(screen.getByRole('alert').textContent).toMatch(/email/i);
            expect(described(field)).toBe(screen.getByRole('alert').textContent);
        });

        it('"Use a different email" puts focus in the email field', async () => {
            stubFetch(emailRoute);
            render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
            fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'a@example.com' } });
            await act(async () => {
                fireEvent.click(screen.getByRole('button', { name: /Send one-time code/ }));
            });
            await act(async () => {
                fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
            });
            expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Email' }));
        });
    });
});

describe('OcSignIn · a refusal leaves the pressed button where it was', () => {
    // The line is said under the button: nothing appears above it, so it cannot move.
    const route: Route = (url) => {
        if (url.endsWith('/api/auth/providers')) return { body: { providers: [] } };
        if (url.includes('/api/challenge')) return { body: { message: 'sign this', nonce: 'n1' } };
        if (url.endsWith('/api/auth/signin')) return { status: 401, body: { ok: false, reason: 'sig_invalid' } };
        if (url.endsWith('/email-otp/start')) return { body: { ok: true, token: 't1' } };
        if (url.endsWith('/email-otp/verify')) return { status: 401, body: { ok: false, reason: 'wrong_code' } };
        return undefined;
    };

    /** The elements laid out before the form's submit button. */
    const before = (form: Element, button: Element) =>
        [...form.querySelectorAll('*')].filter(
            (el) => !el.contains(button) && el.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING
        ).length;

    async function refuse(formSelector: string, press: (button: HTMLButtonElement) => Promise<void>) {
        const form = document.querySelector(formSelector)!;
        const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
        const n = before(form, button);
        await press(button);
        const alert = screen.getByRole('alert');
        expect(alert.textContent).not.toBe('');
        expect(button.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(before(form, button)).toBe(n);
    }

    it('email: a malformed address', async () => {
        stubFetch(route);
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'not-an-email' } });
        await refuse('[data-oc-signin-email]', async (b) => {
            await act(async () => fireEvent.click(b));
        });
    });

    it('email: a wrong code', async () => {
        stubFetch(route);
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'a@example.com' } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Send one-time code/ }));
        });
        fireEvent.change(screen.getByLabelText('One-time code'), { target: { value: '123456' } });
        await refuse('[data-oc-signin-email-verify]', async (b) => {
            await act(async () => fireEvent.click(b));
        });
    });

    it('wallet: an address that is not one', async () => {
        stubFetch(route);
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.click(screen.getByRole('tab', { name: 'Bitcoin wallet' }));
        await act(async () => {});
        fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: 'bc1qnotanaddress' } });
        await refuse('[data-oc-signin-wallet]', async (b) => {
            await act(async () => fireEvent.click(b));
        });
    });

    it('wallet: a pasted signature the host refuses', async () => {
        stubFetch(route);
        render(<OcSignIn audience="https://ochk.io" linkPrompt={false} />);
        fireEvent.click(screen.getByRole('tab', { name: 'Bitcoin wallet' }));
        await act(async () => {});
        fireEvent.change(screen.getByLabelText('Bitcoin address'), { target: { value: ADDR } });
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name: /Get the message to sign/ }));
        });
        fireEvent.change(screen.getByLabelText('Signature'), { target: { value: 'AkcwRAIgXk3o9vTq0b1c2d3e4f5g6h7i8j9k' } });
        await refuse('[data-oc-signin-wallet-manual]', async (b) => {
            await act(async () => fireEvent.click(b));
        });
    });
});
