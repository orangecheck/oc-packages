/**
 * @orangecheck/cli — shell interface to OrangeCheck.
 *
 *   oc check --addr bc1q... --min-sats 100000 --min-days 30
 *   oc verify --addr bc1q... --msg "..." --sig "..."
 *   oc verify < attestation.json
 *   oc discover --identity github:alice
 *   oc challenge issue --addr bc1q... --audience https://example.com
 *   oc challenge verify < signed.json
 *   oc chat verify event.json | --channel <id> | --handle <h> [--offline]
 *   oc login [--write] · oc status · oc logout
 *   oc me test-fire <project_key> [subtype]
 */

import { createRequire } from 'node:module';

import { Command } from 'commander';

import { runLogin, runLogout, runStatus } from './commands/account';
import { runChallengeIssue, runChallengeVerify } from './commands/challenge';
import { runChatVerify } from './commands/chat';
import { runCheck } from './commands/check';
import { runDiscover } from './commands/discover';
import {
    runMeArchetypes,
    runMeInit,
    runMeSubtypes,
    runMeTestFire,
    runMeValidateConfig,
} from './commands/me';
import { runVerify } from './commands/verify';

// The installed package's own version, so `--version` can't drift from a release.
const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

const program = new Command();

program
    .name('oc')
    .description('OrangeCheck — proof of Bitcoin stake for the open web')
    .version(version);

program
    .command('check')
    .description('Gate on the most recent attestation for a subject')
    .option('--addr <address>', 'Bitcoin address')
    .option('--id <attestation-id>', 'Attestation ID (SHA-256 hex)')
    .option('--identity <proto:ident>', 'Identity binding, e.g. github:alice')
    .option('--min-sats <n>', 'Minimum sats bonded', '0')
    .option('--min-days <n>', 'Minimum days unspent', '0')
    .option('--json', 'Emit JSON instead of human-readable output')
    .action(async (opts) => {
        await runCheck({
            addr: opts.addr,
            id: opts.id,
            identity: opts.identity,
            minSats: opts.minSats,
            minDays: opts.minDays,
            json: Boolean(opts.json),
        });
    });

program
    .command('verify')
    .description('Verify a raw (addr, msg, sig) attestation')
    .option('--addr <address>', 'Bitcoin address')
    .option('--msg <message>', 'Canonical message (as a single string)')
    .option('--sig <signature>', 'Signature')
    .option('--scheme <s>', 'bip322 | legacy', 'bip322')
    .option('--file <path>', 'Read JSON envelope from file (use `-` for stdin)')
    .option('--json', 'Emit JSON instead of human-readable output')
    .action(async (opts) => {
        await runVerify({
            addr: opts.addr,
            msg: opts.msg,
            sig: opts.sig,
            scheme: opts.scheme,
            file: opts.file,
            json: Boolean(opts.json),
        });
    });

program
    .command('discover')
    .description('List attestations for a subject')
    .option('--addr <address>', 'Bitcoin address')
    .option('--id <attestation-id>', 'Attestation ID')
    .option('--identity <proto:ident>', 'Identity binding')
    .option('--limit <n>', 'Max attestations to return', '50')
    .option('--json', 'Emit JSON instead of human-readable output')
    .action(async (opts) => {
        await runDiscover({
            addr: opts.addr,
            id: opts.id,
            identity: opts.identity,
            limit: opts.limit,
            json: Boolean(opts.json),
        });
    });

const challenge = program
    .command('challenge')
    .description('Signed-challenge auth — prove address control');

challenge
    .command('issue')
    .description('Issue a challenge message to sign')
    .requiredOption('--addr <address>', 'Bitcoin address to challenge')
    .option('--audience <url>', 'Origin-binding URL')
    .option('--purpose <label>', 'Purpose label (e.g. login, airdrop-claim)')
    .option('--ttl <seconds>', 'TTL in seconds (30-3600)')
    .option('--json', 'Emit JSON instead of plain message')
    .action(async (opts) => {
        await runChallengeIssue({
            addr: opts.addr,
            audience: opts.audience,
            purpose: opts.purpose,
            ttl: opts.ttl,
            json: Boolean(opts.json),
        });
    });

challenge
    .command('verify')
    .description('Verify a signed challenge')
    .option('--msg <message>', 'Challenge message')
    .option('--sig <signature>', 'Signature')
    .option('--file <path>', 'Read JSON envelope from file (use `-` for stdin)')
    .option('--expected-nonce <hex>', '32 hex chars; defeats replay')
    .option('--expected-audience <url>', 'Require audience match')
    .option('--expected-purpose <label>', 'Require purpose match')
    .option('--scheme <s>', 'bip322 | legacy', 'bip322')
    .option('--json', 'Emit JSON instead of human-readable output')
    .action(async (opts) => {
        await runChallengeVerify({
            msg: opts.msg,
            sig: opts.sig,
            file: opts.file,
            expectedNonce: opts.expectedNonce,
            expectedAudience: opts.expectedAudience,
            expectedPurpose: opts.expectedPurpose,
            scheme: opts.scheme,
            json: Boolean(opts.json),
        });
    });

// ── integrator commands (the me.ochk.io API) ──────────────────────────────

program
    .command('login')
    .description('Sign this machine in to your orangecheck account through ochk.io in your browser (shared with orangecheck-mcp; a new sign-in ends the one before)')
    .option('--write', 'Also let it create test projects, change them and send test events')
    .option('--no-browser', 'Print the address to open instead of opening a browser')
    .option('--issuer <origin>', 'Where sign-in happens (default https://ochk.io, or OC_ISSUER)')
    .option('--api <origin>', 'Where the project routes answer (default https://me.ochk.io, or OC_API)')
    .action(async (opts) => {
        await runLogin({ write: Boolean(opts.write), browser: opts.browser, issuer: opts.issuer, api: opts.api });
    });

program
    .command('logout')
    .description('End the sign-in at ochk.io and remove it from this machine')
    .option('--issuer <origin>', 'Where you signed in (default https://ochk.io, or OC_ISSUER)')
    .action(async (opts) => {
        await runLogout({ issuer: opts.issuer });
    });

program
    .command('status')
    .description('Whether this machine is signed in to orangecheck, and what the sign-in may do')
    .option('--issuer <origin>', 'Where you signed in (default https://ochk.io, or OC_ISSUER)')
    .option('--api <origin>', 'Where the project routes answer (default https://me.ochk.io, or OC_API)')
    .option('--json', 'Emit JSON instead of human-readable output')
    .action(async (opts) => {
        await runStatus({ issuer: opts.issuer, api: opts.api, json: Boolean(opts.json) });
    });

const me = program
    .command('me')
    .description('integrator commands for the me.ochk.io API · scaffold, validate, smoke-fire');

me.command('init')
    .description('Scaffold an IntegratorPriceConfig from one of the curated archetypes')
    .requiredOption(
        '--archetype <id>',
        'saas-paywall | marketplace | content-platform | gaming | agent-only'
    )
    .requiredOption('--project-key <pk>', 'Your project_key (e.g. pk_live_yourcompany)')
    .requiredOption('--domain <domain>', 'The domain you integrate on (e.g. yoursite.com)')
    .requiredOption('--name <name>', 'Display name for this project')
    .option('--out <path>', 'Where to write the config', 'oc-config.json')
    .option('--json', 'Emit JSON instead of human-readable output')
    .action(async (opts) => {
        await runMeInit({
            archetype: opts.archetype,
            projectKey: opts.projectKey,
            domain: opts.domain,
            name: opts.name,
            out: opts.out,
            json: Boolean(opts.json),
        });
    });

me.command('archetypes')
    .description('List the curated archetype templates')
    .option('--json', 'Emit JSON instead of human-readable output')
    .action((opts) => {
        runMeArchetypes({ json: Boolean(opts.json) });
    });

me.command('subtypes')
    .description('List billable event subtypes with descriptions and price hints')
    .option('--json', 'Emit JSON instead of human-readable output')
    .action((opts) => {
        runMeSubtypes({ json: Boolean(opts.json) });
    });

me.command('validate-config')
    .description('Lint a local IntegratorPriceConfig file (or stdin)')
    .argument('[file]', 'Path to JSON file (defaults to stdin)')
    .option('--json', 'Emit JSON instead of human-readable output')
    .action(async (file, opts) => {
        await runMeValidateConfig({
            file,
            json: Boolean(opts.json),
        });
    });

me.command('test-fire')
    .description('Send a test event under your project and call its webhooks (sign in first: oc login --write)')
    .argument('<project_key>', 'Your project key, pk_test_… or pk_live_…')
    .argument('[subtype]', 'An event the project bills (default session_creation; `oc me subtypes` lists the built-in ones)')
    .option('--issuer <origin>', 'Where you signed in (default https://ochk.io, or OC_ISSUER)')
    .option('--api <origin>', 'Where the project routes answer (default https://me.ochk.io, or OC_API)')
    .option('--origin <url>', 'Old name of --api; goes in the next minor')
    .option('--token <token>', 'An ochk.app token instead of the sign-in (or OC_BEARER_TOKEN); goes in the next minor')
    .option('--action-label <label>', 'No longer sent; goes in the next minor')
    .option('--payment-amount-sats <n>', 'No longer sent; goes in the next minor')
    .option('--json', 'Emit JSON instead of human-readable output')
    .action(async (projectKey, subtype, opts) => {
        await runMeTestFire({
            projectKey,
            subtype,
            issuer: opts.issuer,
            api: opts.api,
            origin: opts.origin,
            token: opts.token,
            actionLabel: opts.actionLabel,
            paymentAmountSats: opts.paymentAmountSats,
            json: Boolean(opts.json),
        });
    });

const chat = program.command('chat').description('OC Chat — channels, posts and directory handles');

chat.command('verify')
    .description('Verify a channel version, post or listing (file or - for stdin), a channel, or a handle')
    .argument('[file]', 'A Nostr event as JSON: kind 30110, 30111 or 30114 (- for stdin)')
    .option('--channel <id>', 'Resolve a channel by its channel_id')
    .option('--founder <address>', "The channel founder's address, if the relays may not name it")
    .option('--handle <handle>', 'Who holds a directory handle')
    .option('--channel-handle', 'With --handle: a channel handle, not a person')
    .option('--relays <csv>', "Relays to read (default: chat.ochk.io's)")
    .option('--esplora <url>', 'Esplora API for chain reads (default https://mempool.space/api)')
    .option('--offline', 'Only checks that read nothing; says what it did not check')
    .option('--json', 'Emit JSON instead of human-readable output')
    .action(async (file, opts) => {
        await runChatVerify({
            file,
            channel: opts.channel,
            founder: opts.founder,
            handle: opts.handle,
            channelHandle: Boolean(opts.channelHandle),
            relays: opts.relays,
            esplora: opts.esplora,
            offline: Boolean(opts.offline),
            json: Boolean(opts.json),
        });
    });

program.parseAsync(process.argv).catch((err) => {
    process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
});
