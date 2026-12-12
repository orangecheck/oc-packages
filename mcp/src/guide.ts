/** Integration steps for a stack, assembled from the docs as they read now: every block is copied, none written. */

import { pageUrl, type Docs } from './docs.js';
import { blocks, section } from './markdown.js';

export const STACKS = ['nextjs-pages', 'nextjs-app', 'express', 'hono', 'python', 'godot'] as const;
export type Stack = (typeof STACKS)[number];

/** One block to copy: a code block containing `code`, a text block containing `text`, or the whole section. */
export type Pick = { code: string } | { text: string } | { all: true };

export interface Excerpt {
    page: string;
    section: string;
    picks: Pick[];
}

interface Step {
    title: string;
    excerpts: Excerpt[];
}

interface Recipe {
    title: string;
    steps: Step[];
}

const QS = '/me/quickstart';
const SDK = '/me/sdk';
const BUTTON_PAGE = '/integration/sign-in-button';
const NATIVE = '/integration/native-sign-in';

const PROJECT: Step = {
    title: 'Create a project and put its key and signing secret in your server environment',
    excerpts: [
        {
            page: QS,
            section: '1 · create a project',
            picks: [
                { code: 'name:    Your App' },
                { text: 'A new project starts in test mode' },
                { text: 'Your server needs two values from the project' },
                { text: '`OC_SIGNING_SECRET`, the project' },
                { text: 'Sign-in works before your domain is verified' },
                { text: 'On `http://localhost` or `http://127.0.0.1`' },
            ],
        },
    ],
};
const INSTALL: Step = {
    title: 'Install the client',
    excerpts: [
        {
            page: QS,
            section: '2 · add the sign-in button',
            picks: [{ code: 'npm install @orangecheck/me-client' }, { text: 'If your own session replaces the token after sign-in' }],
        },
    ],
};
/** What the popup hands back and where it goes: the Authorization header, nowhere else. */
const TOKEN: Pick = { text: 'The button opens orangecheck' };
const BUTTON: Step = {
    title: 'Add the sign-in button and send the token to your server',
    excerpts: [
        {
            page: QS,
            section: '2 · add the sign-in button',
            picks: [TOKEN, { code: "import { SignInWithOrangecheck } from '@orangecheck/me-client/react'" }, { text: 'The button keeps your class' }],
        },
    ],
};
const POPUP: Step = {
    title: 'Open the sign-in popup from a click and send the token to your server',
    excerpts: [
        {
            page: QS,
            section: '2 · add the sign-in button',
            picks: [TOKEN, { text: 'inside a click handler, or the browser blocks the popup' }, { code: "import { signInWithOc } from '@orangecheck/me-client/popup'" }],
        },
    ],
};
const POPUP_NO_BUNDLER: Step = {
    title: 'Serve the popup module yourself and open it from a click',
    excerpts: [
        {
            page: QS,
            section: '2 · add the sign-in button',
            picks: [
                TOKEN,
                { text: 'No bundler?' },
                { text: 'inside a click handler, or the browser blocks the popup' },
                { code: "import { signInWithOc } from '@orangecheck/me-client/popup'" },
            ],
        },
    ],
};
const BUTTON_CDN: Step = {
    title: 'The sign-in button, from a CDN',
    excerpts: [{ page: BUTTON_PAGE, section: 'From a CDN', picks: [{ code: '<link' }] }],
};
/** The session route for one stack: the lead-in, its sample, why only the header, and signing out. */
function cookieStep(lead: Pick, sample: string): Step {
    return {
        title: 'Keep the token in an httpOnly cookie, and sign out',
        excerpts: [
            {
                page: QS,
                section: '2 · add the sign-in button',
                picks: [lead, { code: sample }, { text: "Another site can't send a token to this route" }, { text: 'To sign someone out, send' }],
            },
        ],
    };
}
const SAME_MOVES: Pick = { text: 'The Next.js App Router, Express and Hono make the same three moves' };
const COOKIE_PAGES = cookieStep({ text: 'Your server keeps the token in an httpOnly cookie' }, 'pages/api/auth/session.ts');
const COOKIE_APP = cookieStep(SAME_MOVES, 'app/api/auth/session/route.ts');
const COOKIE_EXPRESS = cookieStep(SAME_MOVES, "req.get('authorization')");
const COOKIE_HONO = cookieStep(SAME_MOVES, "c.req.header('authorization')");
/** The session check for one stack: both env vars, its sample, the answer's shape, and what audience is. */
function checkStep(picks: Pick[]): Step {
    return {
        title: 'Check the session on every request',
        excerpts: [
            {
                page: QS,
                section: '3 · check the session on your server',
                picks: [
                    { text: 'It needs both values from step 1' },
                    ...picks,
                    { text: 'Every `/api/auth/me` here answers' },
                    { text: '`audience` is the origin of the page that opened the popup' },
                ],
            },
        ],
    };
}
const CHECK_PAGES = checkStep([{ code: 'pages/api/auth/me.ts' }]);
const CHECK_APP = checkStep([{ text: 'The Next.js App Router has no wrapper' }, { code: 'app/api/auth/me/route.ts' }]);
const CHECK_EXPRESS = checkStep([{ code: 'ocAuthExpress' }]);
const CHECK_HONO = checkStep([{ code: 'ocAuthHono' }]);
const WHO: Step = {
    title: 'Choose who can sign in',
    excerpts: [{ page: QS, section: '4 · choose who can sign in', picks: [{ all: true }] }],
};
const VERIFY: Step = {
    title: 'Verify your domain',
    excerpts: [{ page: QS, section: '5 · verify your domain', picks: [{ all: true }] }],
};
const CHECKLIST: Step = {
    title: 'Check it before real people sign in',
    excerpts: [{ page: QS, section: 'check it before real people sign in', picks: [{ all: true }] }],
};

const RECIPES: Record<Stack, Recipe> = {
    'nextjs-pages': {
        title: 'Next.js (Pages Router)',
        steps: [PROJECT, INSTALL, BUTTON, COOKIE_PAGES, CHECK_PAGES, WHO, VERIFY, CHECKLIST],
    },
    'nextjs-app': {
        title: 'Next.js (App Router)',
        steps: [PROJECT, INSTALL, BUTTON, COOKIE_APP, CHECK_APP, WHO, VERIFY, CHECKLIST],
    },
    express: {
        title: 'Express',
        steps: [PROJECT, INSTALL, POPUP, COOKIE_EXPRESS, CHECK_EXPRESS, WHO, VERIFY, CHECKLIST],
    },
    hono: {
        title: 'Hono (Bun, Deno)',
        steps: [PROJECT, INSTALL, POPUP, COOKIE_HONO, CHECK_HONO, WHO, VERIFY, CHECKLIST],
    },
    python: {
        title: 'Python',
        steps: [
            PROJECT,
            POPUP_NO_BUNDLER,
            BUTTON_CDN,
            {
                title: 'Install the Python SDK',
                excerpts: [{ page: '/sdk/python', section: 'Install', picks: [{ code: 'pip install orangecheck' }] }],
            },
            {
                title: 'Keep the token in an httpOnly cookie, check it on every request, and sign out (FastAPI)',
                excerpts: [
                    {
                        page: '/sdk/python',
                        section: 'Sign-in (FastAPI)',
                        picks: [{ text: 'The routes a site needs' }, { code: "@app.post('/api/auth/session')" }, { text: 'The first route checks the token alone' }],
                    },
                ],
            },
            {
                title: 'Who can sign in, and outages, in Python',
                excerpts: [
                    {
                        page: SDK,
                        section: 'checking the session on your server',
                        picks: [
                            { code: 'from orangecheck import BondRequired' },
                            { text: '`BondRequired` and `SessionEnded` are both' },
                            { code: 'check_oc_session(bearer' },
                            { text: 'The Python SDK has no framework wrapper' },
                        ],
                    },
                ],
            },
            {
                title: 'A complete Python site to compare with',
                excerpts: [{ page: '/integration/reference', section: 'Run the whole funnel yourself', picks: [{ text: 'is the whole onboarding funnel as small sites' }, { text: 'python-fastapi/' }] }],
            },
            WHO,
            VERIFY,
            CHECKLIST,
        ],
    },
    godot: {
        title: 'Godot 4 (native sign-in through the player\'s browser)',
        steps: [
            PROJECT,
            { title: 'Turn on sign-in from apps', excerpts: [{ page: NATIVE, section: 'Turn it on', picks: [{ all: true }] }] },
            {
                title: 'The game: one script',
                excerpts: [{ page: NATIVE, section: 'The app: Godot 4', picks: [{ code: 'class_name OrangecheckSignIn' }, { code: '_on_code_received' }] }],
            },
            {
                title: 'The button in the game',
                excerpts: [{ page: BUTTON_PAGE, section: 'Native apps and games', picks: [{ code: 'var button := Button.new()' }] }],
            },
            { title: 'Your server trades the code (Node)', excerpts: [{ page: NATIVE, section: 'Your server: Node', picks: [{ all: true }] }] },
            { title: 'Or your server in Python', excerpts: [{ page: NATIVE, section: 'Your server: Python', picks: [{ all: true }] }] },
            {
                title: 'What comes back',
                excerpts: [{ page: NATIVE, section: 'What comes back', picks: [{ text: 'Start a session only from `valid`' }, { text: 'The token is the popup\'s' }] }],
            },
            WHO,
            VERIFY,
            CHECKLIST,
        ],
    },
};

/** Every excerpt any stack's guide copies. */
export const guideExcerpts = (): Excerpt[] => Object.values(RECIPES).flatMap((r) => r.steps.flatMap((s) => s.excerpts));

const flat = (s: string) => s.replace(/\s+/g, ' ');

export interface Guide {
    stack: Stack;
    text: string;
    /** Excerpts the docs no longer have where this guide expects them. */
    missing: string[];
    pages: string[];
}

export async function buildGuide(docs: Docs, stack: Stack): Promise<Guide> {
    const recipe = RECIPES[stack];
    const routes = [...new Set(recipe.steps.flatMap((s) => s.excerpts.map((e) => e.page)))];
    const loaded = new Map<string, Awaited<ReturnType<Docs['page']>> | Error>();
    await Promise.all(
        routes.map(async (r) => {
            loaded.set(r, await docs.page(r).catch((err: Error) => err));
        })
    );
    const missing: string[] = [];
    const out: string[] = [
        `# Sign in with orangecheck: ${recipe.title}`,
        '',
        'Assembled from the orangecheck docs, read just now. Every block under a Source line is copied from that page as it reads today; nothing in them is written for this guide.',
        '',
    ];
    recipe.steps.forEach((step, i) => {
        out.push(`## ${i + 1}. ${step.title}`, '');
        for (const ex of step.excerpts) {
            const page = loaded.get(ex.page)!;
            if (page instanceof Error) {
                missing.push(`${pageUrl(ex.page)}: ${page.message}`);
                out.push(`> Could not read ${pageUrl(ex.page)}: ${page.message}`, '');
                continue;
            }
            const sec = section(page.markdown, ex.section);
            if (!sec) {
                missing.push(`${page.url}: section "${ex.section}"`);
                out.push(`> ${page.url} has no section "${ex.section}" any more. Read the page itself: ${page.url}`, '');
                continue;
            }
            const anchor = `${page.url}#${sec.heading.slug}`;
            out.push(`Source: ${anchor}`, '');
            const bs = blocks(sec.markdown);
            for (const pick of ex.picks) {
                if ('all' in pick) {
                    out.push(sec.markdown.split('\n').slice(1).join('\n').trim(), '');
                    continue;
                }
                const found =
                    'code' in pick
                        ? bs.find((b) => b.kind === 'code' && b.code!.includes(pick.code))
                        : bs.find((b) => b.kind === 'text' && flat(b.raw).includes(flat(pick.text)));
                if (!found) {
                    const what = 'code' in pick ? `a code block with "${pick.code}"` : `the passage "${pick.text}"`;
                    missing.push(`${anchor}: ${what}`);
                    out.push(`> ${anchor} no longer has ${what}. Read that section instead.`, '');
                    continue;
                }
                out.push(found.raw, '');
            }
        }
    });
    out.push('## Next', '');
    out.push('- Run check_setup with your site (and project key) once it is deployed.');
    out.push(`- Errors and edge cases: ${pageUrl('/me/integrations')}#errors-and-edge-cases`);
    out.push(`- Every export, with types: ${pageUrl(SDK)}`);
    if (missing.length) {
        out.unshift(
            `WARNING: ${missing.length} excerpt${missing.length === 1 ? '' : 's'} could not be found in the docs as they read now. Those steps say so; read their pages rather than filling the gap.`,
            ''
        );
    }
    return { stack, text: out.join('\n').trimEnd() + '\n', missing, pages: routes.map(pageUrl) };
}
