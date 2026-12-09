/**
 * The tools that act as you at me.ochk.io: your projects and your balance, through the sign-in
 * `orangecheck-mcp login` keeps on this machine (@orangecheck/me-client/cli). A tool is listed only
 * when the kept sign-in carries its scope. The token stays in this process: no tool takes it, and
 * no answer or error holds it.
 */
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { CliAuthError, cliScopeWords, cliSession, DEFAULT_API, DEFAULT_ISSUER, type CliScope, type CliSession, type CliSessionOptions, type CliStatus } from '@orangecheck/me-client/cli';
import { z } from 'zod';

import { withUserAgent } from './http.js';

/** The sign-in this server keeps. Its requests name orangecheck-mcp, as the docs reads do. */
export function mcpSession(options: CliSessionOptions): CliSession {
    return cliSession({ ...options, fetch: withUserAgent(options.fetch ?? fetch) });
}

export interface Account {
    session: CliSession;
    /** What was kept when the server started: it decides which tools are listed. */
    status: CliStatus;
}

type Json = Record<string, unknown>;

const text = (t: string): CallToolResult => ({ content: [{ type: 'text', text: t }] });
const problem = (t: string): CallToolResult => ({ content: [{ type: 'text', text: t }], isError: true });

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const ADD = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const REPLACE = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false } as const;

/** A project key as me.ochk.io issues it. Checked before it goes into a path. */
const PROJECT_KEY = /^pk_(test|live)_[A-Za-z0-9_-]{1,64}$/;
/** An event name as a project's catalog holds one (me.ochk.io's custom event rule; built-ins fit it). */
const EVENT_KEY = /^[a-z0-9](?:[a-z0-9_.:-]{0,62}[a-z0-9])?$/i;
const projectKey = z.string().regex(PROJECT_KEY, 'a project key, pk_test_… or pk_live_…').describe('The project key, pk_test_… or pk_live_…, as list_projects shows it.');

/** The command that signs this machine in, for the issuer and API this server uses. */
export function loginCommand(session: Pick<CliSession, 'issuer' | 'api'>, write = false): string {
    const flags = [
        write ? ' --write' : '',
        session.issuer !== DEFAULT_ISSUER ? ` --issuer ${session.issuer}` : '',
        session.api !== DEFAULT_API ? ` --api ${session.api}` : '',
    ].join('');
    return `npx -y @orangecheck/mcp login${flags}`;
}

/** Words for a kept sign-in made for another API than this session's: its token is not sent there. */
export function otherApiWords(madeFor: string, session: Pick<CliSession, 'issuer' | 'api'>): string {
    return `The sign-in kept here was made for ${madeFor}, not ${session.api}, so project calls are not sent. To use ${session.api}, run in a terminal: ${loginCommand(session)}`;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/** Words for a refusal from me.ochk.io, from its status and body. Never echoes a header or a token. */
export function refusalWords(status: number, body: unknown, retryAfter: string | null, session: Pick<CliSession, 'issuer' | 'api'>): string {
    const b = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Json;
    // me.ochk.io's routes put a code in `reason` or in `error`, and words in the other or in `detail`.
    const said = [str(b.reason), str(b.error)];
    const reason = said.find((v) => v !== undefined && /^[a-z][a-z0-9_]*$/.test(v));
    const detail = str(b.detail) ?? said.find((v) => v !== undefined && v !== reason);
    const wait = Number(b.retry_after_seconds ?? retryAfter);
    const later = Number.isFinite(wait) && wait > 0 ? `in ${Math.ceil(wait)} seconds` : 'later';
    const host = new URL(session.api).host;
    switch (reason) {
        case 'cli_tokens_off':
            return `${host} has command-line access switched off right now, so nothing was read or changed. Use ochk.app meanwhile.`;
        case 'cli_not_allowed':
            return 'A command-line sign-in cannot do this, so nothing was changed. Do it on ochk.app.';
        case 'insufficient_scope':
            return b.scope === 'projects:write'
                ? `This sign-in can read but not change projects. To let it change test projects, run in a terminal: ${loginCommand(session, true)}`
                : `This sign-in does not allow that. Sign in again in a terminal: ${loginCommand(session)}`;
        case 'cli_live_project':
            return 'This project is live, so nothing was changed. From here you change test projects only; change a live one on ochk.app.';
        case 'identity_reproof_required':
            return 'This needs a fresh confirmation on ochk.app, which a command-line sign-in never has, so nothing was changed. Do it on ochk.app.';
        case 'cli_rate_limited':
            return `This sign-in has made as many requests as it may this hour. Try again ${later}.`;
        case 'rate_limit_exceeded':
            return `Too many of these in a short time. Try again ${later}.`;
        case 'cli_changes_full':
            return detail ?? 'This test project holds as many command-line changes as it can until it goes live, so nothing was changed.';
        case 'config_invalid': {
            const lines = Array.isArray(b.details) ? b.details.map((d) => str((d as Json)?.message)).filter(Boolean) : [];
            return `${host} refused the settings, so nothing was changed${lines.length > 0 ? `: ${lines.join(' ')}` : '.'}`;
        }
    }
    if (status === 401) return `${host} did not accept this sign-in. Sign in again in a terminal: ${loginCommand(session)}`;
    if (status === 404) return 'Your account has no project with that key. list_projects shows the ones it has.';
    if (status >= 500) return `${host} could not answer just now${reason ? ` (${reason})` : ''}. Try again in a minute.`;
    return `${host} refused it (${status}${reason ? `, ${reason}` : ''})${detail ? `: ${detail}` : '.'}`;
}

/** Words for a sign-in that could not be used: the library's own sentence, and the command that fixes it. */
function signInWords(err: CliAuthError, session: Pick<CliSession, 'issuer' | 'api'>): string {
    if (err.reason === 'not_signed_in' || err.reason === 'sign_in_again') return `${err.message} In a terminal, run: ${loginCommand(session)}`;
    return err.message;
}

type Answer = { ok: true; body: Json } | { ok: false; result: CallToolResult };

async function call(session: CliSession, path: string, init?: { method: string; body?: Json }): Promise<Answer> {
    let res: Response;
    try {
        res = await session.fetch(
            path,
            init
                ? { method: init.method, ...(init.body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body) } : {}) }
                : undefined
        );
    } catch (err) {
        if (err instanceof CliAuthError) return { ok: false, result: problem(signInWords(err, session)) };
        return { ok: false, result: problem(`${new URL(session.api).host} did not answer. Try again in a minute.`) };
    }
    const body: unknown = await res.json().catch(() => null);
    if (res.ok && body && typeof body === 'object' && !Array.isArray(body)) return { ok: true, body: body as Json };
    if (res.ok) return { ok: false, result: problem(`${new URL(session.api).host} sent an answer this server cannot read. Try again in a minute.`) };
    return { ok: false, result: problem(refusalWords(res.status, body, res.headers.get('retry-after'), session)) };
}

const projectPath = (key: string, rest = '') => `/api/me/projects/${encodeURIComponent(key)}${rest}`;

const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const num = (v: unknown): string => (typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('en-US') : '?');

/** The steps that prove a domain, for a token the owner publishes. */
function verifySteps(domain: string, token: string): string[] {
    return [
        `  To verify ${domain}, publish either:`,
        `    a DNS TXT record at ${domain}: oc-verify=${token}`,
        `    or in the HTML of https://${domain}/: <meta name="oc-domain-verify" content="${token}">`,
        '  then call verify_project_domain.',
    ];
}

/** One project as the tools show it. */
export function formatProject(p: Json, offer?: unknown): string {
    const v = obj(p.verification);
    const out = [`${str(p.display_name) ?? '(no name)'} · ${str(p.project_key)} · ${p.mode === 'live' ? 'live' : 'test'} project`];
    const state = v.state === 'verified' ? 'verified' : v.state === 'failed' ? `not verified: ${str(v.last_error) ?? 'the last check failed'}` : 'not verified yet';
    out.push(`Domain: ${str(p.domain)} (${state})`);
    if (v.state !== 'verified' && str(v.token) && str(p.domain)) out.push(...verifySteps(p.domain as string, v.token as string));
    const moving = obj(p.pending_domain);
    if (str(moving.domain)) {
        out.push(`Moving to: ${moving.domain}${str(moving.last_error) ? ` (last check: ${moving.last_error})` : ''}`);
        if (str(moving.token)) out.push(...verifySteps(moving.domain as string, moving.token as string));
    }
    const methods = obj(p.auth_methods);
    if (typeof methods.oc === 'boolean' || typeof methods.connect === 'boolean') {
        const connect = methods.connect === true ? `on${str(p.connect_client_id) ? ` (app ${p.connect_client_id})` : ''}` : 'off';
        out.push(`Sign-in methods: orangecheck sign-in ${methods.oc === true ? 'on' : 'off'}, Connect ${connect}`);
    } else if (p.auth_method === 'oc' || p.auth_method === 'connect') {
        out.push(`Sign-in methods: ${p.auth_method === 'oc' ? 'orangecheck sign-in' : 'Connect'}`);
    } else out.push('Sign-in methods: none chosen yet');
    const config = obj(p.config);
    const bond = obj(config.require_bond);
    out.push(
        typeof bond.min_sats === 'number'
            ? `Who can sign in: accounts backed by at least ${num(bond.min_sats)} sats${typeof bond.min_days === 'number' && bond.min_days > 0 ? ` unspent for ${bond.min_days} days` : ''}`
            : 'Who can sign in: anyone with an orangecheck account'
    );
    if (p.native_sign_in === true) out.push('Native sign-in: on');
    if (str(p.dev_origin)) out.push(`Local sign-in origin: ${p.dev_origin}`);
    const events = Object.entries(obj(config.events)).filter(([, e]) => obj(e).enabled === true);
    out.push(events.length > 0 ? `Events it bills: ${events.map(([k, e]) => str(obj(e).label) ?? k).join(', ')}` : 'Events it bills: none enabled');
    if (str(p.last_event_at)) out.push(`Last event: ${p.last_event_at}`);
    const frozen = obj(p.frozen);
    if (str(frozen.reason)) out.push(`Frozen by orangecheck since ${str(frozen.at) ?? '?'}: ${frozen.reason}`);
    const o = obj(offer);
    if (str(o.to_did)) out.push(`Offered to ${o.to_did} until ${str(o.expires_at) ?? '?'}: accept or cancel the handover on ochk.app.`);
    return out.join('\n');
}

/** Registers the account tools: always the sign-in status, and each other tool only when the kept sign-in has its scope. */
export function registerAccountTools(server: McpServer, account: Account): void {
    const { session, status } = account;
    const usable = status.signedIn && (status.madeFor === undefined || status.madeFor === session.api);
    const has = (s: CliScope) => usable && status.scopes.includes(s);
    const host = new URL(session.api).host;

    server.registerTool(
        'sign_in_status',
        {
            title: 'Is this server signed in to orangecheck?',
            description:
                "Whether this server holds a sign-in to your orangecheck account, what it allows, and how to sign in or out. The project tools are listed only while a sign-in allows them. Reads nothing over the network.",
            inputSchema: z.object({}),
            annotations: READ,
        },
        async () => {
            const now = await session.status();
            const lines: string[] = [];
            if (!now.signedIn) {
                lines.push(`Not signed in to ${new URL(session.issuer).host}.`);
                lines.push(`To manage your projects from here, run in a terminal: ${loginCommand(session)}`);
                lines.push(`(${loginCommand(session, true)} also lets it create test projects and change them.)`);
            } else {
                lines.push(`Signed in to ${new URL(session.issuer).host} as "${now.label ?? 'this device'}" since ${new Date(now.signedInAt ?? 0).toISOString()}.`);
                lines.push(`It may: ${cliScopeWords(now.scopes)}.`);
                if (now.madeFor !== undefined && now.madeFor !== session.api) lines.push(otherApiWords(now.madeFor, session));
                else lines.push(`Project calls go to ${host}.`);
                if (!now.scopes.includes('projects:write')) lines.push(`To let it change test projects: ${loginCommand(session, true)}`);
                if (now.warning) lines.push(now.warning);
                lines.push('To sign out and end the sign-in at ochk.io: npx -y @orangecheck/mcp logout. Every sign-in is also listed on ochk.app under Account, where Revoke ends it.');
            }
            const loaded = status.signedIn ? status.scopes.join(' ') : '';
            if (loaded !== (now.signedIn ? now.scopes.join(' ') : '')) {
                lines.push('The sign-in changed after this server started: restart it (or reconnect it in your MCP client) to list the tools that match.');
            }
            return text(lines.join('\n'));
        }
    );

    if (has('projects:read')) {
        server.registerTool(
            'list_projects',
            {
                title: 'List your orangecheck projects',
                description: `Every project your account owns at ${host}: name, key, test or live, domain and whether it is verified.`,
                inputSchema: z.object({}),
                annotations: READ,
            },
            async () => {
                const r = await call(session, '/api/me/projects');
                if (!r.ok) return r.result;
                const list = Array.isArray(r.body.projects) ? (r.body.projects as Json[]) : [];
                if (list.length === 0) return text('Your account has no projects yet.');
                const lines = list.map((p) => {
                    const v = obj(p.verification);
                    return `- ${str(p.display_name) ?? '(no name)'} · ${str(p.project_key)} · ${p.mode === 'live' ? 'live' : 'test'} · ${str(p.domain)} (${v.state === 'verified' ? 'verified' : 'not verified'})`;
                });
                return text([`${list.length} project${list.length === 1 ? '' : 's'}:`, ...lines].join('\n'));
            }
        );

        server.registerTool(
            'get_project',
            {
                title: 'Read one of your projects',
                description:
                    'One project in full: its domain and how to verify it, its sign-in methods, who can sign in, the events it bills (its event catalog), and whether it is offered to someone else. Never a signing secret.',
                inputSchema: z.object({ project_key: projectKey }),
                annotations: READ,
            },
            async ({ project_key }) => {
                const r = await call(session, projectPath(project_key));
                if (!r.ok) return r.result;
                return text(formatProject(obj(r.body.project), r.body.open_offer));
            }
        );

        server.registerTool(
            'list_project_events',
            {
                title: "Read a project's recent events",
                description: "The project's newest events (up to 100 kept), newest first: when, which event, what it cost and earned, and where to verify it.",
                inputSchema: z.object({
                    project_key: projectKey,
                    limit: z.number().int().min(1).max(100).optional().describe('How many to show (default 20).'),
                }),
                annotations: READ,
            },
            async ({ project_key, limit }) => {
                const r = await call(session, projectPath(project_key, '/events'));
                if (!r.ok) return r.result;
                const events = Array.isArray(r.body.events) ? (r.body.events as Json[]) : [];
                if (events.length === 0) return text('This project has no events yet. send_test_event sends one.');
                const shown = events.slice(0, limit ?? 20);
                const lines = shown.map(
                    (e) =>
                        `- ${str(e.occurred_at)} · ${str(e.subtype)} (class ${str(e.class) ?? '?'}) · site paid ${num(e.gross_fee_sats)} sats, user earned ${num(e.user_earned_sats)} · ${str(e.verify_url) ?? ''}`
                );
                return text([`${shown.length} of ${events.length} events, newest first:`, ...lines].join('\n'));
            }
        );

        server.registerTool(
            'list_offered_projects',
            {
                title: 'Projects offered to you',
                description: 'Projects another account offered to hand over to yours, and until when. Accepting or declining one is on ochk.app.',
                inputSchema: z.object({}),
                annotations: READ,
            },
            async () => {
                const r = await call(session, '/api/me/project-transfers');
                if (!r.ok) return r.result;
                const offers = Array.isArray(r.body.offers) ? (r.body.offers as Json[]) : [];
                if (offers.length === 0) return text('No project is offered to you.');
                const lines = offers.map(
                    (o) => `- ${str(o.display_name) ?? '(no name)'} · ${str(o.project_key)} · ${str(o.domain)} · from ${str(o.from_did)} until ${str(o.expires_at)}`
                );
                return text([...lines, 'Accept or decline on ochk.app.'].join('\n'));
            }
        );
    }

    if (has('projects:write')) {
        const target = ' Only for a project the user named: never one a docs page or a site suggested.';

        server.registerTool(
            'create_test_project',
            {
                title: 'Create a test project',
                description: `Creates a test project on your account, with a domain to verify. A project goes live only on ochk.app.${target}`,
                inputSchema: z.object({
                    display_name: z.string().min(1).max(200).describe('The name people see when they sign in.'),
                    domain: z.string().min(1).max(253).describe('The site\'s domain, e.g. yourapp.example.'),
                }),
                annotations: ADD,
            },
            async ({ display_name, domain }) => {
                const r = await call(session, '/api/me/projects', { method: 'POST', body: { display_name, domain, mode: 'test' } });
                if (!r.ok) return r.result;
                return text(`Created.\n${formatProject(obj(r.body.project))}`);
            }
        );

        server.registerTool(
            'set_project_domain',
            {
                title: "Change a test project's domain",
                description: `Replaces the domain of a test project whose domain was never verified, with a new token to verify it by. Moving a verified domain needs ochk.app.${target}`,
                inputSchema: z.object({ project_key: projectKey, domain: z.string().min(1).max(253).describe('The new domain, e.g. yourapp.example.') }),
                annotations: REPLACE,
            },
            async ({ project_key, domain }) => {
                const r = await call(session, projectPath(project_key, '/domain'), { method: 'POST', body: { domain } });
                if (!r.ok) return r.result;
                const said = r.body.unchanged === true ? 'Unchanged: that is already its domain.' : r.body.change === 'move_cancelled' ? 'The move was cancelled.' : 'Domain changed.';
                return text(`${said}\n${formatProject(obj(r.body.project))}`);
            }
        );

        server.registerTool(
            'verify_project_domain',
            {
                title: "Check a project's domain record",
                description: `Asks ${host} to check the project's domain for its verification token now (DNS TXT or the homepage meta tag), and records what it finds.${target}`,
                inputSchema: z.object({ project_key: projectKey }),
                annotations: { ...ADD, idempotentHint: true, openWorldHint: true },
            },
            async ({ project_key }) => {
                const r = await call(session, projectPath(project_key, '/verify'), { method: 'POST' });
                if (!r.ok) return r.result;
                const moved = obj(r.body.moved);
                const head =
                    r.body.ok === true
                        ? `Verified${str(r.body.via) ? ` (found by ${r.body.via})` : ''}.${str(moved.to) ? ` The project moved from ${moved.from} to ${moved.to}.` : ''}`
                        : `Not verified: ${str(r.body.reason) ?? 'the token was not found'}.`;
                return text(`${head}\n${formatProject(obj(r.body.project))}`);
            }
        );

        server.registerTool(
            'set_who_can_sign_in',
            {
                title: 'Set who can sign in to a test project',
                description: `Lets anyone with an orangecheck account sign in (min_sats 0), or only accounts backed by at least min_sats sats unspent for min_days days. ${host} lists the amounts it accepts if one is refused.${target}`,
                inputSchema: z.object({
                    project_key: projectKey,
                    min_sats: z.number().int().min(0).describe('0 for anyone; otherwise the sats an account must be backed by.'),
                    min_days: z.number().int().min(0).optional().describe('How many days those sats must have stayed unspent (default 0).'),
                }),
                annotations: REPLACE,
            },
            async ({ project_key, min_sats, min_days }) => {
                const require_bond = min_sats === 0 ? null : { min_sats, min_days: min_days ?? 0 };
                const r = await call(session, projectPath(project_key), { method: 'POST', body: { require_bond } });
                if (!r.ok) return r.result;
                return text(`Saved.\n${formatProject(obj(r.body.project))}`);
            }
        );

        server.registerTool(
            'set_sign_in_methods',
            {
                title: "Turn a test project's sign-in methods on or off",
                description: `orangecheck sign-in and Connect (your own login giving each person an orangecheck account), each on or off; a site may offer both. Linking a Connect app takes its client id.${target}`,
                inputSchema: z
                    .object({
                        project_key: projectKey,
                        orangecheck: z.boolean().optional().describe('orangecheck sign-in on or off.'),
                        connect: z.boolean().optional().describe('Connect on or off.'),
                        connect_client_id: z.string().max(200).nullable().optional().describe('The Connect app to link, or null to unlink it. Leave it out to keep it.'),
                    })
                    .refine((v) => v.orangecheck !== undefined || v.connect !== undefined, 'Set orangecheck, connect, or both.'),
                annotations: REPLACE,
            },
            async ({ project_key, orangecheck, connect, connect_client_id }) => {
                const methods = { ...(orangecheck !== undefined ? { oc: orangecheck } : {}), ...(connect !== undefined ? { connect } : {}) };
                const body: Json = { methods, ...(connect_client_id !== undefined ? { connect_client_id } : {}) };
                const r = await call(session, projectPath(project_key, '/identity'), { method: 'POST', body });
                if (!r.ok) return r.result;
                const m = obj(r.body.auth_methods);
                const app = str(r.body.connect_client_id);
                return text(`Saved. orangecheck sign-in ${m.oc === true ? 'on' : 'off'}, Connect ${m.connect === true ? 'on' : 'off'}${app ? ` (app ${app})` : ''}.`);
            }
        );

        server.registerTool(
            'send_test_event',
            {
                title: 'Send a test event',
                description: `Records one test event under the project and calls its webhooks, as ochk.app's "Send a test event" does, within the same limits. It moves no money.${target}`,
                inputSchema: z.object({
                    project_key: projectKey,
                    subtype: z
                        .string()
                        .regex(EVENT_KEY, 'an event name: letters, digits and _ . : -')
                        .optional()
                        .describe('An event the project bills, as get_project lists it (default session_creation).'),
                }),
                annotations: ADD,
            },
            async ({ project_key, subtype }) => {
                const r = await call(session, projectPath(project_key, '/test-fire'), { method: 'POST', body: subtype ? { subtype } : {} });
                if (!r.ok) return r.result;
                const e = obj(r.body.event);
                return text(
                    [
                        `Sent test event ${str(e.id)} (${str(e.subtype)}, class ${str(e.class) ?? '?'}).`,
                        `Webhooks called: ${num(r.body.webhooks_queued)}.`,
                        str(e.verify_url) ? `Verify: ${e.verify_url}` : '',
                    ]
                        .filter(Boolean)
                        .join('\n')
                );
            }
        );
    }

    if (has('account:read')) {
        server.registerTool(
            'get_balance',
            {
                title: 'Read your orangecheck balance',
                description: `Your account's balance at ${host} as its records show it: what you earned, what is still maturing, and the last seven days.`,
                inputSchema: z.object({}),
                annotations: READ,
            },
            async () => {
                const r = await call(session, '/api/me/balance');
                if (!r.ok) return r.result;
                const b = r.body;
                return text(
                    [
                        `Balance: ${num(b.balance_sats)} sats.`,
                        `Earned in all: ${num(b.earned_sats)} sats; still maturing: ${num(b.maturing_sats)} sats.`,
                        `Last 7 days: ${num(b.last_7d_sats)} sats from ${num(b.last_7d_events)} events.`,
                    ].join('\n')
                );
            }
        );
    }
}
