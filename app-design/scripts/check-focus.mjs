#!/usr/bin/env node
/*
 * The keyboard, in Chrome, with real key presses:
 *
 * - A field in focus has an edge of 3:1 or more against the card and the
 *   page, in light and dark, one styled inline too, and no second ring; so
 *   does a composite field's box (chips and a bare input) while focus is
 *   inside it. An invalid one keeps its red. Under forced colours a field
 *   keeps an outline.
 * - A field's placeholder is 4.5:1 on the field, in light and dark, one
 *   styled inline too: it is read as text.
 * - On the orange closing band the focus ring is ink, not orange on orange.
 * - A SplitBar on the band: each segment and legend square stands out from
 *   the orange at 3:1, by its fill or its ring.
 * - The sign-in page's first stop skips to the ceremony; every shell's skip
 *   link (AppShell's too) puts focus on its main, and so does a site's own
 *   plain <main>, even on a page that handles its own hash. On a desk,
 *   AppShell's next stop is the account bar, then the sidebar.
 * - A code block's scroll area and a tab's panel ring when reached; a
 *   focused control never sits under a sticky bar, nor under the next
 *   stacked card: StackCards brings the card with the keyboard's focus up
 *   over it, upright and opaque.
 * - A link to a section (a heading, a block, a docs row, a step) brings it
 *   up where the page's scroll-padding leaves it, under the site's, the
 *   docs' or an app's bar and no lower: nothing in the package's source sets
 *   a scroll-margin to add to that padding. src/vitest is not read: it ships
 *   to a site's test runner, never to a page, and names the rule it checks.
 *   A planted src proves the scan still finds one in a component or a
 *   stylesheet.
 * - The docs sidebar's open section closes from its own button.
 * - A dialog opened without a Trigger (confirm(), a dialog or sheet opened
 *   from state) hands focus back to what opened it.
 * - A page shortcut ("/") waits while a menu is open; ⌘K/Ctrl-K still toggles
 *   search from its own field. Focus is back on a dialog's opener within a
 *   frame of it closing.
 * - A message to sign, selected by hand (a range, a drag) and copied, is the
 *   exact bytes, its final LF too; a part selection copies as the browser
 *   would; the kept newline draws no line.
 * - Tab past a toast goes on to the page, not back to where it came from;
 *   sonner's alt+T still returns there.
 * - A highlighted menu or select item stands out from its neighbours at 3:1.
 * - A select's open list has the name its trigger has: from aria-label,
 *   aria-labelledby or its field's label.
 * - A tab pressed with the mouse shows no ring; one reached by the keyboard does.
 * - Shift+Tab back through a docs table scrolled right brings each link, its
 *   ring included, inside the table's box.
 * - The theme switch changes the page's colours at once, not as a fade, and
 *   leaves transitions as they were, as does the system turning dark while
 *   the page is open; the package's ThemeProvider puts no stylesheet in as
 *   it mounts.
 * - Signed out, "Get an account" (ToolShell's slot, AccountCta, SessionAccount)
 *   links ochk.io's sign-in returning to the page it is on, fragment left
 *   off, and follows a client-side move; never ochk.app. Hydrating a
 *   server's HTML, the session's under its provider as on the docs, too.
 *
 * Run after `yarn build`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import { bundle, COLOUR_KIT, compileCss, findChrome, pkg, writePage } from './browser.mjs';

process.env.NODE_ENV = 'production';
const require = createRequire(import.meta.url);
if (!existsSync(join(pkg, 'dist/chrome.js'))) {
    console.error('✗ focus: dist is missing; run yarn build first');
    process.exit(1);
}
const chrome = findChrome();
if (!chrome) {
    console.error('✗ focus: no Chrome found; set OCA_CHROME to one');
    process.exit(1);
}

let failures = 0;
let checks = 0;
const check = (ok, msg) => {
    checks++;
    if (!ok) {
        console.error(`✗ focus: ${msg}`);
        failures++;
    }
};
const show = (v) => JSON.stringify(v);

const src = (f) => join(pkg, 'src', f);
const SIGNED = 'oc-lock binding v3\naddress: bc1q9h7gaw6m5x7dqcz0l4s3n2u4kq8r0vjz5e3w7t\nid: 86020d78db788237e9f0c1b2a3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a85eeb1c\n';
const dir = mkdtempSync(join(tmpdir(), 'app-design-focus-'));
try {
    const mount = (imports, jsx) => `${imports}\nimport { createRoot } from 'react-dom/client';\ncreateRoot(document.getElementById('root')).render(${jsx});\n`;
    const clients = {
        dialogs: mount(
            `import { useState } from 'react';\n` +
                `import { DialogHost, confirm } from '${src('primitives/dialogs.tsx')}';\n` +
                `import { Dialog, DialogContent, DialogTitle, Sheet, SheetContent, SheetTitle } from '${src('primitives/overlay.tsx')}';\n` +
                `function Page() {\n` +
                `  const [d, setD] = useState(false);\n` +
                `  const [s, setS] = useState(false);\n` +
                `  return <div className="flex gap-4 p-6">\n` +
                `    <DialogHost />\n` +
                `    <button id="ask" onClick={() => confirm({ title: 'Delete this stamp?', confirmLabel: 'Delete' }).then((v) => (window.__answer = v))}>Delete</button>\n` +
                `    <button id="details" onClick={() => setD(true)}>Details</button>\n` +
                `    <button id="sheet" onClick={() => setS(true)}>Filters</button>\n` +
                `    <Dialog open={d} onOpenChange={setD}><DialogContent aria-describedby={undefined}><DialogTitle>Details</DialogTitle></DialogContent></Dialog>\n` +
                `    <Sheet open={s} onOpenChange={setS}><SheetContent aria-describedby={undefined}><SheetTitle>Filters</SheetTitle></SheetContent></Sheet>\n` +
                `  </div>;\n` +
                `}`,
            '<Page />'
        ),
        toasts: mount(
            `import { useEffect } from 'react';\n` +
                `import { Toaster, toast } from '${src('primitives/toast.tsx')}';\n` +
                `function Page() {\n` +
                `  useEffect(() => { toast('Saved', { duration: Infinity, action: { label: 'Undo', onClick() {} } }); }, []);\n` +
                `  return <div className="p-6"><button id="before">Before</button><Toaster /><button id="after">After</button></div>;\n` +
                `}`,
            '<Page />'
        ),
        menus: mount(
            `import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '${src('primitives/overlay.tsx')}';\n` +
                `import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '${src('primitives/form.tsx')}';\n` +
                `const which = new URLSearchParams(location.search).get('m');`,
            `which === 'select'\n` +
                `  ? <div className="p-6"><Select defaultOpen><SelectTrigger id="sel"><SelectValue placeholder="Network" /></SelectTrigger><SelectContent><SelectItem value="a">Mainnet</SelectItem><SelectItem value="b">Signet</SelectItem><SelectItem value="c">Testnet4</SelectItem></SelectContent></Select></div>\n` +
                `  : <div className="p-6"><DropdownMenu modal={false}><DropdownMenuTrigger id="menu">Actions</DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem>Rename</DropdownMenuItem><DropdownMenuItem>Copy link</DropdownMenuItem><DropdownMenuItem>Forget</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div>`
        ),
        // A select named each way a page names one: aria-label, aria-labelledby, and a Field's label (Optional too).
        selects: mount(
            `import { Field, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '${src('primitives/form.tsx')}';\n` +
                `const items = <SelectContent><SelectItem value="a">Mainnet</SelectItem><SelectItem value="b">Signet</SelectItem></SelectContent>;`,
            `<div className="flex flex-col gap-6 p-6">` +
                `<Select><SelectTrigger aria-label="Show" data-s="label"><SelectValue placeholder="All" /></SelectTrigger>{items}</Select>` +
                `<div><span id="fed">Federation</span><Select><SelectTrigger aria-labelledby="fed" data-s="labelledby"><SelectValue placeholder="All" /></SelectTrigger>{items}</Select></div>` +
                `<Field label="Bitcoin network" optional><Select><SelectTrigger data-s="field"><SelectValue placeholder="Pick one" /></SelectTrigger>{items}</Select></Field>` +
                `</div>`
        ),
        tabs: mount(
            `import { Tabs, TabsList, TabsTrigger, TabsContent } from '${src('primitives/tabs.tsx')}';`,
            `<div className="p-6"><Tabs defaultValue="a"><TabsList>{['a', 'b', 'c'].map((v) => <TabsTrigger key={v} value={v} id={'t-' + v}>{'Tab ' + v}</TabsTrigger>)}</TabsList>{['a', 'b', 'c'].map((v) => <TabsContent key={v} value={v}>{'Panel ' + v}</TabsContent>)}</Tabs></div>`
        ),
        docsnav: mount(
            `import { DocsNav } from '${src('chrome/docs-shell.tsx')}';\n` +
                `const sections = [{ label: 'Getting started', items: [{ href: '/docs', label: 'Overview' }, { href: '/docs/quickstart', label: 'Quickstart' }] }, { label: 'Reference', items: [{ href: '/docs/api', label: 'API' }] }];`,
            `<div className="w-64 p-6"><DocsNav sections={sections} current="/docs/quickstart" /></div>`
        ),
        hotkeys: mount(
            `import { SearchDialog } from '${src('components/search.tsx')}';\n` +
                `import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '${src('primitives/overlay.tsx')}';`,
            `<div className="flex gap-4 p-6"><SearchDialog onQuery={() => []} /><DropdownMenu modal={false}><DropdownMenuTrigger id="sites">All orangecheck sites</DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem>stamp</DropdownMenuItem><DropdownMenuItem>vote</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div>`
        ),
        // A message to sign that ends in LF (lock's binding statement), beside the same lines without it.
        signing: mount(
            `import { SignMessage } from '${src('components/verify.tsx')}';\n` +
                `import { CodeBlock } from '${src('components/code-block.tsx')}';\n` +
                `const SIGNED = ${JSON.stringify(SIGNED)};`,
            `<div className="mx-auto flex max-w-[40rem] flex-col gap-6 p-4"><div data-sign=""><SignMessage address="bc1q9h7gaw6m5x7dqcz0l4s3n2u4kq8r0vjz5e3w7t" message={SIGNED} onSignature={() => {}} /></div>` +
                `<div data-nolf=""><CodeBlock code={SIGNED.slice(0, -1)} caption="Message to sign" wrap /></div><div data-lf=""><CodeBlock code={SIGNED} caption="Message to sign" wrap /></div></div>`
        ),
        // Numbered cards that stack as the page scrolls, each ending in a link, as ochk.app's home stacks its steps.
        stack: mount(
            `import { StackCards } from '${src('motion/stack-cards.tsx')}';`,
            `<div><div style={{ height: 200 }} /><StackCards top="1rem">{[1, 2, 3].map((n) => <div key={n} className="flex flex-col justify-end bg-card p-6" style={{ height: 500 }}><a href={'#card-' + n} data-card={n}>{'The link in card ' + n}</a></div>)}</StackCards><div style={{ height: 2400 }} /></div>`
        ),
        ownmain: mount(`import { SkipLink } from '${src('chrome/site.tsx')}';`, `<><SkipLink /><header><a href="/">Home</a></header><main id="main-content"><p>The page</p><a href="/next">Next</a></main></>`),
        // A page that handles its own hash, as Swagger UI does: the browser never moves focus for the link.
        hashpage: mount(
            `import { SkipLink } from '${src('chrome/site.tsx')}';\n` +
                `document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[href^="#"]'); if (a) e.preventDefault(); }, true);`,
            `<><SkipLink /><header><a href="/">Home</a></header><main id="main-content"><p>The API</p><a href="/next">Next</a></main></>`
        ),
        // A code block wider than its well, and tabs whose panel takes focus.
        panes: mount(
            `import { CodeBlock } from '${src('components/code-block.tsx')}';\n` +
                `import { Tabs, TabsList, TabsTrigger, TabsContent } from '${src('primitives/tabs.tsx')}';`,
            `<div className="flex max-w-md flex-col gap-6 p-6"><CodeBlock lang="bash" code={'curl -s https://stamp.ochk.io/api/v1/stamps/86020d78db788237e9f0c1b2a3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a85eeb1c | jq .envelope.signature'} />` +
                `<Tabs defaultValue="a"><TabsList><TabsTrigger value="a" id="ta">Envelope</TabsTrigger><TabsTrigger value="b">Proof</TabsTrigger></TabsList><TabsContent value="a" id="pa"><p>The envelope, as published.</p></TabsContent><TabsContent value="b"><p>The proof.</p></TabsContent></Tabs>` +
                // A caption with code in it, with and without a label: only a string names the code.
                `<CodeBlock lang="bash" label="Check a stamp with curl" caption={<>Check a stamp with <code>curl</code></>} code={'curl -s https://stamp.ochk.io/api/v1/stamps/86020d78db788237e9f0c1b2a3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a85eeb1c | jq .envelope.signature'} />` +
                `<CodeBlock lang="bash" caption={<>Check a stamp with <code>curl</code></>} code={'curl -s https://stamp.ochk.io/api/v1/stamps/86020d78db788237e9f0c1b2a3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a85eeb1c | jq .envelope.signature'} /></div>`
        ),
        // A docs table wider than its column, links in its second and last columns.
        widetable: mount(
            `import { MdxTable } from '${src('components/docs.tsx')}';`,
            `<div className="w-[40rem] p-6"><MdxTable><thead><tr><th>Property</th><th>Type</th><th>Description</th><th>Defined in</th></tr></thead><tbody>{['FederationRevocationEnvelope', 'FederationDelegationEnvelope', 'RevocationEnvelope'].map((t, i) => <tr key={t}><td>{'revocations' + i}</td><td><a href={'#' + t}>{t}</a></td><td style={{ minWidth: '36rem' }}>Revocations to check (kind-30085 by #t with the delegation id): federation revocations, and the agent's own.</td><td><a href={'#src' + i}>{'agent-core/src/federation.ts:23' + i}</a></td></tr>)}</tbody></MdxTable></div>`
        ),
        // The theme switch under the package's provider, beside a swatch that fades its colours; style elements put in while it mounts are counted.
        themes: mount(
            `import { ThemeProvider, ThemeToggle, useTheme } from '${src('chrome/app-shell.tsx')}';\n` +
                `function Own() { const { resolvedTheme, setTheme } = useTheme(); return <button id="own" onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}>Mode</button>; }\n` +
                `window.__sheets = 0;\n` +
                `new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n.nodeName === 'STYLE') window.__sheets++; }).observe(document.head, { childList: true });`,
            `<ThemeProvider defaultTheme="light"><div className="flex items-center gap-4 p-6"><div id="swatch" className="size-10 bg-background text-foreground transition-colors duration-700">Aa</div><ThemeToggle /><Own /></div><details id="acc"><summary>More</summary><a id="tucked" href="#t" className="text-foreground transition-colors duration-700">Tucked away</a></details></ThemeProvider>`
        ),
        // The provider following the system's mode, beside the same swatch.
        themesys: mount(
            `import { ThemeProvider } from '${src('chrome/app-shell.tsx')}';`,
            `<ThemeProvider><div className="p-6"><div id="swatch" className="size-10 bg-background text-foreground transition-colors duration-700">Aa</div></div></ThemeProvider>`
        ),
        // The signed-out account phrase three ways, with no sign-in address given: each must link ochk.io's sign-in, returning here.
        familysignin: mount(
            `import { SessionAccountView } from '${src('chrome/account.tsx')}';\n` +
                `import { AccountCta } from '${src('chrome/site.tsx')}';\n` +
                `import { SessionAccount } from '${src('session/index.tsx')}';`,
            `<div className="flex gap-4 p-6"><div data-a="view"><SessionAccountView state="out" signInLabel="Get an account" /></div><div data-a="cta"><AccountCta /></div><div data-a="session"><SessionAccount signInLabel="Get an account" /></div></div>`
        ),
        // The same three hydrating a server's HTML, the session's under its provider, as a docs page has them.
        familyhydrate:
            `import { hydrateRoot } from 'react-dom/client';\nimport { Tree } from './familyhydrate-tree.jsx';\n` +
            `hydrateRoot(document.getElementById('root'), <Tree />);\n`,
    };
    writeFileSync(
        join(dir, 'familyhydrate-tree.jsx'),
        `import { OcSessionProvider } from '@orangecheck/auth-client';\n` +
            `import { SessionAccountView } from '${src('chrome/account.tsx')}';\n` +
            `import { AccountCta } from '${src('chrome/site.tsx')}';\n` +
            `import { SessionAccount } from '${src('session/index.tsx')}';\n` +
            `export const Tree = () => <OcSessionProvider><div className="flex gap-4 p-6"><div data-a="view"><SessionAccountView state="out" signInLabel="Get an account" /></div><div data-a="cta"><AccountCta /></div><div data-a="session"><SessionAccount signInLabel="Get an account" /></div></div></OcSessionProvider>;\n`
    );
    bundle(dir, clients);
    compileCss(dir, Object.keys(clients));
    const client = (name, q = '') => writePage(dir, name, '<div id="root"></div>', { script: `<script>${COLOUR_KIT}</script><script src="${name}.js"></script>` }) + q;
    // Its HTML as a server renders it: in Node, with no window.
    writeFileSync(join(dir, 'familyhydrate-server.jsx'), `import { renderToString } from 'react-dom/server';\nimport { Tree } from './familyhydrate-tree.jsx';\nprocess.stdout.write(renderToString(<Tree />));\n`);
    require('esbuild').buildSync({
        entryPoints: [join(dir, 'familyhydrate-server.jsx')],
        outfile: join(dir, 'familyhydrate-server.cjs'),
        bundle: true,
        loader: { '.png': 'base64' },
        platform: 'node',
        format: 'cjs',
        jsx: 'automatic',
        nodePaths: [join(pkg, 'node_modules')],
        define: { 'process.env.NODE_ENV': '"production"' },
        logLevel: 'error',
    });
    const served = spawnSync(process.execPath, [join(dir, 'familyhydrate-server.cjs')], { encoding: 'utf8' });
    if (served.status !== 0) throw new Error(`familyhydrate: the server render failed\n${served.stderr}`);
    // The session check answers signed out, as ochk.io does for a stranger.
    const hydrated = (q) =>
        writePage(dir, 'familyhydrate', `<div id="root">${served.stdout}</div>`, {
            script: `<script>window.fetch = () => Promise.resolve(new Response('{}', { status: 401 }));</script><script src="familyhydrate.js"></script>`,
        }) + q;

    // Server-rendered pages: fields, the band, the sign-in frame, the shells.
    const { createElement: h } = require('react');
    const { renderToStaticMarkup } = require('react-dom/server');
    const P = require(join(pkg, 'dist/primitives.js'));
    const C = require(join(pkg, 'dist/components.js'));
    const Ch = require(join(pkg, 'dist/chrome.js'));
    const ssr = (name, el) => writePage(dir, name, renderToStaticMarkup(el), { script: `<script>${COLOUR_KIT}</script>` });
    const fields = ssr(
        'fields',
        h(
            'div',
            { className: 'flex flex-col gap-4 bg-background p-6' },
            h(P.Input, { 'data-f': 'input', placeholder: 'bc1q…' }),
            h(P.Textarea, { 'data-f': 'textarea', placeholder: 'A note' }),
            h(P.Select, null, h(P.SelectTrigger, { 'data-f': 'select' }, h(P.SelectValue, { placeholder: 'Network' }))),
            // A field styled inline, as the sign-in ceremony styles its own: the focus look still wins.
            h('input', { 'data-f': 'inline', 'data-oca-field': '', placeholder: 'you@example.com', style: { border: '1px solid var(--input)', borderRadius: 12, padding: '10px 14px', background: 'var(--card)' } }),
            // A composite field, as vault's tags are: chips and a bare input in one bordered box.
            h(
                'div',
                { 'data-oca-field-group': '', className: 'flex flex-wrap items-center gap-2 rounded-xl border border-input bg-card px-3 py-2' },
                h('span', { className: 'inline-flex items-center gap-1 rounded-full bg-muted px-2' }, 'bitcoin', h('button', { type: 'button', 'data-f': 'group', 'aria-label': 'Remove bitcoin' }, '×')),
                h('input', { 'data-f': 'group-input', 'aria-label': 'Tags', className: 'min-w-0 flex-1 bg-transparent outline-none' })
            ),
            h(P.Input, { 'data-f': 'invalid', 'aria-invalid': true, defaultValue: 'not an address' })
        )
    );
    const band = ssr(
        'band',
        h(C.Section, { tone: 'brand' }, h('p', null, h('a', { href: '/docs', 'data-b': 'link' }, 'Read the docs')), h(P.Button, { 'data-b': 'button' }, 'Get an account'))
    );
    // A SplitBar where the site puts one: on the orange band, a share of each tone.
    const split = ssr(
        'split',
        h(
            C.Section,
            { tone: 'brand' },
            h(C.SplitBar, {
                segments: [
                    { pct: 80, label: 'Goes to the person', tone: 'card' },
                    { pct: 20, label: 'orangecheck keeps this', tone: 'ink' },
                ],
            })
        )
    );
    const signin = ssr('signin', h(Ch.SignInFrame, { title: 'Sign in', protocol: 'stamp' }, h('input', { 'data-ceremony': '', 'aria-label': 'Email' })));
    // Every dark or orange ground, a Card tone, a band and the sign-in frame's ink panel, with what
    // a page puts on it: a MonoLabel, a muted line, a card raised on it (its text and its muted line)
    // and a secondary Button. Seven grounds, five texts each.
    const onGround = (k) => [
        h(C.MonoLabel, { key: 'l', 'data-t': `${k}: MonoLabel` }, 'Since 2025'),
        h('p', { key: 'm', className: 'text-muted-foreground', 'data-t': `${k}: muted text` }, 'A muted line'),
        h(P.Card, { key: 'c', padding: 'sm' }, h('p', { 'data-t': `${k}: a card's text` }, 'On a card'), h('p', { className: 'text-muted-foreground', 'data-t': `${k}: a card's muted text` }, 'Its muted line')),
        h(P.Button, { key: 'b', variant: 'secondary', 'data-t': `${k}: secondary Button` }, 'Secondary'),
    ];
    const grounds = ssr(
        'grounds',
        h(
            'div',
            { className: 'flex flex-col gap-6 bg-background p-6' },
            ...['ink', 'burnt', 'brand'].map((t) => h(P.Card, { key: `card-${t}`, tone: t }, ...onGround(`Card tone="${t}"`))),
            ...['ink', 'burnt', 'brand'].map((t) => h(C.Section, { key: `section-${t}`, tone: t, space: 'sm' }, ...onGround(`Section tone="${t}"`))),
            h(Ch.SignInFrame, { key: 'signin', title: 'Sign in', protocol: 'stamp', caption: onGround('SignInFrame caption') }, h('p', null, 'form'))
        )
    );
    const appNav = [{ items: [{ href: '/me', label: 'Home', active: true }, { href: '/me/activity', label: 'Activity' }, { href: '/me/balance', label: 'Balance' }] }];
    const shells = [
        ['ToolShell', ssr('tool', h(Ch.ToolShell, { protocol: 'stamp', tools: [] }, h('p', null, 'page')))],
        ['DocsShell', ssr('docs', h(Ch.DocsShell, { nav: [{ label: 'Start', items: [{ href: '/docs', label: 'Overview' }] }], current: '/docs', toc: [] }, h('p', null, 'page')))],
        ['AppShell', ssr('appshell', h(Ch.AppShell, { product: 'ochk.app', nav: appNav }, h('p', null, 'page')))],
        ['AppShell rail', ssr('apprail', h(Ch.AppShell, { variant: 'rail', header: h('header', null, h('a', { href: '/' }, 'chat')), nav: appNav }, h('p', null, 'page')))],
    ];
    const deskShell = ssr('appshell-desk', h(Ch.AppShell, { product: 'ochk.app', nav: appNav, account: h('button', { type: 'button', 'data-account': '' }, 'Account') }, h('p', null, 'page')));
    // A long tool page: every control further down than the window, under a sticky bar.
    const tall = ssr('tall', h(Ch.ToolShell, { protocol: 'stamp', tools: [] }, h('div', { className: 'flex flex-col gap-12' }, ...Array.from({ length: 24 }, (_, i) => h('button', { key: i, type: 'button', 'data-n': i, className: 'h-10 w-40 rounded-full border' }, `Copy ${i + 1}`)))));
    const tallApp = ssr('tall-app', h(Ch.AppShell, { product: 'ochk.app', nav: appNav, account: h('button', { type: 'button', 'data-account': '' }, 'Account') }, h('div', { className: 'flex flex-col gap-12' }, ...Array.from({ length: 24 }, (_, i) => h('button', { key: i, type: 'button', 'data-n': i, className: 'h-10 w-40 rounded-full border' }, `Copy ${i + 1}`)))));
    const tallDocs = ssr('tall-docs', h(Ch.DocsShell, { nav: [{ label: 'Start', items: [{ href: '/docs', label: 'Overview' }] }], current: '/docs', toc: [] }, h('div', { className: 'flex flex-col gap-12' }, ...Array.from({ length: 24 }, (_, i) => h('button', { key: i, type: 'button', 'data-n': i, className: 'h-10 w-40 rounded-full border' }, `Copy ${i + 1}`)))));
    // A long page's contents, as the server renders them: plain links, no script.
    const LONG = ['One', 'Two', 'Three', 'Four', 'Five', 'Six'];
    const longPage = ssr(
        'long',
        h(
            'div',
            null,
            h(Ch.SiteHeader, { nav: [{ href: '/how', label: 'How it works' }] }),
            h(
                C.DocLayout,
                { toc: LONG.map((label, i) => ({ id: `s${i + 1}`, num: String(i + 1).padStart(2, '0'), label })) },
                h(C.Prose, null, ...LONG.map((label, i) => h('section', { key: label }, h('h2', { id: `s${i + 1}` }, label), h('p', { style: { height: 600 } }, 'Text.'))))
            )
        )
    );

    // Each block that takes an id for a link, a window's height of page above and below it, under the site's
    // bar, the docs' bars and an app's bar.
    const M = require(join(pkg, 'dist/mdx.js'));
    const room = (k) => h('div', { key: k, style: { height: 1200 } });
    const docsNav = [{ label: 'Start', items: [{ href: '/docs', label: 'Overview' }] }];
    const privacy = { eyebrow: 'privacy', title: 'Privacy policy', description: 'What we keep.', effective: '2025-09-30', updated: '2026-10-19', sections: [{ id: 'principles', num: '01', heading: 'our principles', blocks: [{ kind: 'para', text: 'We keep little.' }] }] };
    const anchored = [
        [
            ssr(
                'anchors-site',
                h(
                    'div',
                    null,
                    h(Ch.SiteHeader, { nav: [{ href: '/how', label: 'How it works' }] }),
                    room(0),
                    h(C.SectionHeading, { id: 'heading', title: 'A section', reveal: false }),
                    room(1),
                    h(C.SectionHeading, { id: 'split', title: 'A section', lead: 'Its lead.', layout: 'split', reveal: false }),
                    room(2),
                    h(C.FactBlock, { id: 'facts', title: 'What a stamp proves' }, h('p', null, 'A fact.')),
                    room(3),
                    h(C.Prose, null, h('h2', { id: 'prose' }, 'A heading in running text'), h('p', null, 'Text.')),
                    room(4),
                    h(P.Accordion, null, h(P.AccordionItem, { id: 'question', title: 'A question' }, h('p', null, 'Its answer.'))),
                    room(5),
                    h(C.LegalDocument, { doc: privacy }),
                    room(6)
                )
            ),
            ['heading', 'split', 'facts', 'prose', 'question', 'principles'],
            16,
        ],
        [
            ssr(
                'anchors-docs',
                h(
                    Ch.DocsShell,
                    { nav: docsNav, current: '/docs', toc: [] },
                    room(0),
                    h(C.DocsHeading, { as: 'h2', id: 'properties' }, 'Properties'),
                    room(1),
                    h(C.Steps, null, h(C.Step, { id: 'step', title: 'Drop the file' }, h('p', null, 'Its bytes stay in the tab.'))),
                    room(2),
                    h(C.ApiTable, { rows: [{ name: 'sticky', id: 'property-sticky', type: 'boolean', description: 'Sticks under the bar.' }] }),
                    room(3),
                    h(M.mdxComponents.h5, { id: 'returns' }, 'Returns'),
                    room(4)
                )
            ),
            ['properties', 'step', 'property-sticky', 'returns'],
            16,
        ],
        [
            ssr(
                'anchors-app',
                h(
                    Ch.AppShell,
                    { product: 'ochk.app', nav: [{ items: [{ href: '/me', label: 'Home', active: true }] }] },
                    room(0),
                    h(C.SectionTitle, { id: 'keys', title: 'Keys' }),
                    room(1),
                    h(C.FormSection, { id: 'domain', n: 1, title: 'Your domain' }, h('p', null, 'A field.')),
                    room(2)
                )
            ),
            ['keys', 'domain'],
            12,
        ],
    ];

    const { chromium } = require('playwright-core');
    const browser = await chromium.launch({ executablePath: chrome, args: ['--use-angle=swiftshader', '--font-render-hinting=none'] });
    // A slow runner can still be mid-transition after any fixed wait: let every running transition finish.
    const settled = (p) => p.evaluate(() => Promise.all(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished.catch(() => {}))));
    const active = (p) =>
        p.evaluate(() => {
            const e = document.activeElement;
            if (e === document.body) return 'the page body';
            return e ? e.id || e.getAttribute('data-f') || e.getAttribute('aria-label') || e.textContent.trim().slice(0, 24) || e.tagName : 'none';
        });
    try {
        const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });

        // Fields: the focused edge against the field's own ground and the page's, in both modes.
        for (const dark of [false, true]) {
            await p.goto(fields);
            await p.evaluate((d) => document.documentElement.classList.toggle('dark', d), dark);
            for (const f of ['input', 'textarea', 'select', 'inline', 'group', 'group-input', 'invalid']) {
                await p.keyboard.press('Tab');
                // Read the edge after its transition, not halfway.
                await p.waitForTimeout(300);
                await settled(p);
                const got = await p.evaluate((f) => {
                    const focused = document.activeElement;
                    if (focused?.getAttribute('data-f') !== f) return { focused: focused?.getAttribute('data-f') ?? focused?.tagName };
                    // In a composite field the edge is the box's, wherever inside it focus is.
                    const el = focused.closest('[data-oca-field-group]') ?? focused;
                    const page = __rgb(getComputedStyle(el.closest('.bg-background')).backgroundColor);
                    const ground = __rgb(getComputedStyle(el).backgroundColor, `rgb(${page.join()})`);
                    const edge = getComputedStyle(el).borderTopColor;
                    const drawn = __rgb(edge, `rgb(${ground.join()})`);
                    // The page's own focus outline would ring it a second time.
                    const cs = getComputedStyle(el);
                    const second = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 && __rgb(cs.outlineColor, 'rgb(1, 2, 3)').join() !== '1,2,3';
                    // The focus look itself, not a resting border that happens to pass: a shadow ring at 3:1 on the field.
                    const ringed = Math.max(0, ...__layers(cs.boxShadow).map((l) => __contrast(__rgb(l.colour, `rgb(${ground.join()})`), ground)));
                    return { focused: f, card: __contrast(drawn, ground), page: __contrast(drawn, page), edge, second, ringed };
                }, f);
                const mode = dark ? 'dark' : 'light';
                if (got.focused !== f) {
                    check(false, `[${mode}] Tab reached ${show(got.focused)}, not the ${f} field`);
                    continue;
                }
                check(got.card >= 3 && got.page >= 3, `[${mode}] ${f} in focus: its edge is ${got.card.toFixed(2)}:1 on the field, ${got.page.toFixed(2)}:1 on the page (${got.edge})`);
                check(!got.second, `[${mode}] ${f} in focus: the page's outline rings it a second time`);
                check(got.ringed >= 3, `[${mode}] ${f} in focus: no ring of 3:1 drawn round it (strongest ${got.ringed.toFixed(2)}:1)`);
            }
            // Placeholders are read as text: 4.5:1 on the field's own ground, an inline-styled field's too.
            const hints = await p.evaluate(() =>
                [...document.querySelectorAll('[data-f][placeholder]')].map((el) => {
                    const page = __rgb(getComputedStyle(el.closest('.bg-background')).backgroundColor);
                    const ground = __rgb(getComputedStyle(el).backgroundColor, `rgb(${page.join()})`);
                    const colour = getComputedStyle(el, '::placeholder').color;
                    return { f: el.getAttribute('data-f'), colour, ratio: __contrast(__rgb(colour, `rgb(${ground.join()})`), ground) };
                })
            );
            check(hints.length >= 3, `[${dark ? 'dark' : 'light'}] only ${hints.length} fields with a placeholder to measure`);
            for (const h of hints) {
                check(h.ratio >= 4.5, `[${dark ? 'dark' : 'light'}] the ${h.f} field's placeholder is ${h.ratio.toFixed(2)}:1 on the field (${h.colour}), needs 4.5:1`);
            }
            // The invalid field keeps the destructive edge in focus.
            const red = await p.evaluate(() => {
                const el = document.querySelector('[data-f="invalid"]');
                const probe = document.createElement('i');
                probe.style.color = 'var(--destructive)';
                el.parentElement.append(probe);
                return { edge: getComputedStyle(el).borderTopColor, token: getComputedStyle(probe).color };
            });
            check(red.edge === red.token, `[${dark ? 'dark' : 'light'}] an invalid field in focus lost its red edge (${red.edge}, want ${red.token})`);
        }

        // Forced colours drop the shadow: a field in focus keeps an outline the system can paint.
        {
            const fc = await browser.newContext({ viewport: { width: 1280, height: 900 }, forcedColors: 'active' });
            const q = await fc.newPage();
            await q.goto(fields);
            await q.keyboard.press('Tab');
            await q.waitForTimeout(300);
            const o = await q.evaluate(() => {
                const cs = getComputedStyle(document.activeElement);
                return { f: document.activeElement.getAttribute('data-f'), style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) };
            });
            check(o.f === 'input' && o.style !== 'none' && o.width >= 2, `forced colours: a field in focus has no outline to paint (${show(o)})`);
            await fc.close();
        }

        // The orange band: a focused link and button draw their ring in ink.
        for (const dark of [false, true]) {
            await p.goto(band);
            await p.evaluate((d) => document.documentElement.classList.toggle('dark', d), dark);
            for (const b of ['link', 'button']) {
                await p.keyboard.press('Tab');
                await p.waitForTimeout(300);
                await settled(p);
                const got = await p.evaluate(() => {
                    const el = document.activeElement;
                    const section = el.closest('section');
                    const bg = __rgb(getComputedStyle(section).backgroundColor);
                    const cs = getComputedStyle(el);
                    const ring = cs.outlineStyle !== 'none' && cs.outlineWidth !== '0px' ? cs.outlineColor : __ring(cs.boxShadow);
                    return { b: el.getAttribute('data-b'), ring, contrast: ring ? __contrast(__rgb(ring, `rgb(${bg.join()})`), bg) : 1 };
                });
                check(got.b === b && got.contrast >= 3, `[${dark ? 'dark' : 'light'}] band ${b}: the focus ring is ${got.contrast?.toFixed(2)}:1 on the orange (${got.ring})`);
            }
        }

        // A SplitBar on the band: every segment and its legend square stands out from the orange at
        // 3:1, by its fill or its ring. The band turns the card surface orange, so a card share drawn
        // in that surface alone was orange on orange.
        for (const dark of [false, true]) {
            await p.goto(split);
            await p.evaluate((d) => document.documentElement.classList.toggle('dark', d), dark);
            const got = await p.evaluate(() => {
                const band = __rgb(getComputedStyle(document.querySelector('section')).backgroundColor);
                const edge = (el) => {
                    const cs = getComputedStyle(el);
                    const fill = __contrast(__rgb(cs.backgroundColor, `rgb(${band.join()})`), band);
                    const ring = __ring(cs.boxShadow);
                    return Math.max(fill, ring ? __contrast(__rgb(ring, `rgb(${band.join()})`), band) : 1);
                };
                const fig = document.querySelector('figure');
                return {
                    segments: [...fig.querySelector('div').children].map(edge),
                    squares: [...fig.querySelectorAll('dl span[aria-hidden]')].map(edge),
                };
            });
            const mode = dark ? 'dark' : 'light';
            check(got.segments.length === 2 && got.squares.length === 2, `[${mode}] split: ${show(got)} is not two segments and two squares`);
            got.segments.forEach((r, i) => check(r >= 3, `[${mode}] split on the band: the ${i ? 'ink' : 'card'} segment is ${r.toFixed(2)}:1 against the orange, needs 3:1`));
            got.squares.forEach((r, i) => check(r >= 3, `[${mode}] split on the band: the ${i ? 'ink' : 'card'} legend square is ${r.toFixed(2)}:1 against the orange, needs 3:1`));
        }

        // Text on a dark or orange ground reads at 4.5:1: a Card tone that set only its ground and
        // text left a MonoLabel and a muted line in the page's grey, dark on dark.
        for (const dark of [false, true]) {
            await p.goto(grounds);
            await p.evaluate((d) => document.documentElement.classList.toggle('dark', d), dark);
            const got = await p.evaluate(() =>
                [...document.querySelectorAll('[data-t]')].map((el) => {
                    // The ground under the text: every background from the page down, painted in turn.
                    const chain = [];
                    for (let n = el; n; n = n.parentElement) chain.unshift(n);
                    let ground = [255, 255, 255];
                    for (const n of chain) ground = __rgb(getComputedStyle(n).backgroundColor, `rgb(${ground.join()})`);
                    const text = __rgb(getComputedStyle(el).color, `rgb(${ground.join()})`);
                    return { t: el.getAttribute('data-t'), r: __contrast(text, ground) };
                })
            );
            const twice = [...new Set(got.map((g) => g.t).filter((t, i, all) => all.indexOf(t) !== i))];
            check(got.length === 35 && twice.length === 0, `[${dark ? 'dark' : 'light'}] grounds: ${got.length} texts measured, not 35${twice.length ? ` (twice: ${twice.join('; ')})` : ''}`);
            for (const g of got) check(g.r >= 4.5, `[${dark ? 'dark' : 'light'}] ${g.t} is ${g.r.toFixed(2)}:1 on its ground, needs 4.5:1`);
        }

        // Sign-in: the first stop skips to the ceremony, and lands there.
        await p.goto(signin);
        await p.keyboard.press('Tab');
        const first = await p.evaluate(() => ({ text: document.activeElement.textContent.trim(), href: document.activeElement.getAttribute('href') }));
        let landed = null;
        let next = false;
        // Enter on any other first stop would leave the page.
        if (first.href === '#signin') {
            await p.keyboard.press('Enter');
            landed = await active(p);
            await p.keyboard.press('Tab');
            next = await p.evaluate(() => document.activeElement.hasAttribute('data-ceremony'));
        }
        check(first.href === '#signin' && landed === 'signin' && next, `SignInFrame: Tab 1 is ${show(first)}, Enter lands on ${show(landed)}, the next Tab reaches the ceremony ${next}`);

        // The shells' skip link puts focus on main; a site's own plain main too.
        for (const [name, url] of [...shells, ['a site’s own main', client('ownmain')], ['a page that handles its own hash', client('hashpage')]]) {
            await p.goto(url);
            await p.waitForSelector('main', { state: 'attached' });
            await p.waitForTimeout(100);
            if (!(await p.$('a[href="#main-content"]'))) {
                check(false, `${name}: no skip link to the page`);
                continue;
            }
            await p.keyboard.press('Tab');
            const skip = await p.evaluate(() => document.activeElement.getAttribute('href'));
            await p.keyboard.press('Enter');
            const got = await p.evaluate(() => ({ main: document.activeElement?.tagName === 'MAIN', ring: getComputedStyle(document.activeElement).outlineStyle }));
            check(skip === '#main-content' && got.main && got.ring === 'none', `${name}: the skip link (${skip}) leaves focus ${got.main ? 'on main' : 'off main'}, outline ${got.ring}`);
        }

        // AppShell on a desk: the skip link, then the account bar, then the sidebar's first link.
        {
            await p.goto(deskShell);
            await p.waitForSelector('main', { state: 'attached' });
            const stops = [];
            for (let i = 0; i < 3; i++) {
                await p.keyboard.press('Tab');
                stops.push(
                    await p.evaluate(() => {
                        const el = document.activeElement;
                        return el.hasAttribute('data-account') ? 'account' : el.closest('aside') ? `aside ${el.getAttribute('href')}` : (el.getAttribute('href') ?? el.tagName);
                    })
                );
            }
            check(stops.join() === '#main-content,account,aside /', `AppShell: Tab goes ${show(stops)}, not the skip link, the account bar, then the sidebar`);
        }

        // A code block's scroll area and a tab's panel: each draws a ring when the keyboard reaches it, inside its own edge.
        await p.goto(client('panes'));
        await p.waitForSelector('#ta');
        const ringOf = (sel) =>
            p.evaluate((sel) => {
                const el = document.activeElement;
                if (!el || !el.matches(sel)) return { reached: false, who: el?.tagName };
                const cs = getComputedStyle(el);
                const drawn = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2;
                // An outside ring is cut away when a rounded frame around it clips.
                let clip = el.parentElement;
                while (clip && getComputedStyle(clip).overflow === 'visible') clip = clip.parentElement;
                const r = el.getBoundingClientRect();
                const c = clip ? clip.getBoundingClientRect() : { left: -1e9, top: -1e9, right: 1e9, bottom: 1e9 };
                const off = parseFloat(cs.outlineOffset) || 0;
                const w = parseFloat(cs.outlineWidth) || 0;
                const outer = { left: r.left - off - w, top: r.top - off - w, right: r.right + off + w, bottom: r.bottom + off + w };
                const inside = outer.left >= c.left - 0.5 && outer.top >= c.top - 0.5 && outer.right <= c.right + 0.5 && outer.bottom <= c.bottom + 0.5;
                return { reached: true, drawn, inside, style: cs.outlineStyle, offset: cs.outlineOffset, shadow: cs.boxShadow.slice(0, 40) };
            }, sel);
        await p.keyboard.press('Tab');
        await p.keyboard.press('Tab');
        await p.waitForTimeout(150);
        const code = await ringOf('[tabindex="0"]');
        check(code.reached && code.drawn && code.inside, `CodeBlock: its scroll area, reached by Tab, draws no ring a reader can see (${JSON.stringify(code)})`);
        await p.focus('#ta');
        await p.keyboard.press('Tab');
        await p.waitForTimeout(150);
        const panel = await ringOf('[role="tabpanel"]');
        check(panel.reached && panel.drawn, `TabsContent: the panel, reached by Tab, has no focus ring (${JSON.stringify(panel)})`);
        const named = await p.evaluate(() => [...document.querySelectorAll('figure [role="region"]')].map((r) => r.getAttribute('aria-label')));
        check(named.join('|') === 'Shell|Check a stamp with curl|Shell', `CodeBlock: its scrolling code is named ${show(named)}, not by a string caption, its label, else its language`);
        // A theme switch changes the page's colours at once, then leaves transitions as they were.
        await p.goto(client('themes'));
        await p.waitForSelector('button[aria-label^="Theme:"]');
        await p.waitForTimeout(300);
        const before = await p.evaluate(() => ({ bg: getComputedStyle(document.getElementById('swatch')).backgroundColor, styles: document.querySelectorAll('style').length, mounted: window.__sheets, cls: document.documentElement.className }));
        check(before.mounted === 0 && before.cls.includes('light'), `ThemeProvider: mounting put ${before.mounted} style elements in (a page-wide transition kill re-styles the whole document twice), class "${before.cls}"`);
        // Opened and shut again before the switch, so its link has a style from the light mode.
        await p.evaluate(async () => {
            const acc = document.getElementById('acc');
            acc.open = true;
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            void getComputedStyle(document.getElementById('tucked')).color;
            acc.open = false;
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        });
        await p.click('button[aria-label^="Theme:"]');
        await p.waitForFunction(() => document.documentElement.classList.contains('dark'));
        await p.waitForTimeout(80);
        const after = await p.evaluate(() => {
            const sw = document.getElementById('swatch');
            return { fading: sw.getAnimations().filter((a) => a.constructor.name === 'CSSTransition').map((a) => a.transitionProperty), bg: getComputedStyle(sw).backgroundColor, styles: document.querySelectorAll('style').length, still: getComputedStyle(sw).transitionProperty };
        });
        check(after.fading.length === 0 && after.bg !== before.bg, `ThemeToggle: a switch fades the page's colours (${after.fading.join(', ')} running; background ${before.bg} → ${after.bg})`);
        check(after.styles === before.styles && /color/.test(after.still), `ThemeToggle: the switch left its stilling style behind (${before.styles} → ${after.styles} style elements; transition-property ${after.still})`);
        // Chrome styles a closed <details>' content only when it opens; reopened just after a switch, its link must not fade either.
        await p.evaluate(() => (document.getElementById('acc').open = true));
        await p.waitForTimeout(80);
        const tucked = await p.evaluate(() => document.getElementById('tucked').getAnimations().filter((a) => a.constructor.name === 'CSSTransition').map((a) => a.transitionProperty));
        check(tucked.length === 0, `ThemeToggle: a link in a closed <details>, opened after the switch, fades (${tucked.join(', ')})`);
        await p.evaluate(() => (document.getElementById('acc').open = false));
        // A site's own switch, through the package's useTheme, changes the colours at once too.
        await p.click('#own');
        await p.waitForFunction(() => !document.documentElement.classList.contains('dark'));
        await p.waitForTimeout(80);
        const own = await p.evaluate(() => document.getElementById('swatch').getAnimations().filter((a) => a.constructor.name === 'CSSTransition').map((a) => a.transitionProperty));
        check(own.length === 0, `useTheme: a site's own switch fades the page's colours (${own.join(', ')} running)`);
        // The system turns dark while the page is open: the colours change at once there too.
        await p.emulateMedia({ colorScheme: 'light' });
        // The switch checks above stored a mode; this page follows the system's.
        await p.evaluate(() => localStorage.removeItem('theme'));
        await p.goto(client('themesys'));
        await p.waitForFunction(() => document.documentElement.classList.contains('light'));
        await p.waitForTimeout(300);
        const sysBefore = await p.evaluate(() => ({ bg: getComputedStyle(document.getElementById('swatch')).backgroundColor, styles: document.querySelectorAll('style').length }));
        await p.emulateMedia({ colorScheme: 'dark' });
        await p.waitForFunction(() => document.documentElement.classList.contains('dark'));
        await p.waitForTimeout(80);
        const sys = await p.evaluate(() => {
            const sw = document.getElementById('swatch');
            return { fading: sw.getAnimations().filter((a) => a.constructor.name === 'CSSTransition').map((a) => a.transitionProperty), bg: getComputedStyle(sw).backgroundColor, styles: document.querySelectorAll('style').length };
        });
        await p.waitForTimeout(600);
        const sysStyles = await p.evaluate(() => document.querySelectorAll('style').length);
        check(sys.fading.length === 0 && sys.bg !== sysBefore.bg && sysStyles === sysBefore.styles, `ThemeProvider: the system's switch to dark fades the page (${sys.fading.join(', ')} running; background ${sysBefore.bg} → ${sys.bg}; style elements ${sysBefore.styles} → ${sysStyles})`);
        // With a mode picked, the system's change is not the page's: nothing is stilled.
        await p.evaluate(() => localStorage.setItem('theme', 'dark'));
        await p.emulateMedia({ colorScheme: 'light' });
        await p.reload();
        await p.waitForFunction(() => document.documentElement.classList.contains('dark'));
        await p.waitForTimeout(200);
        const pinnedBefore = await p.evaluate(() => document.querySelectorAll('style').length);
        await p.emulateMedia({ colorScheme: 'dark' });
        await p.waitForTimeout(60);
        const pinned = await p.evaluate(() => ({ styles: document.querySelectorAll('style').length, cls: document.documentElement.className }));
        check(pinned.styles === pinnedBefore && pinned.cls.includes('dark'), `ThemeProvider: with a mode picked, the system's change still put a style in (${pinnedBefore} → ${pinned.styles} style elements, class "${pinned.cls}")`);
        await p.evaluate(() => localStorage.removeItem('theme'));
        await p.emulateMedia({ colorScheme: null });
        // Signed out, "Get an account" goes to ochk.io's sign-in and comes back to this page, after a client-side move too; never ochk.app.
        await p.goto(client('familysignin', '?from=docs#keep-off'));
        await p.waitForSelector('[data-a="session"] a');
        const signinHrefs = () =>
            p.evaluate(() => ({
                want: `https://ochk.io/signin?return_to=${encodeURIComponent(location.href.split('#')[0])}`,
                got: Object.fromEntries([...document.querySelectorAll('[data-a]')].map((d) => [d.dataset.a, d.querySelector('a')?.getAttribute('href')])),
            }));
        const onLoad = await signinHrefs();
        await p.evaluate(() => {
            history.pushState({}, '', '?from=elsewhere#also-off');
            dispatchEvent(new PopStateEvent('popstate'));
        });
        await p.waitForTimeout(100);
        const moved = await signinHrefs();
        for (const [when, r] of [['on load', onLoad], ['after a move', moved]])
            check(Object.values(r.got).length === 3 && Object.values(r.got).every((h) => h === r.want), `Get an account ${when}: ${JSON.stringify(r.got)}, not ${r.want}`);
        // Hydrating a server's HTML: the browser's first render must match it, or React leaves the server's address in place.
        await p.goto(hydrated('?from=docs#keep-off'));
        // Hydrated and read: the session's way in, with its address (while it is checked it has none).
        await p.waitForSelector('[data-a="session"] a[data-oca-account="out"][href]');
        await p.waitForTimeout(100);
        const onHydrate = await signinHrefs();
        check(Object.values(onHydrate.got).length === 3 && Object.values(onHydrate.got).every((h) => h === onHydrate.want), `Get an account after hydrating a server's HTML: ${JSON.stringify(onHydrate.got)}, not ${onHydrate.want}`);
        // A table scrolled right: Shift+Tab back through its links brings each one, ring and all, inside the scroller.
        await p.goto(client('widetable'));
        await p.waitForSelector('table a');
        await p.evaluate(() => {
            // The last link focused, then the table scrolled so the type links show only their right part, as the docs page had it.
            const sc = document.querySelector('table').parentElement;
            const links = [...document.querySelectorAll('table a')];
            links.at(-1).focus();
            const a = links.at(-2).getBoundingClientRect();
            sc.scrollLeft += a.left + a.width * 0.6 - sc.getBoundingClientRect().left;
        });
        const steps = [];
        for (let i = 0; i < 6; i++) {
            await p.keyboard.press('Shift+Tab');
            await p.waitForTimeout(150);
            steps.push(
                await p.evaluate(() => {
                    const e = document.activeElement;
                    const sc = e.closest('table')?.parentElement;
                    if (!sc) return null;
                    const cs = getComputedStyle(e);
                    const ring = (parseFloat(cs.outlineOffset) || 0) + (parseFloat(cs.outlineWidth) || 0);
                    const r = e.getBoundingClientRect();
                    const v = sc.getBoundingClientRect();
                    return { t: e.textContent, inside: r.left - ring >= v.left - 0.5 && r.right + ring <= v.right + 0.5, at: [Math.round(r.left), Math.round(r.right)], box: [Math.round(v.left), Math.round(v.right)] };
                })
            );
        }
        const walked = steps.filter(Boolean);
        check(walked.length === 5 && walked.every((x) => x.inside), `MdxTable: Shift+Tab back through a table scrolled right leaves a link outside its box (${JSON.stringify(walked.filter((x) => !x.inside))}, ${walked.length} stops)`);

        // A control the keyboard reaches is never left under a sticky bar: a tool page at a desk, the docs on a phone,
        // an app at a desk and on a phone. Each has its bar stuck at the top through the walk.
        for (const [name, url, vw] of [
            ['ToolShell', tall, 1280],
            ['DocsShell', tallDocs, 390],
            ['AppShell', tallApp, 1440],
            ['AppShell', tallApp, 390],
        ]) {
            const q = await browser.newPage({ viewport: { width: vw, height: 800 } });
            await q.goto(url);
            await q.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
            await q.focus('[data-n="23"]');
            const hidden = [];
            let scrolled = 0;
            let stuck = Infinity;
            // Far enough up that every step past the window's top must scroll.
            for (let i = 0; i < 16; i++) {
                await q.keyboard.press('Shift+Tab');
                await q.waitForTimeout(80);
                const r = await q.evaluate(() => {
                    const el = document.activeElement;
                    // Any bar stuck across the top, whatever it is called: a sticky element as wide as half the window.
                    const bars = [...document.querySelectorAll('body *')].filter((b) => {
                        if (getComputedStyle(b).position !== 'sticky') return false;
                        const r = b.getBoundingClientRect();
                        return r.width > document.documentElement.clientWidth / 2 && r.top < 200 && r.height > 0;
                    });
                    const under = Math.max(0, ...bars.map((b) => b.getBoundingClientRect().bottom));
                    return { n: el.getAttribute('data-n'), top: Math.round(el.getBoundingClientRect().top), under: Math.round(under), y: scrollY };
                });
                if (r.n !== null && r.top < r.under) hidden.push(r);
                scrolled = Math.max(scrolled, r.y);
                stuck = Math.min(stuck, r.under);
            }
            const moved = await q.evaluate(() => scrollY);
            check(hidden.length === 0 && moved < scrolled, `${name} at ${vw}: a focused control scrolled in under the sticky bar (${JSON.stringify(hidden.slice(0, 2))}; the page scrolled from ${scrolled} to ${moved})`);
            check(stuck >= 48, `${name} at ${vw}: no bar stayed stuck across the top while the page scrolled (lowest bar bottom ${stuck}px)`);
            await q.close();
        }

        // A link in a stacked card that the keyboard reaches is on top at its centre, its corners and its ring, though
        // the next card had slid over its card; Tab on to that card's link and that card is on top again.
        for (const vw of [390, 1440]) {
            const q = await browser.newPage({ viewport: { width: vw, height: 844 } });
            await q.goto(client('stack'));
            // Past the third card's start: all three stuck at the top, the third over the second.
            await q.evaluate(() => window.scrollTo(0, 1260));
            await q.waitForTimeout(300);
            await q.focus('[data-card="1"]');
            const seen = [];
            for (const want of ['2', '3']) {
                await q.keyboard.press('Tab');
                await q.waitForTimeout(300);
                seen.push(
                    await q.evaluate((want) => {
                        const a = document.activeElement;
                        const card = a.closest('.oca-stack-item');
                        const b = a.getBoundingClientRect();
                        const [cx, cy] = [b.left + b.width / 2, b.top + b.height / 2];
                        const link = [[cx, cy], [b.left + 1, b.top + 1], [b.right - 1, b.top + 1], [b.left + 1, b.bottom - 1], [b.right - 1, b.bottom - 1]].every(([x, y]) => a.contains(document.elementFromPoint(x, y)));
                        // The ring is drawn outside the link: just past each side is its own card, not the next one.
                        const ring = [[b.left - 3, cy], [b.right + 3, cy], [cx, b.top - 3], [cx, b.bottom + 3]].every(([x, y]) => card.contains(document.elementFromPoint(x, y)));
                        const panel = getComputedStyle(a.closest('.oca-stack-panel'));
                        return { want, card: a.dataset.card, link, ring, opacity: panel.opacity, top: Math.round(b.top), y: Math.round(scrollY) };
                    }, want)
                );
            }
            check(seen.every((r) => r.card === r.want && r.link && r.ring && Number(r.opacity) === 1), `StackCards at ${vw}: a link the keyboard reaches lies under the next card (${show(seen)})`);
            await q.close();
        }

        // A long page's contents from the keyboard: on a desk, Tab reaches the sticky list's first entry with a ring and
        // Enter brings its heading up under the site's bar; on a phone, Tab reaches the fold, Enter opens it and the
        // next Tab is its first entry.
        for (const vw of [1280, 390]) {
            const q = await browser.newPage({ viewport: { width: vw, height: 800 } });
            await q.goto(longPage);
            const want = vw >= 900 ? 'nav[aria-label="On this page"]:not(details nav) a[href="#s1"]' : 'details > summary';
            let reached = false;
            for (let i = 0; i < 24 && !reached; i++) {
                await q.keyboard.press('Tab');
                reached = await q.evaluate((sel) => document.activeElement?.matches(sel) ?? false, want);
            }
            const ring = await q.evaluate(() => {
                const cs = getComputedStyle(document.activeElement);
                return (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2) || (cs.boxShadow !== 'none' && cs.boxShadow !== '');
            });
            check(reached && ring, `[${vw}] Toc: Tab does not reach ${vw >= 900 ? 'the contents' : 'the folded contents'} with a ring (reached ${reached}, ring ${ring})`);
            if (vw >= 900) {
                await q.keyboard.press('Enter');
                await q.waitForTimeout(300);
                const r = await q.evaluate(() => {
                    const bar = document.querySelector('[data-oca-sticky="site"]')?.getBoundingClientRect().bottom ?? 0;
                    return { hash: location.hash, top: Math.round(document.getElementById('s1').getBoundingClientRect().top), bar: Math.round(bar) };
                });
                check(r.hash === '#s1' && r.top >= r.bar && r.top <= r.bar + 24,`[${vw}] Toc: Enter on the first entry does not bring its heading up under the site's bar: ${JSON.stringify(r)}`);
            } else {
                await q.keyboard.press('Enter');
                await q.keyboard.press('Tab');
                const r = await q.evaluate(() => ({ open: document.querySelector('details').open, at: document.activeElement?.getAttribute('href') }));
                check(r.open && r.at === '#s1', `[${vw}] Toc: Enter does not open the fold with Tab going on to its first entry: ${JSON.stringify(r)}`);
            }
            await q.close();
        }

        // A link to a section brings it up where the page's scroll-padding leaves it, under its sticky bars and no
        // lower: a scroll-margin of its own would add to the padding. At 390 the docs have their section bar too.
        // The padding is the bars' own height plus one room, at every width a bar changes at: the site's bar grows
        // at 900px, which is neither md nor lg, so 768 and 1024 are measured too. The site's bar is as tall as
        // --oca-site-bar-h, the one height its padding and every element sticking under it read.
        const MARGIN = /\bscroll-m[trblxyse]?-[^\s"'`]+|\bscroll-margin[\w-]*\s*:|\bscrollMargin\w*/g;
        // What reaches a page. src/vitest ships to a site's test runner, never to a page, and names the rule it checks.
        const marginsIn = (src) => {
            const sources = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (d === src && e.name === 'vitest' ? [] : sources(join(d, e.name))) : /\.(tsx?|css|mjs)$/.test(e.name) ? [join(d, e.name)] : []));
            const scanned = sources(src);
            return { scanned, margins: scanned.flatMap((f) => (readFileSync(f, 'utf8').match(MARGIN) ?? []).map((m) => `${relative(dirname(src), f)}: ${m}`)) };
        };
        {
            // The scan still finds a margin a component or a stylesheet sets, a nested directory named vitest included;
            // it leaves out only src/vitest. The classes are assembled, so this file holds none for Tailwind to find.
            const planted = mkdtempSync(join(tmpdir(), 'app-design-focus-margins-'));
            const m = 'scroll-m';
            for (const [name, text] of [
                ['components/a.tsx', `export const A = () => <section className="${m}t-24" />;\n`],
                ['styles/b.css', `.b { ${m}argin-top: 1rem; }\n`],
                ['motion/vitest/c.ts', `export const c = '${m}y-4';\n`],
                ['vitest/d.ts', `export const d = '${m}t-24';\n`],
            ]) {
                mkdirSync(dirname(join(planted, 'src', name)), { recursive: true });
                writeFileSync(join(planted, 'src', name), text);
            }
            const found = marginsIn(join(planted, 'src')).margins.sort();
            rmSync(planted, { recursive: true, force: true });
            const want = [`src/components/a.tsx: ${m}t-24`, `src/motion/vitest/c.ts: ${m}y-4`, `src/styles/b.css: ${m}argin-top:`];
            check(JSON.stringify(found) === JSON.stringify(want), `the package's scroll-margin scan finds ${show(found)} in a planted src, not ${show(want)}`);
        }
        const { scanned, margins } = marginsIn(join(pkg, 'src'));
        check(scanned.length > 150 && margins.length === 0, `a scroll-margin in the package's source adds to the page's scroll-padding (${scanned.length} files read): ${show(margins)}`);
        for (const [url, ids, room] of anchored) {
            for (const vw of [390, 768, 1024, 1440]) {
                const q = await browser.newPage({ viewport: { width: vw, height: 800 } });
                await q.goto(url);
                for (const id of ids) {
                    const r = await q.evaluate(async (id) => {
                        scrollTo(0, 0);
                        location.hash = id;
                        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
                        const root = document.documentElement;
                        const bars = [...document.querySelectorAll('[data-oca-sticky]')].map((b) => b.getBoundingClientRect()).filter((b) => b.height > 0);
                        const site = document.querySelector('[data-oca-sticky="site"]');
                        const probe = document.body.appendChild(document.createElement('div'));
                        probe.style.height = 'var(--oca-site-bar-h)';
                        const siteVar = probe.getBoundingClientRect().height;
                        probe.remove();
                        return {
                            site: site ? Math.round(site.getBoundingClientRect().height * 10) / 10 : null,
                            siteVar: site ? Math.round(siteVar * 10) / 10 : null,
                            top: Math.round(document.getElementById(id).getBoundingClientRect().top),
                            padding: Math.round(parseFloat(getComputedStyle(root).scrollPaddingTop)),
                            bar: Math.round(Math.max(0, ...bars.map((b) => b.bottom))),
                            end: scrollY >= root.scrollHeight - innerHeight - 1,
                        };
                    }, id);
                    check(
                        !r.end && r.bar >= 48 && r.top >= r.bar && Math.abs(r.top - r.padding) <= 1,
                        `[${vw}] a link to #${id} lands it ${r.top - r.bar}px under the sticky bar, not where the page's scroll-padding leaves it (${r.padding}px from the top): ${show(r)}`
                    );
                    check(
                        Math.abs(r.padding - r.bar - room) <= 1,
                        `[${vw}] the page's scroll-padding (${r.padding}px) is not its sticky bars' height (${r.bar}px) plus ${room}px, so a link to #${id} lands ${r.padding - r.bar}px under them: ${show(r)}`
                    );
                    check(
                        r.site === null || (r.site > 0 && Math.abs(r.site - r.siteVar) < 0.5),
                        `[${vw}] the site's bar is ${r.site}px tall, but --oca-site-bar-h is ${r.siteVar}px: ${show(r)}`
                    );
                }
                await q.close();
            }
        }

        // SignMessage: select the whole message by hand, copy, and the clipboard holds the exact bytes, its final LF too.
        for (const vw of [390, 1440]) {
            const ctx = await browser.newContext({ viewport: { width: vw, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
            const q = await ctx.newPage();
            await q.goto(client('signing'));
            await q.waitForSelector('[data-sign] pre code [data-line]');
            const copyOf = async (how) => {
                await q.evaluate(() => navigator.clipboard.writeText('(nothing copied)'));
                if (how === 'range') {
                    await q.evaluate(() => {
                        const r = document.createRange();
                        r.selectNodeContents(document.querySelector('[data-sign] pre code'));
                        const sel = getSelection();
                        sel.removeAllRanges();
                        sel.addRange(r);
                    });
                } else {
                    // A drag from the first character to below the last line, as a reader selects it.
                    const box = await q.evaluate(() => {
                        const pre = document.querySelector('[data-sign] pre');
                        const first = pre.querySelector('[data-line]').getBoundingClientRect();
                        const p = pre.getBoundingClientRect();
                        return { x0: first.left + 20, y0: first.top + first.height / 2, x1: p.right - 8, y1: p.bottom - 4 };
                    });
                    await q.mouse.move(box.x0, box.y0);
                    await q.mouse.down();
                    await q.mouse.move(box.x1, box.y1, { steps: 8 });
                    await q.mouse.up();
                }
                await q.keyboard.press('Control+C');
                return q.evaluate(() => navigator.clipboard.readText());
            };
            for (const how of ['range', 'drag']) {
                const got = await copyOf(how);
                check(got === SIGNED, `[${vw}] SignMessage: a hand selection (${how}) copies ${JSON.stringify(got.slice(-24))}, not the exact bytes ending ${JSON.stringify(SIGNED.slice(-24))}`);
            }
            // Part of the message selected: the browser's own copy, untouched.
            await q.evaluate(() => {
                const line = document.querySelector('[data-sign] pre code [data-line]');
                const r = document.createRange();
                r.selectNodeContents(line);
                const sel = getSelection();
                sel.removeAllRanges();
                sel.addRange(r);
            });
            await q.keyboard.press('Control+C');
            const part = await q.evaluate(() => navigator.clipboard.readText());
            check(part === 'oc-lock binding v3', `[${vw}] CodeBlock: a part selection copies ${JSON.stringify(part)}, not just the line`);
            const wells = await q.evaluate(() => ['nolf', 'lf'].map((k) => Math.round(document.querySelector(`[data-${k}] pre`).getBoundingClientRect().height)));
            check(wells[0] === wells[1], `[${vw}] CodeBlock: the kept final newline draws an extra line (${wells[1]}px against ${wells[0]}px)`);
            await ctx.close();
        }

        // DocsNav: the open section's button closes it, and opens it again.
        await p.goto(client('docsnav'));
        const sectionBtn = p.locator('nav[aria-label="Docs"] button').first();
        await sectionBtn.waitFor();
        await sectionBtn.focus();
        const states = [await sectionBtn.getAttribute('aria-expanded')];
        await p.keyboard.press('Enter');
        states.push(await sectionBtn.getAttribute('aria-expanded'), String(await p.locator('nav[aria-label="Docs"] ul').first().isHidden()));
        await p.keyboard.press('Enter');
        states.push(await sectionBtn.getAttribute('aria-expanded'));
        check(states.join() === 'true,false,true,true', `DocsNav: the open section's button reads ${states.join()} (want true, false and hidden, true)`);

        // Dialogs opened from state hand focus back to their opener.
        await p.goto(client('dialogs'));
        await p.waitForSelector('#ask');
        for (const opener of ['ask', 'details', 'sheet']) {
            await p.focus(`#${opener}`);
            await p.keyboard.press('Enter');
            await p.waitForSelector('[role="dialog"], [role="alertdialog"]');
            await p.keyboard.press('Escape');
            // Focus is back within a frame of the dialog leaving, not after an exit animation.
            const back = await p.evaluate(
                () =>
                    new Promise((done) => {
                        const gone = () => !document.querySelector('[role="dialog"], [role="alertdialog"]');
                        const t0 = performance.now();
                        const tick = () => {
                            if (gone()) requestAnimationFrame(() => setTimeout(() => done({ id: document.activeElement?.id || document.activeElement?.tagName, ms: Math.round(performance.now() - t0) }), 0));
                            else if (performance.now() - t0 > 3000) done({ id: 'still open', ms: 3000 });
                            else requestAnimationFrame(tick);
                        };
                        tick();
                    })
            );
            check(back.id === opener && back.ms < 500, `${opener}: a frame after the dialog left, focus is on ${show(back.id)} (${back.ms}ms after Escape), not its opener`);
        }

        // A page shortcut waits for an open menu: "/" over ochk.io/docs' sites menu opened search on top of it.
        await p.goto(client('hotkeys'));
        await p.waitForSelector('#sites');
        const searching = () => p.evaluate(() => Boolean(document.querySelector('[role="dialog"] input')));
        await p.focus('#sites');
        await p.keyboard.press('Enter');
        await p.waitForSelector('[role="menu"]');
        await p.keyboard.press('/');
        await p.waitForTimeout(150);
        const overMenu = await searching();
        await p.keyboard.press('Escape');
        await p.waitForSelector('[role="menu"]', { state: 'detached' });
        await p.keyboard.press('/');
        await p.waitForTimeout(150);
        const fromPage = await searching();
        // ⌘K/Ctrl-K closes it again from its own field.
        await p.keyboard.press('Control+KeyK');
        await p.waitForTimeout(250);
        const toggled = !(await searching());
        check(!overMenu && fromPage && toggled, `SearchDialog: "/" over an open menu opened search (${overMenu}); from the page ${fromPage}; Ctrl-K from its field closed it ${toggled}`);

        // Toasts: Tab goes on past them; alt+T and a Tab out still go back.
        await p.goto(client('toasts'));
        await p.waitForSelector('[data-sonner-toast]');
        await p.waitForTimeout(400);
        await p.focus('#before');
        const walk = [];
        for (let i = 0; i < 6 && walk.at(-1) !== 'after'; i++) {
            await p.keyboard.press('Tab');
            walk.push(await active(p));
        }
        check(walk.includes('after'), `Toaster: Tab from before the toast walks ${walk.join(' → ')} and never gets past it`);
        await p.focus('#before');
        await p.keyboard.press('Alt+KeyT');
        const listed = await p.evaluate(() => document.activeElement?.hasAttribute('data-sonner-toaster'));
        for (let i = 0; i < 4 && (await active(p)) !== 'before'; i++) await p.keyboard.press('Tab');
        check(listed && (await active(p)) === 'before', `Toaster: alt+T no longer returns to where it came from (list focused ${listed}, now ${show(await active(p))})`);

        // A highlighted item: a 3:1 edge against the menu, light and dark.
        for (const m of ['menu', 'select']) {
            for (const dark of [false, true]) {
                await p.goto(client('menus', `?m=${m}`));
                await p.evaluate((d) => document.documentElement.classList.toggle('dark', d), dark);
                if (m === 'menu') {
                    await p.focus('#menu');
                    await p.keyboard.press('Enter');
                }
                await p.waitForSelector(m === 'menu' ? '[role="menuitem"]' : '[role="option"]');
                await p.keyboard.press('ArrowDown');
                await p.waitForSelector('[data-highlighted]');
                await p.waitForTimeout(300);
                await settled(p);
                const got = await p.evaluate(() => {
                    const el = document.querySelector('[data-highlighted]');
                    const pop = __rgb(getComputedStyle(el.closest('[role="menu"], [role="listbox"]')).backgroundColor);
                    const shadow = getComputedStyle(el).boxShadow;
                    const ring = __ring(shadow);
                    const fill = __rgb(getComputedStyle(el).backgroundColor, `rgb(${pop.join()})`);
                    const edge = ring ? __contrast(__rgb(ring, `rgb(${fill.join()})`), pop) : __contrast(fill, pop);
                    return { edge, shadow };
                });
                check(got.edge >= 3, `[${dark ? 'dark' : 'light'}] ${m}: the highlighted item stands out ${got.edge.toFixed(2)}:1 from the menu (${got.shadow})`);
            }
        }

        // A select's open list is named as its trigger is, as Chrome computes both (CDP's accessibility tree).
        {
            const cdp = await p.context().newCDPSession(p);
            await cdp.send('Accessibility.enable');
            const nameOf = async (selector) => {
                const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
                const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
                const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
                return nodes[0]?.name?.value ?? '';
            };
            await p.goto(client('selects'));
            for (const [way, named] of [['label', 'Show'], ['labelledby', 'Federation'], ['field', 'Bitcoin network']]) {
                await p.waitForSelector(`[data-s="${way}"]`);
                await p.focus(`[data-s="${way}"]`);
                const trigger = await nameOf(`[data-s="${way}"]`);
                await p.keyboard.press('Enter');
                // The list this trigger opened, by the id its aria-controls names (set while open), not whichever listbox is first.
                const own = `[role="listbox"][id="${await (await p.waitForSelector(`[data-s="${way}"][aria-controls]`)).getAttribute('aria-controls')}"]`;
                await p.waitForSelector(own);
                await p.waitForTimeout(200);
                const list = await nameOf(own);
                check(trigger.startsWith(named) && list === trigger, `Select named by ${way}: its trigger is ${show(trigger)} and its open list ${show(list)}`);
                await p.keyboard.press('Escape');
                await p.waitForSelector(own, { state: 'detached' });
                // Radix hands focus back to the trigger a moment after its list goes. Under load that came after the next
                // trigger took focus, and Enter reopened this one: wait for it.
                await p.waitForFunction((w) => document.activeElement?.getAttribute('data-s') === w, way);
            }
            await cdp.detach();
        }

        // Tabs: a press shows no ring; the keyboard does.
        await p.goto(client('tabs'));
        await p.waitForSelector('#t-b');
        const ringOn = (id) => p.evaluate((id) => __ring(getComputedStyle(document.getElementById(id)).boxShadow) !== null, id);
        const box = await p.locator('#t-b').boundingBox();
        await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await p.waitForTimeout(300);
        await settled(p);
        const pressed = { focused: await active(p), ring: await ringOn('t-b') };
        await p.keyboard.press('ArrowRight');
        // Radix moves focus on a timer.
        await p.waitForTimeout(300);
        await settled(p);
        const keyed = { focused: await active(p), ring: await ringOn('t-c') };
        const box2 = await p.locator('#t-a').boundingBox();
        await p.mouse.click(box2.x + box2.width / 2, box2.y + box2.height / 2);
        await p.waitForTimeout(300);
        await settled(p);
        const again = { focused: await active(p), ring: await ringOn('t-a') };
        check(pressed.focused === 't-b' && !pressed.ring, `Tabs: a first press shows the ring (${show(pressed)})`);
        check(keyed.focused === 't-c' && keyed.ring, `Tabs: ArrowRight reaches a tab with no ring (${show(keyed)})`);
        check(again.focused === 't-a' && !again.ring, `Tabs: a press after the keyboard shows the ring (${show(again)})`);
        await p.close();
    } finally {
        await browser.close();
    }
} finally {
    rmSync(dir, { recursive: true, force: true });
}

if (failures) {
    console.error(`\n${failures} focus failure(s)`);
    process.exit(1);
}
console.log(`✓ focus: ${checks} checks in Chrome; field edges at 3:1, ink rings on the band, split bar shares at 3:1 on it, text at 4.5:1 on every dark and orange ground, skip links that land, sections a link brings up under the bar, stacked cards that come up for the keyboard, a docs section that closes, focus back from dialogs, Tab past toasts, highlighted items at 3:1, tabs ringed only from the keyboard`);
