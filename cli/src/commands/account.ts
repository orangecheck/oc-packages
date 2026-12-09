/**
 * `oc login [--write]`, `oc logout`, `oc status`: the sign-in `oc me test-fire` uses, kept on this
 * machine by @orangecheck/me-client/cli. orangecheck-mcp keeps the same one for the same sign-in
 * host, so signing in with either replaces (and ends) the sign-in the other made. Nothing here
 * prints a token.
 */
import { CliAuthError, cliLoginScopes, cliScopeWords, cliSession, DEFAULT_API, DEFAULT_ISSUER, type CliSession } from '@orangecheck/me-client/cli';

import { die, exitWithJson } from '../util';

export interface Where {
    issuer?: string;
    api?: string;
    /** For tests: the session to use instead of the one these addresses name. */
    session?: CliSession;
}

/** The session for the issuer and API by flag, else OC_ISSUER and OC_API, else production. */
export function sessionFor(o: Where): CliSession {
    if (o.session) return o.session;
    try {
        return cliSession({
            issuer: o.issuer ?? (process.env.OC_ISSUER || undefined),
            api: o.api ?? (process.env.OC_API || undefined),
        });
    } catch (err) {
        if (err instanceof CliAuthError) die(err.message);
        throw err;
    }
}

const host = (origin: string) => new URL(origin).host;

/** The command that signs in again for this issuer and API, flags only where they are not the defaults. */
export function loginCommand(session: Pick<CliSession, 'issuer' | 'api'>, write = false): string {
    const flags = [
        write ? ' --write' : '',
        session.issuer !== DEFAULT_ISSUER ? ` --issuer ${session.issuer}` : '',
        session.api !== DEFAULT_API ? ` --api ${session.api}` : '',
    ].join('');
    return `oc login${flags}`;
}

function failed(err: unknown, json?: boolean): never {
    if (!(err instanceof CliAuthError)) throw err;
    if (json) exitWithJson({ ok: false, error: err.reason, message: err.message }, 1);
    die(err.message);
}

interface LoginOpts extends Where {
    write?: boolean;
    browser?: boolean;
    /** For tests: how the approval page is opened. */
    openBrowser?: (url: string) => void | Promise<void>;
}

export async function runLogin(opts: LoginOpts): Promise<void> {
    const session = sessionFor(opts);
    try {
        const s = await session.signIn({
            scopes: cliLoginScopes(Boolean(opts.write)),
            app: 'oc',
            print: (line) => process.stderr.write(`${line}\n`),
            openBrowser: opts.browser === false ? false : opts.openBrowser,
        });
        process.stdout.write(`✓ signed in to ${host(session.issuer)} as "${s.label}"\n`);
        process.stdout.write(`  it may: ${cliScopeWords(s.scopes)}\n`);
        if (s.warning) process.stderr.write(`${s.warning}\n`);
    } catch (err) {
        failed(err);
    }
}

export async function runLogout(opts: Where): Promise<void> {
    const session = sessionFor(opts);
    try {
        if (!(await session.status()).signedIn) {
            process.stdout.write(`not signed in to ${host(session.issuer)} on this machine\n`);
            return;
        }
        const { revoked } = await session.signOut();
        if (!revoked) {
            process.stderr.write(
                `Removed from this machine, but ${host(session.issuer)} could not be told. Revoke it on ochk.app under Account, Command-line access.\n`
            );
            process.exit(1);
        }
        process.stdout.write(`✓ signed out: the sign-in is ended at ${host(session.issuer)} and removed from this machine\n`);
    } catch (err) {
        failed(err);
    }
}

export async function runStatus(opts: Where & { json?: boolean }): Promise<void> {
    const session = sessionFor(opts);
    let s;
    try {
        s = await session.status();
    } catch (err) {
        failed(err, opts.json);
    }
    const otherApi = s.signedIn && s.madeFor !== undefined && s.madeFor !== session.api;
    if (opts.json) {
        const { signedIn, issuer, api, madeFor, scopes, label, signedInAt, storedIn } = s;
        exitWithJson({ ok: true, signedIn, issuer, api, madeFor, scopes, label, signedInAt, storedIn }, signedIn && !otherApi ? 0 : 1);
    }
    if (!s.signedIn) {
        process.stdout.write(`not signed in to ${host(session.issuer)}. Run: ${loginCommand(session)}\n`);
        process.exit(1);
    }
    process.stdout.write(`signed in to ${host(session.issuer)} as "${s.label}" since ${new Date(s.signedInAt ?? 0).toISOString()}\n`);
    process.stdout.write(`  it may: ${cliScopeWords(s.scopes)}\n`);
    if (otherApi) {
        process.stderr.write(
            `The sign-in kept here was made for ${s.madeFor}, not ${session.api}, so project calls are not sent. To use ${session.api}, run: ${loginCommand(session)}\n`
        );
        process.exit(1);
    }
    process.stdout.write(`  project calls go to ${host(session.api)}; kept in the ${s.storedIn === 'keychain' ? 'system keychain' : 'file store'}\n`);
    if (s.warning) process.stderr.write(`${s.warning}\n`);
}
