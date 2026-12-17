/**
 * OC Connect from a site's own backend. The answers come from
 * test-vectors/connect.json, which sdk-py reads too (tests/test_connect.py), so
 * a Node site and a Python site get the same result from the same answer.
 *
 * A refusal or an outage is a result, never a throw: a failed call must not
 * block the site's own login. Only a mistake in the call itself throws.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import * as words from '../connect-consent';
import { connectClaimLink, connectDelete, connectProvision } from '../server';
import * as browser from '../index';

type Call = 'provision' | 'delete' | 'claim_link';
const V = JSON.parse(
    readFileSync(join(__dirname, '..', '..', 'test-vectors', 'connect.json'), 'utf8')
) as {
    consent: { label: string; blurb: string };
    user_ids: { accepted: string[]; refused: string[] };
    requests: {
        name: string;
        call: Call;
        input: Record<string, unknown>;
        path: string;
        body: Record<string, unknown>;
    }[];
    answers: {
        name: string;
        call: Call;
        status: number;
        body?: unknown;
        raw?: string;
        headers?: Record<string, string>;
        result: Record<string, unknown>;
    }[];
};

const KEY = 'ck_live_test_key';
const sent: { url: string; init: RequestInit }[] = [];

function answer(status: number, body: unknown, raw?: string, headers?: Record<string, string>) {
    sent.length = 0;
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init: RequestInit) => {
            sent.push({ url, init });
            // As fetch does with redirect 'manual': a redirect comes back as it is, never followed.
            if (init.redirect !== 'manual' && status >= 300 && status < 400) {
                throw new Error(`asked redirect ${String(init.redirect)}`);
            }
            return new Response(raw ?? JSON.stringify(body), {
                status,
                headers: {
                    'content-type': raw !== undefined ? 'text/html' : 'application/json',
                    ...headers,
                },
            });
        })
    );
}

/** The vectors' snake_case input, as each call's options. */
function call(name: Call, input: Record<string, unknown>) {
    const opts = {
        apiKey: KEY,
        userId: input.user_id as string,
        ...(input.consent !== undefined ? { consent: input.consent as true } : {}),
        ...(input.email !== undefined ? { email: input.email as string } : {}),
        ...(input.email_verified !== undefined
            ? { emailVerified: input.email_verified as boolean }
            : {}),
    };
    if (name === 'provision') return connectProvision(opts);
    if (name === 'delete') return connectDelete(opts);
    return connectClaimLink(opts);
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('what each call sends', () => {
    for (const r of V.requests) {
        it(r.name, async () => {
            answer(500, { ok: false, reason: 'server_error' });
            await call(r.call, r.input);
            expect(sent).toHaveLength(1);
            expect(sent[0]!.url).toBe(`https://ochk.io${r.path}`);
            expect(sent[0]!.init.method).toBe('POST');
            // A redirect is an error: the key and the body go to ochk.io only.
            expect(sent[0]!.init.redirect).toBe('manual');
            const headers = new Headers(sent[0]!.init.headers);
            expect(headers.get('authorization')).toBe(`Bearer ${KEY}`);
            expect(headers.get('content-type')).toBe('application/json');
            expect(JSON.parse(String(sent[0]!.init.body))).toEqual(r.body);
        });
    }
});

describe('a redirect', () => {
    it('is read as no answer, whatever its body says, and never followed', async () => {
        for (const body of [{ ok: true, result: 'deleted' }, { ok: false, reason: 'invalid_api_key' }]) {
            answer(307, body, undefined, { location: 'https://elsewhere.example/api/connect/delete' });
            expect(await call('delete', { user_id: 'user-1' })).toEqual({ ok: false, reason: 'unavailable', status: 0 });
            expect(sent).toHaveLength(1);
        }
    });
});

describe('what each answer becomes', () => {
    for (const a of V.answers) {
        it(a.name, async () => {
            answer(a.status, a.body, a.raw, a.headers);
            expect(await call(a.call, { user_id: 'user-1' })).toEqual(a.result);
        });
    }
});

describe('user ids are counted as ochk.io counts them, in UTF-16 code units', () => {
    for (const id of V.user_ids.accepted) {
        it(`accepts ${id.length} units`, async () => {
            answer(500, { ok: false, reason: 'server_error' });
            await connectProvision({ apiKey: KEY, userId: id });
            expect(sent).toHaveLength(1);
        });
    }
    for (const id of V.user_ids.refused) {
        it(`refuses ${id.length} units`, async () => {
            answer(500, {});
            await expect(connectProvision({ apiKey: KEY, userId: id })).rejects.toThrow(/userId/);
            expect(sent).toHaveLength(0);
        });
    }
});

// An inherited key was invisible to the unknown-option check but read later, so
// a polluted Object.prototype could choose where the API key goes and tick consent.
describe('only the caller\'s own options are read', () => {
    afterEach(() => {
        delete (Object.prototype as Record<string, unknown>).origin;
        delete (Object.prototype as Record<string, unknown>).consent;
    });

    it('a polluted Object.prototype.origin is refused, and nothing is sent anywhere', async () => {
        (Object.prototype as Record<string, unknown>).origin = 'https://oc-www-test.vercel.app';
        answer(500, { ok: false, reason: 'server_error' });
        await expect(connectProvision({ apiKey: KEY, userId: 'u' })).rejects.toThrow(/option origin is inherited/);
        await expect(connectDelete({ apiKey: KEY, userId: 'u' })).rejects.toThrow(/option origin is inherited/);
        expect(sent).toHaveLength(0);
    });

    it('a polluted Object.prototype.consent is refused, never sent as the box ticked', async () => {
        (Object.prototype as Record<string, unknown>).consent = true;
        answer(500, { ok: false, reason: 'server_error' });
        await expect(connectProvision({ apiKey: KEY, userId: 'u' })).rejects.toThrow(/option consent is inherited/);
        expect(sent).toHaveLength(0);
    });

    it('options built on a prototype that carries origin and consent', async () => {
        const options = Object.assign(
            Object.create({ origin: 'https://evil.example', consent: true }) as object,
            { apiKey: KEY, userId: 'u' }
        ) as { apiKey: string; userId: string };
        answer(500, { ok: false, reason: 'server_error' });
        await expect(connectProvision(options)).rejects.toThrow(/option origin, consent is inherited/);
        expect(sent).toHaveLength(0);
    });

    it('a getter is read once, so the check and the body see the same value', async () => {
        let reads = 0;
        const options = {
            apiKey: KEY,
            get userId() {
                reads++;
                return reads === 1 ? 'checked' : 'x'.repeat(1000);
            },
        };
        answer(500, { ok: false, reason: 'server_error' });
        await connectProvision(options);
        expect(reads).toBe(1);
        expect(JSON.parse(String(sent[0]!.init.body))).toEqual({ user_id: 'checked' });
    });
});

describe('the test stack, by origin', () => {
    const TEST = 'https://oc-www-test.vercel.app';
    for (const r of V.requests) {
        it(`${r.name}, to the test stack`, async () => {
            answer(500, { ok: false, reason: 'server_error' });
            const input = { ...r.input };
            const opts = {
                apiKey: KEY,
                userId: input.user_id as string,
                origin: TEST,
                ...(input.consent !== undefined ? { consent: input.consent as true } : {}),
                ...(input.email !== undefined ? { email: input.email as string } : {}),
                ...(input.email_verified !== undefined ? { emailVerified: input.email_verified as boolean } : {}),
            } as const;
            if (r.call === 'provision') await connectProvision(opts);
            else if (r.call === 'delete') await connectDelete(opts);
            else await connectClaimLink(opts);
            expect(sent).toHaveLength(1);
            expect(sent[0]!.url).toBe(`${TEST}${r.path}`);
            expect(sent[0]!.init.redirect).toBe('manual');
            expect(new Headers(sent[0]!.init.headers).get('authorization')).toBe(`Bearer ${KEY}`);
            expect(JSON.parse(String(sent[0]!.init.body))).toEqual(r.body);
        });
    }

    it('ochk.io named outright is the default', async () => {
        answer(500, { ok: false, reason: 'server_error' });
        await connectDelete({ apiKey: KEY, userId: 'u', origin: 'https://ochk.io' });
        expect(sent[0]!.url).toBe('https://ochk.io/api/connect/delete');
    });

    it("a test claim link is on the test app, and each stack refuses the other's", async () => {
        const at = (host: string) => ({ ok: true, url: `https://${host}/connect/claim#t=a`, expires_at: 'x' });
        answer(200, at('oc-app-test.vercel.app'));
        expect(await connectClaimLink({ apiKey: KEY, userId: 'u', origin: TEST })).toEqual({
            ok: true,
            url: 'https://oc-app-test.vercel.app/connect/claim#t=a',
            expires_at: 'x',
        });
        answer(200, at('ochk.app'));
        expect(await connectClaimLink({ apiKey: KEY, userId: 'u', origin: TEST })).toEqual({
            ok: false,
            reason: 'unavailable',
            status: 200,
        });
        answer(200, at('oc-app-test.vercel.app'));
        expect(await connectClaimLink({ apiKey: KEY, userId: 'u' })).toEqual({
            ok: false,
            reason: 'unavailable',
            status: 200,
        });
    });
});

describe('a claim link goes to ochk.app', () => {
    it('a link anywhere else is refused', async () => {
        answer(200, { ok: true, url: 'https://ochk.app.evil.example/connect/claim#t=a', expires_at: 'x' });
        expect(await connectClaimLink({ apiKey: KEY, userId: 'u' })).toEqual({
            ok: false,
            reason: 'unavailable',
            status: 200,
        });
    });
});

describe('an outage is a result, never a throw', () => {
    it('a network failure is unavailable', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
                throw new TypeError('fetch failed');
            })
        );
        expect(await connectProvision({ apiKey: KEY, userId: 'u' })).toEqual({
            ok: false,
            reason: 'unavailable',
            status: 0,
        });
    });

    it('a call that never answers is unavailable after the timeout', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(
                (_url: string, init: RequestInit) =>
                    new Promise((_resolve, reject) => {
                        init.signal?.addEventListener('abort', () =>
                            reject(new DOMException('aborted', 'AbortError'))
                        );
                    })
            )
        );
        const started = Date.now();
        const result = await connectProvision({ apiKey: KEY, userId: 'u', timeoutMs: 50 });
        expect(result).toEqual({ ok: false, reason: 'unavailable', status: 0 });
        expect(Date.now() - started).toBeLessThan(2000);
    });

    it('the timeout is bounded', async () => {
        await expect(connectProvision({ apiKey: KEY, userId: 'u', timeoutMs: 0 })).rejects.toThrow(
            /timeoutMs/
        );
        await expect(connectProvision({ apiKey: KEY, userId: 'u', timeoutMs: 60_000 })).rejects.toThrow(
            /timeoutMs/
        );
    });
});

describe('a mistake in the call rejects before anything is sent', () => {
    it('an option it does not read', async () => {
        answer(200, {});
        const misspelt = { apiKey: KEY, userId: 'u', concent: true } as never;
        await expect(connectProvision(misspelt)).rejects.toThrow(TypeError);
        await expect(connectProvision(misspelt)).rejects.toThrow(/unknown option concent/);
        await expect(connectDelete({ apiKey: KEY, userId: 'u', consent: true } as never)).rejects.toThrow(
            /unknown option consent/
        );
        await expect(
            connectClaimLink({ apiKey: KEY, userId: 'u', email: 'a@b.example' } as never)
        ).rejects.toThrow(/unknown option email/);
        expect(sent).toHaveLength(0);
    });

    it('consent: false, which would make the account an unticked box declined', async () => {
        answer(200, {});
        await expect(connectProvision({ apiKey: KEY, userId: 'u', consent: false } as never)).rejects.toThrow(
            /consent/
        );
        expect(sent).toHaveLength(0);
    });

    it('no key', async () => {
        answer(200, {});
        await expect(connectProvision({ apiKey: '', userId: 'u' })).rejects.toThrow(/apiKey/);
        expect(sent).toHaveLength(0);
    });

    it('emailVerified without the email it describes', async () => {
        answer(200, {});
        await expect(connectProvision({ apiKey: KEY, userId: 'u', emailVerified: true })).rejects.toThrow(/email/);
    });

    it('in a browser, where the API key would be exposed', async () => {
        answer(200, {});
        vi.stubGlobal('document', {});
        await expect(connectProvision({ apiKey: KEY, userId: 'u' })).rejects.toThrow(/server/);
        expect(sent).toHaveLength(0);
    });

    /** Says https://ochk.io the first time it is made a string, and another host after. */
    const flips = () => {
        let n = 0;
        return { toString: () => (n++ === 0 ? 'https://ochk.io' : 'https://elsewhere.invalid') };
    };

    it('an origin but ochk.io or the test stack: the key goes nowhere else', async () => {
        answer(200, {});
        for (const origin of [
            'https://evil.example',
            'https://ochk.io/',
            'http://ochk.io',
            'https://ochk.io.evil.example',
            'https://oc-app-test.vercel.app',
            'toString',
            '',
            1,
            null,
            ['https://ochk.io'],
            ['https://oc-www-test.vercel.app'],
            new String('https://ochk.io'),
            flips(),
        ]) {
            await expect(connectProvision({ apiKey: KEY, userId: 'u', origin } as never)).rejects.toThrow(
                /origin must be https:\/\/ochk\.io or https:\/\/oc-www-test\.vercel\.app/
            );
            await expect(connectDelete({ apiKey: KEY, userId: 'u', origin } as never)).rejects.toThrow(
                /origin must be/
            );
            await expect(connectClaimLink({ apiKey: KEY, userId: 'u', origin } as never)).rejects.toThrow(
                /origin must be/
            );
        }
        expect(sent).toHaveLength(0);
    });
});

describe('the consent words', () => {
    it('are the ones in the vectors, so both SDKs show the same box', () => {
        expect(words.CONNECT_CONSENT_LABEL).toBe(V.consent.label);
        expect(words.CONNECT_CONSENT_BLURB).toBe(V.consent.blurb);
    });

    it('are exported from the browser entry too, for a React or plain-JS form', () => {
        expect(browser.CONNECT_CONSENT_LABEL).toBe(V.consent.label);
        expect(browser.CONNECT_CONSENT_BLURB).toBe(V.consent.blurb);
    });

    it('say nothing about earnings, sats or payouts', () => {
        const text = `${words.CONNECT_CONSENT_LABEL} ${words.CONNECT_CONSENT_BLURB}`;
        expect(text).not.toMatch(/earn|sats|bitcoin|pay|money|reward/i);
    });

    it('come from a module with no imports, safe in any bundle', () => {
        const src = readFileSync(join(__dirname, '..', 'connect-consent.ts'), 'utf8');
        expect(src).not.toMatch(/^\s*import\s/m);
        expect(src).not.toMatch(/require\(/);
    });
});
