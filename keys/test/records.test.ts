import { addressFromPrivateKey, signMessage } from '@orangecheck/bip322';
import { describe, expect, it } from 'vitest';

import { deriveWallet, identityKeys, walletKey } from '../src/derive';
import {
    anchorDigest,
    bindingRecord,
    CUSTODIAL_TRUST,
    identitySign,
    issuerRecord,
    issuerSign,
    judgeSignature,
    judgeWalletLink,
    namedIssuer,
    parseRecord,
    possessionSign,
    publicationTags,
    recordId,
    resolveIssuers,
    resolveKeyHolder,
    resolveWalletLink,
    retireRecord,
    rotationSign,
    takeoverRecord,
    verifyRecord,
    verifyWalletRecord,
    WALLET_LINK_ACK,
    walletLinkRecord,
    walletLinkSign,
    walletUnlinkRecord,
    walletUnlinkSign,
    type Anchor,
    type Anchored,
    type BoundState,
    type VerifyContext,
} from '../src/records';

const ISSUER_KEY = new Uint8Array(32).fill(7);
const ISSUER = addressFromPrivateKey(ISSUER_KEY, 'p2wpkh');
const NEXT_KEY = new Uint8Array(32).fill(9);
const NEXT = addressFromPrivateKey(NEXT_KEY, 'p2wpkh');
const KEYS = identityKeys(new Uint8Array(32).fill(1));
const DID = 'did:oc:0123456789abcdef0123456789abcdef';
const H = 'ab'.repeat(32);
const blockHash = (h: number) => (h === 100 || h === 200 || h === 300 ? H : undefined);
const ctx: VerifyContext = { issuers: namedIssuer(ISSUER), suspects: [], blockHash };

const binding = bindingRecord({
    didOc: DID,
    address: KEYS.address,
    nostr: KEYS.nostr,
    keyHolder: 'orangecheck',
    issuer: ISSUER,
    since: { height: 100, block: H },
});
const takeover = takeoverRecord({
    didOc: DID,
    address: KEYS.address,
    nostr: KEYS.nostr,
    binding: recordId(binding),
    issuer: ISSUER,
    since: { height: 200, block: H },
});
const retire = retireRecord({
    didOc: DID,
    address: KEYS.address,
    binding: recordId(binding),
    issuer: ISSUER,
    since: { height: 200, block: H },
    reason: 'deleted',
});
const envB = { record: binding, issuer_sig: issuerSign(binding, ISSUER_KEY), ...possessionSign(binding, KEYS) };
const envT = { record: takeover, issuer_sig: issuerSign(takeover, ISSUER_KEY), ...identitySign(takeover, KEYS) };
const envR = { record: retire, issuer_sig: issuerSign(retire, ISSUER_KEY) };
const binding2 = bindingRecord({
    didOc: DID,
    address: KEYS.address,
    nostr: KEYS.nostr,
    keyHolder: 'user',
    issuer: ISSUER,
    since: { height: 200, block: H },
});
const envB2 = { record: binding2, issuer_sig: issuerSign(binding2, ISSUER_KEY), ...identitySign(binding2, KEYS) };
const all = (...envelopes: unknown[]) => ({ complete: true, records: envelopes.map((envelope) => ({ envelope, anchor: null })) });
/** A checked proof of the copy's own anchor digest at `height`; other heights are an untyped caller's. */
const proof = (envelope: unknown, height: number) => ({ digest: anchorDigest(envelope)!, height }) as Anchor;
/** A copy with a proof of its own anchor digest at `height`, or null for none. */
const copy = (envelope: unknown, height: number | null | undefined): Anchored =>
    ({ envelope, anchor: height === null ? null : height === undefined ? undefined : proof(envelope, height) }) as Anchored;

describe('record text', () => {
    it('is fixed lines with one final LF, and its id is the SHA-256 of that text', () => {
        expect(binding.split('\n')).toEqual([
            'oc-attest-key:binding:v1',
            `did_oc: ${DID}`,
            `address: ${KEYS.address}`,
            `nostr: ${KEYS.nostr}`,
            'key_holder: orangecheck',
            `issuer: ${ISSUER}`,
            'since_height: 100',
            `since_block: ${H}`,
            `trust: ${CUSTODIAL_TRUST}`,
            '',
        ]);
        expect(recordId(binding)).toMatch(/^[0-9a-f]{64}$/);
        expect(recordId(binding)).not.toBe(recordId(binding.replace('100', '101')));
        // Every line is ASCII, so no implementation can disagree on its bytes.
        for (const r of [binding, takeover, retire]) expect(/^[\x20-\x7e\n]*$/.test(r)).toBe(true);
    });

    it('never says custody, the word FEDERATION-CUSTODY uses for funds', () => {
        for (const r of [binding, takeover, retire]) expect(r).not.toMatch(/custody/);
    });

    it('parses back to its fields and refuses any change of form', () => {
        expect(parseRecord(binding)).toMatchObject({ type: 'binding', keyHolder: 'orangecheck', since: { height: 100 } });
        expect(parseRecord(takeover)).toMatchObject({ type: 'takeover', binding: recordId(binding) });
        expect(parseRecord(binding.replace('oc-attest-key:binding:v1', 'oc-attest-key:binding:v2'))).toBeNull();
        expect(parseRecord(binding.replace(`did_oc: ${DID}`, `did_oc: ${DID}\ndid_oc: ${DID}`))).toBeNull();
        expect(parseRecord(binding.replace(KEYS.nostr, KEYS.nostr.toUpperCase()))).toBeNull();
        expect(parseRecord(takeover.replace('key_holder: user', 'key_holder: orangecheck'))).toBeNull();
        expect(parseRecord(`${binding}x`)).toBeNull();
        expect(parseRecord(42)).toBeNull();
    });

    it('builds an issuer record only between two different addresses', () => {
        const r = issuerRecord({ old: ISSUER, new: NEXT, since: { height: 300, block: H } });
        expect(parseRecord(r)).toEqual({ type: 'issuer', old: ISSUER, new: NEXT, since: { height: 300, block: H } });
        expect(parseRecord(issuerRecord({ old: ISSUER, new: ISSUER, since: { height: 300, block: H } }))).toBeNull();
    });
});

describe('signing', () => {
    it('lets the issuer sign any address record, the custodial key only its binding, and the browser a user binding or a takeover', () => {
        expect(typeof issuerSign(binding, ISSUER_KEY)).toBe('string');
        expect(() => identitySign(binding, KEYS)).toThrow(/possessionSign/);
        expect(() => identitySign(retire, KEYS)).toThrow(/issuer signature only/);
        expect(() => identitySign(takeover, identityKeys(new Uint8Array(32).fill(2)))).toThrow(/not the record address/);
        const user = binding.replace('key_holder: orangecheck', 'key_holder: user').replace(/trust: .*\n/, '');
        expect(parseRecord(user)).toMatchObject({ keyHolder: 'user' });
        expect(Object.keys(identitySign(user, KEYS))).toEqual(['address_sig', 'nostr_sig']);
        for (const other of [takeover, retire, user, 'nope\n']) {
            expect(() => possessionSign(other, KEYS)).toThrow(/only a canonical custodial binding/);
        }
        expect(() => possessionSign(binding, identityKeys(new Uint8Array(32).fill(2)))).toThrow(/not the record address/);
        // The right address key beside another Nostr key: no Nostr signature the binding does not name.
        const wrongNostr = { ...KEYS, nostrKey: identityKeys(new Uint8Array(32).fill(2)).nostrKey };
        expect(() => possessionSign(binding, wrongNostr)).toThrow(/Nostr key/);
        expect(() => identitySign(takeover, wrongNostr)).toThrow(/Nostr key/);
        expect(() => issuerSign('nope\n', ISSUER_KEY)).toThrow();
        expect(() => issuerSign(binding, new Uint8Array(32).fill(8))).toThrow();
        const r = issuerRecord({ old: ISSUER, new: NEXT, since: { height: 300, block: H } });
        expect(() => issuerSign(r, ISSUER_KEY)).toThrow(/address record/);
        expect(() => rotationSign(binding, ISSUER_KEY, NEXT_KEY)).toThrow(/issuer record/);
        expect(() => rotationSign(r, NEXT_KEY, ISSUER_KEY)).toThrow();
    });
});

describe('verifyRecord', () => {
    it('accepts each, with its id', () => {
        expect(verifyRecord(envB, ctx, null)).toMatchObject({ ok: true, id: recordId(binding) });
        expect(verifyRecord(envT, ctx, null)).toMatchObject({ ok: true, id: recordId(takeover) });
        expect(verifyRecord(envR, ctx, null)).toMatchObject({ ok: true, id: recordId(retire) });
    });

    it('refuses an envelope of the wrong shape', () => {
        for (const bad of [null, [], 'x', { record: binding }, { ...envB, extra: '' }, { ...envB, address_sig: 1 }]) {
            expect(verifyRecord(bad, ctx, null)).toEqual({ ok: false, reason: 'malformed', signed: { issuer: false, address: false } });
        }
    });

    it('refuses a retire carrying an identity signature', () => {
        expect(verifyRecord({ ...envR, nostr_sig: envT.nostr_sig }, ctx, null)).toEqual({
            ok: false,
            reason: 'custodial_key_signed',
            signed: { issuer: true, address: false },
        });
    });

    it('refuses a binding without its proof of possession, and says which key signed', () => {
        const { address_sig: _a, ...noAddress } = envB;
        const { nostr_sig: _n, ...noNostr } = envB;
        expect(verifyRecord(noAddress, ctx, null)).toEqual({ ok: false, reason: 'address_sig_missing', signed: { issuer: true, address: false } });
        expect(verifyRecord(noNostr, ctx, null)).toEqual({ ok: false, reason: 'nostr_sig_missing', signed: { issuer: true, address: true } });
        expect(verifyRecord({ ...envB, address_sig: envT.address_sig }, ctx, null)).toEqual({
            ok: false,
            reason: 'address_sig_invalid',
            signed: { issuer: true, address: false },
        });
        expect(verifyRecord(envB, ctx, null)).toMatchObject({ ok: true, signed: { issuer: true, address: true } });
        expect(verifyRecord(envR, ctx, null)).toMatchObject({ ok: true, signed: { issuer: true, address: false } });
    });

    it('refuses a takeover with no Nostr signature, and a chain lookup that throws', () => {
        const { nostr_sig: _drop, ...noNostr } = envT;
        expect(verifyRecord(noNostr, ctx, null)).toEqual({ ok: false, reason: 'nostr_sig_missing', signed: { issuer: true, address: true } });
        const throwing: VerifyContext = {
            ...ctx,
            blockHash: () => {
                throw new Error('offline');
            },
        };
        expect(verifyRecord(envB, throwing, null)).toEqual({ ok: false, reason: 'since_unverified', signed: { issuer: true, address: true } });
    });

    it('trusts only the issuers it is given', () => {
        expect(verifyRecord(envB, { ...ctx, issuers: [] }, null)).toEqual({
            ok: false,
            reason: 'issuer_unknown',
            signed: { issuer: false, address: true },
        });
    });

    it('refuses an anchor that is not a height above the since block', () => {
        for (const a of [100, 99, -1, 150.5, Number.NaN]) {
            expect(verifyRecord(envB, ctx, proof(envB, a))).toEqual({ ok: false, reason: 'bad_anchor', signed: { issuer: true, address: true } });
        }
        expect(verifyRecord(envB, ctx, proof(envB, 101))).toMatchObject({ ok: true });
    });

    it('refuses a copy whose anchor the caller left out, and reads null as checked with no proof', () => {
        // @ts-expect-error: the anchor is a required argument, a checked proof or null
        const leftOut = verifyRecord(envB, ctx);
        expect(leftOut).toEqual({ ok: false, reason: 'anchor_unchecked', signed: { issuer: true, address: true } });
        expect(verifyRecord(envB, ctx, null)).toMatchObject({ ok: true });
    });
});

describe('resolveIssuers', () => {
    const r = issuerRecord({ old: ISSUER, new: NEXT, since: { height: 300, block: H } });
    const env = { record: r, ...rotationSign(r, ISSUER_KEY, NEXT_KEY) };

    it('follows a hand-over and ends the old term at its since block', () => {
        expect(resolveIssuers(ISSUER, { complete: true, records: [copy(env, 305)] }, blockHash)).toEqual({
            ok: true,
            terms: [
                { address: ISSUER, from: 0, until: { since: 300, anchoredAt: 305 } },
                { address: NEXT, from: 300 },
            ],
            suspects: [],
        });
    });

    it('ignores anything that is not an issuer record signed by both', () => {
        for (const noise of [null, 'x', envB, { ...env, extra: 1 }, { ...env, old_sig: env.new_sig }]) {
            expect(resolveIssuers(ISSUER, { complete: true, records: [copy(noise, null)] }, blockHash)).toEqual({
                ok: true,
                terms: namedIssuer(ISSUER),
                suspects: [],
            });
        }
    });

    it('resolves nothing from a read whose anchors were not checked', () => {
        const records = [copy(env, 305), { envelope: env } as unknown as Anchored];
        expect(resolveIssuers(ISSUER, { complete: true, records }, blockHash)).toEqual({ ok: false, reason: 'anchor_unchecked' });
    });

    it('resolves nothing from a read short of the floor, whatever it found', () => {
        for (const records of [[], [copy(env, 305)]]) {
            expect(resolveIssuers(ISSUER, { complete: false, records }, blockHash)).toEqual({ ok: false, reason: 'unavailable' });
        }
    });

    it('refuses an anchor at or below the hand-over since block', () => {
        expect(resolveIssuers(ISSUER, { complete: true, records: [copy(env, 300)] }, blockHash)).toEqual({
            ok: false,
            reason: 'bad_anchor',
        });
    });

    it('takes the old issuer only until the hand-over is anchored', () => {
        const terms = resolveIssuers(ISSUER, { complete: true, records: [copy(env, 305)] }, blockHash);
        if (!terms.ok) throw new Error(terms.reason);
        const v = { ...ctx, issuers: terms.terms };
        expect(verifyRecord(envB, v, proof(envB, 305))).toMatchObject({ ok: true });
        expect(verifyRecord(envB, v, proof(envB, 306))).toEqual({ ok: false, reason: 'issuer_retired', signed: { issuer: false, address: true } });
        expect(verifyRecord(envB, v, null)).toEqual({ ok: false, reason: 'issuer_retired', signed: { issuer: false, address: true } });
    });

    const THIRD_KEY = new Uint8Array(32).fill(11);
    const THIRD = addressFromPrivateKey(THIRD_KEY, 'p2wpkh');
    const handOver = (old: [string, Uint8Array], next: [string, Uint8Array], height: number) => {
        const record = issuerRecord({ old: old[0], new: next[0], since: { height, block: H } });
        return { record, ...rotationSign(record, old[1], next[1]) };
    };
    const second = handOver([ISSUER, ISSUER_KEY], [THIRD, THIRD_KEY], 300);
    const rotated = (anchoredAt: number) => [
        { address: ISSUER, from: 0, until: { since: 300, anchoredAt } },
        { address: NEXT, from: 300 },
    ];
    const resolve = (...records: Anchored[]) => resolveIssuers(ISSUER, { complete: true, records }, blockHash);

    it('walks forward only: a hand-over into the first issuer gives it no issuer before it', () => {
        const into = handOver([THIRD, THIRD_KEY], [ISSUER, ISSUER_KEY], 200);
        expect(resolve(copy(env, 305), copy(into, 205))).toEqual({
            ok: true,
            terms: rotated(305),
            suspects: [],
        });
        expect(resolve(copy(into, 205))).toEqual({ ok: true, terms: namedIssuer(ISSUER), suspects: [] });
    });

    it('resolves nothing while the hand-over out of the last issuer has no anchor', () => {
        expect(resolve(copy(env, null))).toEqual({ ok: false, reason: 'handover_unanchored' });
        const onward = handOver([NEXT, NEXT_KEY], [THIRD, THIRD_KEY], 300);
        expect(resolve(copy(env, 305), copy(onward, null))).toEqual({
            ok: false,
            reason: 'handover_unanchored',
        });
    });

    it('ends a term at its earliest anchored hand-over, and names the key any other hands to a suspect, anchored or not', () => {
        expect(resolve(copy(second, 306), copy(env, 305))).toEqual({ ok: true, terms: rotated(305), suspects: [THIRD] });
        expect(resolve(copy(second, null), copy(env, 305))).toEqual({ ok: true, terms: rotated(305), suspects: [THIRD] });
        expect(resolve(copy(env, 305), copy(second, 304))).toEqual({
            ok: true,
            terms: [
                { address: ISSUER, from: 0, until: { since: 300, anchoredAt: 304 } },
                { address: THIRD, from: 300 },
            ],
            suspects: [NEXT],
        });
        expect(resolve(copy(env, 305), copy(second, 305))).toEqual({
            ok: false,
            reason: 'conflicting_issuer_records',
        });
    });

    it('refuses a copy at or below its since block on any hand-over out, an off-chain one only where it ends the term', () => {
        // The bad copy is on a later hand-over, not the one that ends the term.
        const earlier = copy(handOver([ISSUER, ISSUER_KEY], [NEXT, NEXT_KEY], 200), 205);
        expect(resolve(earlier)).toMatchObject({ ok: true });
        expect(resolve(earlier, copy(second, 300))).toEqual({ ok: false, reason: 'bad_anchor' });
        const offChain = handOver([ISSUER, ISSUER_KEY], [THIRD, THIRD_KEY], 250);
        expect(resolve(copy(env, 305), copy(offChain, 400))).toEqual({
            ok: true,
            terms: rotated(305),
            suspects: [THIRD],
        });
        expect(resolve(copy(env, 305), copy(offChain, 260))).toEqual({
            ok: false,
            reason: 'issuer_record_unverified',
        });
        // Off the chain a since block can name any height, so an anchor below it still orders the record.
        expect(resolve(copy(env, 305), copy(offChain, 240))).toEqual({
            ok: false,
            reason: 'issuer_record_unverified',
        });
    });

    it('refuses an anchor that is not a height, from an untyped caller, on a hand-over out of an issuer reached', () => {
        for (const garbage of [305.5, -1, Number.NaN]) {
            const bad = { envelope: env, anchor: proof(env, garbage) };
            expect(resolve(bad)).toEqual({ ok: false, reason: 'bad_anchor' });
            expect(resolve(copy(env, 305), bad)).toEqual({ ok: false, reason: 'bad_anchor' });
        }
    });

    it('reads a hand-over naming a block below its issuer\'s term as outside it, and names its key a suspect', () => {
        const early = handOver([NEXT, NEXT_KEY], [THIRD, THIRD_KEY], 200);
        expect(resolve(copy(env, 305), copy(early, 306))).toEqual({ ok: true, terms: rotated(305), suspects: [THIRD] });
        expect(resolve(copy(env, 305), copy(early, null))).toEqual({ ok: true, terms: rotated(305), suspects: [THIRD] });
    });

    // End to end: ISSUER's custodial binding since 100, anchored 150, and a signature anchored 400.
    const holderUnder = (issuerRecords: Anchored[], bindingAnchor = 150) => {
        const terms = resolve(...issuerRecords);
        const [issuers, suspects] = terms.ok ? [terms.terms, terms.suspects] : [[], []];
        const read = { complete: true, records: [copy(envB, bindingAnchor)] };
        const state = resolveKeyHolder(KEYS.address, read, { ...ctx, issuers, suspects });
        return { terms, state, verdict: judgeSignature(state, { anchoredAt: 400 }) };
    };
    const held = { accept: false, reason: 'orangecheck_held' };

    it('keeps a binding held when a hand-over into the first issuer names a later since block', () => {
        const into = handOver([THIRD, THIRD_KEY], [ISSUER, ISSUER_KEY], 200);
        const out = holderUnder([
            copy(env, 305),
            copy(into, 250),
        ]);
        expect(out).toEqual(holderUnder([copy(env, 305)]));
        expect(out.state).toMatchObject({ status: 'bound', holder: 'orangecheck' });
        expect(out.verdict).toEqual(held);
    });

    it('reads a bound address as unread, never plain, while the hand-over out of its issuer has no anchor', () => {
        const out = holderUnder([copy(handOver([ISSUER, ISSUER_KEY], [THIRD, THIRD_KEY], 100), null)]);
        expect(out.terms).toEqual({ ok: false, reason: 'handover_unanchored' });
        expect(out.state).toEqual({ status: 'refused', reason: 'unavailable' });
        expect(out.verdict).toEqual({ accept: false, reason: 'unread' });
    });

    it('ends the term at the hand-over anchor: a binding anchored at or below it stays held, one above it holds unread what it reaches', () => {
        const anchored = [copy(second, 305)];
        expect(holderUnder(anchored).verdict).toEqual(held);
        expect(holderUnder(anchored, 305).verdict).toEqual(held);
        const late = holderUnder(anchored, 310);
        expect(late).toMatchObject({ state: { status: 'unplaced', unplaced: { anchoredAt: 310 } }, verdict: { accept: false, reason: 'unread' } });
        expect(judgeSignature(late.state, { anchoredAt: 309 })).toEqual({ accept: true, reason: 'before_binding' });
        expect(judgeSignature(late.state, { anchoredAt: 310 })).toEqual({ accept: false, reason: 'unread' });
    });

    it('keeps a binding held when a second hand-over out of the first issuer is anchored after the first', () => {
        const out = holderUnder([
            copy(env, 305),
            copy(second, 400),
        ]);
        const { terms: _t, ...read } = holderUnder([copy(env, 305)]);
        expect(out).toEqual({ terms: { ok: true, terms: rotated(305), suspects: [THIRD] }, ...read });
        expect(out.verdict).toEqual(held);
        const records = [
            copy(env, 305),
            copy(second, 400),
        ];
        expect(resolveIssuers(NEXT, { complete: true, records }, blockHash)).toEqual({ ok: true, terms: namedIssuer(NEXT), suspects: [] });
    });

    // ISSUER's custodial binding since 300, by `issuer`, and a signature anchored 500 that answers the verifier's own challenge.
    const late300 = (issuer: [string, Uint8Array], block = H) => {
        const since = { height: 300, block };
        const record = bindingRecord({ didOc: DID, address: KEYS.address, nostr: KEYS.nostr, keyHolder: 'orangecheck', issuer: issuer[0], since });
        return { record, issuer_sig: issuerSign(record, issuer[1]), ...possessionSign(record, KEYS) };
    };
    const readUnder = (issuerRecords: Anchored[], records: Anchored[], hash = blockHash) => {
        const terms = resolve(...issuerRecords);
        if (!terms.ok) throw new Error(terms.reason);
        const at = { issuers: terms.terms, suspects: terms.suspects, blockHash: hash };
        const state = resolveKeyHolder(KEYS.address, { complete: true, records }, at);
        return { state, verdict: judgeSignature(state, { anchoredAt: 500, live: true }) };
    };
    const unread = { accept: false, reason: 'unread' };

    it('reads a binding by the key a set-aside hand-over names, anchored or not, as unread, never plain Bitcoin', () => {
        const next = late300([NEXT, NEXT_KEY]);
        // The honest hand-over to NEXT with no proof this verifier checks, beside another hand-over's stamp.
        const out = readUnder([copy(env, null), copy(second, 305)], [copy(next, 400)]);
        const since = { height: 300, block: H };
        expect(out.state).toEqual({ status: 'unplaced', unplaced: { id: recordId(next.record), since, anchoredAt: 400 } });
        expect(out.verdict).toEqual(unread);
        // Without that stamp the walk resolves nothing, and the address is unread too.
        expect(resolve(copy(env, null))).toEqual({ ok: false, reason: 'handover_unanchored' });
    });

    it('holds unread from its anchor a binding outside its term that fails a check after its own signatures, and refuses one with a bad anchor', () => {
        const b = late300([ISSUER, ISSUER_KEY]);
        const ended = [copy(second, 305)];
        const id = recordId(b.record);
        const since = { height: 300, block: H };
        const at310 = { status: 'unplaced', unplaced: { id, since, anchoredAt: 310 } };
        const before = { accept: true, reason: 'before_binding' };
        // Every check passes: it reaches what is anchored from 310.
        const passes = readUnder(ended, [copy(b, 310)]);
        expect(passes.state).toEqual(at310);
        expect(judgeSignature(passes.state, { anchoredAt: 309 })).toEqual(before);
        // The header source fails at its since block once the walk is in hand: the same reach, never plain Bitcoin.
        const throwsAt300 = (h: number) => {
            if (h === 300) throw new Error('header source down');
            return blockHash(h);
        };
        const down = readUnder(ended, [copy(b, 310)], throwsAt300);
        expect(down.state).toEqual(at310);
        expect(down.verdict).toEqual(unread);
        expect(judgeSignature(down.state, { anchoredAt: 309 })).toEqual(before);
        expect(readUnder(ended, [copy(b, null)], throwsAt300).state).toEqual({ status: 'unplaced', unplaced: { id, since } });
        // Inside the term the same failure refuses from the same anchor.
        const inTerm = readUnder(ended, [copy(b, 304)], throwsAt300);
        expect(inTerm.state).toMatchObject({ status: 'refused', reason: 'record_unverified', cause: { id, anchoredAt: 304 } });
        expect(inTerm.verdict).toEqual({ accept: false, reason: 'unresolved' });
        // A since block off the chain.
        const off = late300([ISSUER, ISSUER_KEY], 'cd'.repeat(32));
        const offRead = readUnder(ended, [copy(off, 310)]);
        expect(offRead.state).toEqual({
            status: 'unplaced',
            unplaced: { id: recordId(off.record), since: { height: 300, block: 'cd'.repeat(32) }, anchoredAt: 310 },
        });
        expect(offRead.verdict).toEqual(unread);
        // A proof below its on-chain since block, outside a term that ended at 250: no key makes one, so every signature is refused.
        const early = [copy(handOver([ISSUER, ISSUER_KEY], [THIRD, THIRD_KEY], 200), 250)];
        const bad = readUnder(early, [copy(b, 280)]);
        expect(bad.state).toEqual({ status: 'refused', reason: 'bad_anchor' });
        expect(bad.verdict).toEqual({ accept: false, reason: 'unresolved' });
        // A copy that verifies stands for the record: its anchor counts.
        expect(readUnder(early, [copy(b, 280), copy(b, 310)]).state).toMatchObject({ status: 'unplaced', unplaced: { anchoredAt: 310 } });
        // A suspect's, with an anchor that is not a height.
        const next = late300([NEXT, NEXT_KEY]);
        const garbage = { envelope: next, anchor: { digest: anchorDigest(next)!, height: 310.5 } } as Anchored;
        expect(readUnder([copy(env, null), copy(second, 305)], [garbage]).state).toEqual({ status: 'refused', reason: 'bad_anchor' });
        // Its issuer's signature fails: noise, which anyone can publish, a suspect's included.
        const forged = { ...b, issuer_sig: next.issuer_sig };
        expect(readUnder(ended, [copy(forged, 310)], throwsAt300).state).toEqual({ status: 'unbound' });
        const forgedNext = { ...next, issuer_sig: b.issuer_sig };
        expect(readUnder([copy(env, null), copy(second, 305)], [copy(forgedNext, 310)], throwsAt300).state).toEqual({ status: 'unbound' });
    });

    it('gives held-aside copies of one record the same verdict in any order', () => {
        const b = late300([ISSUER, ISSUER_KEY]);
        const { nostr_sig: _n, ...noNostr } = b;
        // A bad anchor on any copy refuses every signature, whichever copy is read first.
        const early = [copy(handOver([ISSUER, ISSUER_KEY], [THIRD, THIRD_KEY], 200), 250)];
        for (const records of [
            [copy(b, 280), copy(noNostr, 310)],
            [copy(noNostr, 310), copy(b, 280)],
        ]) {
            expect(readUnder(early, records).state).toEqual({ status: 'refused', reason: 'bad_anchor' });
        }
        // Failing copies hold unread from the earliest anchor: anyone can stamp a published copy again later.
        const ended = [copy(second, 305)];
        const at310 = { status: 'unplaced', unplaced: { id: recordId(b.record), since: { height: 300, block: H }, anchoredAt: 310 } };
        for (const records of [
            [copy(noNostr, 310), copy(noNostr, 320)],
            [copy(noNostr, 320), copy(noNostr, 310)],
        ]) {
            const out = readUnder(ended, records);
            expect(out.state).toEqual(at310);
            expect(judgeSignature(out.state, { anchoredAt: 315 })).toEqual(unread);
        }
    });

    it('holds unread above its since block a takeover outside its term that fails a check after its own signatures', () => {
        const since = { height: 300, block: 'cd'.repeat(32) };
        const record = takeoverRecord({ didOc: DID, address: KEYS.address, nostr: KEYS.nostr, binding: recordId(binding), issuer: ISSUER, since });
        const t = { record, issuer_sig: issuerSign(record, ISSUER_KEY), ...identitySign(record, KEYS) };
        const out = readUnder([copy(second, 305)], [copy(envB, 150), copy(t, 310)]);
        expect(out.state).toMatchObject({ status: 'bound', holder: 'orangecheck' });
        expect((out.state as BoundState).unplacedTakeover).toEqual({ id: recordId(record), since, anchoredAt: 310 });
        expect(out.verdict).toEqual(unread);
        expect(judgeSignature(out.state, { anchoredAt: 300 })).toEqual(held);
        // Its issuer's signature fails: noise, and the binding reads as held.
        const forged = { ...t, issuer_sig: envB.issuer_sig };
        expect(readUnder([copy(second, 305)], [copy(envB, 150), copy(forged, 310)]).state).toEqual({
            status: 'bound',
            didOc: DID,
            address: KEYS.address,
            nostr: KEYS.nostr,
            born: 'orangecheck',
            holder: 'orangecheck',
            binding: { id: recordId(binding), since: { height: 100, block: H }, anchoredAt: 150 },
        });
    });
});

describe('resolveKeyHolder', () => {
    it('reads no record as plain Bitcoin only when the read was complete', () => {
        expect(resolveKeyHolder(KEYS.address, all(), ctx)).toEqual({ status: 'unbound' });
        expect(resolveKeyHolder(KEYS.address, { complete: false, records: [] }, ctx)).toEqual({
            status: 'refused',
            reason: 'unavailable',
        });
    });

    it('counts a repeated record once, and keeps the anchor a copy proves', () => {
        const records = [copy(envB, null), copy(envB, null), copy(envT, null), copy(envT, 210)];
        const r = resolveKeyHolder(KEYS.address, { complete: true, records }, ctx) as BoundState;
        expect(r).toMatchObject({ status: 'bound', born: 'orangecheck', holder: 'user', takeover: { anchoredAt: 210 } });
    });

    it('is not moved by noise anyone can publish under the address', () => {
        const noise = [null, 'x', { record: 'nope\n', issuer_sig: '' }];
        expect(resolveKeyHolder(KEYS.address, all(...noise, envB), ctx)).toMatchObject({
            status: 'bound',
            holder: 'orangecheck',
        });
        expect(resolveKeyHolder(KEYS.address, all(...noise), ctx)).toEqual({ status: 'unbound' });
    });

    it('holds unread what a custodial binding outside its issuer\'s term reaches, and ignores one its own key did not sign', () => {
        const notYet = { ...ctx, issuers: [{ address: ISSUER, from: 150 }] };
        const ended = { ...ctx, issuers: [{ address: ISSUER, from: 0, until: { since: 50, anchoredAt: 55 } }] };
        const unplaced = (anchoredAt?: number) => ({
            status: 'unplaced',
            unplaced: { id: recordId(binding), since: { height: 100, block: H }, ...(anchoredAt === undefined ? {} : { anchoredAt }) },
        });
        expect(resolveKeyHolder(KEYS.address, all(envB), notYet)).toEqual(unplaced());
        expect(resolveKeyHolder(KEYS.address, all(envB), ended)).toEqual(unplaced());
        expect(resolveKeyHolder(KEYS.address, all(envB, envT), ended)).toEqual(unplaced());
        const { address_sig: _oa, nostr_sig: _on, ...issuerAlone } = envB;
        expect(resolveKeyHolder(KEYS.address, all(issuerAlone), ended)).toEqual({ status: 'unbound' });
        // Its issuer and the address's own key on it: never noise, though its Nostr signature fails.
        expect(resolveKeyHolder(KEYS.address, all({ ...envB, nostr_sig: '00'.repeat(64) }), ended)).toEqual(unplaced());
        // Inside the term the same binding is held; anchored inside a term that ended, too.
        expect(resolveKeyHolder(KEYS.address, all(envB), ctx)).toMatchObject({ status: 'bound', holder: 'orangecheck' });
        const endedLater = { ...ctx, issuers: [{ address: ISSUER, from: 0, until: { since: 200, anchoredAt: 205 } }] };
        const anchored = (anchoredAt: number) => ({ complete: true, records: [copy(envB, anchoredAt)] });
        expect(resolveKeyHolder(KEYS.address, anchored(150), endedLater)).toMatchObject({ status: 'bound', holder: 'orangecheck' });
        expect(resolveKeyHolder(KEYS.address, anchored(206), endedLater)).toEqual(unplaced(206));
        // No trusted issuer's signature: noise, since the owner of any plain address can make one.
        const badIssuerSig = { ...envB, issuer_sig: envT.address_sig };
        expect(resolveKeyHolder(KEYS.address, all(badIssuerSig, envB), ctx)).toMatchObject({ status: 'bound', holder: 'orangecheck' });
        expect(resolveKeyHolder(KEYS.address, all(badIssuerSig), ctx)).toEqual({ status: 'unbound' });
        const stranger = { ...ctx, issuers: [{ address: NEXT, from: 0 }] };
        expect(resolveKeyHolder(KEYS.address, all(envB), stranger)).toEqual({ status: 'unbound' });
        // A suspect's is never noise.
        expect(resolveKeyHolder(KEYS.address, all(envB), { ...stranger, suspects: [ISSUER] })).toEqual(unplaced());
        // With no issuer terms only a binding or takeover the address's own key signed could count.
        const none = { ...ctx, issuers: [] };
        expect(resolveKeyHolder(KEYS.address, all(envB), none)).toEqual({ status: 'refused', reason: 'unavailable' });
        expect(resolveKeyHolder(KEYS.address, all(envT), none)).toEqual({ status: 'refused', reason: 'unavailable' });
        expect(resolveKeyHolder(KEYS.address, all('noise', envR), none)).toEqual({ status: 'unbound' });
        const retireByAddress = { ...envR, address_sig: signMessage(KEYS.address, retire, KEYS.addressKey) };
        expect(resolveKeyHolder(KEYS.address, all(retireByAddress), none)).toEqual({ status: 'unbound' });
        // Anyone can publish under any tag: another address's own binding blocks nothing here.
        expect(resolveKeyHolder(NEXT, all(envB), none)).toEqual({ status: 'unbound' });
        expect(resolveKeyHolder(KEYS.address, all({ ...envB, address_sig: envT.address_sig }), none)).toEqual({ status: 'unbound' });
        expect(resolveKeyHolder(KEYS.address, all(), none)).toEqual({ status: 'unbound' });
        expect(resolveKeyHolder(KEYS.address, all(), { ...none, namedBinding: recordId(binding) })).toEqual({
            status: 'refused',
            reason: 'unavailable',
        });
        // A user binding or a retire under an issuer the verifier does not hold stays noise.
        const user = binding.replace('key_holder: orangecheck', 'key_holder: user').replace(/trust: .*\n/, '');
        const envU = { record: user, issuer_sig: issuerSign(user, ISSUER_KEY), ...identitySign(user, KEYS) };
        expect(resolveKeyHolder(KEYS.address, all(envU, envR), stranger)).toEqual({ status: 'unbound' });
        // So does a user binding outside the term: only a custodial one could hold the key.
        expect(resolveKeyHolder(KEYS.address, all(envU), ended)).toEqual({ status: 'unbound' });
    });

    it('decides nothing without the suspects the issuer walk gives', () => {
        const { suspects: _s, ...bare } = ctx;
        const missing = bare as unknown as VerifyContext;
        expect(resolveKeyHolder(KEYS.address, all(envB), missing)).toEqual({ status: 'refused', reason: 'suspects_unchecked' });
        expect(resolveKeyHolder(KEYS.address, all(), missing)).toEqual({ status: 'refused', reason: 'suspects_unchecked' });
        expect(resolveKeyHolder(KEYS.address, all(envB), { ...ctx, suspects: 'x' } as unknown as VerifyContext)).toEqual({
            status: 'refused',
            reason: 'suspects_unchecked',
        });
    });

    it('decides nothing from a read whose anchors were not checked, noise and short reads included', () => {
        const unchecked = (envelope: unknown) => ({ envelope }) as unknown as Anchored;
        const refused = { status: 'refused', reason: 'anchor_unchecked' };
        // @ts-expect-error: a record copy names its anchor; leaving it out does not type
        const leftOut: Anchored = { envelope: envB };
        // @ts-expect-error: nor does an undefined one
        const undef: Anchored = { envelope: envB, anchor: undefined };
        for (const copy of [leftOut, undef]) {
            expect(resolveKeyHolder(KEYS.address, { complete: true, records: [copy] }, ctx)).toEqual(refused);
        }
        expect(resolveKeyHolder(KEYS.address, { complete: true, records: [unchecked('x')] }, ctx)).toEqual(refused);
        expect(resolveKeyHolder(KEYS.address, { complete: false, records: [unchecked(envB2)] }, ctx)).toEqual(refused);
        const read = { complete: true, records: [copy(envB, 150), unchecked(envT)] };
        expect(resolveKeyHolder(KEYS.address, read, ctx)).toEqual(refused);
        expect(judgeSignature(resolveKeyHolder(KEYS.address, read, ctx), { live: true })).toEqual({ accept: false, reason: 'unresolved' });
    });

    it("resolves only the user's key from a read short of the floor", () => {
        const short = (...envelopes: unknown[]) => ({ ...all(...envelopes), complete: false });
        expect(resolveKeyHolder(KEYS.address, short(envB, envT), ctx)).toMatchObject({ status: 'bound', holder: 'user', read: 'partial' });
        for (const records of [short(envB), short(envB, envR), short(), short(envB, envT, envB2)]) {
            expect(resolveKeyHolder(KEYS.address, records, ctx)).toEqual({ status: 'refused', reason: 'unavailable' });
        }
        expect(resolveKeyHolder(KEYS.address, all(envB, envT), ctx)).not.toHaveProperty('read');
    });

    it('refuses where an issuer-signed copy is broken and none other verifies, naming that record', () => {
        expect(resolveKeyHolder(KEYS.address, all(envB, { ...envT, nostr_sig: '00'.repeat(64) }), ctx)).toEqual({
            status: 'refused',
            reason: 'record_unverified',
            cause: { id: recordId(takeover), without: resolveKeyHolder(KEYS.address, all(envB), ctx) },
        });
    });

    it("ignores what the issuer alone signs about an address it does not hold", () => {
        const { address_sig: _a, nostr_sig: _n, ...issuerOnly } = envB;
        expect(resolveKeyHolder(KEYS.address, all(issuerOnly), ctx)).toEqual({ status: 'unbound' });
        // A broken copy without the address's signature refuses nothing: anyone with the issuer key could make one.
        expect(resolveKeyHolder(KEYS.address, all({ ...issuerOnly, address_sig: envT.address_sig }), ctx)).toEqual({ status: 'unbound' });
        const { address_sig: _ta, nostr_sig: _tn, ...takeoverIssuerOnly } = envT;
        expect(resolveKeyHolder(KEYS.address, all(envB, takeoverIssuerOnly), ctx)).toMatchObject({ holder: 'orangecheck' });
        expect(resolveKeyHolder(KEYS.address, all(envR), ctx)).toEqual({ status: 'unbound' });
        expect(resolveKeyHolder(KEYS.address, all(envT), ctx)).toEqual({
            status: 'refused',
            reason: 'takeover_without_binding',
            cause: { id: recordId(takeover), without: { status: 'unbound' } },
        });
    });

    it('lets a retire count only against the custodial binding it names, before any takeover', () => {
        const user = binding.replace('key_holder: orangecheck', 'key_holder: user').replace(/trust: .*\n/, '');
        const envU = { record: user, issuer_sig: issuerSign(user, ISSUER_KEY), ...identitySign(user, KEYS) };
        const retireU = retire.replace(recordId(binding), recordId(user));
        const envRU = { record: retireU, issuer_sig: issuerSign(retireU, ISSUER_KEY) };
        expect(resolveKeyHolder(KEYS.address, all(envU, envRU), ctx)).toMatchObject({ born: 'user', holder: 'user' });
        // A retire whose since block this chain lacks is not checked against a user binding.
        const lateU = retireU.replace('since_height: 200', 'since_height: 250');
        expect(resolveKeyHolder(KEYS.address, all(envU, { record: lateU, issuer_sig: issuerSign(lateU, ISSUER_KEY) }), ctx)).toMatchObject({
            holder: 'user',
        });
        const late = retire.replace('since_height: 200', 'since_height: 250');
        const envLate = { record: late, issuer_sig: issuerSign(late, ISSUER_KEY) };
        const heldB = resolveKeyHolder(KEYS.address, all(envB), ctx);
        expect(resolveKeyHolder(KEYS.address, all(envB, envLate), ctx)).toEqual({
            status: 'refused',
            reason: 'record_unverified',
            cause: { id: recordId(late), without: heldB },
        });
        const at = (envelope: unknown, height: number | null = null) => copy(envelope, height);
        const read = (...records: Anchored[]) => ({ complete: true, records });
        // After the takeover: a broken retire anchored before it could be made refuses; one anchored later is no record.
        const takenOver = resolveKeyHolder(KEYS.address, read(at(envB, 110), at(envT, 210), at(envLate, 205)), ctx);
        expect(takenOver).toMatchObject({ holder: 'user' });
        // Its since block is off this chain, so an anchor below it is no bad anchor: the chain check fails first.
        expect(resolveKeyHolder(KEYS.address, read(at(envB, 110), at(envT, 210), at(envLate, 150)), ctx)).toEqual({
            status: 'refused',
            reason: 'record_unverified',
            cause: { id: recordId(late), anchoredAt: 150, without: takenOver },
        });
        const other = retire.replace(`did_oc: ${DID}`, 'did_oc: did:oc:fedcba9876543210fedcba9876543210');
        const envOther = { record: other, issuer_sig: issuerSign(other, ISSUER_KEY) };
        expect(resolveKeyHolder(KEYS.address, read(at(envB, 110), at(envT, 210), at(envR, 220), at(envOther, 221)), ctx)).toMatchObject({
            holder: 'user',
        });
        expect(resolveKeyHolder(KEYS.address, all(envB, envOther), ctx)).toEqual({
            status: 'refused',
            reason: 'retire_mismatch',
            cause: { id: recordId(other), without: heldB },
        });
    });

    it("gives broken copies of one record the same verdict in any order", () => {
        const { nostr_sig: _n, ...noNostr } = envT;
        for (const records of [
            [copy(envB, null), copy(noNostr, null), copy(envT, 150)],
            [copy(envB, null), copy(envT, 150), copy(noNostr, null)],
        ]) {
            expect(resolveKeyHolder(KEYS.address, { complete: true, records }, ctx)).toEqual({ status: 'refused', reason: 'bad_anchor' });
        }
    });

    it('retires a custodial binding', () => {
        expect(resolveKeyHolder(KEYS.address, all(envB, envR), ctx)).toMatchObject({
            status: 'bound',
            holder: 'retired',
            retire: { reason: 'deleted' },
        });
    });
});

describe('judgeSignature', () => {
    const state = resolveKeyHolder(
        KEYS.address,
        { complete: true, records: [copy(envB, null), copy(envT, 205)] },
        ctx
    );

    it('refuses bad evidence instead of ignoring it', () => {
        for (const evidence of [
            { anchoredAt: Number.NaN },
            { anchoredAt: -1 },
            { anchoredAt: 200.5 },
            { madeAfter: 1.5 },
            { madeAfter: 210, anchoredAt: 209 },
            { live: 'yes' as unknown as boolean },
        ]) {
            expect(judgeSignature(state, evidence)).toEqual({ accept: false, reason: 'bad_evidence' });
        }
    });

    it('orders a signature against the takeover by anchors', () => {
        expect(judgeSignature(state, { anchoredAt: 200 })).toEqual({ accept: false, reason: 'before_takeover' });
        expect(judgeSignature(state, { anchoredAt: 201 })).toEqual({ accept: true, reason: 'ambiguous_window' });
        expect(judgeSignature(state, { anchoredAt: 205 })).toEqual({ accept: true, reason: 'ambiguous_window' });
        expect(judgeSignature(state, { madeAfter: 204 })).toEqual({ accept: true, reason: 'ambiguous_window' });
        expect(judgeSignature(state, { madeAfter: 205 })).toEqual({ accept: true, reason: 'after_takeover' });
        expect(judgeSignature(state, { live: true, anchoredAt: 150 })).toEqual({ accept: false, reason: 'before_takeover' });
    });

    it('never accepts a takeover with no anchor as proof a signature came after', () => {
        const unanchored = resolveKeyHolder(KEYS.address, all(envB, envT), ctx);
        expect(judgeSignature(unanchored, { madeAfter: 999 })).toEqual({ accept: true, reason: 'ambiguous_window' });
    });

    it('reads a short read as unread and a conflict as unresolved', () => {
        const short = { complete: false, records: [] };
        expect(judgeSignature(resolveKeyHolder(KEYS.address, short, ctx), { live: true })).toEqual({ accept: false, reason: 'unread' });
        expect(judgeSignature(resolveKeyHolder(KEYS.address, all(envB, envB2), ctx))).toEqual({ accept: false, reason: 'unresolved' });
    });

    it('lets a partial read only accept', () => {
        const records = [copy(envB, null), copy(envT, 205)];
        const partial = resolveKeyHolder(KEYS.address, { complete: false, records }, ctx);
        expect(judgeSignature(partial, { madeAfter: 205 })).toEqual({ accept: true, reason: 'after_takeover', read: 'partial' });
        expect(judgeSignature(partial, { anchoredAt: 200 })).toEqual({ accept: false, reason: 'unread' });
        expect(judgeSignature(partial, { anchoredAt: -1 })).toEqual({ accept: false, reason: 'bad_evidence' });
    });

    it('accepts a signature anchored below the custodial binding, held, retired or taken over', () => {
        const anchored = (...rest: Anchored[]) =>
            resolveKeyHolder(KEYS.address, { complete: true, records: [copy(envB, 150), ...rest] }, ctx);
        for (const s of [anchored(), anchored(copy(envR, null)), anchored(copy(envT, 205))]) {
            expect(judgeSignature(s, { anchoredAt: 149 })).toEqual({ accept: true, reason: 'before_binding' });
            expect(judgeSignature(s, { anchoredAt: 150 }).reason).not.toBe('before_binding');
            expect(judgeSignature(s, { madeAfter: 149 }).reason).not.toBe('before_binding');
        }
        const userBorn = resolveKeyHolder(KEYS.address, { complete: true, records: [copy(envB2, 250)] }, ctx);
        expect(judgeSignature(userBorn, { anchoredAt: 201 })).toEqual({ accept: true, reason: 'user_born' });
    });
});

describe('publicationTags', () => {
    it('gives each record its own d tag, so a retire published under the issuer key replaces no binding', () => {
        const [b, r] = [publicationTags(binding), publicationTags(retire)];
        expect(b[0]![1]).not.toBe(r[0]![1]);
        expect(b).toContainEqual(['t', `oc-attest-key:${KEYS.address}`]);
        expect(r).toContainEqual(['t', `oc-attest-key:${KEYS.address}`]);
        expect(b[0]![1]).toBe(`oc-attest-key:${KEYS.address}:${recordId(binding)}`);
    });

    it('never tags a record with a bare address, which attest reads as an attestation query', () => {
        for (const t of [publicationTags(binding), publicationTags(retire)]) {
            expect(t.filter(([k]) => k === 't').map(([, v]) => v)).not.toContain(KEYS.address);
        }
    });
});

describe('wallet links', () => {
    const W = new Uint8Array(32).fill(3);
    const WALLET = walletKey(W);
    const OTHER = identityKeys(new Uint8Array(32).fill(5));
    const link = walletLinkRecord({
        didOc: DID,
        address: KEYS.address,
        wallet: WALLET.address,
        binding: recordId(binding),
        since: { height: 200, block: H },
    });
    const unlink = walletUnlinkRecord({
        didOc: DID,
        address: KEYS.address,
        wallet: WALLET.address,
        link: recordId(link),
        since: { height: 200, block: H },
    });
    const envL = { record: link, ...walletLinkSign(link, KEYS, WALLET) };
    const at = (envelope: unknown, height: number | null = null) => copy(envelope, height);
    const read = (...records: Anchored[]) => ({ complete: true, records });
    const taken = resolveKeyHolder(KEYS.address, { complete: true, records: [at(envB, 110), at(envT, 210)] }, ctx);

    it("signs with W's first receive address", () => {
        expect(WALLET.address).toBe(deriveWallet(W).address(0, 0));
        expect(walletKey(W, 1).address).toBe(deriveWallet(W).address(0, 1));
        expect(() => walletKey(W, 2 ** 31)).toThrow(RangeError);
        expect(link.endsWith(`ack: ${WALLET_LINK_ACK}\n`)).toBe(true);
    });

    it('is signed only by its own two keys, and an unlink by either', () => {
        expect(() => walletLinkSign(link, OTHER, WALLET)).toThrow('not the link addresses');
        expect(() => walletLinkSign(binding, KEYS, WALLET)).toThrow('not a canonical wallet link');
        expect(() => walletUnlinkSign(unlink, OTHER)).toThrow('neither');
        expect(Object.keys(walletUnlinkSign(unlink, KEYS))).toEqual(['address_sig']);
        expect(Object.keys(walletUnlinkSign(unlink, WALLET))).toEqual(['wallet_sig']);
        // Neither the issuer nor the identity's record signer takes one.
        expect(() => issuerSign(link, ISSUER_KEY)).toThrow('not a canonical address record');
        expect(() => identitySign(link, KEYS)).toThrow('not a canonical address record');
    });

    it('is no address record, and an address record is no wallet record', () => {
        expect(verifyRecord({ record: link, issuer_sig: issuerSign(binding, ISSUER_KEY) }, ctx, null)).toMatchObject({
            ok: false,
            reason: 'not_canonical',
        });
        expect(verifyWalletRecord(envB, blockHash, null)).toMatchObject({ ok: false, reason: 'malformed' });
        expect(resolveKeyHolder(KEYS.address, all(envB, envL), ctx)).toMatchObject({ status: 'bound', holder: 'orangecheck' });
    });

    it('never throws on junk', () => {
        for (const junk of [null, 1, [], 'x', { record: 1 }, { record: link, address_sig: 1 }, { record: link, extra: '' }]) {
            expect(verifyWalletRecord(junk, blockHash, null)).toMatchObject({ ok: false, reason: 'malformed' });
        }
        const throwing = () => {
            throw new Error('down');
        };
        expect(verifyWalletRecord(envL, throwing, proof(envL, 210))).toMatchObject({ ok: false, reason: 'since_unverified' });
        expect(resolveWalletLink(WALLET.address, read(at(null), at('x'), at(envL, 210)), { blockHash })).toMatchObject({
            status: 'linked',
        });
    });

    it('refuses a copy whose anchor the caller left out', () => {
        const unchecked = { envelope: envL } as unknown as Anchored;
        expect(resolveWalletLink(WALLET.address, read(at(envL, 210), unchecked), { blockHash })).toEqual({
            status: 'refused',
            reason: 'anchor_unchecked',
        });
        // @ts-expect-error: the anchor is a required argument, a checked proof or null
        const leftOut = verifyWalletRecord(envL, blockHash);
        expect(leftOut).toEqual({ ok: false, reason: 'anchor_unchecked', signed: { address: true, wallet: true } });
        expect(verifyWalletRecord(envL, blockHash, null)).toMatchObject({ ok: true });
    });

    it('refuses a height that is not one', () => {
        expect(resolveWalletLink(WALLET.address, read(at(envL, 210)), { blockHash }, -1)).toEqual({
            status: 'refused',
            reason: 'bad_height',
        });
    });

    it("refuses a broken copy of an unlink by the link's own identity, and ignores another identity's", () => {
        const byIdentity = { record: unlink, ...walletUnlinkSign(unlink, KEYS) };
        // Its since block is unknown to this chain: a real unlink this verifier cannot check.
        const late = walletUnlinkRecord({
            didOc: DID,
            address: KEYS.address,
            wallet: WALLET.address,
            link: recordId(link),
            since: { height: 250, block: H },
        });
        expect(resolveWalletLink(WALLET.address, read(at(envL, 210), at(byIdentity, 220)), { blockHash })).toEqual({
            status: 'none',
        });
        expect(
            resolveWalletLink(WALLET.address, read(at(envL, 210), at({ record: late, ...walletUnlinkSign(late, KEYS) })), {
                blockHash,
            })
        ).toEqual({ status: 'refused', reason: 'record_unverified' });
        const stranger = walletUnlinkRecord({
            didOc: DID,
            address: OTHER.address,
            wallet: WALLET.address,
            link: recordId(link),
            since: { height: 250, block: H },
        });
        expect(
            resolveWalletLink(
                WALLET.address,
                read(at(envL, 210), at({ record: stranger, ...walletUnlinkSign(stranger, OTHER) })),
                { blockHash }
            )
        ).toMatchObject({ status: 'linked' });
    });

    it('keeps the earlier of two anchors for one link', () => {
        expect(resolveWalletLink(WALLET.address, read(at(envL, 230), at(envL, 210)), { blockHash })).toMatchObject({
            link: { anchoredAt: 210 },
        });
    });

    it('counts for the identity only after the takeover, and refuses a wallet orangecheck holds', () => {
        const state = resolveWalletLink(WALLET.address, read(at(envL, 210)), { blockHash });
        const unbound = { status: 'unbound' } as const;
        expect(judgeWalletLink({ address: KEYS.address, identity: taken, link: state, wallet: unbound })).toEqual({
            accept: true,
            reason: 'linked',
        });
        const held = resolveKeyHolder(KEYS.address, { complete: true, records: [at(envB, 110)] }, ctx);
        expect(judgeWalletLink({ address: KEYS.address, identity: held, link: state, wallet: unbound })).toEqual({
            accept: false,
            reason: 'orangecheck_held',
        });
        expect(judgeWalletLink({ address: KEYS.address, identity: taken, link: state, wallet: held })).toEqual({
            accept: false,
            reason: 'wallet_key_refused',
        });
        // A link names the binding, so one anchored below the binding's own anchor is still the held key's.
        const heldLate = resolveKeyHolder(KEYS.address, { complete: true, records: [at(envB, 220)] }, ctx);
        expect(judgeWalletLink({ address: KEYS.address, identity: heldLate, link: state, wallet: unbound })).toEqual({
            accept: false,
            reason: 'orangecheck_held',
        });
        expect(judgeWalletLink({ address: OTHER.address, identity: taken, link: state, wallet: unbound })).toEqual({
            accept: false,
            reason: 'linked_elsewhere',
        });
    });

    it('is unread while any of the three reads is short, and unresolved where one conflicts', () => {
        const state = resolveWalletLink(WALLET.address, read(at(envL, 210)), { blockHash });
        const unbound = { status: 'unbound' } as const;
        const short = resolveKeyHolder(KEYS.address, { complete: false, records: [] }, ctx);
        const shortLink = resolveWalletLink(WALLET.address, { ...read(at(envL, 210)), complete: false }, { blockHash });
        const conflict = resolveKeyHolder(KEYS.address, all(envB, envB2), ctx);
        expect(judgeWalletLink({ address: KEYS.address, identity: short, link: state, wallet: unbound })).toEqual({
            accept: false,
            reason: 'unread',
        });
        expect(judgeWalletLink({ address: KEYS.address, identity: taken, link: shortLink, wallet: unbound })).toEqual({
            accept: false,
            reason: 'unread',
        });
        expect(judgeWalletLink({ address: KEYS.address, identity: taken, link: state, wallet: short })).toEqual({
            accept: false,
            reason: 'unread',
        });
        expect(judgeWalletLink({ address: KEYS.address, identity: conflict, link: shortLink, wallet: unbound })).toEqual({
            accept: false,
            reason: 'unresolved',
        });
        // A wallet that is itself a taken-over address, read in part: a refusal of its signature is unread.
        const walletRead = { complete: false, records: [at(envB, 110), at(envT, 210)] };
        const walletPartial = resolveKeyHolder(KEYS.address, walletRead, ctx) as BoundState;
        const laterTakeover = { ...walletPartial, takeover: { ...walletPartial.takeover!, since: { height: 250, block: H } } };
        expect(judgeWalletLink({ address: KEYS.address, identity: taken, link: state, wallet: laterTakeover })).toEqual({
            accept: false,
            reason: 'unread',
        });
        const records = [copy(envB, null), copy(envT, 205)];
        const partial = resolveKeyHolder(KEYS.address, { complete: false, records }, ctx);
        expect(judgeWalletLink({ address: KEYS.address, identity: partial, link: state, wallet: unbound })).toEqual({
            accept: true,
            reason: 'linked',
            read: 'partial',
        });
    });
});

describe('anchor digests', () => {
    const d = anchorDigest(envB)!;

    it('stamps the id and every signature, from the parsed fields, so any serialization of the copy gives one digest', () => {
        expect(d).toMatch(/^[0-9a-f]{64}$/);
        expect(d).not.toBe(recordId(binding));
        const reordered = JSON.parse(JSON.stringify({ nostr_sig: envB.nostr_sig, record: binding, address_sig: envB.address_sig, issuer_sig: envB.issuer_sig }));
        expect(anchorDigest(reordered)).toBe(d);
        // The proof travels beside the copy and is not stamped.
        expect(anchorDigest({ ...envB, ots: 'AAAA' })).toBe(d);
        for (const k of ['issuer_sig', 'address_sig', 'nostr_sig'] as const) {
            const { [k]: _gone, ...rest } = envB;
            expect(anchorDigest(rest)).not.toBe(d);
        }
        // Another good BIP-340 signature is another copy.
        expect(anchorDigest({ ...envB, nostr_sig: possessionSign(binding, KEYS, new Uint8Array(32).fill(3)).nostr_sig })).not.toBe(d);
        // A signature moved to another slot is another copy.
        expect(anchorDigest({ record: binding, issuer_sig: envB.address_sig, address_sig: envB.issuer_sig, nostr_sig: envB.nostr_sig })).not.toBe(d);
    });

    it('gives no digest for a text that is not canonical, or a signature in any but its canonical spelling', () => {
        for (const bad of [
            { ...envB, record: binding + '\n' },
            { ...envB, issuer_sig: envB.issuer_sig + '=' },
            { ...envB, issuer_sig: envB.issuer_sig + '\n' },
            { ...envB, issuer_sig: 'smp' + envB.issuer_sig },
            { ...envB, issuer_sig: envB.issuer_sig.replace(/\+/g, '-').replace(/\//g, '_') + (/[+/]/.test(envB.issuer_sig) ? '' : '?') },
            { ...envB, nostr_sig: envB.nostr_sig.toUpperCase() },
            { ...envB, nostr_sig: 7 },
            { ...envB, issuer_sig: '' },
            { ...envB, address_sig: '' },
            { ...envB, nostr_sig: '' },
            { record: 7 },
            null,
            [envB],
        ]) {
            expect(anchorDigest(bad)).toBeNull();
        }
    });

    it('frames an empty signature apart from a missing one: the empty one has no digest', () => {
        expect(anchorDigest(envR)).toMatch(/^[0-9a-f]{64}$/);
        expect(anchorDigest({ ...envR, address_sig: '' })).toBeNull();
        expect(anchorDigest({ ...envR, nostr_sig: '' })).toBeNull();
    });
});

describe('covering anchors', () => {
    const idProof = (envelope: { record: string }, height: number): Anchored => ({ envelope, anchor: { digest: recordId(envelope.record), height } });
    const held = (...records: Anchored[]) => resolveKeyHolder(KEYS.address, { complete: true, records }, ctx);

    it('takes a proof of the id as no anchor: text stamped before anyone signed it shows nothing of when they did', () => {
        expect(held(idProof(envB, 150))).toEqual(held(copy(envB, null)));
        expect(judgeSignature(held(idProof(envB, 150)), { anchoredAt: 149 })).toEqual({ accept: false, reason: 'orangecheck_held' });
        expect(judgeSignature(held(copy(envB, 150)), { anchoredAt: 149 })).toEqual({ accept: true, reason: 'before_binding' });
        expect(held(copy(envB, null), copy(envT, null))).toEqual(held(copy(envB, null), idProof(envT, 205)));
    });

    it("takes another copy's proof as no proof from this copy, never a refusal, and keeps every other copy's", () => {
        const other = { ...envB, nostr_sig: possessionSign(binding, KEYS, new Uint8Array(32).fill(3)).nostr_sig };
        const carried = { envelope: other, anchor: proof(envB, 120) };
        expect(verifyRecord(other, ctx, proof(envB, 120))).toMatchObject({ ok: true });
        // Not this copy's proof, so its height is not this copy's either: a garbage one refuses nothing.
        expect(verifyRecord(other, ctx, proof(envB, -1))).toMatchObject({ ok: true });
        expect(judgeSignature(held(carried, copy(envB, 150)), { anchoredAt: 149 })).toEqual({ accept: true, reason: 'before_binding' });
        expect(judgeSignature(held(carried), { anchoredAt: 119 })).toEqual({ accept: false, reason: 'orangecheck_held' });
        // The earliest proof that covers its own copy is the record's.
        expect(judgeSignature(held(copy(other, 120), copy(envB, 150)), { anchoredAt: 121 })).toEqual({ accept: false, reason: 'orangecheck_held' });
    });

    it('ends no term with a hand-over whose proof is of its id', () => {
        const r = issuerRecord({ old: ISSUER, new: NEXT, since: { height: 300, block: H } });
        const env = { record: r, ...rotationSign(r, ISSUER_KEY, NEXT_KEY) };
        expect(resolveIssuers(ISSUER, { complete: true, records: [idProof(env, 305)] }, blockHash)).toEqual({ ok: false, reason: 'handover_unanchored' });
        expect(resolveIssuers(ISSUER, { complete: true, records: [idProof(env, 305), copy(env, 306)] }, blockHash)).toMatchObject({
            ok: true,
            terms: [{ address: ISSUER, from: 0, until: { since: 300, anchoredAt: 306 } }, { address: NEXT, from: 300 }],
        });
    });

    it('refuses as unchecked a copy whose anchor is not a proof or null', () => {
        const refused = { status: 'refused', reason: 'anchor_unchecked' };
        for (const anchor of [150, { height: 150 }, { digest: anchorDigest(envB), height: '150' }, 'x']) {
            expect(held({ envelope: envB, anchor } as unknown as Anchored)).toEqual(refused);
        }
    });
});
