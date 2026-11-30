// The optional key-holder step (SPEC §0, §8.2.5 step 4, §8.3.3 (5), §8.6): oc-chat-protocol vc26,
// then what the vector does not reach.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifySignature } from '@orangecheck/bip322';
import { resolveDirectory, type CoinFacts, type DirectoryRecord } from '@orangecheck/lock-core/directory';
import { describe, expect, it } from 'vitest';

import { checkWritePolicy, resolveChannelChain, verifyChannelPosts, verifyPost, type ChannelWrite, type DescriptorContent, type PostContent } from './channel';
import type { NostrEvent } from './event';
import { judgeKeyHolders, type KeyHolderVerdict } from './key-holder';
import { UnansweredReadError } from './read';
import { bindsVerdicts, deviceDtag, keyHolderBoundKeys, recordReads, stepUpAddress } from './records';

const __dirname = dirname(fileURLToPath(import.meta.url));
function vectorsDir(): string | null {
    if (process.env.OC_CHAT_VECTORS_DIR && existsSync(process.env.OC_CHAT_VECTORS_DIR)) return process.env.OC_CHAT_VECTORS_DIR;
    const sibling = resolve(__dirname, '..', '..', '..', 'oc-chat-protocol', 'test-vectors');
    return existsSync(join(sibling, 'vc20-channel-version-binding.json')) ? sibling : null;
}
const DIR = vectorsDir();
if (!DIR && process.env.CI) throw new Error('oc-chat-protocol test vectors not found: set OC_CHAT_VECTORS_DIR');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (name: string): any => JSON.parse(readFileSync(join(DIR as string, name), 'utf8'));
const HAS_VC26 = DIR !== null && existsSync(join(DIR, 'vc26-key-holder.json'));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const kh: any = HAS_VC26 ? load('vc26-key-holder.json').key_holder_check : { directory: { cases: [] }, step_up: { cases: [] }, control_sig: { cases: [] } };

const verifyBip322 = ({ address, message, signature }: { address: string; message: string; signature: string }) =>
    verifySignature(address, message, signature);

/** A judge that answers `by` per address and records every call; an address it was not given is a test error. */
function judge(by: Record<string, KeyHolderVerdict | Error>) {
    const calls: [string, object][] = [];
    const keyHolder = async (address: string, evidence: object): Promise<KeyHolderVerdict> => {
        calls.push([address, evidence]);
        const v = by[address];
        if (!v) throw new Error(`not in the case: ${address}`);
        if (v instanceof Error) throw v;
        return v;
    };
    return { calls, keyHolder };
}

type VCoin = { confirmed_at: number; value: number; pays_to?: string; spend: { confirmations: number } | null } | 'no-answer';
type VAddress = { binding: 'answered' | 'no-answer'; bound_keys: string[]; key_holder: { evidence: object; verdict: KeyHolderVerdict } };
type VCase = {
    name: string;
    addresses: Record<string, VAddress>;
    records: { kind: 'listing'; address: string; key: string; created_at: number; claim_id: string; anchor?: number | null; coin: VCoin; source: 'directory' | 'public' }[];
    expected: { result: string; holder: string | null; reads: string[] };
};

describe.skipIf(!DIR)('vc26 — key holders checked (oc-chat-protocol SPEC §0)', () => {
    it('the vectors carry vc26 with every part', () => {
        expect(HAS_VC26).toBe(true);
        expect([kh.directory.cases.length, kh.step_up.cases.length, kh.control_sig.cases.length].every((n) => n > 0)).toBe(true);
    });

    for (const c of kh.directory.cases as VCase[]) {
        it(`directory: ${c.name}`, async () => {
            const tip = kh.directory.inputs.tip as number;
            const coins = new Map<string, CoinFacts | 'no-answer'>();
            const records: DirectoryRecord[] = c.records.map((r) => {
                const outpoint = `own:${r.claim_id}`;
                coins.set(
                    outpoint,
                    r.coin === 'no-answer'
                        ? 'no-answer'
                        : {
                              confirmedAt: r.coin.confirmed_at,
                              value: r.coin.value,
                              paysTo: r.coin.pays_to ?? r.address,
                              spendHeight: r.coin.spend && r.coin.spend.confirmations > 0 ? tip - r.coin.spend.confirmations + 1 : null,
                          }
                );
                return { kind: 'listing', address: r.address, key: r.key, createdAt: r.created_at, claimId: r.claim_id, outpoint, anchor: r.anchor ?? null, repoints: [], source: r.source };
            });
            const j = judge(Object.fromEntries(Object.entries(c.addresses).map(([a, v]) => [a, v.key_holder.verdict])));
            const boundKeys = keyHolderBoundKeys(async (address) => {
                const a = c.addresses[address];
                return !a || a.binding === 'no-answer' ? ('no-answer' as const) : a.bound_keys;
            }, bindsVerdicts(j.keyHolder));
            const out = await resolveDirectory(records, tip, { boundKeys, coin: async (o) => coins.get(o) ?? ('no-answer' as const) });
            expect({ result: out.result, holder: out.holder, reads: out.reads }).toEqual(c.expected);
            // Each address read is judged once, with the evidence the case gives it.
            for (const [address, evidence] of j.calls) expect(evidence).toEqual(c.addresses[address]!.key_holder.evidence);
            expect(new Set(j.calls.map(([a]) => a)).size).toBe(j.calls.length);
        });
    }

    const vc18 = DIR ? load('vc18-session-step-up.json') : null;
    for (const c of kh.step_up.cases as { name: string; records_by_author: string[]; records_by_address: string[]; key_holder: { evidence: object; verdict: KeyHolderVerdict }; expected: { display: 'verified' | 'session'; address?: string } }[]) {
        it(`step-up: ${c.name}`, async () => {
            const record = (k: string) => vc18.inputs[k] as NostrEvent;
            const held = c.records_by_address.map(record);
            const address = (c.expected.address ?? held[0]!.tags.find((t) => t[0] === 'd')![1]!.slice(deviceDtag('').length)) as string;
            const j = judge({ [address]: c.key_holder.verdict });
            const reads = recordReads(
                async (p) => ({ events: held.filter((e) => e.tags.some((t) => t[0] === 'd' && t[1] === deviceDtag(p))), relayStatus: [{ eose: true }] }),
                { hostKeys: async () => [], verifyBip322, now: () => new Date(), keyHolder: j.keyHolder }
            );
            // A read with no answer is never a step up: the message renders as session.
            const got = await stepUpAddress(vc18.inputs.signing_key, c.records_by_author.map(record), reads.isBound).catch((e) => {
                if (!(e instanceof UnansweredReadError)) throw e;
                return null;
            });
            expect(got).toBe(c.expected.display === 'verified' ? c.expected.address : null);
            expect(j.calls).toEqual([[address, c.key_holder.evidence]]);
        });
    }

    for (const c of kh.control_sig.cases as { keys_vector: string; evidence: object; verdict: KeyHolderVerdict; expected: { outcome: 'ACCEPT' | 'REJECT' | 'UNCHECKED'; error_code?: string } }[]) {
        it(`control_sig: ${c.keys_vector} ${c.verdict.reason} gives ${c.expected.outcome}`, async () => {
            const height = kh.control_sig.anchor_block_height as number;
            expect(c.evidence).toEqual({ madeAfter: height });
            const j = judge({ [STRANGER]: c.verdict });
            const post = { ...POST, write_proof: { ...POST.write_proof!, anchor_block_height: height } };
            const run = checkWritePolicy(post, DESC, { tipHeight: height + 200, controlSig: 'sig', verifyBip322: async () => true, verifyOnChain: async () => true, keyHolder: j.keyHolder });
            if (c.expected.outcome === 'UNCHECKED') await expect(run).rejects.toBeInstanceOf(UnansweredReadError);
            else if (c.expected.outcome === 'ACCEPT') expect(await run).toMatchObject({ ok: true });
            else expect(await run).toEqual({ ok: false, error: c.expected.error_code });
            expect(j.calls).toEqual([[STRANGER, c.evidence]]);
        });
    }
});

const FOUNDER = 'bc1qmr7qn2t0ahj56ztpdswt54kn2r863ukd8wadj8';
const STRANGER = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
const WRITE: ChannelWrite = { policy: 'utxo-floor', utxo_floor_confs: 144, utxo_floor_sats: 0, allowlist_root: null, rooted: true };
const DESC: DescriptorContent = {
    v: 1,
    channel_id: '96199b4355ca664a461d1e7bd466e58ae9697309ebc876970dd648475ea84639',
    slug: 'bitcoin-talk',
    founder_address: FOUNDER,
    founder_inbox_pubkey: 'abd5c03b14d458675ee19c6da072374fddd7a77c09cf083197f018aa58613f17',
    read: 'public',
    encryption: null,
    write: WRITE,
    admins: [FOUNDER],
    moderators: [],
    title: 'Bitcoin Talk',
    description: 'a public channel',
    avatar: null,
    rules: null,
    directory_opt_in: false,
    created_at: 1733600000,
    supersedes: null,
};
const POST: PostContent = {
    v: 1,
    kind: 'chat-channel',
    channel_id: DESC.channel_id,
    author_address: STRANGER,
    author_inbox_pubkey: 'ab'.repeat(32),
    body: 'gm',
    seq: 0,
    parent_id: null,
    write_proof: {
        outpoint: `${'a1'.repeat(32)}:0`,
        value_sats: 50000,
        anchor_block_height: 800000,
        anchor_block_hash: '00'.repeat(32),
    },
};

describe('the key-holder step beyond vc26', () => {
    const HELD: KeyHolderVerdict = { accept: false, reason: 'orangecheck_held' };
    const UNREAD: KeyHolderVerdict = { accept: false, reason: 'unread' };

    it('judges no control_sig of a post that fails an earlier gate, and none without a judge', async () => {
        const j = judge({ [STRANGER]: HELD });
        const opts = { tipHeight: 800200, controlSig: 'sig', verifyBip322: async () => true };
        expect(await checkWritePolicy(POST, DESC, { ...opts, verifyOnChain: async () => false, keyHolder: j.keyHolder })).toEqual({ ok: false, error: 'E_CHAN_FLOOR' });
        expect(j.calls).toEqual([]);
        expect(await checkWritePolicy(POST, DESC, { ...opts, verifyOnChain: async () => true })).toMatchObject({ ok: true });
    });

    it('throws a TypeError for a keyHolder that is not a function, before any check', async () => {
        const opts = { tipHeight: 800200, controlSig: 'sig', verifyBip322: async () => true, verifyOnChain: async () => true };
        for (const keyHolder of ['yes', 1, null] as never[]) {
            await expect(checkWritePolicy(POST, DESC, { ...opts, keyHolder })).rejects.toThrow(TypeError);
            // A post with recipients, and one with no event, are refused only after it.
            await expect(verifyPost(POST, DESC, { ...opts, recipients: ['x'], isBound: async () => true, keyHolder })).rejects.toThrow(TypeError);
            await expect(verifyPost(POST, DESC, { ...opts, keyHolder } as never)).rejects.toThrow(TypeError);
            // No post at all.
            await expect(verifyChannelPosts([], DESC, { ...opts, isBound: async () => true, keyHolder })).rejects.toThrow(TypeError);
            expect(() => recordReads(async () => ({ events: [], relayStatus: [] }), { hostKeys: async () => [], verifyBip322, keyHolder })).toThrow(TypeError);
        }
    });

    it('asks once per address, never for one that binds no key, and never for a did:oc', async () => {
        const j = judge({ [FOUNDER]: HELD });
        const verdict = bindsVerdicts(j.keyHolder);
        const bound = keyHolderBoundKeys(async (a) => (a === FOUNDER ? ['ka'] : a.startsWith('did:oc:') ? ['ks'] : []), verdict);
        expect(await bound(FOUNDER)).toEqual([]);
        expect(await bound(FOUNDER)).toEqual([]);
        expect(await bound(STRANGER)).toEqual([]);
        expect(await bound('did:oc:351d9e47fc5bc8d667900a0b1ecf296f')).toEqual(['ks']);
        expect(j.calls).toEqual([[FOUNDER, {}]]);
    });

    it.skipIf(!DIR)("counts no version whose binding's key holder is refused, and resolves nothing while it is unread", async () => {
        // vc20's genesis by the founder's bound key K2: the live-copy clause (SPEC §0, §8.3.1).
        const v = load('vc20-channel-version-binding.json');
        const keys = v.inputs.jwks_rotated.keys;
        const held = [v.inputs.records.bind_F_K2 as NostrEvent];
        const ev = v.inputs.versions.FG_by_K2 as NostrEvent;
        const F = v.inputs.addresses.founder_F as string;
        const resolveWith = (verdict: KeyHolderVerdict) => {
            const j = judge({ [F]: verdict });
            const reads = recordReads(
                async (p) => ({ events: held.filter((e) => e.tags.some((t) => t[0] === 'd' && t[1] === deviceDtag(p))), relayStatus: [{ eose: true }] }),
                { hostKeys: async () => keys, verifyBip322, now: () => new Date(v.inputs.reader_now), keyHolder: j.keyHolder }
            );
            const run = resolveChannelChain([ev], JSON.parse(ev.content).channel_id, { isBound: reads.isBound, liveness: reads.liveness, hostKeys: async () => keys, verifyBip322 });
            return { j, reads, run };
        };
        const ok = resolveWith({ accept: true, reason: 'unbound' });
        expect((await ok.run)?.chain).toHaveLength(1);
        expect(ok.j.calls).toEqual([[F, {}]]);
        expect(await resolveWith(HELD).run).toBeNull();
        const unread = resolveWith(UNREAD);
        await expect(unread.run).rejects.toBeInstanceOf(UnansweredReadError);
        // At the floor, the error names what had no answer: the key holder, not the relays.
        await expect(unread.reads.isBound(ev.pubkey, F)).rejects.toThrow(`the key holder of ${F} could not be read`);
        expect(await resolveWith(HELD).reads.isBound(ev.pubkey, F)).toBe(false);
        expect(await ok.reads.isBound(ev.pubkey, F)).toBe(true);
    });
});

describe('judgeKeyHolders', () => {
    it('makes no call for no signatures, and one judgeMany call for many', async () => {
        let calls = 0;
        const verdict = { accept: true as const, reason: 'unbound' };
        const keyHolder = Object.assign(async () => (calls++, verdict), {
            judgeMany: async (signatures: readonly unknown[]) => (calls++, signatures.map(() => verdict)),
        });
        expect(await judgeKeyHolders(keyHolder, [])).toEqual([]);
        expect(calls).toBe(0);
        const two = [{ address: 'bc1qone', evidence: {} }, { address: 'bc1qtwo', evidence: {} }];
        expect(await judgeKeyHolders(keyHolder, two)).toEqual([{ status: 'accepted', reason: 'unbound' }, { status: 'accepted', reason: 'unbound' }]);
        expect(calls).toBe(1);
    });
});
