import { describe, expect, it } from 'vitest';

import { Docs } from '../docs.js';
import { buildGuide, STACKS } from '../guide.js';
import { fixture, replay, respond } from './replay.js';

/** Each fenced block in the guide, fences included. */
function fencedBlocks(md: string): string[] {
    return [...md.matchAll(/^(`{3,})[^\n]*\n[\s\S]*?\n\1$/gm)].map((m) => m[0]);
}

describe('integration_guide', () => {
    it.each(STACKS)('%s: every step resolves, and every code block is copied verbatim from the page it cites', async (stack) => {
        const guide = await buildGuide(new Docs({ fetch: replay().fetch }), stack);
        expect(guide.missing).toEqual([]);
        expect(guide.text).not.toContain('WARNING');

        // Split on Source lines: every block below one must be in that page, character for character.
        const parts = guide.text.split(/^Source: /m).slice(1);
        expect(parts.length).toBeGreaterThan(4);
        let checked = 0;
        for (const part of parts) {
            const url = part.slice(0, part.indexOf('\n'));
            const route = new URL(url).pathname.replace(/^\/docs/, '');
            const page = fixture(`docs/pages${route}.md`);
            const body = part.split(/^## /m)[0]!;
            for (const block of fencedBlocks(body)) {
                expect(page, `${url}: ${block.slice(0, 80)}`).toContain(block);
                checked++;
            }
        }
        expect(checked).toBeGreaterThan(2);
    });

    it('nextjs-pages follows the quickstart step by step, ending with the domain and the checklist', async () => {
        const g = await buildGuide(new Docs({ fetch: replay().fetch }), 'nextjs-pages');
        const titles = [...g.text.matchAll(/^## \d+\. (.+)$/gm)].map((m) => m[1]);
        expect(titles).toEqual([
            'Create a project and put its key and signing secret in your server environment',
            'Install the client',
            'Add the sign-in button and send the token to your server',
            'Keep the token in an httpOnly cookie, and sign out',
            'Check the session on every request',
            'Choose who can sign in',
            'Verify your domain',
            'Check it before real people sign in',
        ]);
        expect(g.text).toContain('Source: https://ochk.io/docs/me/quickstart#2--add-the-sign-in-button');
        expect(g.text).toContain('Source: https://ochk.io/docs/me/quickstart#5--verify-your-domain');
        expect(g.text).toContain('Source: https://ochk.io/docs/me/quickstart#check-it-before-real-people-sign-in');
        expect(g.text).toContain('// Next.js Pages · pages/api/auth/me.ts');
        expect(g.text).toContain("headers: { Authorization: `Bearer ${token}` },");
        expect(g.text).toContain('if (token) await revokeToken(token);');
        expect(g.text).toContain('`OC_SIGNING_SECRET`');
        expect(g.text).toContain('oc-verify=<token>');
        expect(g.text).toContain('**Every site**');
        expect(g.text).not.toContain('ocAuthExpress({');
        expect(g.text).not.toContain('app/api/auth/session/route.ts');
    });

    it('nextjs-app takes the App Router routes, and no Pages Router one', async () => {
        const g = await buildGuide(new Docs({ fetch: replay().fetch }), 'nextjs-app');
        expect(g.text).toContain('// Next.js App Router · app/api/auth/session/route.ts');
        expect(g.text).toContain('// Next.js App Router · app/api/auth/me/route.ts');
        expect(g.text).toContain('The Next.js App Router has no wrapper.');
        expect(g.text).not.toContain('pages/api/auth/');
    });

    it('express and hono read the token from the header in their own routes', async () => {
        const express = await buildGuide(new Docs({ fetch: replay().fetch }), 'express');
        expect(express.text).toContain("const token = (req.get('authorization') ?? '').replace(/^Bearer\\s+/i, '');");
        expect(express.text).not.toContain("c.req.header('authorization')");
        const hono = await buildGuide(new Docs({ fetch: replay().fetch }), 'hono');
        expect(hono.text).toContain("c.req.header('authorization')");
        expect(hono.text).not.toContain("req.get('authorization')");
    });

    it('python takes the FastAPI sign-in routes from the Python SDK page', async () => {
        const g = await buildGuide(new Docs({ fetch: replay().fetch }), 'python');
        expect(g.text).toContain('Source: https://ochk.io/docs/sdk/python#sign-in-fastapi');
        expect(g.text).toContain("@app.post('/api/auth/session')");
        expect(g.text).toContain("@app.delete('/api/auth/session')");
    });

    it('godot carries the whole script and both servers', async () => {
        const g = await buildGuide(new Docs({ fetch: replay().fetch }), 'godot');
        expect(g.text).toContain('class_name OrangecheckSignIn');
        expect(g.text).toContain('exchangeNativeCode');
        expect(g.text).toContain('exchange_native_code(');
    });

    it('says which excerpt is gone when the docs change, and writes nothing in its place', async () => {
        const qs = fixture('docs/pages/me/quickstart.md').replace(/```ts\n\/\/ Next\.js Pages · pages\/api\/auth\/me\.ts[\s\S]*?\n```\n/, '');
        const { fetch } = replay({ 'https://ochk.io/docs/me/quickstart.md': respond(200, qs) });
        const g = await buildGuide(new Docs({ fetch }), 'nextjs-pages');
        expect(g.missing).toEqual(['https://ochk.io/docs/me/quickstart#3--check-the-session-on-your-server: a code block with "pages/api/auth/me.ts"']);
        expect(g.text.startsWith('WARNING: 1 excerpt could not be found')).toBe(true);
        expect(g.text).toContain('no longer has a code block with "pages/api/auth/me.ts". Read that section instead.');
        expect(g.text).not.toContain('withOcAuth(\n    async (req, res)');
    });

    it('says a page could not be read', async () => {
        const { fetch } = replay({ 'https://ochk.io/docs/integration/sign-in-button.md': respond(502, 'bad gateway') });
        const g = await buildGuide(new Docs({ fetch }), 'python');
        expect(g.missing).toEqual(['https://ochk.io/docs/integration/sign-in-button: https://ochk.io/docs/integration/sign-in-button.md answered 502.']);
        expect(g.text).toContain('> Could not read https://ochk.io/docs/integration/sign-in-button:');
    });
});
