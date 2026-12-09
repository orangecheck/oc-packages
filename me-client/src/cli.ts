/**
 * `@orangecheck/me-client/cli`: command-line sign-in to orangecheck, for Node only.
 *
 * `@orangecheck/mcp` and `@orangecheck/cli` use it to sign a person in through the system
 * browser and call me.ochk.io's project routes as them. The flow is OAuth 2.0 for native apps
 * (RFC 8252) with PKCE (RFC 7636, S256 only):
 *
 *   1. Listen on 127.0.0.1, make a verifier and a state, and print the short code.
 *   2. Open ochk.io's approval page. The person signs in, checks that the page shows the
 *      same code, and approves.
 *   3. The page sends the browser back to the listener with a one-time code, which is
 *      exchanged for a five-minute access token and a refresh token.
 *   4. The refresh token changes on every use, and a refresh token used twice ends the
 *      grant. Refreshes are single-flight within a process, and across processes on one
 *      machine by a lock file next to the store: the holder reads the store again and
 *      refreshes only if no one else already did.
 *
 * The tokens are kept in the OS keychain (macOS Keychain, or libsecret on Linux) and, where
 * there is none, in a file only you can read, with a warning. One store shared across machines
 * is not supported. Nothing here logs or prints a token.
 *
 * @packageDocumentation
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { homedir, hostname } from 'node:os';
import { isAbsolute, join } from 'node:path';

import { CLI_SCOPES, type CliScope } from './cli-scopes';

/** The one registered command-line client. Public: it has no secret. */
export const CLI_CLIENT_ID = 'orangecheck-cli';
/** Where sign-in happens unless told otherwise. */
export const DEFAULT_ISSUER = 'https://ochk.io';
/** Where the project routes answer unless told otherwise. */
export const DEFAULT_API = 'https://me.ochk.io';

/** The 401 reason of a change only ochk.app can confirm; `fetch` returns it without renewing. */
export const REPROOF_REQUIRED = 'identity_reproof_required';

export { CLI_SCOPES, CLI_SCOPE_WORDS, cliScopeWords, type CliScope } from './cli-scopes';

/** What a tool's login asks for: reading by default, and changing test projects too with `write`. */
export function cliLoginScopes(write: boolean): CliScope[] {
    return write ? ['projects:read', 'projects:write', 'account:read'] : ['projects:read', 'account:read'];
}

/** A refresh is started this long before the access token ends. */
const REFRESH_EARLY_MS = 60_000;
const HTTP_TIMEOUT_MS = 20_000;
const KEYCHAIN_SERVICE = 'orangecheck-cli';

// ─── Errors ─────────────────────────────────────────────────────────────

/** Why a sign-in, refresh, call or sign-out did not go through. A closed set. */
export type CliAuthReason =
    | 'not_signed_in'
    | 'sign_in_again'
    | 'not_on'
    | 'cancelled'
    | 'timed_out'
    | 'aborted'
    | 'expired'
    | 'grant_limit'
    | 'rate_limited'
    | 'busy'
    | 'unavailable'
    | 'bad_answer'
    | 'bad_option';

/** Every error this module throws. Its message is for a person and never holds a token. */
export class CliAuthError extends Error {
    readonly reason: CliAuthReason;
    /** For `rate_limited`: when to try again, as ISO 8601, if the server said. */
    readonly retryAt?: string;
    constructor(reason: CliAuthReason, message: string, retryAt?: string) {
        super(message);
        this.name = 'CliAuthError';
        this.reason = reason;
        if (retryAt) this.retryAt = retryAt;
    }
}

const SIGN_IN_AGAIN_REUSE =
    'Sign in again: a refresh answer was lost, or the token was used elsewhere.';

// ─── PKCE and the short code ────────────────────────────────────────────

/** The S256 challenge of a verifier: base64url(SHA-256(verifier)). */
export function pkceChallenge(verifier: string): string {
    return createHash('sha256').update(verifier).digest('base64url');
}

/** A new verifier (32 random bytes, 43 characters) and its challenge. */
export function newPkce(): { verifier: string; challenge: string } {
    const verifier = randomBytes(32).toString('base64url');
    return { verifier, challenge: pkceChallenge(verifier) };
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * The code the terminal and ochk.io's approval page both show, as `XXXX-XXXX`: the first eight
 * Crockford base32 characters of SHA-256("oc-cli-confirm/v1|" + challenge). Each side derives it
 * from the challenge, so a link someone else started shows a code your terminal does not.
 */
export function cliShortCode(challenge: string): string {
    const bits = createHash('sha256')
        .update(`oc-cli-confirm/v1|${challenge}`)
        .digest()
        .readUIntBE(0, 5);
    let out = '';
    for (let i = 7; i >= 0; i--) out += CROCKFORD[Math.floor(bits / 2 ** (i * 5)) % 32];
    return `${out.slice(0, 4)}-${out.slice(4)}`;
}

// ─── Addresses ──────────────────────────────────────────────────────────

/** An origin to talk to: https, or http on this machine only (for local testing). */
function parseOrigin(raw: string, what: string): string {
    let u: URL;
    try {
        u = new URL(raw);
    } catch {
        throw new CliAuthError('bad_option', `${what} is not an address: ${raw}`);
    }
    const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    const ok =
        (u.protocol === 'https:' || (u.protocol === 'http:' && local)) &&
        !u.username &&
        !u.password &&
        (u.pathname === '/' || u.pathname === '') &&
        !u.search &&
        !u.hash;
    if (!ok)
        throw new CliAuthError(
            'bad_option',
            `${what} must be an https origin with no path: ${raw}`
        );
    return u.origin;
}

// ─── The token store ────────────────────────────────────────────────────

/** What a sign-in leaves on this machine. */
interface Stored {
    v: 1;
    issuer: string;
    /** The API the sign-in was made for: its token goes nowhere else. Read as DEFAULT_API when a record has none. */
    api: string;
    access_token: string;
    refresh_token: string;
    /** When the access token ends, in ms since the epoch. */
    expires_at: number;
    scope: CliScope[];
    label: string;
    signed_in_at: number;
}

const REFRESH_RE =
    /^ocr1\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(0|[1-9][0-9]{0,8})\.[A-Za-z0-9_-]{43}$/;
const ACCESS_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function parseScopes(raw: unknown): CliScope[] | null {
    const list =
        typeof raw === 'string' ? raw.split(' ').filter(Boolean) : Array.isArray(raw) ? raw : null;
    if (!list || list.length === 0 || list.some((s) => !CLI_SCOPES.includes(s as CliScope)))
        return null;
    return CLI_SCOPES.filter((s) => list.includes(s));
}

/** The stored record for this issuer, or null for anything else. */
function parseStored(raw: string | null, issuer: string): Stored | null {
    if (raw === null) return null;
    let o: Record<string, unknown>;
    try {
        o = JSON.parse(raw) as Record<string, unknown>;
    } catch {
        return null;
    }
    const scope = parseScopes(o?.scope);
    if (
        o?.v !== 1 ||
        o.issuer !== issuer ||
        typeof o.access_token !== 'string' ||
        !ACCESS_RE.test(o.access_token) ||
        typeof o.refresh_token !== 'string' ||
        !REFRESH_RE.test(o.refresh_token) ||
        typeof o.expires_at !== 'number' ||
        !Number.isFinite(o.expires_at) ||
        !scope ||
        typeof o.label !== 'string' ||
        typeof o.signed_in_at !== 'number'
    )
        return null;
    let api = DEFAULT_API;
    if (o.api !== undefined) {
        if (typeof o.api !== 'string') return null;
        try {
            api = parseOrigin(o.api, 'The API address');
        } catch {
            return null;
        }
    }
    return { ...(o as unknown as Stored), scope, api };
}

/** Runs a program with no shell and returns its exit code and output. The secret only ever travels on stdin. */
export type CommandRunner = (
    cmd: string,
    args: string[],
    stdin?: string
) => Promise<{ code: number; stdout: string; stderr: string }>;

const runCommand: CommandRunner = (cmd, args, stdin) =>
    new Promise((resolve) => {
        let child: ReturnType<typeof spawn>;
        try {
            child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], shell: false });
        } catch {
            resolve({ code: -1, stdout: '', stderr: 'spawn failed' });
            return;
        }
        // Our own timer: spawn's `timeout` option outlives a missing command and holds the process open 10 s.
        const timer = setTimeout(() => child.kill(), 10_000);
        const done = (r: { code: number; stdout: string; stderr: string }) => {
            clearTimeout(timer);
            resolve(r);
        };
        let stdout = '';
        let stderr = '';
        child.stdout?.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
        child.stderr?.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
        child.on('error', () => done({ code: -1, stdout: '', stderr: 'not found' }));
        child.on('close', (code: number | null) => done({ code: code ?? -1, stdout, stderr }));
        child.stdin?.on('error', () => {});
        child.stdin?.end(stdin ?? '');
    });

/** One place a sign-in can be kept. Values are opaque strings; the session parses them. */
interface Vault {
    read(): Promise<string | null>;
    write(value: string): Promise<void>;
    clear(): Promise<void>;
}

/** A file only its owner can read or write, written whole or not at all. */
function fileVault(path: string, dir: string): Vault {
    return {
        async read() {
            try {
                const st = await fs.stat(path);
                if (process.platform !== 'win32' && (st.mode & 0o077) !== 0)
                    await fs.chmod(path, 0o600);
                return await fs.readFile(path, 'utf8');
            } catch (e) {
                if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
                throw e;
            }
        },
        async write(value) {
            await fs.mkdir(dir, { recursive: true, mode: 0o700 });
            const tmp = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
            await fs.writeFile(tmp, value, { mode: 0o600, flag: 'wx' });
            try {
                await fs.rename(tmp, path);
            } catch (e) {
                await fs.unlink(tmp).catch(() => {});
                throw e;
            }
        },
        async clear() {
            await fs.unlink(path).catch((e: NodeJS.ErrnoException) => {
                if (e.code !== 'ENOENT') throw e;
            });
        },
    };
}

const toKeychain = (value: string) => Buffer.from(value, 'utf8').toString('base64url');
const fromKeychain = (stored: string) => Buffer.from(stored.trim(), 'base64url').toString('utf8');

/** macOS Keychain through `security`. The value goes in on stdin (`security -i`), never on the command line. */
function macKeychain(issuer: string, run: CommandRunner): Vault {
    const who = ['-s', KEYCHAIN_SERVICE, '-a', issuer];
    return {
        async read() {
            const r = await run('security', ['find-generic-password', ...who, '-w']);
            if (r.code === 44) return null;
            if (r.code !== 0) throw new Error('keychain unavailable');
            return fromKeychain(r.stdout);
        },
        async write(value) {
            const r = await run(
                'security',
                ['-i'],
                `add-generic-password -U -s ${KEYCHAIN_SERVICE} -a "${issuer}" -w ${toKeychain(value)}\n`
            );
            if (r.code !== 0) throw new Error('keychain unavailable');
        },
        async clear() {
            const r = await run('security', ['delete-generic-password', ...who]);
            if (r.code !== 0 && r.code !== 44) throw new Error('keychain unavailable');
        },
    };
}

/** libsecret through `secret-tool`, which reads the value from stdin. */
function secretTool(issuer: string, run: CommandRunner): Vault {
    const attrs = ['service', KEYCHAIN_SERVICE, 'account', issuer];
    return {
        async read() {
            const r = await run('secret-tool', ['lookup', ...attrs]);
            if (r.code === 0 && r.stdout.trim()) return fromKeychain(r.stdout);
            // Nothing stored exits 1 and says nothing; no Secret Service says why on stderr.
            if (r.code === 1 && !r.stderr.trim()) return null;
            throw new Error('keychain unavailable');
        },
        async write(value) {
            const r = await run(
                'secret-tool',
                ['store', `--label=orangecheck command line (${issuer})`, ...attrs],
                toKeychain(value)
            );
            if (r.code !== 0) throw new Error('keychain unavailable');
        },
        async clear() {
            await run('secret-tool', ['clear', ...attrs]);
        },
    };
}

/** Where the store keeps things for this issuer. */
function paths(issuer: string, configDir?: string) {
    const base =
        configDir ??
        (process.platform === 'win32'
            ? join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'orangecheck')
            : join(
                  process.env.XDG_CONFIG_HOME && isAbsolute(process.env.XDG_CONFIG_HOME)
                      ? process.env.XDG_CONFIG_HOME
                      : join(homedir(), '.config'),
                  'orangecheck'
              ));
    const name = `cli-${new URL(issuer).host.replace(/[^A-Za-z0-9.-]/g, '_')}`;
    return { dir: base, file: join(base, `${name}.json`), lock: join(base, `${name}.lock`) };
}

export type CliStoreChoice = 'auto' | 'keychain' | 'file';

/** The keychain where there is one, the file otherwise; every write is read back before it counts. */
function storeFor(
    issuer: string,
    choice: CliStoreChoice,
    file: Vault,
    filePath: string,
    run: CommandRunner
) {
    const keychain =
        choice === 'file'
            ? null
            : process.platform === 'darwin'
              ? macKeychain(issuer, run)
              : process.platform === 'linux'
                ? secretTool(issuer, run)
                : null;
    const fileWarning = `No keychain on this machine: the sign-in is kept in ${filePath}, which only your user can read. Anything running as you can read it too.`;
    const state = {
        kind: (keychain ? 'keychain' : 'file') as 'keychain' | 'file',
        warning: keychain ? undefined : fileWarning,
    };
    return {
        state,
        async read(): Promise<string | null> {
            if (keychain) {
                try {
                    const v = await keychain.read();
                    if (v !== null) {
                        state.kind = 'keychain';
                        state.warning = undefined;
                        return v;
                    }
                } catch {
                    // No keychain after all: the file is where a sign-in would be.
                }
            }
            const v = await file.read();
            if (v !== null) {
                state.kind = 'file';
                if (keychain) state.warning = fileWarning;
            }
            return v;
        },
        async write(value: string): Promise<void> {
            if (keychain) {
                try {
                    await keychain.write(value);
                    if ((await keychain.read()) === value) {
                        await file.clear();
                        state.kind = 'keychain';
                        state.warning = undefined;
                        return;
                    }
                } catch {
                    // Falls through to the file.
                }
            }
            // Told to use only the keychain, a machine without one keeps nothing.
            if (choice === 'keychain')
                throw new CliAuthError('unavailable', 'The keychain could not keep the sign-in.');
            await file.write(value);
            state.kind = 'file';
            state.warning = fileWarning;
        },
        async clear(): Promise<void> {
            if (keychain) await keychain.clear().catch(() => {});
            await file.clear();
        },
    };
}

// ─── The lock ───────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function lockIsStale(held: string, staleMs: number): boolean {
    const [pid, at] = held.split(' ').map(Number);
    if (!pid || !at) return true;
    if (Date.now() - at > staleMs) return true;
    try {
        process.kill(pid, 0);
        return false;
    } catch (e) {
        return (e as NodeJS.ErrnoException).code === 'ESRCH';
    }
}

export interface LockOptions {
    /** How long to wait for another process's refresh. Default 30 s. */
    waitMs?: number;
    /** A lock older than this is taken over even if its process lives. Default 60 s. */
    staleMs?: number;
}

/** A break file older than this, or whose process is gone, was left by a crash. */
const BREAK_STALE_MS = 10_000;

const readOrNull = (path: string) => fs.readFile(path, 'utf8').catch(() => null);

/** Puts `content` at `path` whole, or reports that something is already there. */
async function createWhole(path: string, content: string): Promise<boolean> {
    const tmp = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    await fs.writeFile(tmp, content, { mode: 0o600, flag: 'wx' });
    try {
        await fs.link(tmp, path);
        return true;
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        return false;
    } finally {
        await fs.unlink(tmp).catch(() => {});
    }
}

/**
 * Removes the stale lock `held`, one waiter at a time: the re-read and the unlink happen while
 * holding `<lock>.break`, so a waiter never removes a lock another waiter has just taken.
 * False while another waiter holds the break file: wait, then look again.
 */
async function breakStale(path: string, held: string, nonce: string): Promise<boolean> {
    const breaker = `${path}.break`;
    const me = `${process.pid} ${Date.now()} ${nonce}`;
    if (!(await createWhole(breaker, me))) {
        const other = await readOrNull(breaker);
        if (other === null) return true;
        if (lockIsStale(other, BREAK_STALE_MS) && (await readOrNull(breaker)) === other) {
            await fs.unlink(breaker).catch(() => {});
            return true;
        }
        return false;
    }
    try {
        if ((await readOrNull(path)) === held) await fs.unlink(path).catch(() => {});
        return true;
    } finally {
        if ((await readOrNull(breaker)) === me) await fs.unlink(breaker).catch(() => {});
    }
}

/**
 * Run `fn` holding the lock file: created whole by a hard link, so its content is never seen
 * half written, stamped when it is taken, and taken over only when its process is gone or it is
 * older than `staleMs`.
 */
async function withLock<T>(
    path: string,
    dir: string,
    fn: () => Promise<T>,
    o: LockOptions = {}
): Promise<T> {
    const waitMs = o.waitMs ?? 30_000;
    const staleMs = o.staleMs ?? 60_000;
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const nonce = randomBytes(8).toString('hex');
    const deadline = Date.now() + waitMs;
    let mine: string;
    for (;;) {
        mine = `${process.pid} ${Date.now()} ${nonce}`;
        if (await createWhole(path, mine)) break;
        const held = await readOrNull(path);
        if (held !== null && lockIsStale(held, staleMs) && (await breakStale(path, held, nonce)))
            continue;
        if (Date.now() > deadline)
            throw new CliAuthError(
                'busy',
                'Another orangecheck command on this machine is refreshing the sign-in. Try again.'
            );
        await sleep(40 + Math.floor(Math.random() * 40));
    }
    try {
        return await fn();
    } finally {
        if ((await readOrNull(path)) === mine) await fs.unlink(path).catch(() => {});
    }
}

// ─── HTTP to the issuer ─────────────────────────────────────────────────

type Fetch = typeof fetch;

interface TokenAnswer {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    scope: CliScope[];
}

async function postJson(
    f: Fetch,
    url: string,
    body: Record<string, string>
): Promise<{ status: number; json: Record<string, unknown> | null; retryAfter: string | null }> {
    let res: Response;
    try {
        res = await f(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
            redirect: 'error',
        });
    } catch {
        throw new CliAuthError(
            'unavailable',
            `Could not reach ${new URL(url).origin}. Check your connection and try again.`
        );
    }
    const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: res.status, json, retryAfter: res.headers.get('retry-after') };
}

function tokenAnswer(json: Record<string, unknown> | null): TokenAnswer {
    const scope = parseScopes(json?.scope);
    const expiresIn = json?.expires_in;
    if (
        !json ||
        typeof json.access_token !== 'string' ||
        json.access_token.length > 4096 ||
        !ACCESS_RE.test(json.access_token) ||
        typeof json.refresh_token !== 'string' ||
        !REFRESH_RE.test(json.refresh_token) ||
        typeof expiresIn !== 'number' ||
        !Number.isInteger(expiresIn) ||
        expiresIn < 1 ||
        expiresIn > 3600 ||
        !scope
    )
        throw new CliAuthError(
            'bad_answer',
            'ochk.io sent an answer this version does not understand. Update the package and try again.'
        );
    return {
        access_token: json.access_token,
        refresh_token: json.refresh_token,
        expires_in: expiresIn,
        scope,
    };
}

function refusalFrom(
    status: number,
    json: Record<string, unknown> | null,
    retryAfter: string | null,
    issuer: string
): CliAuthError {
    const reason = typeof json?.reason === 'string' ? json.reason : '';
    if (status === 404)
        return new CliAuthError('not_on', `Command-line sign-in is not switched on at ${issuer}.`);
    if (status === 429) {
        const at =
            typeof json?.retry_at === 'string'
                ? json.retry_at
                : retryAfter && /^\d+$/.test(retryAfter)
                  ? new Date(Date.now() + Number(retryAfter) * 1000).toISOString()
                  : undefined;
        return new CliAuthError(
            'rate_limited',
            `Too many sign-in attempts. Try again${at ? ` after ${at}` : ' shortly'}.`,
            at
        );
    }
    if (status === 409 && reason === 'cli_grant_limit')
        return new CliAuthError(
            'grant_limit',
            'This account has as many command-line sign-ins as it can keep. Revoke one on ochk.app under Account, Command-line access, then try again.'
        );
    return new CliAuthError(
        'unavailable',
        `${issuer} could not sign you in just now (${status}). Try again shortly.`
    );
}

// ─── The loopback listener ──────────────────────────────────────────────

const PAGE_HEADERS = {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'",
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
};

const page = (title: string, line: string) =>
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><p style="font:16px system-ui,sans-serif;margin:40px auto;max-width:28rem;padding:0 16px">${line}</p>`;

const sameText = (a: string, b: string) => {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
};

const CODE_RE = /^[A-Za-z0-9_-]{43}$/;

/**
 * Listen on 127.0.0.1 for the one redirect that carries this state. Anything else (another
 * path, another state, a malformed code) is refused and the wait goes on; the first redirect
 * with this state settles it, and the listener closes.
 */
async function listen(
    state: string
): Promise<{ redirectUri: string; result: Promise<string>; close: () => void }> {
    let settle!: (v: { code?: string; error?: string }) => void;
    const outcome = new Promise<{ code?: string; error?: string }>((r) => (settle = r));
    let done = false;
    const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (done || req.method !== 'GET' || url.pathname !== '/callback') {
            res.writeHead(404, PAGE_HEADERS).end(page('Not found', 'Nothing here.'));
            return;
        }
        const got = url.searchParams.get('state') ?? '';
        if (!sameText(got, state)) {
            res.writeHead(400, PAGE_HEADERS).end(
                page(
                    'Not this sign-in',
                    'This link is not the sign-in your terminal started. Nothing was shared.'
                )
            );
            return;
        }
        const error = url.searchParams.get('error');
        const code = url.searchParams.get('code') ?? '';
        if (!error && !CODE_RE.test(code)) {
            res.writeHead(400, PAGE_HEADERS).end(
                page('Sign-in failed', 'The approval came back incomplete. Run the sign-in again.')
            );
            return;
        }
        done = true;
        res.setHeader('Connection', 'close');
        if (error) {
            res.writeHead(200, PAGE_HEADERS).end(
                page('Cancelled', 'You cancelled. Nothing was shared. You can close this tab.')
            );
            settle({ error });
        } else {
            res.writeHead(200, PAGE_HEADERS).end(
                page('Signed in', 'Approved. You can close this tab and go back to your terminal.')
            );
            settle({ code });
        }
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const close = () => {
        server.close();
        server.closeAllConnections?.();
    };
    const result = outcome.then((o) => {
        close();
        if (o.error)
            throw new CliAuthError(
                'cancelled',
                o.error === 'access_denied'
                    ? 'You cancelled on ochk.io. Nothing was shared.'
                    : 'ochk.io did not approve the sign-in.'
            );
        return o.code!;
    });
    // Settled before anyone awaits it (a cancel while the browser is still opening) is not unhandled.
    result.catch(() => {});
    return { redirectUri: `http://127.0.0.1:${port}/callback`, result, close };
}

/** Opens a URL in the system browser without a shell. A failure is fine: the URL is printed too. */
export function openInBrowser(url: string): void {
    const [cmd, args] =
        process.platform === 'darwin'
            ? ['open', [url]]
            : process.platform === 'win32'
              ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
              : ['xdg-open', [url]];
    try {
        const child = spawn(cmd as string, args as string[], {
            stdio: 'ignore',
            detached: true,
            shell: false,
        });
        child.on('error', () => {});
        child.unref();
    } catch {
        // The printed address is the way in.
    }
}

// ─── The session ────────────────────────────────────────────────────────

export interface CliSessionOptions {
    /** Where sign-in happens. Default https://ochk.io. */
    issuer?: string;
    /** Where the project routes answer. Default https://me.ochk.io. */
    api?: string;
    /** Where to keep the sign-in: the keychain with the file as fallback (default), or one of them. `keychain` refuses where there is none, Windows included. */
    store?: CliStoreChoice;
    /** The folder for the file and the lock. Default ~/.config/orangecheck (%APPDATA%\orangecheck on Windows). */
    configDir?: string;
    /** For tests. */
    fetch?: Fetch;
    /** For tests: runs `security` or `secret-tool`. */
    runCommand?: CommandRunner;
    /** For tests: the lock's timings. */
    lock?: LockOptions;
}

export interface CliSignInOptions {
    /** What to ask for. At least one. */
    scopes: readonly CliScope[];
    /** The name the approval page and ochk.app show for this sign-in. Default `<app> on <hostname>`. */
    label?: string;
    /** The program asking, for the default label. Default `orangecheck`. */
    app?: string;
    /** Where the short code and the address go. Default stderr, one line each. */
    print?: (line: string) => void;
    /** How to open the approval page. Default the system browser; `false` only prints it. */
    openBrowser?: false | ((url: string) => void | Promise<void>);
    /** How long to wait for the approval. Default ten minutes. */
    timeoutMs?: number;
    signal?: AbortSignal;
}

export interface CliStatus {
    signedIn: boolean;
    issuer: string;
    api: string;
    /** The API the kept sign-in was made for. When it is not `api`, this session sends its token nowhere. */
    madeFor?: string;
    scopes: CliScope[];
    label?: string;
    signedInAt?: number;
    /** When the current access token ends, in ms since the epoch. A refresh replaces it. */
    accessExpiresAt?: number;
    /** Where the sign-in is kept. */
    storedIn?: 'keychain' | 'file';
    /** Set when the sign-in is in a file because there is no keychain. */
    warning?: string;
}

/** A request to the API, by path. Only strings as bodies, so a refused call can be sent again. */
export interface CliRequestInit {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
}

export interface CliSession {
    readonly issuer: string;
    readonly api: string;
    /** Sign in through the browser, replacing (and ending) any sign-in kept here. */
    signIn(o: CliSignInOptions): Promise<CliStatus>;
    /** What is kept here, without refreshing. */
    status(): Promise<CliStatus>;
    /** An access token with a minute or more left, refreshed if needed. Refused with `sign_in_again` when the sign-in kept here was made for another API. */
    accessToken(): Promise<string>;
    /** Call the API at `path` (starting `/api/`) with the access token. A 401 refreshes once and tries again, except `identity_reproof_required`, which only ochk.app can satisfy and is returned as it came. */
    fetch(path: string, init?: CliRequestInit): Promise<Response>;
    /** End the grant at ochk.io and forget it here. `revoked` is false when ochk.io could not be told. */
    signOut(): Promise<{ revoked: boolean }>;
}

/** A command-line session for one issuer and API, kept in this machine's store. */
export function cliSession(options: CliSessionOptions = {}): CliSession {
    const issuer = parseOrigin(options.issuer ?? DEFAULT_ISSUER, 'The sign-in address');
    const api = parseOrigin(options.api ?? DEFAULT_API, 'The API address');
    const f: Fetch = options.fetch ?? fetch;
    const p = paths(issuer, options.configDir);
    const store = storeFor(
        issuer,
        options.store ?? 'auto',
        fileVault(p.file, p.dir),
        p.file,
        options.runCommand ?? runCommand
    );
    const locked = <T>(fn: () => Promise<T>) => withLock(p.lock, p.dir, fn, options.lock);
    let inflight: Promise<string> | null = null;

    const read = async () => parseStored(await store.read(), issuer);
    const statusOf = (s: Stored | null): CliStatus =>
        s
            ? {
                  signedIn: true,
                  issuer,
                  api,
                  madeFor: s.api,
                  scopes: s.scope,
                  label: s.label,
                  signedInAt: s.signed_in_at,
                  accessExpiresAt: s.expires_at,
                  storedIn: store.state.kind,
                  ...(store.state.warning ? { warning: store.state.warning } : {}),
              }
            : { signedIn: false, issuer, api, scopes: [] };

    const fresh = (s: Stored) => s.expires_at - Date.now() > REFRESH_EARLY_MS;

    /** Refuses a kept sign-in made for another API before its token goes anywhere. */
    function forThisApi(s: Stored): void {
        if (s.api !== api)
            throw new CliAuthError(
                'sign_in_again',
                `The sign-in kept here was made for ${s.api}, not ${api}, so it was not sent. Sign in again for ${api} to use it.`
            );
    }

    /** Under the lock: read again, and refresh only if what is stored still needs it. */
    async function refreshLocked(rejected?: string): Promise<string> {
        return locked(async () => {
            const s = await read();
            if (!s) throw new CliAuthError('not_signed_in', 'Not signed in. Run login first.');
            forThisApi(s);
            if (s.access_token !== rejected && fresh(s)) return s.access_token;
            const { status, json, retryAfter } = await postJson(f, `${issuer}/api/auth/cli/token`, {
                grant_type: 'refresh_token',
                client_id: CLI_CLIENT_ID,
                refresh_token: s.refresh_token,
            });
            if (status === 401) {
                await store.clear();
                const ended = json?.ended;
                throw new CliAuthError(
                    'sign_in_again',
                    ended === 'refresh_reuse'
                        ? SIGN_IN_AGAIN_REUSE
                        : ended === 'account_cutoff'
                          ? 'Sign in again: the account was signed out everywhere.'
                          : 'Sign in again: this sign-in ended. It was revoked, signed out, or unused for 30 days.'
                );
            }
            if (status !== 200) throw refusalFrom(status, json, retryAfter, issuer);
            const t = tokenAnswer(json);
            await store.write(
                JSON.stringify({
                    ...s,
                    access_token: t.access_token,
                    refresh_token: t.refresh_token,
                    expires_at: Date.now() + t.expires_in * 1000,
                    scope: t.scope,
                } satisfies Stored)
            );
            return t.access_token;
        });
    }

    async function accessToken(): Promise<string> {
        const s = await read();
        if (!s) throw new CliAuthError('not_signed_in', 'Not signed in. Run login first.');
        forThisApi(s);
        return fresh(s) ? s.access_token : refresh();
    }

    function refresh(rejected?: string): Promise<string> {
        if (!inflight) {
            inflight = refreshLocked(rejected).finally(() => {
                inflight = null;
            });
        }
        return inflight;
    }

    return {
        issuer,
        api,

        async signIn(o) {
            const scopes = parseScopes([...(o.scopes ?? [])]);
            if (!scopes) throw new CliAuthError('bad_option', 'Ask for at least one known scope.');
            const print = o.print ?? ((line: string) => process.stderr.write(`${line}\n`));
            const label = (o.label ?? `${o.app ?? 'orangecheck'} on ${hostname()}`).slice(0, 64);
            const { verifier, challenge } = newPkce();
            const state = randomBytes(24).toString('base64url');
            const listener = await listen(state);
            let timer: NodeJS.Timeout | undefined;
            let onAbort: (() => void) | undefined;
            try {
                const q = new URLSearchParams({
                    client_id: CLI_CLIENT_ID,
                    redirect_uri: listener.redirectUri,
                    state,
                    code_challenge: challenge,
                    code_challenge_method: 'S256',
                    scope: scopes.join(' '),
                    label,
                });
                const url = `${issuer}/cli/authorize?${q.toString()}`;
                print(`Your code: ${cliShortCode(challenge)}`);
                print(`Approve on ${new URL(issuer).host} only if the page shows this code.`);
                print('If no browser opens, visit:');
                print(`  ${url}`);
                const stop = new Promise<never>((_, reject) => {
                    timer = setTimeout(
                        () =>
                            reject(
                                new CliAuthError(
                                    'timed_out',
                                    'No approval came back in time. Run the sign-in again.'
                                )
                            ),
                        o.timeoutMs ?? 600_000
                    );
                    onAbort = () => reject(new CliAuthError('aborted', 'Sign-in stopped.'));
                    if (o.signal?.aborted) onAbort();
                    o.signal?.addEventListener('abort', onAbort, { once: true });
                });
                stop.catch(() => {});
                if (o.openBrowser !== false) await (o.openBrowser ?? openInBrowser)(url);
                const code = await Promise.race([listener.result, stop]);

                const { status, json, retryAfter } = await postJson(
                    f,
                    `${issuer}/api/auth/cli/token`,
                    {
                        grant_type: 'authorization_code',
                        client_id: CLI_CLIENT_ID,
                        code,
                        code_verifier: verifier,
                        redirect_uri: listener.redirectUri,
                    }
                );
                if (status === 401)
                    throw new CliAuthError(
                        'expired',
                        'The approval expired or was already used. Run the sign-in again.'
                    );
                if (status !== 200) throw refusalFrom(status, json, retryAfter, issuer);
                const t = tokenAnswer(json);
                const now = Date.now();
                const next: Stored = {
                    v: 1,
                    issuer,
                    api,
                    access_token: t.access_token,
                    refresh_token: t.refresh_token,
                    expires_at: now + t.expires_in * 1000,
                    scope: t.scope,
                    label,
                    signed_in_at: now,
                };
                let before: Stored | null;
                try {
                    before = await locked(async () => {
                        const prev = await read();
                        await store.write(JSON.stringify(next));
                        return prev;
                    });
                } catch (e) {
                    // Kept nowhere, the new sign-in would stay live at ochk.io and count until it idles out.
                    await postJson(f, `${issuer}/api/auth/cli/grants`, {
                        client_id: CLI_CLIENT_ID,
                        refresh_token: next.refresh_token,
                    }).catch(() => {});
                    throw e;
                }
                // The sign-in this one replaces would otherwise stay live, and count, until it idles out.
                if (before && before.refresh_token !== next.refresh_token) {
                    await postJson(f, `${issuer}/api/auth/cli/grants`, {
                        client_id: CLI_CLIENT_ID,
                        refresh_token: before.refresh_token,
                    }).catch(() => {});
                }
                return statusOf(next);
            } finally {
                if (timer) clearTimeout(timer);
                if (onAbort) o.signal?.removeEventListener('abort', onAbort);
                listener.close();
            }
        },

        async status() {
            return statusOf(await read());
        },

        accessToken,

        async fetch(path, init = {}) {
            if (!path.startsWith('/api/') || path.includes('://') || path.startsWith('//'))
                throw new CliAuthError(
                    'bad_option',
                    'Only paths under /api/ on the API are called with the sign-in.'
                );
            const call = (token: string) =>
                f(`${api}${path}`, {
                    method: init.method ?? 'GET',
                    headers: {
                        Accept: 'application/json',
                        ...(init.headers ?? {}),
                        Authorization: `Bearer ${token}`,
                    },
                    ...(init.body !== undefined ? { body: init.body } : {}),
                    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
                    redirect: 'error',
                });
            const token = await accessToken();
            const first = await call(token);
            if (first.status !== 401) return first;
            // Only ochk.app can ask for this confirmation: a new token would be refused the same way.
            const body = (await first
                .clone()
                .json()
                .catch(() => null)) as { reason?: unknown } | null;
            if (body?.reason === REPROOF_REQUIRED) return first;
            await first.body?.cancel().catch(() => {});
            return call(await refresh(token));
        },

        async signOut() {
            const before = await locked(async () => {
                const s = await read();
                await store.clear();
                return s;
            });
            if (!before) return { revoked: true };
            try {
                const { status } = await postJson(f, `${issuer}/api/auth/cli/grants`, {
                    client_id: CLI_CLIENT_ID,
                    refresh_token: before.refresh_token,
                });
                // 401: the grant had already ended, which is a sign-out done.
                return { revoked: status === 200 || status === 401 };
            } catch {
                return { revoked: false };
            }
        },
    };
}
