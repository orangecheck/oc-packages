import { createHmac } from 'node:crypto';

import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { _resetJwksCachesForTests, integratorRevocationCheck } from '@orangecheck/auth-core';

import {
    _resetSessionChecksForTests,
    checkOcSession,
    getOcSession,
    ocAuthExpress,
    ocAuthHono,
    type SessionPayload,
    withOcAuth,
} from '../server';

/**
 * A person who signs out everywhere, removes a passkey or deletes the account
 * ends every session they hold. A token from the sign-in popup carries `rh`,
 * its revocation handle for its own audience; with the project key and secret
 * set, the server helpers look it up in me.ochk.io's list of ended handles for
 * that audience (signed with the secret) and refuse what it ends, on every
 * adapter and for every origin the site's tokens come from.
 */

const ISSUER = 'https://ochk.io';
const KID = 'k1';
const SITE = 'https://my-site.example';
const WWW = 'https://www.my-site.example';
const PROJECT = 'pk_live_site1';
const SECRET = 'a'.repeat(64);
let privateKey: CryptoKey;
let jwks: { keys: unknown[] };
let ended: Record<string, Record<string, number>>;
let feedUp: boolean;
let feedCalls: Array<{ url: string; signature: string | null }>;

const nowSec = () => Math.floor(Date.now() / 1000);
/** Every token in a test carries this iat, so a cutoff set from it cannot race the clock. */
let ISSUED: number;

beforeEach(async () => {
    _resetJwksCachesForTests();
    _resetSessionChecksForTests();
    ISSUED = nowSec();
    const pair = await generateKeyPair('EdDSA', { extractable: true });
    privateKey = pair.privateKey as CryptoKey;
    jwks = { keys: [{ ...(await exportJWK(pair.publicKey)), kid: KID }] };
    ended = {};
    feedUp = true;
    feedCalls = [];
    vi.stubEnv('OC_PROJECT_KEY', PROJECT);
    vi.stubEnv('OC_SIGNING_SECRET', SECRET);
    vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        if (u.includes('/api/integrator/revocations')) {
            feedCalls.push({ url: u, signature: new Headers(init?.headers).get('x-oc-signature') });
            if (!feedUp) return new Response('down', { status: 503 });
            const aud = new URL(u).searchParams.get('aud') ?? '';
            return Response.json({ v: 1, at: nowSec(), tokens: [], accounts: {}, handles: ended[aud] ?? {} });
        }
        return Response.json(jwks);
    });
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
});

async function token(aud = SITE, rh: string | null = `rh:${aud}`) {
    return new SignJWT({ did_oc: 'did:oc:0123456789abcdef0123456789abcdef', ...(rh ? { rh } : {}) })
        .setProtectedHeader({ alg: 'EdDSA', kid: KID })
        .setSubject('acct-1')
        .setJti('j-1')
        .setIssuer(ISSUER)
        .setAudience(aud)
        .setIssuedAt(ISSUED)
        .setExpirationTime(ISSUED + 300)
        .sign(privateKey);
}

async function viaNext(method: string, jwt?: string, options: Parameters<typeof withOcAuth>[1] = {}) {
    let seen: unknown = 'unset';
    const handler = withOcAuth(async (req) => {
        seen = req.ocSession;
    }, { audience: [SITE, WWW], ...options });
    const res = { status: () => res, json: () => undefined, setHeader: () => undefined };
    await handler({ method, headers: { cookie: `oc_session=${jwt ?? (await token())}` } }, res);
    return seen as { sub?: string } | null;
}

async function viaExpress(method: string) {
    let seen: unknown = 'unset';
    const req = { method, headers: { cookie: `oc_session=${await token()}` } } as {
        method: string;
        headers: { cookie: string };
        ocSession?: SessionPayload | null;
    };
    const res = { status: () => res, json: () => undefined, setHeader: () => undefined };
    await ocAuthExpress({ audience: SITE })(req, res, () => {
        seen = req.ocSession;
    });
    return seen as { sub?: string } | null;
}

async function viaHono(method: string) {
    let seen: unknown = 'unset';
    const raw = new Request(`${SITE}/api/x`, {
        method,
        headers: { cookie: `oc_session=${await token()}` },
    });
    const c = {
        req: { raw },
        set: (_k: string, v: unknown) => {
            seen = v;
        },
        json: () => undefined,
        header: () => undefined,
    };
    await ocAuthHono({ audience: SITE })(c, async () => undefined);
    return seen as { sub?: string } | null;
}

/** As on a runtime with no `process` global, such as a Cloudflare Worker without Node.js compatibility. */
async function withoutProcess<T>(run: () => Promise<T>): Promise<T> {
    const saved = globalThis.process;
    (globalThis as { process?: unknown }).process = undefined;
    try {
        return await run();
    } finally {
        globalThis.process = saved;
    }
}

const listPath = (aud: string) =>
    `/api/integrator/revocations?project_key=${encodeURIComponent(PROJECT)}&aud=${encodeURIComponent(aud)}`;

describe('server helpers · sessions ended everywhere', () => {
    it('refuses a session whose handle the list ends, asking for the token\'s audience, signed', async () => {
        ended[SITE] = { [`rh:${SITE}`]: ISSUED + 1 };
        expect(await viaNext('GET')).toBeNull();
        expect(feedCalls).toHaveLength(1);
        expect(feedCalls[0]!.url).toBe(`https://me.ochk.io${listPath(SITE)}`);
        const [, t] = /^t=(\d+),/.exec(feedCalls[0]!.signature ?? '') ?? [];
        const mac = createHmac('sha256', SECRET).update(`${t}.GET ${listPath(SITE)}`).digest('hex');
        expect(feedCalls[0]!.signature).toBe(`t=${t},v1=${mac}`);
    });

    it('keeps a session minted after the cutoff', async () => {
        ended[SITE] = { [`rh:${SITE}`]: ISSUED - 60 };
        expect((await viaNext('POST'))?.sub).toBe('acct-1');
    });

    it('refuses an ended session from each origin of one configured site', async () => {
        ended[SITE] = { [`rh:${SITE}`]: ISSUED + 1 };
        ended[WWW] = { [`rh:${WWW}`]: ISSUED + 1 };
        expect(await viaNext('GET', await token(SITE))).toBeNull();
        expect(await viaNext('GET', await token(WWW))).toBeNull();
        expect(new Set(feedCalls.map((f) => new URL(f.url).searchParams.get('aud')))).toEqual(
            new Set([SITE, WWW])
        );
    });

    it('refuses a token with no handle, and with requireHandle: false checks it by its signature alone', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        ended[SITE] = { [`rh:${SITE}`]: ISSUED + 1 };
        expect(await viaNext('POST', await token(SITE, null))).toBeNull();
        expect((await viaNext('POST', await token(SITE, null), { requireHandle: false }))?.sub).toBe('acct-1');
        expect(feedCalls).toHaveLength(0);
    });

    it('refuses on every adapter, and getOcSession too', async () => {
        ended[SITE] = { [`rh:${SITE}`]: ISSUED + 1 };
        expect(await viaExpress('GET')).toBeNull();
        expect(await viaHono('GET')).toBeNull();
        const headers = { cookie: `oc_session=${await token()}` };
        expect(await getOcSession(headers, { audience: SITE, method: 'GET' })).toBeNull();
    });

    it('keeps reads while the list cannot be read (writes: see below)', async () => {
        feedUp = false;
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect((await viaNext('GET'))?.sub).toBe('acct-1');
        expect((await viaExpress('GET'))?.sub).toBe('acct-1');
        expect((await viaHono('GET'))?.sub).toBe('acct-1');
        expect(await getOcSession({ cookie: `oc_session=${await token()}` }, { audience: SITE, method: 'POST' })).toBeNull();
    });

    it('checks nothing without the project secret, and says so once in production', async () => {
        vi.stubEnv('OC_SIGNING_SECRET', '');
        vi.stubEnv('NODE_ENV', 'production');
        ended[SITE] = { [`rh:${SITE}`]: ISSUED + 1 };
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect((await viaNext('POST'))?.sub).toBe('acct-1');
        expect((await viaNext('POST'))?.sub).toBe('acct-1');
        expect(feedCalls).toHaveLength(0);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0]![0])).toContain('OC_SIGNING_SECRET');
    });

    it('stays quiet outside production while it checks nothing', async () => {
        vi.stubEnv('OC_SIGNING_SECRET', '');
        vi.stubEnv('NODE_ENV', 'development');
        ended[SITE] = { [`rh:${SITE}`]: ISSUED + 1 };
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect((await viaNext('POST'))?.sub).toBe('acct-1');
        expect(warn).not.toHaveBeenCalled();
    });

    it('says once that it checks nothing on a runtime with no process, where the secret cannot be read', async () => {
        vi.stubEnv('NODE_ENV', 'development');
        ended[SITE] = { [`rh:${SITE}`]: ISSUED + 1 };
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const [a, b] = [await token(), await token()];
        expect((await withoutProcess(() => viaNext('POST', a)))?.sub).toBe('acct-1');
        expect((await withoutProcess(() => viaNext('POST', b)))?.sub).toBe('acct-1');
        expect(feedCalls).toHaveLength(0);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0]![0])).toContain('no `process`');
        expect(String(warn.mock.calls[0]![0])).toContain('Node.js compatibility');
    });

    it('with no process, refuses an ended session through the check it is given, and says nothing', async () => {
        ended[SITE] = { [`rh:${SITE}`]: ISSUED + 1 };
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const revocation = integratorRevocationCheck({ projectKey: PROJECT, signingSecret: SECRET })!;
        const jwt = await token();
        expect(await withoutProcess(() => viaNext('POST', jwt, { revocation }))).toBeNull();
        expect(feedCalls).toHaveLength(1);
        expect(warn).not.toHaveBeenCalled();
    });

    it('turns off with revocation: false', async () => {
        ended[SITE] = { [`rh:${SITE}`]: ISSUED + 1 };
        expect((await viaNext('GET', undefined, { revocation: false }))?.sub).toBe('acct-1');
        expect(feedCalls).toHaveLength(0);
    });

    it('with no process, says nothing when revocation: false asks for signature alone', async () => {
        ended[SITE] = { [`rh:${SITE}`]: ISSUED + 1 };
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const jwt = await token();
        expect((await withoutProcess(() => viaNext('POST', jwt, { revocation: false })))?.sub).toBe(
            'acct-1'
        );
        expect(feedCalls).toHaveLength(0);
        expect(warn).not.toHaveBeenCalled();
    });
});

describe('server helpers · the list is read where meOrigin says', () => {
    it('asks the me.ochk.io named in the options, and keeps its list apart', async () => {
        ended[SITE] = { [`rh:${SITE}`]: ISSUED + 1 };
        expect(await viaNext('GET', undefined, { meOrigin: 'https://me-test.example' })).toBeNull();
        expect(await viaNext('GET')).toBeNull();
        expect(feedCalls.map((c) => new URL(c.url).origin)).toEqual([
            'https://me-test.example',
            'https://me.ochk.io',
        ]);
    });
});

describe('server helpers · a write while the list cannot be read', () => {
    type Answer = { status: number; body: unknown; ran: boolean };

    async function nextAnswer(method: string): Promise<Answer> {
        const out: Answer = { status: 200, body: undefined, ran: false };
        const res = {
            status: (c: number) => {
                out.status = c;
                return res;
            },
            json: (b: unknown) => {
                out.body = b;
            },
            setHeader: () => undefined,
        };
        await withOcAuth(async () => {
            out.ran = true;
        }, { audience: SITE })({ method, headers: { cookie: `oc_session=${await token()}` } }, res);
        return out;
    }

    async function expressAnswer(method: string): Promise<Answer> {
        const out: Answer = { status: 200, body: undefined, ran: false };
        const res = {
            status: (c: number) => {
                out.status = c;
                return res;
            },
            json: (b: unknown) => {
                out.body = b;
            },
            setHeader: () => undefined,
        };
        await ocAuthExpress({ audience: SITE })(
            { method, headers: { cookie: `oc_session=${await token()}` } },
            res as never,
            () => {
                out.ran = true;
            }
        );
        return out;
    }

    async function honoAnswer(method: string): Promise<Answer> {
        const out: Answer = { status: 200, body: undefined, ran: false };
        const raw = new Request(`${SITE}/api/x`, { method, headers: { cookie: `oc_session=${await token()}` } });
        const c = {
            req: { raw },
            set: () => undefined,
            json: (b: unknown, st?: number) => {
                out.body = b;
                out.status = st ?? 200;
            },
            header: () => undefined,
        };
        await ocAuthHono({ audience: SITE })(c, async () => {
            out.ran = true;
        });
        return out;
    }

    it('answers 503 revocations_unavailable on every adapter, not "signed out"', async () => {
        feedUp = false;
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        for (const answer of [nextAnswer, expressAnswer, honoAnswer]) {
            const write = await answer('POST');
            expect(write.ran).toBe(false);
            expect(write.status).toBe(503);
            expect(write.body).toMatchObject({ ok: false, reason: 'revocations_unavailable' });
            expect((await answer('GET')).ran).toBe(true);
        }
    });

    it('checkOcSession tells unavailable from signed out', async () => {
        const headers = { cookie: `oc_session=${await token()}` };
        expect(await checkOcSession(headers, { audience: SITE, method: 'POST' })).toMatchObject({
            status: 'signed_in',
            session: { sub: 'acct-1' },
        });
        expect(await checkOcSession({ cookie: null, authorization: null }, { audience: SITE })).toEqual({
            status: 'signed_out',
        });
        _resetSessionChecksForTests();
        feedUp = false;
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        expect(await checkOcSession(headers, { audience: SITE, method: 'POST' })).toEqual({
            status: 'unavailable',
            reason: 'revocations_unavailable',
        });
        expect((await checkOcSession(headers, { audience: SITE, method: 'GET' })).status).toBe('signed_in');
        feedUp = true;
        _resetSessionChecksForTests();
        ended[SITE] = { [`rh:${SITE}`]: ISSUED + 1 };
        expect(await checkOcSession(headers, { audience: SITE, method: 'GET' })).toEqual({ status: 'signed_out' });
    });
});

describe('checkOcSession · one read of the list per request', () => {
    it('cannot be told two different things by two reads', async () => {
        let reads = 0;
        const answers = ['revoked', 'live'] as const;
        const status = async () => answers[Math.min(reads++, answers.length - 1)]!;
        const revocation = {
            status,
            refuses: async () => (await status()) === 'revoked',
        };
        const r = await checkOcSession(
            { cookie: `oc_session=${await token()}` },
            { audience: SITE, method: 'POST', revocation }
        );
        expect(r).toEqual({ status: 'signed_out' });
        expect(reads).toBe(1);
    });
});
