/**
 * `oc chat verify` over an injected network: a channel founded by a did:oc
 * session device, its versions and a post, served from memory. Checks what is
 * printed, what --offline says it skipped, and the exit codes.
 */

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ed25519 } from '@noble/curves/ed25519';
import { addressFromPrivateKey, signMessage } from '@orangecheck/bip322';
import {
    CHAT_RELAYS,
    channelId,
    descriptorId,
    DEVICE_RECORD_RELAYS,
    deviceDtag,
    DIRECTORY_RELAYS,
    postDtag,
    postId,
    versionDtag,
    type DescriptorContent,
    type NostrEvent,
    type PostContent,
} from '@orangecheck/chat-core';
import {
    buildBindingStatement,
    deriveNostrKey,
    finalizeDeviceEvent,
    generateDeviceKey,
    signNostrEvent,
} from '@orangecheck/lock-device';
import { DEFAULT_RELAYS, matchFilter } from '@orangecheck/nostr-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { liveNet, netFor, relaySets, runChatVerify, type ChatNet, type RawQuery } from '../commands/chat';

// Off unless a test sets it: the version read's flags as a test needs them, over
// what chat-core's real read returned.
const forceRead = vi.hoisted(() => ({ truncated: undefined as boolean | undefined, incomplete: undefined as boolean | undefined }));
vi.mock('@orangecheck/chat-core', async (importOriginal) => {
    const real = await importOriginal<typeof import('@orangecheck/chat-core')>();
    return {
        ...real,
        readChannelVersions: async (...args: Parameters<typeof real.readChannelVersions>) => {
            const r = await real.readChannelVersions(...args);
            return {
                ...r,
                ...(forceRead.truncated !== undefined ? { truncated: forceRead.truncated } : {}),
                ...(forceRead.incomplete !== undefined ? { incomplete: forceRead.incomplete } : {}),
            };
        },
    };
});

class ExitCalled extends Error {
    constructor(public code: number) {
        super(`process.exit(${code})`);
    }
}

const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const HOST_SK = new Uint8Array(32).fill(42);
const HOST = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: b64url(ed25519.getPublicKey(HOST_SK)) };
const FOUNDER = 'did:oc:' + 'a'.repeat(32);
const enc = (s: string) => new TextEncoder().encode(s);

function sessionDevice(did: string) {
    const kp = generateDeviceKey();
    const { nostrSk, nostrPk } = deriveNostrKey(kp.device_sk);
    const st = `oc-chat:device-vouch:v1\ndid_oc: ${did}\ndevice_pk: ${kp.device_pk}\nnostr_pk: ${nostrPk}\ndevice_id: ${kp.device_id}\nissued_at: 1780000000\n`;
    const h = b64url(enc(JSON.stringify({ alg: 'EdDSA', typ: 'oc-chat-device-vouch', kid: 'k' })));
    const p = b64url(enc(st));
    const vouch = `${h}.${p}.${b64url(ed25519.sign(enc(`${h}.${p}`), HOST_SK))}`;
    const record = signNostrEvent(
        {
            pubkey: nostrPk,
            kind: 30078,
            created_at: 1780000000,
            content: 's\n',
            tags: [
                ['d', `oc-chat:device:${did}`],
                ['addr', did],
                ['device_id', kp.device_id],
                ['device_pk', kp.device_pk],
                ['auth', 'session'],
                ['binding_sig', ''],
                ['vouch', vouch],
            ],
        },
        nostrSk
    );
    return { kp, nostrSk, nostrPk, record };
}

const founder = sessionDevice(FOUNDER);
const genesis: DescriptorContent = {
    v: 1,
    channel_id: channelId(FOUNDER, 'town'),
    slug: 'town',
    founder_address: FOUNDER,
    founder_inbox_pubkey: founder.nostrPk,
    read: 'public',
    encryption: null,
    write: { policy: 'open', utxo_floor_confs: 0, utxo_floor_sats: 0, allowlist_root: null, rooted: false },
    admins: [],
    moderators: [],
    title: 'Town',
    description: '',
    avatar: null,
    rules: null,
    directory_opt_in: false,
    created_at: 1780000100,
    supersedes: null,
};
const did = descriptorId(genesis);
const version = signNostrEvent(
    {
        pubkey: founder.nostrPk,
        kind: 30110,
        created_at: genesis.created_at,
        content: JSON.stringify(genesis),
        tags: [
            ['d', versionDtag(did)],
            ['t', genesis.channel_id],
            ['binding', JSON.stringify(founder.record)],
        ],
    },
    founder.nostrSk
);
const postContent: PostContent = {
    v: 1,
    kind: 'chat-channel',
    channel_id: genesis.channel_id,
    author_address: FOUNDER,
    author_inbox_pubkey: founder.nostrPk,
    body: 'gm',
    seq: 0,
    parent_id: null,
};
const post = signNostrEvent(
    {
        pubkey: founder.nostrPk,
        kind: 30111,
        created_at: 1780000200,
        content: JSON.stringify(postContent),
        tags: [
            ['d', postDtag(genesis.channel_id, postId(postContent))],
            ['t', genesis.channel_id],
        ],
    },
    founder.nostrSk
);

/** A network holding `events`, answering every read unless `silent`. */
function net(events: NostrEvent[], silent = false): ChatNet {
    return {
        query: async (filter) => ({
            events: silent ? [] : events.filter((e) => matchFilter(e, filter as never)),
            relayStatus: [{ eose: !silent }],
        }),
        records: async (p) => ({
            events: silent ? [] : events.filter((e) => e.kind === 30078 && e.tags.some((t) => t[0] === 'd' && t[1] === deviceDtag(p))),
            relayStatus: [{ eose: !silent }],
        }),
        hostKeys: async () => [HOST],
        tip: async () => 930000,
        verifyOnChain: async () => {
            throw new Error('not reached for an open channel');
        },
        walk: {
            page: async () => ({ events: [], complete: true }),
            tip: async () => 930000,
            headers: { getHeaderAt: async () => null },
            coin: async () => 'no-answer',
        },
    };
}

let stdout = '';
const file = (ev: NostrEvent) => {
    const dir = mkdtempSync(join(tmpdir(), 'oc-chat-verify-'));
    const f = join(dir, 'event.json');
    writeFileSync(f, JSON.stringify(ev));
    return f;
};
async function run(opts: Parameters<typeof runChatVerify>[0], n?: ChatNet | null): Promise<number> {
    try {
        await runChatVerify(opts, n);
    } catch (e) {
        if (e instanceof ExitCalled) return e.code;
        throw e;
    }
    return -1;
}

beforeEach(() => {
    stdout = '';
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
        throw new ExitCalled(Number(code ?? 0));
    }) as never);
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
        stdout += String(chunk);
        return true;
    }) as never);
});
afterEach(() => {
    vi.restoreAllMocks();
    forceRead.truncated = undefined;
    forceRead.incomplete = undefined;
});

describe('oc chat verify', () => {
    it('a version on the resolved chain is VERIFIED, exit 0', async () => {
        expect(await run({ file: file(version) }, net([version, founder.record]))).toBe(0);
        expect(stdout).toContain('VERIFIED');
        expect(stdout).toContain(`is_tip: true`);
        expect(stdout).not.toContain('not checked');
    });

    it('a post by a bound key in an open channel is VERIFIED', async () => {
        expect(await run({ file: file(post), json: true }, net([version, founder.record, post]))).toBe(0);
        const r = JSON.parse(stdout);
        expect(r.verdict).toBe('verified');
        expect(r.not_checked).toEqual([]);
    });

    it('a version whose only signer has revoked its device FAILS, exit 1', async () => {
        const revoked = signNostrEvent(
            {
                pubkey: founder.nostrPk,
                kind: 30078,
                created_at: 1780000300,
                content: 'revoked\n',
                tags: [
                    ['d', `oc-chat:device:${FOUNDER}`],
                    ['addr', FOUNDER],
                    ['device_id', founder.kp.device_id],
                    ['device_pk', 'revoked'],
                    ['auth', 'session'],
                    ['binding_sig', ''],
                ],
            },
            founder.nostrSk
        );
        expect(await run({ file: file(version) }, net([version, revoked]))).toBe(1);
        expect(stdout).toContain('FAIL  the channel resolves from what the relays hold');
    });

    it('a tampered post FAILS its signature offline', async () => {
        const tampered = { ...post, content: post.content.replace('gm', 'gn') };
        expect(await run({ file: file(tampered), offline: true }, null)).toBe(1);
        expect(stdout).toContain('FAIL  the event id and Schnorr signature hold');
    });

    it('--offline says what it did not check and never says VERIFIED, exit 3', async () => {
        expect(await run({ file: file(version), offline: true, json: true }, null)).toBe(3);
        const r = JSON.parse(stdout);
        expect(r.verdict).toBe('passed-offline');
        expect(r.not_checked.join('\n')).toMatch(/relays/);
        expect(r.not_checked.join('\n')).toMatch(/ochk\.io's keys/);
        stdout = '';
        expect(await run({ file: file(post), offline: true }, null)).toBe(3);
        expect(stdout).toContain('PASSED OFFLINE CHECKS ONLY: not verified');
        expect(stdout).not.toMatch(/^VERIFIED/m);
        expect(stdout).toContain('not checked  the write gate');
    });

    it('a handle offline names the chain and the claim as unread', async () => {
        expect(await run({ handle: 'alice', offline: true, json: true }, null)).toBe(3);
        const r = JSON.parse(stdout);
        expect(r.not_checked.join('\n')).toMatch(/the chain/);
        expect(r.not_checked.join('\n')).toMatch(/the claim/);
    });

    it('relays that do not answer are NOT READ, exit 2, never a verdict', async () => {
        expect(await run({ channel: genesis.channel_id, json: true }, net([], true))).toBe(2);
        expect(JSON.parse(stdout).verdict).toBe('unread');
    });
});

/** A version event of `content` signed by `sk`, optionally carrying a binding record. */
function versionBy(nostrSk: string, nostrPk: string, content: DescriptorContent, binding?: NostrEvent): NostrEvent {
    return signNostrEvent(
        {
            pubkey: nostrPk,
            kind: 30110,
            created_at: content.created_at,
            content: JSON.stringify(content),
            tags: [
                ['d', versionDtag(descriptorId(content))],
                ['t', content.channel_id],
                ...(binding ? [['binding', JSON.stringify(binding)]] : []),
            ],
        },
        nostrSk
    );
}

describe('oc chat verify: a version event is checked as this event, not its content (§8.3.1)', () => {
    it('the genesis content re-signed by a fresh key FAILS, beside the founder’s copy or alone', async () => {
        const kp = generateDeviceKey();
        const { nostrSk, nostrPk } = deriveNostrKey(kp.device_sk);
        const forged = versionBy(nostrSk, nostrPk, genesis);
        expect(await run({ file: file(forged), json: true }, net([version, founder.record, forged]))).toBe(1);
        let r = JSON.parse(stdout);
        expect(r.verdict).toBe('failed');
        expect(r.checks.find((c: { check: string }) => /authorized copy/.test(c.check)).ok).toBe(false);
        expect(r.detail.is_tip).toBe(false);
        expect(r.detail.on_resolved_chain).toBe(false);
        stdout = '';
        expect(await run({ file: file(forged), json: true }, net([forged]))).toBe(1);
        r = JSON.parse(stdout);
        expect(r.verdict).toBe('failed');
    });

    it('the same content signed by another did:oc’s vouched device FAILS', async () => {
        const other = sessionDevice('did:oc:' + 'b'.repeat(32));
        const copy = versionBy(other.nostrSk, other.nostrPk, genesis, other.record);
        expect(await run({ file: file(copy), json: true }, net([version, founder.record, copy, other.record]))).toBe(1);
        const r = JSON.parse(stdout);
        expect(r.checks.find((c: { check: string }) => /authorized copy/.test(c.check)).ok).toBe(false);
    });

    it('a post by a key no record binds to its author FAILS', async () => {
        const kp = generateDeviceKey();
        const { nostrSk, nostrPk } = deriveNostrKey(kp.device_sk);
        const content = { ...postContent, author_inbox_pubkey: nostrPk, body: 'not mine' };
        const forged = signNostrEvent(
            {
                pubkey: nostrPk,
                kind: 30111,
                created_at: 1780000300,
                content: JSON.stringify(content),
                tags: [
                    ['d', postDtag(genesis.channel_id, postId(content))],
                    ['t', genesis.channel_id],
                ],
            },
            nostrSk
        );
        expect(await run({ file: file(forged), json: true }, net([version, founder.record, forged]))).toBe(1);
        expect(JSON.parse(stdout).checks.at(-1).detail).toBe('E_CH_UNAUTHORIZED');
    });
});

/** A utxo-floor channel and a post by a Bitcoin address that BIP-322 binds and signs. */
const BTC_SK = new Uint8Array(32).fill(21);
const AUTHOR = addressFromPrivateKey(BTC_SK, 'p2wpkh');
const authorDevice = (() => {
    const kp = generateDeviceKey();
    const { nostrSk, nostrPk } = deriveNostrKey(kp.device_sk);
    const statement = buildBindingStatement({
        address: AUTHOR,
        device_pk: kp.device_pk,
        device_id: kp.device_id,
        created_at: '2026-09-01T00:00:00.000Z',
        nostr_pk: nostrPk,
    });
    const record = finalizeDeviceEvent({
        deviceSk: kp.device_sk,
        address: AUTHOR,
        device_id: kp.device_id,
        device_pk: kp.device_pk,
        bindingStatement: statement,
        bindingSigBase64: signMessage(AUTHOR, statement, BTC_SK),
    });
    return { nostrSk, nostrPk, record };
})();
const gated: DescriptorContent = {
    ...genesis,
    slug: 'gated',
    channel_id: channelId(FOUNDER, 'gated'),
    write: { policy: 'utxo-floor', utxo_floor_confs: 144, utxo_floor_sats: 0, allowlist_root: null, rooted: true },
};
const gatedVersion = versionBy(founder.nostrSk, founder.nostrPk, gated, founder.record);
const PROOF = {
    outpoint: `${'ab'.repeat(32)}:0`,
    value_sats: 50000,
    anchor_block_height: 900000,
    anchor_block_hash: '00'.repeat(32),
};
const gatedContent: PostContent = {
    ...postContent,
    channel_id: gated.channel_id,
    author_address: AUTHOR,
    author_inbox_pubkey: authorDevice.nostrPk,
    body: 'priced in coin age',
    write_proof: PROOF,
};
const gatedPost = signNostrEvent(
    {
        pubkey: authorDevice.nostrPk,
        kind: 30111,
        created_at: 1780000400,
        content: JSON.stringify(gatedContent),
        tags: [
            ['d', postDtag(gated.channel_id, postId(gatedContent))],
            ['t', gated.channel_id],
            ['control_sig', signMessage(AUTHOR, postId(gatedContent), BTC_SK)],
        ],
    },
    authorDevice.nostrSk
);
/** The transaction PROOF's outpoint names, as Esplora's /tx/<txid> serves it. */
const TX = {
    txid: 'ab'.repeat(32),
    vout: [{ scriptpubkey_address: AUTHOR, value: 50000 }],
    status: { confirmed: true, block_height: 900000, block_hash: '00'.repeat(32) },
};

/** Every URL the stubbed fetch was asked, this test. */
let asked: string[] = [];
type Answer = (url: string, init?: RequestInit) => Response | Promise<Response>;

/** The in-memory relays, with ochk.io and the chain read by liveNet over a stubbed fetch. */
function chainNet(answer: Answer): ChatNet {
    asked = [];
    vi.stubGlobal('fetch', (async (url: string, init?: RequestInit) => {
        asked.push(String(url));
        return answer(String(url), init);
    }) as unknown as typeof fetch);
    const live = liveNet([], 'https://esplora.test/api');
    return {
        ...net([gatedVersion, founder.record, gatedPost, authorDevice.record]),
        hostKeys: live.hostKeys,
        tip: live.tip,
        verifyOnChain: live.verifyOnChain,
    };
}
const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => String(body) }) as unknown as Response;
const status = (code: number, body = '') =>
    ({ ok: false, status: code, json: async () => ({}), text: async () => body }) as unknown as Response;
const refused = () => Promise.reject(new TypeError('fetch failed'));
// Anything else, the address's whole coin list included, is refused: electrs' 400 for an
// address past its few hundred coins, which dust sent to the author can bring about.
const answers = (over: Partial<Record<'jwks' | 'tip' | 'tx' | 'outspend', Answer>>): Answer => (url, init) =>
    url.includes('jwks')
        ? (over.jwks ?? (() => json({ keys: [HOST] })))(url, init)
        : url.endsWith('/blocks/tip/height')
          ? (over.tip ?? (() => json(930000)))(url, init)
          : url.endsWith(`/tx/${TX.txid}/outspend/0`)
            ? (over.outspend ?? (() => json({ spent: false })))(url, init)
            : url.endsWith(`/tx/${TX.txid}`)
              ? (over.tx ?? (() => json(TX)))(url, init)
              : status(400, 'Too many unspent transaction outputs');

describe('oc chat verify: the write gate, and reads that get no answer', () => {
    afterEach(() => vi.unstubAllGlobals());

    it("a utxo-floor post is VERIFIED by the one coin its proof names, though the address's coin list is refused", async () => {
        expect(await run({ file: file(gatedPost), json: true }, chainNet(answers({})))).toBe(0);
        expect(JSON.parse(stdout).verdict).toBe('verified');
        const coinReads = asked.filter((u) => u.startsWith('https://esplora.test/api/') && !u.endsWith('/blocks/tip/height'));
        expect(coinReads).toEqual([`https://esplora.test/api/tx/${TX.txid}`, `https://esplora.test/api/tx/${TX.txid}/outspend/0`]);
    });

    it('a utxo-floor post whose coin is not there, or is spent, FAILS (E_CHAN_FLOOR)', async () => {
        const cases: [string, Parameters<typeof answers>[0]][] = [
            ['no such transaction', { tx: () => status(404) }],
            ['no such output', { tx: () => json({ ...TX, vout: [] }) }],
            ['spent', { outspend: () => json({ spent: true }) }],
        ];
        for (const [name, over] of cases) {
            stdout = '';
            expect(await run({ file: file(gatedPost), json: true }, chainNet(answers(over))), name).toBe(1);
            expect(JSON.parse(stdout).checks.at(-1).detail, name).toBe('E_CHAN_FLOOR');
        }
    });

    it('a coin read that is refused, limited, fails or answers with no transaction is NOT READ, exit 2, never a no', async () => {
        const unparsable = () => ({ ok: true, status: 200, json: async () => JSON.parse('<html>') }) as unknown as Response;
        const cases: [string, Parameters<typeof answers>[0]][] = [
            ['refused', { tx: refused }],
            ['429', { tx: () => status(429) }],
            ['503 on the spend', { outspend: () => status(503) }],
            ['a body that does not parse', { tx: unparsable }],
            ['an empty object', { tx: () => json({}) }],
            ['a list', { tx: () => json([]) }],
            ['a vout that is not a list', { tx: () => json({ ...TX, vout: 'x' }) }],
            ['a spend with no spent flag', { outspend: () => json({}) }],
        ];
        for (const [name, over] of cases) {
            stdout = '';
            expect(await run({ file: file(gatedPost), json: true }, chainNet(answers(over))), name).toBe(2);
            expect(JSON.parse(stdout).verdict, name).toBe('unread');
        }
    });

    it('a coin read that hangs, or whose body hangs, is NOT READ at the read time, its request aborted', async () => {
        const READ_MS = 8000; // the cli's TIMEOUT_MS, which it hands chat-core as timeoutMs
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
            for (const where of ['request', 'body'] as const) {
                stdout = '';
                let signal: AbortSignal | null | undefined;
                let reached = () => {};
                const hung = new Promise<void>((r) => (reached = r));
                const never = new Promise<never>(() => {});
                const hang: Answer = (_url, init) => {
                    signal = init?.signal;
                    reached();
                    if (where === 'body') return { ok: true, status: 200, json: () => never } as unknown as Response;
                    // A real fetch rejects once its signal aborts.
                    return new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(signal?.reason)));
                };
                let code: number | undefined;
                const done = run({ file: file(gatedPost), json: true }, chainNet(answers({ tx: hang }))).then((c) => (code = c));
                await hung;
                await vi.advanceTimersByTimeAsync(READ_MS - 1);
                expect(code, where).toBeUndefined();
                expect(signal?.aborted, where).toBe(false);
                await vi.advanceTimersByTimeAsync(1);
                await done;
                expect(code, where).toBe(2);
                expect(JSON.parse(stdout).verdict, where).toBe('unread');
                expect(signal?.aborted, where).toBe(true);
            }
        } finally {
            vi.useRealTimers();
        }
    });

    it('a tip body of 0, a negative, a fraction or a blank one is NOT READ, exit 2, never block 0', async () => {
        for (const body of ['0', '-5', '12.5', '']) {
            stdout = '';
            expect(await run({ file: file(gatedPost), json: true }, chainNet(answers({ tip: () => json(body) }))), body).toBe(2);
            expect(JSON.parse(stdout).verdict).toBe('unread');
        }
    });

    it('both live tip readers refuse a height below 1 and read a real one', async () => {
        let body = '0';
        vi.stubGlobal('fetch', (async () => json(body)) as unknown as typeof fetch);
        const live = liveNet([], 'https://esplora.test/api');
        for (body of ['0', '-5', '12.5', '', '930000abc']) {
            await expect(live.tip(), body).rejects.toThrow('the chain tip could not be read');
            await expect(live.walk.tip(), body).rejects.toThrow('tip');
        }
        body = '930000';
        expect(await live.tip()).toBe(930000);
        expect(await live.walk.tip()).toBe(930000);
    });

    it('a tip read that is refused is NOT READ, exit 2', async () => {
        expect(await run({ file: file(gatedPost), json: true }, chainNet(answers({ tip: refused })))).toBe(2);
        expect(JSON.parse(stdout).verdict).toBe('unread');
    });

    it('a JWKS read that fails, or answers non-ok, is NOT READ for a did:oc version, exit 2', async () => {
        const notOk = () => ({ ok: false, json: async () => ({}) }) as unknown as Response;
        for (const jwks of [refused, notOk]) {
            stdout = '';
            expect(await run({ file: file(version), json: true }, { ...chainNet(answers({ jwks })), ...pick(net([version, founder.record])) })).toBe(2);
            expect(JSON.parse(stdout).verdict).toBe('unread');
        }
    });

    it('a JWKS that answers with no keys binds nothing: the did:oc version FAILS', async () => {
        const n = { ...chainNet(answers({ jwks: () => json({ keys: [] }) })), ...pick(net([version, founder.record])) };
        expect(await run({ file: file(version), json: true }, n)).toBe(1);
    });
});

/** The relay reads of one network, to lay over another's ochk.io and chain reads. */
const pick = (n: ChatNet) => ({ query: n.query, records: n.records });

describe('oc chat verify: where a version event stands', () => {
    // G, then the founder's edit V2 on it; G2 another genesis of the founder's, on a branch V2 outgrows.
    const v2Content: DescriptorContent = { ...genesis, title: 'Town, edited', created_at: 1780000150, supersedes: descriptorId(genesis) };
    const v2 = versionBy(founder.nostrSk, founder.nostrPk, v2Content, founder.record);
    const g2Content: DescriptorContent = { ...genesis, title: 'Town, again', created_at: 1780000120 };
    const g2 = versionBy(founder.nostrSk, founder.nostrPk, g2Content, founder.record);
    const relays = () => net([version, v2, g2, founder.record]);
    const detail = async (ev: NostrEvent) => {
        stdout = '';
        const code = await run({ file: file(ev), json: true }, relays());
        return { code, ...JSON.parse(stdout).detail };
    };

    it('the tip is on the chain and is the tip', async () => {
        expect(await detail(v2)).toMatchObject({ code: 0, on_resolved_chain: true, is_tip: true, on_relays: true });
    });

    it('an earlier version is on the chain and is not the tip', async () => {
        expect(await detail(version)).toMatchObject({ code: 0, on_resolved_chain: true, is_tip: false });
    });

    it('an authorized version on a branch the chain does not take is neither', async () => {
        expect(await detail(g2)).toMatchObject({ code: 0, on_resolved_chain: false, is_tip: false });
    });

    it('a genuine founder copy the relays do not hold stands by its binding, and says it is not on the relays', async () => {
        stdout = '';
        expect(await run({ file: file(version), json: true }, net([founder.record]))).toBe(0);
        const r = JSON.parse(stdout);
        expect(r.verdict).toBe('verified');
        expect(r.detail).toMatchObject({ on_relays: false, is_tip: true });
    });
});

describe('oc chat verify: a tip answer that is not a number', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('is NOT READ, exit 2', async () => {
        const text = () => ({ ok: true, text: async () => 'not a height', json: async () => ({}) }) as unknown as Response;
        expect(await run({ file: file(gatedPost), json: true }, chainNet(answers({ tip: text })))).toBe(2);
        expect(JSON.parse(stdout).verdict).toBe('unread');
    });
});

describe('oc chat verify: relays that do not answer, and the read floor (OC Lock SPEC §3.5)', () => {
    afterEach(() => vi.unstubAllGlobals());
    const [A, B, C, D] = ['wss://a.example', 'wss://b.example', 'wss://c.example', 'wss://d.example'];
    const FOUR = [A, B, C, D];
    /** Relays that each hold their events, or are silent (null). Every relay named is asked. */
    const relaysOf =
        (byRelay: Record<string, NostrEvent[] | null>): RawQuery =>
        async (filter, relays) => {
            const seen = new Map<string, NostrEvent>();
            for (const r of relays) for (const e of byRelay[r] ?? []) if (matchFilter(e, filter as never)) seen.set(e.id, e);
            return { events: [...seen.values()], relayStatus: relays.map((r) => ({ relay: r, eose: byRelay[r] !== null })) };
        };
    const over = (byRelay: Record<string, NostrEvent[] | null>) => {
        vi.stubGlobal('fetch', (async () => json({ keys: [HOST] })) as unknown as typeof fetch);
        return liveNet(Object.keys(byRelay), 'https://esplora.test/api', relaysOf(byRelay));
    };
    /** The four relays: each holds `base` plus its `extra`; the `silent` ones answer nothing. */
    const four = (base: NostrEvent[], extra: Record<string, NostrEvent[]> = {}, silent: readonly string[] = []) =>
        over(Object.fromEntries(FOUR.map((r) => [r, silent.includes(r) ? null : [...base, ...(extra[r] ?? [])]])));
    /** The four relays, the `missing` ones silent on reads of one kind (versions by default) and answering the rest. */
    const missedBy = (missing: readonly string[], base: NostrEvent[], extra: Record<string, NostrEvent[]> = {}, kind = 30110) => {
        const raw: RawQuery = async (filter, relays) => {
            const missed = (filter.kinds as number[]).includes(kind);
            const seen = new Map<string, NostrEvent>();
            for (const r of relays) {
                if (missing.includes(r) && missed) continue;
                for (const e of [...base, ...(extra[r] ?? [])]) if (matchFilter(e, filter as never)) seen.set(e.id, e);
            }
            return { events: [...seen.values()], relayStatus: relays.map((r) => ({ relay: r, eose: !(missing.includes(r) && missed) })) };
        };
        vi.stubGlobal('fetch', (async () => json({ keys: [HOST] })) as unknown as typeof fetch);
        return liveNet(FOUR, 'https://esplora.test/api', raw);
    };
    const subsets = Array.from({ length: 16 }, (_, m) => FOUR.filter((_, i) => m & (1 << i)));
    const pairs = FOUR.flatMap((a, i) => FOUR.slice(i + 1).map((b) => [a, b]));
    // The founder's version without its binding tag, as a version from before 0.3.0: its key is bound only by records on the relays.
    const legacy = versionBy(founder.nostrSk, founder.nostrPk, { ...genesis, title: 'Town, before 0.3.0' });
    // A newer version of the channel, by the founder.
    const v2 = versionBy(founder.nostrSk, founder.nostrPk, { ...genesis, title: 'Town, edited', created_at: 1780000150, supersedes: descriptorId(genesis) }, founder.record);

    // The founder's own revocation of its session device, at its record's coordinate.
    const revocation = signNostrEvent(
        {
            pubkey: founder.nostrPk,
            kind: 30078,
            created_at: 1780000300,
            content: 'revoked\n',
            tags: [
                ['d', `oc-chat:device:${FOUNDER}`],
                ['addr', FOUNDER],
                ['device_id', founder.kp.device_id],
                ['device_pk', 'revoked'],
                ['auth', 'session'],
                ['binding_sig', ''],
            ],
        },
        founder.nostrSk
    );

    it('the floor of 4 relays asked is 3: one silent relay is named and the verdict stands', async () => {
        expect(await run({ file: file(version), json: true }, four([version, founder.record], {}, [D]))).toBe(0);
        const r = JSON.parse(stdout);
        expect(r.verdict).toBe('verified');
        expect(r.relays).toMatchObject({ asked: 4, answered: 3, floors_missed: [], below_floor: 0, silent: [{ relay: D }] });
        expect(r.not_checked).toEqual([]);
        stdout = '';
        expect(await run({ file: file(version) }, four([version, founder.record], {}, [D]))).toBe(0);
        expect(stdout).toContain('relay  wss://d.example did not answer');
        expect(stdout).toContain('VERIFIED (3 of 4 relays answered every read; every read met its floor)');
    });

    it('below the floor (2 of 4) a verdict that rests on an absence is NOT READ, naming the short reads and the silent relays', async () => {
        expect(await run({ file: file(version), json: true }, four([version, founder.record], {}, [C, D]))).toBe(2);
        const r = JSON.parse(stdout);
        expect(r.verdict).toBe('unread');
        expect(r.relays).toMatchObject({ asked: 4, answered: 2, floors_missed: ['3 of 4'] });
        expect(r.relays.below_floor).toBeGreaterThan(0);
        const why = r.not_checked.join('\n');
        expect(why).toMatch(/\d+ of \d+ reads fell below their floor \(3 of 4\): fewer relays answered in full, or a relay was cut off/);
        expect(why).toMatch(/relay wss:\/\/c\.example did not answer \d+ of \d+ reads/);
        expect(why).toMatch(/relay wss:\/\/d\.example did not answer/);
        stdout = '';
        expect(await run({ file: file(version) }, four([version, founder.record], {}, [C, D]))).toBe(2);
        expect(stdout).toContain('NOT READ');
        expect(stdout).not.toMatch(/^VERIFIED/m);
    });

    it('a revocation two relays hold is never read as live, for a current version or an older copy, whichever relays are silent', async () => {
        expect(pairs).toHaveLength(6);
        for (const ev of [version, legacy]) {
            for (const holders of pairs) {
                for (const silent of subsets) {
                    stdout = '';
                    const code = await run({ file: file(ev), json: true }, four([ev, founder.record], Object.fromEntries(holders.map((h) => [h, [revocation]])), silent));
                    const at = `${ev === version ? 'version' : 'older copy'}, revocation on ${holders}, silent ${silent}`;
                    expect(code, at).not.toBe(0);
                    // At the floor the revocation is among what answered, so the failure is seen.
                    if (silent.length <= 1) expect(code, at).toBe(1);
                }
            }
        }
    }, 120_000);

    it('a revocation one relay holds, a write that never reached the quorum, is not seen while that relay is silent', async () => {
        // This is why a writer reports it "not yet published" (chat-core publishToQuorum).
        expect(await run({ file: file(version), json: true }, four([version, founder.record], { [B]: [revocation] }, [B]))).toBe(0);
        stdout = '';
        expect(await run({ file: file(version), json: true }, four([version, founder.record], { [B]: [revocation] }))).toBe(1);
        stdout = '';
        expect(await run({ file: file(legacy), json: true }, four([founder.record], { [B]: [revocation] }, [B]))).toBe(0);
    });

    it('"no newer version": a newer version two relays hold is seen whenever the floor is met', async () => {
        const detail = async (n: ChatNet) => {
            stdout = '';
            const code = await run({ file: file(version), json: true }, n);
            return { code, ...JSON.parse(stdout).detail };
        };
        // B and C hold it and both miss the version reads: below the floor.
        expect(await detail(missedBy([B, C], [version, founder.record], { [B]: [v2], [C]: [v2] }))).toMatchObject({ code: 2, is_tip: null });
        // Only B misses them: C returns the newer version.
        expect(await detail(missedBy([B], [version, founder.record], { [B]: [v2], [C]: [v2] }))).toMatchObject({ code: 0, is_tip: false, on_resolved_chain: true });
        // Only B holds it (never published to the quorum) and misses them: the floor is met without it.
        expect(await detail(missedBy([B], [version, founder.record], { [B]: [v2] }))).toMatchObject({ code: 0, is_tip: true });
    });

    it('a channel whose versions two relays hold: NOT READ while both are silent, VERIFIED with one, FAILED when none holds them', async () => {
        const cid = genesis.channel_id;
        const versions = { [B]: [version], [C]: [version] };
        expect(await run({ channel: cid, json: true }, four([founder.record], versions, [B, C]))).toBe(2);
        expect(JSON.parse(stdout)).toEqual(expect.objectContaining({ verdict: 'unread', detail: { resolves: null, channel: null } }));
        stdout = '';
        expect(await run({ file: file(post), json: true }, four([founder.record, post], versions, [B, C]))).toBe(2);
        expect(JSON.parse(stdout)).toEqual(expect.objectContaining({ verdict: 'unread', detail: { post_id: postId(postContent), resolves: null, channel: null } }));
        stdout = '';
        expect(await run({ channel: cid, json: true }, four([founder.record], versions, [B]))).toBe(0);
        stdout = '';
        expect(await run({ file: file(post), json: true }, four([founder.record, post], versions, [B]))).toBe(0);
        stdout = '';
        expect(await run({ channel: cid, json: true }, four([founder.record], {}, [D]))).toBe(1);
        expect(JSON.parse(stdout).detail).toEqual({ resolves: false });
        stdout = '';
        expect(await run({ file: file(post), json: true }, four([founder.record, post], {}, [D]))).toBe(1);
        expect(JSON.parse(stdout).detail).toEqual({ post_id: postId(postContent), resolves: false });
    });

    it('a later version whose genesis two relays hold: NOT READ while both are silent, VERIFIED with one, FAILED when none holds it', async () => {
        const g = { [B]: [version], [C]: [version] };
        expect(await run({ file: file(v2), json: true }, four([founder.record], g, [B, C]))).toBe(2);
        expect(JSON.parse(stdout).detail).toMatchObject({ is_tip: null, on_resolved_chain: null, on_relays: null, resolves: null });
        stdout = '';
        expect(await run({ file: file(v2), json: true }, four([founder.record], g, [B]))).toBe(0);
        stdout = '';
        expect(await run({ file: file(v2), json: true }, four([founder.record]))).toBe(1);
    });

    it('under NOT READ every relay-dependent --json key is null and the text says unknown; only the event’s own id stays', async () => {
        const did = descriptorId(genesis);
        const pid = postId(postContent);
        const cases: [string, Parameters<typeof runChatVerify>[0], Record<string, unknown>][] = [
            ['version', { file: file(version) }, { descriptor_id: did, on_relays: null, on_resolved_chain: null, is_tip: null, resolves: null, channel: null }],
            ['post', { file: file(post) }, { post_id: pid, resolves: null, channel: null }],
            ['--channel', { channel: genesis.channel_id }, { resolves: null, channel: null }],
        ];
        const base = [version, founder.record, post];
        for (const [, opts, want] of cases) {
            // B and C answer every record read but miss the version reads: below the floor.
            stdout = '';
            expect(await run({ ...opts, json: true }, missedBy([B, C], base))).toBe(2);
            const r = JSON.parse(stdout);
            expect(r.verdict).toBe('unread');
            expect(r.detail).toEqual(want);
            stdout = '';
            expect(await run(opts, missedBy([B, C], base))).toBe(2);
            for (const k of Object.keys(want)) if (want[k] === null) expect(stdout).toContain(`  ${k}: unknown`);
            expect(stdout).not.toMatch(/: (true|false|null)$/m);
            // Every relay answering: VERIFIED, and the same keys carry values.
            stdout = '';
            expect(await run({ ...opts, json: true }, four(base))).toBe(0);
            const v = JSON.parse(stdout).detail;
            expect(Object.keys(v).sort()).toEqual(Object.keys(want).sort());
            expect(v).toMatchObject({ resolves: true, channel: { tip: did } });
        }
    });

    it('NOT READ has one shape whether a read threw or the verdict rested on a missed read', async () => {
        /** The verdict, subject and detail of a NOT READ run, and which path it took. */
        const notRead = async (opts: Parameters<typeof runChatVerify>[0], n: ChatNet) => {
            stdout = '';
            expect(await run({ ...opts, json: true }, n)).toBe(2);
            const r = JSON.parse(stdout);
            expect(r.verdict).toBe('unread');
            return { path: r.checks.length === 0 ? 'threw' : 'rested', shape: { subject: r.subject, detail: r.detail } };
        };
        const base = [version, founder.record, post];
        const recordsMissed = () => missedBy([B, C], base, {}, 30078);
        const versionsMissed = () => missedBy([B, C], base);
        // A flood cuts the open read at its bound, and B and C miss its REQs: chat-core's floorMet stops the resolution.
        const keyReadsMissed = () => missedBy([B, C], [...base, ...flood]);
        // The directory relay sends one event that is no claim, and an audit relay sends nothing: the walk
        // answers un-listed, and that answer rests on the audit read that was missed.
        const auditMissed = () => {
            const junk = { id: 'c'.repeat(64), pubkey: 'f'.repeat(64), created_at: 1780000500, kind: 30114, tags: [['d', 'x']], content: 'junk', sig: '0'.repeat(128) };
            const raw: RawQuery = async (filter, relays) => {
                const dir = relays.every((r) => DIRECTORY_RELAYS.includes(r));
                const sent = dir && (filter.kinds as number[]).includes(30114);
                return { events: sent ? [junk] : [], relayStatus: relays.map((relay) => ({ relay, eose: dir, events: sent ? 1 : 0, rejected: 0 })) };
            };
            vi.stubGlobal('fetch', (async (url: string) => (String(url).endsWith('/blocks/tip/height') ? json(930000) : json({ keys: [HOST] }))) as unknown as typeof fetch);
            return liveNet(['wss://a.example'], 'https://esplora.test/api', raw);
        };
        const keysRefused = () => ({ ...chainNet(answers({ jwks: refused })), ...pick(net([version, founder.record])) });
        const silent = Object.fromEntries(FOUR.map((r) => [r, null]));

        const v = {
            subject: 'channel version',
            detail: { descriptor_id: descriptorId(genesis), on_relays: null, on_resolved_chain: null, is_tip: null, resolves: null, channel: null },
        };
        expect(await notRead({ file: file(version) }, recordsMissed())).toEqual({ path: 'threw', shape: v });
        expect(await notRead({ file: file(version) }, keysRefused())).toEqual({ path: 'threw', shape: v });
        // Below the floor chat-core's version read stops the resolution (floorMet).
        expect(await notRead({ file: file(version) }, versionsMissed())).toEqual({ path: 'threw', shape: v });
        expect(await notRead({ file: file(version) }, keyReadsMissed())).toEqual({ path: 'threw', shape: v });

        const p = { subject: 'channel post', detail: { post_id: postId(postContent), resolves: null, channel: null } };
        expect(await notRead({ file: file(post) }, recordsMissed())).toEqual({ path: 'threw', shape: p });
        expect(await notRead({ file: file(post) }, versionsMissed())).toEqual({ path: 'threw', shape: p });
        expect(await notRead({ file: file(post) }, keyReadsMissed())).toEqual({ path: 'threw', shape: p });

        const c = { subject: 'channel', detail: { resolves: null, channel: null } };
        expect(await notRead({ channel: genesis.channel_id }, recordsMissed())).toEqual({ path: 'threw', shape: c });
        expect(await notRead({ channel: genesis.channel_id }, versionsMissed())).toEqual({ path: 'threw', shape: c });
        expect(await notRead({ channel: genesis.channel_id }, four([founder.record], {}, [C, D]))).toEqual({ path: 'threw', shape: c });
        expect(await notRead({ channel: genesis.channel_id }, keyReadsMissed())).toEqual({ path: 'threw', shape: c });

        const nulls = { result: null, holder: null, claim_id: null, anchor: null, coin: null, tip: null };
        expect(await notRead({ handle: 'alice' }, over(silent))).toEqual({ path: 'threw', shape: { subject: 'directory listing', detail: nulls } });
        expect(await notRead({ handle: 'alice' }, auditMissed())).toEqual({ path: 'rested', shape: { subject: 'directory listing', detail: nulls } });
        expect(await notRead({ handle: 'alice', channelHandle: true }, over(silent))).toEqual({
            path: 'threw',
            shape: { subject: 'channel listing', detail: nulls },
        });
    });

    it('a failure the event itself shows stands though relays were silent', async () => {
        const tampered = { ...version, content: version.content.replace('Town', 'T0wn') };
        expect(await run({ file: file(tampered), json: true }, four([version, founder.record], {}, [C, D]))).toBe(1);
        expect(JSON.parse(stdout).verdict).toBe('failed');
    });

    it('with every relay answering, nothing is left unchecked', async () => {
        expect(await run({ file: file(version), json: true }, four([version, founder.record]))).toBe(0);
        const r = JSON.parse(stdout);
        expect(r.relays).toMatchObject({ asked: 4, answered: 4, floors_missed: [], below_floor: 0, silent: [] });
        expect(r.not_checked).toEqual([]);
        stdout = '';
        expect(await run({ file: file(version) }, four([version, founder.record]))).toBe(0);
        expect(stdout).toContain('VERIFIED (4 of 4 relays answered every read; every read met its floor)');
        expect(stdout).not.toContain('  relay  ');
    });

    it('by default device records are read from nostr-core’s five and versions from chat’s four; --relays sets both', () => {
        expect(relaySets()).toEqual({ relays: CHAT_RELAYS, recordRelays: DEVICE_RECORD_RELAYS });
        expect(DEVICE_RECORD_RELAYS).toEqual(DEFAULT_RELAYS);
        expect(relaySets(`${A}, ${B}`)).toEqual({ relays: [A, B], recordRelays: [A, B] });
    });

    it('device records over five relays: one silent meets their floor of 4, two do not', async () => {
        const E = 'wss://e.example';
        const versionsOn4 = (silent: string[]) => {
            const byRelay = Object.fromEntries([...FOUR, E].map((r) => [r, silent.includes(r) ? null : [version, founder.record]]));
            vi.stubGlobal('fetch', (async () => json({ keys: [HOST] })) as unknown as typeof fetch);
            return liveNet(FOUR, 'https://esplora.test/api', relaysOf(byRelay), [...FOUR, E]);
        };
        // E is asked only for device records; silent, the records read still meets 4 of 5.
        expect(await run({ file: file(version), json: true }, versionsOn4([E]))).toBe(0);
        stdout = '';
        // D silent too: the records read (3 of 5) falls below 4; the version reads (3 of 4) do not.
        expect(await run({ file: file(version), json: true }, versionsOn4([D, E]))).toBe(2);
        const r = JSON.parse(stdout);
        expect(r.relays.floors_missed).toEqual(['4 of 5']);
        expect(r.not_checked.join('\n')).toMatch(/reads fell below their floor \(4 of 5\)/);
    });

    it('one relay asked: its answer is the floor, and its silence is NOT READ', async () => {
        expect(await run({ file: file(version), json: true }, over({ [A]: [version, founder.record] }))).toBe(0);
        expect(JSON.parse(stdout).relays).toMatchObject({ asked: 1, floors_missed: [], below_floor: 0 });
        stdout = '';
        expect(await run({ file: file(version), json: true }, over({ [A]: null }))).toBe(2);
    });

    it('an older copy whose binding two relays hold: NOT READ while both are silent, VERIFIED with one; held by one, silent, it FAILS', async () => {
        const held = { [B]: [founder.record], [C]: [founder.record] };
        expect(await run({ file: file(legacy), json: true }, four([], held, [B, C]))).toBe(2);
        expect(JSON.parse(stdout).verdict).toBe('unread');
        stdout = '';
        expect(await run({ file: file(legacy), json: true }, four([], held, [B]))).toBe(0);
        // A binding write that reached one relay: with that relay silent, the floor is met without it.
        stdout = '';
        expect(await run({ file: file(legacy), json: true }, four([], { [B]: [founder.record] }, [B]))).toBe(1);
    });
});

/**
 * Relays that each hold `base` plus their `extra` and send at most `cap` a page, newest
 * first, `until` inclusive, as nostr-core counts it. The `stops` relays answer a REQ with no
 * `until` and then nothing: each reads a paged read's first page only. `seen` gets each REQ.
 */
function cappedRaw(
    cap: number,
    base: NostrEvent[],
    extra: Record<string, NostrEvent[]> = {},
    stops: readonly string[] = [],
    seen?: (filter: Record<string, unknown>) => void
): RawQuery {
    return async (filter, to) => {
        seen?.(filter);
        const sent = new Map<string, NostrEvent>();
        const relayStatus = to.map((relay) => {
            if (stops.includes(relay) && typeof filter.until === 'number') return { relay, eose: false, events: 0, rejected: 0 };
            const page = [...base, ...(extra[relay] ?? [])]
                .filter((e) => matchFilter(e, filter as never))
                .sort((x, y) => y.created_at - x.created_at)
                .slice(0, Math.min(cap, typeof filter.limit === 'number' ? filter.limit : Infinity));
            for (const e of page) sent.set(e.id, e);
            return { relay, eose: true, events: page.length, rejected: 0 };
        });
        return { events: [...sent.values()], relayStatus };
    };
}

/**
 * `events` behind a relay that answers a limited read with the newest `limit`
 * matches, as relays do, so a flood under a channel's tag pushes older versions
 * out of the open read.
 */
function limitedNet(events: NostrEvent[]): ChatNet {
    const base = net(events);
    return {
        ...base,
        query: async (filter) => {
            const all = events.filter((e) => matchFilter(e, filter as never)).sort((a, b) => b.created_at - a.created_at);
            const limit = (filter as { limit?: number }).limit;
            return { events: limit ? all.slice(0, limit) : all, relayStatus: [{ eose: true }] };
        },
    };
}

/** 2,500 junk events under the channel's tag, each newer than its genesis. */
const flood: NostrEvent[] = Array.from({ length: 2500 }, (_, i) => ({
    id: i.toString(16).padStart(64, '0'),
    pubkey: 'f'.repeat(64),
    created_at: genesis.created_at + 1000 + i,
    kind: 30110,
    tags: [
        ['d', `junk-${i}`],
        ['t', genesis.channel_id],
    ],
    content: 'junk',
    sig: '0'.repeat(128),
}));

describe('oc chat verify: a version read cut off at its bound is not an answer (SPEC §8.3.1)', () => {
    it("a flood that hides the genesis, with no founder named: can't tell, NOT READ, exit 2, never FAILED", async () => {
        expect(await run({ channel: genesis.channel_id }, limitedNet([version, founder.record, ...flood]))).toBe(2);
        expect(stdout).toContain("can't tell");
        expect(stdout).toContain('NOT READ');
        expect(stdout).not.toContain('FAILED');
    });

    // chat-core pages its open read with an inclusive `until`, so 600 events in one second
    // bring back the same full page every time. The read steps to the second before, and the
    // relay is cut off at that second: it may hold more there than it sends in a page.
    const cases: [string, Parameters<typeof run>[0], NostrEvent[]][] = [
        ['a channel by --channel', { channel: genesis.channel_id }, [version, founder.record]],
        ['a version from a file', { file: file(version) }, [version, founder.record]],
        ['a post from a file', { file: file(post) }, [version, founder.record, post]],
    ];
    // The flood shares the genesis's second and the relay sends it first, so the genesis is
    // never read and no founder is known.
    describe("a flood in the genesis's own second the read cannot page past, with no founder named", () => {
        const stuck = flood.slice(0, 600).map((e) => ({ ...e, created_at: genesis.created_at }));
        for (const [subject, opts, events] of cases) {
            it(`${subject}: can't tell, NOT READ, exit 2, never FAILED or VERIFIED`, async () => {
                expect(await run(opts, limitedNet([...stuck, ...events]))).toBe(2);
                expect(stdout).toContain("can't tell");
                expect(stdout).toContain('NOT READ');
                expect(stdout).not.toContain('FAILED');
                expect(stdout).not.toMatch(/^VERIFIED/m);
            });
        }
    });

    // A flood in a second newer than the genesis: the read steps past it to the genesis, so
    // the founder is known and its keys are read in full, and the answer stands.
    describe('a flood in one second newer than the genesis, with no founder named', () => {
        const stuck = flood.slice(0, 600).map((e) => ({ ...e, created_at: genesis.created_at + 1000 }));
        for (const [subject, opts, events] of cases) {
            it(`${subject}: the read steps past the flood to the genesis, VERIFIED`, async () => {
                expect(await run({ ...opts, json: true }, limitedNet([...stuck, ...events]))).toBe(0);
                expect(JSON.parse(stdout).verdict).toBe('verified');
            });
        }
    });

    it("a flood with the founder named and no version of the channel held: can't tell, NOT READ, exit 2, never FAILED", async () => {
        // The founder's keys are read in full and the read meets its floor, but a read stopped at its bound proves nothing about a channel it did not find.
        expect(await run({ channel: genesis.channel_id, founder: FOUNDER }, limitedNet([founder.record, ...flood]))).toBe(2);
        expect(stdout).toContain("can't tell: the read of this channel's versions stopped at its bound, so the channel may exist though it did not resolve");
        expect(stdout).not.toContain('FAILED');
    });

    it('the same flood with the founder named: the founder’s keys were read in full, so the answer stands', async () => {
        expect(await run({ channel: genesis.channel_id, founder: FOUNDER, json: true }, limitedNet([version, founder.record, ...flood]))).toBe(0);
        expect(JSON.parse(stdout).verdict).toBe('verified');
    });

    it("a cut-off read whose role holders' keys were not all read: can't tell, though a chain resolves", async () => {
        forceRead.truncated = true;
        forceRead.incomplete = true;
        expect(await run({ file: file(version) }, net([version, founder.record]))).toBe(2);
        expect(stdout).toContain("can't tell");
        expect(stdout).not.toMatch(/^VERIFIED/m);
        stdout = '';
        expect(await run({ file: file(post), json: true }, net([version, founder.record, post]))).toBe(2);
        expect(JSON.parse(stdout).verdict).toBe('unread');
    });

    it('key reads left incomplete after an open read that was not cut off: every version was read, so the answer stands', async () => {
        forceRead.truncated = false;
        forceRead.incomplete = true;
        expect(await run({ file: file(version), json: true }, net([version, founder.record]))).toBe(0);
        expect(JSON.parse(stdout).verdict).toBe('verified');
    });
});

describe('oc chat verify: a directory page is full by what the relay sent (chat-core 0.2.1)', () => {
    afterEach(() => vi.unstubAllGlobals());
    // chat-core's directory page is 200 events. Every relay answers the handle's d tag with
    // `kept` events nostr-core kept, each a copy of one already read, and `dropped` it dropped
    // (a bad signature), so no new event reaches the walk.
    const padded =
        (kept: number, dropped: number): RawQuery =>
        async (filter, relays) => {
            const listing = (filter.kinds as number[]).includes(30114);
            return { events: [], relayStatus: relays.map((relay) => ({ relay, eose: true, events: listing ? kept : 0, rejected: listing ? dropped : 0 })) };
        };
    const walkNet = (raw: RawQuery) => {
        vi.stubGlobal('fetch', (async (url: string) => (String(url).endsWith('/blocks/tip/height') ? json(930000) : json({ keys: [HOST] }))) as unknown as typeof fetch);
        return liveNet(['wss://a.example'], 'https://esplora.test/api', raw);
    };

    it('a full page of dropped or repeated events is not the end of the read: NOT READ, exit 2, never "not listed"', async () => {
        for (const [kept, dropped] of [[0, 200], [150, 50]] as const) {
            for (const ns of [{}, { channelHandle: true }]) {
                stdout = '';
                expect(await run({ handle: 'alice', ...ns, json: true }, walkNet(padded(kept, dropped))), `${kept} ${dropped} ${JSON.stringify(ns)}`).toBe(2);
                expect(JSON.parse(stdout).verdict).toBe('unread');
            }
        }
    });

    // One event under the handle's d tag that is no claim, which the directory relay sends as
    // `kept` copies with `dropped` more nostr-core dropped, at or before `until`; the audit relays
    // hold nothing. A page under 100 ends a relay's read.
    const junk = { id: 'c'.repeat(64), pubkey: 'f'.repeat(64), created_at: 1780000500, kind: 30114, tags: [['d', 'x']], content: 'junk', sig: '0'.repeat(128) };
    const onePage =
        (kept: number, dropped: number): RawQuery =>
        async (filter, relays) => {
            const sent =
                relays.every((r) => DIRECTORY_RELAYS.includes(r)) &&
                (filter.kinds as number[]).includes(30114) &&
                (typeof filter.until !== 'number' || filter.until >= junk.created_at);
            return { events: sent ? [junk] : [], relayStatus: relays.map((relay) => ({ relay, eose: true, events: sent ? kept : 0, rejected: sent ? dropped : 0 })) };
        };

    it('a page under 100, every event the relay sent counted, ends the read: un-listed, FAILED; a page of 100 does not', async () => {
        expect(await run({ handle: 'alice', json: true }, walkNet(onePage(50, 49)))).toBe(1);
        // The one event is no claim that passes (E_DIR_UNVERIFIED): the handle resolves as un-listed.
        expect(JSON.parse(stdout).detail).toEqual({ result: 'E_DIR_UNVERIFIED' });
        stdout = '';
        // 100 sent at one second: the relay may hold more there than it sends in a page, so it is cut off.
        expect(await run({ handle: 'alice', json: true }, walkNet(onePage(50, 50)))).toBe(2);
        expect(JSON.parse(stdout).verdict).toBe('unread');
    });

    it('a directory relay cut off partway, the audit relays read: the handle is not settled, NOT READ, exit 2, never "un-listed"', async () => {
        // The directory relay sends 100 at one second and is cut off; every audit relay sends the same event
        // in a page under 100. What the directory relay holds past its cut may be an earlier claim.
        const cutDirectory: RawQuery = async (filter, relays) => {
            const dir = relays.every((r) => DIRECTORY_RELAYS.includes(r));
            const sent = (filter.kinds as number[]).includes(30114) && (typeof filter.until !== 'number' || filter.until >= junk.created_at);
            return {
                events: sent ? [junk] : [],
                relayStatus: relays.map((relay) => ({ relay, eose: true, events: sent ? (dir ? 50 : 1) : 0, rejected: sent && dir ? 50 : 0 })),
            };
        };
        for (const ns of [{}, { channelHandle: true }]) {
            stdout = '';
            expect(await run({ handle: 'alice', ...ns, json: true }, walkNet(cutDirectory)), JSON.stringify(ns)).toBe(2);
            const r = JSON.parse(stdout);
            expect(r.verdict).toBe('unread');
            expect(r.checks).toEqual([]);
            expect(r.detail.result).toBeNull();
        }
    });
});

describe('oc chat verify: device records are read to each relay\'s end, whatever page it caps at', () => {
    afterEach(() => vi.unstubAllGlobals());
    const RECORD_PAGE = 500; // the page the cli asks device records in
    const [A, B, C, D] = ['wss://a.example', 'wss://b.example', 'wss://c.example', 'wss://d.example'];
    const FOUR = [A, B, C, D];
    const revocation = signNostrEvent(
        {
            pubkey: founder.nostrPk,
            kind: 30078,
            created_at: 1780000300,
            content: 'revoked\n',
            tags: [
                ['d', `oc-chat:device:${FOUNDER}`],
                ['addr', FOUNDER],
                ['device_id', founder.kp.device_id],
                ['device_pk', 'revoked'],
                ['auth', 'session'],
                ['binding_sig', ''],
            ],
        },
        founder.nostrSk
    );
    /** Events under the founder's device d tag, newer than its record and revocation, that are no device record. */
    const filler = (n: number) =>
        Array.from({ length: n }, (_, i) => ({
            id: (0x100000 + i).toString(16).padStart(64, '0'),
            pubkey: 'e'.repeat(64),
            created_at: 1780000400 + i,
            kind: 30078,
            tags: [['d', deviceDtag(FOUNDER)]],
            content: 'junk',
            sig: '0'.repeat(128),
        }));
    let recordLimits: unknown[] = [];
    const capped = (cap: number, base: NostrEvent[], extra: Record<string, NostrEvent[]> = {}, stops: readonly string[] = []) => {
        recordLimits = [];
        const seen = (filter: Record<string, unknown>) => {
            if ((filter.kinds as number[]).includes(30078)) recordLimits.push(filter.limit);
        };
        vi.stubGlobal('fetch', (async () => json({ keys: [HOST] })) as unknown as typeof fetch);
        return liveNet(FOUR, 'https://esplora.test/api', cappedRaw(cap, base, extra, stops, seen));
    };
    const revokedOn = { [B]: [revocation], [C]: [revocation] };

    it('a revocation two relays hold behind 400 newer events, at a cap of 300 a page: read past the cap, the version FAILS, never VERIFIED', async () => {
        expect(await run({ file: file(version), json: true }, capped(300, [version, founder.record, ...filler(400)], revokedOn))).toBe(1);
        const r = JSON.parse(stdout);
        expect(r.verdict).toBe('failed');
        expect(r.relays).toMatchObject({ below_floor: 0, floors_missed: [] });
        expect(recordLimits.length).toBeGreaterThan(0);
        expect(new Set(recordLimits)).toEqual(new Set([RECORD_PAGE]));
    });

    it('the same read with no revocation: VERIFIED, every relay read to its end', async () => {
        expect(await run({ file: file(version), json: true }, capped(300, [version, founder.record, ...filler(400)]))).toBe(0);
        expect(JSON.parse(stdout).relays).toMatchObject({ asked: 4, answered: 4, below_floor: 0, floors_missed: [] });
    });

    it('a relay that stops partway through the records read is cut off, so the key is not read as live: NOT READ, exit 2, the relay named as cut off', async () => {
        for (const stops of [[D], [C, D]]) {
            stdout = '';
            expect(await run({ file: file(version), json: true }, capped(300, [version, founder.record, ...filler(400)], {}, stops)), `${stops}`).toBe(2);
            const r = JSON.parse(stdout);
            expect(r.verdict).toBe('unread');
            expect(r.relays.below_floor).toBeGreaterThan(0);
            expect(r.relays.silent).toEqual([]);
            expect(r.relays.cut_off).toEqual(stops.map((relay) => ({ relay, reads: 1 })));
            expect(r.relays.answered).toBe(4);
            const why = r.not_checked.join('\n');
            for (const relay of stops) expect(why).toContain(`relay ${relay} was cut off before the end of what it holds in 1 of `);
            expect(why).not.toMatch(/did not answer/);
        }
    });

    it('relays that keep sending past the bound: the records read is cut off, NOT READ, exit 2, the read named below its floor', async () => {
        expect(await run({ file: file(version), json: true }, capped(RECORD_PAGE, [version, founder.record, ...filler(2600)]))).toBe(2);
        const r = JSON.parse(stdout);
        expect(r.verdict).toBe('unread');
        expect(r.relays.floors_missed).toContain('3 of 4');
        expect(r.not_checked.join('\n')).toMatch(/reads fell below their floor \(3 of 4\)/);
        expect(r.relays.cut_off.map((c: { relay: string }) => c.relay)).toEqual(FOUR);
        expect(r.relays.silent).toEqual([]);
    });

    it("a full page chat-core pages past is not cut off: the versions read over 500 filler events is VERIFIED", async () => {
        // 500 events under the channel's tag dated after the version, which no check takes for a version.
        const filler = Array.from({ length: 500 }, (_, i) => ({
            ...version,
            id: i.toString(16).padStart(64, '0'),
            created_at: version.created_at + 1 + i,
            content: 'filler',
        }));
        const held = [version, founder.record, ...filler];
        // Each relay answers newest first, up to the page asked for, `until` inclusive.
        const raw: RawQuery = async (filter, relays) => {
            const until = typeof filter.until === 'number' ? filter.until : Infinity;
            const page = held
                .filter((e) => matchFilter(e, filter as never) && e.created_at <= until)
                .sort((x, y) => y.created_at - x.created_at)
                .slice(0, typeof filter.limit === 'number' ? filter.limit : undefined);
            return { events: page, relayStatus: relays.map((relay) => ({ relay, eose: true, events: page.length, rejected: 0 })) };
        };
        vi.stubGlobal('fetch', (async () => json({ keys: [HOST] })) as unknown as typeof fetch);
        expect(await run({ file: file(version), json: true }, liveNet(['wss://a.example', 'wss://b.example'], 'https://esplora.test/api', raw))).toBe(0);
        const r = JSON.parse(stdout);
        expect(r.verdict).toBe('verified');
        expect(r.relays).toMatchObject({ below_floor: 0, floors_missed: [] });
    });
});

describe("oc chat verify: a role holder's key read a relay filled leaves the version walk incomplete (chat-core 0.2.4)", () => {
    afterEach(() => vi.unstubAllGlobals());
    // The founder's edit of the genesis, the channel's newest version.
    const editContent: DescriptorContent = { ...genesis, title: 'Town, edited', created_at: genesis.created_at + 50, supersedes: did };
    const edit = signNostrEvent(
        {
            pubkey: founder.nostrPk,
            kind: 30110,
            created_at: editContent.created_at,
            content: JSON.stringify(editContent),
            tags: [
                ['d', versionDtag(descriptorId(editContent))],
                ['t', genesis.channel_id],
                ['s', did],
                ['binding', JSON.stringify(founder.record)],
            ],
        },
        founder.nostrSk
    );
    // Events the founder's own key signs under the channel's tag after the edit, which no check takes for a version.
    const founderSigned = Array.from({ length: 500 }, (_, i) =>
        signNostrEvent({ pubkey: founder.nostrPk, kind: 30110, created_at: editContent.created_at + 1 + i, content: 'filler', tags: [['t', genesis.channel_id]] }, founder.nostrSk)
    );
    // Four relays hold `held` and answer newest first, up to the page asked for, `until` inclusive.
    const relays = (held: NostrEvent[]) => {
        const raw: RawQuery = async (filter, to) => {
            const until = typeof filter.until === 'number' ? filter.until : Infinity;
            const page = held
                .filter((e) => matchFilter(e, filter as never) && e.created_at <= until)
                .sort((x, y) => y.created_at - x.created_at)
                .slice(0, typeof filter.limit === 'number' ? filter.limit : undefined);
            return { events: page, relayStatus: to.map((relay) => ({ relay, eose: true, events: page.length, rejected: 0 })) };
        };
        vi.stubGlobal('fetch', (async () => json({ keys: [HOST] })) as unknown as typeof fetch);
        return liveNet(['wss://a.example', 'wss://b.example', 'wss://c.example', 'wss://d.example'], 'https://esplora.test/api', raw);
    };
    const verify = async (held: NostrEvent[]) => {
        const code = await run({ file: file(version), founder: FOUNDER, json: true }, relays([version, edit, founder.record, ...held]));
        return { code, r: JSON.parse(stdout) };
    };

    it("the founder's key read pages past its own 500 to the edit, though the open read is cut off: VERIFIED and not the tip", async () => {
        const { code, r } = await verify([...founderSigned, ...flood.slice(0, 1600)]);
        expect(code).toBe(0);
        expect(r.verdict).toBe('verified');
        expect(r.detail.is_tip).toBe(false);
    });

    it("the founder's key fills its read to its bound over the edit and the open read is cut off: can't tell, NOT READ, exit 2, never the tip", async () => {
        // 2,600 under the founder's key, newer than the edit: its read stops at 2,000 events.
        const own = Array.from({ length: 2600 }, (_, i) => ({
            id: (0x200000 + i).toString(16).padStart(64, '0'),
            pubkey: founder.nostrPk,
            created_at: editContent.created_at + 1 + i,
            kind: 30110,
            tags: [['t', genesis.channel_id]],
            content: 'filler',
            sig: '0'.repeat(128),
        }));
        const { code, r } = await verify(own);
        expect(code).toBe(2);
        expect(r.verdict).toBe('unread');
        expect(r.detail?.is_tip ?? null).toBeNull();
        expect(r.not_checked.join('\n')).toMatch(/can't tell/);
    });

    it("400 of the founder's own leave its read short: the edit is read, so the genesis is VERIFIED and not the tip", async () => {
        const { code, r } = await verify([...founderSigned.slice(0, 400), ...flood.slice(0, 1700)]);
        expect(code).toBe(0);
        expect(r.verdict).toBe('verified');
        expect(r.detail.is_tip).toBe(false);
    });

    it('a filled key read after an open read that was not cut off: every version was read, VERIFIED and not the tip', async () => {
        const { code, r } = await verify(founderSigned);
        expect(code).toBe(0);
        expect(r.verdict).toBe('verified');
        expect(r.detail.is_tip).toBe(false);
    });

    it("another key's flood alone cuts off the open read, and the founder's keys read in full: VERIFIED and not the tip", async () => {
        const { code, r } = await verify(flood.slice(0, 2100));
        expect(code).toBe(0);
        expect(r.verdict).toBe('verified');
        expect(r.detail.is_tip).toBe(false);
    });
});

describe('oc chat verify: a relay that stops partway through the version read is cut off (chat-core floorMet)', () => {
    afterEach(() => vi.unstubAllGlobals());
    const [A, B, C, D] = ['wss://a.example', 'wss://b.example', 'wss://c.example', 'wss://d.example'];
    const FOUR = [A, B, C, D];
    // The versions under 600 newer events, 500 a page: the open read takes three pages.
    const stopping = (stops: readonly string[]) => {
        vi.stubGlobal('fetch', (async () => json({ keys: [HOST] })) as unknown as typeof fetch);
        return liveNet(FOUR, 'https://esplora.test/api', cappedRaw(500, [version, founder.record, post, ...flood.slice(0, 600)], {}, stops));
    };
    const subjects = [{ file: file(version) }, { file: file(post) }, { channel: genesis.channel_id }];

    it("one of four relays stopping after its first page: can't tell, NOT READ, exit 2, never VERIFIED", async () => {
        for (const opts of subjects) {
            stdout = '';
            expect(await run({ ...opts, json: true }, stopping([D])), JSON.stringify(opts)).toBe(2);
            const r = JSON.parse(stdout);
            expect(r.verdict).toBe('unread');
            expect(r.not_checked.join('\n')).toMatch(/fewer relays than the read floor read this channel's versions to the end/);
        }
    });

    it('two of four stopping: NOT READ, exit 2; none stopping: VERIFIED', async () => {
        for (const opts of subjects) {
            stdout = '';
            expect(await run({ ...opts, json: true }, stopping([C, D])), JSON.stringify(opts)).toBe(2);
            stdout = '';
            expect(await run({ ...opts, json: true }, stopping([])), JSON.stringify(opts)).toBe(0);
        }
    });
});

describe('oc chat verify: --relays asks each relay for the page size its NIP-11 document declares', () => {
    afterEach(() => vi.unstubAllGlobals());
    /** Each relay's NIP-11 document declares `declared`; what was fetched goes to `asked`, a document with its Accept header. */
    const declaring = (declared: number, asked: string[]) =>
        vi.stubGlobal('fetch', (async (url: string, init?: RequestInit) => {
            const u = String(url);
            if (u.endsWith('/blocks/tip/height')) return json(930000);
            if (u.endsWith('.example')) {
                asked.push(`${u} ${new Headers(init?.headers).get('accept')}`);
                return json({ limitation: { max_limit: declared } });
            }
            asked.push(u);
            return json({ keys: [HOST] });
        }) as unknown as typeof fetch);
    // relayMaxLimit keeps what a document declared for the process, so each test names its own relays.
    const named = (tag: string) => ['a', 'b', 'c', 'd'].map((x) => `wss://${tag}-${x}.example`);
    const revocation = signNostrEvent(
        {
            pubkey: founder.nostrPk,
            kind: 30078,
            created_at: 1780000300,
            content: 'revoked\n',
            tags: [
                ['d', `oc-chat:device:${FOUNDER}`],
                ['addr', FOUNDER],
                ['device_id', founder.kp.device_id],
                ['device_pk', 'revoked'],
                ['auth', 'session'],
                ['binding_sig', ''],
            ],
        },
        founder.nostrSk
    );
    const recordFiller = Array.from({ length: 300 }, (_, i) => ({
        id: (0x300000 + i).toString(16).padStart(64, '0'),
        pubkey: 'e'.repeat(64),
        created_at: 1780000400 + i,
        kind: 30078,
        tags: [['d', deviceDtag(FOUNDER)]],
        content: 'junk',
        sig: '0'.repeat(128),
    }));

    it("relays that declare 50 and send 50 a page, the versions under 300 newer events: can't tell, NOT READ, exit 2; each document asked once", async () => {
        const asked: string[] = [];
        declaring(50, asked);
        const relays = named('v50');
        const opts = { file: file(version), relays: relays.join(','), json: true };
        expect(await run(opts, netFor(opts, cappedRaw(50, [version, ...flood.slice(0, 300)])))).toBe(2);
        expect(JSON.parse(stdout).verdict).toBe('unread');
        const docs = asked.filter((a) => a.includes('.example'));
        expect(docs.sort()).toEqual(relays.map((r) => `${r.replace(/^wss/, 'https')} application/nostr+json`).sort());
    });

    it('relays that declare 50 and send 50 a page, a revocation two hold behind 300 newer records: NOT READ, exit 2, never VERIFIED', async () => {
        declaring(50, []);
        const relays = named('r50');
        const opts = { file: file(version), relays: relays.join(','), json: true };
        const raw = cappedRaw(50, [founder.record, ...recordFiller], { [relays[1]!]: [revocation], [relays[2]!]: [revocation] });
        expect(await run(opts, netFor(opts, raw))).toBe(2);
        expect(JSON.parse(stdout).verdict).toBe('unread');
    });

    it('relays that declare 500 and send 500 a page: VERIFIED', async () => {
        const asked: string[] = [];
        declaring(500, asked);
        const opts = { file: file(version), relays: named('v500').join(','), json: true };
        expect(await run(opts, netFor(opts, cappedRaw(500, [version, founder.record, ...flood.slice(0, 300)])))).toBe(0);
        expect(asked.filter((a) => a.includes('.example'))).toHaveLength(4);
    });

    it('without --relays no NIP-11 document is asked: the reference relays declare 500', async () => {
        const asked: string[] = [];
        declaring(50, asked);
        const opts = { file: file(version), json: true };
        expect(await run(opts, netFor(opts, cappedRaw(500, [version, founder.record, ...flood.slice(0, 300)])))).toBe(0);
        expect(asked).toEqual(['https://ochk.io/.well-known/jwks.json']);
    });
});
