// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { cliSession, cliShortCode, type CliSession } from '@orangecheck/me-client/cli';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runLogin, runLogout, runStatus } from '../commands/account';
import { runMeTestFire } from '../commands/me';
import { fakeIssuer, type FakeIssuer } from './cli-fake-issuer';

class ExitCalled extends Error {
    constructor(public code: number) {
        super(`process.exit(${code})`);
    }
}

let stdout = '';
let stderr = '';
const closers: (() => Promise<void>)[] = [];

beforeEach(() => {
    stdout = '';
    stderr = '';
    for (const name of ['OC_BEARER_TOKEN', 'OC_ISSUER', 'OC_API', 'OC_ORIGIN']) vi.stubEnv(name, '');
    vi.spyOn(process, 'exit').mockImplementation((code?: string | number | null) => {
        throw new ExitCalled(Number(code ?? 0));
    }) as never;
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
        stdout += String(chunk);
        return true;
    }) as never;
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
        stderr += String(chunk);
        return true;
    }) as never;
});

afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await Promise.all(closers.splice(0).map((c) => c()));
});

/** The exit code a command ended with: 0 when it returned. */
async function exitOf(run: () => Promise<void>): Promise<number> {
    try {
        await run();
        return 0;
    } catch (err) {
        if (err instanceof ExitCalled) return err.code;
        throw err;
    }
}

interface Rig {
    fake: FakeIssuer;
    session: CliSession;
    file: string;
    stored(): { access_token: string; refresh_token: string } | null;
    login(write?: boolean): Promise<number>;
    /** A session for the same sign-in host and store, calling another API. */
    elsewhere(api: string): CliSession;
}

/** A server that only counts what reaches it. */
async function sink(): Promise<{ origin: string; hits: string[] }> {
    const hits: string[] = [];
    const server = createServer((req, res) => {
        hits.push(`${req.method} ${req.url} ${req.headers.authorization ?? ''}`);
        res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    closers.push(
        () =>
            new Promise<void>((r) => {
                server.close(() => r());
                server.closeAllConnections();
            })
    );
    const a = server.address();
    return { origin: `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`, hits };
}

async function rig(): Promise<Rig> {
    const fake = await fakeIssuer();
    closers.push(() => fake.close());
    const dir = mkdtempSync(join(tmpdir(), 'oc-account-'));
    const session = cliSession({ issuer: fake.origin, api: fake.origin, store: 'file', configDir: dir });
    const file = join(dir, `cli-${new URL(fake.origin).host.replace(/[^A-Za-z0-9.-]/g, '_')}.json`);
    return {
        fake,
        session,
        file,
        stored: () => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { access_token: string; refresh_token: string }) : null),
        login: (write = false) => exitOf(() => runLogin({ write, session, openBrowser: (url) => fake.browser(url) })),
        elsewhere: (api) => cliSession({ issuer: fake.origin, api, store: 'file', configDir: dir }),
    };
}

/** A token shaped like a session JWT, for the audience given. */
const tokenFor = (aud: string) =>
    ['e30', Buffer.from(JSON.stringify({ aud, sub: 'x' })).toString('base64url'), 'c2ln'].join('.');

describe('oc login, status and logout', () => {
    it('asks for reading by default and for changes with --write, printing the code on stderr', async () => {
        const r = await rig();
        expect(await r.login()).toBe(0);
        const q = r.fake.authorizeQueries[0]!;
        expect(q.get('scope')).toBe('projects:read account:read');
        expect(q.get('label')).toMatch(/^oc on /);
        expect(stderr).toContain(`Your code: ${cliShortCode(q.get('code_challenge')!)}`);
        expect(stdout).not.toContain('Your code');
        expect(stdout).toMatch(/^✓ signed in to 127\.0\.0\.1:\d+ as "oc on /);

        expect(await r.login(true)).toBe(0);
        expect(r.fake.authorizeQueries[1]!.get('scope')).toBe('projects:read projects:write account:read');
        expect(stdout).toContain('  it may: read your projects and their recent events, create test projects and change them, read your balance and your notifications\n');
    });

    it('keeps the sign-in in a file only its owner reads, and prints no token', async () => {
        const r = await rig();
        expect(await r.login(true)).toBe(0);
        const before = stdout.length;
        expect(await exitOf(() => runStatus({ session: r.session }))).toBe(0);
        expect(stdout.slice(before)).toContain('\n  it may: read your projects and their recent events, create test projects and change them, read your balance and your notifications\n');
        expect(await exitOf(() => runStatus({ session: r.session, json: true }))).toBe(0);
        const kept = r.stored()!;
        expect(statSync(r.file).mode & 0o777).toBe(0o600);
        for (const out of [stdout, stderr]) {
            expect(out).not.toContain(kept.access_token);
            expect(out).not.toContain(kept.refresh_token);
        }
        expect(stdout).toContain('"scopes": [\n    "projects:read",\n    "projects:write",\n    "account:read"\n  ]');
    });

    it('logout ends the grant at ochk.io by its refresh token, and status then says to sign in', async () => {
        const r = await rig();
        expect(await r.login()).toBe(0);
        const kept = r.stored()!;
        expect(await exitOf(() => runLogout({ session: r.session }))).toBe(0);
        expect(r.fake.logoutBodies).toEqual([{ client_id: 'orangecheck-cli', refresh_token: kept.refresh_token }]);
        expect([...r.fake.grants.values()][0]!.ended).toBe('logout');
        expect(r.stored()).toBeNull();
        stdout = '';
        expect(await exitOf(() => runStatus({ session: r.session }))).toBe(1);
        expect(stdout).toMatch(/^not signed in to 127\.0\.0\.1:\d+\. Run: oc login --issuer http:\/\/127\.0\.0\.1:\d+ --api http:\/\/127\.0\.0\.1:\d+\n$/);
    });

    it('logout exits 1 when ochk.io cannot be told, and still forgets the sign-in here', async () => {
        const r = await rig();
        expect(await r.login()).toBe(0);
        await r.fake.close();
        stdout = '';
        expect(await exitOf(() => runLogout({ session: r.session }))).toBe(1);
        expect(stderr).toMatch(
            /\nRemoved from this machine, but 127\.0\.0\.1:\d+ could not be told\. Revoke it on ochk\.app under Account, Command-line access\.\n$/
        );
        expect(stdout).toBe('');
        expect(r.stored()).toBeNull();
    });

    it('a sign-in made for another API: status says so and exits 1', async () => {
        const r = await rig();
        expect(await r.login()).toBe(0);
        const other = 'http://127.0.0.1:9';
        const elsewhere = r.elsewhere(other);
        stdout = '';
        stderr = '';
        expect(await exitOf(() => runStatus({ session: elsewhere }))).toBe(1);
        expect(stderr).toBe(
            `The sign-in kept here was made for ${r.fake.origin}, not ${other}, so project calls are not sent. To use ${other}, run: oc login --issuer ${r.fake.origin} --api ${other}\n`
        );
        expect(stdout).not.toContain('project calls go to');
        stdout = '';
        expect(await exitOf(() => runStatus({ session: elsewhere, json: true }))).toBe(1);
        expect(JSON.parse(stdout)).toMatchObject({ signedIn: true, api: other, madeFor: r.fake.origin });
        stdout = '';
        expect(await exitOf(() => runStatus({ session: r.session }))).toBe(0);
        expect(stdout).toMatch(/\n  project calls go to 127\.0\.0\.1:\d+; kept in the file store\n$/);
        expect(r.fake.apiCalls).toEqual([]);
    });

    it('refuses an issuer that is not an https origin before anything is sent', async () => {
        vi.stubEnv('OC_ISSUER', 'http://ochk.io.example');
        expect(await exitOf(() => runStatus({}))).toBe(1);
        expect(stderr).toMatch(/^error: The sign-in address must be an https origin/);
    });
});

describe('oc me test-fire', () => {
    const KEY = 'pk_test_Ab-9_xYz';
    const PATH = `/api/me/projects/${KEY}/test-fire`;
    const fired = {
        status: 200,
        body: { ok: true, event: { id: 'evt_1', subtype: 'session_creation', class: 'C', verify_url: 'https://me.example/verify/evt_1' }, webhooks_queued: 2 },
    };

    it('posts to the owner route with the stored sign-in, and prints the event', async () => {
        const r = await rig();
        expect(await r.login(true)).toBe(0);
        r.fake.answers.set(`POST ${PATH}`, fired);
        stdout = '';
        expect(await exitOf(() => runMeTestFire({ projectKey: KEY, session: r.session }))).toBe(0);
        expect(await exitOf(() => runMeTestFire({ projectKey: KEY, subtype: 'note.published', session: r.session }))).toBe(0);
        const kept = r.stored()!;
        expect(r.fake.apiCalls).toEqual([
            { path: PATH, method: 'POST', auth: `Bearer ${kept.access_token}`, body: {} },
            { path: PATH, method: 'POST', auth: `Bearer ${kept.access_token}`, body: { subtype: 'note.published' } },
        ]);
        expect(stdout).toContain('✓ test event evt_1 (session_creation, class C)\n  webhooks called: 2\n  verify: https://me.example/verify/evt_1\n');
        expect(stdout + stderr).not.toContain(kept.access_token);
    });

    it('says how to sign in when nothing is kept, and sends nothing', async () => {
        const r = await rig();
        expect(await exitOf(() => runMeTestFire({ projectKey: KEY, session: r.session }))).toBe(1);
        expect(stderr).toMatch(/^error: .*Run: oc login --write --issuer http:\/\/127\.0\.0\.1:\d+ --api http:\/\/127\.0\.0\.1:\d+\n$/);
        expect(r.fake.apiCalls).toEqual([]);
    });

    it('a sign-in without write is told to sign in with --write', async () => {
        const r = await rig();
        expect(await r.login()).toBe(0);
        r.fake.answers.set(`POST ${PATH}`, { status: 403, body: { ok: false, reason: 'insufficient_scope', scope: 'projects:write' } });
        stderr = '';
        expect(await exitOf(() => runMeTestFire({ projectKey: KEY, session: r.session }))).toBe(1);
        expect(stderr).toMatch(/^✗ This sign-in can read projects but not send test events\. Run: oc login --write --issuer /);
    });

    it('a refresh answered 401 clears the sign-in and says to sign in again', async () => {
        const r = await rig();
        r.fake.firstExpiresIn = 30;
        expect(await r.login(true)).toBe(0);
        [...r.fake.grants.values()][0]!.ended = 'revoked';
        stderr = '';
        expect(await exitOf(() => runMeTestFire({ projectKey: KEY, session: r.session }))).toBe(1);
        expect(stderr).toMatch(/^error: Sign in again: .* Run: oc login --write --issuer /);
        expect(r.stored()).toBeNull();
        expect(r.fake.apiCalls).toEqual([]);
    });

    it('still sends an ochk.app OC_BEARER_TOKEN for this minor, and says it is going', async () => {
        const r = await rig();
        const token = tokenFor('https://ochk.app');
        r.fake.grants.set('pasted', { gid: 'pasted', counter: 0, ended: null, scope: '', access: new Set([token]) });
        r.fake.answers.set(`POST ${PATH}`, fired);
        vi.stubEnv('OC_BEARER_TOKEN', token);
        expect(await exitOf(() => runMeTestFire({ projectKey: KEY, session: r.session }))).toBe(0);
        expect(r.fake.apiCalls).toEqual([{ path: PATH, method: 'POST', auth: `Bearer ${token}`, body: {} }]);
        expect(stderr).toMatch(/^warning: OC_BEARER_TOKEN still works in this version and stops in the next\. Run oc login --write/);
        expect(stdout + stderr).not.toContain(token);
    });

    it('names a pasted token for another audience as not used, and uses the stored sign-in', async () => {
        const r = await rig();
        expect(await r.login(true)).toBe(0);
        r.fake.answers.set(`POST ${PATH}`, fired);
        vi.stubEnv('OC_BEARER_TOKEN', tokenFor('https://ochk.io'));
        stderr = '';
        expect(await exitOf(() => runMeTestFire({ projectKey: KEY, session: r.session }))).toBe(0);
        expect(stderr).toBe('warning: OC_BEARER_TOKEN is not an ochk.app token, so it was not used.\n');
        expect(r.fake.apiCalls.map((c) => c.auth)).toEqual([`Bearer ${r.stored()!.access_token}`]);
    });

    it('never fails as plain signed out when a pasted token was set aside', async () => {
        const r = await rig();
        expect(await exitOf(() => runMeTestFire({ projectKey: KEY, token: 'not-a-jwt', session: r.session }))).toBe(1);
        expect(stderr).toMatch(/^warning: --token is not an ochk.app token, so it was not used\.\nerror: .*Run: oc login --write/);
    });

    it('a sign-in made for another API sends nothing there, and says how to sign in for it', async () => {
        const r = await rig();
        expect(await r.login(true)).toBe(0);
        const other = await sink();
        stderr = '';
        expect(await exitOf(() => runMeTestFire({ projectKey: KEY, session: r.elsewhere(other.origin) }))).toBe(1);
        expect(stderr).toBe(
            `error: The sign-in kept here was made for ${r.fake.origin}, not ${other.origin}, so it was not sent. Sign in again for ${other.origin} to use it. Run: oc login --write --issuer ${r.fake.origin} --api ${other.origin}\n`
        );
        expect(other.hits).toEqual([]);
        expect(r.fake.apiCalls).toEqual([]);
    });

    it('follows no redirect with a sign-in or a pasted token', async () => {
        const r = await rig();
        expect(await r.login(true)).toBe(0);
        const other = await sink();
        r.fake.answers.set(`POST ${PATH}`, { status: 302, body: {}, headers: { Location: `${other.origin}${PATH}` } });
        stderr = '';
        expect(await exitOf(() => runMeTestFire({ projectKey: KEY, session: r.session }))).toBe(1);
        expect(stderr).toMatch(/^error: 127\.0\.0\.1:\d+ did not answer: /);

        const token = tokenFor('https://ochk.app');
        r.fake.grants.set('pasted', { gid: 'pasted', counter: 0, ended: null, scope: '', access: new Set([token]) });
        vi.stubEnv('OC_BEARER_TOKEN', token);
        stderr = '';
        expect(await exitOf(() => runMeTestFire({ projectKey: KEY, session: r.session }))).toBe(1);
        expect(stderr).toMatch(/\nerror: 127\.0\.0\.1:\d+ did not answer: /);
        expect(r.fake.apiCalls.map((c) => c.auth)).toEqual([`Bearer ${r.stored()!.access_token}`, `Bearer ${token}`]);
        expect(other.hits).toEqual([]);
    });

    it('refuses a project key or event name that is not one, before any request', async () => {
        const r = await rig();
        expect(await r.login(true)).toBe(0);
        for (const [projectKey, subtype] of [
            ['../balance', undefined],
            ['pk_test_a/../x', undefined],
            [KEY, '__proto__'],
            [KEY, 'constructor'],
            [KEY, 'a b'],
        ] as const) {
            expect(await exitOf(() => runMeTestFire({ projectKey, subtype, session: r.session })), `${projectKey} ${subtype}`).toBe(1);
        }
        expect(r.fake.apiCalls).toEqual([]);
    });

    it('warns that the old options are no longer sent', async () => {
        const r = await rig();
        expect(await r.login(true)).toBe(0);
        r.fake.answers.set(`POST ${PATH}`, fired);
        stderr = '';
        expect(await exitOf(() => runMeTestFire({ projectKey: KEY, actionLabel: 'x', paymentAmountSats: '5', session: r.session }))).toBe(0);
        expect(stderr).toContain('warning: --action-label is no longer sent');
        expect(stderr).toContain('warning: --payment-amount-sats is no longer sent');
        expect(r.fake.apiCalls[0]!.body).toEqual({});
    });
});
