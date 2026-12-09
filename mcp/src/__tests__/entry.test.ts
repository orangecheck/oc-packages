// @vitest-environment node
// The built entry, run as a terminal or an MCP client runs it: the sessions it makes itself name
// orangecheck-mcp too. CI builds before it tests; locally, run `yarn build` first.
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterEach, describe, expect, it } from 'vitest';

import { mcpSession } from '../account.js';
import { runAccountCommand } from '../commands.js';
import { USER_AGENT } from '../http.js';
import { fakeIssuer, type FakeIssuer } from './cli-fake-issuer.js';

const bin = fileURLToPath(new URL('../../dist/cli.js', import.meta.url));
const run = promisify(execFile);

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
    await Promise.all(closers.splice(0).map((c) => c()));
});

/** A fake issuer, and a home holding a file sign-in to it, made in this process. */
async function signedIn(): Promise<{ fake: FakeIssuer; env: Record<string, string> }> {
    expect(existsSync(bin), 'run `yarn build` first: this runs dist/cli.js').toBe(true);
    const fake = await fakeIssuer();
    closers.push(() => fake.close());
    const home = mkdtempSync(join(tmpdir(), 'mcp-entry-'));
    const config = join(home, '.config');
    const io = {
        out: () => {},
        err: () => {},
        env: {},
        session: () => mcpSession({ issuer: fake.origin, api: fake.origin, store: 'file', configDir: join(config, 'orangecheck') }),
        openBrowser: (url: string) => fake.browser(url),
    };
    expect(await runAccountCommand('login', ['--write'], io)).toBe(0);
    fake.seen.length = 0;
    // No secret-tool on this PATH, so the entry's default store finds the file and never the real keychain.
    const env = { HOME: home, XDG_CONFIG_HOME: config, PATH: dirname(process.execPath), OC_ISSUER: fake.origin, OC_API: fake.origin };
    return { fake, env };
}

describe('dist/cli.js', () => {
    it('logout, through the default session, names orangecheck-mcp', async () => {
        const { fake, env } = await signedIn();
        const { stdout } = await run(process.execPath, [bin, 'logout'], { env });
        expect(stdout).toMatch(/^Signed out: the sign-in is ended at 127\.0\.0\.1:\d+ and removed from this machine\.$/m);
        expect(fake.seen).toEqual([{ what: 'logout', ua: USER_AGENT, type: 'application/json' }]);
        expect([...fake.grants.values()][0]!.ended).toBe('logout');
    });

    it('serving over stdio, a project tool calls the API as orangecheck-mcp', async () => {
        const { fake, env } = await signedIn();
        const transport = new StdioClientTransport({ command: process.execPath, args: [bin], env, stderr: 'ignore' });
        const client = new Client({ name: 'entry-test', version: '0.0.0' });
        await client.connect(transport);
        closers.push(() => client.close());
        const res = await client.callTool({ name: 'list_projects', arguments: {} });
        expect(res.isError).toBeFalsy();
        expect(fake.seen).toEqual([{ what: 'GET /api/me/projects', ua: USER_AGENT, type: undefined }]);
    });
});
