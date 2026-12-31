import type { Meta, StoryObj } from '@storybook/react';

import { Code2, Package, Sparkles } from 'lucide-react';

import { failureText } from '../format';
import { Button, StatusPill } from '../primitives';
import { useEffect, useState } from 'react';

import {
    ActivityList,
    CodeBlock,
    ContentsLink,
    ContentsNav,
    DataTable,
    DocColumns,
    DocHeader,
    DocLayout,
    EmptyState,
    Frame,
    HashChip,
    KeyValueList,
    LoadError,
    LoadingBlock,
    Monogram,
    Notice,
    PackageCard,
    PageHeader,
    PageHero,
    Prose,
    ProgressSteps,
    Sats,
    SatsFigure,
    SplitBar,
    StatCard,
    StatGrid,
    StepGrid,
    Toc,
    TruthTable,
    UsdApprox,
    useActiveEntry,
} from './index';

const meta: Meta = { title: 'Components' };
export default meta;

export const Steps: StoryObj = {
    render: () => (
        <div className="flex flex-col gap-12">
            <StepGrid
                items={[
                    { title: 'Sign in', body: 'The way they always do. Email or a wallet. Nothing new to learn.' },
                    { title: 'Earn', badge: 'in testing', body: 'Small amounts for things they already do online, shared by your app.' },
                    { title: 'Own', badge: 'on the path', body: 'Over time, it moves into a wallet they hold themselves.' },
                ]}
            />
            <StepGrid
                look="plain"
                items={[
                    { title: 'Sign one message', body: 'A user signs one message with their Bitcoin address. Nothing else to fill in.' },
                    { title: 'You set the bar', body: 'Your app checks the address held a minimum of sats, unspent, for a minimum number of days.' },
                    { title: 'Nothing moves', body: 'No sats change hands. Nobody holds them. Anyone can check the result against Bitcoin.' },
                ]}
            />
            <div className="rounded-[1.5rem] bg-oca-ink p-8">
                <StepGrid
                    look="ink"
                    items={[
                        { title: 'You shape it', body: 'What your integration needs gets built. Real needs, not guesses.' },
                        { title: 'A direct line', body: 'You talk to the person who built it. Not a sales team.' },
                        { title: 'Ready when it opens', body: 'Integrate during testing. Be live when real users arrive early next year.' },
                    ]}
                />
            </div>
            <StepGrid
                look="line"
                items={[
                    { title: 'An app decides to pay', body: 'Always, only in promos, or never. Each app sets what each event earns you.' },
                    { title: 'You do something real', body: 'Join an app, take an action, or spend time there. Sessions and actions count, never clicks.' },
                    { title: 'You keep up to 80%', badge: 'in testing', body: 'The reward lands in your activity, with a receipt signed and timestamped on Bitcoin.' },
                ]}
            />
        </div>
    ),
};

export const Packages: StoryObj = {
    render: () => (
        <div className="rounded-[1.5rem] bg-oca-ink p-8">
            <PackageCard
                items={[
                    { title: 'A drop-in gate', code: '@orangecheck/gate', note: 'Middleware for Express, Next, Fastify, Hono and Workers.' },
                    { title: 'A Nostr relay filter', code: '@orangecheck/relay-filter', note: 'For strfry. Turns away events from npubs with no bitcoin behind them.' },
                    { title: 'Sign in with Bitcoin', code: '<OcSignInButton />', kind: 'tag', note: 'React components, and sessions that work across your sites.' },
                    { title: 'All of it open', code: 'MIT code · CC-BY-4.0 specs', kind: 'link', note: 'TypeScript and Python SDKs. Fork it or host it yourself.' },
                ]}
            />
        </div>
    ),
};

// A tone makes PackageCard a tile, as ochk.app's /apps draws one: white, ink and orange.
export const PackageTiles: StoryObj = {
    name: 'Package tiles',
    render: () => (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1.45fr_1fr]">
            <PackageCard tone="ink" icon={<Code2 />} label="01 · @orangecheck/me-client" title="Sign-in that keeps bots out" note="A sign-in button, and session checks for Next.js, Express and Hono that hold accounts to your bar.">
                <CodeBlock lang="sh" code="yarn add @orangecheck/me-client" />
            </PackageCard>
            <PackageCard tone="brand" icon={<Sparkles />} label="02 · @orangecheck/me-client" title="Pay your users, when you choose" note="Report the events you value. Always or in promos, your users get paid and you get a receipt.">
                <ul className="mt-auto border-t border-border">
                    {['Off, always, or in promos.', 'Your users keep up to 80%', 'A receipt for every event'].map((l) => (
                        <li key={l} className="border-b border-border py-3.5 text-[1.0625rem]">
                            {l}
                        </li>
                    ))}
                </ul>
            </PackageCard>
            <PackageCard tone="card" icon={<Package />} label="03 · @orangecheck/gate" title="A drop-in gate" note="Middleware for Express, Next, Fastify, Hono and Workers." className="lg:col-span-2" />
        </div>
    ),
};

export const Truth: StoryObj = {
    name: 'Truth table',
    render: () => (
        <TruthTable
            className="max-w-4xl"
            rows={[
                { status: 'yes', what: 'Open source. Anyone can verify it against Bitcoin.' },
                { status: 'yes', what: 'No token. No ads.' },
                { status: 'testing', what: 'Earning on me.ochk.io. Payouts run on test networks until testing ends.' },
                { status: 'testing', what: "Custody. orangecheck holds it today, then independent operators, then users' own wallets." },
                { status: 'not-yet', what: 'No KYC, verified by an outside review.' },
            ]}
        />
    ),
};

export const Money: StoryObj = {
    render: () => (
        <div className="flex flex-col gap-8">
            <SatsFigure label="Balance" value={12840} hint="held by orangecheck during testing" />
            <div className="flex flex-col gap-2 text-lg">
                <Sats value={21000} /> <Sats value={1} /> <Sats value={-2100} />
                <Sats value={8_400_000} compact /> <Sats value={250} signed />
                <span>
                    <Sats value={null} /> (never measured, not zero)
                </span>
                <UsdApprox sats={12840} usdPerBtc={68000} />
            </div>
        </div>
    ),
};

export const Data: StoryObj = {
    render: () => (
        <div className="flex flex-col gap-10">
            <PageHeader
                eyebrow="Balance"
                title="Your balance"
                description="What you've earned, where it's held, and how to take it out."
                actions={<Button>Cash out</Button>}
            />
            <StatGrid>
                <StatCard label="Balance" value={<Sats value={12840} />} />
                <StatCard label="Earned this month" value={<Sats value={3120} />} hint="from 4 apps" />
                <StatCard label="Waiting" value={<Sats value={900} />} hint="on a release schedule" />
                <StatCard label="Paid out" value={<Sats value={null} />} hint="nothing yet" />
            </StatGrid>
            <KeyValueList
                items={[
                    { label: 'Account id', value: <HashChip value="ed30f1d9fc9acf7a88283069a2f97fc8" head={8} tail={6} /> },
                    { label: 'Payout destination', value: 'you@example.com' },
                    { label: 'Network', value: 'signet (testing)' },
                ]}
            />
            <DataTable
                caption="Recent events"
                rowKey={(r) => r.id}
                // Each row opens its event: the whole row is the link, named by what happened.
                rowHref={(r) => `#event-${r.id}`}
                linkColumn="what"
                columns={[
                    { key: 'site', header: 'Site', cell: (r) => r.site },
                    { key: 'what', header: 'What', cell: (r) => r.what },
                    { key: 'sats', header: 'You earned', align: 'end', cell: (r) => <Sats value={r.sats} signed /> },
                ]}
                rows={[
                    { id: '1', site: 'chat.ochk.io', what: 'session', sats: 38 },
                    { id: '2', site: 'lumen notes', what: 'account created', sats: 210 },
                    { id: '3', site: 'stamp.ochk.io', what: 'stamp signed', sats: 28 },
                ]}
            />
            <ActivityList
                items={[
                    { id: 'a', title: 'Paid out', meta: 'to you@example.com · 2 days ago', trailing: <Sats value={-5000} /> },
                    { id: 'b', title: 'Earned on lumen notes', meta: 'account created · 5 days ago', leading: <Monogram name="Lumen Notes" size="sm" />, trailing: <Sats value={210} signed /> },
                ]}
            />
            <ProgressSteps
                steps={[
                    { label: 'Sign in', state: 'done' },
                    { label: 'Bind a payout address', hint: 'Where your sats go when you cash out.', state: 'current' },
                    { label: 'First payout', state: 'upcoming' },
                ]}
            />
            <div className="grid gap-4 md:grid-cols-2">
                <Notice tone="brand" title="Earning runs on test networks">
                    Payouts use testnet sats until testing ends in February.
                </Notice>
                <Notice tone="warning" title="Payout held" action={<Button size="sm" variant="secondary">Details</Button>}>
                    We could not confirm a payout reached you. It is held until someone checks the node.
                </Notice>
            </div>
            <EmptyState title="No projects yet" action={<Button>Start a project</Button>}>
                A project gets you keys, a signing secret and a place to watch events arrive.
            </EmptyState>
        </div>
    ),
};

export const Split: StoryObj = {
    name: 'Split bar',
    render: () => (
        <div className="max-w-2xl rounded-2xl bg-brand p-8 text-brand-foreground">
            <SplitBar
                caption="Every sat an app pays for an event"
                segments={[
                    { pct: 80, label: 'Up to this much goes to the person', tone: 'card' },
                    { pct: 20, label: 'orangecheck keeps this', tone: 'ink' },
                ]}
            />
        </div>
    ),
};

export const Monograms: StoryObj = {
    name: 'Monogram',
    render: () => (
        <div className="flex flex-col gap-6">
            <div className="flex flex-wrap items-center gap-3">
                {['Lumen Notes', 'Acme Labs', 'Halfway Books', 'Kestrel Labs', '21 Futures', 'Pine & Co'].map((n) => (
                    <Monogram key={n} name={n} />
                ))}
            </div>
            <div className="flex items-center gap-3">
                <Monogram name="Lumen Notes" size="2xs" />
                <Monogram name="Lumen Notes" size="xs" />
                <Monogram name="Lumen Notes" size="sm" />
                <Monogram name="Lumen Notes" size="md" />
                <Monogram name="Lumen Notes" size="lg" />
            </div>
        </div>
    ),
};

export const Status: StoryObj = {
    name: 'Status pill',
    render: () => (
        <div className="flex flex-col gap-4">
            <StatusPill>In testing · payouts start when testing ends</StatusPill>
            <StatusPill pulse={false}>Sign-in is live</StatusPill>
        </div>
    ),
};

export const Heroes: StoryObj = {
    name: 'Page hero and document layout',
    parameters: { fullBleed: true },
    render: () => (
        <div>
            <PageHero
                eyebrow="Who holds what"
                title="Every sat has a holder, named."
                lead="Today orangecheck holds what accrues. This page says who replaces it, and when."
                actions={
                    <>
                        <Button>See the live state</Button>
                        <Button variant="secondary">Read the plan</Button>
                    </>
                }
                art={<div className="aspect-[4/3] rounded-[1.25rem] bg-muted" />}
            >
                <StatusPill>In testing · sats accrue, payouts come later</StatusPill>
            </PageHero>
            <DocLayout
                header={
                    <DocHeader
                        eyebrow="Legal"
                        title="Privacy policy"
                        lead="What orangecheck stores, why, and for how long."
                        meta="Updated 15 October 2026"
                    />
                }
                toc={[
                    { id: 'what', num: '01', label: 'What we store' },
                    { id: 'why', num: '02', label: 'Why we store it' },
                    { id: 'how-long', num: '03', label: 'How long we keep it' },
                ]}
            >
                <Prose>
                    {['what', 'why', 'how-long'].map((id) => (
                        <section key={id}>
                            <h2 id={id}>{id === 'what' ? 'What we store' : id === 'why' ? 'Why we store it' : 'How long we keep it'}</h2>
                            <p>
                                A paragraph of the document, set at a readable measure. The heading above is always
                                smaller than the page's own title.
                            </p>
                            <p>Another paragraph, so the table of contents has something to follow.</p>
                        </section>
                    ))}
                </Prose>
            </DocLayout>
        </div>
    ),
};

const CONTENTS = [
    ['scope', 'What this covers'],
    ['report', 'How to report a problem'],
    ['keys', 'Which keys we hold'],
    ['relays', 'Which relays we read'],
    ['changes', 'When this page changes'],
] as const;

export const Contents: StoryObj = {
    name: 'Long page: contents beside the text',
    parameters: { fullBleed: true },
    // A page that keeps its own sections (ochk.app's /security) sets them in DocColumns with a Toc.
    render: () => (
        <Frame padded={false}>
            <DocColumns
                nav={
                    <Toc
                        entries={CONTENTS.map(([id, label], i) => ({ id, num: String(i + 1).padStart(2, '0'), label }))}
                        aside={<p className="text-[0.8125rem] leading-snug text-muted-foreground">We aim to reply to every report within 30 days. We can't promise a time to a fix yet.</p>}
                    />
                }
            >
                <Prose>
                    {CONTENTS.map(([id, label]) => (
                        <section key={id}>
                            <h2 id={id}>{label}</h2>
                            <p>
                                A paragraph of the page, set at a readable measure, long enough to wrap across a few
                                lines so the contents have something to follow as the page scrolls.
                            </p>
                            <p>Another paragraph, so each section is taller than the reading line.</p>
                        </section>
                    ))}
                </Prose>
            </DocColumns>
        </Frame>
    ),
};

const RELEASES: [month: string, list: [id: string, day: string, version: string][]][] = [
    ['November', [['v2-3', '6', 'v2.3'], ['v2-2', '2', 'v2.2']]],
    ['October', [['v2-1', '28', 'v2.1'], ['v2-0', '14', 'v2.0']]],
];

function OwnContents() {
    const active = useActiveEntry(RELEASES.flatMap(([, list]) => list.map(([id]) => id)), 0, 0.35);
    return (
        <ContentsNav
            active={active}
            list={
                <div className="flex flex-col gap-5">
                    {RELEASES.map(([month, list]) => (
                        <div key={month} className="flex flex-col gap-2">
                            <p className="oca-label border-t border-border pt-3">{month}</p>
                            <ol className="border-l border-border">
                                {list.map(([id, day, version]) => (
                                    <li key={id}>
                                        <ContentsLink id={id} here={active === id}>
                                            <span className="w-5 shrink-0 font-mono text-[0.75rem] tabular-nums text-oca-subtle">{day}</span>
                                            <span>{version}</span>
                                        </ContentsLink>
                                    </li>
                                ))}
                            </ol>
                        </div>
                    ))}
                </div>
            }
        />
    );
}

export const ContentsOfYourOwn: StoryObj = {
    name: 'Long page: contents of your own',
    parameters: { fullBleed: true },
    // Contents a numbered list cannot hold (ochk.app's changelog, by month): ContentsNav over ContentsLinks.
    render: () => (
        <Frame padded={false}>
            <DocColumns nav={<OwnContents />}>
                <Prose>
                    {RELEASES.flatMap(([, list]) => list).map(([id, , version]) => (
                        <section key={id}>
                            <h2 id={id}>{version}</h2>
                            <p>
                                What changed in this release, said for the person it changed for, long enough to wrap
                                across a few lines so the contents have something to follow as the page scrolls.
                            </p>
                            <p>Another paragraph, so each release is taller than the reading line.</p>
                        </section>
                    ))}
                </Prose>
            </DocColumns>
        </Frame>
    ),
};

export const StatsShapes: StoryObj = {
    name: 'Stat grids: odd counts and all zero',
    render: () => (
        <div className="flex max-w-5xl flex-col gap-8">
            <StatGrid>
                <StatCard label="Balance" value={<Sats value={12840} />} raw={12840} />
                <StatCard label="Earned this month, across every app you use" value={<Sats value={3120} />} raw={3120} />
                <StatCard label="Waiting" value={<Sats value={900} />} raw={900} hint="on a release schedule" />
                <StatCard label="Apps" value="3" raw={3} />
                <StatCard label="Paid out" value={<Sats value={0} />} raw={0} />
            </StatGrid>
            <StatGrid empty="Nothing billed yet. Events you fire will show here.">
                <StatCard label="Billed (7d)" value={<Sats value={0} />} raw={0} />
                <StatCard label="Billed (30d)" value={<Sats value={0} />} raw={0} />
                <StatCard label="Events" value="0" raw={0} />
            </StatGrid>
        </div>
    ),
};

export const TablePhone: StoryObj = {
    name: 'Table: widths, numbers, phone cards',
    render: () => (
        <DataTable
            caption="Audit"
            rowKey={(r) => r.id}
            columns={[
                { key: 'when', header: 'When', cell: (r) => r.when, width: '9rem' },
                { key: 'action', header: 'Action', cell: (r) => r.action, primary: true },
                {
                    key: 'target',
                    header: 'Target',
                    cell: (r) => <HashChip value={r.target} head={10} tail={6} />,
                    minWidth: '14rem',
                },
                { key: 'sats', header: 'Sats', cell: (r) => r.sats.toLocaleString('en-US'), numeric: true },
            ]}
            rows={[
                { id: '1', when: '15 Oct, 16:32', action: 'Network set to signet', target: 'oc-me-federation-bootstrap-1', sats: 0 },
                { id: '2', when: '15 Oct, 14:02', action: 'Balance topped up', target: 'pk_test_VRBJTYIdV0i5zfuj', sats: 100000 },
            ]}
        />
    ),
};

function LoadingDemo() {
    const [key, setKey] = useState(0);
    return <LoadingBlock key={key} timeoutMs={3000} onRetry={() => setKey((k) => k + 1)} />;
}

// A read that fails after a moment: the error keeps the skeleton's height, and the line under it stays put.
function LoadErrorDemo() {
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        if (failed) return;
        const t = setTimeout(() => setFailed(true), 1500);
        return () => clearTimeout(t);
    }, [failed]);
    return (
        <div className="flex flex-col gap-3">
            {failed ? (
                <LoadError title="Your balance did not load." rows={3} onRetry={() => setFailed(false)}>
                    {failureText(new TypeError('Failed to fetch'))}
                </LoadError>
            ) : (
                <LoadingBlock label="Loading your balance" />
            )}
            <p className="text-sm text-muted-foreground">Under the read, where it was.</p>
        </div>
    );
}

export const CodeCaptionWithCode: StoryObj = {
    name: 'Code, its caption holding code',
    render: () => (
        // A caption that is not a string names nothing; label names the code once its long line scrolls.
        <div className="flex max-w-md flex-col gap-8">
            <CodeBlock
                lang="ts"
                label="The session route, pages/api/auth/session.ts"
                caption={
                    <>
                        The session route, <code>pages/api/auth/session.ts</code>
                    </>
                }
                code={'export default withOcAuth(async (req, res) => res.status(200).json({ ok: true, did_oc: req.ocSession?.did_oc ?? null }));'}
            />
        </div>
    ),
};

export const CodeAndStates: StoryObj = {
    name: 'Code, notices, loading, a failed read',
    render: () => (
        <div className="flex max-w-3xl flex-col gap-8">
            <CodeBlock
                caption="Node · fire an event"
                maxLines={6}
                code={[
                    "import { oc } from '@orangecheck/me-client';",
                    '',
                    'await oc.event.fire({',
                    "  project_key: 'pk_test_VRBJTYIdV0i5zfuj', subtype: 'comment.posted', signingSecret: process.env.OC_SIGNING_SECRET!,",
                    '  accountId: session.accountId,',
                    '  idempotencyKey: crypto.randomUUID(),',
                    '});',
                    '',
                    '// A retry with the same key never bills twice.',
                    '// The earner rides inside the bytes you sign.',
                ].join('\n')}
            />
            <Notice title="Payouts start when testing ends">Earning runs on test networks until then.</Notice>
            <Notice tone="brand" title="Your balance is low" action={<Button size="sm" variant="secondary">Top up</Button>}>
                Events stop billing when it runs out.
            </Notice>
            <Notice tone="danger" title="That key was rejected">The signature did not match the address.</Notice>
            <LoadError title="Webhooks did not load." onRetry={() => {}}>
                The server could not read them just now.
            </LoadError>
            <LoadingDemo />
            <LoadErrorDemo />
        </div>
    ),
};
