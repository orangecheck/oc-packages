/**
 * `oc me ...` — me.ochk.io integrator commands.
 *
 *   oc me init --archetype saas-paywall --project-key pk_live_x --domain example.com --name "Example"
 *      Scaffolds a complete IntegratorPriceConfig from one of the
 *      curated archetypes (saas-paywall, marketplace, content-platform,
 *      gaming, agent-only) and writes it to ./oc-config.json (or the
 *      path supplied via --out).
 *
 *   oc me archetypes
 *      Lists every available archetype with its summary + examples.
 *      Useful when you don't yet know which template fits your site.
 *
 *   oc me validate-config [<file>]
 *      Validates an IntegratorPriceConfig file against the platform's
 *      non-negotiable rules (min sat floor, percent ranges,
 *      user_share_pct ≤ 0.8). Reads stdin when <file> is omitted.
 *
 *   oc me test-fire <project_key> [subtype]
 *      Sends one test event under your project and calls its webhooks,
 *      as ochk.app's "Send a test event" does, with the sign-in
 *      `oc login --write` keeps on this machine.
 *
 *   oc me subtypes
 *      Lists every billable event subtype with its class, description,
 *      and typical price hint. Helps integrators map their flows to
 *      the canonical subtype taxonomy.
 */

import { writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import {
    ALL_EVENT_SUBTYPES,
    ARCHETYPE_TEMPLATES,
    configFromTemplate,
    validateIntegratorConfig,
    type IntegratorArchetype,
    type IntegratorPriceConfig,
} from '@orangecheck/me-client/integrator';

import { CliAuthError, type CliSession } from '@orangecheck/me-client/cli';

import { die, exitWithJson, readStdin } from '../util';
import { loginCommand, sessionFor, type Where } from './account';

interface InitOpts {
    archetype: string;
    projectKey: string;
    domain: string;
    name: string;
    out?: string;
    json?: boolean;
}

export async function runMeInit(opts: InitOpts): Promise<void> {
    if (!opts.archetype) die('--archetype required (run `oc me archetypes` to list)');
    if (!opts.projectKey) die('--project-key required');
    if (!opts.domain) die('--domain required');
    if (!opts.name) die('--name required');
    const validIds = ARCHETYPE_TEMPLATES.map((t) => t.id);
    if (!validIds.includes(opts.archetype as IntegratorArchetype)) {
        die(`unknown archetype "${opts.archetype}". Valid: ${validIds.join(', ')}`);
    }

    const cfg = configFromTemplate(opts.archetype as IntegratorArchetype, {
        project_key: opts.projectKey,
        domain: opts.domain,
        display_name: opts.name,
    });

    const outPath = resolve(process.cwd(), opts.out ?? 'oc-config.json');
    await writeFile(outPath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');

    if (opts.json) {
        exitWithJson({ ok: true, written: outPath, config: cfg });
    }
    process.stdout.write(`✓ wrote ${outPath}\n`);
    process.stdout.write(`  archetype:  ${opts.archetype}\n`);
    process.stdout.write(`  project:    ${opts.projectKey}\n`);
    process.stdout.write(`  domain:     ${opts.domain}\n`);
    const enabledCount = Object.values(cfg.events).filter((e) => e?.enabled).length;
    process.stdout.write(`  enabled:    ${enabledCount} of ${ALL_EVENT_SUBTYPES.length} subtypes\n`);
    process.stdout.write(
        `\nnext: review ${outPath}, then submit it from your project at https://ochk.app/me/projects.\n`
    );
}

export function runMeArchetypes(opts: { json?: boolean }): void {
    if (opts.json) {
        exitWithJson({ ok: true, archetypes: ARCHETYPE_TEMPLATES });
    }
    process.stdout.write('Available archetypes:\n\n');
    for (const t of ARCHETYPE_TEMPLATES) {
        process.stdout.write(`  ${t.id}\n`);
        process.stdout.write(`    ${t.label} · ${t.summary}\n`);
        const enabled = Object.entries(t.events)
            .filter(([, c]) => c?.enabled)
            .map(([s]) => s);
        process.stdout.write(`    enabled: ${enabled.join(', ')}\n`);
        process.stdout.write(`    examples: ${t.examples.join(' · ')}\n\n`);
    }
    process.stdout.write('use: oc me init --archetype <id> --project-key <pk> --domain <d> --name <n>\n');
}

export function runMeSubtypes(opts: { json?: boolean }): void {
    if (opts.json) {
        exitWithJson({ ok: true, subtypes: ALL_EVENT_SUBTYPES });
    }
    process.stdout.write('Billable event subtypes:\n\n');
    let lastClass = '';
    for (const meta of ALL_EVENT_SUBTYPES) {
        if (meta.class !== lastClass) {
            const classLabel =
                meta.class === 'A'
                    ? 'class A · durable state transitions'
                    : meta.class === 'B'
                      ? 'class B · action-bound'
                      : 'class C · session';
            process.stdout.write(`\n[${classLabel}]\n`);
            lastClass = meta.class;
        }
        process.stdout.write(`  ${meta.id}\n`);
        process.stdout.write(`    fires when: ${meta.fires_when}\n`);
        process.stdout.write(`    example:    ${meta.example}\n`);
        process.stdout.write(`    price hint: ${meta.typical_price_hint}\n\n`);
    }
}

interface ValidateOpts {
    file?: string;
    json?: boolean;
}

export async function runMeValidateConfig(opts: ValidateOpts): Promise<void> {
    let raw: string;
    if (opts.file) {
        raw = await readFile(resolve(process.cwd(), opts.file), 'utf8');
    } else {
        raw = await readStdin();
        if (!raw) die('no config file given and stdin is empty (try `cat config.json | oc me validate-config`)');
    }
    let cfg: IntegratorPriceConfig;
    try {
        cfg = JSON.parse(raw) as IntegratorPriceConfig;
    } catch (err) {
        die(`config is not valid JSON: ${(err as Error).message}`);
    }
    const result = validateIntegratorConfig(cfg);
    if (opts.json) {
        exitWithJson({ ok: result.ok, errors: result.errors }, result.ok ? 0 : 1);
    }
    if (result.ok) {
        const enabledCount = Object.values(cfg.events).filter((e) => e?.enabled).length;
        process.stdout.write(`✓ valid · ${enabledCount} subtype(s) enabled · ready to submit\n`);
        return;
    }
    process.stderr.write('✗ config has errors:\n');
    for (const err of result.errors) {
        const prefix = err.subtype ? `  [${err.subtype}] ` : '  ';
        process.stderr.write(`${prefix}${err.message}\n`);
    }
    process.exit(1);
}

interface TestFireOpts extends Where {
    projectKey: string;
    subtype?: string;
    /** No longer sent: the test event names itself. */
    actionLabel?: string;
    /** No longer sent: me.ochk.io picks a sample amount for a percent-priced event. */
    paymentAmountSats?: string;
    /** The old name of `api`. */
    origin?: string;
    /** An ochk.app token, as OC_BEARER_TOKEN; kept for this minor only. */
    token?: string;
    json?: boolean;
}

/** A project key as me.ochk.io makes one: its mode, then base64url. */
const PROJECT_KEY = /^pk_(test|live)_[A-Za-z0-9_-]{1,64}$/;
/** An event name as a project's catalog holds one (me.ochk.io's custom event rule; built-ins fit it). */
const EVENT_KEY = /^[a-z0-9](?:[a-z0-9_.:-]{0,62}[a-z0-9])?$/i;

/** Whether a pasted token says it is for ochk.app: only to choose whether to send it, never to trust it. */
function forOchkApp(token: string): boolean {
    try {
        const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { aud?: unknown };
        const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
        return aud.includes('https://ochk.app');
    } catch {
        return false;
    }
}

/** Words for a refusal of a test event, from its status and body. */
function refusalWords(status: number, body: unknown, session: CliSession, pasted: string | null): string {
    const b = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    const said = [b.reason, b.error].filter((v): v is string => typeof v === 'string' && v.length > 0);
    const code = said.find((v) => /^[a-z][a-z0-9_]*$/.test(v));
    const detail = typeof b.detail === 'string' && b.detail ? b.detail : said.find((v) => v !== code);
    const wait = Number(b.retry_after_seconds);
    const later = Number.isFinite(wait) && wait > 0 ? `in ${Math.ceil(wait)} seconds` : 'later';
    const api = new URL(session.api).host;
    switch (code) {
        case 'insufficient_scope':
            return `This sign-in can read projects but not send test events. Run: ${loginCommand(session, true)}`;
        case 'cli_tokens_off':
            return `${api} has command-line access switched off right now, so nothing was sent. Use "Send a test event" on ochk.app meanwhile.`;
        case 'cli_not_allowed':
            return 'A command-line sign-in cannot do this. Do it on ochk.app.';
        case 'cli_rate_limited':
            return `This sign-in has made as many requests as it may this hour. Try again ${later}.`;
        case 'rate_limit_exceeded':
            return `Too many test events in a short time. Try again ${later}.`;
    }
    if (status === 401) {
        return pasted
            ? `${api} did not accept ${pasted}. Run ${loginCommand(session, true)} and unset it.`
            : `${api} did not accept this sign-in. Run: ${loginCommand(session, true)}`;
    }
    if (status === 404) return 'Your account has no project with that key.';
    if (status >= 500) return `${api} could not answer just now${code ? ` (${code})` : ''}. Try again in a minute.`;
    return `${api} refused it (${status}${code ? `, ${code}` : ''})${detail ? `: ${detail}` : '.'}`;
}

export async function runMeTestFire(opts: TestFireOpts): Promise<void> {
    if (!opts.projectKey) die('project_key required');
    if (!PROJECT_KEY.test(opts.projectKey)) die(`"${opts.projectKey}" is not a project key: pk_test_… or pk_live_…, as ochk.app shows it`);
    if (opts.subtype !== undefined && (!EVENT_KEY.test(opts.subtype) || opts.subtype in Object.prototype)) {
        die(`unknown subtype "${opts.subtype}" · run \`oc me subtypes\` for the built-in ones; a custom event must be in the project's catalog`);
    }
    const warn = (line: string) => process.stderr.write(`warning: ${line}\n`);
    if (opts.actionLabel !== undefined) warn('--action-label is no longer sent: the test event names itself.');
    if (opts.paymentAmountSats !== undefined) warn('--payment-amount-sats is no longer sent: me.ochk.io picks a sample amount for a percent-priced event.');

    const session = sessionFor({ ...opts, api: opts.api ?? opts.origin ?? (process.env.OC_ORIGIN || undefined) });

    // A pasted token still works for this minor, and only an ochk.app one: me.ochk.io takes no other here.
    const pastedAs = opts.token !== undefined ? '--token' : process.env.OC_BEARER_TOKEN ? 'OC_BEARER_TOKEN' : null;
    const pasted = opts.token ?? process.env.OC_BEARER_TOKEN ?? '';
    let bearer: string | null = null;
    if (pastedAs && forOchkApp(pasted)) {
        bearer = pasted;
        warn(`${pastedAs} still works in this version and stops in the next. Run ${loginCommand(session, true)} once instead.`);
    } else if (pastedAs) {
        warn(`${pastedAs} is not an ochk.app token, so it was not used.`);
    }

    const path = `/api/me/projects/${encodeURIComponent(opts.projectKey)}/test-fire`;
    const init = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts.subtype ? { subtype: opts.subtype } : {}),
    };
    let res: Response;
    try {
        res = bearer
            ? await fetch(`${session.api}${path}`, {
                  ...init,
                  headers: { ...init.headers, Authorization: `Bearer ${bearer}` },
                  redirect: 'error',
              })
            : await session.fetch(path, init);
    } catch (err) {
        if (err instanceof CliAuthError) {
            const fix = err.reason === 'not_signed_in' || err.reason === 'sign_in_again' ? ` Run: ${loginCommand(session, true)}` : '';
            if (opts.json) exitWithJson({ ok: false, error: err.reason, message: `${err.message}${fix}` }, 1);
            die(`${err.message}${fix}`);
        }
        die(`${new URL(session.api).host} did not answer: ${(err as Error).message}`);
    }
    const json: unknown = await res.json().catch(() => null);

    if (opts.json) {
        exitWithJson({ ok: res.ok, status: res.status, response: json }, res.ok ? 0 : 1);
    }
    if (!res.ok) {
        process.stderr.write(`✗ ${refusalWords(res.status, json, session, bearer ? pastedAs : null)}\n`);
        process.exit(1);
    }
    const r = (json ?? {}) as { event?: { id?: string; subtype?: string; class?: string; verify_url?: string }; webhooks_queued?: number };
    process.stdout.write(`✓ test event ${r.event?.id ?? '?'} (${r.event?.subtype ?? '?'}, class ${r.event?.class ?? '?'})\n`);
    process.stdout.write(`  webhooks called: ${r.webhooks_queued ?? 0}\n`);
    if (r.event?.verify_url) process.stdout.write(`  verify: ${r.event.verify_url}\n`);
}
