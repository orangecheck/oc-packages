import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { mcpSession, type Account } from './account.js';
import { ACCOUNT_COMMANDS, addresses, runAccountCommand, type AccountCommand } from './commands.js';
import { Docs } from './docs.js';
import { VERSION } from './http.js';
import { createServer } from './server.js';

const [arg, ...rest] = process.argv.slice(2);
if (arg === '--version' || arg === '-v') {
    process.stdout.write(`${VERSION}\n`);
    process.exit(0);
}
if (arg === '--help' || arg === '-h') {
    process.stdout.write(
        [
            `orangecheck-mcp ${VERSION}: the orangecheck MCP server, over stdio.`,
            '',
            'An MCP client starts it; it is not run by hand. For example:',
            '  claude mcp add orangecheck -- npx -y @orangecheck/mcp',
            '',
            'To manage your projects from the agent, sign this machine in first:',
            '  npx -y @orangecheck/mcp login            read your projects and balance',
            '  npx -y @orangecheck/mcp login --write    and create test projects and change them',
            '  npx -y @orangecheck/mcp status',
            '  npx -y @orangecheck/mcp logout',
            'login opens ochk.io in your browser; --no-browser only prints the address.',
            'OC_ISSUER and OC_API (or --issuer and --api) point it at another sign-in host and API.',
            '',
            'Docs: https://ochk.io/docs/integration/mcp',
            '',
        ].join('\n')
    );
    process.exit(0);
}

if ((ACCOUNT_COMMANDS as readonly string[]).includes(arg ?? '')) {
    const code = await runAccountCommand(arg as AccountCommand, rest, {
        out: (line) => process.stdout.write(`${line}\n`),
        err: (line) => process.stderr.write(`${line}\n`),
        env: process.env,
    });
    process.exit(code);
}

// Served over stdio from here on: stdout carries the protocol, so nothing else is written to it.
let account: Account | undefined;
try {
    const { issuer, api } = addresses([], process.env);
    const session = mcpSession({ issuer, api });
    account = { session, status: await session.status() };
} catch (err) {
    process.stderr.write(`orangecheck-mcp: the sign-in could not be read, so only the docs tools are listed: ${err instanceof Error ? err.message : String(err)}\n`);
}

// One docs cache for the process: every connection reads llms-full.txt once a while, not once per call.
const docs = new Docs({ fetch: (input, init) => fetch(input, init) });

serveStdio(() => createServer({ docs, account }), {
    onerror: (err) => process.stderr.write(`orangecheck-mcp: ${err.message}\n`),
});
