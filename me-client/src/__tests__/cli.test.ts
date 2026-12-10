// @vitest-environment node
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    CLI_CLIENT_ID,
    CLI_SCOPE_WORDS,
    CLI_SCOPES,
    CliAuthError,
    cliLoginScopes,
    cliScopeWords,
    cliSession,
    cliShortCode,
    type CommandRunner,
    DEFAULT_API,
    newPkce,
    pkceChallenge,
    REPROOF_REQUIRED,
} from '../cli';

import { fakeIssuer, type FakeIssuer } from './cli-fake-issuer';

let issuer: FakeIssuer;
let dir: string;
const printed: string[] = [];
const print = (line: string) => void printed.push(line);

beforeEach(async () => {
    issuer = await fakeIssuer();
    dir = await fs.mkdtemp(join(tmpdir(), 'oc-cli-test-'));
    printed.length = 0;
});
afterEach(async () => {
    await issuer.close();
    await fs.rm(dir, { recursive: true, force: true });
});

const session = (o: Parameters<typeof cliSession>[0] = {}) =>
    cliSession({ issuer: issuer.origin, api: issuer.origin, configDir: dir, store: 'file', ...o });

const signIn = (s = session(), o: Partial<Parameters<ReturnType<typeof cliSession>['signIn']>[0]> = {}) =>
    s.signIn({ scopes: ['projects:read', 'account:read'], label: 'test on box', print, openBrowser: (u) => issuer.browser(u), ...o });

/** Every token the fake issued, so a test can check none leaked into text. */
const issuedTokens = () => {
    const out: string[] = [];
    for (const g of issuer.grants.values()) out.push(...g.access);
    for (const b of issuer.tokenBodies) if (b.refresh_token) out.push(b.refresh_token);
    for (const b of issuer.logoutBodies) if (b.refresh_token) out.push(b.refresh_token);
    return out;
};

const refusal = async (p: Promise<unknown>) => {
    try {
        await p;
    } catch (e) {
        if (e instanceof CliAuthError) return e;
        throw e;
    }
    throw new Error('expected a refusal');
};

describe('PKCE and the short code', () => {
    it('makes the S256 challenge of RFC 7636 appendix B', () => {
        expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
            'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'
        );
    });

    it('makes a fresh 43-character verifier each time, with its challenge', () => {
        const a = newPkce();
        const b = newPkce();
        expect(a.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(a.challenge).toBe(pkceChallenge(a.verifier));
        expect(a.verifier).not.toBe(b.verifier);
    });

    it("shows the code ochk.io's approval page shows (vectors from ochk.io's own function)", () => {
        expect(cliShortCode('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')).toBe('46FS-9VXW');
        expect(cliShortCode('A'.repeat(43))).toBe('GCZR-TAYH');
        expect(cliShortCode('_'.repeat(43))).toBe('EA84-CNAZ');
    });
});

describe('scopes', () => {
    it('names each scope in the words every tool prints, and asks to write only when told', () => {
        expect(CLI_SCOPE_WORDS).toEqual({
            'projects:read': 'read your projects and their recent events',
            'projects:write': 'create test projects and change them',
            'account:read': 'read your balance and your notifications',
        });
        expect(Object.keys(CLI_SCOPE_WORDS)).toEqual([...CLI_SCOPES]);
        expect(Object.isFrozen(CLI_SCOPE_WORDS)).toBe(true);
        expect(cliScopeWords(['projects:read', 'account:read'])).toBe(
            'read your projects and their recent events, read your balance and your notifications'
        );
        expect(cliLoginScopes(false)).toEqual(['projects:read', 'account:read']);
        expect(cliLoginScopes(true)).toEqual(['projects:read', 'projects:write', 'account:read']);
    });
});

describe('signIn', () => {
    it('asks ochk.io for exactly this sign-in, prints its code first, and keeps the tokens in a file only you can read', async () => {
        const st = await signIn();
        const q = issuer.authorizeQueries[0]!;
        expect(q.get('client_id')).toBe(CLI_CLIENT_ID);
        expect(q.get('code_challenge_method')).toBe('S256');
        expect(q.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(q.get('scope')).toBe('projects:read account:read');
        expect(q.get('label')).toBe('test on box');
        expect(q.get('state')).toMatch(/^[A-Za-z0-9._~-]{16,256}$/);
        const redirect = q.get('redirect_uri')!;
        expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
        expect(new URL(redirect).href).toBe(redirect);
        expect(printed[0]).toBe(`Your code: ${cliShortCode(q.get('code_challenge')!)}`);

        const ex = issuer.tokenBodies[0]!;
        expect(ex.grant_type).toBe('authorization_code');
        expect(ex.client_id).toBe(CLI_CLIENT_ID);
        expect(pkceChallenge(ex.code_verifier!)).toBe(q.get('code_challenge'));
        expect(ex.redirect_uri).toBe(redirect);

        expect(st).toMatchObject({ signedIn: true, scopes: ['projects:read', 'account:read'], label: 'test on box', storedIn: 'file' });
        expect(st.warning).toMatch(/No keychain/);
        const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json'));
        expect(files).toHaveLength(1);
        if (process.platform !== 'win32') {
            expect((await fs.stat(join(dir, files[0]!))).mode & 0o777).toBe(0o600);
            expect((await fs.stat(dir)).mode & 0o777).toBe(0o700);
        }
        for (const t of issuedTokens()) for (const line of printed) expect(line).not.toContain(t);

        // The listener took its one redirect and closed.
        await expect(fetch(`${redirect}?state=x&code=${'a'.repeat(43)}`)).rejects.toThrow();
    });

    it('refuses a redirect with another state or on another path, and keeps waiting for its own', async () => {
        const answers: number[] = [];
        await signIn(session(), {
            openBrowser: async (u) => {
                const q = new URL(u).searchParams;
                const redirect = q.get('redirect_uri')!;
                answers.push((await fetch(`${redirect}?state=${'z'.repeat(32)}&code=${'a'.repeat(43)}`)).status);
                answers.push((await fetch(`${redirect.replace('/callback', '/other')}?state=${q.get('state')}&code=${'a'.repeat(43)}`)).status);
                answers.push((await fetch(`${redirect}?state=${q.get('state')}&code=short`)).status);
                await issuer.browser(u);
            },
        });
        expect(answers).toEqual([400, 404, 400]);
        // Only the real code was exchanged.
        expect(issuer.tokenBodies).toHaveLength(1);
    });

    it('stops when the person cancels on ochk.io, and keeps nothing', async () => {
        issuer.approve = 'deny';
        const e = await refusal(signIn());
        expect(e.reason).toBe('cancelled');
        expect(issuer.tokenBodies).toHaveLength(0);
        expect((await session().status()).signedIn).toBe(false);
    });

    it('gives up after its time and closes the listener', async () => {
        let redirect = '';
        const e = await refusal(
            signIn(session(), { timeoutMs: 150, openBrowser: (u) => void (redirect = new URL(u).searchParams.get('redirect_uri')!) })
        );
        expect(e.reason).toBe('timed_out');
        await expect(fetch(`${redirect}?state=x`)).rejects.toThrow();
    });

    it.each([
        [{ status: 409, body: { ok: false, reason: 'cli_grant_limit' } }, 'grant_limit'],
        [{ status: 404, body: { ok: false, reason: 'not_found' } }, 'not_on'],
        [{ status: 401, body: { ok: false, reason: 'invalid_grant' } }, 'expired'],
        [{ status: 503, body: { ok: false, reason: 'cli_signin_unconfigured' } }, 'unavailable'],
        [{ status: 200, body: { ok: true, access_token: 'not a token' } }, 'bad_answer'],
    ])('names the refusal %j as %s, and keeps nothing', async (answer, reason) => {
        issuer.exchangeAnswer = answer;
        expect((await refusal(signIn())).reason).toBe(reason);
        expect((await session().status()).signedIn).toBe(false);
    });

    it('sends a full account to ochk.app and names no count, which is ochk.io’s to set', async () => {
        issuer.exchangeAnswer = { status: 409, body: { ok: false, reason: 'cli_grant_limit' } };
        const e = await refusal(signIn());
        expect(e.message).toContain('ochk.app');
        expect(e.message).not.toMatch(/\d|\b(two|three|four|five|six|seven|eight|nine|ten|twenty)\b/i);
    });

    const good = () => ({
        ok: true,
        access_token: 'aaaa.bbbb.cccc',
        refresh_token: `ocr1.00000000-0000-4000-8000-000000000000.0.${'r'.repeat(43)}`,
        token_type: 'Bearer',
        expires_in: 300,
        scope: 'projects:read',
    });
    it.each([
        ['an unknown scope', { scope: 'projects:read admin' }],
        ['no scope', { scope: '' }],
        ['a life of zero', { expires_in: 0 }],
        ['a life over an hour', { expires_in: 3601 }],
        ['a fractional life', { expires_in: 1.5 }],
        ['a malformed refresh token', { refresh_token: 'ocr1.x.0.y' }],
        ['an access token that is not a JWT', { access_token: 'opaque' }],
    ])('keeps nothing from an answer with %s', async (_name, change) => {
        issuer.exchangeAnswer = { status: 200, body: { ...good(), ...change } };
        expect((await refusal(signIn())).reason).toBe('bad_answer');
        expect((await session().status()).signedIn).toBe(false);
    });

    it('keeps a well-formed answer', async () => {
        issuer.exchangeAnswer = { status: 200, body: good() };
        expect((await signIn()).scopes).toEqual(['projects:read']);
    });

    it('reads Retry-After when a 429 names no time', async () => {
        issuer.exchangeAnswer = { status: 429, body: { ok: false }, headers: { 'Retry-After': '120' } };
        const before = Date.now();
        const e = await refusal(signIn());
        expect(e.reason).toBe('rate_limited');
        const at = Date.parse(e.retryAt!);
        expect(at).toBeGreaterThanOrEqual(before + 119_000);
        expect(at).toBeLessThanOrEqual(Date.now() + 121_000);
    });

    it('says when to try again after a 429', async () => {
        issuer.exchangeAnswer = { status: 429, body: { ok: false, reason: 'rate_limited', retry_at: '2030-01-01T00:00:00Z' } };
        const e = await refusal(signIn());
        expect(e.reason).toBe('rate_limited');
        expect(e.retryAt).toBe('2030-01-01T00:00:00Z');
    });

    it('ends the sign-in it replaces', async () => {
        await signIn();
        const first = [...issuer.grants.values()][0]!;
        await signIn();
        expect(first.ended).toBe('logout');
        expect([...issuer.grants.values()].filter((g) => !g.ended)).toHaveLength(1);
    });

    it('keeps the sign-in it would replace when the new one cannot be kept', async () => {
        await signIn();
        const first = [...issuer.grants.values()][0]!;
        const spy = vi.spyOn(fs, 'rename').mockRejectedValueOnce(Object.assign(new Error('no space'), { code: 'ENOSPC' }));
        try {
            await expect(signIn()).rejects.toThrow('no space');
        } finally {
            spy.mockRestore();
        }
        const second = [...issuer.grants.values()][1]!;
        expect(second.ended).toBe('logout');
        expect(first.ended).toBeNull();
        expect((await session().status()).signedIn).toBe(true);
        await session().accessToken();
    });
});

describe('refresh', () => {
    it('refreshes once for many callers in one process', async () => {
        issuer.firstExpiresIn = 30;
        const s = session();
        await signIn(s);
        const tokens = await Promise.all([1, 2, 3, 4, 5].map(() => s.accessToken()));
        expect(issuer.refreshes).toBe(1);
        expect(new Set(tokens).size).toBe(1);
    });

    it('two processes refreshing at once leave the grant alive: the second reads what the first wrote', async () => {
        issuer.firstExpiresIn = 30;
        await signIn();
        // Two sessions on one store stand for two processes: no shared memory, only the lock and the file.
        const [a, b] = await Promise.all([session().accessToken(), session().accessToken()]);
        expect(issuer.refreshes).toBe(1);
        expect(a).toBe(b);
        expect([...issuer.grants.values()][0]!.ended).toBeNull();
    });

    it('does not refresh a token with more than a minute left', async () => {
        const s = session();
        await signIn(s);
        await s.accessToken();
        expect(issuer.refreshes).toBe(0);
    });

    it('a refresh token used elsewhere ends the sign-in here, in words that do not blame the person', async () => {
        issuer.firstExpiresIn = 30;
        const s = session();
        await signIn(s);
        [...issuer.grants.values()][0]!.counter++;
        const e = await refusal(s.accessToken());
        expect(e.reason).toBe('sign_in_again');
        expect(e.message).toBe('Sign in again: a refresh answer was lost, or the token was used elsewhere.');
        expect((await s.status()).signedIn).toBe(false);
        for (const t of issuedTokens()) expect(e.message).not.toContain(t);
    });

    it('a grant ended at ochk.io clears the sign-in here', async () => {
        issuer.firstExpiresIn = 30;
        const s = session();
        await signIn(s);
        [...issuer.grants.values()][0]!.ended = 'revoked';
        expect((await refusal(s.accessToken())).reason).toBe('sign_in_again');
        expect((await s.status()).signedIn).toBe(false);
    });

    it('keeps the sign-in when ochk.io cannot be reached', async () => {
        issuer.firstExpiresIn = 30;
        const s = session();
        await signIn(s);
        await issuer.close();
        expect((await refusal(s.accessToken())).reason).toBe('unavailable');
        expect((await s.status()).signedIn).toBe(true);
    });
});

describe('fetch', () => {
    it('calls only paths under /api/ on the API', async () => {
        const s = session();
        await signIn(s);
        for (const p of ['https://elsewhere.example/api/me', '//elsewhere.example/api/me', '/other', 'api/me']) {
            expect((await refusal(s.fetch(p))).reason).toBe('bad_option');
        }
        expect(issuer.apiCalls).toHaveLength(0);
    });

    it('sends the access token, and after a 401 refreshes once and tries again', async () => {
        const s = session();
        await signIn(s);
        const first = await s.accessToken();
        issuer.refuseOnce.add(first);
        const res = await s.fetch('/api/me/projects');
        expect(res.status).toBe(200);
        expect(issuer.refreshes).toBe(1);
        expect(issuer.apiCalls.map((c) => c.auth)).toEqual([`Bearer ${first}`, `Bearer ${await s.accessToken()}`]);
    });

    it('returns a 401 only ochk.app can satisfy without renewing', async () => {
        const s = session();
        await signIn(s);
        issuer.reproof.add('/api/me/projects/p1/domain');
        const res = await s.fetch('/api/me/projects/p1/domain', { method: 'POST', body: '{}' });
        expect(res.status).toBe(401);
        expect(((await res.json()) as { reason: string }).reason).toBe(REPROOF_REQUIRED);
        expect(issuer.refreshes).toBe(0);
        expect(issuer.apiCalls).toHaveLength(1);
        expect((await s.status()).signedIn).toBe(true);
    });
});

describe('the API a sign-in was made for', () => {
    const keptFile = async () => join(dir, (await fs.readdir(dir)).find((f) => f.endsWith('.json'))!);

    it('is kept with the sign-in, and a session for another API is refused before anything is sent', async () => {
        issuer.firstExpiresIn = 30;
        await signIn();
        expect(JSON.parse(await fs.readFile(await keptFile(), 'utf8')).api).toBe(issuer.origin);
        const other = session({ api: 'http://127.0.0.1:9' });
        for (const call of [() => other.fetch('/api/me/projects'), () => other.accessToken()]) {
            const e = await refusal(call());
            expect(e.reason).toBe('sign_in_again');
            expect(e.message).toBe(
                `The sign-in kept here was made for ${issuer.origin}, not http://127.0.0.1:9, so it was not sent. Sign in again for http://127.0.0.1:9 to use it.`
            );
        }
        expect(issuer.refreshes).toBe(0);
        expect(issuer.apiCalls).toHaveLength(0);
        expect(await other.status()).toMatchObject({ signedIn: true, api: 'http://127.0.0.1:9', madeFor: issuer.origin });
        expect((await session().status()).madeFor).toBe(issuer.origin);
        expect((await session().fetch('/api/me/projects')).status).toBe(200);
    });

    it('a renewal reads the kept sign-in again and sends none made for another API', async () => {
        await signIn();
        const path = await keptFile();
        const mine = await fs.readFile(path, 'utf8');
        const first = (JSON.parse(mine) as { access_token: string }).access_token;
        // Another process signs in for another API while this one has a call out.
        await signIn(session({ api: 'http://127.0.0.1:9' }));
        const theirs = await fs.readFile(path, 'utf8');
        const second = (JSON.parse(theirs) as { access_token: string }).access_token;
        await fs.writeFile(path, mine);
        issuer.refuseOnce.add(first);
        let swapped = false;
        const s = session({
            fetch: async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
                if (!swapped && String(input).endsWith('/api/me/projects')) {
                    swapped = true;
                    await fs.writeFile(path, theirs);
                }
                return fetch(input, init);
            },
        });
        const e = await refusal(s.fetch('/api/me/projects'));
        expect(e.reason).toBe('sign_in_again');
        expect(e.message).toBe(
            `The sign-in kept here was made for http://127.0.0.1:9, not ${issuer.origin}, so it was not sent. Sign in again for ${issuer.origin} to use it.`
        );
        expect(issuer.apiCalls.map((c) => c.auth)).toEqual([`Bearer ${first}`]);
        expect(await fs.readFile(path, 'utf8')).toBe(theirs);
        expect(second).not.toBe(first);
    });

    it("reads a sign-in kept without one as the default API's, and one it cannot read as no sign-in", async () => {
        await signIn();
        const path = await keptFile();
        const kept = JSON.parse(await fs.readFile(path, 'utf8')) as Record<string, unknown>;
        delete kept.api;
        await fs.writeFile(path, JSON.stringify(kept));
        expect((await refusal(session().fetch('/api/me/projects'))).message).toContain(`made for ${DEFAULT_API}, not ${issuer.origin}`);
        expect(await session({ api: DEFAULT_API }).accessToken()).toBe(kept.access_token);
        expect((await session().status()).madeFor).toBe(DEFAULT_API);
        expect(issuer.apiCalls).toHaveLength(0);
        for (const api of [42, 'ftp://me.ochk.io', 'https://me.ochk.io/api']) {
            await fs.writeFile(path, JSON.stringify({ ...kept, api }));
            expect((await session({ api: DEFAULT_API }).status()).signedIn).toBe(false);
        }
    });
});

describe('signOut', () => {
    it('ends the grant at ochk.io and forgets it here', async () => {
        const s = session();
        await signIn(s);
        expect(await s.signOut()).toEqual({ revoked: true });
        expect(issuer.logoutBodies[0]).toMatchObject({ client_id: CLI_CLIENT_ID });
        expect([...issuer.grants.values()][0]!.ended).toBe('logout');
        expect((await s.status()).signedIn).toBe(false);
    });

    it('counts a grant ochk.io had already ended as signed out', async () => {
        const s = session();
        await signIn(s);
        issuer.grants.clear();
        expect(await s.signOut()).toEqual({ revoked: true });
        expect((await s.status()).signedIn).toBe(false);
    });

    it('forgets it here and says so when ochk.io cannot be told', async () => {
        const s = session();
        await signIn(s);
        await issuer.close();
        expect(await s.signOut()).toEqual({ revoked: false });
        expect((await s.status()).signedIn).toBe(false);
    });
});

describe('the loopback listener', () => {
    it('answers only GET /callback, with pages that load nothing, are never cached and send no referrer', async () => {
        let url = '';
        const done = signIn(session(), {
            openBrowser: async (u) => {
                url = u;
            },
        });
        await expect.poll(() => url).not.toBe('');
        const q = new URL(url).searchParams;
        const callback = `${q.get('redirect_uri')}?state=${q.get('state')}&code=${'A'.repeat(43)}`;
        const headers = (r: Response) => ({
            csp: r.headers.get('content-security-policy'),
            cache: r.headers.get('cache-control'),
            referrer: r.headers.get('referrer-policy'),
        });
        const page = { csp: "default-src 'none'", cache: 'no-store', referrer: 'no-referrer' };
        for (const method of ['POST', 'PUT', 'HEAD']) {
            const r = await fetch(callback, { method });
            expect(r.status).toBe(404);
            expect(headers(r)).toEqual(page);
        }
        const elsewhere = await fetch(callback.replace('/callback', '/other'));
        expect(elsewhere.status).toBe(404);
        const to = (await fetch(url, { redirect: 'manual' })).headers.get('location')!;
        const ok = await fetch(to);
        expect(ok.status).toBe(200);
        expect(headers(ok)).toEqual(page);
        expect((await done).signedIn).toBe(true);
    });
});

describe('redirects', () => {
    it('never follows one from the token endpoint', async () => {
        issuer.exchangeAnswer = { status: 302, body: {}, headers: { Location: '/api/me/projects' } };
        expect((await refusal(signIn())).reason).toBe('unavailable');
        expect(issuer.apiCalls).toHaveLength(0);
    });

    it('never follows one from the API, so the token goes nowhere it was not sent', async () => {
        const s = session();
        await signIn(s);
        issuer.redirects.set('/api/me/elsewhere', '/api/me/projects');
        await expect(s.fetch('/api/me/elsewhere')).rejects.toThrow();
        expect(issuer.apiCalls.map((c) => c.path)).toEqual(['/api/me/elsewhere']);
    });
});

describe('the file', () => {
    const jsonFiles = async () => (await fs.readdir(dir)).filter((f) => f.endsWith('.json'));

    it('makes a sign-in file others can read private again when it reads it', async () => {
        const s = session();
        await signIn(s);
        const file = join(dir, (await jsonFiles())[0]!);
        await fs.chmod(file, 0o644);
        expect((await s.status()).signedIn).toBe(true);
        expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
    });
});

describe('the lock', () => {
    const lockPath = async () => join(dir, (await fs.readdir(dir)).find((f) => f.endsWith('.json'))!.replace(/\.json$/, '.lock'));

    it("takes over a lock whose process is gone", async () => {
        issuer.firstExpiresIn = 30;
        const s = session();
        await signIn(s);
        await fs.writeFile(await lockPath(), `2147483646 ${Date.now()} dead`);
        await s.accessToken();
        expect(issuer.refreshes).toBe(1);
    });

    it('takes over a live holder that has kept the lock too long', async () => {
        issuer.firstExpiresIn = 30;
        const s = session({ lock: { waitMs: 2000, staleMs: 1000 } });
        await signIn(s);
        await fs.writeFile(await lockPath(), `${process.pid} ${Date.now() - 5000} alive`);
        await s.accessToken();
        expect(issuer.refreshes).toBe(1);
    });

    it('stamps the lock when it takes it, not when it starts waiting', async () => {
        issuer.firstExpiresIn = 30;
        const s = session();
        await signIn(s);
        const path = await lockPath();
        await fs.writeFile(path, `${process.pid} ${Date.now()} alive`);
        const waiting = Date.now();
        let freed = 0;
        setTimeout(() => {
            freed = Date.now();
            void fs.unlink(path);
        }, 1000);
        let stamp = 0;
        issuer.onRefresh = async () => {
            stamp = Number((await fs.readFile(path, 'utf8')).split(' ')[1]);
        };
        await s.accessToken();
        expect(freed).toBeGreaterThan(0);
        // A try stamps before it writes, so under load the winner can stamp well before the holder lets go.
        expect(stamp).toBeGreaterThan(waiting + 500);
    });

    it('leaves a lock that is no longer its own when it is done', async () => {
        issuer.firstExpiresIn = 30;
        const s = session();
        await signIn(s);
        const path = await lockPath();
        issuer.onRefresh = () => fs.writeFile(path, `${process.pid} ${Date.now()} other`);
        await s.accessToken();
        expect(await fs.readFile(path, 'utf8')).toMatch(/ other$/);
    });

    it("breaks a dead holder's lock only while it holds the break file", async () => {
        issuer.firstExpiresIn = 30;
        const s = session({ lock: { waitMs: 300 } });
        await signIn(s);
        const path = await lockPath();
        await fs.writeFile(path, `2147483646 ${Date.now()} dead`);
        await fs.writeFile(`${path}.break`, `${process.pid} ${Date.now()} breaking`);
        expect((await refusal(s.accessToken())).reason).toBe('busy');
        expect(await fs.readFile(path, 'utf8')).toMatch(/ dead$/);
        expect(issuer.refreshes).toBe(0);
    });

    it('re-reads the lock under the break file, so one taken meanwhile stays', async () => {
        issuer.firstExpiresIn = 30;
        const s = session({ lock: { waitMs: 300 } });
        await signIn(s);
        const path = await lockPath();
        await fs.writeFile(path, `2147483646 ${Date.now()} dead`);
        const real = fs.readFile.bind(fs) as (p: unknown, o?: unknown) => Promise<string | Buffer>;
        let swapped = false;
        // Another waiter takes the lock right after this one reads the dead holder's.
        const spy = vi.spyOn(fs, 'readFile').mockImplementation((async (p: unknown, o?: unknown) => {
            const out = await real(p, o);
            if (!swapped && p === path) {
                swapped = true;
                await fs.writeFile(path, `${process.pid} ${Date.now()} fresh`);
            }
            return out;
        }) as typeof fs.readFile);
        try {
            expect((await refusal(s.accessToken())).reason).toBe('busy');
        } finally {
            spy.mockRestore();
        }
        expect(swapped).toBe(true);
        expect(await fs.readFile(path, 'utf8')).toMatch(/ fresh$/);
        expect(issuer.refreshes).toBe(0);
    });

    it('clears a break file its process left behind, then takes the lock', async () => {
        issuer.firstExpiresIn = 30;
        const s = session();
        await signIn(s);
        const path = await lockPath();
        await fs.writeFile(path, `2147483646 ${Date.now()} dead`);
        await fs.writeFile(`${path}.break`, `2147483646 ${Date.now()} crashed`);
        await s.accessToken();
        expect(issuer.refreshes).toBe(1);
        expect((await fs.readdir(dir)).filter((f) => !f.endsWith('.json'))).toEqual([]);
    });

    it('clears a break file held too long by a process still alive, then takes the lock', async () => {
        issuer.firstExpiresIn = 30;
        const s = session();
        await signIn(s);
        const path = await lockPath();
        await fs.writeFile(path, `2147483646 ${Date.now()} dead`);
        await fs.writeFile(`${path}.break`, `${process.pid} ${Date.now() - 11_000} stuck`);
        await s.accessToken();
        expect(issuer.refreshes).toBe(1);
        expect((await fs.readdir(dir)).filter((f) => !f.endsWith('.json'))).toEqual([]);
    });

    it('waits for a live holder, then says another command is refreshing', async () => {
        issuer.firstExpiresIn = 30;
        const s = session({ lock: { waitMs: 200 } });
        await signIn(s);
        await fs.writeFile(await lockPath(), `${process.pid} ${Date.now()} alive`);
        expect((await refusal(s.accessToken())).reason).toBe('busy');
        expect(issuer.refreshes).toBe(0);
    });
});

describe('the keychain', () => {
    const realPlatform = process.platform;
    afterEach(() => Object.defineProperty(process, 'platform', { value: realPlatform }));

    /** A keychain in memory that records every command line. */
    function fakeKeychain(o: { lying?: boolean; noService?: boolean } = {}) {
        const kept = new Map<string, string>();
        const argv: string[][] = [];
        const run: CommandRunner = async (cmd, args, stdin) => {
            argv.push([cmd, ...args]);
            if (o.noService) return { code: 1, stdout: '', stderr: 'Cannot autolaunch D-Bus without X11' };
            if (cmd === 'security') {
                if (args[0] === '-i') {
                    const m = /add-generic-password -U -s (\S+) -a "([^"]+)" -w (\S+)\n/.exec(stdin ?? '');
                    if (m) kept.set(`${m[1]}|${m[2]}`, o.lying ? 'b3RoZXI' : m[3]!);
                    return { code: 0, stdout: '', stderr: '' };
                }
                const key = `${args[args.indexOf('-s') + 1]}|${args[args.indexOf('-a') + 1]}`;
                if (args[0] === 'find-generic-password') {
                    const v = kept.get(key);
                    return v ? { code: 0, stdout: `${v}\n`, stderr: '' } : { code: 44, stdout: '', stderr: '' };
                }
                if (args[0] === 'delete-generic-password') return { code: kept.delete(key) ? 0 : 44, stdout: '', stderr: '' };
            }
            if (cmd === 'secret-tool') {
                const key = `${args[args.indexOf('service') + 1]}|${args[args.indexOf('account') + 1]}`;
                if (args[0] === 'store') kept.set(key, o.lying ? 'b3RoZXI' : stdin!);
                if (args[0] === 'lookup') {
                    const v = kept.get(key);
                    return v ? { code: 0, stdout: v, stderr: '' } : { code: 1, stdout: '', stderr: '' };
                }
                if (args[0] === 'clear') kept.delete(key);
                return { code: 0, stdout: '', stderr: '' };
            }
            return { code: -1, stdout: '', stderr: 'not found' };
        };
        return { kept, argv, run };
    }

    it.each(['darwin', 'linux'])('on %s keeps the sign-in in the keychain, never on a command line, and no file', async (platform) => {
        Object.defineProperty(process, 'platform', { value: platform });
        const kc = fakeKeychain();
        const s = session({ store: 'auto', runCommand: kc.run });
        const st = await signIn(s);
        expect(st.storedIn).toBe('keychain');
        expect(st.warning).toBeUndefined();
        expect(kc.kept.size).toBe(1);
        expect((await fs.readdir(dir)).filter((f) => f.endsWith('.json'))).toHaveLength(0);
        expect((await s.status()).signedIn).toBe(true);
        const kept = [...kc.kept.values()][0]!;
        for (const args of kc.argv) {
            expect(args.join(' ')).not.toContain(kept);
            for (const t of issuedTokens()) expect(args.join(' ')).not.toContain(t);
        }
        await s.signOut();
        expect(kc.kept.size).toBe(0);
    });

    it('falls back to the file, with a warning, when the keychain does not give back what it was given', async () => {
        Object.defineProperty(process, 'platform', { value: 'darwin' });
        const st = await signIn(session({ store: 'auto', runCommand: fakeKeychain({ lying: true }).run }));
        expect(st.storedIn).toBe('file');
        expect(st.warning).toMatch(/No keychain/);
    });

    it('falls back to the file when there is no Secret Service', async () => {
        Object.defineProperty(process, 'platform', { value: 'linux' });
        const s = session({ store: 'auto', runCommand: fakeKeychain({ noService: true }).run });
        expect((await signIn(s)).storedIn).toBe('file');
        expect((await s.status()).signedIn).toBe(true);
    });

    it.each(['linux', 'win32'])(
        'on %s refuses to fall back when told to use only the keychain, and ends the sign-in it could not keep',
        async (platform) => {
            Object.defineProperty(process, 'platform', { value: platform });
            const e = await refusal(signIn(session({ store: 'keychain', runCommand: fakeKeychain({ noService: true }).run })));
            expect(e.reason).toBe('unavailable');
            expect((await fs.readdir(dir)).filter((f) => f.endsWith('.json'))).toHaveLength(0);
            const grants = [...issuer.grants.values()];
            expect(grants).toHaveLength(1);
            expect(grants[0]!.ended).toBe('logout');
        }
    );

    it('removes the file copy once the keychain holds the sign-in', async () => {
        Object.defineProperty(process, 'platform', { value: 'darwin' });
        await signIn(session());
        expect((await fs.readdir(dir)).filter((f) => f.endsWith('.json'))).toHaveLength(1);
        const st = await signIn(session({ store: 'auto', runCommand: fakeKeychain().run }));
        expect(st.storedIn).toBe('keychain');
        expect((await fs.readdir(dir)).filter((f) => f.endsWith('.json'))).toHaveLength(0);
    });

    it('lets a command exit at once when the keychain command is missing', async () => {
        // A real process, so only its own timers count; the hook adds the .ts a bundler would resolve.
        const script = [
            "const { registerHooks } = await import('node:module');",
            "registerHooks({ resolve: (s, c, next) => next(s.startsWith('.') && !s.endsWith('.ts') ? s + '.ts' : s, c) });",
            'const { cliSession } = await import(process.argv[1]);',
            'process.env.PATH = process.argv[2];',
            "await cliSession({ configDir: process.argv[2], store: 'auto' }).status();",
        ].join('\n');
        const args = ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script];
        const started = Date.now();
        const code = await new Promise<number | null>((resolve) => {
            const child = spawn(process.execPath, [...args, new URL('../cli.ts', import.meta.url).href, dir], { stdio: 'ignore' });
            child.on('close', resolve);
        });
        expect(code).toBe(0);
        expect(Date.now() - started).toBeLessThan(5000);
    }, 20_000);
});

describe('addresses', () => {
    it.each(['http://ochk.io', 'https://ochk.io/cli', 'https://user@ochk.io', 'https://ochk.io/?x=1', 'not a url'])(
        'refuses %s as the sign-in address',
        (bad) => {
            expect(() => cliSession({ issuer: bad, configDir: dir })).toThrow(CliAuthError);
        }
    );

    it('keeps each sign-in address apart', async () => {
        await signIn();
        const other = cliSession({ issuer: 'https://ochk.io', configDir: dir, store: 'file' });
        expect((await other.status()).signedIn).toBe(false);
    });
});
