// A stand-in for ochk.io's command-line sign-in and me.ochk.io's API, with the real refresh rules:
// a refresh token's counter must be the grant's current one, and an older one ends the grant.
// Copied from me-client's tests; this copy also records each API call's body and answers a route
// with what `answers` holds for it, and keeps each request's User-Agent and Content-Type.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';

export interface Grant {
    gid: string;
    counter: number;
    ended: string | null;
    scope: string;
    access: Set<string>;
}

export type Approve = 'approve' | 'deny' | 'none';

export interface FakeIssuer {
    origin: string;
    grants: Map<string, Grant>;
    authorizeQueries: URLSearchParams[];
    tokenBodies: Record<string, string>[];
    logoutBodies: Record<string, string>[];
    refreshes: number;
    /** Overrides the token endpoint's answer to an exchange. */
    exchangeAnswer: { status: number; body: Record<string, unknown>; headers?: Record<string, string> } | null;
    approve: Approve;
    firstExpiresIn: number;
    refreshExpiresIn: number;
    /** Access tokens the API refuses once each, as if revoked early. */
    refuseOnce: Set<string>;
    apiCalls: { path: string; auth: string | null; method: string; body: unknown }[];
    /** Every request but the browser's, in order: what it was, its User-Agent and its Content-Type. */
    seen: { what: string; ua?: string; type?: string }[];
    /** What the API answers a live token, by `METHOD /path`; `{ ok: true, projects: [] }` otherwise. */
    answers: Map<string, { status: number; body: unknown; headers?: Record<string, string> }>;
    /** Opens the approval page as a browser would: follows its redirect to the loopback listener. */
    browser(url: string): Promise<void>;
    close(): Promise<void>;
}

const b64 = (n: number) => randomBytes(n).toString('base64url');
const access = () => `${b64(12)}.${b64(24)}.${b64(32)}`;
const refresh = (gid: string, counter: number) => `ocr1.${gid}.${counter}.${b64(32)}`;

async function body(req: IncomingMessage): Promise<Record<string, string>> {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
}

export async function fakeIssuer(): Promise<FakeIssuer> {
    const codes = new Map<string, { challenge: string; redirect: string; scope: string }>();
    const fake = {
        grants: new Map<string, Grant>(),
        authorizeQueries: [] as URLSearchParams[],
        tokenBodies: [] as Record<string, string>[],
        logoutBodies: [] as Record<string, string>[],
        refreshes: 0,
        exchangeAnswer: null as FakeIssuer['exchangeAnswer'],
        approve: 'approve' as Approve,
        firstExpiresIn: 300,
        refreshExpiresIn: 300,
        refuseOnce: new Set<string>(),
        apiCalls: [] as FakeIssuer['apiCalls'],
        seen: [] as FakeIssuer['seen'],
        answers: new Map() as FakeIssuer['answers'],
    };
    const mint = (g: Grant, expiresIn: number) => {
        const a = access();
        g.access.add(a);
        return { ok: true, access_token: a, refresh_token: refresh(g.gid, g.counter), token_type: 'Bearer', expires_in: expiresIn, scope: g.scope };
    };
    const server: Server = createServer(async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://x');
        const see = (what: string) => fake.seen.push({ what, ua: req.headers['user-agent'], type: req.headers['content-type'] });
        const send = (status: number, json: unknown, headers: Record<string, string> = {}) => {
            res.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(json));
        };
        if (req.method === 'GET' && url.pathname === '/cli/authorize') {
            const q = url.searchParams;
            fake.authorizeQueries.push(q);
            const redirect = q.get('redirect_uri')!;
            const to = new URL(redirect);
            to.searchParams.set('state', q.get('state')!);
            if (fake.approve === 'deny') to.searchParams.set('error', 'access_denied');
            else {
                const code = b64(32);
                codes.set(code, { challenge: q.get('code_challenge')!, redirect, scope: q.get('scope')! });
                to.searchParams.set('code', code);
            }
            if (fake.approve === 'none') return send(200, { ok: true });
            res.writeHead(302, { Location: to.toString() }).end();
            return;
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/cli/token') {
            const b = await body(req);
            fake.tokenBodies.push(b);
            see(`token ${b.grant_type}`);
            if (b.grant_type === 'authorization_code') {
                if (fake.exchangeAnswer) return send(fake.exchangeAnswer.status, fake.exchangeAnswer.body, fake.exchangeAnswer.headers);
                const c = codes.get(b.code ?? '');
                codes.delete(b.code ?? '');
                const verified = c && createHash('sha256').update(b.code_verifier ?? '').digest('base64url') === c.challenge;
                if (!c || !verified || c.redirect !== b.redirect_uri) return send(401, { ok: false, reason: 'invalid_grant' });
                const g: Grant = { gid: randomUUID(), counter: 0, ended: null, scope: c.scope, access: new Set() };
                fake.grants.set(g.gid, g);
                return send(200, mint(g, fake.firstExpiresIn));
            }
            if (b.grant_type === 'refresh_token') {
                fake.refreshes++;
                const m = /^ocr1\.([0-9a-f-]{36})\.(\d+)\./.exec(b.refresh_token ?? '');
                const g = m ? fake.grants.get(m[1]!) : undefined;
                if (!g || g.ended) return send(401, { ok: false, reason: 'invalid_grant' });
                if (Number(m![2]) < g.counter) {
                    g.ended = 'refresh_reuse';
                    return send(401, { ok: false, reason: 'invalid_grant', ended: 'refresh_reuse' });
                }
                g.counter++;
                return send(200, mint(g, fake.refreshExpiresIn));
            }
            return send(400, { ok: false, reason: 'unsupported_grant_type' });
        }
        if (req.method === 'POST' && url.pathname === '/api/auth/cli/grants') {
            const b = await body(req);
            fake.logoutBodies.push(b);
            see('logout');
            const m = /^ocr1\.([0-9a-f-]{36})\./.exec(b.refresh_token ?? '');
            const g = m ? fake.grants.get(m[1]!) : undefined;
            if (!g) return send(401, { ok: false, reason: 'invalid_grant' });
            g.ended ??= 'logout';
            return send(200, { ok: true });
        }
        if (url.pathname.startsWith('/api/me/')) {
            const auth = req.headers.authorization ?? null;
            const sent = req.method === 'GET' ? undefined : await body(req);
            fake.apiCalls.push({ path: url.pathname, auth, method: req.method ?? 'GET', body: sent });
            see(`${req.method} ${url.pathname}`);
            const token = auth?.replace(/^Bearer /, '') ?? '';
            if (fake.refuseOnce.delete(token)) return send(401, { ok: false, reason: 'not_authenticated' });
            const live = [...fake.grants.values()].some((g) => !g.ended && g.access.has(token));
            if (!live) return send(401, { ok: false, reason: 'not_authenticated' });
            const answer = fake.answers.get(`${req.method} ${url.pathname}`);
            return answer ? send(answer.status, answer.body, answer.headers) : send(200, { ok: true, projects: [] });
        }
        send(404, { ok: false });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const address = server.address();
    const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
    return Object.assign(fake, {
        origin,
        async browser(u: string) {
            const r = await fetch(u, { redirect: 'manual' });
            const to = r.headers.get('location');
            if (to) await fetch(to);
        },
        close: () =>
            new Promise<void>((r) => {
                server.close(() => r());
                server.closeAllConnections();
            }),
    });
}
