/**
 * `orangecheck-mcp login [--write]`, `logout` and `status`: the sign-in the server's project tools
 * use, kept on this machine by @orangecheck/me-client/cli. Run by a person in a terminal, never by
 * the MCP client. Nothing here prints a token.
 */
import { CliAuthError, cliLoginScopes, cliScopeWords, type CliSession, type CliSessionOptions } from '@orangecheck/me-client/cli';

import { loginCommand, mcpSession, otherApiWords } from './account.js';

export const ACCOUNT_COMMANDS = ['login', 'logout', 'status'] as const;
export type AccountCommand = (typeof ACCOUNT_COMMANDS)[number];

export interface CommandIo {
    out: (line: string) => void;
    err: (line: string) => void;
    env: Record<string, string | undefined>;
    /** For tests: how a session is made. */
    session?: (o: CliSessionOptions) => CliSession;
    /** For tests: how the approval page is opened. */
    openBrowser?: (url: string) => void | Promise<void>;
}

const USAGE = [
    'usage: orangecheck-mcp login [--write] [--no-browser] [--issuer <origin>] [--api <origin>]',
    '       orangecheck-mcp logout [--issuer <origin>] [--api <origin>]',
    '       orangecheck-mcp status [--issuer <origin>] [--api <origin>]',
].join('\n');

/** The issuer and API by flag, else OC_ISSUER and OC_API, else production. */
export function addresses(args: readonly string[], env: Record<string, string | undefined>): { issuer?: string; api?: string; rest: string[] } {
    const rest: string[] = [];
    let issuer = env.OC_ISSUER || undefined;
    let api = env.OC_API || undefined;
    for (let i = 0; i < args.length; i++) {
        const a = args[i]!;
        if (a === '--issuer' || a === '--api') {
            const v = args[++i];
            if (!v || v.startsWith('--')) throw new CliAuthError('bad_option', `${a} needs an origin, e.g. ${a} https://ochk.io`);
            if (a === '--issuer') issuer = v;
            else api = v;
        } else rest.push(a);
    }
    return { issuer, api, rest };
}

/** Runs one account command and returns its exit code. */
export async function runAccountCommand(cmd: AccountCommand, args: readonly string[], io: CommandIo): Promise<number> {
    try {
        const { issuer, api, rest } = addresses(args, io.env);
        const allowed = cmd === 'login' ? ['--write', '--no-browser'] : [];
        const unknown = rest.find((a) => !allowed.includes(a));
        if (unknown) {
            io.err(`orangecheck-mcp ${cmd}: unknown argument ${unknown}`);
            io.err(USAGE);
            return 2;
        }
        const session = (io.session ?? mcpSession)({ issuer, api });
        const host = new URL(session.issuer).host;

        if (cmd === 'login') {
            const s = await session.signIn({
                scopes: cliLoginScopes(rest.includes('--write')),
                app: 'orangecheck-mcp',
                print: io.err,
                openBrowser: rest.includes('--no-browser') ? false : io.openBrowser,
            });
            io.out(`Signed in to ${host} as "${s.label}". It may: ${cliScopeWords(s.scopes)}.`);
            if (s.warning) io.err(s.warning);
            io.out('Restart your MCP client, or reconnect its orangecheck server, to list the project tools.');
            return 0;
        }

        if (cmd === 'logout') {
            if (!(await session.status()).signedIn) {
                io.out(`Not signed in to ${host} on this machine.`);
                return 0;
            }
            const { revoked } = await session.signOut();
            if (revoked) {
                io.out(`Signed out: the sign-in is ended at ${host} and removed from this machine.`);
                return 0;
            }
            io.err(`Removed from this machine, but ${host} could not be told. Revoke it on ochk.app under Account, Command-line access.`);
            return 1;
        }

        const s = await session.status();
        if (!s.signedIn) {
            io.out(`Not signed in to ${host}. Run: ${loginCommand(session)}`);
            return 1;
        }
        io.out(`Signed in to ${host} as "${s.label}" since ${new Date(s.signedInAt ?? 0).toISOString()}.`);
        io.out(`It may: ${cliScopeWords(s.scopes)}.`);
        if (s.madeFor && s.madeFor !== session.api) {
            io.err(otherApiWords(s.madeFor, session));
            return 1;
        }
        io.out(`Project calls go to ${new URL(session.api).host}. Kept in the ${s.storedIn === 'keychain' ? 'system keychain' : 'file store'}.`);
        if (s.warning) io.err(s.warning);
        return 0;
    } catch (err) {
        if (err instanceof CliAuthError) {
            io.err(err.message);
            return 1;
        }
        throw err;
    }
}
